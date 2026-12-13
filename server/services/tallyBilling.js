const { runQuery, withTransaction } = require('../db');
const { audit, lockCustomer, today, dateText, fail, billingSettings, tallySwitchTerms, approveTallySwitch } = require('./billingAccounts');
const { tallyQuantity } = require('../utils/tallyBilling');

const rows = async (sql, params) => {
  const [error, data] = await runQuery(sql, params);
  if (error) throw error;
  return data;
};
const isDriver = (actor) => ['Driver', 'Supervisor'].includes(actor.role);
const searchTerm = (value) => {
  if (typeof value !== 'string' || value.length > 100) throw fail('Enter a name or customer tag up to 100 characters.');
  return `%${value.trim().replace(/[!%_]/g, '!$&')}%`;
};
const driverScope = `(c.zone_code = z.zone_code OR EXISTS (
  SELECT 1 FROM fleet_stops fs JOIN fleet_runs fr ON fr.id = fs.run_id
  WHERE fs.customer_id = c.id AND fr.driver_id = d.id AND fr.status <> 'cancelled'
  AND (fr.service_date = UTC_DATE() OR fr.status = 'started')
))`;
const routePickup = `EXISTS (SELECT 1 FROM fleet_stops fs JOIN fleet_runs fr ON fr.id = fs.run_id
  WHERE fs.customer_id = c.id AND fr.status <> 'cancelled' AND (fr.service_date = UTC_DATE() OR fr.status = 'started'))`;
const driverZoneJoin = 'JOIN drivers d ON d.user_id = ? LEFT JOIN zones z ON z.id = d.zone_id';
const customerTag = (tag) => {
  if (typeof tag !== 'string' || !tag.trim() || tag.length > 80) throw fail('Choose a valid customer tag.');
  return tag;
};
const pickupId = (id) => {
  if (typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) throw fail('Choose a valid pickup.');
  return id;
};
const customerFields = `c.id AS recordId, c.customer_code AS id, UPPER(c.full_name) AS name, c.zone_code AS zone,
  DATE_FORMAT(s.tally_start, '%Y-%m-%d') AS tallyStart, ${routePickup} AS useRoute`;
async function scopedCustomer(connection, tag, actor, activeOnly = true) {
  customerTag(tag);
  const scoped = actor && isDriver(actor);
  const [[customer]] = await connection.query(`SELECT ${customerFields} FROM customers c ${scoped ? driverZoneJoin : ''}
    LEFT JOIN billing_subscriptions s ON s.customer_id = c.id
    WHERE c.customer_code = ? ${activeOnly ? "AND c.status = 'active'" : ''} ${scoped ? `AND ${driverScope}` : ''}`,
  scoped ? [actor.id, tag] : [tag]);
  if (!customer) throw fail('Customer not found or outside your pickup access.', 404);
  return customer;
}

const getPickupCustomer = async (actor, tag) => {
  const { recordId, ...customer } = await scopedCustomer({ query: async (sql, params) => [await rows(sql, params)] }, tag, actor);
  return customer;
};

async function searchCustomers(actor, search) {
  const match = searchTerm(search);
  if (search.trim().length < 2) return [];
  const scoped = isDriver(actor);
  return rows(`SELECT c.customer_code AS id, UPPER(c.full_name) AS name, c.zone_code AS zone,
    DATE_FORMAT(s.tally_start, '%Y-%m-%d') AS tallyStart, ${routePickup} AS useRoute
    FROM customers c ${scoped ? driverZoneJoin : ''}
    LEFT JOIN billing_subscriptions s ON s.customer_id = c.id
    WHERE c.status = 'active' ${scoped ? `AND ${driverScope}` : ''}
      AND (c.customer_code LIKE ? ESCAPE '!' OR c.full_name LIKE ? ESCAPE '!') ORDER BY c.full_name, c.id LIMIT 25`, scoped ? [actor.id, match, match] : [match, match]);
}

