const { randomBytes, randomInt, createHash, createHmac, timingSafeEqual } = require('crypto');
const { runQuery, withTransaction } = require('../db');
const { fail, audit } = require('./billingAccounts');
const { providerConfiguration, sendPrivateCode } = require('./smsNotifications');
const { hashPassword, verifyPassword } = require('../utils/passwords');
const { publicTag, legacyPublicTag, publicTagError } = require('../utils/zoneCustomerTags');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const validToken = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const codeHash = (challenge, code) => createHmac('sha256', process.env.CUSTOMER_OTP_SECRET || process.env.JWT_SECRET).update(`${challenge}:${code}`).digest('hex');
const query = async (sql, params = []) => { const [error, rows] = await runQuery(sql, params); if (error) throw error; return rows; };
const genericCodeMessage = 'If this customer is eligible, a confirmation code has been submitted to the registered phone. Codes expire after 10 minutes.';
async function requestCode(value) {
  const customerCode = publicTag(value);
  if (!customerCode) throw fail(publicTagError);
  const config = providerConfiguration();
  if (!config.credentialsConfigured || !config.sender || !(process.env.CUSTOMER_OTP_SECRET || process.env.JWT_SECRET)) throw fail('Phone verification is unavailable. Please contact the office.', 503);
  const challenge = randomBytes(32).toString('hex');
  const code = String(randomInt(100000, 1000000));
  const prepared = await withTransaction(async (connection) => {
    const [customers] = await connection.query('SELECT * FROM customers WHERE customer_code = ? AND (? OR generated_zone_tag = 1) FOR UPDATE', [customerCode, legacyPublicTag(customerCode)]);
    const customer = customers[0];
    if (!customer || customer.status !== 'active' || !/^0\d{9}$/.test(customer.phone)) return null;
    const [accounts] = await connection.query('SELECT user_id FROM customer_portal_accounts WHERE customer_id = ?', [customer.id]);
    if (accounts.length) return null; // Activation is not a password-reset bypass.
    const [recent] = await connection.query(`SELECT COUNT(*) AS total,
      SUM(created_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 HOUR)) AS hourly,
      SUM(created_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE)) AS cooldown
      FROM customer_activation_codes WHERE (customer_id = ? OR phone = ?) AND created_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY)`, [customer.id, customer.phone]);
    if (Number(recent[0].total) >= 10 || Number(recent[0].hourly) >= 5 || Number(recent[0].cooldown) > 0) return null;
    await connection.query("UPDATE customer_activation_codes SET status = 'revoked', code_hash = NULL, setup_hash = NULL WHERE customer_id = ? AND status <> 'used'", [customer.id]);
    const [result] = await connection.query(`INSERT INTO customer_activation_codes
      (customer_id, phone, challenge_hash, code_hash, expires_at) VALUES (?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE))`,
    [customer.id, customer.phone, hash(challenge), codeHash(challenge, code)]);
    return { id: result.insertId, phone: customer.phone };
  });
  if (prepared) {
    let status = 'unknown';
    try { status = (await sendPrivateCode(prepared.phone, `Your RytClean confirmation code is ${code}. It expires in 10 minutes. Do not share this code.`)).status; } catch { /* May have been submitted; never retry automatically. */ }
    await query("UPDATE customer_activation_codes SET status = ? WHERE id = ? AND status = 'sending'", [status, prepared.id]);
  }
  return { challenge, message: genericCodeMessage, expiresInSeconds: 600, resendAfterSeconds: 60 };
}
async function verifyCode(challenge, code) {
  if (!validToken(challenge) || typeof code !== 'string' || !/^\d{6}$/.test(code)) throw fail('Enter the six-digit confirmation code.');
  const setupToken = randomBytes(32).toString('hex');
  const verified = await withTransaction(async (connection) => {
    const [found] = await connection.query('SELECT customer_id FROM customer_activation_codes WHERE challenge_hash = ?', [hash(challenge)]);
    if (!found.length) return false;
    const [customers] = await connection.query('SELECT * FROM customers WHERE id = ? FOR UPDATE', [found[0].customer_id]);
    const [codes] = await connection.query('SELECT *, expires_at > UTC_TIMESTAMP() AS valid FROM customer_activation_codes WHERE challenge_hash = ? FOR UPDATE', [hash(challenge)]);
    const row = codes[0]; const customer = customers[0];
    if (!customer || customer.status !== 'active' || customer.phone !== row.phone || !row.valid || row.attempts >= 5 || !['submitted_unverified', 'unknown'].includes(row.status)) return false;
    const matches = row.code_hash && timingSafeEqual(Buffer.from(row.code_hash, 'hex'), Buffer.from(codeHash(challenge, code), 'hex'));
    if (!matches) {
      await connection.query("UPDATE customer_activation_codes SET status = IF(attempts + 1 >= 5, 'locked', status), attempts = attempts + 1 WHERE id = ?", [row.id]);
      return false;
    }
    await connection.query("UPDATE customer_activation_codes SET status = 'verified', code_hash = NULL, setup_hash = ?, setup_expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE) WHERE id = ?", [hash(setupToken), row.id]);
    return true;
  });
  if (!verified) throw fail('Code is invalid, expired or already used. Request a new code if needed.');
  return { setupToken };
}
async function setPassword(setupToken, password, confirmation) {
  if (!validToken(setupToken)) throw fail('Verify your phone before setting a password.');
  if (password !== confirmation) throw fail('Passwords do not match.');
  const passwordHash = await hashPassword(password);
  return withTransaction(async (connection) => {
    const [found] = await connection.query('SELECT customer_id FROM customer_activation_codes WHERE setup_hash = ?', [hash(setupToken)]);
    if (!found.length) throw fail('Password setup has expired or already been completed.');
    const [customers] = await connection.query('SELECT * FROM customers WHERE id = ? FOR UPDATE', [found[0].customer_id]);
    const [codes] = await connection.query("SELECT *, setup_expires_at > UTC_TIMESTAMP() AS valid FROM customer_activation_codes WHERE setup_hash = ? AND status = 'verified' FOR UPDATE", [hash(setupToken)]);
    const customer = customers[0]; const code = codes[0];
    if (!code?.valid || customer?.status !== 'active' || customer.phone !== code.phone) throw fail('Phone verification expired or customer details changed. Start again or contact the office.');
    const [accounts] = await connection.query('SELECT user_id FROM customer_portal_accounts WHERE customer_id = ?', [customer.id]);
    const [users] = await connection.query('SELECT id FROM users WHERE username = ?', [customer.customer_code]);
    if (accounts.length || users.length) throw fail('This account needs office assistance or is already activated. Existing accounts were not changed.', 409);
    const [user] = await connection.query("INSERT INTO users (fullname, username, password, role, work_title, status, must_change_password) VALUES (?, ?, ?, 'Customer', 'customer', 1, 0)", [customer.full_name.toUpperCase(), customer.customer_code, passwordHash]);
    await connection.query('INSERT INTO customer_portal_accounts (customer_id, user_id, verified_phone) VALUES (?, ?, ?)', [customer.id, user.insertId, code.phone]);
    await connection.query("UPDATE customer_activation_codes SET status = 'used', code_hash = NULL, setup_hash = NULL WHERE customer_id = ?", [customer.id]);
    await audit(connection, user.insertId, 'ACTIVATE_CUSTOMER_PORTAL', { customer: customer.customer_code });
    return { username: customer.customer_code, message: 'Account activated. Sign in with your customer ID and password.' };
  });
}
async function authenticate(user, password) {
  const [account] = await query(`SELECT a.*, a.locked_until > UTC_TIMESTAMP() AS locked, c.phone, c.status AS customer_status
    FROM customer_portal_accounts a JOIN customers c ON c.id = a.customer_id WHERE a.user_id = ?`, [user.id]);
  if (!account || account.locked || account.customer_status !== 'active' || account.verified_phone !== account.phone || Number(user.status) !== 1 || user.role !== 'Customer') return false;
  const matches = await verifyPassword(password, user.password);
  if (!matches) {
    await query('UPDATE customer_portal_accounts SET locked_until = IF(failed_logins + 1 >= 5, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 15 MINUTE), locked_until), failed_logins = failed_logins + 1 WHERE user_id = ?', [user.id]);
    return false;
  }
  await query('UPDATE customer_portal_accounts SET failed_logins = 0, locked_until = NULL WHERE user_id = ?', [user.id]);
  return true;
}
async function requireCustomer(actor) {
  if (actor?.role !== 'Customer') throw fail('A linked customer login is required.', 403);
  const [customer] = await query(`SELECT c.*, a.user_id FROM customer_portal_accounts a JOIN users u ON u.id = a.user_id
    JOIN customers c ON c.id = a.customer_id WHERE u.id = ? AND u.role = 'Customer' AND u.status = 1
    AND c.status = 'active' AND c.phone = a.verified_phone`, [actor.user_id]);
  if (!customer) throw fail('Your customer access needs verification. Please contact the office.', 403);
  return customer;
}
module.exports = { requestCode, verifyCode, setPassword, authenticate, requireCustomer };
