module.exports = async function migrate(connection) {
  await connection.query(`CREATE TABLE IF NOT EXISTS customer_plan_rates (
    history_id BIGINT NOT NULL, plan_id INT NOT NULL, effective_from DATE NOT NULL,
    amount_cents BIGINT NULL, updated_by_user_id INT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY(history_id, plan_id, effective_from),
    FOREIGN KEY(history_id) REFERENCES customer_plan_history(id) ON DELETE CASCADE,
    FOREIGN KEY(plan_id) REFERENCES plans(id) ON DELETE RESTRICT)`);
};
