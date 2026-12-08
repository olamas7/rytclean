module.exports = async function migrateCustomerBinRateNote(connection) {
  const [[column]] = await connection.query(`SELECT COUNT(*) AS present FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customers' AND COLUMN_NAME = 'bin_rate_note'`);
  if (!Number(column.present)) await connection.query('ALTER TABLE customers ADD COLUMN bin_rate_note VARCHAR(500) NULL');
};
