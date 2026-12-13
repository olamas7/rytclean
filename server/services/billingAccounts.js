const { createHash } = require('crypto');
const { runQuery, withTransaction } = require('../db');
const { resolvePlanPrice, nextMonthStart } = require('./planPricing');
const { enqueue, amountText } = require('./smsNotifications');
const { TALLY_RATE_CENTS } = require('../utils/tallyBilling');

const today = () => new Date().toISOString().slice(0, 10);
const dateText = (value) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
const validDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const addDays = (value, days) => { const date = new Date(`${value}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + days); return date.toISOString().slice(0, 10); };
const monthStart = (value) => `${value.slice(0, 7)}-01`;
const nextMonth = (value) => { const date = new Date(`${monthStart(value)}T00:00:00Z`); date.setUTCMonth(date.getUTCMonth() + 1); return date.toISOString().slice(0, 10); };
const anniversaryIn = (month, day) => {
  const lastDay = Number(addDays(nextMonth(month), -1).slice(8, 10));
  return `${month.slice(0, 7)}-${String(Math.min(lastDay, day)).padStart(2, '0')}`;
};
const registrationDay = (date) => Number(dateText(date).slice(8, 10));
const anniversaryDay = (sub) => sub.anniversary_day ?? registrationDay(sub.service_start);
const anniversaryOnOrAfter = (date, day) => {
  const candidate = anniversaryIn(date, day);
  return candidate >= date ? candidate : anniversaryIn(nextMonth(date), day);
};
function prepaidStart(joined, notBefore, lastEnd, lastStart) {
  const earliest = [joined, notBefore, ...(lastEnd ? [addDays(lastEnd, 1), nextMonth(lastStart)] : [])].sort().at(-1);
  return anniversaryOnOrAfter(earliest, registrationDay(joined));
}
const staffPauseReason = 'Billing paused by staff.';
const tallyBoundary = (start, day) => anniversaryOnOrAfter(addDays(start, 1), day);
function openingTallyStart(first, day, joined, cutover, lastEnd) {
  const previous = anniversaryIn(addDays(monthStart(first), -1), day);
  return [previous, joined, cutover && dateText(cutover), lastEnd && addDays(dateText(lastEnd), 1)].filter(Boolean).sort().at(-1);
}
const standardCutoff = (sub) => sub.tally_start && [dateText(sub.tally_start), dateText(sub.tally_next_cycle)].sort()[0];
const billEligibleFrom = (sub) => {
  if (sub?.tally_start && (!sub.next_cycle_start || dateText(sub.next_cycle_start) >= standardCutoff(sub)
      || (sub.prepaid_anniversary && today() >= dateText(sub.tally_start)))) {
    return dateText(sub.tally_bill_on);
  }
  return !sub?.next_cycle_start ? null : sub.prepaid_anniversary ? dateText(sub.next_cycle_start) : nextMonth(dateText(sub.next_cycle_start));
};
const nextTermsDate = (sub) => {
  if (!sub?.prepaid_anniversary || !sub.service_start) return nextMonthStart();
  const upcoming = anniversaryOnOrAfter(addDays(today(), 1), anniversaryDay(sub));
  return dateText(sub.next_cycle_start) > upcoming ? dateText(sub.next_cycle_start) : upcoming;
};
const paidCoverage = (customerId, date) => `EXISTS (SELECT 1 FROM billing_invoices i WHERE i.customer_id = ${customerId}
  AND i.voided = 0 AND i.service_start <= ${date} AND i.period_end >= ${date} AND i.settled_cents >= i.amount_cents)`;
async function prepaidServiceStatus(connection, sub, customer) {
  if (sub?.tally_start && dateText(sub.tally_start) <= today()) return null;
  if (!sub?.prepaid_anniversary) return null;
  const pausedByStaff = sub.status === 'paused' && sub.hold_reason === staffPauseReason;
  if (customer.status !== 'active' || (sub.status !== 'active' && !pausedByStaff)) return 'on_hold';
  if (!pausedByStaff && dateText(sub.service_start) > today()) {
    const [[firstBill]] = await connection.query('SELECT id FROM billing_invoices WHERE customer_id = ? AND period_start = ? LIMIT 1',
      [customer.id, dateText(sub.service_start)]);
    if (firstBill) return 'scheduled';
    const [[current]] = await connection.query(`SELECT settled_cents >= amount_cents AS paid FROM billing_invoices
      WHERE customer_id = ? AND voided = 0 AND service_start <= ? AND period_end >= ? ORDER BY period_start DESC LIMIT 1`, [customer.id, today(), today()]);
    return current ? (current.paid ? 'active' : 'awaiting_payment') : 'transition';
  }
  const [[row]] = await connection.query(`SELECT ${paidCoverage('?', '?')} AS paid`, [customer.id, today(), today()]);
  return row.paid ? 'active' : pausedByStaff ? 'on_hold' : 'awaiting_payment';
}
const moneyCents = (value) => {
  const text = String(value ?? '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw fail('Enter a valid amount with up to two decimal places.');
  const [whole, decimal = ''] = text.split('.');
  const cents = Number(BigInt(whole) * 100n + BigInt(decimal.padEnd(2, '0')));
  if (!Number.isSafeInteger(cents) || cents > 9999999999) throw fail('Amount exceeds the supported limit.');
  return cents;
};
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const { STANDARD_PLAN_CODE } = require('../utils/standardBins');
const audit = (connection, actor, action, details) => connection.query('INSERT INTO activity_logs (user_id, action, details) VALUES (?, ?, ?)', [actor || null, action, JSON.stringify(details)]);
const reviewModeMessage = 'Billing is paused for customer verification. An administrator must turn on billing before creating bills.';
async function billingSettings(connection) {
  const [[settings]] = await connection.query('SELECT * FROM billing_settings WHERE id = 1 LOCK IN SHARE MODE');
  return settings;
}

async function tallySwitchTerms(connection, customer, sub, settings) {
  if (!settings?.billing_live) throw fail(reviewModeMessage, 409);
  if (customer.status !== 'active' || sub?.status === 'paused' || sub?.tally_start) throw fail('This customer is inactive, paused or already has Tally Billing scheduled.', 409);
  const [[pickup]] = await connection.query('SELECT MIN(collected_on) AS first FROM tally_pickups WHERE customer_id = ? AND voided = 0', [customer.id]);
  if (!pickup.first) throw fail('A valid pickup is required before approving Tally Billing.');
  const [[history]] = await connection.query('SELECT MAX(period_end) AS lastEnd FROM billing_invoices WHERE customer_id = ?', [customer.id]);
  const joined = dateText(customer.joined_date || customer.created_at);
  const legacy = sub?.status === 'active' && !sub.prepaid_anniversary;
  const day = legacy ? 1 : sub?.prepaid_anniversary && sub.service_start ? anniversaryDay(sub) : registrationDay(joined);
  const earliest = [joined, dateText(pickup.first), settings.billing_live_from && dateText(settings.billing_live_from),
    sub?.status === 'active' && sub.service_start && dateText(sub.service_start),
    history.lastEnd && addDays(dateText(history.lastEnd), 1)].filter(Boolean).sort().at(-1);
  const first = sub?.status === 'active' ? anniversaryOnOrAfter([earliest, addDays(today(), 1)].sort().at(-1), day) : earliest;
  return { first, day };
}

async function approveTallySwitch(connection, customer, expectedStart, actor) {
  const settings = await billingSettings(connection);
  const [[sub]] = await connection.query('SELECT * FROM billing_subscriptions WHERE customer_id = ? FOR UPDATE', [customer.id]);
  const { first, day } = await tallySwitchTerms(connection, customer, sub, settings);
  if (first !== expectedStart) throw fail('The Tally start date changed. Reload the request and review it before approving.', 409);
  let start = first;
  if (sub?.status === 'active') {
    const [[history]] = await connection.query('SELECT MAX(period_end) AS lastEnd FROM billing_invoices WHERE customer_id = ?', [customer.id]);
    start = openingTallyStart(first, day, dateText(customer.joined_date || customer.created_at), settings.billing_live_from, history.lastEnd);
  }
  const billOn = tallyBoundary(start, day);
  if (sub?.status === 'active') {
    const skipLegacy = !sub.prepaid_anniversary && settings.billing_live_from && dateText(sub.next_cycle_start) < dateText(settings.billing_live_from);
    await connection.query(`UPDATE billing_subscriptions SET tally_start = ?, tally_next_cycle = ?, tally_anchor_day = ?, tally_bill_on = ?,
      next_cycle_start = CASE WHEN ? THEN ? ELSE next_cycle_start END, status_revision = status_revision + 1 WHERE customer_id = ?`,
    [first, start, day, billOn, Boolean(skipLegacy), first, customer.id]);
  } else {
    await connection.query(`INSERT INTO billing_subscriptions (customer_id, status, service_start, next_cycle_start, tally_start, tally_next_cycle, tally_anchor_day, tally_bill_on)
      VALUES (?, 'active', ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE status = 'active', hold_reason = NULL, service_start = VALUES(service_start),
      next_cycle_start = VALUES(next_cycle_start), tally_start = VALUES(tally_start), tally_next_cycle = VALUES(tally_next_cycle),
      tally_anchor_day = VALUES(tally_anchor_day), tally_bill_on = VALUES(tally_bill_on), status_revision = status_revision + 1`, [customer.id, first, first, first, first, day, billOn]);
  }
  await audit(connection, actor, 'ACTIVATE_TALLY_BILLING', { customer: customer.customer_code, effectiveFrom: first });
  return first;
}

async function lockCustomer(connection, code) {
  const [rows] = await connection.query('SELECT * FROM customers WHERE customer_code = ? FOR UPDATE', [code]);
  if (!rows.length) throw fail('Customer not found.', 404);
  return rows[0];
}

async function planAt(connection, customerId, date) {
  const [rows] = await connection.query(`SELECT p.*, h.id AS history_id FROM customer_plan_history h JOIN plans p ON p.id = h.plan_id
    WHERE h.customer_id = ? AND h.effective_from <= ? ORDER BY h.effective_from DESC LIMIT 1`, [customerId, date]);
  if (!rows.length) throw fail('The customer’s plan history needs review before billing.');
  return rows[0];
}

async function customRateAt(connection, plan, date) {
  if (!plan.history_id) return null;
  const [rows] = await connection.query(`SELECT amount_cents FROM customer_plan_rates
    WHERE history_id = ? AND plan_id = ? AND effective_from <= ? ORDER BY effective_from DESC LIMIT 1`, [plan.history_id, plan.id, date]);
  return rows[0]?.amount_cents == null ? null : Number(rows[0].amount_cents);
}

async function saveCustomerRate(connection, customer, plan, amount, effective, actor) {
  await connection.query(`INSERT INTO customer_plan_rates (history_id, plan_id, effective_from, amount_cents, updated_by_user_id)
    VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE amount_cents = VALUES(amount_cents), updated_by_user_id = VALUES(updated_by_user_id)`,
  [plan.history_id, plan.id, effective, amount, actor || null]);
  await audit(connection, actor, 'SET_CUSTOMER_PLAN_RATE', { customer: customer.customer_code, plan: plan.plan_code, amountCents: amount, effectiveFrom: effective });
}

async function monthlyTerms(connection, customerId, rateDate) {
  const plan = await planAt(connection, customerId, rateDate);
  if (plan.billing_cycle !== 'monthly') throw fail('Quarterly/yearly billing is on hold until its cycle rules are agreed.');
  let cents = await customRateAt(connection, plan, rateDate);
  if (cents === null && plan.plan_code === STANDARD_PLAN_CODE) throw fail('Set the customer’s agreed monthly amount before billing.');
  if (cents === null) {
    try { cents = moneyCents((await resolvePlanPrice(connection, plan.id, rateDate)).amount); }
    catch (error) { if (error.message.startsWith('No recorded plan price')) throw fail(error.message); throw error; }
  }
  let graceDays = plan.grace_days;
  if (plan.plan_code === STANDARD_PLAN_CODE) {
    const [[terms]] = await connection.query('SELECT service_grace_days FROM customers WHERE id = ?', [customerId]);
    graceDays = terms?.service_grace_days ?? graceDays;
  }
  return { cycle_plan_id: plan.id, cycle_plan_code: plan.plan_code, cycle_plan_name: plan.name, cycle_amount_cents: cents, cycle_grace_days: graceDays };
}
async function snapshotCycle(connection, subscription) {
  const period = dateText(subscription.next_cycle_start);
  const serviceStart = dateText(subscription.service_start);
  const terms = await monthlyTerms(connection, subscription.customer_id, period < serviceStart ? serviceStart : period);
  await connection.query(`UPDATE billing_subscriptions SET cycle_plan_id = ?, cycle_plan_code = ?, cycle_plan_name = ?, cycle_amount_cents = ?, cycle_grace_days = ? WHERE customer_id = ?`,
    [terms.cycle_plan_id, terms.cycle_plan_code, terms.cycle_plan_name, terms.cycle_amount_cents, terms.cycle_grace_days, subscription.customer_id]);
  Object.assign(subscription, terms);
}

async function enrolCustomer(connection, customer, actor, customAmount = null) {
  const [plans] = await connection.query('SELECT * FROM plans WHERE plan_code = ?', [customer.plan_code]);
  const plan = plans[0];
  if (plan?.plan_code === STANDARD_PLAN_CODE && customAmount === null) throw fail('The Standard Plan requires an agreed monthly amount.');
  await connection.query('INSERT INTO billing_subscriptions (customer_id) VALUES (?)', [customer.id]);
  if (!plan) return;
  const joined = dateText(customer.joined_date || customer.created_at);
  const effective = joined >= today() ? joined : today();
  const [history] = await connection.query('INSERT INTO customer_plan_history (customer_id, plan_id, effective_from, created_by_user_id) VALUES (?, ?, ?, ?)', [customer.id, plan.id, effective, actor || null]);
  if (customAmount !== null) {
    if (plan.billing_cycle !== 'monthly') throw fail('Customer-specific rates are supported for monthly plans only.');
    await saveCustomerRate(connection, customer, { ...plan, history_id: history.insertId }, customAmount, effective, actor);
  }
  const settings = await billingSettings(connection);
  if (!settings?.billing_live) return;
  if (plan.plan_code === STANDARD_PLAN_CODE || (settings.billing_live_from && plan.billing_cycle === 'monthly')) {
    if (customer.status !== 'active' || joined < today()) return;
    return (await startPrepaid(connection, customer, joined, registrationDay(joined), actor, true)).invoice;
  }
  if (customer.status !== 'active' || plan.billing_cycle !== 'monthly' || joined < today()) return;
  const sub = { customer_id: customer.id, service_start: joined, next_cycle_start: monthStart(joined), first_month_policy: settings.first_month_policy };
  await connection.query("UPDATE billing_subscriptions SET status = 'active', service_start = ?, next_cycle_start = ?, first_month_policy = ? WHERE customer_id = ?", [joined, sub.next_cycle_start, sub.first_month_policy, customer.id]);
  if (joined <= today()) await snapshotCycle(connection, sub);
  await audit(connection, actor, 'ENROL_MONTHLY_BILLING', { customer: customer.customer_code, serviceStart: joined, policy: sub.first_month_policy });
}

async function schedulePlan(connection, customer, planCode, actor) {
  if (String(planCode).toUpperCase() === STANDARD_PLAN_CODE) throw fail('Set up Standard billing terms in Customer Management.');
  const [plans] = await connection.query("SELECT * FROM plans WHERE plan_code = ? AND (status = 'active' OR plan_code = ?)", [planCode, customer.plan_code]);
  if (!plans.length) throw fail('Select an active plan.');
  const [subscriptions] = await connection.query('SELECT * FROM billing_subscriptions WHERE customer_id = ?', [customer.id]);
  if (subscriptions[0]?.prepaid_anniversary && plans[0].billing_cycle !== 'monthly') throw fail('Prepaid anniversary billing requires a monthly plan.');
  if (!subscriptions.length) await connection.query('INSERT INTO billing_subscriptions (customer_id) VALUES (?)', [customer.id]);
  const [history] = await connection.query('SELECT id FROM customer_plan_history WHERE customer_id = ? LIMIT 1', [customer.id]);
  if (!history.length) {
    // Repair an unrecognised legacy plan; no subscription is activated and no charges are made.
    await connection.query('INSERT INTO customer_plan_history (customer_id, plan_id, effective_from, created_by_user_id) VALUES (?, ?, ?, ?)', [customer.id, plans[0].id, today(), actor || null]);
    await connection.query('UPDATE customers SET plan_code = ? WHERE id = ?', [planCode, customer.id]);
    return null;
  }
  const effective = nextTermsDate(subscriptions[0]);
  const [current] = await connection.query(`SELECT p.* FROM customer_plan_history h JOIN plans p ON p.id = h.plan_id WHERE h.customer_id = ? AND h.effective_from <= ? ORDER BY h.effective_from DESC LIMIT 1`, [customer.id, today()]);
  if (!current.length) {
    if (subscriptions[0]?.prepaid_anniversary) throw fail('The first service period is already billed. Schedule plan changes after service begins.');
    const [future] = await connection.query('SELECT effective_from FROM customer_plan_history WHERE customer_id = ? ORDER BY effective_from LIMIT 1', [customer.id]);
    await connection.query(`DELETE r FROM customer_plan_rates r JOIN customer_plan_history h ON h.id = r.history_id
      WHERE h.customer_id = ? AND h.effective_from = ? AND h.plan_id <> ?`, [customer.id, future[0].effective_from, plans[0].id]);
    await connection.query('UPDATE customer_plan_history SET plan_id = ?, created_by_user_id = ? WHERE customer_id = ? AND effective_from = ?', [plans[0].id, actor || null, customer.id, future[0].effective_from]);
    await connection.query('UPDATE customers SET plan_code = ? WHERE id = ?', [planCode, customer.id]);
    await connection.query('UPDATE billing_subscriptions SET cycle_amount_cents = NULL WHERE customer_id = ?', [customer.id]);
    return dateText(future[0].effective_from);
  }
  const currentPlan = current[0];
  if (currentPlan.plan_code === planCode) await connection.query('DELETE FROM customer_plan_history WHERE customer_id = ? AND effective_from = ?', [customer.id, effective]);
  else await connection.query(`INSERT INTO customer_plan_history (customer_id, plan_id, effective_from, created_by_user_id) VALUES (?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE plan_id = VALUES(plan_id), created_by_user_id = VALUES(created_by_user_id)`, [customer.id, plans[0].id, effective, actor || null]);
  await audit(connection, actor, 'SCHEDULE_CUSTOMER_PLAN', { customer: customer.customer_code, planCode, effectiveFrom: effective });
  return currentPlan.plan_code === planCode ? null : effective;
}

async function rebalance(connection, customerId) {
  const [entries] = await connection.query('SELECT * FROM account_ledger WHERE customer_id = ? ORDER BY occurred_on, id', [customerId]);
  const reversed = new Set(entries.filter((entry) => entry.reverses_entry_id).map((entry) => String(entry.reverses_entry_id)));
  const active = entries.filter((entry) => !entry.reverses_entry_id && !reversed.has(String(entry.id)));
  let debitTotal = 0;
  for (const entry of active) {
    debitTotal += Number(entry.debit_cents);
    if (!Number.isSafeInteger(debitTotal)) throw fail('Account totals exceed the supported limit. Contact an administrator.');
  }
  let available = active.reduce((sum, entry) => sum + Number(entry.credit_cents), 0);
  if (!Number.isSafeInteger(available)) throw fail('Account totals exceed the supported limit. Contact an administrator.');
  for (const entry of active) {
    const debit = Number(entry.debit_cents);
    if (!debit) continue;
    const allocated = Math.min(available, debit);
    available -= allocated;
    if (entry.invoice_id) await connection.query('UPDATE billing_invoices SET settled_cents = ? WHERE id = ?', [allocated, entry.invoice_id]);
  }
  for (const entry of entries.filter((entry) => entry.invoice_id && reversed.has(String(entry.id)))) await connection.query('UPDATE billing_invoices SET voided = 1, settled_cents = 0 WHERE id = ?', [entry.invoice_id]);
}

async function activateSubscription(code, serviceStart, actor) {
  if (!validDate(serviceStart) || serviceStart < today()) throw fail('Billing must start today or later. Historical arrears require a reviewed adjustment.');
  return withTransaction(async (connection) => {
    const customer = await lockCustomer(connection, code);
    const settings = await billingSettings(connection);
    if (!settings?.billing_live) throw fail(reviewModeMessage, 409);
    if (customer.status !== 'active') throw fail('Activate the customer before starting billing.');
    if (serviceStart < dateText(customer.joined_date || customer.created_at)) throw fail('Billing cannot start before the joined date.');
    const [rows] = await connection.query('SELECT * FROM billing_subscriptions WHERE customer_id = ? FOR UPDATE', [customer.id]);
    const subBefore = rows[0];
    if (subBefore?.tally_start && subBefore.status === 'active') throw fail('Tally Billing is already active or scheduled.');
    if (subBefore?.status === 'active' && (subBefore.prepaid_anniversary || !settings.billing_live_from)) throw fail('Billing is already active for this customer.');
    if (subBefore?.tally_start) {
      const first = await tallyResumeDate(connection, customer, subBefore, serviceStart);
      await resumeTally(connection, customer, first, subBefore.tally_anchor_day, actor);
      return { tally: true, serviceStart: first };
    }
    if (settings.billing_live_from || subBefore?.prepaid_anniversary || (await planAt(connection, customer.id, serviceStart)).plan_code === STANDARD_PLAN_CODE) {
      const [[history]] = await connection.query('SELECT MAX(period_end) AS lastEnd, MAX(period_start) AS lastStart FROM billing_invoices WHERE customer_id = ?', [customer.id]);
      const joined = dateText(customer.joined_date || customer.created_at);
      const first = prepaidStart(joined, serviceStart, history.lastEnd && dateText(history.lastEnd), history.lastStart && dateText(history.lastStart));
      return startPrepaid(connection, customer, first, registrationDay(joined), actor, first === today());
    }
    const [invoices] = await connection.query('SELECT id FROM billing_invoices WHERE customer_id = ? AND period_start = ? LIMIT 1', [customer.id, monthStart(serviceStart)]);
    if (invoices.length) throw fail('This month already has an invoice. Choose a later month.');
    const sub = { customer_id: customer.id, service_start: serviceStart, next_cycle_start: monthStart(serviceStart), first_month_policy: settings.first_month_policy };
    await connection.query(`INSERT INTO billing_subscriptions (customer_id, status, service_start, next_cycle_start, first_month_policy)
       VALUES (?, 'active', ?, ?, ?) ON DUPLICATE KEY UPDATE status = 'active', hold_reason = NULL, service_start = VALUES(service_start), next_cycle_start = VALUES(next_cycle_start), first_month_policy = VALUES(first_month_policy), cycle_amount_cents = NULL, status_revision = status_revision + 1`, [customer.id, serviceStart, sub.next_cycle_start, sub.first_month_policy]);
    // Validate the plan/price now; future-start cycles are re-snapshotted when service begins.
    await snapshotCycle(connection, sub);
    if (serviceStart > today()) await connection.query('UPDATE billing_subscriptions SET cycle_amount_cents = NULL WHERE customer_id = ?', [customer.id]);
    await audit(connection, actor, 'ACTIVATE_BILLING', { customer: code, serviceStart, policy: sub.first_month_policy });
    return sub;
  });
}

async function issueInvoice(connection, customer, sub, { start, end, actualStart, rate, amount, prorated, days, monthDays, issued, due, tallyBins = null }, actor) {
  const reference = tallyBins === null ? `INV-${start.slice(0, 7).replace('-', '')}-${customer.customer_code}`
    : `INV-T-${start.replaceAll('-', '')}-${customer.customer_code}`;
  const [invoice] = await connection.query(`INSERT INTO billing_invoices
    (reference, customer_id, period_start, period_end, service_start, plan_code, plan_name, rate_cents, amount_cents, first_month_policy, service_days, month_days, issued_on, due_on, tally_bins)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [reference, customer.id, start, end, actualStart, sub.cycle_plan_code, sub.cycle_plan_name, rate, amount, prorated ? 'prorated' : 'full_month', days, monthDays, issued, due, tallyBins]);
  const description = tallyBins === null ? `${sub.cycle_plan_name}: ${start} to ${end}`
    : tallyBins === 0 ? `Tally Billing: no recorded pickups; agreed monthly charge (${start} to ${end})`
      : `Tally Billing: ${tallyBins} bins × GH₵${amountText(rate)} (${start} to ${end})`;
  await connection.query(`INSERT INTO account_ledger (customer_id, entry_type, debit_cents, occurred_on, description, invoice_id, request_key, created_by_user_id)
    VALUES (?, 'invoice', ?, ?, ?, ?, ?, ?)`, [customer.id, amount, issued, description, invoice.insertId, `invoice:${customer.id}:${start}`, actor || null]);
  await enqueue(connection, 'bill', customer, `bill:${invoice.insertId}`, { amount: amountText(amount), reference, dueDate: due }, invoice.insertId);
  return { id: String(invoice.insertId), reference, amountCents: amount, dueOn: due, periodStart: start, periodEnd: end };
}

const tallyResumeStart = (notBefore, start, day, lastEnd) =>
  anniversaryOnOrAfter([notBefore, dateText(start), lastEnd && addDays(dateText(lastEnd), 1)].filter(Boolean).sort().at(-1), day);
async function tallyResumeDate(connection, customer, sub, notBefore) {
  const [[history]] = await connection.query('SELECT MAX(period_end) AS lastEnd FROM billing_invoices WHERE customer_id = ?', [customer.id]);
  return tallyResumeStart(notBefore, sub.tally_start, sub.tally_anchor_day, history.lastEnd);
}

async function resumeTally(connection, customer, first, day, actor) {
  await connection.query(`UPDATE billing_subscriptions SET status = 'active', hold_reason = NULL, service_start = ?, next_cycle_start = ?,
    tally_start = ?, tally_next_cycle = ?, tally_bill_on = ?, status_revision = status_revision + 1 WHERE customer_id = ?`,
  [first, first, first, first, tallyBoundary(first, day), customer.id]);
  await audit(connection, actor, 'RESUME_TALLY_BILLING', { customer: customer.customer_code, effectiveFrom: first });
}

async function billTallyCycles(connection, customer, sub, actor, settings) {
  let start = dateText(sub.tally_next_cycle);
  let created = 0;
  let skipped;
  for (let index = 0; index < 24; index += 1) {
    const next = tallyBoundary(start, sub.tally_anchor_day);
    if (next > today()) break;
    const [[overlap]] = await connection.query(`SELECT id FROM billing_invoices WHERE customer_id = ? AND period_end >= ?
      AND service_start < ? LIMIT 1`, [customer.id, start, next]);
    if (overlap) { start = next; continue; }
    const params = [customer.id, start, next];
    const pickupFilter = 'customer_id = ? AND collected_on >= ? AND collected_on < ? AND voided = 0 AND invoice_id IS NULL';
    const [[count]] = await connection.query(`SELECT COALESCE(SUM(bins), 0) AS bins FROM tally_pickups WHERE ${pickupFilter}`, params);
    const bins = Number(count.bins);
    const useFallback = !bins && settings.tally_fallback_from && next >= dateText(settings.tally_fallback_from) && customer.status === 'active';
    if (bins || useFallback) {
      let rate = TALLY_RATE_CENTS;
      if (useFallback) {
        try { rate = (await monthlyTerms(connection, customer.id, start)).cycle_amount_cents; }
        catch (error) {
          if (!error.status) throw error;
          skipped = `Tally fallback needs a monthly rate: ${error.message}`;
          break;
        }
      }
      const amount = bins ? bins * rate : rate;
      if (!Number.isSafeInteger(amount) || amount > 9999999999) throw fail('Tally total exceeds the supported amount. Review recorded pickups.');
      const days = (Date.parse(next) - Date.parse(start)) / 86400000;
      const issued = today();
      const invoice = await issueInvoice(connection, customer, { cycle_plan_code: 'TALLY', cycle_plan_name: 'Tally Billing' }, {
        start, actualStart: start, end: addDays(next, -1), rate, amount, days, monthDays: days,
        issued, due: issued, tallyBins: bins
      }, actor);
      await connection.query(`UPDATE tally_pickups SET invoice_id = ? WHERE ${pickupFilter}`, [invoice.id, ...params]);
      created += 1;
    }
    start = next;
  }
  await connection.query(`UPDATE billing_subscriptions SET tally_next_cycle = ?, tally_bill_on = ?,
    next_cycle_start = GREATEST(next_cycle_start, tally_start) WHERE customer_id = ?`,
    [start, tallyBoundary(start, sub.tally_anchor_day), customer.id]);
  if (created) {
    await rebalance(connection, customer.id);
    await audit(connection, actor, 'GENERATE_TALLY_BILLS', { customer: customer.customer_code, created });
  }
  return { created, ...(skipped && { skipped }) };
}

async function issuePrepaidCycle(connection, customer, sub, start, actor) {
  const cycle = { ...sub, next_cycle_start: start };
  await snapshotCycle(connection, cycle);
  const next = anniversaryIn(nextMonth(start), anniversaryDay(sub));
  const days = (Date.parse(next) - Date.parse(start)) / 86400000;
  const rate = Number(cycle.cycle_amount_cents);
  const issued = today();
  const invoice = await issueInvoice(connection, customer, cycle, {
    start, end: addDays(next, -1), actualStart: start, rate, amount: rate, days, monthDays: days, issued, due: start > issued ? start : issued
  }, actor);
  await connection.query('UPDATE billing_subscriptions SET next_cycle_start = ? WHERE customer_id = ?', [next, customer.id]);
  await rebalance(connection, customer.id);
  return invoice;
}

async function startPrepaid(connection, customer, serviceStart, day, actor, issueNow) {
  const sub = { customer_id: customer.id, service_start: serviceStart, next_cycle_start: serviceStart, anniversary_day: day };
  await connection.query(`INSERT INTO billing_subscriptions (customer_id, status, service_start, next_cycle_start, first_month_policy, prepaid_anniversary, anniversary_day)
    VALUES (?, 'active', ?, ?, 'full_month', 1, ?) ON DUPLICATE KEY UPDATE status = 'active', hold_reason = NULL,
    service_start = VALUES(service_start), next_cycle_start = VALUES(next_cycle_start), first_month_policy = 'full_month',
    prepaid_anniversary = 1, anniversary_day = VALUES(anniversary_day), status_revision = status_revision + 1`, [customer.id, serviceStart, serviceStart, day]);
  let invoice = null;
  if (issueNow) invoice = await issuePrepaidCycle(connection, customer, sub, serviceStart, actor);
  else {
    await snapshotCycle(connection, sub);
    await connection.query('UPDATE billing_subscriptions SET cycle_amount_cents = NULL WHERE customer_id = ?', [customer.id]);
  }
  await audit(connection, actor, 'ACTIVATE_PREPAID_BILLING', { customer: customer.customer_code, serviceStart, anniversaryDay: day, reference: invoice?.reference });
  return { prepaid: true, serviceStart, invoice };
}

async function bulkBillingAccounts() {
  const [error, rows] = await runQuery(`SELECT c.customer_code AS id, UPPER(c.full_name) AS fullName,
    c.status AS customerStatus, DATE_FORMAT(COALESCE(c.joined_date, DATE(c.created_at)), '%Y-%m-%d') AS joinedDate,
    COALESCE(s.status, 'needs_review') AS billingStatus, COALESCE(s.status_revision, 0) AS revision, s.hold_reason AS holdReason,
    s.next_cycle_start, s.prepaid_anniversary, s.tally_start, s.tally_next_cycle, s.tally_bill_on, s.tally_anchor_day,
    p.name AS planName, p.billing_cycle AS cycle, i.lastEnd, i.lastStart
    FROM customers c LEFT JOIN billing_subscriptions s ON s.customer_id = c.id
    LEFT JOIN plans p ON p.id = COALESCE(
      (SELECT h.plan_id FROM customer_plan_history h WHERE h.customer_id = c.id AND h.effective_from <= UTC_DATE() ORDER BY h.effective_from DESC LIMIT 1),
      (SELECT base.id FROM plans base WHERE base.plan_code = c.plan_code)
    )
    LEFT JOIN (SELECT customer_id, DATE_FORMAT(MAX(period_end), '%Y-%m-%d') AS lastEnd,
      DATE_FORMAT(MAX(period_start), '%Y-%m-%d') AS lastStart FROM billing_invoices GROUP BY customer_id) i ON i.customer_id = c.id
    ORDER BY c.full_name, c.id`);
  if (error) throw error;
  const date = today();
  return rows.map(({ cycle, lastEnd, lastStart, next_cycle_start, prepaid_anniversary, tally_start, tally_next_cycle, tally_bill_on, tally_anchor_day, ...row }) => ({
    ...row, revision: Number(row.revision),
    activationIssue: row.customerStatus !== 'active' ? 'Customer is inactive.' : !tally_start && cycle !== 'monthly' ? 'A monthly plan is required.' : null,
    firstBillDate: row.billingStatus === 'active' || !row.joinedDate ? null : tally_start
      ? tallyBoundary(tallyResumeStart(date, tally_start, tally_anchor_day, lastEnd), tally_anchor_day) : prepaidStart(row.joinedDate, date, lastEnd, lastStart),
    nextBillDate: row.billingStatus === 'active' ? billEligibleFrom({ next_cycle_start, prepaid_anniversary, tally_start, tally_next_cycle, tally_bill_on }) : null
  }));
}

async function updateBillingGroup(action, selection, actor) {
  if (!['activate', 'pause'].includes(action) || !Array.isArray(selection) || !selection.length || selection.length > 200 ||
      selection.some((item) => !item || typeof item.id !== 'string' || !item.id.trim() || item.id.length > 80 ||
        !Number.isInteger(item.revision) || item.revision < 0 || (action === 'activate' && !validDate(item.firstBillDate))) ||
      new Set(selection.map(({ id }) => id.toUpperCase())).size !== selection.length) {
    throw fail('Select between 1 and 200 distinct accounts with current billing details per request.');
  }
  const result = { changed: [], skipped: [] };
  const activate = action === 'activate';
  for (const item of selection) {
    try {
      const change = await withTransaction(async (connection) => {
        const customer = await lockCustomer(connection, item.id);
        if (customer.customer_code !== item.id) throw fail('Refresh and select the saved customer tag.', 409);
        if (activate && !(await billingSettings(connection))?.billing_live) throw fail(reviewModeMessage, 409);
        const [[sub]] = await connection.query('SELECT * FROM billing_subscriptions WHERE customer_id = ? FOR UPDATE', [customer.id]);
        if (Number(sub?.status_revision ?? 0) !== item.revision || (sub?.status === 'active') === activate) {
          throw fail('Billing status changed. Refresh and review this account before trying again.', 409);
        }
        if (!activate) {
          await connection.query("UPDATE billing_subscriptions SET status = 'paused', hold_reason = ?, status_revision = status_revision + 1 WHERE customer_id = ?", [staffPauseReason, customer.id]);
          await audit(connection, actor, 'PAUSE_BILLING', { customer: customer.customer_code, source: 'bulk' });
          return { id: item.id };
        }
        if (customer.status !== 'active') throw fail('Customer is inactive.');
        if (sub?.tally_start) {
          const first = await tallyResumeDate(connection, customer, sub, today());
          const firstBillDate = tallyBoundary(first, sub.tally_anchor_day);
          if (firstBillDate !== item.firstBillDate) throw fail('The first bill date changed. Refresh and review it before activating.', 409);
          await resumeTally(connection, customer, first, sub.tally_anchor_day, actor);
          return { id: item.id, firstBillDate };
        }
        const [[history]] = await connection.query(`SELECT DATE_FORMAT(MAX(period_end), '%Y-%m-%d') AS lastEnd,
          DATE_FORMAT(MAX(period_start), '%Y-%m-%d') AS lastStart FROM billing_invoices WHERE customer_id = ?`, [customer.id]);
        const joined = dateText(customer.joined_date || customer.created_at);
        const first = prepaidStart(joined, today(), history.lastEnd, history.lastStart);
        if (first !== item.firstBillDate) throw fail('The first bill date changed. Refresh and review it before activating.', 409);
        await startPrepaid(connection, customer, first, registrationDay(joined), actor, false);
        return { id: item.id, firstBillDate: first };
      });
      result.changed.push(change);
    } catch (error) {
      result.skipped.push({ id: item.id, reason: error.status ? error.message : 'Billing status could not be saved for this account.' });
    }
  }
  return result;
}

async function billCustomer(code, actor) {
  return withTransaction(async (connection) => {
    const customer = await lockCustomer(connection, code);
    const settings = await billingSettings(connection);
    if (!settings?.billing_live) return { created: 0, skipped: reviewModeMessage };
    const [rows] = await connection.query('SELECT * FROM billing_subscriptions WHERE customer_id = ? FOR UPDATE', [customer.id]);
    const sub = rows[0];
    if (!sub || sub.status !== 'active') return { created: 0, skipped: 'Billing needs activation/review.' };
    const cutoff = standardCutoff(sub);
    if (cutoff && today() >= dateText(sub.tally_start) && (sub.prepaid_anniversary || dateText(sub.next_cycle_start) >= cutoff)) {
      return billTallyCycles(connection, customer, sub, actor, settings);
    }
    if (sub.prepaid_anniversary) {
      if (customer.status !== 'active') {
        await connection.query("UPDATE billing_subscriptions SET status = 'paused', status_revision = status_revision + 1 WHERE customer_id = ?", [customer.id]);
        return { created: 0, skipped: 'Billing paused: customer is inactive.' };
      }
      const date = today();
      if (dateText(sub.next_cycle_start) > date) return { created: 0 };
      const anchor = anniversaryDay(sub);
      const anniversary = anniversaryIn(date, anchor);
      // Do not back-bill expired prepaid periods when a run was missed.
      const start = anniversary <= date ? anniversary : anniversaryIn(addDays(monthStart(date), -1), anchor);
      if (cutoff && anniversaryIn(nextMonth(start), anchor) > cutoff) {
        await connection.query('UPDATE billing_subscriptions SET next_cycle_start = tally_start WHERE customer_id = ?', [customer.id]);
        return { created: 0 };
      }
      await issuePrepaidCycle(connection, customer, sub, start, actor);
      await audit(connection, actor, 'GENERATE_CUSTOMER_BILLS', { customer: code, created: 1 });
      return { created: 1 };
    }
    if (settings.billing_live_from && dateText(sub.next_cycle_start) < dateText(settings.billing_live_from)) {
      if (cutoff) {
        await connection.query('UPDATE billing_subscriptions SET next_cycle_start = tally_start WHERE customer_id = ?', [customer.id]);
        return today() >= dateText(sub.tally_start) ? billTallyCycles(connection, customer, sub, actor, settings) : { created: 0 };
      }
      const reason = 'Review this legacy account and activate anniversary billing. Past periods are not billed at cutover.';
      await connection.query("UPDATE billing_subscriptions SET status = 'needs_review', hold_reason = ?, status_revision = status_revision + 1 WHERE customer_id = ?", [reason, customer.id]);
      return { created: 0, skipped: reason };
    }
    if (customer.status !== 'active' && sub.cycle_amount_cents === null) {
      await connection.query("UPDATE billing_subscriptions SET status = 'paused', status_revision = status_revision + 1 WHERE customer_id = ?", [customer.id]);
      return { created: 0, skipped: 'Billing paused: the customer became inactive before this cycle started.' };
    }
    if (dateText(sub.service_start) > today()) return { created: 0, skipped: 'Service has not started.' };
    let created = 0;
    let held = '';
    const freezeOrHold = async () => {
      try { await snapshotCycle(connection, sub); return true; }
      catch (error) {
        if (!error.status) throw error;
        held = error.message;
        await connection.query("UPDATE billing_subscriptions SET status = 'needs_review', hold_reason = ?, status_revision = status_revision + 1 WHERE customer_id = ?", [held.slice(0, 255), customer.id]);
        return false;
      }
    };
    for (let index = 0; index < 24; index += 1) {
      const start = dateText(sub.next_cycle_start);
      if (cutoff && nextMonth(start) > cutoff) {
        sub.next_cycle_start = sub.tally_start;
        await connection.query('UPDATE billing_subscriptions SET next_cycle_start = tally_start WHERE customer_id = ?', [customer.id]);
        break;
      }
      if (sub.cycle_amount_cents === null && !await freezeOrHold()) break;
      const next = nextMonth(start);
      if (next > today()) break; // Bill only fully completed months.
      const end = addDays(next, -1);
      const monthDays = Number(end.slice(8, 10));
      const actualStart = dateText(sub.service_start) > start ? dateText(sub.service_start) : start;
      const days = Math.round((Date.parse(`${next}T00:00:00Z`) - Date.parse(`${actualStart}T00:00:00Z`)) / 86400000);
      const rate = Number(sub.cycle_amount_cents);
      const prorated = sub.first_month_policy === 'prorated' && monthStart(dateText(sub.service_start)) === start;
      const amount = prorated ? Number((BigInt(rate) * BigInt(days) + BigInt(Math.floor(monthDays / 2))) / BigInt(monthDays)) : rate;
       const [existing] = await connection.query('SELECT id FROM billing_invoices WHERE customer_id = ? AND period_start = ?', [customer.id, start]);
       if (!existing.length) {
         const issued = today();
         await issueInvoice(connection, customer, sub, { start, end, actualStart, rate, amount, prorated, days, monthDays, issued, due: addDays(issued, Number(sub.cycle_grace_days)) }, actor);
         created += 1;
      }
      sub.next_cycle_start = next;
      sub.cycle_amount_cents = null;
      await connection.query('UPDATE billing_subscriptions SET next_cycle_start = ?, cycle_amount_cents = NULL WHERE customer_id = ?', [next, customer.id]);
      if (customer.status !== 'active' && !sub.tally_start) {
         await connection.query("UPDATE billing_subscriptions SET status = 'paused', status_revision = status_revision + 1 WHERE customer_id = ?", [customer.id]);
        break;
      }
    }
    // Freeze this month's price before later edits can affect its eventual invoice.
    if (!held && customer.status === 'active' && sub.cycle_amount_cents === null && dateText(sub.next_cycle_start) <= today()
        && (!cutoff || nextMonth(dateText(sub.next_cycle_start)) <= cutoff)) await freezeOrHold();
    await rebalance(connection, customer.id);
    if (created) await audit(connection, actor, 'GENERATE_CUSTOMER_BILLS', { customer: code, created });
    if (!held && cutoff && nextMonth(dateText(sub.next_cycle_start)) > cutoff && today() >= dateText(sub.tally_start)) {
      const tally = await billTallyCycles(connection, customer, sub, actor, settings);
      return { ...tally, created: created + tally.created };
    }
    return { created, ...(held ? { skipped: held } : {}) };
  });
}

async function syncOperationalPlans() {
  const [error] = await runQuery(`UPDATE customers c JOIN customer_plan_history h ON h.id =
    (SELECT h2.id FROM customer_plan_history h2 WHERE h2.customer_id = c.id AND h2.effective_from <= UTC_DATE() ORDER BY h2.effective_from DESC LIMIT 1)
    JOIN plans p ON p.id = h.plan_id SET c.plan_code = p.plan_code WHERE c.plan_code <> p.plan_code`);
  if (error) throw fail('Unable to apply scheduled plan changes.', 500);
}

let running = false;
async function runBilling(actor, customerCode, automatic = false) {
  if (running) throw fail('A billing run is already in progress. Please try again shortly.', 409);
  running = true;
  try {
    await syncOperationalPlans();
    const [error, settings] = await runQuery('SELECT automatic_billing, billing_live FROM billing_settings WHERE id = 1');
    if (error || !settings.length) throw fail('Unable to load billing settings.', 500);
    if (!settings[0].billing_live) {
      if (!automatic) throw fail(reviewModeMessage, 409);
      return { created: 0, processed: 0, skipped: [] };
    }
    if (automatic && !settings[0].automatic_billing) return { created: 0, processed: 0, skipped: [] };
    const [loadError, customers] = await runQuery(`SELECT c.customer_code FROM customers c JOIN billing_subscriptions s ON s.customer_id = c.id
      WHERE s.status = 'active' AND s.service_start <= UTC_DATE()
       AND (s.tally_bill_on <= UTC_DATE()
         OR ((s.tally_start IS NULL OR s.next_cycle_start < LEAST(s.tally_start, s.tally_next_cycle))
           AND ((s.prepaid_anniversary = 1 AND (s.next_cycle_start <= UTC_DATE() OR c.status <> 'active') AND (s.tally_start IS NULL OR s.tally_start > UTC_DATE()))
             OR (s.prepaid_anniversary = 0 AND (DATE_ADD(s.next_cycle_start, INTERVAL 1 MONTH) <= UTC_DATE() OR s.cycle_amount_cents IS NULL)))))
      ${customerCode ? 'AND c.customer_code = ?' : ''} ORDER BY s.next_cycle_start, c.id LIMIT 250`, customerCode ? [customerCode] : []);
    if (loadError) throw fail('Unable to load billing subscriptions.', 500);
    const result = { created: 0, processed: customers.length, batchLimitReached: customers.length === 250, skipped: [] };
    for (const customer of customers) {
      try {
        const account = await billCustomer(customer.customer_code, actor);
        result.created += account.created;
        if (account.skipped) result.skipped.push({ customerId: customer.customer_code, reason: account.skipped });
      } catch (error) { result.skipped.push({ customerId: customer.customer_code, reason: error.status ? error.message : 'Billing failed. Review the subscription and recorded price history.' }); }
    }
    return result;
  } finally { running = false; }
}

async function postEntry(code, input, actor) {
  const type = input.type;
  if (!['payment', 'credit_adjustment', 'debit_adjustment', 'reversal'].includes(type)) throw fail('Invalid account entry type.');
  const key = String(input.requestKey || '');
  if (!/^[A-Za-z0-9-]{16,80}$/.test(key)) throw fail('A valid request key is required. Reload the form.');
  const occurredOn = input.date;
  if (!validDate(occurredOn) || occurredOn > today()) throw fail('Choose a valid transaction date, not a future date.');
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (!note || note.length > 500) throw fail('Enter a description/reason of up to 500 characters.');
  const method = type === 'payment' ? input.method : null;
  if (type === 'payment' && !['cash', 'mobile_money', 'bank_transfer', 'bank_wire', 'cheque', 'other'].includes(method)) throw fail('Select a valid payment method.');
  const reference = type === 'payment' ? String(input.reference || '').trim() : null;
  if (reference?.length > 120) throw fail('Payment reference is too long.');
  if (type === 'payment' && method !== 'cash' && !reference) throw fail('A transaction reference is required for non-cash payments.');
  const externalKey = type === 'payment' && method !== 'cash' ? createHash('sha256').update(`${method}:${reference.toUpperCase()}`).digest('hex') : null;
  const amount = type === 'reversal' ? null : moneyCents(input.amount);
  if (amount !== null && amount <= 0) throw fail('Amount must be greater than zero.');
  const reverseId = type === 'reversal' ? Number(input.entryId) : null;
  if (type === 'reversal' && (!Number.isSafeInteger(reverseId) || reverseId <= 0)) throw fail('Select a valid entry to reverse.');
  const fingerprint = createHash('sha256').update(JSON.stringify({ code, type, occurredOn, note, method, reference, amount, reverseId })).digest('hex');
  return withTransaction(async (connection) => {
    const customer = await lockCustomer(connection, code);
    const [existing] = await connection.query('SELECT id, customer_id, request_fingerprint FROM account_ledger WHERE request_key = ?', [key]);
    if (existing.length) {
      if (existing[0].customer_id !== customer.id || existing[0].request_fingerprint !== fingerprint) throw fail('This request was already used for different details. Refresh the statement before submitting again.', 409);
      return { id: existing[0].id, repeated: true };
    }
    if (type === 'payment' && reference) {
      const [online] = await connection.query('SELECT id FROM gateway_payments WHERE reference = ? LIMIT 1', [reference]);
      if (online.length) throw fail('This is an online Paystack reference. Verify its existing transaction instead of recording it again as a staff collection.', 409);
    }
    let debit = type === 'debit_adjustment' ? amount : 0;
    let credit = ['payment', 'credit_adjustment'].includes(type) ? amount : 0;
    if (type === 'reversal') {
      const [entries] = await connection.query('SELECT * FROM account_ledger WHERE id = ? AND customer_id = ?', [reverseId, customer.id]);
      const [reversed] = await connection.query('SELECT id FROM account_ledger WHERE reverses_entry_id = ?', [reverseId]);
      if (!entries.length || entries[0].entry_type === 'reversal' || reversed.length) throw fail('This entry cannot be reversed or has already been reversed.');
      if (entries[0].payment_source === 'paystack') {
        const [[correction]] = await connection.query('SELECT id FROM payment_corrections WHERE replacement_id = ?', [reverseId]);
        if (correction) throw fail('This credit is linked to an approved payment correction and cannot be reversed on its own.', 409);
      }
      debit = Number(entries[0].credit_cents);
      credit = Number(entries[0].debit_cents);
    }
    if (externalKey) {
      const [duplicate] = await connection.query('SELECT id FROM account_ledger WHERE external_payment_key = ?', [externalKey]);
      if (duplicate.length) throw fail('This payment reference has already been recorded. Review the receipt before submitting another payment.', 409);
    }
    const [collectors] = actor ? await connection.query('SELECT fullname FROM users WHERE id = ?', [actor]) : [[]];
    const [entry] = await connection.query(`INSERT INTO account_ledger (customer_id, entry_type, debit_cents, credit_cents, occurred_on, description, payment_method, payment_reference, reverses_entry_id, request_key, request_fingerprint, external_payment_key, created_by_user_id, payment_source, collector_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [customer.id, type, debit, credit, occurredOn, note, method, reference, reverseId, key, fingerprint, externalKey, actor || null, type === 'payment' ? 'staff' : null, type === 'payment' ? collectors[0]?.fullname || 'Staff' : null]);
    await rebalance(connection, customer.id);
    await audit(connection, actor, 'POST_ACCOUNT_ENTRY', { customer: code, type, entryId: entry.insertId, debit, credit, reason: note });
    if (type === 'payment') await enqueue(connection, 'payment', customer, `payment:${entry.insertId}`, { amount: amountText(amount), reference: `RCPT-${entry.insertId}` });
    return { id: entry.insertId, repeated: false };
  });
}

// Called only after trusted server-side gateway verification, inside the same
// customer-locked transaction that marks the gateway payment as posted.
async function postVerifiedGatewayPayment(connection, customer, payment) {
  const [entry] = await connection.query(`INSERT INTO account_ledger
    (customer_id, entry_type, credit_cents, occurred_on, description, payment_method, payment_reference,
     request_key, external_payment_key, payment_source)
    VALUES (?, 'payment', ?, ?, 'Client online payment via Paystack', 'paystack', ?, ?, ?, 'paystack')`,
  [customer.id, payment.amount_cents, payment.paidOn, payment.reference, `paystack-${payment.id}`, createHash('sha256').update(`paystack:${payment.reference.toUpperCase()}`).digest('hex')]);
  await rebalance(connection, customer.id);
  await audit(connection, null, 'POST_PAYSTACK_PAYMENT', { customer: customer.customer_code, entryId: entry.insertId, reference: payment.reference, amountCents: Number(payment.amount_cents) });
  await enqueue(connection, 'payment', customer, `payment:${entry.insertId}`, { amount: amountText(payment.amount_cents), reference: `RCPT-${entry.insertId}` });
  return entry.insertId;
}

function startBillingScheduler() {
  const timer = setInterval(() => { runBilling(null, null, true).catch(() => console.warn('Scheduled billing could not complete; review billing configuration.')); }, 15 * 60 * 1000);
  timer.unref();
  return timer;
}

module.exports = { today, dateText, validDate, monthStart, nextMonth, nextTermsDate, billEligibleFrom, prepaidServiceStatus, moneyCents, fail, audit, lockCustomer, planAt, customRateAt, saveCustomerRate, enrolCustomer, schedulePlan, activateSubscription, bulkBillingAccounts, updateBillingGroup, postEntry, postVerifiedGatewayPayment, rebalance, runBilling, startBillingScheduler, billingSettings, tallySwitchTerms, approveTallySwitch, openingTallyStart };