// Customer row must already be locked for a driver save, collection confirmation or billing run.
async function recordPickup(connection, { customer, actor, bins, note = '', key, stopId = null }) {
  const [[old]] = await connection.query('SELECT * FROM tally_pickups WHERE request_key = ?', [key]);
  if (old) {
    if (old.customer_id !== customer.id || old.recorded_by !== actor.id || old.note !== note || old.recorded_bins !== bins || String(old.fleet_stop_id) !== String(stopId)) {
      throw fail('This pickup request was already used. Reload before recording another pickup.', 409);
    }
    return { id: String(old.id), bins: old.bins, repeated: true };
  }
  if (customer.status !== 'active') throw fail('This customer is inactive.', 409);
  const [saved] = await connection.query(`INSERT INTO tally_pickups (customer_id, collected_on, bins, recorded_bins, note, recorded_by, request_key, fleet_stop_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [customer.id, today(), bins, bins, note, actor.id, key, stopId]);
  const [[subscription]] = await connection.query('SELECT tally_start FROM billing_subscriptions WHERE customer_id = ?', [customer.id]);
  let requested = false;
  if (!subscription?.tally_start) {
    await connection.query(`INSERT INTO tally_switch_requests (customer_id, requested_by) VALUES (?, ?)
      ON DUPLICATE KEY UPDATE id = id`, [customer.id, actor.id]);
    requested = true;
  }
  await audit(connection, actor.id, 'RECORD_TALLY_PICKUP', { customer: customer.customer_code, pickupId: String(saved.insertId), bins, stopId });
  return { id: String(saved.insertId), bins, requested, tallyStart: subscription?.tally_start ? dateText(subscription.tally_start) : null };
}

async function savePickup(actor, input) {
  const bins = tallyQuantity(input.bins);
  const { customerId, requestKey, note = '' } = input;
  if (!bins || typeof customerId !== 'string' || !customerId.trim() || customerId.length > 80 || typeof note !== 'string' || note.length > 500 ||
      typeof requestKey !== 'string' || !/^[\w-]{16,80}$/.test(requestKey)) throw fail('Select a customer and enter a whole number from 1 to 9,999.');
  return withTransaction(async (connection) => {
    const customer = await lockCustomer(connection, customerId);
    const scoped = isDriver(actor);
    const [[access]] = await connection.query(`SELECT ${routePickup} AS useRoute FROM customers c
      ${scoped ? driverZoneJoin : ''}
      WHERE c.id = ? ${scoped ? `AND ${driverScope}` : ''}`, scoped ? [actor.id, customer.id] : [customer.id]);
    if (!access) throw fail('This customer is outside your driver zone and active assignments.', 403);
    const key = `DRIVER:${requestKey}`; // Preserve the namespace for retries of earlier pickup submissions.
    const [[existing]] = await connection.query('SELECT id FROM tally_pickups WHERE request_key = ? AND customer_id = ?', [key, customer.id]);
    if (access.useRoute && !existing) throw fail('This customer is on a route today. The assigned driver must record the bin count during visit confirmation.', 409);
    return recordPickup(connection, { customer, actor, bins, note: note.trim(), key });
  });
}

const requestQuery = `SELECT CAST(r.id AS CHAR) AS id, c.customer_code AS customerId, UPPER(c.full_name) AS name,
  r.status, r.note, DATE_FORMAT(r.effective_from, '%Y-%m-%d') AS effectiveFrom,
  DATE_FORMAT(r.requested_at, '%Y-%m-%d') AS requestedOn, officer.fullname AS requestedBy
  FROM tally_switch_requests r JOIN customers c ON c.id = r.customer_id LEFT JOIN users officer ON officer.id = r.requested_by`;
const listRequests = () => rows(`${requestQuery} ORDER BY r.status = 'pending' DESC, r.id DESC LIMIT 250`);

async function reviewRequest(id) {
  return withTransaction(async (connection) => {
    const [[request]] = await connection.query(`${requestQuery} WHERE r.id = ?`, [id]);
    if (!request) throw fail('Tally request not found.', 404);
    if (request.status !== 'pending') return request;
    const customer = await lockCustomer(connection, request.customerId);
    const [[subscription]] = await connection.query('SELECT * FROM billing_subscriptions WHERE customer_id = ?', [customer.id]);
    try {
      const terms = await tallySwitchTerms(connection, customer, subscription, await billingSettings(connection));
      return { ...request, effectiveFrom: terms.first };
    } catch (error) {
      if (!error.status) throw error;
      return { ...request, blocked: error.message };
    }
  });
}

async function decideRequest(id, input, actor) {
  const { decision, note, expectedStart } = input;
  if (!['approved', 'rejected'].includes(decision) || typeof note !== 'string' || !note.trim() || note.trim().length > 500) {
    throw fail('Choose a decision and enter a review note of up to 500 characters.');
  }
  return withTransaction(async (connection) => {
    const [[found]] = await connection.query(`${requestQuery} WHERE r.id = ?`, [id]);
    if (!found) throw fail('Tally request not found.', 404);
    const customer = await lockCustomer(connection, found.customerId);
    const [[request]] = await connection.query('SELECT * FROM tally_switch_requests WHERE id = ? FOR UPDATE', [id]);
    if (request.status !== 'pending') {
      if (request.status === decision && request.note === note.trim()) return { repeated: true, effectiveFrom: request.effective_from && dateText(request.effective_from) };
      throw fail('This request has already been reviewed.', 409);
    }
    const effectiveFrom = decision === 'approved' ? await approveTallySwitch(connection, customer, expectedStart, actor) : null;
    await connection.query('UPDATE tally_switch_requests SET status = ?, note = ?, effective_from = ?, reviewed_by = ?, reviewed_at = UTC_TIMESTAMP() WHERE id = ?',
      [decision, note.trim(), effectiveFrom, actor, id]);
    await audit(connection, actor, 'REVIEW_TALLY_SWITCH', { requestId: id, customer: customer.customer_code, decision, effectiveFrom, note: note.trim() });
    return { effectiveFrom };
  });
}

const pickupStatus = `CASE WHEN i.voided THEN 'Invoice voided' WHEN t.invoice_id IS NOT NULL THEN 'Billed' WHEN t.voided THEN 'Voided'
  WHEN s.tally_start IS NULL OR t.collected_on < LEAST(s.tally_start, s.tally_next_cycle) THEN 'Outside Tally Billing'
  WHEN s.status = 'paused' THEN 'Billing paused' ELSE 'Unbilled' END`;
const pickupFields = `CAST(t.id AS CHAR) AS id, DATE_FORMAT(t.collected_on, '%Y-%m-%d') AS date,
  t.bins, t.voided, u.fullname AS recordedBy, ${pickupStatus} AS billingStatus`;
const pickupJoins = `FROM tally_pickups t LEFT JOIN billing_invoices i ON i.id = t.invoice_id
  LEFT JOIN billing_subscriptions s ON s.customer_id = t.customer_id LEFT JOIN users u ON u.id = t.recorded_by`;
const listPickups = (search) => {
  const match = searchTerm(search);
  return rows(`SELECT ${pickupFields}, c.customer_code AS customerId, UPPER(c.full_name) AS name, t.note, i.reference
    ${pickupJoins} JOIN customers c ON c.id = t.customer_id WHERE c.customer_code LIKE ? ESCAPE '!' OR c.full_name LIKE ? ESCAPE '!'
    ORDER BY t.collected_on DESC, t.id DESC LIMIT 250`, [match, match]);
};

async function pickupHistory(tag, { page = '0', limit = '25' }, actor = null) {
  if (typeof page !== 'string' || !/^\d{1,7}$/.test(page) || !['10', '25', '50', '100'].includes(limit)) throw fail('Choose a valid history page.');
  const size = Number(limit);
  return withTransaction(async (connection) => {
    const customer = await scopedCustomer(connection, tag, actor, Boolean(actor));
    const [[count]] = await connection.query('SELECT COUNT(*) AS total FROM tally_pickups WHERE customer_id = ?', [customer.recordId]);
    const total = Number(count.total);
    const offsetPage = Math.min(Number(page), Math.max(0, Math.ceil(total / size) - 1));
    const fields = actor ? 't.recorded_by = ? AS own, (t.recorded_by = ? AND t.invoice_id IS NULL AND t.voided = 0) AS canRemove' : 'i.reference';
    const [entries] = await connection.query(`SELECT ${pickupFields}, t.note, ${fields}
      ${pickupJoins} WHERE t.customer_id = ? ORDER BY t.collected_on DESC, t.id DESC LIMIT ? OFFSET ?`,
    [...(actor ? [actor.id, actor.id] : []), customer.recordId, size, offsetPage * size]);
    return { rows: entries, total, page: offsetPage, limit: size };
  });
}

async function correctPickup(id, { bins: next, note, expectedBins }, actor, ownership = null) {
  pickupId(id);
  const bins = next === 0 ? 0 : tallyQuantity(next);
  if (bins == null || !Number.isInteger(expectedBins) || typeof note !== 'string' || !note.trim() || note.trim().length > 500) throw fail('Enter a corrected bin count (0 to void) and a reason.');
  return withTransaction(async (connection) => {
    const [[found]] = await connection.query(`SELECT t.customer_id, c.customer_code FROM tally_pickups t
      JOIN customers c ON c.id = t.customer_id WHERE t.id = ?`, [id]);
    if (!found || (ownership && found.customer_code !== ownership.tag)) throw fail('Pickup not found.', 404);
    await lockCustomer(connection, found.customer_code);
    if (ownership) await scopedCustomer(connection, ownership.tag, ownership.actor);
    const [[pickup]] = await connection.query('SELECT * FROM tally_pickups WHERE id = ? FOR UPDATE', [id]);
    if (ownership && Number(pickup.recorded_by) !== actor) throw fail('You can only remove pickups you recorded.', 403);
    if (ownership && pickup.voided && pickup.bins === expectedBins) return; // A retry of the same removal is harmless.
    if (pickup.invoice_id || pickup.voided || pickup.bins !== expectedBins) throw fail('This pickup was billed, voided or changed. Refresh the history before trying again.', 409);
    if (bins === pickup.bins) throw fail('Enter a different bin count.');
    await connection.query('UPDATE tally_pickups SET bins = ?, voided = ? WHERE id = ?', [bins || pickup.bins, bins === 0, id]);
    await audit(connection, actor, 'CORRECT_TALLY_PICKUP', { pickupId: id, previousBins: pickup.bins, bins, note: note.trim() });
  });
}

function removeOwnPickup(actor, tag, id, { note, expectedBins }) {
  return correctPickup(id, { bins: 0, note, expectedBins }, actor.id, { actor, tag: customerTag(tag) });
}

module.exports = { searchCustomers, getPickupCustomer, pickupHistory, savePickup, recordPickup, listRequests, reviewRequest, decideRequest, listPickups, correctPickup, removeOwnPickup };
