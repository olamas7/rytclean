module.exports = async function migratePrepaidAnniversaryBilling(connection) {
  const [columns] = await connection.query(`SELECT COLUMN_NAME FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_subscriptions' AND COLUMN_NAME = 'prepaid_anniversary'`);
  if (!columns.length) await connection.query('ALTER TABLE billing_subscriptions ADD COLUMN prepaid_anniversary TINYINT(1) NOT NULL DEFAULT 0');
};
