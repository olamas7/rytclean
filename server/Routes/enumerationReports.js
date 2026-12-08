const express = require('express');
const { runQuery, withTransaction } = require('../db');
const { validDate, fail, audit, lockCustomer, moneyCents, today } = require('../services/billingAccounts');
const { STANDARD_PLAN_CODE } = require('../utils/standardBins');
const router = express.Router();

const roles = ['Admin', 'Super Admin', 'Manager'];
const actions = { registered: 'REGISTER_CUSTOMER', updated: 'UPDATE_CUSTOMER' };
const activity = "a.action IN ('REGISTER_CUSTOMER', 'UPDATE_CUSTOMER')";
// Other activity log entries may contain plain text.
const details = 'CASE WHEN JSON_VALID(a.details) THEN a.details ELSE NULL END';
const json = (field) => `JSON_UNQUOTE(JSON_EXTRACT(${details}, '$.${field}'))`;
const customerCode = json('customerId');
// Use the quantity captured at the save, never Bins Observed or today's subscription.
const savedBinCount = json('planBinCount');
const decimalBins = `CAST(${savedBinCount} AS DECIMAL(6,2))`;
const subscriptionBins = `CASE WHEN ${savedBinCount} REGEXP '^[0-9]{1,4}([.][0-9]{1,2}){0,1}$'
  THEN CASE WHEN ${decimalBins} BETWEEN 1 AND 9999 THEN ${decimalBins} END END`;
const latest = (personal = false) => `SELECT ${customerCode} AS code, MAX(a.id) AS id FROM activity_logs a WHERE ${activity}
  AND ${customerCode} IS NOT NULL ${personal ? 'AND a.user_id = ?' : ''} GROUP BY ${customerCode}`;
const joins = `FROM activity_logs a LEFT JOIN users u ON u.id = a.user_id
  LEFT JOIN customers c ON c.customer_code = ${customerCode}
   LEFT JOIN (${latest()}) latest ON latest.code = ${customerCode}
  LEFT JOIN customer_enumeration_reviews r ON r.activity_id = a.id
  LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by`;
const selectFields = `CAST(a.id AS CHAR) AS id, a.user_id AS enumeratorId, u.fullname AS enumeratorName,
  ${customerCode} AS customerId, UPPER(c.full_name) AS customerName, a.action, a.id = latest.id AS isLatest,
  c.id AS clientRecordId, NULLIF(TRIM(c.full_name), '') IS NOT NULL AS currentName,
  c.phone REGEXP '^[0-9]{10}$' AS currentPhone, (c.latitude IS NOT NULL AND c.longitude IS NOT NULL AND
    ABS(c.latitude) <= 90 AND ABS(c.longitude) <= 180) AS currentGps, c.house_photo_key IS NOT NULL AS currentPhoto,
  UNIX_TIMESTAMP(a.created_at) AS eventSeconds, ${json('hasGps')} AS hasGps, ${json('hasPhoto')} AS hasPhoto,
  ${json('hasName')} AS hasName, ${json('hasPhone')} AS hasPhone, ${subscriptionBins} AS subscriptionBins, r.decision, r.note AS reviewNote,
  r.reviewed_by AS reviewerId, reviewer.fullname AS reviewerName, UNIX_TIMESTAMP(r.reviewed_at) AS reviewSeconds`;
const onlyManagers = (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  return roles.includes(req.user?.role) && roles.includes(req.staffRole) ? next() : res.status(403).json({ code: 2, message: 'Manager or administrator access is required.' });
};
router.use(['/reports/enumeration', '/reports/observed-bins', '/reports/bin-rate-review', '/reports/customer-notes'], onlyManagers);

