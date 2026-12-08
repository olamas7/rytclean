module.exports = async function migrateCustomerAddressLength(connection) {
  const [[column]] = await connection.query(`SELECT CHARACTER_MAXIMUM_LENGTH AS length FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customers' AND COLUMN_NAME = 'address'`);
  if (column && Number(column.length) < 500) await connection.query('ALTER TABLE customers MODIFY COLUMN address VARCHAR(500) NULL');
};
