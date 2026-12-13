const express = require('express');
const { performance } = require('node:perf_hooks');
const { runQuery, withTransaction } = require('../db');
const { receiveCustomerPhotos, receiveDraftPhoto, storePhoto, removePhoto, photoPath, BIN_PHOTO_DIRECTORY } = require('../utils/customerHousePhoto');
const { stageCustomerPhoto, attachCustomerPhotos, discardCustomerPhoto, validUploadId } = require('../services/customerPhotoUploads');
const { enrolCustomer, schedulePlan, dateText, fail, moneyCents, planAt, saveCustomerRate, audit, nextTermsDate } = require('../services/billingAccounts');
const { resolvePlanPrice } = require('../services/planPricing');
const { STANDARD_PLAN_CODE, quantityHundredths, standardEstimateCents } = require('../utils/standardBins');
const { normalizeAbbreviation } = require('../utils/zoneCustomerTags');
const router = express.Router();

const today = () => new Date().toISOString().slice(0, 10); // Ghana uses UTC year-round.
const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const coordinate = (value) => (typeof value !== 'string' && typeof value !== 'number') || String(value).trim() === '' ? NaN : Number(value);
const tagPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const binQuantity = (value) => value == null ? null : Number(value);
const serializeCustomer = (row) => ({ ...row, customPlanBinCount: binQuantity(row.customPlanBinCount) });
const invalidTag = 'Enter a tag ID of up to 40 letters, numbers, hyphens or underscores, starting with a letter or number.';
async function findCustomerTag(tag) {
  const [error, rows] = await runQuery('SELECT customer_code AS id, UPPER(full_name) AS fullName FROM customers WHERE customer_code = ?', [tag]);
  if (error) throw error;
  return rows[0] || null;
}

async function allocateZoneTag(connection, zoneCode) {
  const [[zone]] = await connection.query('SELECT id, status, abbreviation, next_tag_number FROM zones WHERE zone_code = ? FOR UPDATE', [zoneCode]);
  if (zone?.status !== 'active') throw fail('Select an active zone.');
  const prefix = normalizeAbbreviation(zone.abbreviation);
  if (!prefix) throw fail('This zone has no tag abbreviation. Ask a manager to set it in Zones & Routes before generating a tag.', 409);
  const [existing] = await connection.query(`SELECT RIGHT(RTRIM(customer_code), 3) AS suffix FROM customers
    WHERE customer_code LIKE CONCAT(?, '%') AND CHAR_LENGTH(RTRIM(customer_code)) = ?`, [prefix, prefix.length + 3]);
  const occupied = new Set(existing.map(({ suffix }) => suffix));
  let number = Number(zone.next_tag_number);
  const suffix = () => String(number).padStart(3, '0');
  for (; number <= 999; number += 1) {
    if (occupied.has(suffix())) continue;
    const tag = `${prefix}${suffix()}`;
    // Check the exact tag globally, including legacy tags entered under a different zone.
    const [[assigned]] = await connection.query('SELECT id FROM customers WHERE customer_code = ? LIMIT 1', [tag]);
    if (assigned) continue;
    await connection.query('UPDATE zones SET next_tag_number = ? WHERE id = ?', [number + 1, zone.id]);
    return tag;
  }
  throw fail('No unused tag numbers remain for this zone. Contact the office before registering another customer.', 409);
}

const mapFields = `c.customer_code AS id, UPPER(c.full_name) AS fullName, c.phone, c.address, z.name AS zoneName,
  c.category_id AS categoryId, cc.name AS categoryName, c.latitude, c.longitude,
  c.location_address AS locationAddress, c.location_description AS locationDescription`;
