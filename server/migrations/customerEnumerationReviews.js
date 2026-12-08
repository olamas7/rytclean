module.exports = async function migrate(connection) {
  await connection.query(`CREATE TABLE IF NOT EXISTS customer_enumeration_reviews (
    activity_id BIGINT PRIMARY KEY,
    reviewed_by INT NOT NULL,
    decision ENUM('confirmed', 'follow_up') NOT NULL,
    note VARCHAR(500) NOT NULL DEFAULT '',
    reviewed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (activity_id) REFERENCES activity_logs(id) ON DELETE RESTRICT,
    FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE RESTRICT
  )`);
};
