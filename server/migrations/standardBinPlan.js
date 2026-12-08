const { STANDARD_PLAN_CODE } = require('../utils/standardBins');

module.exports = async function migrateStandardBinPlan(connection) {
  await connection.query(`INSERT INTO plans (plan_code, name, billing_cycle, amount, pickup_frequency, grace_days, status, bin_count)
    VALUES (?, 'Standard Plan', 'monthly', 120, 1, 7, 'active', 1) ON DUPLICATE KEY UPDATE plan_code = plan_code`, [STANDARD_PLAN_CODE]);
  await connection.query(`INSERT INTO plan_prices (plan_id, amount, effective_from)
    SELECT p.id, 120, UTC_DATE() FROM plans p WHERE p.plan_code = ? AND NOT EXISTS (SELECT 1 FROM plan_prices pp WHERE pp.plan_id = p.id)`, [STANDARD_PLAN_CODE]);
};
