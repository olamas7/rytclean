const express = require('express');
const { runQuery, withTransaction } = require('../db');
const router = express.Router();

router.get('/billing-settings', async (req, res) => {
  const [error, rows] = await runQuery('SELECT first_month_policy AS firstMonthPolicy, automatic_billing AS automaticBilling, billing_live AS billingLive FROM billing_settings WHERE id = 1');
  if (error || !rows.length) return res.status(500).json({ code: 2, message: 'Unable to load billing settings.' });
  return res.json({ code: 1, data: rows[0] });
});

router.patch('/billing-settings', async (req, res) => {
  if (!['Admin', 'Super Admin'].includes(req.user?.role) || !['Admin', 'Super Admin'].includes(req.staffRole)) return res.status(403).json({ code: 2, message: 'Administrator access is required.' });
  const policy = req.body.firstMonthPolicy;
  const automatic = req.body.automaticBilling;
  const live = req.body.billingLive;
  if (![true, false, 0, 1].includes(automatic)) return res.json({ code: 2, message: 'Choose whether automatic billing is enabled.' });
  if (live !== undefined && ![true, false, 0, 1].includes(live)) return res.json({ code: 2, message: 'Choose whether customer billing is live.' });
  if (!['full_month', 'prorated'].includes(policy)) return res.json({ code: 2, message: 'Select full-month or prorated billing.' });
  try {
    const data = await withTransaction(async (connection) => {
      const [[settings]] = await connection.query('SELECT billing_live FROM billing_settings WHERE id = 1 FOR UPDATE');
      if (!settings) throw new Error('Billing settings are missing.');
      const billingLive = Boolean(live ?? settings.billing_live);
      const automaticBilling = billingLive && Boolean(automatic);
      await connection.query(`UPDATE billing_settings SET first_month_policy = ?, automatic_billing = ?, billing_live = ?,
        billing_live_from = CASE WHEN ? THEN COALESCE(billing_live_from, UTC_DATE()) ELSE billing_live_from END, updated_by_user_id = ? WHERE id = 1`,
      [policy, Number(automaticBilling), Number(billingLive), Boolean(live), req.user.user_id || null]);
      const saved = { firstMonthPolicy: policy, automaticBilling, billingLive };
      await connection.query('INSERT INTO activity_logs (user_id, action, details, ip_address) VALUES (?, ?, ?, ?)', [req.user.user_id || null, 'UPDATE_BILLING_SETTINGS', JSON.stringify(saved), req.ip]);
      return saved;
    });
    return res.json({ code: 1, data, message: 'Billing settings saved.' });
  } catch {
    return res.status(500).json({ code: 2, message: 'Unable to save billing settings.' });
  }
});

module.exports = router;
