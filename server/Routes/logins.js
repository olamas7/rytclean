const express = require("express");
const router = express.Router();
const { runQuery, logActivity, withTransaction } = require("../db");
const verifyJWT = require("../middleware/verifyJWT");
const customerAccess = require('../services/customerAccess');
const { hashPassword, verifyPassword, passwordLengthAllowed, passwordLengthMessage } = require('../utils/passwords');
const { sessionToken, passwordChangeToken, credentialProof, changeScope, verify } = require('../utils/sessionTokens');
const { fail, audit } = require('../services/billingAccounts');
const limit = require('../middleware/requestLimit');
const { effectiveMenuAccess } = require('../utils/staffMenuAccess');
const fields = 'id, username, fullname, role, work_title, status, password, must_change_password';
const matchesStored = (password, stored) => String(stored).startsWith('scrypt$') ? verifyPassword(password, stored) : stored === password;
const replyWithSession = (res, user, message) => {
  const { id, username, fullname, role, work_title, status } = user;
  return res.json({ code: 1, message, token: sessionToken(user), user: { id, username, fullname, role, work_title, status } });
};

router.get("/isUserAuth", verifyJWT, async (req, res) => {
  try {
    if (req.user.role === 'Customer') await customerAccess.requireCustomer(req.user);
    res.json({ code: 1, user: true });
  } catch { res.status(403).json({ code: 2, message: 'Customer access needs office verification.' }); }
});

router.post("/", limit(30, 600000), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { username, password } = req.body || {};

  if (typeof username !== 'string' || !username || username.length > 80 || !passwordLengthAllowed(password, 1)) {
    return res.json({
      code: 2,
      message: "Username and password are required.",
    });
  }

  try {
    const [err, userRows] = await runQuery(
      `SELECT ${fields} FROM users WHERE username = ? AND status = 1`,
      [username]
    );

    if (err) {
      return res.json({ message: "Server error", code: 2 });
    }

    if (userRows.length === 0) {
      return res.json({ message: "Invalid Username or password.", code: 2 });
    }

    const user = userRows[0];

    const matches = user.role === 'Customer' ? await customerAccess.authenticate(user, password) : await matchesStored(password, user.password);
    if (!matches) {
      return res.json({ message: "Invalid Username or password.", code: 2 });
    }

    if (Number(user.must_change_password) === 1) {
      return res.json({ code: 1, passwordChangeRequired: true, changeToken: passwordChangeToken(user), message: 'Choose a new password to continue.' });
    }

    await logActivity(user.id, "LOGIN", "Logged into system", req.ip);
    return replyWithSession(res, user, 'Login successful');
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.status ? error.message : "An unexpected error occurred", code: 2 });
  }
});

router.post('/change-required-password', limit(15, 600000), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const expired = 'This password change has expired or was already completed. Sign in again.';
  let grant;
  try { grant = verify(req.headers['x-access-token'], changeScope); }
  catch (error) { return res.status(error.status || 401).json({ code: 2, message: error.status ? error.message : expired }); }
  const { password, confirmPassword } = req.body || {};
  if (!passwordLengthAllowed(password)) {
    return res.status(400).json({ code: 2, message: passwordLengthMessage });
  }
  if (password !== confirmPassword) return res.status(400).json({ code: 2, message: 'Passwords do not match.' });
  try {
    const [error, users] = await runQuery(`SELECT ${fields} FROM users WHERE id = ? AND status = 1`, [grant.user_id]);
    if (error) throw error;
    const user = users[0];
    if (Number(user?.must_change_password) !== 1 || credentialProof(user) !== grant.proof) throw fail(expired, 401);
    if (user.role === 'Customer') await customerAccess.requireCustomer({ user_id: user.id, role: user.role });
    if (await matchesStored(password, user.password)) throw fail('Choose a password different from your current one.');
    const passwordHash = await hashPassword(password);
    await withTransaction(async (connection) => {
      // Only the authenticated credential may be replaced. Two concurrent uses cannot both succeed.
      const [updated] = await connection.query(`UPDATE users SET password = ?, must_change_password = 0
        WHERE id = ? AND role = ? AND status = 1 AND must_change_password = 1 AND BINARY password = BINARY ?`, [passwordHash, user.id, user.role, user.password]);
      if (updated.affectedRows !== 1) throw fail(expired, 401);
      await audit(connection, user.id, 'CHANGE_REQUIRED_PASSWORD', { userId: user.id });
    });
    return replyWithSession(res, user, 'Password updated.');
  } catch (error) {
    return res.status(error.status || 500).json({ code: 2, message: error.status ? error.message : 'Unable to change the password. Please try again.' });
  }
});

router.get("/my-permissions", verifyJWT, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const [error, rows] = await runQuery('SELECT id, role, status, fullname, menu_access FROM users WHERE id = ?', [req.user.user_id]);
  if (error) return res.status(500).json({ code: 2, message: 'Unable to load menu access.' });
  const user = rows[0];
  if (!user || Number(user.status) !== 1 || user.role !== req.user.role) {
    return res.status(403).json({ code: 2, message: 'Account access changed. Sign in again.' });
  }
  return res.json({
    code: 1,
    permissions: ['Super Admin', 'Admin'].includes(user.role) ? ['admin', 'dashboard-home'] : ['dashboard-home'],
    user_id: user.id, role: user.role, fullname: user.fullname, menuAccess: effectiveMenuAccess(user.menu_access, user.role)
  });
});

module.exports = router;
