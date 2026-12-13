module.exports = async function migrateBillingVerificationMode(connection) {
  const [columns] = await connection.query(`SELECT TABLE_NAME AS tableName, COLUMN_NAME AS name FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('billing_settings', 'billing_subscriptions')`);
  const present = new Set(columns.map(({ tableName, name }) => `${tableName}.${name}`));
  if (!present.has('billing_settings.billing_live')) await connection.query('ALTER TABLE billing_settings ADD COLUMN billing_live TINYINT(1) NOT NULL DEFAULT 0');
  if (!present.has('billing_settings.billing_live_from')) await connection.query('ALTER TABLE billing_settings ADD COLUMN billing_live_from DATE NULL');
  if (!present.has('billing_subscriptions.anniversary_day')) await connection.query('ALTER TABLE billing_subscriptions ADD COLUMN anniversary_day TINYINT UNSIGNED NULL');
};
