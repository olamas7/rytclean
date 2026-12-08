module.exports = async function migrateRequiredPasswordChange(connection) {
  const [[column]] = await connection.query(`SELECT COUNT(*) AS present FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'must_change_password'`);
  // Existing accounts start pending once; repeated deployment must not mark them again.
  if (!Number(column.present)) await connection.query('ALTER TABLE users ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 1');
};