const customerFields = `c.customer_code AS id, UPPER(c.full_name) AS fullName, c.phone, c.email, c.address,
      c.zone_code AS zoneId, z.name AS zoneName, COALESCE(p.plan_code, c.plan_code) AS planId, p.name AS planName,
      (SELECT pp.plan_code FROM customer_plan_history h JOIN plans pp ON pp.id = h.plan_id WHERE h.customer_id = c.id AND h.effective_from > UTC_DATE() ORDER BY h.effective_from LIMIT 1) AS pendingPlanId,
      (SELECT pp.name FROM customer_plan_history h JOIN plans pp ON pp.id = h.plan_id WHERE h.customer_id = c.id AND h.effective_from > UTC_DATE() ORDER BY h.effective_from LIMIT 1) AS pendingPlanName,
      (SELECT DATE_FORMAT(h.effective_from, '%Y-%m-%d') FROM customer_plan_history h WHERE h.customer_id = c.id AND h.effective_from > UTC_DATE() ORDER BY h.effective_from LIMIT 1) AS pendingPlanDate,
      c.category_id AS categoryId, cc.name AS categoryName,
      DATE_FORMAT(COALESCE(c.joined_date, DATE(c.created_at)), '%Y-%m-%d') AS joinedDate,
      c.latitude, c.longitude, c.location_address AS locationAddress,
       c.location_description AS locationDescription, c.status, (c.house_photo_key IS NOT NULL) AS hasHousePhoto,
       (c.bin_photo_key IS NOT NULL) AS hasBinPhoto,
        c.bin_count AS binCount, CASE WHEN p.archived_at IS NULL AND p.plan_code <> '${STANDARD_PLAN_CODE}' THEN p.bin_count END AS planBinCount,
        c.custom_plan_bin_count AS customPlanBinCount,
        bs.status AS billingStatus, p.billing_cycle AS billingCycle, COALESCE(c.service_pickups_per_week, p.pickup_frequency) AS pickupFrequency,
       c.created_by_user_id AS createdByUserId, creator.fullname AS createdByName,
       c.updated_by_user_id AS updatedByUserId, editor.fullname AS updatedByName,
       CASE WHEN enumeration.activity_id IS NOT NULL THEN COALESCE(review.decision, 'pending') END AS enumerationReviewStatus,
       review.note AS enumerationReviewNote,
       (SELECT r.amount_cents FROM customer_plan_rates r WHERE r.history_id = ch.id AND r.plan_id = ch.plan_id AND r.effective_from <= UTC_DATE() ORDER BY r.effective_from DESC LIMIT 1) AS customRateCents,
        (SELECT r.amount_cents FROM customer_plan_rates r WHERE r.history_id = ch.id AND r.plan_id = ch.plan_id AND r.effective_from <= DATE_ADD(LAST_DAY(UTC_DATE()), INTERVAL 1 DAY) ORDER BY r.effective_from DESC LIMIT 1) AS nextCustomRateCents,
        CASE WHEN p.plan_code <> '${STANDARD_PLAN_CODE}' THEN
          (SELECT pp.amount FROM plan_prices pp WHERE pp.plan_id = p.id AND pp.effective_from <= UTC_DATE() ORDER BY pp.effective_from DESC LIMIT 1)
        END AS currentPlanAmount,
      EXISTS(SELECT 1 FROM account_ledger al WHERE al.customer_id = c.id) AS hasAccountEntries,
       DATE_FORMAT(c.next_pickup_date, '%Y-%m-%d') AS nextPickupDate, c.created_at, c.updated_at`;
const planJoins = `
     LEFT JOIN customer_plan_history ch ON ch.id = (SELECT h.id FROM customer_plan_history h WHERE h.customer_id = c.id AND h.effective_from <= UTC_DATE() ORDER BY h.effective_from DESC LIMIT 1)
      LEFT JOIN plans p ON p.id = COALESCE(ch.plan_id, (SELECT fallback.id FROM plans fallback WHERE fallback.plan_code = c.plan_code))`;
const categoryJoin = 'LEFT JOIN client_categories cc ON cc.id = c.category_id';
const zoneJoin = 'LEFT JOIN zones z ON z.zone_code = c.zone_code';
const customerJoins = `FROM customers c ${zoneJoin} ${planJoins} ${categoryJoin}`;
const selectionFields = 'chosenZone.status AS zoneStatus, chosenCategory.status AS categoryStatus, chosenPlan.status AS planStatus, chosenPlan.id AS chosenPlanId, chosenPlan.bin_count AS chosenBins, chosenPlan.name AS chosenPlanName';
const selectionJoins = `LEFT JOIN zones chosenZone ON chosenZone.zone_code = ?
    LEFT JOIN client_categories chosenCategory ON chosenCategory.id = ?
    LEFT JOIN plans chosenPlan ON chosenPlan.plan_code = ?`;
function validateSelection(values, selection, customer, retainPlan = false) {
  if (!values.zoneId) throw fail('Select a zone before saving the customer.');
  if (!selection.zoneStatus || (selection.zoneStatus !== 'active' && values.zoneId !== customer?.zone_code)) throw fail('Select an active zone.');
  if (!selection.categoryStatus || (selection.categoryStatus !== 'active' && values.categoryId !== Number(customer?.category_id))) throw fail('Select an active client category.');
  if (!retainPlan && (!selection.planStatus || (selection.planStatus !== 'active' && values.planId !== selection.currentPlan && values.planId !== selection.pendingPlan))) throw fail('Select an active plan.');
}
async function planBinsAtSave(connection, customerId) {
  const [[plan]] = await connection.query(`SELECT CASE WHEN p.archived_at IS NULL AND p.plan_code <> ? THEN p.bin_count END AS planBinCount
    FROM customers c ${planJoins} WHERE c.id = ?`, [STANDARD_PLAN_CODE, customerId]);
  return plan?.planBinCount ?? null;
}
const reviewJoins = `LEFT JOIN (
        SELECT JSON_UNQUOTE(JSON_EXTRACT(CASE WHEN JSON_VALID(details) THEN details END, '$.customerId')) AS customer_code, MAX(id) AS activity_id
        FROM activity_logs WHERE action IN ('REGISTER_CUSTOMER', 'UPDATE_CUSTOMER') GROUP BY customer_code
      ) enumeration ON enumeration.customer_code = c.customer_code
       LEFT JOIN customer_enumeration_reviews review ON review.activity_id = enumeration.activity_id`;
