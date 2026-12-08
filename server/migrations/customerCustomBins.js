module.exports = async function migrateCustomerCustomBins(connection) {
  const [[column]] = await connection.query(`SELECT DATA_TYPE AS dataType, NUMERIC_SCALE AS scale FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customers' AND COLUMN_NAME = 'custom_plan_bin_count'`);
  if (!column) await connection.query('ALTER TABLE customers ADD COLUMN custom_plan_bin_count DECIMAL(7,2) UNSIGNED NULL');
  else if (column.dataType === 'smallint' && Number(column.scale) === 0) {
    await connection.query('ALTER TABLE customers MODIFY COLUMN custom_plan_bin_count DECIMAL(7,2) UNSIGNED NULL');
  }
};
