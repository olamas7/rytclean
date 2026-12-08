const express = require('express');
const path = require('path');
const { createHash } = require('crypto');
const { withTransaction } = require('../db');
const { fail, audit, validDate } = require('../services/billingAccounts');
const { receiveHousePhoto, storePhoto, removePhoto, photoPath } = require('../utils/customerHousePhoto');
const router = express.Router();
const managers = ['Admin', 'Super Admin', 'Manager'];
const captureRoles = [...managers, 'Support', 'Staff'];
const isManager = (req) => managers.includes(req.staffRole) && managers.includes(req.user.role);
const owner = (req) => Number(req.user.user_id);
const directory = process.env.NODE_ENV === 'test' && process.env.FLEET_TEST_EVIDENCE_DIR
  ? path.join(process.env.FLEET_TEST_EVIDENCE_DIR, 'enumeration') : path.resolve(__dirname, '../uploads/enumeration-photos');
const fieldStates = ['unavailable', 'partial', 'completed'];
const reviewStates = ['pending', 'follow_up', 'confirmed'];
const numberId = (value) => { if (!/^[1-9]\d{0,9}$/.test(String(value)) || Number(value) > 2147483647) throw fail('Select a valid record.'); return Number(value); };
const text = (value, label, max) => {
  if (value == null) return '';
  if (typeof value !== 'string' || value.trim().length > max) throw fail(`Enter a valid ${label} (up to ${max} characters).`);
  return value.trim();
};
const fields = `v.id, v.enumerator_id AS enumeratorId, u.fullname AS enumeratorName, c.customer_code AS customerCode,
  v.full_name AS fullName, v.phone, v.latitude, v.longitude, v.location_address AS locationAddress, v.notes,
  v.field_status AS fieldStatus, v.review_status AS reviewStatus, v.review_note AS reviewNote, v.version,
  v.reviewed_by AS reviewedBy, reviewer.fullname AS reviewerName, v.reviewed_at AS reviewedAt,
  v.created_at AS createdAt, v.field_saved_at AS fieldSavedAt, (v.photo_key IS NOT NULL) AS hasPhoto`;
const joins = `FROM enumeration_visits v JOIN users u ON u.id = v.enumerator_id
  LEFT JOIN users reviewer ON reviewer.id = v.reviewed_by LEFT JOIN customers c ON c.id = v.customer_id`;
const handle = (work) => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try { return await work(req, res); }
  catch (error) { return res.status(error.code === 'ER_DUP_ENTRY' ? 409 : error.status || 500).json({ code: 2, message: error.code === 'ER_DUP_ENTRY' ? 'This visit already exists. Refresh before retrying.' : error.status ? error.message : 'Unable to process the enumeration visit.' }); }
};
router.use('/enumeration', (req, res, next) => captureRoles.includes(req.staffRole) && captureRoles.includes(req.user.role)
  ? next() : res.status(403).json({ code: 2, message: 'Enumeration staff access is required.' }));
function access(req, record) {
  if (!record || (Number(record.enumeratorId) !== owner(req) && !isManager(req))) throw fail('Enumeration visit not found.', 404);
}
function managerOnly(req) { if (!isManager(req)) throw fail('Manager or administrator access is required.', 403); }

router.get('/enumeration', handle(async (req, res) => {
  const { scope = 'mine', from = '', to = '', enumerator = '', field = '', review = '', sort = 'newest', page = '0', limit = '25' } = req.query;
  if (scope === 'review') managerOnly(req);
  if (!['mine', 'review'].includes(scope) || !['newest', 'oldest'].includes(sort) || !['10', '25', '50', '100'].includes(limit) || typeof page !== 'string' || !/^\d{1,7}$/.test(page)) throw fail('Select valid report options.');
  if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) throw fail('Enter a valid date range.');
  if ((field && !fieldStates.includes(field)) || (review && !reviewStates.includes(review))) throw fail('Select a valid status.');
  const where = []; const params = [];
  if (scope === 'mine' || enumerator) { where.push('v.enumerator_id = ?'); params.push(scope === 'mine' ? owner(req) : numberId(enumerator)); }
  if (field) { where.push('v.field_status = ?'); params.push(field); }
  if (review) { where.push('v.review_status = ?'); params.push(review); }
  if (from) { where.push('UNIX_TIMESTAMP(v.field_saved_at) >= ?'); params.push(Date.parse(from) / 1000); }
  if (to) { where.push('UNIX_TIMESTAMP(v.field_saved_at) < ?'); params.push(Date.parse(to) / 1000 + 86400); }
  const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const direction = sort === 'oldest' ? 'ASC' : 'DESC';
  const data = await withTransaction(async (connection) => {
    const [[counts]] = await connection.query(`SELECT COUNT(*) AS total FROM enumeration_visits v ${filter}`, params);
    const total = Number(counts.total), size = Number(limit);
    const currentPage = Math.min(Number(page), Math.max(0, Math.ceil(total / size) - 1));
    // The list/report does not expose phone numbers, GPS coordinates or review notes.
    const [visits] = await connection.query(`SELECT v.id, v.full_name AS fullName, c.customer_code AS customerCode,
      v.enumerator_id AS enumeratorId, u.fullname AS enumeratorName, v.field_status AS fieldStatus, v.review_status AS reviewStatus,
      reviewer.fullname AS reviewerName, v.reviewed_by AS reviewedBy, v.reviewed_at AS reviewedAt, v.field_saved_at AS fieldSavedAt,
      v.created_at AS createdAt, (v.latitude IS NOT NULL AND v.longitude IS NOT NULL) AS hasGps, (v.photo_key IS NOT NULL) AS hasPhoto
      ${joins} ${filter} ORDER BY v.field_saved_at ${direction}, v.id ${direction} LIMIT ? OFFSET ?`, [...params, size, currentPage * size]);
    const [enumerators] = scope === 'review' ? await connection.query(`SELECT DISTINCT u.id, u.fullname AS name
      FROM enumeration_visits v JOIN users u ON u.id = v.enumerator_id ORDER BY name, id`) : [[]];
    return { rows: visits, total, page: currentPage, limit: size, enumerators };
  });
  return res.json({ code: 1, data });
}));

