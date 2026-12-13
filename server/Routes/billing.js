const express = require('express');
const { runQuery, withTransaction } = require('../db');
const { activateSubscription, postEntry, runBilling, lockCustomer, today, dateText, billEligibleFrom, prepaidServiceStatus, bulkBillingAccounts, updateBillingGroup } = require('../services/billingAccounts');
const { listCorrections, requestCorrection, reviewCorrection, reviewRoles } = require('../services/paymentCorrections');
const tally = require('../services/tallyBilling');
const router = express.Router();

router.use((req, res, next) => ['Admin', 'Super Admin', 'Manager', 'Accountant'].includes(req.user?.role)
  ? next() : res.status(403).json({ code: 2, message: 'Financial account access is required.' }));
const handle = (work) => async (req, res) => {
  try { return await work(req, res); }
  catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ code: 2, message: 'This account entry or payment reference has already been recorded. Refresh the statement before retrying.' });
    return res.status(error.status || 500).json({ code: 2, message: error.status ? error.message : 'Unable to process this account request.' });
  }
};
const query = async (sql, params = []) => { const [error, rows] = await runQuery(sql, params); if (error) throw error; return rows; };
router.use(async (req, res, next) => {
  try {
    const [user] = await query('SELECT role, status FROM users WHERE id = ?', [req.user.user_id]);
    if (!user || Number(user.status) !== 1 || !['Admin', 'Super Admin', 'Manager', 'Accountant'].includes(user.role)) return res.status(403).json({ code: 2, message: 'Active financial staff access is required.' });
    req.billingRole = user.role;
    next();
  } catch { res.status(500).json({ code: 2, message: 'Unable to confirm financial access.' }); }
});
const invoiceData = (row) => {
  const amount = Number(row.amount_cents);
  const settled = Number(row.settled_cents);
  const outstanding = row.voided ? 0 : Math.max(0, amount - settled);
  return { ...row, id: String(row.id), customerId: row.customerId, amountCents: amount, settledCents: settled, outstandingCents: outstanding,
    tallyBins: row.tally_bins == null ? null : Number(row.tally_bins), tallyRateCents: row.tally_bins == null ? null : Number(row.rate_cents),
    periodStart: dateText(row.period_start), periodEnd: dateText(row.period_end), serviceStart: dateText(row.service_start), issuedOn: dateText(row.issued_on), dueOn: dateText(row.due_on),
    status: row.voided ? 'voided' : !outstanding ? 'paid' : dateText(row.due_on) < today() ? 'overdue' : settled > 0 ? 'partially paid' : 'unpaid' };
};

async function linkTallyPickups(invoices, read) {
  if (!invoices.some(({ tallyBins }) => tallyBins != null)) return invoices;
  const ids = invoices.filter(({ tallyBins }) => tallyBins != null).map(({ id }) => id);
  const pickups = await read(`SELECT CAST(invoice_id AS CHAR) AS invoiceId, DATE_FORMAT(collected_on, '%Y-%m-%d') AS date, bins
    FROM tally_pickups WHERE invoice_id IN (?) ORDER BY collected_on, id`, [ids]);
  const groups = new Map();
  for (const { invoiceId, ...pickup } of pickups) {
    if (!groups.has(invoiceId)) groups.set(invoiceId, []);
    groups.get(invoiceId).push(pickup);
  }
  return invoices.map((invoice) => invoice.tallyBins == null ? invoice : { ...invoice, tallyPickups: groups.get(invoice.id) || [] });
}

const tallyId = (value) => {
  if (!/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > 9223372036854775807n) throw Object.assign(new Error('Choose a valid Tally record.'), { status: 400 });
  return value;
};
router.get('/tally/requests', handle(async (req, res) => res.set('Cache-Control', 'private, no-store').json({ code: 1, data: await tally.listRequests() })));
router.get('/tally/requests/:id', handle(async (req, res) => res.set('Cache-Control', 'private, no-store').json({ code: 1, data: await tally.reviewRequest(tallyId(req.params.id)) })));
router.post('/tally/requests/:id/review', handle(async (req, res) => {
  res.json({ code: 1, data: await tally.decideRequest(tallyId(req.params.id), req.body || {}, req.user.user_id) });
}));
router.get('/tally/pickups', handle(async (req, res) => res.set('Cache-Control', 'private, no-store').json({ code: 1, data: await tally.listPickups(req.query.search ?? '') })));
router.get('/customers/:id/tally-history', handle(async (req, res) => res.set('Cache-Control', 'private, no-store').json({
  code: 1, data: await tally.pickupHistory(req.params.id, req.query)
})));
router.patch('/tally/pickups/:id', handle(async (req, res) => {
  await tally.correctPickup(tallyId(req.params.id), req.body || {}, req.user.user_id);
  res.json({ code: 1, message: 'Pickup correction saved.' });
}));

