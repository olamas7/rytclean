const { dateText, openingTallyStart } = require('../services/billingAccounts');

module.exports = async function migrateTallyStandardFallback(connection) {
  const [columns] = await connection.query(`SELECT COLUMN_NAME FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_settings' AND COLUMN_NAME = 'tally_fallback_from'`);
  if (!columns.length) await connection.query('ALTER TABLE billing_settings ADD COLUMN tally_fallback_from DATE NULL');
  await connection.query('UPDATE billing_settings SET tally_fallback_from = UTC_DATE() WHERE id = 1 AND tally_fallback_from IS NULL');

  // Recalculate only future switches that have not billed a Tally period yet.
  const [scheduled] = await connection.query(`SELECT s.customer_id, s.tally_start, s.tally_anchor_day,
    COALESCE(c.joined_date, DATE(c.created_at)) AS joined, b.billing_live_from,
    (SELECT MAX(i.period_end) FROM billing_invoices i WHERE i.customer_id = s.customer_id) AS lastEnd
    FROM billing_subscriptions s JOIN customers c ON c.id = s.customer_id JOIN billing_settings b ON b.id = 1
    WHERE s.status = 'active' AND s.tally_start > UTC_DATE() AND s.tally_next_cycle = s.tally_start AND s.tally_bill_on > s.tally_start`);
  for (const sub of scheduled) {
    const first = dateText(sub.tally_start);
    const start = openingTallyStart(first, sub.tally_anchor_day, dateText(sub.joined), sub.billing_live_from, sub.lastEnd);
    if (start >= first) continue;
    await connection.query(`UPDATE billing_subscriptions SET tally_next_cycle = ?, tally_bill_on = tally_start, status_revision = status_revision + 1
      WHERE customer_id = ? AND status = 'active' AND tally_start = ? AND tally_start > UTC_DATE()
      AND tally_next_cycle = tally_start AND tally_bill_on > tally_start`, [start, sub.customer_id, first]);
  }
};