const detailJoins = `LEFT JOIN billing_subscriptions bs ON bs.customer_id = c.id
  LEFT JOIN users creator ON creator.id = c.created_by_user_id
  LEFT JOIN users editor ON editor.id = c.updated_by_user_id`;
const defaultOrder = 'c.created_at DESC, c.id DESC';
const sortFields = new Map(Object.entries({ fullName: 'c.full_name', phone: 'c.phone', categoryName: 'cc.name', planName: 'p.name',
  standardBinCount: `COALESCE(c.custom_plan_bin_count, CASE WHEN p.archived_at IS NULL AND p.plan_code <> '${STANDARD_PLAN_CODE}' THEN p.bin_count END)`, status: 'c.status' }));
function customerFilters(query) {
  const { search = '' } = query;
  if (typeof search !== 'string' || search.length > 255) return null;
  const where = [], params = [];
  for (const [key, column] of Object.entries({ status: 'c.status', zone: 'c.zone_code', plan: 'COALESCE(p.plan_code, c.plan_code)', category: 'c.category_id', enumeration: 'review.decision' })) {
    const value = query[key];
    if (value === undefined || value === 'all') continue;
    if (key === 'category' && value === 'unassigned') { where.push('c.category_id IS NULL'); continue; }
    if (typeof value !== 'string' || !value || value.length > 80 || (key === 'category' && !/^\d{1,10}$/.test(value))) return null;
    where.push(`${column} = ?`); params.push(value);
  }
  if (search.trim()) {
    const term = `%${search.trim().toLowerCase().replace(/[!%_]/g, '!$&')}%`;
    const columns = ['c.full_name', 'c.phone', 'c.email', 'c.customer_code', 'c.address', 'c.location_description', 'c.location_address'];
    where.push(`(${columns.map((column) => `LOWER(${column}) LIKE ? ESCAPE '!'`).join(' OR ')})`);
    params.push(...columns.map(() => term));
  }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params,
    plan: query.plan !== undefined && query.plan !== 'all', review: query.enumeration !== undefined && query.enumeration !== 'all' };
}

router.get('/customers', async (req, res) => {
  const { view, page = '0', limit = '10', sort = '', direction = 'asc' } = req.query;
  if (view === 'page') {
    res.set('Cache-Control', 'private, no-store');
    const filters = customerFilters(req.query);
    if (typeof page !== 'string' || !/^\d{1,7}$/.test(page) || !['10', '25', '50'].includes(limit)
      || !filters || (sort !== '' && !sortFields.has(sort)) || !['asc', 'desc'].includes(direction)) {
      return res.status(400).json({ code: 2, message: 'Invalid customer list options.' });
    }
    const { sql: filter, params } = filters;
    const order = sort ? `${sortFields.get(sort)} IS NULL, ${sortFields.get(sort)} ${direction === 'desc' ? 'DESC' : 'ASC'}, c.id DESC` : defaultOrder;
    const countJoins = `${filters.plan ? planJoins : ''} ${filters.review ? reviewJoins : ''}`;
    const pageJoins = `${['planName', 'standardBinCount'].includes(sort) && !filters.plan ? planJoins : ''} ${sort === 'categoryName' ? categoryJoin : ''} ${countJoins}`;
    try {
      const result = await withTransaction(async (connection) => {
        const [[count]] = await connection.query(`SELECT COUNT(*) AS total FROM customers c ${countJoins} ${filter}`, params);
        const total = Number(count.total), size = Number(limit);
        const currentPage = Math.min(Number(page), Math.max(0, Math.ceil(total / size) - 1));
        // Apply pagination before evaluating the per-customer billing/evidence projections.
        const [rows] = await connection.query(`SELECT ${customerFields} ${customerJoins} ${detailJoins} ${reviewJoins}
          JOIN (SELECT c.id FROM customers c ${pageJoins}
          ${filter} ORDER BY ${order} LIMIT ? OFFSET ?) page_ids ON page_ids.id = c.id ORDER BY ${order}`, [...params, size, currentPage * size]);
         return { data: rows.map(serializeCustomer), total, page: currentPage, limit: size };
      });
      return res.json({ code: 1, ...result });
    } catch {
      return res.status(500).json({ code: 2, message: 'Unable to load customers.' });
    }
  }
  if (view !== undefined) return res.status(400).json({ code: 2, message: 'Invalid customer view.' });
  const [err, rows] = await runQuery(`SELECT ${customerFields} ${customerJoins} ${detailJoins} ${reviewJoins} ORDER BY ${defaultOrder}`);
  if (err) return res.status(500).json({ code: 2, message: 'Unable to load customers.' });
   return res.json({ code: 1, data: rows.map(serializeCustomer), message: 'Customers loaded.' });
});