router.get('/accounts', handle(async (req, res) => {
  const rows = await query(`SELECT c.customer_code AS id, UPPER(c.full_name) AS fullName, c.phone, c.status AS customerStatus, p.name AS planName,
    COALESCE(s.status, 'needs_review') AS billingStatus, s.hold_reason AS holdReason,
    COALESCE(l.balance, 0) AS balanceCents,
    COALESCE(i.overdue, 0) AS overdueCents,
    DATE_FORMAT(s.next_cycle_start, '%Y-%m-%d') AS nextCycleStart
    FROM customers c LEFT JOIN plans p ON p.plan_code = c.plan_code
    LEFT JOIN billing_subscriptions s ON s.customer_id = c.id
    LEFT JOIN (SELECT customer_id, SUM(debit_cents - credit_cents) AS balance FROM account_ledger GROUP BY customer_id) l ON l.customer_id = c.id
    LEFT JOIN (SELECT customer_id, SUM(GREATEST(amount_cents - settled_cents, 0)) AS overdue FROM billing_invoices WHERE voided = 0 AND due_on < UTC_DATE() GROUP BY customer_id) i ON i.customer_id = c.id
    ORDER BY c.full_name, c.id`);
  return res.json({ code: 1, data: rows.map((row) => ({ ...row, balanceCents: Number(row.balanceCents), overdueCents: Number(row.overdueCents) })) });
}));

router.get('/subscription-status', handle(async (req, res) => {
  const [accounts, [settings]] = await Promise.all([bulkBillingAccounts(), query('SELECT billing_live FROM billing_settings WHERE id = 1')]);
  return res.set('Cache-Control', 'private, no-store').json({ code: 1, data: { accounts, billingLive: Boolean(settings?.billing_live) } });
}));

router.post('/subscription-status', handle(async (req, res) => {
  const { action, selection } = req.body || {};
  const data = await updateBillingGroup(action, selection, req.user.user_id);
  return res.json({ code: 1, data });
}));

router.get('/invoices', handle(async (req, res) => {
  const rows = await query(`SELECT i.*, c.customer_code AS customerId, UPPER(c.full_name) AS fullName
    FROM billing_invoices i JOIN customers c ON c.id = i.customer_id ORDER BY i.id DESC`);
  return res.json({ code: 1, data: await linkTallyPickups(rows.map(invoiceData), query) });
}));

router.get('/payments', handle(async (req, res) => {
  const rows = await query(`SELECT l.id, c.customer_code AS customerId, UPPER(c.full_name) AS fullName,
    l.credit_cents AS amountCents, DATE_FORMAT(l.occurred_on, '%Y-%m-%d') AS date,
    l.payment_method AS method, l.payment_reference AS reference, l.description,
    COALESCE(l.payment_source, 'staff') AS source, CASE WHEN l.payment_source = 'paystack' THEN NULL ELSE COALESCE(l.collector_name, u.fullname, 'Legacy staff record') END AS collectorName,
    EXISTS(SELECT 1 FROM account_ledger r WHERE r.reverses_entry_id = l.id) AS reversed,
    EXISTS(SELECT 1 FROM payment_corrections q WHERE q.replacement_id = l.id) AS reassignedCredit
    FROM account_ledger l JOIN customers c ON c.id = l.customer_id LEFT JOIN users u ON u.id = l.created_by_user_id WHERE l.entry_type = 'payment' ORDER BY l.id DESC`);
  return res.json({ code: 1, data: rows.map((row) => ({ ...row, id: String(row.id), amountCents: Number(row.amountCents), receipt: `RCPT-${row.id}`, status: row.reversed ? 'reversed' : 'paid' })) });
}));