const filters = (query, ownUserId) => {
  const personal = ownUserId != null;
  const { from, to, enumerator, activity: type, review, scope = 'activity', sort = 'newest', page = '0', limit = '25' } = query;
  if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) throw fail('Enter a valid date range. The start date must be on or before the end date.');
  if (type && !Object.prototype.hasOwnProperty.call(actions, type)) throw fail('Select a valid activity.');
  if (!['activity', 'latest'].includes(scope) || (review && !['pending', 'follow_up', 'confirmed', ...(personal ? ['superseded'] : [])].includes(review))) throw fail('Select a valid review status.');
  if (enumerator && (typeof enumerator !== 'string' || !/^[1-9]\d{0,9}$/.test(enumerator) || Number(enumerator) > 2147483647)) throw fail('Select a valid enumerator.');
  if (!['newest', 'oldest'].includes(sort) || typeof page !== 'string' || !/^\d{1,7}$/.test(page) || !['10', '25', '50', '100'].includes(limit)) throw fail('Select a valid sort or page size.');
  const where = [activity, `${customerCode} IS NOT NULL`]; const params = [];
  if (from) { where.push('UNIX_TIMESTAMP(a.created_at) >= ?'); params.push(Date.parse(from) / 1000); }
  if (to) { where.push('UNIX_TIMESTAMP(a.created_at) < ?'); params.push(Date.parse(to) / 1000 + 86400); }
  if (personal || enumerator) { where.push('a.user_id = ?'); params.push(personal ? ownUserId : Number(enumerator)); }
  if (type) { where.push('a.action = ?'); params.push(actions[type]); }
  if (scope === 'latest') where.push(personal ? 'a.id = own_latest.id' : 'a.id = latest.id AND c.id IS NOT NULL');
  if (review === 'pending') where.push('r.activity_id IS NULL AND a.id = latest.id AND c.id IS NOT NULL');
  else if (review === 'superseded') where.push('r.activity_id IS NULL AND (a.id <> latest.id OR c.id IS NULL)');
  else if (review) { where.push('r.decision = ?'); params.push(review); }
  return { where: where.join(' AND '), params, scope, direction: sort === 'oldest' ? 'ASC' : 'DESC', page: Number(page), limit: Number(limit) };
};
const savedFlag = (value) => value === 'true' ? true : value === 'false' ? false : null;
const iso = (seconds) => seconds == null ? null : new Date(Number(seconds) * 1000).toISOString();
function serialize(row) {
  const { action, eventSeconds, reviewSeconds, currentName, currentPhone, currentGps, currentPhoto, clientRecordId, decision, ...safe } = row;
  const hasRecord = clientRecordId != null;
  const isLatest = Boolean(row.isLatest);
  const saved = { name: savedFlag(row.hasName), phone: savedFlag(row.hasPhone), gps: savedFlag(row.hasGps), photo: savedFlag(row.hasPhoto) };
  const usesCurrent = isLatest && hasRecord && Object.values(saved).includes(null);
  const evidence = usesCurrent ? { name: Boolean(currentName), phone: Boolean(currentPhone), gps: Boolean(currentGps), photo: Boolean(currentPhoto) } : saved;
  return { ...safe, id: String(row.id), isLatest, hasRecord, subscriptionBins: row.subscriptionBins == null ? null : Number(row.subscriptionBins),
    activity: action === actions.registered ? 'registered' : 'updated',
    recordedAt: iso(eventSeconds), reviewedAt: iso(reviewSeconds), hasName: saved.name, hasPhone: saved.phone, hasGps: saved.gps, hasPhoto: saved.photo,
    evidence, usesCurrent, completeness: Object.values(evidence).includes(false) ? 'partial' : Object.values(evidence).includes(null) ? 'unknown' : 'complete',
    reviewStatus: decision || (isLatest && hasRecord ? 'pending' : 'superseded') };
}
const activityId = (value) => {
  if (typeof value !== 'string' || !/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > 9223372036854775807n) throw fail('Select a valid client activity.');
  return value;
};
const handle = (work) => async (req, res) => {
  try { await work(req, res); }
  catch (error) { return res.status(error.status || 500).json({ code: 2, message: error.status ? error.message : 'Unable to process the enumeration request.' }); }
};

