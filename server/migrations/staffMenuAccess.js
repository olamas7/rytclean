module.exports = async function migrateStaffMenuAccess(connection) {
  const [[column]] = await connection.query(`SELECT COUNT(*) AS present FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'menu_access'`);
  if (!Number(column.present)) await connection.query('ALTER TABLE users ADD COLUMN menu_access JSON NULL');
};
