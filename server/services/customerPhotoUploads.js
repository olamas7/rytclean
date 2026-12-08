const { randomUUID } = require('node:crypto');
const { withTransaction } = require('../db');
const { fail } = require('./billingAccounts');
const { storePhoto, removePhoto, BIN_PHOTO_DIRECTORY } = require('../utils/customerHousePhoto');

const directoryFor = (type) => type === 'bin' ? BIN_PHOTO_DIRECTORY : undefined;
const validUploadId = (id) => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
const removeDraftFile = ({ photo_key: key, photo_type: type }) => removePhoto(key, directoryFor(type));

async function stageCustomerPhoto(owner, customerCode, type, file) {
  const uploadId = randomUUID();
  const directory = directoryFor(type);
  let photo;
  try {
    // Do disk I/O before locking; only ownership and the quota check use the transaction.
    photo = await storePhoto(file, directory);
    await withTransaction(async (connection) => {
      await connection.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [owner]);
      const [[quota]] = await connection.query('SELECT COUNT(*) AS total FROM customer_photo_uploads WHERE owner_id = ?', [owner]);
      if (Number(quota.total) >= 40) throw fail('Too many unsaved photos. Remove unused uploads or try again later.', 429);
      let customerId = null;
      if (customerCode) {
        const [[customer]] = await connection.query('SELECT id FROM customers WHERE customer_code = ?', [customerCode]);
        if (!customer) throw fail('Customer not found.', 404);
        customerId = customer.id;
      }
      await connection.query(`INSERT INTO customer_photo_uploads (upload_id, owner_id, customer_id, photo_type, photo_key, mime, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 2 HOUR))`, [uploadId, owner, customerId, type, photo.key, photo.mime]);
    });
    return { uploadId };
  } catch (error) {
    await removePhoto(photo?.key, directory);
    throw error;
  }
}

// Delete the draft rows in the same transaction that writes the customer photo metadata.
// A rollback preserves the uploads for retry; cleanup cannot remove a committed photo.
async function attachCustomerPhotos(connection, owner, customerId, changes) {
  const ids = changes.filter(({ uploadId }) => uploadId).map(({ uploadId }) => uploadId);
  if (!ids.length) return changes;
  const [rows] = await connection.query(`SELECT upload_id, customer_id, photo_type, photo_key, mime,
    expires_at > CURRENT_TIMESTAMP AS available FROM customer_photo_uploads
    WHERE owner_id = ? AND upload_id IN (?) ORDER BY upload_id FOR UPDATE`, [owner, ids]);
  const resolved = changes.map((change) => {
    if (!change.uploadId) return change;
    const row = rows.find(({ upload_id }) => upload_id === change.uploadId);
    if (!row || !Number(row.available) || row.photo_type !== change.type || row.customer_id !== customerId) {
      const error = fail(`The ${change.label} photo upload is no longer available. Retry the photo upload.`, 409);
      error.photoType = change.type;
      throw error;
    }
    return { ...change, saved: { key: row.photo_key, mime: row.mime } };
  });
  await connection.query('DELETE FROM customer_photo_uploads WHERE owner_id = ? AND upload_id IN (?)', [owner, ids]);
  return resolved;
}

async function discardCustomerPhoto(owner, uploadId) {
  const draft = await withTransaction(async (connection) => {
    const [[row]] = await connection.query('SELECT photo_key, photo_type FROM customer_photo_uploads WHERE owner_id = ? AND upload_id = ? FOR UPDATE', [owner, uploadId]);
    if (row) await connection.query('DELETE FROM customer_photo_uploads WHERE owner_id = ? AND upload_id = ?', [owner, uploadId]);
    return row;
  });
  if (draft) await removeDraftFile(draft);
}

async function sweepExpiredCustomerPhotos() {
  const drafts = await withTransaction(async (connection) => {
    const [rows] = await connection.query(`SELECT upload_id, photo_key, photo_type FROM customer_photo_uploads
      WHERE expires_at <= CURRENT_TIMESTAMP ORDER BY expires_at LIMIT 100 FOR UPDATE`);
    if (rows.length) await connection.query('DELETE FROM customer_photo_uploads WHERE upload_id IN (?)', [rows.map(({ upload_id }) => upload_id)]);
    return rows;
  });
  await Promise.all(drafts.map(removeDraftFile));
  return drafts.length;
}

function startCustomerPhotoCleanup() {
  let running = false;
  const cleanup = async () => {
    if (running) return;
    running = true;
    try {
      for (let batch = 0; batch < 10; batch += 1) if (await sweepExpiredCustomerPhotos() < 100) break;
    } catch { console.warn('Unable to clean up expired customer photo uploads.'); }
    finally { running = false; }
  };
  const timer = setInterval(cleanup, 15 * 60 * 1000);
  timer.unref();
  cleanup();
}
module.exports = { stageCustomerPhoto, attachCustomerPhotos, discardCustomerPhoto, sweepExpiredCustomerPhotos, startCustomerPhotoCleanup, validUploadId };
