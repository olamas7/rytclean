const { runQuery, withTransaction } = require('../db');
const { fail, dateText, today, moneyCents, schedulePlan, audit, customRateAt, nextTermsDate, billEligibleFrom, prepaidServiceStatus } = require('./billingAccounts');
const { resolvePlanPrice } = require('./planPricing');
const { enqueue } = require('./smsNotifications');
const { requireCustomer } = require('./customerAccess');
const { STANDARD_PLAN_CODE } = require('../utils/standardBins');
const query = async (sql, params = []) => { const [error, rows] = await runQuery(sql, params); if (error) throw error; return rows; };
const cents = (value) => { const number = Number(value); if (!Number.isSafeInteger(number)) throw fail('Account totals need office review.'); return number; };
const requestKey = (value) => { if (typeof value !== 'string' || !/^[A-Za-z0-9-]{16,80}$/.test(value)) throw fail('Reload the form to get a valid request key.'); return value; };
async function lockPortalCustomer(connection, customer) {
  const [rows] = await connection.query('SELECT * FROM customers WHERE id = ? FOR UPDATE', [customer.id]);
  if (!rows[0] || rows[0].status !== 'active' || rows[0].phone !== customer.phone) throw fail('Customer details changed. Sign in again or contact the office.', 403);
  Object.assign(customer, rows[0]);
}
async function planContext(connection, customer) {
  const [current] = await connection.query(`SELECT p.*, h.id AS history_id FROM customer_plan_history h JOIN plans p ON p.id = h.plan_id
    WHERE h.customer_id = ? AND h.effective_from <= UTC_DATE() ORDER BY h.effective_from DESC LIMIT 1`, [customer.id]);
  const [pending] = await connection.query(`SELECT p.plan_code AS id, p.name, DATE_FORMAT(h.effective_from, '%Y-%m-%d') AS effectiveDate
    FROM customer_plan_history h JOIN plans p ON p.id = h.plan_id WHERE h.customer_id = ? AND h.effective_from > UTC_DATE() ORDER BY h.effective_from LIMIT 1`, [customer.id]);
  const [subscriptions] = await connection.query('SELECT * FROM billing_subscriptions WHERE customer_id = ?', [customer.id]);
  return { current: current[0], pending: pending[0] || null, subscription: subscriptions[0] };
}
function requireChangeable(customer, context) {
  if (context.subscription?.tally_start) throw fail('Contact the office to change service arrangements on a Tally account.');
  if (context.current?.plan_code === STANDARD_PLAN_CODE) throw fail('Contact the office to change your bin quantity or pickup arrangements.');
  if (customer.status !== 'active' || context.subscription?.status !== 'active' || !context.current || context.current.billing_cycle !== 'monthly' ||
    dateText(context.subscription.service_start) > today()) throw fail('Your monthly billing account needs office review before a plan change.');
  if (context.pending) throw fail('A plan change is already scheduled. Please contact the office before requesting another.');
}
async function plans(connection, effectiveDate) {
  const [rows] = await connection.query("SELECT id, plan_code, name, pickup_frequency, billing_cycle FROM plans WHERE status = 'active' AND billing_cycle = 'monthly' AND plan_code <> ? ORDER BY name", [STANDARD_PLAN_CODE]);
  const available = [];
  for (const plan of rows) {
    try {
      const price = await resolvePlanPrice(connection, plan.id, effectiveDate);
      available.push({ id: plan.plan_code, name: plan.name, amountCents: moneyCents(price.amount), pickupFrequency: plan.pickup_frequency, billingCycle: plan.billing_cycle, effectiveDate });
    } catch { /* Do not invent rates for plans without a recorded next-cycle price. */ }
  }
  return available;
}
const requestFields = `r.id, c.customer_code AS customerId, UPPER(c.full_name) AS fullName,
  f.plan_code AS fromPlanId, f.name AS fromPlanName, p.plan_code AS planId, p.name AS planName,
  r.status, r.reason, r.quoted_amount_cents AS quotedAmountCents,
  DATE_FORMAT(r.quoted_effective_date, '%Y-%m-%d') AS quotedEffectiveDate,
  r.review_note AS reviewNote, r.effective_date AS effectiveDate, r.approved_amount_cents AS approvedAmountCents,
  r.created_at AS createdAt, r.reviewed_at AS reviewedAt, u.fullname AS reviewedBy`;
