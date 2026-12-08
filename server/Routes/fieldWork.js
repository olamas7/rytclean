const express = require('express');
const { randomUUID } = require('crypto');
const { runQuery, withTransaction } = require('../db');
const { fail } = require('../services/billingAccounts');
const { quantityHundredths } = require('../utils/standardBins');
const router = express.Router();
const managers = ['Admin', 'Super Admin', 'Manager'];
const enumerators = [...managers, 'Support', 'Staff'];
const shiftLength = 12 * 60 * 60 * 1000;
const allowed = (req, roles) => roles.includes(req.user.role) && roles.includes(req.staffRole);
const fields = `shift_key AS shiftKey, UNIX_TIMESTAMP(started_at) * 1000 AS startedMs, ended_at AS endedAt,
  captured_ms AS capturedMs, latitude, longitude, accuracy`;
const wrap = (work, roles = enumerators) => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (!allowed(req, roles)) return res.status(403).json({ code: 2, message: 'Field tracking access is required.' });
  try { return res.json({ code: 1, data: await work(req) }); }
  catch (error) { return res.status(error.status || 500).json({ code: 2, message: error.status ? error.message : 'Unable to process field work.' }); }
};
const status = (row, now = Date.now()) => !row ? 'not_started' : row.endedAt || now >= Number(row.startedMs) + shiftLength ? 'stopped'
  : now - Number(row.capturedMs) > 180000 ? 'stale' : 'recent';
const fix = (input = {}) => {
  const { latitude, longitude, accuracy, capturedMs } = input || {};
  const now = Date.now();
  if (![latitude, longitude, accuracy, capturedMs].every(Number.isFinite) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180
    || accuracy < 0 || accuracy > 100000 || !Number.isSafeInteger(capturedMs) || capturedMs < now - 120000 || capturedMs > now + 15000) {
    throw fail('A fresh device GPS reading is required.');
  }
  return [latitude, longitude, accuracy, capturedMs];
};
const key = (req) => {
  const value = req.body?.shiftKey;
  if (typeof value !== 'string' || !/^[a-f0-9-]{36}$/.test(value)) throw fail('A valid field shift is required.');
  return value;
};
const one = async (id) => {
  const [error, rows] = await runQuery(`SELECT ${fields} FROM enumerator_locations WHERE user_id = ?`, [id]);
  if (error) throw error;
  return rows[0];
};
router.get('/field-work/shift', wrap(async (req) => {
  const row = await one(req.user.user_id);
  return { shiftKey: row?.shiftKey, status: status(row), capturedMs: row?.capturedMs };
}));
router.post('/field-work/start', wrap(async (req) => {
  const gps = fix(req.body);
  const shiftKey = randomUUID();
  const [error] = await runQuery(`INSERT INTO enumerator_locations (user_id, shift_key, latitude, longitude, accuracy, captured_ms)
    VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE shift_key=VALUES(shift_key), latitude=VALUES(latitude),
    longitude=VALUES(longitude), accuracy=VALUES(accuracy), captured_ms=VALUES(captured_ms), started_at=CURRENT_TIMESTAMP, ended_at=NULL`,
  [req.user.user_id, shiftKey, ...gps]);
  if (error) throw error;
  return { shiftKey, status: 'recent', capturedMs: gps[3] };
}));
router.post('/field-work/ping', wrap(async (req) => {
  const shiftKey = key(req), gps = fix(req.body);
  return withTransaction(async (connection) => {
    const [rows] = await connection.query(`SELECT ${fields} FROM enumerator_locations WHERE user_id = ? FOR UPDATE`, [req.user.user_id]);
    const row = rows[0];
    if (row?.shiftKey !== shiftKey || status(row) === 'stopped') throw fail('This field shift has ended or was replaced. Start a new shift to share again.', 409);
    if (gps[3] <= Number(row.capturedMs)) return { capturedMs: Number(row.capturedMs) };
    await connection.query('UPDATE enumerator_locations SET latitude=?, longitude=?, accuracy=?, captured_ms=? WHERE user_id=?', [...gps, req.user.user_id]);
    return { capturedMs: gps[3] };
  });
}));
router.post('/field-work/end', wrap(async (req) => {
  const shiftKey = key(req);
  const [error] = await runQuery(`UPDATE enumerator_locations SET ended_at=COALESCE(ended_at,CURRENT_TIMESTAMP) WHERE user_id=? AND shift_key=?`, [req.user.user_id, shiftKey]);
  if (error) throw error;
  return { status: 'stopped' };
}));

router.get('/field-work/today', wrap(async (req) => {
  // Use each worker's latest successful save per client during the Ghana day. A second save does not add another client/bin total.
  const today = new Date().toISOString().slice(0, 10);
  const start = Date.parse(today) / 1000;
  const json = (keyName) => `JSON_UNQUOTE(JSON_EXTRACT(CASE WHEN JSON_VALID(a.details) THEN a.details END, '$.${keyName}'))`;
  const [error, rows] = await runQuery(`SELECT ${json('customerId')} AS id, UPPER(c.full_name) AS fullName,
    UNIX_TIMESTAMP(a.created_at) AS savedSeconds, a.action, ${json('planBinCount')} AS planBinCount
    FROM activity_logs a JOIN (
      SELECT MAX(a.id) AS id FROM activity_logs a WHERE a.user_id=? AND a.action IN ('REGISTER_CUSTOMER','UPDATE_CUSTOMER')
      AND a.created_at >= FROM_UNIXTIME(?) AND a.created_at < FROM_UNIXTIME(?) AND ${json('customerId')} IS NOT NULL
      GROUP BY ${json('customerId')}
    ) today ON today.id = a.id LEFT JOIN customers c ON c.customer_code = ${json('customerId')}
    ORDER BY a.id DESC`, [req.user.user_id, start, start + 86400]);
  if (error) throw error;
  let totalHundredths = 0;
  const data = rows.map(({ savedSeconds, planBinCount, ...row }) => {
    const hundredths = quantityHundredths(planBinCount);
    totalHundredths += hundredths ?? 0;
    return { ...row, savedAt: new Date(Number(savedSeconds) * 1000).toISOString(), planBinCount: hundredths === null ? null : hundredths / 100 };
  });
  return { rows: data, clients: data.length, bins: totalHundredths / 100,
    missing: data.filter((row) => row.planBinCount == null).length, date: today };
}));
router.get('/field-work/operations', wrap(async () => {
  const [error, rows] = await runQuery(`SELECT u.id, u.fullname AS name, ${fields}
    FROM enumerator_locations l JOIN users u ON u.id=l.user_id WHERE u.status=1 AND u.role IN ('Admin','Super Admin','Manager','Support','Staff') ORDER BY u.fullname,u.id`);
  if (error) throw error;
  return rows.map(({ shiftKey, endedAt, startedMs, ...row }) => ({ ...row, status: status({ endedAt, startedMs, capturedMs: row.capturedMs }) }));
}, managers));
module.exports = router;
