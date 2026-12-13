module.exports = async function migrateTallyBilling(connection) {
  const [columns] = await connection.query(`SELECT TABLE_NAME AS tableName, COLUMN_NAME AS name FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('billing_subscriptions', 'billing_invoices')`);
  const present = new Set(columns.map(({ tableName, name }) => `${tableName}.${name}`));
  if (!present.has('billing_subscriptions.tally_start')) await connection.query('ALTER TABLE billing_subscriptions ADD COLUMN tally_start DATE NULL');
  if (!present.has('billing_subscriptions.tally_next_cycle')) await connection.query('ALTER TABLE billing_subscriptions ADD COLUMN tally_next_cycle DATE NULL');
  if (!present.has('billing_subscriptions.tally_anchor_day')) await connection.query('ALTER TABLE billing_subscriptions ADD COLUMN tally_anchor_day TINYINT UNSIGNED NULL');
  if (!present.has('billing_subscriptions.tally_bill_on')) await connection.query('ALTER TABLE billing_subscriptions ADD COLUMN tally_bill_on DATE NULL');
  if (!present.has('billing_invoices.tally_bins')) await connection.query('ALTER TABLE billing_invoices ADD COLUMN tally_bins INT UNSIGNED NULL');
  await connection.query(`CREATE TABLE IF NOT EXISTS tally_switch_requests (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, customer_id INT NOT NULL, requested_by INT NOT NULL,
    requested_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
    reviewed_by INT NULL, reviewed_at TIMESTAMP NULL, note VARCHAR(500) NULL, effective_from DATE NULL,
    pending_customer_id INT GENERATED ALWAYS AS (CASE WHEN status = 'pending' THEN customer_id END) STORED UNIQUE,
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT
  )`);
  await connection.query(`CREATE TABLE IF NOT EXISTS tally_pickups (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, customer_id INT NOT NULL, collected_on DATE NOT NULL, bins SMALLINT UNSIGNED NOT NULL, recorded_bins SMALLINT UNSIGNED NOT NULL,
    recorded_by INT NOT NULL, recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, note VARCHAR(500) NULL,
    request_key VARCHAR(100) NOT NULL UNIQUE, fleet_stop_id BIGINT NULL UNIQUE, invoice_id BIGINT NULL, voided TINYINT(1) NOT NULL DEFAULT 0,
    INDEX idx_tally_cycle (customer_id, collected_on, id),
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT,
    FOREIGN KEY (fleet_stop_id) REFERENCES fleet_stops(id) ON DELETE RESTRICT,
    FOREIGN KEY (invoice_id) REFERENCES billing_invoices(id) ON DELETE RESTRICT
  )`);
};
