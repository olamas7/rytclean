module.exports = async function migrate(connection) {
  await connection.query(`CREATE TABLE IF NOT EXISTS enumeration_visits (
    id INT AUTO_INCREMENT PRIMARY KEY,
    enumerator_id INT NOT NULL, customer_id INT NULL,
    full_name VARCHAR(150) NOT NULL DEFAULT '', phone VARCHAR(10) NOT NULL DEFAULT '',
    latitude DECIMAL(10,7) NULL, longitude DECIMAL(10,7) NULL, location_address VARCHAR(255) NOT NULL DEFAULT '',
    photo_key VARCHAR(80) NULL, photo_mime VARCHAR(30) NULL, notes VARCHAR(500) NOT NULL DEFAULT '',
    field_status VARCHAR(24) NOT NULL, review_status VARCHAR(24) NOT NULL DEFAULT 'pending',
    reviewed_by INT NULL, reviewed_at TIMESTAMP NULL, review_note VARCHAR(500) NULL,
    request_key VARCHAR(80) NOT NULL, request_fingerprint CHAR(64) NOT NULL, version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    field_saved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY enumeration_request (enumerator_id, request_key),
    KEY enumeration_saved (field_saved_at, id), KEY enumeration_review (review_status, field_saved_at),
    FOREIGN KEY (enumerator_id) REFERENCES users(id) ON DELETE RESTRICT,
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT,
    FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE RESTRICT
  )`);
};