router.get('/enumeration/:id', handle(async (req, res) => {
  const record = await withTransaction(async (connection) => (await connection.query(`SELECT ${fields} ${joins} WHERE v.id = ?`, [numberId(req.params.id)]))[0][0]);
  access(req, record);
  return res.json({ code: 1, data: record });
}));

router.get('/enumeration/:id/photo', handle(async (req, res) => {
  const record = await withTransaction(async (connection) => (await connection.query('SELECT enumerator_id AS enumeratorId, photo_key, photo_mime FROM enumeration_visits WHERE id = ?', [numberId(req.params.id)]))[0][0]);
  access(req, record);
  const filename = photoPath(record.photo_key, directory);
  if (!filename || !['image/jpeg', 'image/png', 'image/webp'].includes(record.photo_mime)) throw fail('No photo saved.', 404);
  res.set('X-Content-Type-Options', 'nosniff');
  return res.type(record.photo_mime).sendFile(filename, { cacheControl: false }, (error) => {
    if (error && !res.headersSent) res.status(error.code === 'ENOENT' ? 404 : 500).json({ code: 2, message: 'Photo unavailable.' });
  });
}));

async function save(req, res) {
  const id = req.params.id ? numberId(req.params.id) : null;
  const body = req.body || {}, enumerator = owner(req);
  const fullName = text(body.fullName, 'customer name', 150).toUpperCase();
  const phone = text(body.phone, 'phone number', 10);
  const notes = text(body.notes, 'notes', 500);
  const locationAddress = text(body.locationAddress, 'location address', 255);
  const customerCode = text(body.customerCode, 'customer ID', 40);
  if (phone && !/^\d{10}$/.test(phone)) throw fail('Enter a ten-digit phone number or leave it blank.');
  if (!['unavailable', 'collect'].includes(body.outcome)) throw fail('Select a visit outcome.');
  const lat = body.latitude, lng = body.longitude;
  const hasCoord = (value) => value != null && (typeof value !== 'string' || value.trim() !== '');
  const validCoord = (value, bound) => ['string', 'number'].includes(typeof value) && hasCoord(value) && Number.isFinite(Number(value)) && Math.abs(Number(value)) <= bound;
  const hasGps = validCoord(lat, 90) && validCoord(lng, 180);
  if ((hasCoord(lat) || hasCoord(lng)) && !hasGps) throw fail('Enter a valid latitude and longitude, or leave both blank.');
  const remove = body.removeHousePhoto === true || body.removeHousePhoto === 'true';
  if (remove && req.file) throw fail('Choose to remove or replace the photo, not both.');
  const unavailable = body.outcome === 'unavailable';
  if (unavailable && (fullName || phone || req.file)) throw fail('Use information collected to save a visit with customer details or a photo.');
  if (id === null && (typeof body.requestKey !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(body.requestKey))) throw fail('Reload to obtain a valid request key.');
  const key = body.requestKey;
  const latitude = hasGps ? Number(lat) : null, longitude = hasGps ? Number(lng) : null;
  const fingerprint = createHash('sha256').update(JSON.stringify([fullName, phone, notes, locationAddress, customerCode, latitude, longitude, unavailable])).update(req.file?.buffer || '').digest('hex');
  let photo;
  try {
    const saved = await withTransaction(async (connection) => {
      let record;
      // Serialize initial entries on the enumerator so repeated uploads cannot create a second visit.
      if (!id) {
        await connection.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [enumerator]);
        const [[previous]] = await connection.query('SELECT id, request_fingerprint, field_status AS fieldStatus FROM enumeration_visits WHERE enumerator_id = ? AND request_key = ?', [enumerator, key]);
        if (previous) {
          if (previous.request_fingerprint !== fingerprint) throw fail('This request key has already been used for a different visit.', 409);
          return { id: previous.id, fieldStatus: previous.fieldStatus, repeated: true };
        }
      } else {
        [[record]] = await connection.query('SELECT * FROM enumeration_visits WHERE id = ? FOR UPDATE', [id]);
        if (!record || Number(record.enumerator_id) !== enumerator) throw fail('Your enumeration visit was not found.', 404);
        if (record.review_status === 'confirmed') throw fail('This visit has been confirmed. Start a new visit for further work.', 409);
        if (numberId(body.version) !== record.version) throw fail('This visit changed. Refresh before editing again.', 409);
      }
      const [[customer]] = customerCode ? await connection.query('SELECT id FROM customers WHERE customer_code = ?', [customerCode]) : [[]];
      if (customerCode && !customer) throw fail('Enter an existing customer ID or leave it blank.');
      const hasPhoto = Boolean(req.file || (!remove && record?.photo_key));
      if (unavailable && hasPhoto) throw fail('Remove the saved photo or choose information collected.');
      if (!unavailable && !fullName && !phone && !hasGps && !hasPhoto && !notes && !locationAddress && !customer) throw fail('Enter something collected or record the client as unavailable.');
      const fieldStatus = unavailable ? 'unavailable' : fullName && phone && hasGps && hasPhoto ? 'completed' : 'partial';
      if (req.file) photo = await storePhoto(req.file, directory);
      const photoKey = photo?.key || (!remove && record?.photo_key) || null;
      const photoMime = photo?.mime || (!remove && record?.photo_mime) || null;
      const params = [customer?.id ?? null, fullName, phone, latitude, longitude, locationAddress, photoKey, photoMime, notes, fieldStatus];
      let savedId = id;
      if (id) {
        await connection.query(`UPDATE enumeration_visits SET customer_id=?, full_name=?, phone=?, latitude=?, longitude=?, location_address=?,
          photo_key=?, photo_mime=?, notes=?, field_status=?, review_status='pending', version=version+1, field_saved_at=CURRENT_TIMESTAMP WHERE id=?`, [...params, id]);
      } else {
        const [result] = await connection.query(`INSERT INTO enumeration_visits (customer_id, full_name, phone, latitude, longitude, location_address,
          photo_key, photo_mime, notes, field_status, enumerator_id, request_key, request_fingerprint) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [...params, enumerator, key, fingerprint]);
        savedId = result.insertId;
      }
      await audit(connection, enumerator, 'SAVE_ENUMERATION_VISIT', { visitId: savedId, fieldStatus });
      return { id: savedId, fieldStatus, previousPhoto: record?.photo_key && record.photo_key !== photoKey ? record.photo_key : null };
    });
    await removePhoto(saved.previousPhoto, directory);
    const { previousPhoto, ...data } = saved;
    return res.json({ code: 1, data });
  } catch (error) { await removePhoto(photo?.key, directory); throw error; }
}
router.post('/enumeration', receiveHousePhoto, handle(save));
router.patch('/enumeration/:id', receiveHousePhoto, handle(save));
router.post('/enumeration/:id/review', handle(async (req, res) => {
  managerOnly(req);
  const id = numberId(req.params.id), version = numberId(req.body?.version);
  const status = req.body?.decision;
  if (!['confirmed', 'follow_up'].includes(status)) throw fail('Select a review decision.');
  const note = text(req.body.note, 'review note', 500);
  if (status === 'follow_up' && !note) throw fail('Enter a reason for follow-up.');
  await withTransaction(async (connection) => {
    const [[visit]] = await connection.query('SELECT * FROM enumeration_visits WHERE id = ? FOR UPDATE', [id]);
    if (!visit) throw fail('Enumeration visit not found.', 404);
    if (visit.version !== version || visit.review_status !== 'pending') throw fail('The visit changed or has already been reviewed. Refresh first.', 409);
    if (status === 'confirmed' && visit.field_status !== 'completed') throw fail('Only a completed visit can be confirmed. Send this visit for follow-up.');
    await connection.query('UPDATE enumeration_visits SET review_status=?, reviewed_by=?, review_note=?, reviewed_at=CURRENT_TIMESTAMP, version=version+1 WHERE id=?', [status, owner(req), note, id]);
    await audit(connection, owner(req), 'REVIEW_ENUMERATION_VISIT', { visitId: id, reviewStatus: status, note });
  });
  return res.json({ code: 1 });
}));

module.exports = router;