router.get('/customer-locations', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const filters = customerFilters(req.query);
  if (!filters) return res.status(400).json({ code: 2, message: 'Invalid customer map filters.' });
  const [err, rows] = await runQuery(`SELECT ${mapFields} FROM customers c ${zoneJoin} ${categoryJoin}
    ${filters.plan ? planJoins : ''} ${filters.review ? reviewJoins : ''} ${filters.sql}`, filters.params);
  if (err) return res.status(500).json({ code: 2, message: 'Unable to load customer locations.' });
  return res.json({ code: 1, data: rows });
});

router.get('/customer-tags', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const tag = typeof req.query.tag === 'string' ? req.query.tag.trim() : '';
  if (!tagPattern.test(tag)) return res.status(400).json({ code: 2, message: invalidTag });
  try {
    return res.json({ code: 1, data: await findCustomerTag(tag.toUpperCase()) });
  } catch {
    return res.status(500).json({ code: 2, message: 'Unable to check the customer tag.' });
  }
});

router.get('/customers/:id', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const [err, rows] = await runQuery(`SELECT ${customerFields}, c.bin_rate_note AS binRateNote ${customerJoins} ${detailJoins} ${reviewJoins} WHERE c.customer_code = ?`, [req.params.id]);
  if (err) return res.status(500).json({ code: 2, message: 'Unable to load customer.' });
  if (!rows.length) return res.status(404).json({ code: 2, message: 'Customer not found.' });
   return res.json({ code: 1, data: serializeCustomer(rows[0]) });
});

const photoTypes = [
  { type: 'house', field: 'housePhoto', slug: 'house-photo', column: 'house_photo', remove: 'removeHousePhoto', label: 'house / frontage' },
  { type: 'bin', field: 'binPhoto', slug: 'bin-photo', column: 'bin_photo', remove: 'removeBinPhoto', label: 'bin', directory: BIN_PHOTO_DIRECTORY }
];
router.post('/customer-photo-uploads/:type', receiveDraftPhoto, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { type } = req.params;
  const code = req.body.customerId ?? null;
  if (!photoTypes.some((photo) => photo.type === type) || (code !== null && (typeof code !== 'string' || !code.trim() || code.length > 40))) {
    return res.status(400).json({ code: 2, message: 'Select a valid customer and photo type.' });
  }
  try {
    const data = await stageCustomerPhoto(req.user.user_id, code?.trim(), type, req.file);
    return res.status(201).json({ code: 1, data });
  } catch (error) {
    return res.status(error.status || 500).json({ code: 2, message: error.status ? error.message : 'Unable to upload the photo. Try again.' });
  }
});
router.delete('/customer-photo-uploads/:id', async (req, res) => {
  if (!validUploadId(req.params.id)) return res.status(400).json({ code: 2, message: 'Select a valid photo upload.' });
  try {
    await discardCustomerPhoto(req.user.user_id, req.params.id);
    return res.json({ code: 1 });
  } catch {
    return res.status(500).json({ code: 2, message: 'Unable to discard the photo upload.' });
  }
});
for (const { slug, column, directory, label } of photoTypes) {
  router.get(`/customers/:id/${slug}`, async (req, res) => {
    const [err, rows] = await runQuery(`SELECT ${column}_key AS photoKey, ${column}_mime AS photoMime FROM customers WHERE customer_code = ?`, [req.params.id]);
    if (err) return res.status(500).json({ code: 2, message: `Unable to load ${label} photo.` });
    const photo = rows?.[0];
    const filename = photoPath(photo?.photoKey, directory);
    if (!filename || !['image/jpeg', 'image/png', 'image/webp'].includes(photo?.photoMime)) return res.status(404).json({ code: 2, message: `No ${label} photo has been saved.` });
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    res.type(photo.photoMime);
    return res.sendFile(filename, { cacheControl: false }, (error) => {
      if (error && !res.headersSent) res.status(error.code === 'ENOENT' ? 404 : 500).json({ code: 2, message: `Unable to load ${label} photo.` });
    });
  });
}

