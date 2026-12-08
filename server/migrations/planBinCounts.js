module.exports = async function migratePlanBinCounts(connection) {
  const [[column]] = await connection.query(`SELECT COUNT(*) AS present FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'plans' AND COLUMN_NAME = 'bin_count'`);
  if (!Number(column.present)) await connection.query('ALTER TABLE plans ADD COLUMN bin_count SMALLINT UNSIGNED NULL');
};