const requestFrom = `FROM customer_plan_requests r JOIN customers c ON c.id = r.customer_id JOIN plans p ON p.id = r.plan_id
  JOIN plans f ON f.id = r.from_plan_id LEFT JOIN users u ON u.id = r.reviewed_by`;
async function summary(actor) {
  const customer = await requireCustomer(actor);
  return withTransaction(async (connection) => {
    // Lock the same account row used by payment/billing writers for a consistent view.
    await lockPortalCustomer(connection, customer);
    const context = await planContext(connection, customer);
    const [fallback] = context.current ? [[]] : await connection.query('SELECT * FROM plans WHERE plan_code = ?', [customer.plan_code]);
    const current = context.current || fallback[0];
    const customAmountCents = current ? await customRateAt(connection, current, today()) : null;
    let currentAmountCents = customAmountCents;
    if (current && current.plan_code !== STANDARD_PLAN_CODE && currentAmountCents === null) { try { currentAmountCents = moneyCents((await resolvePlanPrice(connection, current.id, today())).amount); } catch { /* Unknown historical rate stays unknown. */ } }
    const [balance] = await connection.query(`SELECT COALESCE(SUM(debit_cents-credit_cents),0) AS balance,
      COALESCE(SUM(IF(entry_type='payment' AND NOT EXISTS(SELECT 1 FROM account_ledger rev WHERE rev.reverses_entry_id=l.id), credit_cents,0)),0) AS paid
      FROM account_ledger l WHERE customer_id = ?`, [customer.id]);
    const [overdue] = await connection.query('SELECT COALESCE(SUM(GREATEST(amount_cents-settled_cents,0)),0) AS amount FROM billing_invoices WHERE customer_id = ? AND voided = 0 AND due_on < UTC_DATE()', [customer.id]);
    const [payments] = await connection.query(`SELECT l.id, DATE_FORMAT(l.occurred_on, '%Y-%m-%d') AS date, l.credit_cents AS creditCents,
      l.description, l.payment_method AS method, l.payment_reference AS reference, COALESCE(l.payment_source, 'staff') AS source,
      CASE WHEN l.payment_source = 'paystack' THEN NULL ELSE COALESCE(l.collector_name,u.fullname,'Staff') END AS collectorName,
      EXISTS(SELECT 1 FROM account_ledger rev WHERE rev.reverses_entry_id = l.id) AS reversed
      FROM account_ledger l LEFT JOIN users u ON u.id = l.created_by_user_id WHERE l.customer_id = ? AND l.entry_type = 'payment' ORDER BY l.id DESC LIMIT 5`, [customer.id]);
    const [invoices] = await connection.query(`SELECT reference, DATE_FORMAT(period_start, '%Y-%m-%d') AS periodStart,
      DATE_FORMAT(period_end, '%Y-%m-%d') AS periodEnd, DATE_FORMAT(due_on, '%Y-%m-%d') AS dueOn,
      tally_bins AS tallyBins, CASE WHEN tally_bins IS NOT NULL THEN rate_cents END AS tallyRateCents,
      amount_cents AS amountCents, amount_cents-settled_cents AS outstandingCents FROM billing_invoices
      WHERE customer_id = ? AND voided = 0 AND amount_cents > settled_cents ORDER BY due_on, id LIMIT 5`, [customer.id]);
    const [requests] = await connection.query(`SELECT ${requestFields} ${requestFrom} WHERE r.customer_id = ? ORDER BY r.id DESC LIMIT 10`, [customer.id]);
    let changeBlockedReason = '';
    try { requireChangeable(customer, context); } catch (error) { changeBlockedReason = error.message; }
    if (requests.some((row) => row.status === 'pending')) changeBlockedReason = 'Your plan-change request is awaiting manager approval.';
    const balanceCents = cents(balance[0].balance);
    return { customer: { id: customer.customer_code, fullName: customer.full_name.toUpperCase(), phone: customer.phone, email: customer.email, address: customer.address, joinedDate: dateText(customer.joined_date || customer.created_at), status: customer.status },
      plan: current ? { id: current.plan_code, name: current.name, billingCycle: current.billing_cycle,
        pickupFrequency: (current.plan_code === STANDARD_PLAN_CODE ? customer.service_pickups_per_week : null) ?? current.pickup_frequency,
        amountCents: currentAmountCents, customRate: customAmountCents !== null } : null,
      subscription: { status: context.subscription?.status || 'needs_review', holdReason: context.subscription?.hold_reason || null,
        serviceStart: context.subscription?.service_start ? dateText(context.subscription.service_start) : null,
        cycleStart: context.subscription?.next_cycle_start ? dateText(context.subscription.next_cycle_start) : null,
        nextBillEligible: context.subscription?.status === 'active' ? billEligibleFrom(context.subscription) : null,
        prepaid: Boolean(context.subscription?.prepaid_anniversary),
        tallyStartsOn: context.subscription?.tally_start ? dateText(context.subscription.tally_start) : null,
        serviceStatus: await prepaidServiceStatus(connection, context.subscription, customer),
        cycleAmountCents: context.subscription?.cycle_amount_cents == null ? null : cents(context.subscription.cycle_amount_cents) },
      pendingPlan: context.pending, changeBlockedReason, plans: await plans(connection, nextTermsDate(context.subscription)),
      balance: { balanceCents, owingCents: Math.max(0, balanceCents), creditCents: Math.max(0, -balanceCents), overdueCents: cents(overdue[0].amount), totalPaidCents: cents(balance[0].paid) },
      payments: payments.map((row) => ({ ...row, id: String(row.id), creditCents: cents(row.creditCents), reversed: Boolean(row.reversed) })),
      invoices: invoices.map((row) => ({ ...row, id: row.reference, amountCents: cents(row.amountCents), outstandingCents: cents(row.outstandingCents) })), requests };
  });
}
async function requestPlan(actor, input) {
  const customer = await requireCustomer(actor);
  const key = requestKey(input.requestKey);
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (reason.length > 500 || typeof input.planId !== 'string') throw fail('Select a plan and use at most 500 characters for the reason.');
  return withTransaction(async (connection) => {
    await lockPortalCustomer(connection, customer);
    const [existing] = await connection.query('SELECT r.*, p.plan_code FROM customer_plan_requests r JOIN plans p ON p.id = r.plan_id WHERE r.request_key = ?', [key]);
    if (existing.length) {
      if (Number(existing[0].customer_id) !== Number(customer.id) || existing[0].plan_code !== input.planId || existing[0].reason !== reason) throw fail('This request key was used for different details.', 409);
      return { id: existing[0].id, repeated: true };
    }
    const context = await planContext(connection, customer);
    requireChangeable(customer, context);
    const [pending] = await connection.query("SELECT id FROM customer_plan_requests WHERE customer_id = ? AND status = 'pending'", [customer.id]);
    if (pending.length) throw fail('You already have a request awaiting approval.', 409);
    const [target] = await connection.query("SELECT * FROM plans WHERE plan_code = ? AND status = 'active' AND billing_cycle = 'monthly'", [input.planId]);
    if (!target.length || target[0].plan_code === STANDARD_PLAN_CODE || target[0].id === context.current.id) throw fail('Choose a different active monthly plan.');
    const effectiveDate = nextTermsDate(context.subscription);
    const amount = moneyCents((await resolvePlanPrice(connection, target[0].id, effectiveDate)).amount);
    if (input.expectedAmountCents !== amount || input.expectedEffectiveDate !== effectiveDate) throw fail('Plan pricing or the effective date changed. Refresh and review the plan before requesting it.', 409);
    const [result] = await connection.query(`INSERT INTO customer_plan_requests (customer_id, from_plan_id, plan_id, quoted_amount_cents, quoted_effective_date, reason, request_key)
       VALUES (?, ?, ?, ?, ?, ?, ?)`, [customer.id, context.current.id, target[0].id, amount, effectiveDate, reason, key]);
    await audit(connection, actor.user_id, 'REQUEST_CUSTOMER_PLAN', { customer: customer.customer_code, requestId: result.insertId, plan: input.planId });
    return { id: result.insertId, repeated: false };
  });
}
const reviewRoles = ['Admin', 'Super Admin', 'Manager'];
const readRoles = [...reviewRoles, 'Accountant'];
async function requirePlanRequestAccess(actor, canDecide = false) {
  const roles = canDecide ? reviewRoles : readRoles;
  if (!roles.includes(actor?.role)) throw fail(canDecide ? 'Manager or administrator approval is required.' : 'Financial staff access is required.', 403);
  const [user] = await query('SELECT role FROM users WHERE id = ? AND status = 1', [actor.user_id]);
  if (!roles.includes(user?.role)) throw fail('Active authorized staff access is required.', 403);
}
async function listRequests(actor) {
  await requirePlanRequestAccess(actor);
  return query(`SELECT ${requestFields} ${requestFrom} ORDER BY r.id DESC LIMIT 500`);
}
async function reviewDetail(actor, requestId) {
  await requirePlanRequestAccess(actor);
  const [row] = await query(`SELECT ${requestFields}, r.customer_id, r.plan_id ${requestFrom} WHERE r.id = ?`, [requestId]);
  if (!row) throw fail('Plan-change request not found.', 404);
  const quote = await withTransaction(async (connection) => {
    const [customer] = await connection.query('SELECT * FROM customers WHERE id = ?', [row.customer_id]);
    let blocked = '';
    try {
      const context = await planContext(connection, customer[0]); requireChangeable(customer[0], context);
      const [target] = await connection.query("SELECT id FROM plans WHERE id = ? AND status = 'active' AND billing_cycle = 'monthly'", [row.plan_id]);
      if (!target.length || Number(context.current.id) !== Number((await connection.query('SELECT from_plan_id FROM customer_plan_requests WHERE id = ?', [requestId]))[0][0].from_plan_id)) throw fail('The customer or target plan changed. Reject this stale request and ask the customer to submit a new one.');
      const effectiveDate = nextTermsDate(context.subscription);
      return { amountCents: moneyCents((await resolvePlanPrice(connection, row.plan_id, effectiveDate)).amount), effectiveDate, blocked };
    } catch (error) { if (!error.status && !error.message.startsWith('No recorded plan price')) throw error; blocked = error.message; return { blocked }; }
  });
  return { ...row, approvalQuote: quote };
}
async function decide(actor, requestId, input) {
  await requirePlanRequestAccess(actor, true);
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (!['approve', 'reject'].includes(input.decision) || !note || note.length > 500) throw fail('Choose approve/reject and enter a review note (up to 500 characters).');
  return withTransaction(async (connection) => {
    const [found] = await connection.query('SELECT customer_id FROM customer_plan_requests WHERE id = ?', [requestId]);
    if (!found.length) throw fail('Request not found.', 404);
    const [customers] = await connection.query('SELECT * FROM customers WHERE id = ? FOR UPDATE', [found[0].customer_id]);
    const [rows] = await connection.query('SELECT * FROM customer_plan_requests WHERE id = ? FOR UPDATE', [requestId]);
    const request = rows[0]; const customer = customers[0];
    const status = input.decision === 'approve' ? 'approved' : 'rejected';
    if (request.status !== 'pending') {
      if (request.status === status && request.review_note === note) return { repeated: true };
      throw fail('This request has already been reviewed. Refresh before continuing.', 409);
    }
    let amount = null; let effective = null;
    if (status === 'approved') {
      const context = await planContext(connection, customer); requireChangeable(customer, context);
      if (Number(context.current.id) !== Number(request.from_plan_id)) throw fail('The current plan changed. Reject this stale request and ask the customer to resubmit.', 409);
      const [targets] = await connection.query("SELECT * FROM plans WHERE id = ? AND status = 'active' AND billing_cycle = 'monthly' FOR UPDATE", [request.plan_id]);
      if (!targets.length) throw fail('The requested monthly plan is no longer active.');
      const effectiveDate = nextTermsDate(context.subscription);
      amount = moneyCents((await resolvePlanPrice(connection, request.plan_id, effectiveDate)).amount);
      if (input.expectedAmountCents !== amount || input.expectedEffectiveDate !== effectiveDate) throw fail('Approval pricing or date changed. Reload and review the current quote.', 409);
      effective = await schedulePlan(connection, customer, targets[0].plan_code, actor.user_id);
      if (!effective || effective !== effectiveDate) throw fail('The account cannot accept this scheduled plan change. Review it in Client Billing.', 409);
      await enqueue(connection, 'plan_change', customer, `plan:${customer.id}:${effective}:${targets[0].plan_code}`, { plan: targets[0].name, effectiveDate: effective });
    }
    await connection.query('UPDATE customer_plan_requests SET status = ?, reviewed_by = ?, review_note = ?, effective_date = ?, approved_amount_cents = ?, reviewed_at = UTC_TIMESTAMP() WHERE id = ?', [status, actor.user_id, note, effective, amount, request.id]);
    await audit(connection, actor.user_id, 'REVIEW_CUSTOMER_PLAN', { requestId: request.id, customer: customer.customer_code, status, effectiveDate: effective, note });
    return { repeated: false, effectiveDate: effective };
  });
}
module.exports = { summary, requestPlan, listRequests, reviewDetail, decide };