const saveCustomer = async (req, res) => {
  const saveStarted = performance.now();
  const editing = Boolean(req.params.id);
  const code = editing ? String(req.params.id).trim() : null;
  const tagInput = req.body.existingTagId;
  const tag = typeof tagInput === 'string' ? tagInput.trim() : '';
  if ((tagInput != null && typeof tagInput !== 'string') || (tag && !tagPattern.test(tag))) return res.status(400).json({ code: 2, message: invalidTag });
  if (editing && tag) return res.status(400).json({ code: 2, message: 'The customer tag ID cannot be changed.' });
  const existingTagId = tag.toUpperCase();
  const text = (key, fallback = '') => typeof req.body[key] === 'string' ? req.body[key].trim() : fallback;
  const standardCapture = Object.prototype.hasOwnProperty.call(req.body, 'standardBinCount');
  const standardHundredths = quantityHundredths(req.body.standardBinCount);
  if (standardCapture && (standardHundredths === null || Object.prototype.hasOwnProperty.call(req.body, 'customPlanBinCount'))) {
    return res.status(400).json({ code: 2, message: 'Enter 1 to 9,999 Standard Plan bins with up to two decimal places.' });
  }
  const retainPlan = editing && standardCapture;
  const requestedPlan = text('planId');
  if (!editing && !standardCapture && requestedPlan.toUpperCase() === STANDARD_PLAN_CODE) {
    return res.status(400).json({ code: 2, message: 'Select a bin quantity to register a Standard Plan customer.' });
  }
  const zoneSupplied = Object.prototype.hasOwnProperty.call(req.body, 'zoneId');
  const locationDescriptionSupplied = Object.prototype.hasOwnProperty.call(req.body, 'locationDescription');
  if (zoneSupplied && req.body.zoneId !== null && typeof req.body.zoneId !== 'string') {
    return res.status(400).json({ code: 2, message: 'Select a valid zone.' });
  }
  const values = {
    fullName: text('fullName').toUpperCase(), phone: text('phone'), email: text('email'),
    address: text('address', editing ? null : ''), zoneId: text('zoneId'), planId: standardCapture ? (editing ? '' : STANDARD_PLAN_CODE) : requestedPlan,
    categoryId: Number(req.body.categoryId), joinedDate: req.body.joinedDate ?? (editing ? null : today()),
    latitude: coordinate(req.body.latitude), longitude: coordinate(req.body.longitude),
    locationAddress: text('locationAddress'), locationDescription: text('locationDescription'), status: text('status', 'active'),
  };
  if (!/^\d{10}$/.test(values.phone)) {
    return res.json({ code: 2, message: 'Phone number must be exactly 10 digits.' });
  }
  if (((!editing || zoneSupplied) && !values.zoneId) || values.zoneId.length > 40) {
    return res.status(400).json({ code: 2, message: 'Select a zone before saving the customer.' });
  }
  if (!values.fullName || values.fullName.length > 150
    || values.email.length > 150 || (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email))
    || (!retainPlan && !values.planId)
    || values.planId.length > 60) {
    return res.json({ code: 2, message: 'Enter a valid customer name, phone and plan. Email is optional but must be valid when provided.' });
  }
  if (!Number.isSafeInteger(values.categoryId) || values.categoryId <= 0 || !isDate(values.joinedDate)) {
    return res.json({ code: 2, message: 'Select a client category and a valid joined date.' });
  }
  if (!Number.isFinite(values.latitude) || !Number.isFinite(values.longitude)
    || Math.abs(values.latitude) > 90 || Math.abs(values.longitude) > 180) {
    return res.json({ code: 2, message: 'Select a valid customer location.' });
  }
  if ((values.address?.length ?? 0) > 500 || values.locationAddress.length > 255 || values.locationDescription.length > 500
    || !['active', 'inactive'].includes(values.status)) {
    return res.status(400).json({ code: 2, message: 'Use up to 500 characters for address / location description and check the map address and status.' });
  }
  const binSupplied = Object.prototype.hasOwnProperty.call(req.body, 'binCount');
  const rawBins = req.body.binCount;
  if (binSupplied && rawBins !== null && rawBins !== '' &&
    (!['number', 'string'].includes(typeof rawBins) || !/^\d{1,4}$/.test(String(rawBins)))) {
    return res.status(400).json({ code: 2, message: 'Enter a whole bin quantity from 0 to 9,999, or leave it blank.' });
  }
  const binCount = rawBins == null || rawBins === '' ? null : Number(rawBins);
  const binRateNoteSupplied = Object.prototype.hasOwnProperty.call(req.body, 'binRateNote');
  const rawNote = req.body.binRateNote;
  if (binRateNoteSupplied && rawNote !== null && (typeof rawNote !== 'string' || rawNote.trim().length > 500)) {
    return res.status(400).json({ code: 2, message: 'Use up to 500 characters for Bin & Rate Notes.' });
  }
  const binRateNote = text('binRateNote') || null;
  const customBinSupplied = standardCapture || Object.prototype.hasOwnProperty.call(req.body, 'customPlanBinCount');
  const rawCustomBins = req.body.customPlanBinCount;
  if (!standardCapture && customBinSupplied && rawCustomBins !== null &&
    (!['number', 'string'].includes(typeof rawCustomBins) || !/^\d{1,4}$/.test(String(rawCustomBins)) || Number(rawCustomBins) < 1)) {
    return res.status(400).json({ code: 2, message: 'Enter a whole number from 1 to 9,999 for Custom Bins.' });
  }
  const customPlanBinCount = standardCapture ? standardHundredths / 100 : binQuantity(rawCustomBins);
  const params = [values.fullName, values.phone, values.email, values.address, values.zoneId, values.planId,
    values.categoryId, values.joinedDate, values.latitude, values.longitude, values.locationAddress,
    values.locationDescription, values.status, ...(binSupplied ? [binCount] : []), ...(customBinSupplied ? [customPlanBinCount] : []),
    ...(binRateNoteSupplied ? [binRateNote] : [])];
  const fields = `full_name = ?, phone = ?, email = ?, address = ?, zone_code = ?, plan_code = ?, category_id = ?, joined_date = ?, latitude = ?, longitude = ?, location_address = ?, location_description = ?, status = ?${binSupplied ? ', bin_count = ?' : ''}${customBinSupplied ? ', custom_plan_bin_count = ?' : ''}${binRateNoteSupplied ? ', bin_rate_note = ?' : ''}`;
  const hasRate = Object.prototype.hasOwnProperty.call(req.body, 'customPlanAmount');
  const photos = photoTypes.map((type) => ({ ...type, file: req.files?.[type.field]?.[0],
    uploadId: req.body[`${type.field}UploadId`],
    removing: req.body[type.remove] === true || req.body[type.remove] === 'true' }));
  const changedPhotos = photos.filter(({ file, removing, uploadId }) => file || removing || uploadId);
  const photoEvidence = (changes, customer) => Object.fromEntries(photos.map(({ field, column, type }) => {
    const changed = changes.find((item) => item.type === type);
    return [field === 'housePhoto' ? 'hasPhoto' : 'hasBinPhoto', Boolean(changed ? changed.saved?.key : customer?.[`${column}_key`])];
  }));
  try {
    const rateInput = req.body.customPlanAmount;
    if (hasRate && typeof rateInput !== 'string' && typeof rateInput !== 'number') throw fail('Enter a valid customer-specific amount.');
    const customAmount = !hasRate || rateInput === '' ? null : moneyCents(rateInput);
    for (const photo of photos) {
      if (photo.uploadId != null && !validUploadId(photo.uploadId)) throw fail(`Invalid ${photo.label} photo upload.`);
      if (Number(Boolean(photo.file)) + Number(Boolean(photo.uploadId)) + Number(photo.removing) > 1) {
        throw fail(`Choose a single change for the ${photo.label} photo.`);
      }
    }
    // Wait for all writes to finish so a failed upload cannot race rollback cleanup.
    const writes = await Promise.allSettled(changedPhotos.filter(({ file }) => file).map(async (photo) => {
      photo.saved = await storePhoto(photo.file, photo.directory);
    }));
    const failedWrite = writes.find(({ status }) => status === 'rejected');
    if (failedWrite) throw failedWrite.reason;
    const photoFields = changedPhotos.map(({ column }) => `, ${column}_key = ?, ${column}_mime = ?`).join('');
    const saveParams = (changes) => [...params, ...changes.flatMap(({ saved }) => [saved?.key || null, saved?.mime || null])];
    for (let attempt = 0; attempt < 25; attempt += 1) {
        let id = editing ? code : existingTagId;
      try {
        const saved = await withTransaction(async (connection) => {
          if (editing) {
            const [[customer]] = await connection.query('SELECT * FROM customers WHERE customer_code = ? FOR UPDATE', [id]);
            if (!customer) throw fail('Customer not found.', 404);
            const zoneCode = zoneSupplied ? values.zoneId : customer.zone_code;
             const [[selection]] = await connection.query(`SELECT ${selectionFields}, COALESCE(p.plan_code, c.plan_code) AS currentPlan,
               CASE WHEN p.archived_at IS NULL AND p.plan_code <> '${STANDARD_PLAN_CODE}' THEN p.bin_count END AS currentBins,
              (SELECT pp.plan_code FROM customer_plan_history h JOIN plans pp ON pp.id = h.plan_id WHERE h.customer_id = c.id
                AND h.effective_from > UTC_DATE() ORDER BY h.effective_from LIMIT 1) AS pendingPlan
              FROM customers c ${planJoins} ${selectionJoins} WHERE c.id = ?`, [zoneCode, values.categoryId, values.planId, customer.id]);
            validateSelection({ ...values, zoneId: zoneCode }, selection, customer, retainPlan);
            const { currentPlan, pendingPlan } = selection;
            if (values.joinedDate !== dateText(customer.joined_date || customer.created_at)) {
              const [[account]] = await connection.query(`SELECT EXISTS(SELECT 1 FROM billing_subscriptions WHERE customer_id = ? AND status = 'active')
                OR EXISTS(SELECT 1 FROM account_ledger WHERE customer_id = ?) AS dateLocked`, [customer.id, customer.id]);
              if (account.dateLocked) throw fail('Joined date cannot change after billing is activated or account entries have been posted.');
            }
            if (currentPlan === STANDARD_PLAN_CODE && customBinSupplied && customPlanBinCount === null) throw fail('The Standard Plan requires a bin quantity.');
            const changingPlan = !retainPlan && values.planId !== (pendingPlan || currentPlan);
            const financeRoles = ['Admin', 'Super Admin', 'Manager', 'Accountant'];
            const canChangePlan = financeRoles.includes(req.user.role) && financeRoles.includes(req.staffRole);
            if (changingPlan && !canChangePlan) throw fail('Financial account access is required to change an existing customer’s plan.', 403);
            const attached = await attachCustomerPhotos(connection, req.user.user_id, customer.id, changedPhotos);
            const editParams = saveParams(attached);
            editParams[3] = values.address ?? customer.address ?? '';
            editParams[4] = zoneCode;
             editParams[5] = retainPlan ? customer.plan_code : currentPlan;
             if (!locationDescriptionSupplied) editParams[11] = customer.location_description;
            // IDs and pickup scheduling remain unchanged. Photo metadata and customer details commit together.
            await connection.query(`UPDATE customers SET ${fields}${photoFields}, updated_by_user_id = ? WHERE customer_code = ?`, [...editParams, req.user.user_id, id]);
            let rateEffectiveDate = null;
            if (hasRate) {
              if (!canChangePlan) throw fail('Financial account access is required to adjust an existing customer’s rate.', 403);
              const standard = currentPlan === STANDARD_PLAN_CODE;
              if ((pendingPlan && !(standard && pendingPlan === STANDARD_PLAN_CODE)) || changingPlan) throw fail('Save plan changes separately. Rates can only be adjusted for an existing plan without a scheduled switch.');
              if (standard && customAmount === null) throw fail('Enter an agreed monthly amount for the Standard Plan.');
               const [[billing]] = await connection.query('SELECT * FROM billing_subscriptions WHERE customer_id = ?', [customer.id]);
               let effective = nextTermsDate(billing);
               if (standard && retainPlan) {
                if (billing?.status === 'needs_review' && !billing.service_start) effective = values.joinedDate > today() ? values.joinedDate : today();
              }
              const plan = await planAt(connection, customer.id, standard ? effective : today());
              if (plan.billing_cycle !== 'monthly') throw fail('Customer-specific rates are supported for monthly plans only.');
              await saveCustomerRate(connection, customer, plan, customAmount, effective, req.user.user_id);
              rateEffectiveDate = effective;
            }
            const planEffectiveDate = changingPlan
              ? await schedulePlan(connection, { ...customer, plan_code: currentPlan }, values.planId, req.user.user_id) : null;
            if (planEffectiveDate) {
              await require('../services/smsNotifications').enqueue(connection, 'plan_change', { ...customer, full_name: values.fullName, phone: values.phone }, `plan:${customer.id}:${planEffectiveDate}:${values.planId}`, { plan: selection.chosenPlanName || values.planId, effectiveDate: planEffectiveDate });
            }
             const customBins = customBinSupplied ? customPlanBinCount : binQuantity(customer.custom_plan_bin_count);
            await audit(connection, req.user.user_id, 'UPDATE_CUSTOMER', {
              customerId: id, hasName: Boolean(values.fullName), hasPhone: /^\d{10}$/.test(values.phone),
              hasGps: true, binCount: binSupplied ? binCount : customer.bin_count,
              customPlanBinCount: customBins,
              planBinCount: customBins ?? (changingPlan ? await planBinsAtSave(connection, customer.id) : selection.currentBins), ...photoEvidence(attached, customer)
            });
            return { previousPhotos: changedPhotos.map(({ column, directory }) => [customer[`${column}_key`], directory]), planEffectiveDate, rateEffectiveDate };
          }
             const [[selection]] = await connection.query(`SELECT ${selectionFields} FROM (SELECT 1) seed ${selectionJoins}`, [values.zoneId, values.categoryId, values.planId]);
             validateSelection(values, selection);
             if (!existingTagId) id = await allocateZoneTag(connection, values.zoneId);
             const attached = await attachCustomerPhotos(connection, req.user.user_id, null, changedPhotos);
             const [created] = await connection.query(`INSERT INTO customers SET customer_code = ?, generated_zone_tag = ?, ${fields}${photoFields}, created_by_user_id = ?`, [id, Number(!existingTagId), ...saveParams(attached), req.user.user_id]);
           let agreed = customAmount;
           if (standardCapture && agreed === null) {
             const effective = values.joinedDate > today() ? values.joinedDate : today();
             const price = await resolvePlanPrice(connection, selection.chosenPlanId, effective);
             agreed = standardEstimateCents(moneyCents(price.amount), standardHundredths);
             if (!Number.isSafeInteger(agreed) || agreed > 9999999999) throw fail('The estimated price exceeds the supported amount. Enter an agreed amount.');
           }
            const firstBill = await enrolCustomer(connection, { id: created.insertId, customer_code: id, plan_code: values.planId, joined_date: values.joinedDate,
              status: values.status, phone: values.phone, full_name: values.fullName }, req.user.user_id, agreed);
           await audit(connection, req.user.user_id, 'REGISTER_CUSTOMER', {
             customerId: id, hasName: Boolean(values.fullName), hasPhone: /^\d{10}$/.test(values.phone), hasGps: true, binCount,
               idSource: existingTagId ? 'existing_tag' : 'generated', customPlanBinCount,
               planBinCount: customPlanBinCount ?? selection.chosenBins, ...photoEvidence(attached)
          });
          await require('../services/smsNotifications').enqueue(connection, 'registration', { id: created.insertId, customer_code: id, full_name: values.fullName, phone: values.phone }, `registration:${created.insertId}`);
            return { previousPhotos: [], planEffectiveDate: null, firstBill };
        });
         await Promise.all(saved.previousPhotos.map(([key, directory]) => removePhoto(key, directory)));
         res.set('Server-Timing', `multipart;dur=${req.customerPhotoMs.toFixed(1)}, save;dur=${(performance.now() - saveStarted).toFixed(1)}`);
          return res.json({ code: 1, data: { id, planEffectiveDate: saved.planEffectiveDate, ...(saved.firstBill && { firstBill: saved.firstBill }) }, message: saved.planEffectiveDate
           ? `Customer saved. Plan change takes effect on ${saved.planEffectiveDate}.`
           : saved.rateEffectiveDate ? `Customer saved. The agreed rate applies from ${saved.rateEffectiveDate}.`
           : editing ? 'Customer updated successfully.' : `Customer ${id} created successfully.` });
      } catch (error) {
          if (!editing && id && error.code === 'ER_DUP_ENTRY') {
           const existingCustomer = await findCustomerTag(id);
           if (existingCustomer) {
             if (!existingTagId) continue;
             const conflict = fail('This tag ID already belongs to a customer. Open that record instead of registering a duplicate.', 409);
             conflict.existingCustomer = existingCustomer;
             throw conflict;
           }
         }
        throw error;
      }
    }
    const error = new Error('Unable to allocate a customer ID. Please try again.');
    error.status = 503;
    throw error;
  } catch (error) {
     await Promise.all(changedPhotos.map(({ saved, directory }) => removePhoto(saved?.key, directory)));
     return res.status(error.status || 500).json({ code: 2, ...(error.photoType && { photoType: error.photoType }),
       ...(error.existingCustomer && { existingCustomer: error.existingCustomer }),
       message: error.status ? error.message : 'Unable to save customer and photos. Please try again.' });
  }
};

const readCustomerPhotos = (req, res, next) => {
  const started = performance.now();
  receiveCustomerPhotos(req, res, () => {
    req.customerPhotoMs = performance.now() - started;
    next();
  });
};
router.post('/customers', readCustomerPhotos, saveCustomer);
router.patch('/customers/:id', readCustomerPhotos, saveCustomer);
module.exports = router;
