const { STANDARD_PLAN_CODE, standardQuantity } = require('../utils/standardBins');

const date = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
const latestAt = (rows, day) => rows.findLast((row) => row.day <= day);
const monthlyCents = (value) => {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  return match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : null;
};

async function ensureCustomerServiceTerms(connection) {
  const [columns] = await connection.query(`SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customers'`);
  const names = new Set(columns.map(({ name }) => name));
  const added = ['service_pickups_per_week', 'service_grace_days'].filter((name) => !names.has(name));
  if (added.length) await connection.query(`ALTER TABLE customers ${added.map((name) => `ADD COLUMN ${name} INT NULL`).join(', ')}`);
}

module.exports = async function consolidateLegacyStandardPlans(connection) {
  await ensureCustomerServiceTerms(connection);
  await connection.beginTransaction();
  try {
    const [[standard]] = await connection.query('SELECT id FROM plans WHERE plan_code = ? AND archived_at IS NULL', [STANDARD_PLAN_CODE]);
    if (!standard) throw new Error('Install the Standard Plan before consolidating legacy plans.');
    const [[{ today }]] = await connection.query(`SELECT ${date('UTC_DATE()')} AS today`);
    const [customers] = await connection.query(`SELECT c.id, c.customer_code, c.custom_plan_bin_count, p.id AS legacyId, p.plan_code AS legacyCode,
      p.bin_count, p.pickup_frequency, p.grace_days, p.billing_cycle, h.id AS historyId, ${date('h.effective_from')} AS historyDay
      FROM customers c LEFT JOIN customer_plan_history h ON h.id = (
        SELECT id FROM customer_plan_history WHERE customer_id = c.id AND effective_from <= UTC_DATE() ORDER BY effective_from DESC LIMIT 1
      )
      JOIN plans p ON p.id = COALESCE(h.plan_id, (SELECT id FROM plans WHERE plan_code = c.plan_code))
      WHERE p.archived_at IS NOT NULL ORDER BY c.id`);
    const prices = new Map();
    let converted = 0, deferred = 0;
    for (const customer of customers) {
      const configuredQuantity = standardQuantity(customer.bin_count) ? Number(customer.bin_count) : null;
      const quantity = customer.custom_plan_bin_count ?? configuredQuantity;
      if (customer.custom_plan_bin_count == null && configuredQuantity != null) {
        await connection.query('UPDATE customers SET custom_plan_bin_count = ? WHERE id = ?', [configuredQuantity, customer.id]);
      }
      const [[{ pending }]] = await connection.query(`SELECT
        EXISTS(SELECT 1 FROM customer_plan_history WHERE customer_id = ? AND effective_from > UTC_DATE()) OR
        EXISTS(SELECT 1 FROM customer_plan_requests WHERE customer_id = ? AND status = 'pending') AS pending`, [customer.id, customer.id]);
      if (customer.billing_cycle !== 'monthly' || !standardQuantity(quantity) || Number(pending)) { deferred += 1; continue; }
      if (!prices.has(customer.legacyId)) {
        const [schedule] = await connection.query(`SELECT ${date('effective_from')} AS day, amount FROM plan_prices WHERE plan_id = ? ORDER BY effective_from`, [customer.legacyId]);
        prices.set(customer.legacyId, schedule);
      }
      const schedule = prices.get(customer.legacyId);
      let historyId = customer.historyId;
      const [overrides] = historyId == null ? [[]] : await connection.query(`SELECT ${date('effective_from')} AS day, amount_cents
        FROM customer_plan_rates WHERE history_id = ? AND plan_id = ? ORDER BY effective_from`, [historyId, customer.legacyId]);
      const amountAt = (day) => latestAt(overrides, day)?.amount_cents ?? monthlyCents(latestAt(schedule, day)?.amount);
      const currentAmount = amountAt(today);
      if (currentAmount == null) { deferred += 1; continue; }
      const firstDay = customer.historyDay ?? today;
      const days = [...new Set([firstDay, today, ...schedule.map(({ day }) => day), ...overrides.map(({ day }) => day)])].filter((day) => day >= firstDay).sort();
      if (historyId == null) {
        const [assignment] = await connection.query('INSERT INTO customer_plan_history (customer_id, plan_id, effective_from) VALUES (?, ?, ?)', [customer.id, standard.id, firstDay]);
        historyId = assignment.insertId;
      } else {
        await connection.query('UPDATE customer_plan_history SET plan_id = ? WHERE id = ?', [standard.id, historyId]);
        await connection.query('UPDATE customer_plan_rates SET plan_id = ?, updated_at = updated_at WHERE history_id = ? AND plan_id = ?', [standard.id, historyId, customer.legacyId]);
      }
      const rates = days.map((day) => [historyId, standard.id, day, amountAt(day)]).filter((entry) => entry[3] != null);
      await connection.query(`INSERT INTO customer_plan_rates (history_id, plan_id, effective_from, amount_cents) VALUES ?
        ON DUPLICATE KEY UPDATE amount_cents = COALESCE(amount_cents, VALUES(amount_cents)), updated_at = updated_at`, [rates]);
      await connection.query(`UPDATE customers SET plan_code = ?, custom_plan_bin_count = ?,
        service_pickups_per_week = COALESCE(service_pickups_per_week, ?), service_grace_days = COALESCE(service_grace_days, ?)
        WHERE id = ?`, [STANDARD_PLAN_CODE, quantity, customer.pickup_frequency, customer.grace_days, customer.id]);
      // The frozen cycle already contains its label, rate and grace days. Drop only its obsolete foreign key.
      await connection.query(`UPDATE billing_subscriptions s JOIN plans p ON p.id = s.cycle_plan_id
        SET s.cycle_plan_id = NULL, s.updated_at = s.updated_at WHERE s.customer_id = ? AND p.archived_at IS NOT NULL`, [customer.id]);
      await connection.query('INSERT INTO activity_logs (action, details) VALUES (?, ?)', ['CONSOLIDATE_STANDARD_PLAN',
        JSON.stringify({ customerId: customer.customer_code, previousPlan: customer.legacyCode, binCount: Number(quantity), monthlyAmountCents: Number(currentAmount) })]);
      converted += 1;
    }

    // Historical invoices and cycle snapshots have their own names and amounts; keep every genuine foreign-key reference.
    const [removable] = await connection.query(`SELECT p.id, p.plan_code FROM plans p WHERE p.archived_at IS NOT NULL AND
      NOT EXISTS(SELECT 1 FROM customers c WHERE c.plan_code = p.plan_code) AND
      NOT EXISTS(SELECT 1 FROM customer_plan_history h WHERE h.plan_id = p.id) AND
      NOT EXISTS(SELECT 1 FROM customer_plan_rates r WHERE r.plan_id = p.id) AND
      NOT EXISTS(SELECT 1 FROM billing_subscriptions s WHERE s.cycle_plan_id = p.id) AND
      NOT EXISTS(SELECT 1 FROM customer_plan_requests r WHERE r.plan_id = p.id OR r.from_plan_id = p.id) ORDER BY p.id FOR UPDATE`);
    if (removable.length) {
      const ids = removable.map(({ id }) => id);
      await connection.query('DELETE FROM plan_prices WHERE plan_id IN (?)', [ids]);
      await connection.query('DELETE FROM plans WHERE id IN (?)', [ids]);
    }
    await connection.commit();
    return { converted, deferred, removedPlans: removable.map(({ plan_code }) => plan_code) };
  } catch (error) {
    await connection.rollback();
    throw error;
  }
};
module.exports.ensureCustomerServiceTerms = ensureCustomerServiceTerms;
