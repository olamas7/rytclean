module.exports = async function migrate(connection) {
  await connection.query(`CREATE TABLE IF NOT EXISTS customer_portal_accounts (
    customer_id INT PRIMARY KEY, user_id INT NOT NULL UNIQUE, verified_phone VARCHAR(10) NOT NULL,
    failed_logins INT NOT NULL DEFAULT 0, locked_until DATETIME NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE RESTRICT,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE RESTRICT)`);
  await connection.query(`CREATE TABLE IF NOT EXISTS customer_activation_codes (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, customer_id INT NOT NULL, phone VARCHAR(10) NOT NULL,
    challenge_hash CHAR(64) NOT NULL UNIQUE, code_hash CHAR(64) NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'sending', attempts INT NOT NULL DEFAULT 0,
    expires_at DATETIME NOT NULL, setup_hash CHAR(64) NULL UNIQUE, setup_expires_at DATETIME NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX customer_activation_rate(customer_id, created_at),
    INDEX customer_activation_phone(phone, created_at),
    FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE RESTRICT)`);
  await connection.query(`CREATE TABLE IF NOT EXISTS customer_plan_requests (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, customer_id INT NOT NULL, from_plan_id INT NOT NULL, plan_id INT NOT NULL,
    quoted_amount_cents BIGINT NOT NULL, quoted_effective_date DATE NOT NULL, reason VARCHAR(500) NOT NULL DEFAULT '',
    status VARCHAR(20) NOT NULL DEFAULT 'pending', request_key VARCHAR(80) NOT NULL UNIQUE,
    reviewed_by INT NULL, review_note VARCHAR(500) NULL, effective_date DATE NULL, approved_amount_cents BIGINT NULL,
    reviewed_at DATETIME NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    open_customer_id INT GENERATED ALWAYS AS (CASE WHEN status = 'pending' THEN customer_id ELSE NULL END) STORED,
    UNIQUE KEY customer_pending_plan_request(open_customer_id),
    FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE RESTRICT,
    FOREIGN KEY(from_plan_id) REFERENCES plans(id) ON DELETE RESTRICT,
    FOREIGN KEY(plan_id) REFERENCES plans(id) ON DELETE RESTRICT,
    FOREIGN KEY(reviewed_by) REFERENCES users(id) ON DELETE RESTRICT)`);
};
