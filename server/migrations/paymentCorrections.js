// Staff-only reassignment of already verified payments. Schema setup posts nothing.
module.exports = async function migrate(connection) {
  await connection.query(`CREATE TABLE IF NOT EXISTS payment_corrections (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, gateway_id BIGINT NOT NULL, destination_id INT NOT NULL,
    status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
    open_gateway_id BIGINT GENERATED ALWAYS AS (CASE WHEN status <> 'rejected' THEN gateway_id END) STORED UNIQUE,
    confirmation_note VARCHAR(500) NOT NULL, requested_by INT NOT NULL, requested_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    reviewed_by INT NULL, reviewed_at DATETIME NULL, rejection_reason VARCHAR(500) NULL,
    reversal_id BIGINT NULL UNIQUE, replacement_id BIGINT NULL UNIQUE,
    FOREIGN KEY(gateway_id) REFERENCES gateway_payments(id) ON DELETE RESTRICT,
    FOREIGN KEY(destination_id) REFERENCES customers(id) ON DELETE RESTRICT,
    FOREIGN KEY(reversal_id) REFERENCES account_ledger(id) ON DELETE RESTRICT,
    FOREIGN KEY(replacement_id) REFERENCES account_ledger(id) ON DELETE RESTRICT
  )`);
};
