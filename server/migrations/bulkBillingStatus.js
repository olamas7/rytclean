module.exports = async function migrateBulkBillingStatus(connection) {
  const [columns] = await connection.query(`SELECT COLUMN_NAME FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_subscriptions' AND COLUMN_NAME = 'status_revision'`);
  if (!columns.length) await connection.query('ALTER TABLE billing_subscriptions ADD COLUMN status_revision INT UNSIGNED NOT NULL DEFAULT 0');
};
