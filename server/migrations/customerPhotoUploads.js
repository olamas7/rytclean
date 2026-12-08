module.exports = async function migrateCustomerPhotoUploads(connection) {
  await connection.query(`CREATE TABLE IF NOT EXISTS customer_photo_uploads (
    upload_id CHAR(36) PRIMARY KEY,
    owner_id INT NOT NULL,
    customer_id INT NULL,
    photo_type ENUM('house', 'bin') NOT NULL,
    photo_key VARCHAR(80) NOT NULL,
    mime VARCHAR(32) NOT NULL,
    expires_at TIMESTAMP NOT NULL,
    KEY customer_upload_owner (owner_id),
    KEY customer_upload_expiry (expires_at)
  )`);
};