router.get('/reports/observed-bins', handle(async (req, res) => {
  const { search = '', page = '0', limit = '25' } = req.query;
  if (typeof search !== 'string' || search.length > 150 || typeof page !== 'string' || !/^\d{1,7}$/.test(page) ||
      !['10', '25', '50', '100'].includes(limit)) throw fail('Enter a valid search or page size.');
  const term = search.trim().toLowerCase();
  const match = `%${term.replace(/[!%_]/g, '!$&')}%`;
  const source = `FROM customers c LEFT JOIN zones z ON z.zone_code = c.zone_code WHERE c.bin_count IS NOT NULL
    ${term ? "AND (LOWER(c.full_name) LIKE ? ESCAPE '!' OR LOWER(c.customer_code) LIKE ? ESCAPE '!' OR LOWER(z.name) LIKE ? ESCAPE '!')" : ''}`;
  const params = term ? [match, match, match] : [];
  const data = await withTransaction(async (connection) => {
    const [[counts]] = await connection.query(`SELECT COUNT(*) AS total, COALESCE(SUM(c.bin_count), 0) AS totalBins ${source}`, params);
    const total = Number(counts.total), size = Number(limit);
    const currentPage = Math.min(Number(page), Math.max(0, Math.ceil(total / size) - 1));
    const [rows] = await connection.query(`SELECT c.customer_code AS id, UPPER(c.full_name) AS name, z.name AS zoneName,
      c.bin_count AS observedBins, c.bin_rate_note AS binRateNote ${source} ORDER BY c.full_name, c.id LIMIT ? OFFSET ?`, [...params, size, currentPage * size]);
    return { total, totalBins: Number(counts.totalBins), page: currentPage, limit: size,
      rows: rows.map((row) => ({ ...row, observedBins: Number(row.observedBins) })) };
  });
  return res.json({ code: 1, data });
}));

router.get('/reports/customer-notes', handle(async (req, res) => {
  const { search = '', page = '0', limit = '25' } = req.query;
  if (typeof search !== 'string' || search.length > 150 || typeof page !== 'string' || !/^\d{1,7}$/.test(page) ||
      !['10', '25', '50', '100'].includes(limit)) throw fail('Enter a valid search or page size.');
  const term = search.trim().toLowerCase();
  const match = `%${term.replace(/[!%_]/g, '!$&')}%`;
  const source = `FROM customers c LEFT JOIN zones z ON z.zone_code = c.zone_code
    WHERE NULLIF(TRIM(c.bin_rate_note), '') IS NOT NULL
    ${term ? `AND (LOWER(c.full_name) LIKE ? ESCAPE '!' OR LOWER(c.customer_code) LIKE ? ESCAPE '!'
      OR LOWER(z.name) LIKE ? ESCAPE '!' OR LOWER(c.bin_rate_note) LIKE ? ESCAPE '!')` : ''}`;
  const params = term ? [match, match, match, match] : [];
  const data = await withTransaction(async (connection) => {
    const [[counts]] = await connection.query(`SELECT COUNT(*) AS total ${source}`, params);
    const total = Number(counts.total), size = Number(limit);
    const currentPage = Math.min(Number(page), Math.max(0, Math.ceil(total / size) - 1));
    const [rows] = await connection.query(`SELECT c.customer_code AS id, UPPER(c.full_name) AS name, z.name AS zoneName,
      c.bin_rate_note AS note ${source} ORDER BY c.full_name, c.id LIMIT ? OFFSET ?`, [...params, size, currentPage * size]);
    return { total, page: currentPage, limit: size, rows };
  });
  return res.json({ code: 1, data });
}));

