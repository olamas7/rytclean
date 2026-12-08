module.exports = async function migrateStaffPhone(connection) {
  const [[column]] = await connection.query(`SELECT COUNT(*) AS present FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'staff_phone'`);
  if (!Number(column.present)) await connection.query('ALTER TABLE users ADD COLUMN staff_phone VARCHAR(10) NULL');
};