router.get('/gateway-payments', handle(async (req, res) => {
  const rows = await query(`SELECT g.id, g.reference, c.customer_code AS customerId, UPPER(c.full_name) AS fullName,
    g.amount_cents AS amountCents, g.status, g.environment, g.ledger_id AS ledgerId, g.created_at AS createdAt,
    g.provider, g.last_checked_at AS lastCheckedAt, q.status AS correctionStatus,
    EXISTS(SELECT 1 FROM account_ledger r WHERE r.reverses_entry_id = g.ledger_id) AS reversed
    FROM gateway_payments g JOIN customers c ON c.id = g.customer_id LEFT JOIN payment_corrections q ON q.open_gateway_id = g.id ORDER BY g.id DESC`);
  res.json({ code: 1, data: rows.map((row) => ({ ...row, id: String(row.id), amountCents: Number(row.amountCents), date: dateText(row.createdAt), receipt: row.ledgerId ? `RCPT-${row.ledgerId}` : null })) });
}));
const canReview = (req) => reviewRoles.includes(req.user.role) && reviewRoles.includes(req.billingRole);
router.get('/payment-corrections', handle(async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ code: 1, data: await listCorrections(), canReview: canReview(req) });
}));
router.get('/gateway-payments/:id/correction', handle(async (req, res) => {
  if (!/^[1-9]\d{0,17}$/.test(req.params.id)) return res.status(400).json({ code: 2, message: 'Select a valid Paystack transaction.' });
  const [payment] = await query(`SELECT g.phone AS payerPhone FROM gateway_payments g WHERE g.id = ?
    AND g.environment = 'live' AND g.status = 'success' AND g.ledger_id IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM account_ledger r WHERE r.reverses_entry_id = g.ledger_id)
    AND NOT EXISTS(SELECT 1 FROM payment_corrections q WHERE q.open_gateway_id = g.id)`, [req.params.id]);
  if (!payment) return res.status(409).json({ code: 2, message: 'This payment is no longer available for correction. Refresh the payment list.' });
  res.set('Cache-Control', 'no-store').json({ code: 1, data: payment });
}));
router.post('/gateway-payments/:id/correction', handle(async (req, res) => {
  const data = await requestCorrection(req.params.id, req.body || {}, req.user.user_id);
  res.json({ code: 1, data, message: 'Payment correction is awaiting approval. No balances have changed.' });
}));
router.post('/payment-corrections/:id/review', handle(async (req, res) => {
  if (!canReview(req)) return res.status(403).json({ code: 2, message: 'Only an Accountant or Manager can review payment corrections.' });
  const data = await reviewCorrection(req.params.id, req.body || {}, req.user.user_id);
  res.json({ code: 1, data, message: data.status === 'approved' ? 'Payment credit moved to the intended account.' : 'Correction rejected. No credit was moved.' });
}));
router.post('/gateway-payments/:id/verify', handle(async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ code: 2, message: 'Select a valid Paystack transaction.' });
  const [payment] = await query('SELECT reference FROM gateway_payments WHERE id = ?', [req.params.id]);
  if (!payment) return res.status(404).json({ code: 2, message: 'Paystack transaction not found.' });
  await require('../services/customerPayments').verifyReference(payment.reference);
  res.json({ code: 1, message: 'Verification checked. Only a matching, confirmed Paystack success can credit the ledger; review the updated status.' });
}));