router.get('/reports/bin-rate-review', handle(async (req, res) => {
  const { search = '', direction = 'all', page = '0', limit = '25' } = req.query;
  if (typeof search !== 'string' || search.length > 150 || !['all', 'below', 'above'].includes(direction) ||
      typeof page !== 'string' || !/^\d{1,7}$/.test(page) || !['10', '25', '50', '100'].includes(limit)) {
    throw fail('Enter a valid search, difference filter or page size.');
  }
  const asOf = today();
  const term = search.trim().toLowerCase();
  const match = `%${term.replace(/[!%_]/g, '!$&')}%`;
  const operator = { all: '<>', below: '<', above: '>' }[direction];
  const data = await withTransaction(async (connection) => {
    const [[price]] = await connection.query(`SELECT pp.amount FROM plans p JOIN plan_prices pp ON pp.plan_id = p.id
      WHERE p.plan_code = ? AND p.status = 'active' AND p.billing_cycle = 'monthly' AND pp.effective_from <= ?
      ORDER BY pp.effective_from DESC LIMIT 1`, [STANDARD_PLAN_CODE, asOf]);
    if (!price) throw fail('The Standard Plan needs a current monthly rate before differences can be compared.', 409);
    const rateCents = moneyCents(price.amount);
    // Look up the effective monthly terms, not receipts, a scheduled rate or an old frozen invoice.
    // Round exact DECIMAL multiplication to whole pesewas, matching the registration estimate.
    const differences = `FROM (
      SELECT t.*, ROUND(t.subscribedBins * ?, 0) AS expectedCents
      FROM (
        SELECT c.customer_code AS id, UPPER(c.full_name) AS name, c.status, z.name AS zoneName, c.bin_rate_note AS binRateNote,
          COALESCE(c.custom_plan_bin_count, CASE WHEN p.archived_at IS NULL AND p.plan_code <> ? THEN p.bin_count END) AS subscribedBins,
          CASE WHEN p.plan_code = ? THEN COALESCE(c.service_pickups_per_week, p.pickup_frequency) ELSE p.pickup_frequency END AS pickupsPerWeek,
          COALESCE((SELECT r.amount_cents FROM customer_plan_rates r WHERE r.history_id = h.id AND r.plan_id = p.id
            AND r.effective_from <= ? ORDER BY r.effective_from DESC LIMIT 1),
            CASE WHEN p.plan_code <> ? THEN (SELECT pp.amount * 100 FROM plan_prices pp
              WHERE pp.plan_id = p.id AND pp.effective_from <= ? ORDER BY pp.effective_from DESC LIMIT 1) END) AS actualCents
        FROM customers c LEFT JOIN zones z ON z.zone_code = c.zone_code
        LEFT JOIN customer_plan_history h ON h.id = (SELECT H2.id FROM customer_plan_history H2
          WHERE H2.customer_id = c.id AND H2.effective_from <= ? ORDER BY H2.effective_from DESC LIMIT 1)
        JOIN plans p ON p.id = COALESCE(h.plan_id, (SELECT fallback.id FROM plans fallback WHERE fallback.plan_code = c.plan_code))
        WHERE p.billing_cycle = 'monthly' AND COALESCE(c.joined_date, DATE(c.created_at)) <= ?
          ${term ? "AND (LOWER(c.full_name) LIKE ? ESCAPE '!' OR LOWER(c.customer_code) LIKE ? ESCAPE '!' OR LOWER(z.name) LIKE ? ESCAPE '!')" : ''}
      ) t WHERE t.subscribedBins BETWEEN 1 AND 9999
    ) comparison WHERE actualCents ${operator} expectedCents`;
    const params = [rateCents, STANDARD_PLAN_CODE, STANDARD_PLAN_CODE, asOf, STANDARD_PLAN_CODE, asOf, asOf, asOf,
      ...(term ? [match, match, match] : [])];
    const [[counts]] = await connection.query(`SELECT COUNT(*) AS total ${differences}`, params);
    const total = Number(counts.total), size = Number(limit);
    const currentPage = Math.min(Number(page), Math.max(0, Math.ceil(total / size) - 1));
    const [rows] = await connection.query(`SELECT *, actualCents - expectedCents AS differenceCents ${differences}
      ORDER BY ABS(differenceCents) DESC, name, id LIMIT ? OFFSET ?`, [...params, size, currentPage * size]);
    return { asOf, rateCents, total, page: currentPage, limit: size, rows: rows.map((row) => ({
      ...row, subscribedBins: Number(row.subscribedBins), expectedCents: Number(row.expectedCents),
      actualCents: Number(row.actualCents), differenceCents: Number(row.differenceCents)
    })) };
  });
  return res.json({ code: 1, data });
}));

const enumerationList = (personal = false) => handle(async (req, res) => {
    const actor = personal ? req.user.user_id : null;
    const filter = filters(personal ? { ...req.query, scope: 'latest', enumerator: undefined } : req.query, actor);
    const source = personal ? `${joins} JOIN (${latest(true)}) own_latest
      ON own_latest.code = ${customerCode}` : joins;
    const params = personal ? [actor, ...filter.params] : filter.params;
    const data = await withTransaction(async (connection) => {
       const latestOnly = filter.scope === 'latest';
       const [[counts]] = await connection.query(`SELECT COUNT(*) AS total,
         COUNT(CASE WHEN a.action = 'REGISTER_CUSTOMER' THEN 1 END) AS registered,
         COUNT(CASE WHEN a.action = 'UPDATE_CUSTOMER' THEN 1 END) AS updated
         ${latestOnly ? `, COALESCE(SUM(${subscriptionBins}), 0) AS totalBins, COUNT(${subscriptionBins}) AS withBins` : ''}
         ${source} WHERE ${filter.where}`, params);
      const total = Number(counts.total);
      const page = Math.min(filter.page, Math.max(0, Math.ceil(total / filter.limit) - 1));
       const [rows] = await connection.query(`SELECT ${selectFields} ${source}
        WHERE ${filter.where} ORDER BY a.created_at ${filter.direction}, a.id ${filter.direction} LIMIT ? OFFSET ?`,
       [...params, filter.limit, page * filter.limit]);
       const [enumerators] = personal ? [[]] : await connection.query(`SELECT DISTINCT a.user_id AS id, u.fullname AS name
        FROM activity_logs a LEFT JOIN users u ON u.id = a.user_id
        WHERE ${activity} AND ${customerCode} IS NOT NULL AND a.user_id IS NOT NULL ORDER BY name, id`);
      return {
         total, page, limit: filter.limit, registered: Number(counts.registered), updated: Number(counts.updated), enumerators,
         ...(latestOnly && { totalBins: Number(counts.totalBins), missingBins: total - Number(counts.withBins) }),
        rows: rows.map(serialize)
      };
    });
    return res.json({ code: 1, data });
});

