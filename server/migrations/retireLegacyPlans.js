module.exports = async function retireLegacyPlans(connection) {
  const [[column]] = await connection.query(`SELECT COUNT(*) AS present FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'plans' AND COLUMN_NAME = 'archived_at'`);
  if (!Number(column.present)) await connection.query('ALTER TABLE plans ADD COLUMN archived_at TIMESTAMP NULL DEFAULT NULL');

  await connection.beginTransaction();
  try {
    const [archived] = await connection.query(`UPDATE plans SET status = 'inactive', archived_at = COALESCE(archived_at, CURRENT_TIMESTAMP)
      WHERE plan_code IN ('HOME-BASIC', 'HOME-PLUS', 'BIZ-PRO') AND (archived_at IS NULL OR status <> 'inactive')`);
    const [[business]] = await connection.query("SELECT id, plan_code FROM plans WHERE plan_code = 'BIZ-PRO' FOR UPDATE");
    let deletedBusinessPro = false;
    if (business) {
      const { id, plan_code: code } = business;
      // Check code snapshots as well as foreign keys. Even an archived reference must survive.
      const [[usage]] = await connection.query(`SELECT
        EXISTS(SELECT 1 FROM customers WHERE plan_code = ?) OR
        EXISTS(SELECT 1 FROM customer_plan_history WHERE plan_id = ?) OR
        EXISTS(SELECT 1 FROM customer_plan_rates WHERE plan_id = ?) OR
        EXISTS(SELECT 1 FROM billing_subscriptions WHERE cycle_plan_id = ? OR cycle_plan_code = ?) OR
        EXISTS(SELECT 1 FROM billing_invoices WHERE plan_code = ?) OR
        EXISTS(SELECT 1 FROM customer_plan_requests WHERE plan_id = ? OR from_plan_id = ?) AS inUse`,
      [code, id, id, id, code, code, id, id]);
      if (!Number(usage.inUse)) {
        await connection.query('DELETE FROM plan_prices WHERE plan_id = ?', [id]);
        await connection.query('DELETE FROM plans WHERE id = ?', [id]);
        deletedBusinessPro = true;
      }
    }
    await connection.commit();
    return { markedInactive: archived.affectedRows, deletedBusinessPro };
  } catch (error) {
    await connection.rollback();
    throw error;
  }
};