router.get('/customers/:id/account', handle(async (req, res) => {
  const data = await withTransaction(async (connection) => {
    const customer = await lockCustomer(connection, req.params.id);
    const [subscriptions] = await connection.query('SELECT * FROM billing_subscriptions WHERE customer_id = ?', [customer.id]);
    const [[settings]] = await connection.query('SELECT billing_live, billing_live_from FROM billing_settings WHERE id = 1');
    const [plan] = await connection.query(`SELECT p.plan_code AS planId, p.name AS planName FROM customer_plan_history h JOIN plans p ON p.id = h.plan_id WHERE h.customer_id = ? AND h.effective_from <= UTC_DATE() ORDER BY h.effective_from DESC LIMIT 1`, [customer.id]);
    const [pending] = await connection.query(`SELECT p.plan_code AS planId, p.name AS planName, DATE_FORMAT(h.effective_from, '%Y-%m-%d') AS effectiveFrom
      FROM customer_plan_history h JOIN plans p ON p.id = h.plan_id WHERE h.customer_id = ? AND h.effective_from > UTC_DATE() ORDER BY h.effective_from LIMIT 1`, [customer.id]);
    const [entries] = await connection.query(`SELECT l.*, u.fullname AS actor_name,
      EXISTS(SELECT 1 FROM payment_corrections q WHERE q.replacement_id = l.id) AS reassignedCredit
      FROM account_ledger l LEFT JOIN users u ON u.id = l.created_by_user_id WHERE l.customer_id = ? ORDER BY l.id`, [customer.id]);
    const reversed = new Set(entries.filter((entry) => entry.reverses_entry_id).map((entry) => String(entry.reverses_entry_id)));
    let balance = 0;
    const statement = entries.map((entry) => {
      const debit = Number(entry.debit_cents);
      const credit = Number(entry.credit_cents);
      balance += debit - credit;
      if (!Number.isSafeInteger(balance)) throw new Error('Account total exceeds supported precision.');
      return { id: String(entry.id), date: dateText(entry.occurred_on), type: entry.entry_type, description: entry.description,
        debitCents: debit, creditCents: credit, balanceCents: balance, method: entry.payment_method, reference: entry.payment_reference,
        source: entry.payment_source || (entry.entry_type === 'payment' ? 'staff' : null), collectorName: entry.payment_source === 'paystack' ? null : entry.collector_name || entry.actor_name || 'Legacy staff record',
        invoiceId: entry.invoice_id ? String(entry.invoice_id) : null, reversed: reversed.has(String(entry.id)), reversesEntryId: entry.reverses_entry_id ? String(entry.reverses_entry_id) : null,
        reassignedCredit: Boolean(entry.reassignedCredit) };
    });
    const [invoiceRows] = await connection.query('SELECT * FROM billing_invoices WHERE customer_id = ? ORDER BY id DESC', [customer.id]);
    const [[tallyRecords]] = await connection.query('SELECT EXISTS(SELECT 1 FROM tally_pickups WHERE customer_id = ?) AS hasHistory', [customer.id]);
    const invoices = await linkTallyPickups(invoiceRows.map(invoiceData), async (sql, params) => (await connection.query(sql, params))[0]);
    const activeEntries = entries.filter((entry) => !entry.reverses_entry_id && !reversed.has(String(entry.id)));
    const sub = subscriptions[0];
    return { customer: { id: customer.customer_code, fullName: customer.full_name.toUpperCase(), phone: customer.phone, status: customer.status, joinedDate: dateText(customer.joined_date || customer.created_at), planId: plan[0]?.planId || customer.plan_code, planName: plan[0]?.planName || customer.plan_code },
      subscription: { status: sub?.status || 'needs_review', holdReason: sub?.hold_reason, serviceStart: sub?.service_start ? dateText(sub.service_start) : null,
        nextCycleStart: sub?.next_cycle_start ? dateText(sub.next_cycle_start) : null, firstMonthPolicy: sub?.first_month_policy,
         billEligibleFrom: sub?.status === 'active' ? billEligibleFrom(sub) : null, prepaid: Boolean(sub?.prepaid_anniversary),
         serviceStatus: await prepaidServiceStatus(connection, sub, customer), billingLive: Boolean(settings?.billing_live), anniversaryCutover: Boolean(settings?.billing_live_from),
         canSwitchToUpfront: Boolean(settings?.billing_live_from && sub?.status === 'active' && !sub.prepaid_anniversary && !sub.tally_start),
         tallyStartsOn: sub?.tally_start ? dateText(sub.tally_start) : null,
        cycleAmountCents: sub?.cycle_amount_cents === null || !sub ? null : Number(sub.cycle_amount_cents) },
       pendingPlan: pending[0] || null, statement, invoices, hasTallyHistory: Boolean(tallyRecords.hasHistory),
      summary: { balanceCents: balance, owingCents: Math.max(0, balance), creditCents: Math.max(0, -balance),
        totalBilledCents: invoices.filter((invoice) => !invoice.voided).reduce((sum, invoice) => sum + invoice.amountCents, 0),
        totalPaidCents: activeEntries.filter((entry) => entry.entry_type === 'payment').reduce((sum, entry) => sum + Number(entry.credit_cents), 0),
        overdueCents: invoices.filter((invoice) => invoice.dueOn < today()).reduce((sum, invoice) => sum + invoice.outstandingCents, 0) } };
  });
  return res.json({ code: 1, data });
}));

router.post('/customers/:id/activate', handle(async (req, res) => {
  const result = await activateSubscription(req.params.id, req.body.serviceStart, req.user.user_id);
  return res.json({ code: 1, message: result.invoice ? `First upfront bill issued: ${result.invoice.reference}. Service requires a settled bill.`
    : result.tally ? `Tally Billing resumes from ${result.serviceStart}. No earlier bills were created.`
      : result.prepaid ? `First upfront bill scheduled for ${result.serviceStart}. No earlier bills were created.` : 'Monthly billing activated from the selected service date.' });
}));
router.post('/customers/:id/entries', handle(async (req, res) => {
  const data = await postEntry(req.params.id, req.body, req.user.user_id);
  return res.json({ code: 1, data, message: data.repeated ? 'This entry was already recorded. No duplicate was created.' : 'Account entry recorded successfully.' });
}));
router.post('/run', handle(async (req, res) => {
  const data = await runBilling(req.user.user_id, req.body.customerId || null);
  return res.json({ code: 1, data, message: `${data.created} bills created. ${data.skipped.length} accounts were held/skipped during this run.${data.batchLimitReached ? ' Batch limit reached; run again to process any remaining due accounts.' : ''}` });
}));
module.exports = router;