router.get('/reports/enumeration', enumerationList());
// The parent admin router already verifies an active staff identity. No actor or scope comes from the client.
router.get('/reports/my-enumeration', (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
}, enumerationList(true));

router.get('/reports/enumeration/:id', handle(async (req, res) => {
  const id = activityId(req.params.id);
  const data = await withTransaction(async (connection) => {
    const [[record]] = await connection.query(`SELECT ${selectFields}, c.phone, c.latitude, c.longitude,
      c.location_address AS locationAddress, c.location_description AS locationDescription, c.address, c.bin_photo_key IS NOT NULL AS hasBinPhoto
      ${joins} WHERE a.id = ? AND ${activity} AND ${customerCode} IS NOT NULL`, [id]);
    if (!record) throw fail('Client activity was not found.', 404);
    const { phone, latitude, longitude, locationAddress, locationDescription, address, hasBinPhoto, ...row } = record;
    return { ...serialize(row), current: row.clientRecordId == null ? null : {
      phone, latitude, longitude, locationAddress, locationDescription, address, hasPhoto: Boolean(row.currentPhoto), hasBinPhoto: Boolean(hasBinPhoto)
    } };
  });
  return res.json({ code: 1, data });
}));

router.post('/reports/enumeration/:id/review', handle(async (req, res) => {
  const id = activityId(req.params.id);
  const { decision, note = '' } = req.body || {};
  if (!['confirmed', 'follow_up'].includes(decision) || typeof note !== 'string' || note.trim().length > 500) throw fail('Choose a review decision and use a note of up to 500 characters.');
  if (decision === 'follow_up' && !note.trim()) throw fail('Enter a reason for follow-up.');
  const [error, events] = await runQuery(`SELECT ${customerCode} AS code FROM activity_logs a WHERE a.id = ? AND ${activity}`, [id]);
  if (error) throw error;
  const event = events[0];
  if (!event?.code) throw fail('Client activity was not found.', 404);
  await withTransaction(async (connection) => {
    // The customer edit endpoint takes the same row lock before writing its activity event.
    await lockCustomer(connection, event.code);
    const [[currentEvent]] = await connection.query(`SELECT CAST(a.id AS CHAR) AS id FROM activity_logs a WHERE ${activity} AND ${customerCode} = ?
      ORDER BY a.id DESC LIMIT 1`, [event.code]);
    if (String(currentEvent?.id) !== id) throw fail('This client was edited after you opened the review. Open the latest activity.', 409);
    const [[record]] = await connection.query(`SELECT r.activity_id, TRIM(c.full_name) <> '' AND c.phone REGEXP '^[0-9]{10}$'
      AND c.latitude IS NOT NULL AND c.longitude IS NOT NULL AND ABS(c.latitude) <= 90 AND ABS(c.longitude) <= 180
      AND c.house_photo_key IS NOT NULL AS complete
      FROM customers c LEFT JOIN customer_enumeration_reviews r ON r.activity_id = ? WHERE c.customer_code = ? FOR UPDATE`, [id, event.code]);
    if (record.activity_id != null) throw fail('This activity was already reviewed.', 409);
    if (decision === 'confirmed' && !record.complete) throw fail('The client record is partial. Send it back for follow-up.');
    await connection.query('INSERT INTO customer_enumeration_reviews (activity_id, reviewed_by, decision, note) VALUES (?, ?, ?, ?)', [id, req.user.user_id, decision, note.trim()]);
    await audit(connection, req.user.user_id, 'REVIEW_CUSTOMER_ENUMERATION', { customerId: event.code, activityId: id, decision });
  });
  return res.json({ code: 1 });
}));

module.exports = router;
