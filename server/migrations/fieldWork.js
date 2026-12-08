module.exports = async function migrateFieldWork(connection) {
  const [[column]] = await connection.query(`SELECT COUNT(*) AS present FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customers' AND COLUMN_NAME = 'bin_count'`);
  if (!Number(column.present)) await connection.query('ALTER TABLE customers ADD COLUMN bin_count SMALLINT UNSIGNED NULL');
  await connection.query(`CREATE TABLE IF NOT EXISTS enumerator_locations (
    user_id INT PRIMARY KEY,
    shift_key CHAR(36) NOT NULL,
    started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at TIMESTAMP NULL DEFAULT NULL,
    latitude DECIMAL(10,7) NOT NULL,
    longitude DECIMAL(10,7) NOT NULL,
    accuracy DECIMAL(10,2) NOT NULL,
    captured_ms BIGINT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);
};
