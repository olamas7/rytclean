// Real MySQL integration tests in a uniquely named, disposable database.
// No application data or live HTTP server is used. Requires CREATE/DROP DATABASE.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { randomBytes, randomUUID, createHmac } = require('node:crypto');
const mysql = require('mysql2/promise');
const express = require('express');
const jwt = require('jsonwebtoken');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '..');
const envPath = path.join(root, '.env');
const env = { ...(fs.existsSync(envPath) ? dotenv.parse(fs.readFileSync(envPath)) : {}), ...process.env };
const database = `rytclean_billing_test_${process.pid}_${randomBytes(5).toString('hex')}`;
const evidenceDirectory = path.join(env.LOCALAPPDATA || require('node:os').tmpdir(), 'Temp', 'opencode', `fleet_test_${process.pid}_${randomBytes(5).toString('hex')}`);
const secret = 'isolated-billing-test-key-not-for-production';
const signSession = (payload) => jwt.sign({ ...payload, scope: 'rytclean-session' }, secret, { expiresIn: '1h' });
const clock = { now: '2026-11-03T10:00:00Z' };
let admin;
let pool;
let server;
let origin;
let createdDatabase = false;
let billing;
let databaseModule;
let sms;
let smsMode = 'ok';
const smsRequests = [];
const gatewayRequests = [];
const gatewayTransactions = new Map();
let gatewayMode = 'pending';
let gatewayOverride = {};
let gatewaySecret = 'sk_live_mock_never_real';
const cache = new Map();

class ClockDate extends Date {
  constructor(...args) { super(...(args.length ? args : [clock.now])); }
  static now() { return Date.parse(clock.now); }
  // mysql2 returns native Date instances from outside this VM realm.
  static [Symbol.hasInstance](value) { return value instanceof Date; }
}

async function connection() {
  const con = await pool.getConnection();
  await con.query('SET timestamp = ?', [Math.floor(Date.parse(clock.now) / 1000)]);
  return con;
}

const isolatedPool = {
  async query(sql, params) { const con = await connection(); try { return await con.query(sql, params); } finally { con.release(); } },
  getConnection: connection
};

// Load the production implementation with only DB, JWT secret and clock isolated.
function load(relative) {
  const filename = path.resolve(root, relative);
  if (cache.has(filename)) return cache.get(filename).exports;
  const module = { exports: {} };
  cache.set(filename, module);
  const nativeRequire = createRequire(filename);
  const isolatedRequire = (name) => {
    if (name === 'axios') return { request: async (request) => {
      if (request.url?.startsWith('https://api.paystack.co/')) {
        gatewayRequests.push(request);
        assert.equal(request.headers.Authorization, `Bearer ${gatewaySecret}`);
        if (gatewayMode === 'timeout') throw new Error('mock gateway timeout');
        if (request.url.endsWith('/charge')) {
          gatewayTransactions.set(request.data.reference, { ...request.data, domain: gatewaySecret.startsWith('sk_live_') ? 'live' : 'test', paid_at: clock.now });
          return { status: 200, data: { status: true, data: { reference: request.data.reference, status: gatewayMode } } };
        }
        if (request.url.endsWith('/charge/submit_otp')) return { status: 200, data: { status: true, data: { reference: request.data.reference, status: 'pending' } } };
        const reference = request.url.split('/').at(-1);
        return { status: 200, data: { status: true, data: { ...gatewayTransactions.get(reference), status: gatewayMode === 'send_otp' ? 'pending' : gatewayMode, ...gatewayOverride } } };
      }
      smsRequests.push(request);
      if (smsMode === 'timeout') throw new Error('mock timeout');
      return { status: smsMode === 'reject' ? 403 : 200, data: { mock: true } };
    } };
    if (name === 'mysql2/promise' && filename === path.join(root, 'db.js')) return { createPool: () => isolatedPool };
    const resolved = nativeRequire.resolve(name);
    const local = ['db.js', 'services/customerPayments.js', 'Routes/customerPayments.js', 'services/fuelRegister.js', 'services/fleetOperations.js', 'services/fleetGeometry.js', 'utils/pickupEvidence.js', 'Routes/fleet.js', 'services/billingAccounts.js', 'services/planPricing.js', 'services/smsNotifications.js', 'services/smsCampaigns.js', 'services/smsTemplates.js', 'Routes/smsNotifications.js', 'Routes/smsSettings.js', 'Routes/adminSetup.js', 'Routes/clientCategories.js', 'Routes/billing.js', 'Routes/customers.js', 'Routes/plans.js', 'Routes/billingSettings.js', 'middleware/verifyJWT.js'].map((file) => path.join(root, file));
    const portalLocal = ['services/tallyBilling.js', 'services/customerAccess.js', 'services/customerPortal.js', 'services/customerPhotoUploads.js', 'Routes/customerPortal.js', 'Routes/enumerationReports.js', 'Routes/enumeration.js', 'Routes/fieldWork.js', 'Routes/logins.js', 'utils/passwords.js', 'utils/sessionTokens.js', 'utils/customerHousePhoto.js', 'middleware/requestLimit.js'].map((file) => path.join(root, file));
    return local.includes(resolved) || portalLocal.includes(resolved) || resolved === path.join(root, 'services/paymentCorrections.js')
      ? load(path.relative(root, resolved)) : nativeRequire(name);
  };
  let source = fs.readFileSync(filename, 'utf8');
  if (filename === path.join(root, 'services/billingAccounts.js')) source += '\nmodule.exports.__testing = { billCustomer };';
  const context = vm.createContext({
    require: isolatedRequire, module, exports: module.exports, Buffer, Date: ClockDate, __dirname: path.dirname(filename), __filename: filename,
    process: { env: { ...env, get PAYSTACK_SECRET_KEY() { return gatewaySecret; }, NODE_ENV: 'test', FLEET_TEST_EVIDENCE_DIR: evidenceDirectory, CUSTOMER_TEST_PHOTO_DIR: evidenceDirectory, DB_DATABASE: database, JWT_SECRET: secret, SMS_API_HOST: 'api.smsonlinegh.com', SMS_API_KEY: 'mock-key-never-real', SMS_SENDER_ID: 'RytClean', SMS_API_PROTOCOL: 'https' } },
    console: { ...console, error: () => {} }, setInterval, clearInterval
  });
  new vm.Script(source, { filename }).runInContext(context);
  return module.exports;
}

async function rows(sql, params = []) { return (await isolatedPool.query(sql, params))[0]; }
const count = async (table) => Number((await rows(`SELECT COUNT(*) AS total FROM ${table}`))[0].total);
const advance = (value) => { clock.now = `${value}T10:00:00Z`; };

async function plan(code, amount, cycle = 'monthly') {
  const result = await rows('INSERT INTO plans (plan_code, name, billing_cycle, amount, pickup_frequency, grace_days, status) VALUES (?, ?, ?, ?, 1, 5, ?)', [code, `${code} Plan`, cycle, amount, 'active']);
  await rows('INSERT INTO plan_prices (plan_id, amount, effective_from) VALUES (?, ?, ?)', [result.insertId, amount, '2026-11-01']);
  return result.insertId;
}

async function customer({ code = '12345', joined = '2026-11-03', planCode = 'HOME', status = 'active', enrol = true } = {}) {
  return databaseModule.withTransaction(async (con) => {
    const [result] = await con.query(`INSERT INTO customers (customer_code, full_name, phone, email, zone_code, plan_code, category_id, joined_date, latitude, longitude, status)
      VALUES (?, 'AMA BOATENG', '0241234567', '', 'ZONE1', ?, 2, ?, 5.6037, -0.187, ?)`, [code, planCode, joined, status]);
    const [data] = await con.query('SELECT * FROM customers WHERE id = ?', [result.insertId]);
    if (enrol) await billing.enrolCustomer(con, data[0], 1);
    return data[0];
  });
}

async function http(url, { method = 'GET', body, role = 'Admin', userId = 1, authenticated = true } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (authenticated) headers['x-access-token'] = signSession({ user_id: userId, role });
  const response = await fetch(`${origin}${url}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, headers: response.headers, body: await response.json() };
}

const account = async (code = '12345') => {
  const result = await http(`/billing/customers/${code}/account`);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body.data;
};
const payment = (amount, overrides = {}) => ({ type: 'payment', amount, date: clock.now.slice(0, 10), method: 'cash', reference: '', note: 'Payment received', requestKey: randomUUID(), ...overrides });
const editBody = (planCode = 'HOME') => ({ fullName: 'AMA BOATENG', phone: '0241234567', email: '', zoneId: 'ZONE1', planId: planCode, categoryId: 2, joinedDate: '2026-11-03', latitude: 5.6037, longitude: -0.187, status: 'active' });

before(async () => {
  assert.match(database, /^rytclean_billing_test_\d+_[a-f0-9]+$/);
  admin = await mysql.createConnection({ host: env.DB_HOST, user: env.DB_USER, password: env.DB_PASSWORD, timezone: 'Z' });
  await admin.query(`CREATE DATABASE \`${database}\``);
  createdDatabase = true;
  pool = mysql.createPool({ host: env.DB_HOST, user: env.DB_USER, password: env.DB_PASSWORD, database, timezone: 'Z', multipleStatements: true, connectionLimit: 4 });
  await rows(`CREATE TABLE users (id INT AUTO_INCREMENT PRIMARY KEY, fullname VARCHAR(150), username VARCHAR(80), password VARCHAR(255) DEFAULT '', role VARCHAR(80), status INT NOT NULL DEFAULT 1, work_title VARCHAR(80) NOT NULL DEFAULT 'admin', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE activity_logs (id BIGINT AUTO_INCREMENT PRIMARY KEY, user_id INT NULL, action VARCHAR(120), details TEXT, ip_address VARCHAR(100), created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE zones (id INT AUTO_INCREMENT PRIMARY KEY, zone_code VARCHAR(40) UNIQUE, name VARCHAR(150), city VARCHAR(120), coverage_area VARCHAR(255), boundary_geojson JSON, center_lat DECIMAL(10,7), center_lng DECIMAL(10,7), status VARCHAR(20), created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP);
    CREATE TABLE drivers (id INT AUTO_INCREMENT PRIMARY KEY, user_id INT UNIQUE, driver_code VARCHAR(40) UNIQUE, full_name VARCHAR(150), phone VARCHAR(40), vehicle_number VARCHAR(40), zone_id INT, status VARCHAR(20));
    CREATE TABLE collection_routes (id INT AUTO_INCREMENT PRIMARY KEY, route_code VARCHAR(40) UNIQUE, route_name VARCHAR(150), zone_id INT, start_point VARCHAR(150), end_point VARCHAR(150), estimated_duration_mins INT, status VARCHAR(20), notes TEXT, route_geojson JSON, start_lat DECIMAL(10,7), start_lng DECIMAL(10,7), end_lat DECIMAL(10,7), end_lng DECIMAL(10,7));
    CREATE TABLE plans (id INT AUTO_INCREMENT PRIMARY KEY, plan_code VARCHAR(60) UNIQUE NOT NULL, name VARCHAR(150) NOT NULL, billing_cycle ENUM('monthly','quarterly','yearly') NOT NULL, amount DECIMAL(10,2), pickup_frequency INT, grace_days INT, status VARCHAR(20), created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP);
     CREATE TABLE customers (id INT AUTO_INCREMENT PRIMARY KEY, customer_code VARCHAR(40) NOT NULL UNIQUE, full_name VARCHAR(150), phone VARCHAR(40), email VARCHAR(150), address VARCHAR(255), zone_code VARCHAR(40) NOT NULL, plan_code VARCHAR(60), latitude DECIMAL(10,7), longitude DECIMAL(10,7), location_address VARCHAR(255), status VARCHAR(20), next_pickup_date DATE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP);`);
  const con = await connection();
  try {
    for (const file of ['requiredPasswordChange', 'customerDetails', 'recordAttribution', 'enumeration', 'customerEnumerationReviews', 'customerHousePhoto', 'customerBinPhoto', 'customerPhotoUploads', 'fieldWork', 'planBinCounts', 'customerCustomBins', 'subscriptionPricing', 'billingAccounts', 'prepaidAnniversaryBilling', 'billingVerificationMode', 'bulkBillingStatus', 'smsNotifications', 'smsCampaigns', 'fleetOperations', 'tallyBilling', 'tallyStandardFallback', 'fuelRegister', 'customerPayments', 'customerPortal', 'customerRates', 'retireLegacyPlans']) await require(`../migrations/${file}`)(con);
    await require('../migrations/consolidateLegacyStandardPlans').ensureCustomerServiceTerms(con);
    await require('../migrations/paymentCorrections')(con);
    await require('../migrations/zoneCustomerTags')(con);
    await require('../migrations/customerBinRateNote')(con);
    await require('../migrations/customerAddressLength')(con);
    await require('../migrations/staffMenuAccess')(con);
    await require('../migrations/staffPhone')(con);
  } finally { con.release(); }
  databaseModule = load('db.js');
  billing = load('services/billingAccounts.js');
  sms = load('services/smsNotifications.js');
  const app = express();
  app.post('/customer-payments/webhook', express.raw({ type: 'application/json' }), load('Routes/customerPayments.js').webhook);
  app.use(express.json());
  const verify = load('middleware/verifyJWT.js');
  app.use('/billing', verify, load('Routes/billing.js'));
  app.use('/admin', load('Routes/adminSetup.js'));
  app.use('/sms', verify, load('Routes/smsNotifications.js'));
  app.use('/fleet', verify, load('Routes/fleet.js'));
  app.use('/customer-payments', load('Routes/customerPayments.js'));
  app.use('/customer-portal', load('Routes/customerPortal.js'));
  app.use('/login', load('Routes/logins.js'));
  server = await new Promise((resolve) => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  origin = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(async () => {
  advance('2026-11-03');
  smsRequests.length = 0;
  smsMode = 'ok';
  gatewayRequests.length = 0; gatewayTransactions.clear(); gatewayMode = 'pending'; gatewayOverride = {}; gatewaySecret = 'sk_live_mock_never_real';
  const con = await connection();
  try {
    await con.query('SET FOREIGN_KEY_CHECKS = 0');
    await con.query('TRUNCATE TABLE tally_pickups');
    await con.query('TRUNCATE TABLE tally_switch_requests');
    for (const table of ['payment_corrections', 'customer_photo_uploads', 'enumerator_locations', 'customer_enumeration_reviews', 'enumeration_visits', 'customer_plan_rates', 'customer_plan_requests', 'customer_activation_codes', 'customer_portal_accounts', 'gateway_payments', 'payment_sessions', 'fleet_fuel', 'fleet_locations', 'fleet_stops', 'fleet_runs', 'fleet_route_stops', 'fleet_complaints', 'fleet_vehicles', 'drivers', 'collection_routes', 'sms_campaigns', 'sms_outbox', 'account_ledger', 'billing_invoices', 'billing_subscriptions', 'customer_plan_history', 'plan_prices', 'customers', 'plans', 'activity_logs', 'users', 'zones']) await con.query(`TRUNCATE TABLE ${table}`);
  } finally { await con.query('SET FOREIGN_KEY_CHECKS = 1'); con.release(); }
  await rows("UPDATE billing_settings SET first_month_policy = 'full_month', automatic_billing = 0, billing_live = 1, billing_live_from = NULL, tally_fallback_from = '2026-11-03' WHERE id = 1");
  await rows("UPDATE sms_settings SET enabled = 0, sender = '' WHERE id = 1");
  for (const [key, event] of Object.entries(require('../services/smsTemplates').events)) await rows('UPDATE sms_events SET enabled = 0, message = ? WHERE event_key = ?', [event.message, key]);
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (1, 'Test Admin', 'test-admin', 'Admin')");
  await rows("INSERT INTO zones (zone_code, name, status, abbreviation) VALUES ('ZONE1', 'Test Zone', 'active', 'PP')");
  await plan('HOME', '120.00');
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (pool) await pool.end();
  // Only remove the exact scratch database successfully created by this test run.
  if (admin && createdDatabase && /^rytclean_billing_test_\d+_[a-f0-9]+$/.test(database)) await admin.query(`DROP DATABASE \`${database}\``);
  if (admin) await admin.end();
  assert.match(path.basename(evidenceDirectory), /^fleet_test_\d+_[a-f0-9]+$/);
  fs.rmSync(evidenceDirectory, { recursive: true, force: true });
});

test('money uses exact pesewas and rejects invalid precision / negative amounts', () => {
  assert.equal(billing.moneyCents('0'), 0);
  assert.equal(billing.moneyCents('0.01'), 1);
  assert.equal(billing.moneyCents('120.50'), 12050);
  assert.equal(billing.moneyCents('99999999.99'), 9999999999);
  for (const value of ['', '-1', '1.001', 'Infinity', '1e3', true]) assert.throws(() => billing.moneyCents(value));
});

test('date helpers handle leap years and calendar-month boundaries', () => {
  assert.equal(billing.validDate('2028-02-29'), true);
  assert.equal(billing.validDate('2026-02-29'), false);
  assert.equal(billing.nextMonth('2026-12-31'), '2027-01-01');
  assert.equal(billing.nextMonth('2028-02-29'), '2028-03-01');
  assert.equal(billing.dateText(new Date('2026-11-03T00:00:00Z')), '2026-11-03');
});

test('new monthly customer is enrolled with a snapshot, without an immediate bill', async () => {
  await customer();
  const data = await account();
  assert.equal(data.subscription.status, 'active');
  assert.equal(data.subscription.cycleAmountCents, 12000);
  assert.equal(data.subscription.billEligibleFrom, '2026-12-01');
  assert.equal(data.statement.length, 0);
  assert.equal((await billing.runBilling(1)).created, 0);
});

test('advance payments, idempotent retry, overpayment and credit carry-forward', async () => {
  await customer();
  const first = payment('100');
  await billing.postEntry('12345', first, 1);
  assert.equal((await billing.postEntry('12345', first, 1)).repeated, true);
  await billing.postEntry('12345', payment('70'), 1);
  assert.equal((await account()).summary.balanceCents, -17000);
  advance('2026-12-01');
  assert.equal((await billing.runBilling(1)).created, 1);
  let data = await account();
  assert.equal(data.summary.creditCents, 5000);
  assert.equal(data.summary.totalPaidCents, 17000);
  assert.equal(data.invoices[0].settledCents, 12000);
  assert.equal(data.invoices[0].status, 'paid');
  advance('2027-01-01');
  assert.equal((await billing.runBilling(1)).created, 1);
  data = await account();
  assert.equal(data.summary.owingCents, 7000);
  assert.equal(data.invoices[0].settledCents, 5000);
  assert.equal(data.invoices[0].outstandingCents, 7000);
});

test('first-month proration includes the service start day and snapshots policy', async () => {
  advance('2026-11-16');
  await rows("UPDATE billing_settings SET first_month_policy = 'prorated'");
  await customer({ joined: '2026-11-16' });
  await rows("UPDATE billing_settings SET first_month_policy = 'full_month'");
  advance('2026-12-01');
  await billing.runBilling(1);
  const data = await account();
  assert.equal(data.invoices[0].amountCents, 6000);
  assert.equal(data.invoices[0].service_days, 15);
  assert.equal(data.invoices[0].month_days, 30);
  assert.equal(data.invoices[0].first_month_policy, 'prorated');
});

test('plan price update affects the next cycle, never the in-progress cycle', async () => {
  await customer();
  advance('2026-11-15');
  const response = await http('/admin/plans/1', { method: 'PATCH', body: { planCode: 'HOME', name: 'HOME Plan', billingCycle: 'monthly', amount: '200', pickupFrequency: 1, graceDays: 5, status: 'active' } });
  assert.equal(response.body.code, 1, JSON.stringify(response.body));
  const plans = (await http('/admin/plans')).body.data;
  assert.equal(Number(plans[0].amount), 120);
  assert.equal(Number(plans[0].nextAmount), 200);
  advance('2026-12-01');
  await billing.runBilling(1);
  assert.equal((await account()).invoices[0].amountCents, 12000);
  assert.equal((await account()).subscription.cycleAmountCents, 20000);
  advance('2027-01-01');
  await billing.runBilling(1);
  assert.equal((await account()).invoices[0].amountCents, 20000);
});

test('customer plan change is scheduled; current and next cycle use the correct plans', async () => {
  await plan('BUSINESS', '200');
  await customer();
  const response = await http('/admin/customers/12345', { method: 'PATCH', body: editBody('BUSINESS') });
  assert.equal(response.body.code, 1, JSON.stringify(response.body));
  assert.equal(response.body.data.planEffectiveDate, '2026-12-01');
  const customers = (await http('/admin/customers')).body.data;
  assert.equal(customers[0].planId, 'HOME');
  assert.equal(customers[0].pendingPlanId, 'BUSINESS');
  advance('2026-12-01');
  await billing.runBilling(1);
  let data = await account();
  assert.equal(data.invoices[0].plan_code, 'HOME');
  assert.equal(data.invoices[0].amountCents, 12000);
  assert.equal(data.customer.planId, 'BUSINESS');
  advance('2027-01-01');
  await billing.runBilling(1);
  data = await account();
  assert.equal(data.invoices[0].plan_code, 'BUSINESS');
  assert.equal(data.invoices[0].amountCents, 20000);
});

test('choosing current plan cancels its pending switch', async () => {
  await plan('BUSINESS', '200'); await customer();
  await http('/admin/customers/12345', { method: 'PATCH', body: editBody('BUSINESS') });
  const cancelled = await http('/admin/customers/12345', { method: 'PATCH', body: editBody('HOME') });
  assert.equal(cancelled.body.code, 1);
  assert.equal((await account()).pendingPlan, null);
});

test('payment reversal restores amount owing and excludes reversed money from total paid', async () => {
  await customer(); advance('2026-12-01'); await billing.runBilling(1);
  const paid = await billing.postEntry('12345', payment('150', { method: 'mobile_money', reference: 'MM-TEST-1' }), 1);
  assert.equal((await account()).summary.balanceCents, -3000);
  await billing.postEntry('12345', { type: 'reversal', entryId: paid.id, date: '2026-12-01', note: 'Payment recorded against wrong client', requestKey: randomUUID() }, 1);
  const data = await account();
  assert.equal(data.summary.owingCents, 12000);
  assert.equal(data.summary.totalPaidCents, 0);
  assert.equal(data.invoices[0].outstandingCents, 12000);
});

test('voided invoice remains in history and cannot be regenerated by retrying billing', async () => {
  await customer(); advance('2026-12-01'); await billing.runBilling(1);
  const entry = (await account()).statement[0];
  await billing.postEntry('12345', { type: 'reversal', entryId: entry.id, date: '2026-12-01', note: 'Service not provided', requestKey: randomUUID() }, 1);
  assert.equal((await account()).invoices[0].status, 'voided');
  assert.equal((await account()).summary.balanceCents, 0);
  assert.equal((await billing.runBilling(1)).created, 0);
  assert.equal(await count('billing_invoices'), 1);
});

test('unlinked roles and missing JWT cannot access financial accounts', async () => {
  await customer();
  assert.equal((await http('/billing/accounts', { authenticated: false })).status, 401);
  assert.equal((await http('/billing/accounts', { role: 'Driver' })).status, 403);
  assert.equal((await http('/billing/accounts', { role: 'Accountant' })).status, 200);
  assert.equal((await http('/admin/customers/12345', { role: 'Driver', method: 'PATCH', body: editBody() })).body.code, 1);
  await plan('BUSINESS', '200');
  assert.equal((await http('/admin/customers/12345', { role: 'Driver', method: 'PATCH', body: editBody('BUSINESS') })).status, 403);
});

test('legacy accounts require activation; migration does not generate arrears', async () => {
  await customer({ joined: '2026-04-01', enrol: false });
  const con = await connection(); try { await require('../migrations/billingAccounts')(con); } finally { con.release(); }
  assert.equal((await account()).subscription.status, 'needs_review');
  assert.equal((await billing.runBilling(1)).created, 0);
  assert.equal(await count('account_ledger'), 0);
  const activated = await http('/billing/customers/12345/activate', { method: 'POST', body: { serviceStart: '2026-11-03' } });
  assert.equal(activated.body.code, 1, JSON.stringify(activated.body));
  assert.equal(await count('billing_invoices'), 0);
});

test('quarterly plan is held and cannot create an accidental monthly invoice', async () => {
  await plan('QUARTER', '300', 'quarterly');
  await customer({ planCode: 'QUARTER' });
  assert.equal((await account()).subscription.status, 'needs_review');
  const result = await http('/billing/customers/12345/activate', { method: 'POST', body: { serviceStart: '2026-11-03' } });
  assert.equal(result.status, 400);
  assert.equal(await count('billing_invoices'), 0);
});

test('unsupported next plan does not roll back the completed valid monthly bill', async () => {
  await plan('QUARTER', '300', 'quarterly'); await customer();
  await http('/admin/customers/12345', { method: 'PATCH', body: editBody('QUARTER') });
  advance('2026-12-01');
  const result = await billing.runBilling(1);
  assert.equal(result.created, 1);
  assert.equal(result.skipped.length, 1);
  const data = await account();
  assert.equal(data.subscription.status, 'needs_review');
  assert.equal(data.invoices[0].amountCents, 12000);
});

test('idempotency mismatch and duplicate non-cash references are rejected', async () => {
  await customer();
  const entry = payment('50', { method: 'bank_transfer', reference: 'BANK-TEST-1' });
  await billing.postEntry('12345', entry, 1);
  await assert.rejects(() => billing.postEntry('12345', { ...entry, amount: '51' }, 1), /different details/);
  await assert.rejects(() => billing.postEntry('12345', { ...entry, requestKey: randomUUID() }, 1), /already been recorded/);
  await assert.rejects(() => billing.postEntry('12345', payment('10', { method: 'mobile_money' }), 1), /reference is required/);
  assert.equal(await count('account_ledger'), 1);
});

test('automatic billing stays off until explicitly enabled', async () => {
  await customer(); advance('2026-12-01');
  assert.equal((await billing.runBilling(null, null, true)).created, 0);
  assert.equal(await count('billing_invoices'), 0);
  const settings = await http('/admin/billing-settings', { method: 'PATCH', body: { firstMonthPolicy: 'full_month', automaticBilling: true } });
  assert.equal(settings.body.code, 1);
  assert.equal((await billing.runBilling(null, null, true)).created, 1);
  assert.equal((await billing.runBilling(null, null, true)).created, 0);
});

test('concurrent workers create exactly one invoice and one invoice ledger entry', async () => {
  await customer(); advance('2026-12-01');
  const results = await Promise.all([billing.__testing.billCustomer('12345', 1), billing.__testing.billCustomer('12345', 1)]);
  assert.equal(results.reduce((sum, result) => sum + result.created, 0), 1);
  assert.equal(await count('billing_invoices'), 1);
  assert.equal(await count('account_ledger'), 1);
});

test('concurrent payment retries post only one payment', async () => {
  await customer();
  const entry = payment('50');
  const results = await Promise.all([billing.postEntry('12345', entry, 1), billing.postEntry('12345', entry, 1)]);
  assert.equal(results.filter((result) => result.repeated).length, 1);
  assert.equal(await count('account_ledger'), 1);
  assert.equal((await account()).summary.creditCents, 5000);
});

test('discount credits settle oldest invoice without inflating total paid', async () => {
  await customer(); advance('2027-01-01'); await billing.runBilling(1);
  await billing.postEntry('12345', { type: 'credit_adjustment', amount: '50', date: '2027-01-01', note: 'Service discount', requestKey: randomUUID() }, 1);
  const data = await account();
  assert.equal(data.summary.totalPaidCents, 0);
  assert.equal(data.summary.owingCents, 19000);
  assert.equal(data.invoices.find((invoice) => invoice.periodStart === '2026-11-01').settledCents, 5000);
  assert.equal(data.invoices.find((invoice) => invoice.periodStart === '2026-12-01').settledCents, 0);
});

test('failed enrollment rolls back the new customer and subscription', async () => {
  await rows('DELETE FROM plan_prices');
  await assert.rejects(() => customer(), /No recorded plan price/);
  assert.equal(await count('customers'), 0);
  assert.equal(await count('billing_subscriptions'), 0);
});

test('inactive future customer is not billed for a cycle that never started', async () => {
  await customer({ joined: '2026-12-15' });
  await rows("UPDATE customers SET status = 'inactive'");
  advance('2026-12-15'); await billing.runBilling(1);
  assert.equal((await account()).subscription.status, 'paused');
  advance('2027-01-01'); await billing.runBilling(1);
  assert.equal(await count('billing_invoices'), 0);
});

async function enableSms(...keys) {
  await rows("UPDATE sms_settings SET enabled = 1, sender = 'RytClean'");
  for (const key of keys) await rows('UPDATE sms_events SET enabled = 1 WHERE event_key = ?', [key]);
}

test('SMS configuration defaults off, is admin-only and never returns credentials', async () => {
  const response = await http('/admin/sms/settings');
  assert.equal(response.body.data.enabled, false);
  assert.equal(response.body.data.events.length, 6);
  assert.equal(response.body.data.events.some((event) => event.enabled), false);
  assert.equal(JSON.stringify(response.body).includes('mock-key-never-real'), false);
  assert.equal((await http('/admin/sms/settings', { role: 'Accountant' })).status, 403);
  assert.equal((await http('/admin/sms/logs', { role: 'Driver' })).status, 403);
  assert.equal((await http('/admin/sms/test', { role: 'Driver', method: 'POST', body: {} })).status, 403);
  assert.equal((await http('/admin/sms/settings', { authenticated: false })).status, 401);
});

test('SMS host and sender come only from environment, ignoring legacy settings and UI overrides', async () => {
  await rows("UPDATE sms_settings SET sender = 'OLD-SENDER'");
  const settings = (await http('/admin/sms/settings')).body.data;
  assert.equal(settings.sender, 'RytClean');
  assert.equal(settings.host, 'api.smsonlinegh.com');
  const response = await http('/admin/sms/settings', { method: 'PATCH', body: { ...settings, sender: 'UI-OVERRIDE', host: 'other.example.com' } });
  assert.equal(response.body.code, 1);
  assert.equal(response.body.data.sender, 'RytClean');
  assert.equal(response.body.data.host, 'api.smsonlinegh.com');
  assert.equal((await rows('SELECT sender FROM sms_settings'))[0].sender, 'OLD-SENDER');
  const defaults = sms.providerConfiguration({ SMS_API_HOST: '', SMS_SENDER_ID: ' EnvSender ', SMS_API_KEY: 'hidden' });
  assert.equal(defaults.host, 'api.smsonlinegh.com');
  assert.equal(defaults.sender, 'EnvSender');
  assert.equal(JSON.stringify(defaults).includes('hidden'), false);
  assert.equal(sms.providerConfiguration({ SMS_API_HOST: 'gateway.example.com' }).host, 'gateway.example.com');
  for (const host of ['http://api.smsonlinegh.com', 'user:password@host.example', 'host.example/path', 'host.example:80']) assert.throws(() => sms.providerConfiguration({ SMS_API_HOST: host }));
});

test('SMS templates and settings validate and persist with an audit record', async () => {
  const settings = (await http('/admin/sms/settings')).body.data;
  settings.enabled = true;
  settings.sender = 'RytClean';
  settings.events[0].enabled = true;
  assert.equal((await http('/admin/sms/settings', { method: 'PATCH', body: settings })).body.code, 1);
  assert.equal((await sms.configuration()).enabled, true);
  assert.equal((await rows("SELECT id FROM activity_logs WHERE action = 'UPDATE_SMS_SETTINGS'")).length, 1);
  settings.events[0].message = 'Hello {password}';
  assert.equal((await http('/admin/sms/settings', { method: 'PATCH', body: settings })).status, 400);
  settings.events[0].message = 'Hello {name}';
  settings.events[0].enabled = 'yes';
  assert.equal((await http('/admin/sms/settings', { method: 'PATCH', body: settings })).status, 400);
});

test('SMS phone normalisation preserves Ghana leading-zero identity and rejects invalid input', () => {
  const { phone, render, validateTemplate } = require('../services/smsTemplates');
  assert.equal(phone('0241234567'), '233241234567');
  for (const value of ['241234567', '+233241234567', '024 1234567', '02412345678']) assert.throws(() => phone(value));
  assert.equal(render('Hello {name}, {amount}', { name: 'AMA', amount: '10.00' }), 'Hello AMA, 10.00');
  assert.throws(() => validateTemplate('Unknown {bad}'));
});

test('payments queue once after commit, use the receipt ID and submit only once across workers', async () => {
  await enableSms('payment');
  await customer();
  const entry = payment('50');
  const result = await billing.postEntry('12345', entry, 1);
  await billing.postEntry('12345', entry, 1);
  assert.equal(await count('sms_outbox'), 1);
  assert.equal(smsRequests.length, 0);
  const [row] = await rows('SELECT * FROM sms_outbox');
  assert.match(row.message, /GHS 50.00/);
  assert.match(row.message, new RegExp(`RCPT-${result.id}`));
  await Promise.all([sms.processQueue(), sms.processQueue()]);
  assert.equal(smsRequests.length, 1);
  assert.equal(smsRequests[0].url, 'https://api.smsonlinegh.com/v5/message/sms/send');
  assert.equal(smsRequests[0].data.destinations[0], '233241234567');
  assert.equal(smsRequests[0].headers.Authorization, 'key mock-key-never-real');
  assert.equal((await rows('SELECT status FROM sms_outbox'))[0].status, 'submitted_unverified');
});

test('disabled SMS does not queue historical payments when later enabled', async () => {
  await customer();
  await billing.postEntry('12345', payment('50'), 1);
  await enableSms('payment');
  await sms.processQueue();
  assert.equal(await count('sms_outbox'), 0);
  assert.equal(smsRequests.length, 0);
});

test('notification queue failure does not roll back a valid payment', async () => {
  await enableSms('payment'); await customer();
  await rows('RENAME TABLE sms_events TO sms_events_unavailable');
  try {
    await billing.postEntry('12345', payment('10'), 1);
    assert.equal(await count('account_ledger'), 1);
    assert.equal((await account()).summary.totalPaidCents, 1000);
  } finally { await rows('RENAME TABLE sms_events_unavailable TO sms_events'); }
});

test('rolled-back transactions cannot leave a registration SMS queued', async () => {
  await enableSms('registration');
  const client = await customer();
  await assert.rejects(() => databaseModule.withTransaction(async (connection) => {
    await sms.enqueue(connection, 'registration', client, 'rollback-test');
    throw new Error('rollback deliberately');
  }));
  assert.equal(await count('sms_outbox'), 0);
});

test('customer registration and scheduled-plan change queue personalised messages', async () => {
  await enableSms('registration', 'plan_change');
  const created = await http('/admin/customers', { method: 'POST', body: { ...editBody(), fullName: 'ama boateng' } });
  assert.equal(created.body.code, 1, JSON.stringify(created.body));
  const [registered] = await rows("SELECT * FROM sms_outbox WHERE event_key = 'registration'");
  assert.match(registered.message, /AMA BOATENG/);
  await plan('BUSINESS', '200');
  await http(`/admin/customers/${created.body.data.id}`, { method: 'PATCH', body: editBody('BUSINESS') });
  const [scheduled] = await rows("SELECT * FROM sms_outbox WHERE event_key = 'plan_change'");
  assert.match(scheduled.message, /BUSINESS Plan/);
  assert.match(scheduled.message, /2026-12-01/);
});

test('bill notifications are unique, and reminders recheck outstanding balances', async () => {
  await enableSms('bill', 'due', 'overdue'); await customer();
  advance('2026-12-01'); await billing.runBilling(1); await billing.runBilling(1);
  assert.equal((await rows("SELECT id FROM sms_outbox WHERE event_key = 'bill'")).length, 1);
  await sms.processQueue();
  assert.equal(smsRequests.length, 1);
  advance('2026-12-06');
  await billing.postEntry('12345', payment('20'), 1);
  await sms.processQueue(); await sms.processQueue();
  assert.equal(smsRequests.length, 2);
  const [due] = await rows("SELECT * FROM sms_outbox WHERE event_key = 'due'");
  assert.match(due.message, /100.00/);
  advance('2026-12-13');
  await billing.postEntry('12345', payment('100'), 1);
  await sms.processQueue();
  assert.equal(smsRequests.length, 2);
  assert.equal((await rows("SELECT id FROM sms_outbox WHERE event_key = 'overdue'")).length, 0);
});

test('overdue reminders send only once for each outstanding invoice', async () => {
  await enableSms('overdue'); await customer();
  advance('2026-12-01'); await billing.runBilling(1);
  advance('2026-12-13'); await sms.processQueue();
  advance('2026-12-14'); await sms.processQueue();
  assert.equal(smsRequests.length, 1);
  assert.equal((await rows("SELECT id FROM sms_outbox WHERE event_key = 'overdue'")).length, 1);
});

test('provider rejections/timeouts never retry or undo payments; HTTP 200 does not claim delivery', async () => {
  await enableSms('payment'); await customer();
  await billing.postEntry('12345', payment('10'), 1);
  smsMode = 'reject'; await sms.processQueue();
  assert.equal((await rows('SELECT status FROM sms_outbox ORDER BY id'))[0].status, 'failed');
  await billing.postEntry('12345', payment('20'), 1);
  smsMode = 'timeout'; await sms.processQueue(); await sms.processQueue();
  assert.equal((await rows('SELECT status FROM sms_outbox ORDER BY id'))[1].status, 'unknown');
  assert.equal(smsRequests.length, 2);
  assert.equal((await account()).summary.totalPaidCents, 3000);
});

test('switching an event off cancels queued notifications before dispatch', async () => {
  await enableSms('payment'); await customer();
  await billing.postEntry('12345', payment('10'), 1);
  await rows("UPDATE sms_events SET enabled = 0 WHERE event_key = 'payment'");
  await sms.processQueue();
  assert.equal(smsRequests.length, 0);
  assert.equal((await rows('SELECT status FROM sms_outbox'))[0].status, 'cancelled');
});

test('deliberate test SMS works with automation off, is idempotent and validates phones', async () => {
  const body = { phone: '0241234567', message: 'Mock test', requestKey: randomUUID() };
  const response = await http('/admin/sms/test', { method: 'POST', body });
  assert.equal(response.body.code, 1, JSON.stringify(response.body));
  await http('/admin/sms/test', { method: 'POST', body });
  assert.equal(smsRequests.length, 1);
  assert.equal((await http('/admin/sms/test', { method: 'POST', body: { ...body, phone: '123' } })).status, 400);
  assert.equal(JSON.stringify((await http('/admin/sms/logs')).body).includes('mock-key-never-real'), false);
});

test('voided bills and reversed payments are cancelled before sending', async () => {
  await enableSms('payment', 'bill'); await customer();
  const paid = await billing.postEntry('12345', payment('10'), 1);
  await billing.postEntry('12345', { type: 'reversal', entryId: paid.id, date: '2026-11-03', note: 'Incorrect receipt', requestKey: randomUUID() }, 1);
  advance('2026-12-01'); await billing.runBilling(1);
  const [invoice] = await rows("SELECT id FROM account_ledger WHERE entry_type = 'invoice'");
  await billing.postEntry('12345', { type: 'reversal', entryId: invoice.id, date: '2026-12-01', note: 'Incorrect service charge', requestKey: randomUUID() }, 1);
  await sms.processQueue();
  assert.equal(smsRequests.length, 0);
  assert.equal((await rows("SELECT id FROM sms_outbox WHERE status = 'cancelled'")).length, 2);
});

test('cancelled plan changes do not send a stale queued notification', async () => {
  await enableSms('plan_change'); await customer(); await plan('BUSINESS', '200');
  await http('/admin/customers/12345', { method: 'PATCH', body: editBody('BUSINESS') });
  await http('/admin/customers/12345', { method: 'PATCH', body: editBody('HOME') });
  await sms.processQueue();
  assert.equal(smsRequests.length, 0);
  assert.equal((await rows('SELECT status FROM sms_outbox'))[0].status, 'cancelled');
});

test('queued reminders are cancelled if a bill is settled before dispatch', async () => {
  await enableSms('due'); const client = await customer();
  advance('2026-12-01'); await billing.runBilling(1);
  const [invoice] = await rows('SELECT * FROM billing_invoices');
  advance('2026-12-06');
  await databaseModule.withTransaction((connection) => sms.enqueue(connection, 'due', client, `reminder:${invoice.id}:due`, { amount: '120.00', reference: invoice.reference, dueDate: '2026-12-06' }, invoice.id));
  await billing.postEntry('12345', payment('120'), 1);
  await sms.processQueue();
  assert.equal(smsRequests.length, 0);
  assert.equal((await rows('SELECT status FROM sms_outbox'))[0].status, 'cancelled');
});

test('test sends are rate limited and event-specific unavailable placeholders are rejected', async () => {
  for (let index = 0; index < 5; index += 1) {
    assert.equal((await http('/admin/sms/test', { method: 'POST', body: { phone: '0241234567', message: `Test ${index}`, requestKey: randomUUID() } })).body.code, 1);
  }
  assert.equal((await http('/admin/sms/test', { method: 'POST', body: { phone: '0241234567', message: 'Sixth test', requestKey: randomUUID() } })).status, 429);
  assert.equal(smsRequests.length, 5);
  const settings = (await http('/admin/sms/settings')).body.data;
  settings.events.find((event) => event.key === 'registration').message = 'Your payment {amount}';
  assert.equal((await http('/admin/sms/settings', { method: 'PATCH', body: settings })).status, 400);
});

const campaignInput = (patch = {}) => ({ title: 'Service update', message: 'Hello {name}, your customer ID is {customerId}. Collection resumes tomorrow.', filters: { status: 'active' }, ...patch });
async function campaignPreview(input = campaignInput()) {
  const response = await http('/sms/campaigns/preview', { method: 'POST', role: 'Manager', body: input });
  assert.equal(response.body.code, 1, JSON.stringify(response.body));
  return response.body.data;
}
const queuePreview = (preview, patch = {}, options = {}) => http(`/sms/campaigns/${preview.id}/send`, { method: 'POST', role: 'Manager', body: { confirmed: true, recipientIds: preview.recipients.map((row) => row.id), ...patch }, ...options });

test('SMS workspace is manager/admin-only, while configuration remains administrator-only', async () => {
  assert.equal((await http('/sms/options', { role: 'Manager' })).body.code, 1);
  assert.equal((await http('/sms/history', { role: 'Manager' })).status, 200);
  assert.equal((await http('/admin/sms/settings', { role: 'Manager' })).status, 403);
  for (const role of ['Customer', 'Driver', 'Accountant', 'Support']) {
    assert.equal((await http('/sms/options', { role })).status, 403);
    assert.equal((await http('/sms/history', { role })).status, 403);
    assert.equal((await http('/sms/campaigns/preview', { method: 'POST', role, body: campaignInput() })).status, 403);
    assert.equal((await http(`/sms/campaigns/${randomUUID()}/send`, { method: 'POST', role, body: {} })).status, 403);
  }
  assert.equal((await http('/sms/history', { authenticated: false })).status, 401);
  assert.equal(JSON.stringify((await http('/sms/options')).body).includes('mock-key-never-real'), false);
});

test('bulk previews personalise uppercase names, skip invalid/duplicate phones and do not send', async () => {
  await customer(); await customer({ code: '23456' }); await customer({ code: '34567' });
  await rows("UPDATE customers SET phone = 'bad-number' WHERE customer_code = '34567'");
  const preview = await campaignPreview();
  assert.equal(preview.matched, 3);
  assert.equal(preview.duplicates, 1);
  assert.equal(preview.invalid, 1);
  assert.equal(preview.recipients.length, 1);
  assert.match(preview.recipients[0].message, /AMA BOATENG/);
  assert.match(preview.recipients[0].message, /12345/);
  assert.equal(preview.recipients[0].phone, '233241234567');
  assert.equal(await count('sms_outbox'), 0);
  assert.equal(smsRequests.length, 0);
});

test('bulk recipient filters use category, zone, status, search and effective plan', async () => {
  await customer(); await customer({ code: '23456', status: 'inactive' });
  const preview = await campaignPreview(campaignInput({ filters: { status: 'active', zone: 'ZONE1', category: '2', plan: 'HOME', search: 'boateng' } }));
  assert.equal(preview.matched, 1);
  assert.equal(preview.recipients[0].customerId, '12345');
  await plan('BUSINESS', '200');
  await http('/admin/customers/12345', { method: 'PATCH', body: editBody('BUSINESS') });
  assert.equal((await campaignPreview(campaignInput({ filters: { status: 'active', plan: 'HOME' } }))).matched, 1);
  const noMatch = await http('/sms/campaigns/preview', { method: 'POST', body: campaignInput({ filters: { plan: 'BUSINESS' } }) });
  assert.equal(noMatch.status, 400);
  assert.equal((await campaignPreview(campaignInput({ filters: { status: 'inactive', zone: 'all', plan: 'all', category: 'all' } }))).recipients[0].customerId, '23456');
});

test('bulk SMS includes active and inactive customers by default, with optional status filtering', async () => {
  await customer();
  await customer({ code: '23456', status: 'inactive' });
  await rows("UPDATE customers SET phone = '0247654321' WHERE customer_code = '23456'");
  const defaults = await campaignPreview(campaignInput({ filters: {} }));
  assert.equal(defaults.matched, 2);
  assert.equal(defaults.recipients.length, 2);
  const activeOnly = await campaignPreview(campaignInput({ filters: { status: 'active' } }));
  assert.equal(activeOnly.recipients.length, 1);
  assert.equal(activeOnly.recipients[0].customerId, '12345');
  const inactiveOnly = await campaignPreview(campaignInput({ filters: { status: 'inactive' } }));
  assert.equal(inactiveOnly.recipients[0].customerId, '23456');
  assert.equal((await queuePreview(defaults)).body.data.count, 2);
  await sms.processQueue();
  assert.equal(smsRequests.length, 2);
});

test('bulk sending queues only selected recipients and retries/concurrent confirmations do not duplicate', async () => {
  await customer(); await customer({ code: '23456' });
  await rows("UPDATE customers SET phone = '0247654321' WHERE customer_code = '23456'");
  const preview = await campaignPreview();
  const body = { recipientIds: [preview.recipients[1].id] };
  const responses = await Promise.all([queuePreview(preview, body), queuePreview(preview, body)]);
  assert.equal(responses.every((response) => response.body.code === 1), true, JSON.stringify(responses));
  assert.equal(responses.filter((response) => response.body.data.repeated).length, 1);
  assert.equal(await count('sms_outbox'), 1);
  const [row] = await rows('SELECT * FROM sms_outbox');
  assert.equal(row.phone, '233247654321');
  assert.equal(row.campaign_id, preview.id);
  assert.equal(smsRequests.length, 0);
  assert.equal((await queuePreview(preview)).status, 409);
});

test('deliberate bulk sends work when automation is off without dispatching queued automatic messages', async () => {
  await enableSms('payment'); await customer();
  await billing.postEntry('12345', payment('10'), 1);
  await rows('UPDATE sms_settings SET enabled = 0');
  const preview = await campaignPreview(); await queuePreview(preview);
  await sms.processQueue(); await sms.processQueue();
  assert.equal(smsRequests.length, 1);
  assert.match(smsRequests[0].data.text, /Collection resumes/);
  assert.equal((await rows("SELECT status FROM sms_outbox WHERE event_key = 'payment'"))[0].status, 'queued');
  assert.equal((await rows("SELECT status FROM sms_outbox WHERE event_key = 'bulk'"))[0].status, 'submitted_unverified');
});

test('bulk confirmation rejects expired/changed previews, foreign recipients and unconfirmed sends', async () => {
  await customer(); const preview = await campaignPreview();
  assert.equal((await queuePreview(preview, { confirmed: false })).status, 400);
  assert.equal((await queuePreview(preview, { recipientIds: [99999] })).status, 400);
  await rows("UPDATE customers SET phone = '0247654321'");
  assert.equal((await queuePreview(preview)).status, 409);
  const fresh = await campaignPreview();
  await rows('UPDATE sms_campaigns SET expires_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE) WHERE id = ?', [fresh.id]);
  assert.equal((await queuePreview(fresh)).status, 409);
  assert.equal(await count('sms_outbox'), 0);
});

test('one manager cannot confirm another manager\'s draft', async () => {
  await customer(); const preview = await campaignPreview();
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (2, 'Other Manager', 'other-manager', 'Manager')");
  assert.equal((await queuePreview(preview, {}, { userId: 2 })).status, 404);
  assert.equal(await count('sms_outbox'), 0);
});

test('history searches and paginates bulk, automatic and test records without exposing keys', async () => {
  await customer(); const preview = await campaignPreview(); await queuePreview(preview);
  await sms.processQueue();
  const history = await http('/sms/history?event=bulk&status=submitted_unverified&search=Service%20update&limit=10&page=0', { role: 'Manager' });
  assert.equal(history.body.data.total, 1);
  assert.equal(history.body.data.rows[0].campaignTitle, 'Service update');
  assert.equal(history.body.data.rows[0].customerName, 'AMA BOATENG');
  assert.equal(JSON.stringify(history.body).includes('mock-key-never-real'), false);
  assert.equal((await http('/sms/history?page=1&limit=10')).body.data.rows.length, 0);
  assert.equal((await http('/sms/history?event=all&status=all')).body.data.total, 1);
});

test('bulk SMS validates templates, enforces recipient cap and estimates GSM/Unicode segments', async () => {
  await customer();
  for (const message of ['', '  ', '{amount}', 'x'.repeat(1001)]) {
    assert.equal((await http('/sms/campaigns/preview', { method: 'POST', body: campaignInput({ message }) })).status, 400);
  }
  const { estimateSegments } = load('services/smsCampaigns.js');
  assert.equal(estimateSegments('A'.repeat(160)).segments, 1);
  assert.equal(estimateSegments('A'.repeat(161)).segments, 2);
  assert.equal(estimateSegments('^'.repeat(81)).segments, 2);
  assert.equal(estimateSegments('中'.repeat(70)).segments, 1);
  assert.equal(estimateSegments('中'.repeat(71)).segments, 2);
  await rows(`INSERT INTO customers (customer_code, full_name, phone, status) VALUES ${Array.from({ length: 1000 }, () => '(?, ?, ?, ?)').join(',')}`,
    Array.from({ length: 1000 }, (_, index) => [String(50000 + index), 'TEST CUSTOMER', '0241234567', 'active']).flat());
  assert.equal((await http('/sms/campaigns/preview', { method: 'POST', body: campaignInput() })).status, 400);
  assert.equal(await count('sms_outbox'), 0);
});

test('bulk phone changes before dispatch cancel instead of messaging an obsolete number', async () => {
  await customer(); const preview = await campaignPreview(); await queuePreview(preview);
  await rows("UPDATE customers SET phone = 'invalid'");
  await sms.processQueue();
  assert.equal(smsRequests.length, 0);
  assert.equal((await rows('SELECT status FROM sms_outbox'))[0].status, 'cancelled');
});

test('bulk campaign confirms are rate limited without extra queue entries', async () => {
  await customer();
  for (let index = 0; index < 5; index += 1) {
    const preview = await campaignPreview(campaignInput({ title: `Campaign ${index}` }));
    assert.equal((await queuePreview(preview)).body.code, 1);
  }
  const sixth = await campaignPreview();
  assert.equal((await queuePreview(sixth)).status, 429);
  assert.equal(await count('sms_outbox'), 5);
  assert.equal(smsRequests.length, 0);
});

test('independent SMS workers claim each bulk message only once', async () => {
  await customer(); const preview = await campaignPreview(); await queuePreview(preview);
  const filename = path.join(root, 'services/smsNotifications.js');
  const original = cache.get(filename);
  cache.delete(filename);
  const secondWorker = load('services/smsNotifications.js');
  cache.set(filename, original);
  await Promise.all([sms.processQueue(), secondWorker.processQueue()]);
  assert.equal(smsRequests.length, 1);
  assert.equal((await rows('SELECT status FROM sms_outbox'))[0].status, 'submitted_unverified');
});

test('bulk queue insert failure rolls back the whole campaign instead of leaving partial recipients', async () => {
  await customer(); await customer({ code: '23456' });
  await rows("UPDATE customers SET phone = '0247654321' WHERE customer_code = '23456'");
  const preview = await campaignPreview();
  await rows("INSERT INTO sms_outbox (dedupe_key, event_key, phone, message) VALUES (?, 'test', '233247654321', 'Existing collision')", [`bulk:${preview.id}:${preview.recipients[1].phone}`]);
  assert.equal((await queuePreview(preview)).status, 500);
  assert.equal(await count('sms_outbox'), 1);
  assert.equal((await rows('SELECT status FROM sms_campaigns WHERE id = ?', [preview.id]))[0].status, 'draft');
  assert.equal((await rows("SELECT id FROM activity_logs WHERE action = 'QUEUE_BULK_SMS'")).length, 0);
});

const fleetHttp = (url, options = {}) => http(`/fleet${url}`, options);
const asDriver = { userId: 3, role: 'Driver' };
const asSupervisor = { userId: 4, role: 'Supervisor' };
const asAccountant = { userId: 5, role: 'Accountant' };
const tick = (seconds) => { clock.now = new Date(Date.parse(clock.now) + seconds * 1000).toISOString(); };
async function fleetFixture() {
  const client = await customer();
  await rows(`INSERT INTO users (id, fullname, username, role, work_title) VALUES
    (3, 'Assigned Driver', 'driver-a', 'Driver', 'driver'), (4, 'Assigned Supervisor', 'super-a', 'Supervisor', 'supervisor'),
    (5, 'Test Accountant', 'accountant-a', 'Accountant', 'accountant'), (6, 'Other Driver', 'driver-b', 'Driver', 'driver'),
    (7, 'Other Supervisor', 'super-b', 'Supervisor', 'supervisor'), (8, 'Manager', 'manager-a', 'Manager', 'other'),
    (9, 'Customer', 'customer-a', 'Customer', 'other')`);
  await rows("INSERT INTO drivers (user_id, driver_code, full_name, phone, vehicle_number, zone_id, status) VALUES (3, 'DRV-A', 'Assigned Driver', '0241234567', 'LEGACY', 1, 'available'), (6, 'DRV-B', 'Other Driver', '0247654321', 'LEGACY-2', 1, 'available')");
  const line = { type: 'LineString', coordinates: [[-0.188, 5.6037], [-0.18, 5.6037]] };
  await rows("INSERT INTO collection_routes (route_code, route_name, zone_id, start_point, end_point, estimated_duration_mins, status, route_geojson) VALUES ('ROUTE-A', 'Collection A', 1, 'Start', 'End', 60, 'active', ?)", [JSON.stringify(line)]);
  const vehicle = await fleetHttp('/vehicles', { method: 'POST', body: { registration: 'GT-TEST-1', description: 'Collection truck', status: 'available', expectedLitres: '20' } });
  assert.equal(vehicle.body.code, 1, JSON.stringify(vehicle.body));
  const stops = await fleetHttp('/routes/1/stops', { method: 'PUT', body: { customerIds: [client.id] } });
  assert.equal(stops.body.code, 1, JSON.stringify(stops.body));
  return { client, line, input: { routeId: 1, driverId: 1, vehicleId: vehicle.body.data.id, serviceDate: '2026-11-03', corridor: 100, requestKey: randomUUID() } };
}
async function fleetAssigned() {
  const fixture = await fleetFixture();
  const response = await fleetHttp('/runs', { method: 'POST', body: fixture.input });
  assert.equal(response.body.code, 1, JSON.stringify(response.body));
  return { ...fixture, runId: response.body.data.id };
}
async function fleetStart(runId) {
  const response = await fleetHttp(`/runs/${runId}/state`, { ...asDriver, method: 'POST', body: { action: 'start', odometer: '1000' } });
  assert.equal(response.body.code, 1, JSON.stringify(response.body));
}
const gpsPoint = (patch = {}) => ({ requestKey: randomUUID(), latitude: 5.6037, longitude: -0.187, accuracy: 5, capturedAt: clock.now, ...patch });

test('fleet: authenticated current staff roles and assignment scopes are enforced', async () => {
  const { runId } = await fleetAssigned();
  assert.equal((await fleetHttp('/runs', { authenticated: false })).status, 401);
  assert.equal((await fleetHttp('/runs', { userId: 9, role: 'Admin' })).status, 403);
  assert.equal((await fleetHttp('/runs', asDriver)).body.data.length, 1);
  assert.equal((await fleetHttp('/runs', { userId: 6, role: 'Driver' })).body.data.length, 0);
  assert.equal((await fleetHttp(`/runs/${runId}`, { userId: 6, role: 'Driver' })).status, 403);
  assert.equal((await fleetHttp(`/runs/${runId}`, { userId: 7, role: 'Supervisor' })).status, 403);
  assert.equal((await fleetHttp(`/runs/${runId}`, asSupervisor)).status, 403);
  assert.equal((await fleetHttp('/options', asDriver)).status, 403);
  await rows('UPDATE users SET status = 0 WHERE id = 3');
  assert.equal((await fleetHttp('/runs', asDriver)).status, 403);
  assert.equal((await http('/admin/assignments', { ...asDriver, method: 'POST', body: {} })).status, 403);
});

test('fleet: route assignment snapshots, customer order and retry keys preserve history', async () => {
  const { input, runId } = await fleetAssigned();
  const repeated = await fleetHttp('/runs', { method: 'POST', body: input });
  assert.equal(repeated.body.data.repeated, true);
  assert.equal(await count('fleet_runs'), 1);
  assert.equal((await fleetHttp('/runs', { method: 'POST', body: { ...input, corridor: 200 } })).status, 409);
  await rows("UPDATE collection_routes SET route_name = 'Renamed Route', route_geojson = ? WHERE id = 1", [JSON.stringify({ type: 'LineString', coordinates: [[0, 0], [1, 1]] })]);
  const data = (await fleetHttp(`/runs/${runId}`)).body.data;
  assert.equal(data.route_name, 'Collection A');
  assert.equal(data.route_geojson.coordinates[0][0], -0.188);
  assert.equal(data.stops[0].customer_name, 'AMA BOATENG');
  assert.equal(data.stops[0].stop_order, 1);
});

test('fleet: concurrent assignments cannot reserve the same driver or vehicle twice', async () => {
  const { input } = await fleetFixture();
  const responses = await Promise.all([fleetHttp('/runs', { method: 'POST', body: input }), fleetHttp('/runs', { method: 'POST', body: { ...input, driverId: 2, requestKey: randomUUID() } })]);
  assert.equal(responses.filter((response) => response.body.code === 1).length, 1, JSON.stringify(responses));
  assert.equal(await count('fleet_runs'), 1);
  assert.equal(await count('fleet_stops'), 1);
});

test('fleet: invalid routes, maintenance vehicles and wrong-zone customer stops are rejected', async () => {
  const { client, input } = await fleetFixture();
  await rows("UPDATE fleet_vehicles SET status = 'maintenance'");
  assert.equal((await fleetHttp('/runs', { method: 'POST', body: input })).status, 400);
  await rows("UPDATE fleet_vehicles SET status = 'available'");
  await rows('UPDATE collection_routes SET route_geojson = NULL');
  assert.equal((await fleetHttp('/runs', { method: 'POST', body: input })).status, 400);
  assert.equal((await fleetHttp('/routes/1/stops', { method: 'PUT', body: { customerIds: [client.id, client.id] } })).status, 400);
  await rows("UPDATE customers SET zone_code = 'OTHER'");
  assert.equal((await fleetHttp('/routes/1/stops', { method: 'PUT', body: { customerIds: [client.id] } })).status, 400);
  assert.equal(await count('fleet_runs'), 0);
});

test('fleet: route lifecycle releases reservations but never marks pending stops collected', async () => {
  const { runId, input } = await fleetAssigned();
  await fleetStart(runId);
  assert.equal((await fleetHttp(`/runs/${runId}/state`, { ...asSupervisor, method: 'POST', body: { action: 'finish', note: 'Attempt' } })).status, 403);
  assert.equal((await fleetHttp(`/runs/${runId}/state`, { ...asDriver, method: 'POST', body: { action: 'finish', odometer: '999', note: 'Finished', acknowledgeOutstanding: true } })).status, 400);
  assert.equal((await fleetHttp(`/runs/${runId}/state`, { ...asDriver, method: 'POST', body: { action: 'finish', odometer: '1010', note: 'One stop inaccessible' } })).status, 400);
  assert.equal((await fleetHttp(`/runs/${runId}/state`, { ...asDriver, method: 'POST', body: { action: 'finish', odometer: '1010', note: 'One stop inaccessible', acknowledgeOutstanding: true } })).body.code, 1);
  const data = (await fleetHttp(`/runs/${runId}`)).body.data;
  assert.equal(data.status, 'completed');
  assert.equal(data.odometerKm, 10);
  assert.equal(data.stops[0].status, 'pending');
  assert.equal((await fleetHttp('/runs', { method: 'POST', body: { ...input, requestKey: randomUUID() } })).body.code, 1);
});

test('fleet: GPS proximity records visited, not collected, and calculates filtered distance once', async () => {
  const { runId } = await fleetAssigned(); await fleetStart(runId);
  const first = gpsPoint();
  assert.equal((await fleetHttp(`/runs/${runId}/locations`, { ...asDriver, method: 'POST', body: first })).body.data.accepted, true);
  tick(10);
  const next = gpsPoint({ longitude: -0.1865 });
  await fleetHttp(`/runs/${runId}/locations`, { ...asDriver, method: 'POST', body: next });
  await fleetHttp(`/runs/${runId}/locations`, { ...asDriver, method: 'POST', body: next });
  const data = (await fleetHttp(`/runs/${runId}`)).body.data;
  assert.equal(data.stops[0].status, 'visited');
  assert.ok(data.distanceKm > 0.04 && data.distanceKm < 0.07);
  assert.equal(await count('fleet_locations'), 2);
  assert.equal((await fleetHttp(`/runs/${runId}/locations`, { ...asSupervisor, method: 'POST', body: gpsPoint() })).status, 403);
});

test('fleet: poor GPS, jumps, stale data and tracking gaps do not fabricate distance', async () => {
  const { runId } = await fleetAssigned(); await fleetStart(runId);
  await fleetHttp(`/runs/${runId}/locations`, { ...asDriver, method: 'POST', body: gpsPoint() });
  tick(10);
  assert.equal((await fleetHttp(`/runs/${runId}/locations`, { ...asDriver, method: 'POST', body: gpsPoint({ accuracy: 100 }) })).body.data.accepted, false);
  assert.equal((await fleetHttp(`/runs/${runId}/locations`, { ...asDriver, method: 'POST', body: gpsPoint({ latitude: 6.5 }) })).body.data.accepted, false);
  tick(180);
  assert.equal((await fleetHttp(`/runs/${runId}`)).body.data.tracking, 'stale / no GPS');
  await fleetHttp(`/runs/${runId}/locations`, { ...asDriver, method: 'POST', body: gpsPoint({ longitude: -0.18 }) });
  const data = (await fleetHttp(`/runs/${runId}`)).body.data;
  assert.equal(data.distanceKm, 0);
  assert.equal(data.tracking_gaps, 1);
});

test('fleet: sustained off-route positions raise deviation only after three accepted points', async () => {
  const { runId } = await fleetAssigned(); await fleetStart(runId);
  for (let index = 0; index < 3; index += 1) {
    tick(10);
    await fleetHttp(`/runs/${runId}/locations`, { ...asDriver, method: 'POST', body: gpsPoint({ latitude: 5.607 }) });
    assert.equal((await fleetHttp(`/runs/${runId}`)).body.data.tracking, index < 2 ? 'checking deviation' : 'off route');
  }
});

test('fleet: open complaints require photo evidence, including complaints recorded after assignment', async () => {
  const { runId, client } = await fleetAssigned(); await fleetStart(runId);
  const complaint = await fleetHttp('/complaints', { method: 'POST', body: { customerId: client.id, description: 'Bin repeatedly left full' } });
  assert.equal(complaint.body.code, 1);
  const data = (await fleetHttp(`/runs/${runId}`, asDriver)).body.data;
  assert.equal(data.stops[0].complaint, 1);
  const response = await fleetHttp(`/runs/${runId}/stops/${data.stops[0].id}/confirm`, { ...asDriver, method: 'POST', body: { ...gpsPoint(), status: 'collected', note: 'Bin emptied' } });
  assert.equal(response.status, 400);
  assert.match(response.body.message, /Photo evidence is required/);
  assert.equal((await fleetHttp(`/complaints/${complaint.body.data.id}/resolve`, { ...asDriver, method: 'POST', body: {} })).status, 403);
});

test('fleet: pickup confirmation is explicit, GPS-validated, idempotent and evidence is private', async () => {
  const { runId } = await fleetAssigned(); await fleetStart(runId);
  const stop = (await fleetHttp(`/runs/${runId}`, asDriver)).body.data.stops[0];
  const payload = { ...gpsPoint(), status: 'collected', note: 'Empty bin verified' };
  const url = `/runs/${runId}/stops/${stop.id}/confirm`;
  assert.equal((await fleetHttp(url, { ...asDriver, method: 'POST', body: { ...payload, latitude: 6.0 } })).status, 400);
  assert.equal((await fleetHttp(url, { ...asDriver, method: 'POST', body: payload })).body.code, 1);
  assert.equal((await fleetHttp(url, { ...asDriver, method: 'POST', body: payload })).body.data.repeated, true);
  assert.equal((await fleetHttp(`/runs/${runId}`, asDriver)).body.data.stops[0].status, 'collected');
  assert.equal((await fleetHttp(`/runs/${runId}/stops/${stop.id}/photo`, { userId: 6, role: 'Driver' })).status, 403);
});

test('fleet: collection on an upfront subscription requires a settled current bill', async () => {
  const { runId, client } = await fleetAssigned();
  // Use the existing route fixture and start it on prepaid terms through billing activation.
  await rows("UPDATE billing_subscriptions SET status = 'needs_review', prepaid_anniversary = 1 WHERE customer_id = ?", [client.id]);
  const url = `/billing/customers/${client.customer_code}`;
  assert.equal((await http(`${url}/activate`, { method: 'POST', body: { serviceStart: '2026-11-03' } })).body.code, 1);
  await fleetStart(runId);
  const stop = (await fleetHttp(`/runs/${runId}`, asDriver)).body.data.stops[0];
  const confirm = () => fleetHttp(`/runs/${runId}/stops/${stop.id}/confirm`, {
    ...asDriver, method: 'POST', body: { ...gpsPoint(), status: 'collected', note: 'Collection confirmed' }
  });
  const unpaid = await confirm();
  assert.equal(unpaid.status, 409);
  assert.match(unpaid.body.message, /settled bill/);
  const { amountCents } = (await account(client.customer_code)).invoices[0];
  assert.equal((await http(`${url}/entries`, { method: 'POST', body: payment((amountCents / 100).toFixed(2)) })).status, 200);
  assert.equal((await confirm()).body.code, 1);
});

test('fleet: valid photo upload is stored privately and read only by authorised assignment staff', async () => {
  const { runId, client } = await fleetAssigned(); await fleetStart(runId);
  await fleetHttp('/complaints', { method: 'POST', body: { customerId: client.id, description: 'Evidence requested' } });
  const stop = (await fleetHttp(`/runs/${runId}`, asDriver)).body.data.stops[0];
  const form = new FormData();
  Object.entries({ ...gpsPoint(), status: 'collected', note: 'Photo shows empty bin' }).forEach(([name, value]) => form.append(name, String(value)));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=', 'base64');
  form.append('photo', new Blob([png], { type: 'image/png' }), 'evidence.png');
  const token = signSession({ user_id: 3, role: 'Driver' });
  const response = await fetch(`${origin}/fleet/runs/${runId}/stops/${stop.id}/confirm`, { method: 'POST', headers: { 'x-access-token': token }, body: form });
  const body = await response.json();
  assert.equal(body.code, 1, JSON.stringify(body));
  const detail = (await fleetHttp(`/runs/${runId}`, asDriver)).body.data;
  assert.equal(detail.stops[0].hasPhoto, true);
  assert.equal('photo_key' in detail.stops[0], false);
  const image = await fetch(`${origin}/fleet/runs/${runId}/stops/${stop.id}/photo`, { headers: { 'x-access-token': token } });
  assert.equal(image.status, 200);
  assert.match(image.headers.get('cache-control'), /no-store/);
  assert.equal((await image.arrayBuffer()).byteLength, png.length);
  assert.equal(fs.readdirSync(evidenceDirectory).length >= 1, true);
});

test('fleet: fuel issues use integer amounts, duplicate cheque references and retries are protected', async () => {
  const { runId } = await fleetAssigned();
  const payload = { vehicleId: 1, driverId: 1, runId, issueDate: '2026-11-03', litres: '10.125', pricePerLitre: '15', chequeNumber: 'CHQ-100', note: 'Route fuel authorisation', requestKey: randomUUID() };
  assert.equal((await fleetHttp('/fuel', { ...asDriver, method: 'POST', body: payload })).status, 403);
  const response = await fleetHttp('/fuel', { ...asAccountant, method: 'POST', body: payload });
  assert.equal(response.body.code, 1, JSON.stringify(response.body));
  assert.equal((await fleetHttp('/fuel', { ...asAccountant, method: 'POST', body: payload })).body.data.repeated, true);
  assert.equal((await fleetHttp('/fuel', { ...asAccountant, method: 'POST', body: { ...payload, requestKey: randomUUID() } })).status, 409);
  const detail = (await fleetHttp(`/runs/${runId}`, asAccountant)).body.data;
  assert.equal(detail.fuelLitres, 10.125);
  assert.equal(detail.fuelAmountCents, 15188);
  assert.equal(await count('account_ledger'), 0);
  assert.equal(detail.issuedLitresPer100Km, null);
});

test('fleet: immutable fuel reversals reduce issued totals without deleting original issues', async () => {
  const { runId } = await fleetAssigned();
  const entry = await fleetHttp('/fuel', { ...asAccountant, method: 'POST', body: { vehicleId: 1, driverId: 1, runId, issueDate: '2026-11-03', litres: '5', pricePerLitre: '20', chequeNumber: 'CHQ-REV-1', note: 'Fuel issued', requestKey: randomUUID() } });
  const body = { note: 'Issue entered for wrong route', requestKey: randomUUID() };
  assert.equal((await fleetHttp(`/fuel/${entry.body.data.id}/reverse`, { ...asAccountant, method: 'POST', body })).body.code, 1);
  assert.equal((await fleetHttp(`/fuel/${entry.body.data.id}/reverse`, { ...asAccountant, method: 'POST', body: { ...body, requestKey: randomUUID() } })).status, 400);
  const detail = (await fleetHttp(`/runs/${runId}`, asAccountant)).body.data;
  assert.equal(detail.fuelLitres, 0);
  assert.equal(detail.fuelAmountCents, 0);
  assert.equal(detail.fuel.length, 2);
});

test('fleet: geometry and money reject malformed inputs and route edit preserves assigned snapshots', async () => {
  const geo = load('services/fleetGeometry.js');
  assert.equal(Math.round(geo.metres({ lat: 0, lng: 0 }, { lat: 0, lng: 0.001 })), 111);
  assert.throws(() => geo.routeLine({ type: 'LineString', coordinates: [[null, 5], [0, 5]] }));
  const fleet = load('services/fleetOperations.js');
  for (const value of ['-1', '1.001', '', null]) assert.throws(() => fleet.decimal(value));
  const { runId, line } = await fleetAssigned();
  const edited = await fleetHttp('/routes/1', { method: 'PATCH', body: { routeName: 'Updated collection', startPoint: 'New start', endPoint: 'End', estimatedDurationMins: 45, status: 'active', zoneId: 1, routeGeoJson: line } });
  assert.equal(edited.body.code, 1, JSON.stringify(edited.body));
  assert.equal((await fleetHttp(`/runs/${runId}`)).body.data.route_name, 'Collection A');
  assert.equal((await fleetHttp('/vehicles/1', { method: 'PATCH', body: { registration: 'NEW', description: 'Changed', status: 'inactive' } })).status, 409);
});

test('fleet: movement and issued-fuel comparisons use recorded distance without claiming consumption', async () => {
  const { runId } = await fleetAssigned(); await fleetStart(runId);
  await fleetHttp(`/runs/${runId}/locations`, { ...asDriver, method: 'POST', body: gpsPoint() });
  tick(10);
  await fleetHttp(`/runs/${runId}/locations`, { ...asDriver, method: 'POST', body: gpsPoint({ longitude: -0.1865 }) });
  let detail = (await fleetHttp(`/runs/${runId}`)).body.data;
  assert.equal(detail.movement, 'moving');
  assert.ok(Number(detail.latest_speed_kmh) > 5);
  await fleetHttp('/fuel', { ...asAccountant, method: 'POST', body: { vehicleId: 1, driverId: 1, runId, issueDate: '2026-11-03', litres: '5', pricePerLitre: '20', chequeNumber: 'CHQ-TEST-2', note: 'Fuel for route', requestKey: randomUUID() } });
  await fleetHttp(`/runs/${runId}/state`, { ...asDriver, method: 'POST', body: { action: 'finish', odometer: '1025', note: 'Returned with unserved stop', acknowledgeOutstanding: true } });
  detail = (await fleetHttp(`/runs/${runId}`, asAccountant)).body.data;
  assert.equal(detail.odometerKm, 25);
  assert.equal(detail.issuedLitresPer100Km, 20);
  assert.equal(detail.expectedLitres, 5);
  assert.equal((await fleetHttp(`/runs/${runId}/locations`, { ...asDriver, method: 'POST', body: gpsPoint() })).status, 400);
});

test('fleet: assigned complaint evidence requirements survive later complaint resolution', async () => {
  const fixture = await fleetFixture();
  const complaint = await fleetHttp('/complaints', { method: 'POST', body: { customerId: fixture.client.id, description: 'Document every visit' } });
  const created = await fleetHttp('/runs', { method: 'POST', body: fixture.input });
  const runId = created.body.data.id; await fleetStart(runId);
  await fleetHttp(`/complaints/${complaint.body.data.id}/resolve`, { method: 'POST', body: {} });
  const stop = (await fleetHttp(`/runs/${runId}`, asDriver)).body.data.stops[0];
  assert.equal(stop.complaint, 0); assert.equal(stop.photo_required, 1);
  assert.equal((await fleetHttp(`/runs/${runId}/stops/${stop.id}/confirm`, { ...asDriver, method: 'POST', body: { ...gpsPoint(), status: 'collected', note: 'Emptied' } })).status, 400);
});

test('fleet: arbitrary file uploads are rejected before creating evidence or changing a stop', async () => {
  const { runId } = await fleetAssigned(); await fleetStart(runId);
  const stop = (await fleetHttp(`/runs/${runId}`, asDriver)).body.data.stops[0];
  const form = new FormData();
  Object.entries({ ...gpsPoint(), status: 'collected', note: 'Invalid image attempt' }).forEach(([name, value]) => form.append(name, String(value)));
  form.append('photo', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'fake.png');
  const token = signSession({ user_id: 3, role: 'Driver' });
  const response = await fetch(`${origin}/fleet/runs/${runId}/stops/${stop.id}/confirm`, { method: 'POST', headers: { 'x-access-token': token }, body: form });
  assert.equal(response.status, 400);
  assert.equal((await fleetHttp(`/runs/${runId}`, asDriver)).body.data.stops[0].status, 'pending');
});

test('fleet: driver availability edits and cancellation cannot bypass active reservations', async () => {
  const { runId } = await fleetAssigned();
  assert.equal((await fleetHttp('/drivers/1', { method: 'PATCH', body: { phone: '0241234567', zoneId: 1, status: 'inactive' } })).status, 409);
  assert.equal((await fleetHttp(`/runs/${runId}/state`, { ...asDriver, method: 'POST', body: { action: 'cancel', note: 'Attempt' } })).status, 403);
  assert.equal((await fleetHttp(`/runs/${runId}/state`, { method: 'POST', body: { action: 'cancel', note: 'Vehicle unavailable' } })).body.code, 1);
  assert.equal((await fleetHttp('/drivers/1', { method: 'PATCH', body: { phone: '0241234567', zoneId: 1, status: 'off-duty' } })).body.code, 1);
  assert.equal((await rows('SELECT open_driver_id, open_vehicle_id FROM fleet_runs WHERE id = ?', [runId]))[0].open_driver_id, null);
});

const fuelVoucher = (patch = {}) => ({ vehicleId: 1, driverId: 1, issueDate: '2026-11-03', litres: '50', pricePerLitre: '15.25', chequeNumber: 'CHQ-VOUCHER-1', requestKey: randomUUID(), ...patch });

test('fleet: standalone fuel vouchers need no route and calculate litres times unit price server-side', async () => {
  await fleetFixture();
  const response = await fleetHttp('/fuel', { ...asAccountant, method: 'POST', body: fuelVoucher({ amount: '1' }) });
  assert.equal(response.body.code, 1, JSON.stringify(response.body));
  assert.equal(response.body.data.amountCents, 76250);
  const [entry] = await rows('SELECT * FROM fleet_fuel');
  assert.equal(entry.run_id, null);
  assert.equal(Number(entry.unit_price_units), 152500);
  assert.equal(Number(entry.litres_milli), 50000);
  assert.equal(Number(entry.amount_cents), 76250);
  assert.equal(entry.reference, 'CHQ-VOUCHER-1');
  assert.equal(entry.driver_name, 'Assigned Driver');
  assert.equal(entry.vehicle_registration, 'GT-TEST-1');
  assert.equal(await count('fleet_runs'), 0);
  assert.equal(await count('account_ledger'), 0);
});

test('fleet: fuel pricing uses exact half-up pesewa rounding and validates price/date/cheque inputs', async () => {
  await fleetFixture();
  const fuel = load('services/fuelRegister.js');
  assert.equal(fuel.calculateFuel('1', '10.1250').cents, 1013);
  assert.equal(fuel.calculateFuel('2.5', '12.3456').cents, 3086);
  assert.equal(fuel.calculateFuel('0.001', '5').cents, 1);
  for (const patch of [{ pricePerLitre: '-1' }, { pricePerLitre: '1.23456' }, { litres: '0' }, { chequeNumber: ' ' }, { issueDate: '2026-02-29' }, { issueDate: '2026-11-04' }]) {
    assert.equal((await fleetHttp('/fuel', { ...asAccountant, method: 'POST', body: fuelVoucher(patch) })).status, 400, JSON.stringify(patch));
  }
  assert.equal((await fleetHttp('/fuel/options', asDriver)).status, 403);
  assert.equal((await fleetHttp('/fuel', { userId: 8, role: 'Manager', method: 'POST', body: fuelVoucher() })).status, 403);
  assert.equal((await fleetHttp('/fuel?from=2026-11-01&to=2026-11-03', { userId: 8, role: 'Manager' })).status, 200);
});

test('fleet: concurrent voucher retries and duplicate cheque references cannot double-post', async () => {
  await fleetFixture();
  const body = fuelVoucher();
  const results = await Promise.all([fleetHttp('/fuel', { ...asAccountant, method: 'POST', body }), fleetHttp('/fuel', { ...asAccountant, method: 'POST', body })]);
  assert.equal(results.every((response) => response.body.code === 1), true, JSON.stringify(results));
  assert.equal(results.filter((response) => response.body.data.repeated).length, 1);
  assert.equal((await fleetHttp('/fuel', { ...asAccountant, method: 'POST', body: { ...body, pricePerLitre: '16' } })).status, 409);
  assert.equal((await fleetHttp('/fuel', { ...asAccountant, method: 'POST', body: { ...body, requestKey: randomUUID() } })).status, 409);
  assert.equal(await count('fleet_fuel'), 1);
});

test('fleet: fuel reports match vehicle/driver/date cohorts without multiplying distance per fuel issue', async () => {
  const { runId, input } = await fleetAssigned(); await fleetStart(runId);
  await fleetHttp(`/runs/${runId}/state`, { ...asDriver, method: 'POST', body: { action: 'finish', odometer: '1010', note: 'Finished', acknowledgeOutstanding: true } });
  const second = await fleetHttp('/runs', { method: 'POST', body: { ...input, requestKey: randomUUID() } });
  const secondId = second.body.data.id; await fleetStart(secondId);
  await fleetHttp(`/runs/${secondId}/state`, { ...asDriver, method: 'POST', body: { action: 'finish', odometer: '1010', note: 'Finished', acknowledgeOutstanding: true } });
  const firstFuel = await fleetHttp('/fuel', { ...asAccountant, method: 'POST', body: fuelVoucher({ litres: '5', pricePerLitre: '20', runId }) });
  await fleetHttp('/fuel', { ...asAccountant, method: 'POST', body: fuelVoucher({ litres: '5', pricePerLitre: '20', chequeNumber: 'CHQ-VOUCHER-2' }) });
  let report = (await fleetHttp('/fuel?from=2026-11-03&to=2026-11-03&vehicleId=1&driverId=1', asAccountant)).body.data;
  assert.equal(report.total, 2); assert.equal(report.runTotal, 2);
  assert.equal(report.summary.litresMilli, 10000); assert.equal(report.summary.amountCents, 20000);
  assert.equal(report.summary.unlinkedLitresMilli, 5000);
  assert.equal(report.groups.length, 1); assert.equal(Number(report.groups[0].runCount), 2);
  assert.equal(Number(report.groups[0].comparisonKm), 20);
  assert.equal(report.groups[0].issuedLitresPer100Km, 50);
  assert.equal((await fleetHttp(`/runs/${runId}`, asAccountant)).body.data.fuelLitres, 5);
  await fleetHttp(`/fuel/${firstFuel.body.data.id}/reverse`, { ...asAccountant, method: 'POST', body: { note: 'Wrong fuel record', requestKey: randomUUID() } });
  report = (await fleetHttp('/fuel?from=2026-11-03&to=2026-11-03', asAccountant)).body.data;
  assert.equal(report.summary.litresMilli, 5000); assert.equal(report.summary.amountCents, 10000);
  assert.equal(report.total, 3); assert.equal(Number(report.groups[0].comparisonKm), 20);
  assert.equal((await fleetHttp('/fuel?from=2026-11-03&to=2026-11-03&page=1&limit=10', asAccountant)).body.data.entries.length, 0);
  assert.equal((await fleetHttp('/fuel?from=2026-11-02&to=2026-11-02', asAccountant)).body.data.total, 0);
});

test('fleet: optional route linking validates driver/vehicle membership and does not silently infer a route', async () => {
  const { runId } = await fleetAssigned();
  assert.equal((await fleetHttp('/fuel', { ...asAccountant, method: 'POST', body: fuelVoucher({ driverId: 2, runId }) })).status, 400);
  const response = await fleetHttp('/fuel', { ...asAccountant, method: 'POST', body: fuelVoucher() });
  assert.equal(response.body.code, 1);
  assert.equal((await rows('SELECT run_id FROM fleet_fuel'))[0].run_id, null);
});

test('fleet: legacy fuel amounts are retained without inventing old unit prices or issue dates', async () => {
  const { runId } = await fleetAssigned();
  const [created] = await isolatedPool.query("INSERT INTO fleet_fuel (run_id, entry_type, litres_milli, amount_cents, method, reference, note, request_key, fingerprint, created_by) VALUES (?, 'issue', 5555, 12345, 'cash', NULL, 'Legacy entry', ?, 'legacy', 5)", [runId, randomUUID()]);
  const connection = await pool.getConnection();
  try { await require('../migrations/fuelRegister')(connection); } finally { connection.release(); }
  const detail = (await fleetHttp(`/fuel/${created.insertId}`, asAccountant)).body.data;
  assert.equal(detail.legacyDate, 1); assert.equal(detail.legacyPrice, 1);
  assert.equal(detail.unit_price_units, null); assert.equal(Number(detail.amount_cents), 12345);
  await fleetHttp(`/fuel/${detail.id}/reverse`, { ...asAccountant, method: 'POST', body: { note: 'Correction of legacy record', requestKey: randomUUID() } });
  const report = (await fleetHttp('/fuel?from=2026-11-03&to=2026-11-03', asAccountant)).body.data;
  assert.equal(report.summary.amountCents, 0); assert.equal(report.summary.litresMilli, 0);
  assert.equal((await rows('SELECT unit_price_units FROM fleet_fuel WHERE id = ?', [detail.id]))[0].unit_price_units, null);
});

test('fleet: supervisor is merged into the assigned driver without a separate supervisor selection', async () => {
  const fixture = await fleetFixture();
  await rows("UPDATE users SET role = 'Supervisor', work_title = 'supervisor' WHERE id = 3");
  const response = await fleetHttp('/runs', { method: 'POST', body: { ...fixture.input, supervisorId: 99999 } });
  assert.equal(response.body.code, 1, JSON.stringify(response.body));
  const runId = response.body.data.id;
  assert.equal(Number((await rows('SELECT supervisor_id FROM fleet_runs WHERE id = ?', [runId]))[0].supervisor_id), 3);
  const alias = { userId: 3, role: 'Supervisor' };
  assert.equal((await fleetHttp('/runs', alias)).body.data.length, 1);
  assert.equal((await fleetHttp(`/runs/${runId}/state`, { ...alias, method: 'POST', body: { action: 'start', odometer: '100' } })).body.code, 1);
  assert.equal((await fleetHttp(`/runs/${runId}/locations`, { ...alias, method: 'POST', body: gpsPoint() })).body.data.accepted, true);
  assert.equal((await fleetHttp(`/runs/${runId}`, { userId: 4, role: 'Supervisor' })).status, 403);
  assert.equal((await fleetHttp(`/runs/${runId}`, alias)).body.data.fuelAmountCents, null);
});

const checkout = () => load('services/customerPayments.js');
const checkoutInput = (patch = {}) => ({ amount: '50.25', phone: '0241234567', email: 'payer@example.test', provider: 'mtn', confirmed: true, requestKey: randomUUID(), ...patch });
async function checkoutFixture() { await customer(); return checkout().lookup('12345'); }
async function signedPaymentWebhook(reference, signatureOverride) {
  const body = JSON.stringify({ event: 'charge.success', data: { reference } });
  return fetch(`${origin}/customer-payments/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-paystack-signature': signatureOverride || createHmac('sha512', gatewaySecret).update(body).digest('hex') }, body });
}

test('payments: legacy five-digit lookup exposes no financial history or private contact details', async () => {
  await customer();
  const config = await http('/customer-payments/config', { authenticated: false });
  assert.equal(config.body.data.environment, 'live'); assert.equal(config.body.data.shortcode, '*412*99#');
  assert.equal(JSON.stringify(config.body).includes('sk_live'), false);
  const response = await http('/customer-payments/lookup', { authenticated: false, method: 'POST', body: { customerId: '12345' } });
  assert.equal(response.body.code, 1);
  assert.equal(response.body.data.displayName, 'AMA BOATENG');
  assert.equal(response.body.data.customerId, '12345');
  assert.equal(JSON.stringify(response.body).includes('0241234567'), false);
  assert.equal(JSON.stringify(response.body).includes('AMA BOATENG'), true);
  assert.deepEqual(Object.keys(response.body.data).sort(), ['customerId', 'displayName', 'token']);
  for (const value of ['1234', '123456', '01234', 'HOME1', 12345]) await assert.rejects(() => checkout().lookup(value), /five-digit/);
  assert.equal((await http('/billing/payments', { authenticated: false })).status, 401);
});

test('payments: direct MoMo charge persists first, uses exact pesewas and never trusts client-supplied success', async () => {
  const access = await checkoutFixture();
  const result = await checkout().initiate(access.token, checkoutInput({ status: 'success', customerId: '99999' }));
  assert.equal(result.status, 'pending'); assert.equal(result.amountCents, 5025); assert.equal(result.receipt, undefined);
  assert.equal(await count('gateway_payments'), 1); assert.equal(await count('account_ledger'), 0);
  const request = gatewayRequests[0];
  assert.equal(request.data.amount, 5025); assert.equal(request.data.currency, 'GHS'); assert.equal(request.data.mobile_money.provider, 'mtn');
  assert.equal(request.timeout, 15000); assert.equal(request.maxRedirects, 0);
  assert.equal((await rows('SELECT customer_id FROM gateway_payments'))[0].customer_id, (await rows('SELECT id FROM customers'))[0].id);
});

test('payments: confirmations, phone, amount, network and email validation run before a charge', async () => {
  const access = await checkoutFixture();
  for (const patch of [{ confirmed: false }, { amount: '1.001' }, { amount: '0.5' }, { phone: '+233241234567' }, { phone: '024123456' }, { provider: 'bad' }, { email: '' }]) {
    await assert.rejects(() => checkout().initiate(access.token, checkoutInput(patch)));
  }
  assert.equal(gatewayRequests.length, 0); assert.equal(await count('gateway_payments'), 0);
});

test('payments: concurrent retries charge once and changed request details conflict', async () => {
  const access = await checkoutFixture(); const input = checkoutInput();
  const results = await Promise.all([checkout().initiate(access.token, input), checkout().initiate(access.token, input)]);
  assert.equal(results[0].reference, results[1].reference);
  assert.equal(gatewayRequests.filter((request) => request.url.endsWith('/charge')).length, 1);
  await assert.rejects(() => checkout().initiate(access.token, { ...input, amount: '99' }), /another payment/);
  await assert.rejects(() => checkout().initiate(access.token, checkoutInput()), /still awaiting confirmation/);
});

test('payments: uncertain charge submissions are recoverable and never automatically submitted again', async () => {
  const access = await checkoutFixture(); const input = checkoutInput(); gatewayMode = 'timeout';
  const first = await checkout().initiate(access.token, input);
  assert.equal(first.status, 'unknown');
  await checkout().initiate(access.token, input);
  assert.equal(gatewayRequests.filter((request) => request.url.endsWith('/charge')).length, 1);
  assert.equal((await checkout().current(access.token)).reference, first.reference);
  assert.equal(await count('account_ledger'), 0);
});

test('payments: OTP and receipt/status access are bound to the private payment session', async () => {
  const access = await checkoutFixture(); gatewayMode = 'send_otp';
  const first = await checkout().initiate(access.token, checkoutInput()); assert.equal(first.status, 'send_otp');
  const stranger = await checkout().lookup('12345');
  await assert.rejects(() => checkout().status(stranger.token, first.reference), /not found/);
  await assert.rejects(() => checkout().submitOtp(stranger.token, first.reference, '123456'), /not found/);
  await assert.rejects(() => checkout().submitOtp(access.token, first.reference, 'invalid'), /numeric OTP/);
  const updated = await checkout().submitOtp(access.token, first.reference, '123456');
  assert.equal(updated.status, 'pending'); assert.equal(await count('account_ledger'), 0);
  await rows('UPDATE payment_sessions SET expires_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 SECOND)');
  await assert.rejects(() => checkout().status(access.token, first.reference), /expired/);
});

test('payments: verified success posts once across webhook, polling and worker, creates a real receipt and one SMS outbox event', async () => {
  await enableSms('payment'); const access = await checkoutFixture();
  const first = await checkout().initiate(access.token, checkoutInput()); gatewayMode = 'success';
  await Promise.all([signedPaymentWebhook(first.reference), signedPaymentWebhook(first.reference), checkout().status(access.token, first.reference), checkout().reconcile()]);
  assert.equal(await count('account_ledger'), 1); assert.equal(await count('sms_outbox'), 1);
  const receipt = await checkout().status(access.token, first.reference);
  assert.equal(receipt.status, 'success'); assert.equal(receipt.receipt.id, '1'); assert.equal(receipt.customer.fullName, 'AMA BOATENG');
  const data = await account(); assert.equal(data.summary.totalPaidCents, 5025); assert.equal(data.summary.creditCents, 5025);
  assert.equal(data.statement[0].source, 'paystack'); assert.equal(data.statement[0].collectorName, null);
  assert.equal((await rows('SELECT created_by_user_id FROM account_ledger'))[0].created_by_user_id, null);
  const records = (await http('/billing/payments')).body.data; assert.equal(records[0].source, 'paystack');
  await assert.rejects(() => billing.postEntry('12345', payment('50.25', { method: 'mobile_money', reference: first.reference }), 1), /online Paystack reference/);
  assert.equal((await http('/billing/gateway-payments')).body.data[0].receipt, 'RCPT-1');
  await billing.postEntry('12345', payment('0', { type: 'reversal', entryId: 1, note: 'Office correction; no provider refund' }), 1);
  assert.equal((await checkout().status(access.token, first.reference)).receipt.reversed, true);
  assert.equal(gatewayRequests.filter((request) => /refund/.test(request.url)).length, 0);
});

test('payment corrections: staff request, authorized approval moves the exact credit once and rebalances both accounts', async () => {
  await customer();
  await customer({ code: '00042' });
  advance('2026-12-01');
  assert.equal((await billing.runBilling(1)).created, 2);
  const session = await checkout().lookup('12345');
  const attempt = await checkout().initiate(session.token, checkoutInput());
  gatewayMode = 'success';
  await checkout().verifyReference(attempt.reference);
  const [gateway] = await rows('SELECT * FROM gateway_payments');
  const [original] = await rows('SELECT * FROM account_ledger WHERE id = ?', [gateway.ledger_id]);
  const calls = gatewayRequests.length;
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (2, 'Test Manager', 'test-manager', 'Manager'), (3, 'Test Accountant', 'test-accountant', 'Accountant')");
  assert.equal((await account()).invoices[0].outstandingCents, 6975);
  const url = `/billing/gateway-payments/${gateway.id}/correction`;
  const data = { destinationCode: '00042', confirmedByPhone: true, note: 'Payer confirmed tag 00042 by phone.' };
  const submit = (patch = {}, actor = {}) => http(url, { method: 'POST', body: { ...data, ...patch }, ...actor });
  assert.equal((await http(url, { role: 'Customer' })).status, 403);
  const context = await http(url);
  assert.equal(context.body.data.payerPhone, '0241234567');
  assert.equal(context.headers.get('cache-control'), 'no-store');
  assert.equal((await submit({ confirmedByPhone: false })).status, 400);
  assert.equal((await submit({ destinationCode: '12345' })).status, 400);
  assert.equal((await submit({ destinationCode: '88888' })).status, 404);
  const submissions = await Promise.all([submit(), submit()]);
  assert.ok(submissions.every((response) => response.body.code === 1), JSON.stringify(submissions.map(({ body }) => body)));
  assert.equal(submissions[0].body.data.id, submissions[1].body.data.id);
  assert.equal(await count('payment_corrections'), 1);
  assert.equal(await count('account_ledger'), 3);
  const id = submissions[0].body.data.id;
  const review = (role, userId, body = { decision: 'approve' }) => http(`/billing/payment-corrections/${id}/review`, { method: 'POST', role, userId, body });
  assert.equal((await review('Admin', 1)).status, 403);
  assert.equal((await review('Manager', 1)).status, 403);
  assert.equal((await review('Manager', 2, { decision: 'reject', reason: '' })).status, 400);
  const approvals = await Promise.all([review('Manager', 2), review('Accountant', 3)]);
  assert.ok(approvals.every((response) => response.body.code === 1), JSON.stringify(approvals.map(({ body }) => body)));
  assert.deepEqual(approvals.map(({ body }) => body.data.repeated).sort(), [false, true]);
  const [correction] = (await http('/billing/payment-corrections')).body.data;
  assert.equal(correction.status, 'approved');
  assert.equal(correction.destinationCode, '00042');
  assert.ok(['Test Manager', 'Test Accountant'].includes(correction.reviewedBy));
  assert.equal((await account()).invoices[0].outstandingCents, 12000);
  assert.equal((await account()).summary.totalPaidCents, 0);
  const dest = await account('00042');
  assert.equal(dest.invoices[0].outstandingCents, 6975);
  assert.equal(dest.summary.totalPaidCents, 5025);
  assert.equal(dest.statement.find((entry) => entry.type === 'payment').reassignedCredit, true);
  assert.equal((await checkout().status(session.token, attempt.reference)).receipt.reversed, true);
  assert.deepEqual((await rows('SELECT * FROM account_ledger WHERE id = ?', [original.id]))[0], original);
  assert.equal((await rows('SELECT ledger_id FROM gateway_payments'))[0].ledger_id, gateway.ledger_id);
  assert.equal(await count('account_ledger'), 5);
  assert.equal(await count('sms_outbox'), 0);
  assert.equal(gatewayRequests.length, calls);
  assert.equal((await submit()).status, 409);
  assert.equal((await review('Manager', 2, { decision: 'reject', reason: 'Too late' })).status, 409);
  assert.equal((await http('/billing/customers/00042/entries', { method: 'POST',
    body: payment('0', { type: 'reversal', entryId: correction.replacementId }) })).status, 409);
});

test('payment corrections: test, unposted, and reversed payments are blocked; rejection allows a new review', async () => {
  const session = await checkoutFixture();
  await customer({ code: '00042' });
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (2, 'Test Accountant', 'test-accountant', 'Accountant')");
  const input = { destinationCode: '00042', confirmedByPhone: true, note: 'Confirmed with payer by phone.' };
  const submit = (id) => http(`/billing/gateway-payments/${id}/correction`, { method: 'POST', body: input });
  gatewaySecret = 'sk_test_mock_never_real';
  const sandbox = await checkout().initiate(session.token, checkoutInput()); gatewayMode = 'success';
  await checkout().verifyReference(sandbox.reference);
  assert.equal((await submit(1)).status, 409);
  gatewaySecret = 'sk_live_mock_never_real'; gatewayMode = 'pending';
  const live = await checkout().initiate(session.token, checkoutInput());
  assert.equal((await submit(2)).status, 409);
  gatewayMode = 'success';
  await checkout().verifyReference(live.reference);
  const first = await submit(2);
  assert.equal(first.body.code, 1);
  const review = (id, body) => http(`/billing/payment-corrections/${id}/review`, { method: 'POST', role: 'Accountant', userId: 2, body });
  assert.equal((await review(first.body.data.id, { decision: 'reject', reason: 'Payer will reconfirm the tag' })).body.data.status, 'rejected');
  const second = await submit(2);
  assert.equal(second.body.code, 1);
  assert.notEqual(first.body.data.id, second.body.data.id);
  await billing.postEntry('12345', payment('0', { type: 'reversal', entryId: 1 }), 1);
  assert.equal((await review(second.body.data.id, { decision: 'approve' })).status, 409);
  assert.equal((await account('00042')).summary.totalPaidCents, 0);
  assert.equal(await count('account_ledger'), 2);
});

test('payments: mismatched gateway amount, currency, environment, metadata or reference cannot credit an account', async () => {
  const access = await checkoutFixture(); const first = await checkout().initiate(access.token, checkoutInput()); gatewayMode = 'success';
  for (const override of [{ amount: 1 }, { currency: 'USD' }, { domain: 'test' }, { metadata: { application: 'another-app' } }, { reference: 'another-reference' }, { paid_at: 'invalid' }]) {
    gatewayOverride = override;
    assert.equal((await signedPaymentWebhook(first.reference)).status, 200);
    assert.equal((await rows('SELECT status FROM gateway_payments'))[0].status, 'review');
    assert.equal(await count('account_ledger'), 0);
  }
});

test('payments: webhook requires exact-body HMAC and independently verifies instead of trusting callback success', async () => {
  const access = await checkoutFixture(); const first = await checkout().initiate(access.token, checkoutInput());
  assert.equal((await signedPaymentWebhook(first.reference, 'a'.repeat(128))).status, 401);
  assert.equal(await count('account_ledger'), 0);
  assert.equal((await signedPaymentWebhook(first.reference)).status, 200);
  assert.equal(await count('account_ledger'), 0);
  assert.equal(gatewayRequests.some((request) => request.url.includes('/transaction/verify/')), true);
});

test('payments: test-mode successes stay out of real balances and SMS and are clearly marked', async () => {
  gatewaySecret = 'sk_test_mock_never_real'; await enableSms('payment'); const access = await checkoutFixture();
  const first = await checkout().initiate(access.token, checkoutInput()); gatewayMode = 'success';
  assert.equal((await signedPaymentWebhook(first.reference)).status, 200);
  const result = await checkout().status(access.token, first.reference);
  assert.equal(result.status, 'success'); assert.equal(result.receipt.testPayment, true);
  assert.equal(await count('account_ledger'), 0); assert.equal(await count('sms_outbox'), 0);
  assert.equal((await account()).summary.totalPaidCents, 0);
});

test('payments: late reconciliation preserves actual payment date and settles existing invoices', async () => {
  const access = await checkoutFixture(); const first = await checkout().initiate(access.token, checkoutInput({ amount: '120' }));
  advance('2026-12-01'); await billing.__testing.billCustomer('12345', 1);
  gatewayMode = 'success'; await checkout().reconcile();
  const data = await account(); assert.equal(data.summary.owingCents, 0); assert.equal(data.invoices[0].status, 'paid');
  assert.equal(data.statement.find((entry) => entry.type === 'payment').date, '2026-11-03');
});

test('payments: all staff methods retain collector identity, reject fake gateway sources and print-compatible receipt records', async () => {
  await customer();
  for (const method of ['cash', 'mobile_money', 'cheque', 'bank_wire', 'bank_transfer', 'other']) {
    const response = await http('/billing/customers/12345/entries', { method: 'POST', body: payment('10', { method, reference: `REF-${method}`, payment_source: 'paystack', collector_name: 'Fake collector' }) });
    assert.equal(response.body.code, 1, JSON.stringify(response.body));
  }
  await assert.rejects(() => billing.postEntry('12345', payment('10', { method: 'paystack', reference: 'FAKE' }), 1), /valid payment method/);
  const payments = (await http('/billing/payments')).body.data;
  assert.equal(payments.length, 6);
  assert.equal(payments.every((entry) => entry.source === 'staff' && entry.collectorName === 'Test Admin' && entry.receipt.startsWith('RCPT-')), true);
  assert.equal((await http('/billing/gateway-payments', { role: 'Customer' })).status, 403);
});

test('payments: ledger and gateway success commit atomically and a failed posting can be safely reconciled', async () => {
  const access = await checkoutFixture(); const first = await checkout().initiate(access.token, checkoutInput());
  // Deliberately invalid scratch-account total forces rebalance to fail after INSERT.
  const bad = await rows("INSERT INTO account_ledger (customer_id, entry_type, debit_cents, occurred_on, description, request_key) SELECT id, 'debit_adjustment', 9007199254740992, '2026-11-03', 'Test precision failure', ? FROM customers", [randomUUID()]);
  gatewayMode = 'success'; assert.equal((await signedPaymentWebhook(first.reference)).status, 400);
  assert.equal((await rows("SELECT COUNT(*) AS total FROM account_ledger WHERE entry_type = 'payment'"))[0].total, 0);
  assert.equal((await rows('SELECT status FROM gateway_payments'))[0].status, 'pending');
  await rows('DELETE FROM account_ledger WHERE id = ?', [bad.insertId]);
  assert.equal((await signedPaymentWebhook(first.reference)).status, 200);
  assert.equal((await account()).summary.totalPaidCents, 5025);
});

test('payments: staff verification is authorised, does not charge again and rejects stale financial roles', async () => {
  const access = await checkoutFixture(); const first = await checkout().initiate(access.token, checkoutInput()); gatewayMode = 'success';
  const [row] = await rows('SELECT id FROM gateway_payments WHERE reference = ?', [first.reference]);
  assert.equal((await http(`/billing/gateway-payments/${row.id}/verify`, { role: 'Customer', method: 'POST', body: {} })).status, 403);
  assert.equal((await http(`/billing/gateway-payments/${row.id}/verify`, { method: 'POST', body: {} })).body.code, 1);
  assert.equal(gatewayRequests.filter((request) => request.url.endsWith('/charge')).length, 1);
  assert.equal((await account()).summary.totalPaidCents, 5025);
  await rows("UPDATE users SET role = 'Driver' WHERE id = 1");
  assert.equal((await http('/billing/payments')).status, 403);
});

test('payments: declined and unconfigured payments never produce a payment receipt or credit', async () => {
  const access = await checkoutFixture(); gatewayMode = 'failed';
  const result = await checkout().initiate(access.token, checkoutInput());
  assert.equal(result.status, 'failed'); assert.equal(result.receipt, undefined); assert.equal(await count('account_ledger'), 0);
  gatewaySecret = '';
  const calls = gatewayRequests.length;
  await assert.rejects(() => checkout().initiate(access.token, checkoutInput()), /not configured/);
  assert.equal(gatewayRequests.length, calls);
});

const accessService = () => load('services/customerAccess.js');
const portalService = () => load('services/customerPortal.js');
const testPassword = 'My customer password 2026!';
const lastActivationCode = () => smsRequests.at(-1).data.text.match(/code is (\d{6})/)[1];
async function activatedCustomer(options = {}) {
  const record = await customer(options);
  const requested = await accessService().requestCode(record.customer_code);
  const verified = await accessService().verifyCode(requested.challenge, lastActivationCode());
  await accessService().setPassword(verified.setupToken, testPassword, testPassword);
  const [account] = await rows('SELECT user_id FROM customer_portal_accounts WHERE customer_id = ?', [record.id]);
  return { record, actor: { user_id: account.user_id, role: 'Customer' }, userId: account.user_id };
}
const planInput = (patch = {}) => ({ planId: 'PREMIUM', reason: 'More frequent collections', requestKey: randomUUID(), expectedAmountCents: 20000, expectedEffectiveDate: '2026-12-01', ...patch });
const managerActor = { user_id: 1, role: 'Admin' };

test('portal: first-time activation sends only to the registered phone with automation off and never stores readable codes in history', async () => {
  await customer();
  const result = await accessService().requestCode('12345');
  assert.equal(smsRequests.length, 1); assert.equal(smsRequests[0].data.destinations[0], '233241234567');
  assert.equal(JSON.stringify(result).includes(lastActivationCode()), false);
  assert.equal(await count('sms_outbox'), 0);
  const [stored] = await rows('SELECT * FROM customer_activation_codes');
  assert.notEqual(stored.code_hash, lastActivationCode()); assert.notEqual(stored.challenge_hash, result.challenge);
  assert.equal(stored.status, 'submitted_unverified');
  const absent = await accessService().requestCode('99999');
  assert.equal(absent.message, result.message); assert.equal(absent.challenge.length, result.challenge.length);
  await accessService().requestCode('12345'); assert.equal(smsRequests.length, 1);
});

test('portal: invalid codes have five persistent attempts; resends invalidate previous codes and expire after ten minutes', async () => {
  await customer();
  const first = await accessService().requestCode('12345'); const code = lastActivationCode();
  for (let i = 0; i < 5; i += 1) await assert.rejects(() => accessService().verifyCode(first.challenge, '000000'), /invalid/);
  assert.equal((await rows('SELECT attempts FROM customer_activation_codes'))[0].attempts, 5);
  await assert.rejects(() => accessService().verifyCode(first.challenge, code), /invalid/);
  clock.now = '2026-11-03T10:01:01Z';
  const second = await accessService().requestCode('12345'); const secondCode = lastActivationCode();
  await assert.rejects(() => accessService().verifyCode(first.challenge, code), /invalid/);
  clock.now = '2026-11-03T10:12:00Z';
  await assert.rejects(() => accessService().verifyCode(second.challenge, secondCode), /invalid/);
  assert.equal(await count('customer_portal_accounts'), 0);
});

test('portal: verified code grants one short-lived password setup, stores scrypt hashes and links only that customer', async () => {
  await customer();
  const requested = await accessService().requestCode('12345'); const code = lastActivationCode();
  const verified = await accessService().verifyCode(requested.challenge, code);
  await assert.rejects(() => accessService().verifyCode(requested.challenge, code), /invalid/);
  await assert.rejects(() => accessService().setPassword(verified.setupToken, 'short', 'short'), /12/);
  const result = await accessService().setPassword(verified.setupToken, testPassword, testPassword);
  assert.equal(result.username, '12345');
  const [user] = await rows("SELECT * FROM users WHERE username = '12345'");
  assert.match(user.password, /^scrypt\$/); assert.notEqual(user.password, testPassword);
  assert.equal(user.role, 'Customer');
  assert.equal(await count('customer_portal_accounts'), 1);
  await assert.rejects(() => accessService().setPassword(verified.setupToken, testPassword, testPassword), /expired|completed/);
  const countBefore = smsRequests.length;
  await accessService().requestCode('12345'); assert.equal(smsRequests.length, countBefore);
  assert.equal((await http('/login', { authenticated: false, method: 'POST', body: { username: '12345', password: testPassword } })).body.code, 1);
});

test('portal: changed phone, inactive customer and expired setup cannot activate an account or replace existing staff credentials', async () => {
  await customer();
  const requested = await accessService().requestCode('12345');
  const verified = await accessService().verifyCode(requested.challenge, lastActivationCode());
  await rows("UPDATE customers SET phone = '0201112222'");
  await assert.rejects(() => accessService().setPassword(verified.setupToken, testPassword, testPassword), /details changed/);
  await rows("UPDATE customers SET phone = '0241234567', status = 'inactive'");
  await assert.rejects(() => accessService().setPassword(verified.setupToken, testPassword, testPassword), /details changed/);
  await rows("UPDATE customers SET status = 'active'");
  await rows("INSERT INTO users (fullname, username, password, role) VALUES ('Existing staff', '12345', 'keep-me', 'Admin')");
  await assert.rejects(() => accessService().setPassword(verified.setupToken, testPassword, testPassword), /office assistance/);
  assert.equal((await rows("SELECT password FROM users WHERE username = '12345'"))[0].password, 'keep-me');
  assert.equal(await count('customer_portal_accounts'), 0);
  clock.now = '2026-11-03T10:11:00Z';
  await assert.rejects(() => accessService().setPassword(verified.setupToken, testPassword, testPassword), /expired/);
});

test('portal: login locks repeated wrong passwords and current DB role/phone/status revoke customer financial access', async () => {
  const { userId, actor } = await activatedCustomer();
  const [user] = await rows('SELECT * FROM users WHERE id = ?', [userId]);
  for (let i = 0; i < 5; i += 1) assert.equal(await accessService().authenticate(user, 'wrong'), false);
  assert.equal(await accessService().authenticate(user, testPassword), false);
  clock.now = '2026-11-03T10:16:00Z';
  assert.equal(await accessService().authenticate(user, testPassword), true);
  await rows("UPDATE customers SET phone = '0201112222'");
  await assert.rejects(() => portalService().summary(actor), /needs verification/);
  await rows("UPDATE customers SET phone = '0241234567'");
  await rows("UPDATE users SET role = 'Staff' WHERE id = ?", [userId]);
  await assert.rejects(() => portalService().summary(actor), /needs verification/);
  await rows("UPDATE users SET role = 'Customer', status = 0 WHERE id = ?", [userId]);
  await assert.rejects(() => portalService().summary(actor), /needs verification/);
});

test('portal: customer tokens cannot read staff APIs or another customer account; staff cannot impersonate a portal customer', async () => {
  const { userId, actor } = await activatedCustomer(); await customer({ code: '67890' });
  const result = await http('/customer-portal/me?customerId=67890', { userId, role: 'Customer' });
  assert.equal(result.body.data.customer.id, '12345');
  for (const url of ['/admin/customers', '/admin/users', '/billing/accounts', '/fleet/runs', '/sms/history']) assert.equal((await http(url, { userId, role: 'Customer' })).status, 403, url);
  assert.equal((await http('/customer-portal/me', { authenticated: false })).status, 401);
  await assert.rejects(() => portalService().summary(managerActor), /customer login/);
  await assert.rejects(() => portalService().summary({ user_id: 1, role: 'Customer' }), /needs verification/);
  assert.equal((await accessService().requireCustomer(actor)).customer_code, '12345');
});

test('portal: own account shows current plan, credit/debt, oldest unpaid bills and latest five staff/Paystack payments with reversals', async () => {
  const { actor } = await activatedCustomer();
  for (let i = 0; i < 7; i += 1) await billing.postEntry('12345', payment('10'), 1);
  const online = await checkout().lookup('12345'); const started = await checkout().initiate(online.token, checkoutInput({ amount: '20' })); gatewayMode = 'success';
  await signedPaymentWebhook(started.reference);
  const latestStaff = await billing.postEntry('12345', payment('5'), 1);
  await billing.postEntry('12345', payment('0', { type: 'reversal', entryId: latestStaff.id, note: 'Correction' }), 1);
  const view = await portalService().summary(actor);
  assert.equal(view.plan.id, 'HOME'); assert.equal(view.plan.amountCents, 12000);
  assert.equal(view.balance.totalPaidCents, 9000); assert.equal(view.balance.creditCents, 9000);
  assert.equal(view.payments.length, 5); assert.equal(view.payments[0].reversed, true);
  assert.equal(view.payments.some((entry) => entry.source === 'paystack'), true);
  advance('2026-12-01'); await billing.__testing.billCustomer('12345', 1);
  const owing = await portalService().summary(actor); assert.equal(owing.balance.owingCents, 3000);
  assert.equal(owing.invoices[0].outstandingCents, 3000); assert.equal(owing.invoices[0].reference, 'INV-202611-12345');
});

test('portal: plan request persists for approval without changing plan/history/bills and concurrent retries create one request', async () => {
  const { actor } = await activatedCustomer(); await plan('PREMIUM', '200');
  const input = planInput();
  const results = await Promise.all([portalService().requestPlan(actor, input), portalService().requestPlan(actor, input)]);
  assert.equal(results[0].id, results[1].id); assert.equal(await count('customer_plan_requests'), 1);
  assert.equal(await count('customer_plan_history'), 1); assert.equal(await count('billing_invoices'), 0);
  assert.equal((await rows('SELECT plan_code FROM customers'))[0].plan_code, 'HOME');
  await assert.rejects(() => portalService().requestPlan(actor, planInput()), /already have a request/);
  await assert.rejects(() => portalService().requestPlan(actor, { ...input, reason: 'Changed' }), /different details/);
});

test('portal: only current managers can approve; approval is idempotent and schedules next month without rewriting current bills', async () => {
  const { actor } = await activatedCustomer(); await plan('PREMIUM', '200');
  const requested = await portalService().requestPlan(actor, planInput());
  await assert.rejects(() => portalService().decide(actor, requested.id, { decision: 'approve', note: 'Try' }), /Manager/);
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Test Accountant', 'plan-request-accountant', 'Accountant')");
  const accountant = { userId: 9, role: 'Accountant' };
  assert.equal((await http('/customer-portal/plan-requests', accountant)).body.data[0].id, requested.id);
  assert.equal((await http(`/customer-portal/plan-requests/${requested.id}`, accountant)).body.data.id, requested.id);
  assert.equal((await http(`/customer-portal/plan-requests/${requested.id}/review`, { ...accountant, method: 'POST', body: { decision: 'reject', note: 'Try' } })).status, 403);
  await rows('UPDATE users SET status = 0 WHERE id = 9');
  assert.equal((await http('/customer-portal/plan-requests', accountant)).status, 403);
  const decision = { decision: 'approve', note: 'Approved service upgrade', expectedAmountCents: 20000, expectedEffectiveDate: '2026-12-01' };
  const reviews = await Promise.all([portalService().decide(managerActor, requested.id, decision), portalService().decide(managerActor, requested.id, decision)]);
  assert.equal(reviews.filter((row) => row.repeated).length, 1);
  let data = await portalService().summary(actor);
  assert.equal(data.plan.id, 'HOME'); assert.equal(data.pendingPlan.id, 'PREMIUM'); assert.equal(data.pendingPlan.effectiveDate, '2026-12-01');
  assert.equal(data.requests[0].status, 'approved');
  advance('2026-12-01'); await billing.__testing.billCustomer('12345', 1);
  data = await portalService().summary(actor); assert.equal(data.plan.id, 'PREMIUM');
  assert.equal((await account()).invoices[0].amountCents, 12000);
});

test('portal: rejected requests keep current plan and expose the review reason, not a false scheduled change', async () => {
  const { actor } = await activatedCustomer(); await plan('PREMIUM', '200');
  const requested = await portalService().requestPlan(actor, planInput());
  await portalService().decide(managerActor, requested.id, { decision: 'reject', note: 'Discuss service coverage with the office.' });
  const data = await portalService().summary(actor);
  assert.equal(data.plan.id, 'HOME'); assert.equal(data.pendingPlan, null);
  assert.equal(data.requests[0].status, 'rejected'); assert.match(data.requests[0].reviewNote, /coverage/);
  assert.equal(await count('customer_plan_history'), 1);
});

test('portal: stale prices, deactivated plans, quarterly targets and accounts needing review cannot bypass approval safeguards', async () => {
  const { actor } = await activatedCustomer(); const target = await plan('PREMIUM', '200'); await plan('QUARTER', '500', 'quarterly');
  await assert.rejects(() => portalService().requestPlan(actor, planInput({ planId: 'QUARTER' })), /active monthly plan/);
  await assert.rejects(() => portalService().requestPlan(actor, planInput({ expectedAmountCents: 1 })), /pricing/);
  const requested = await portalService().requestPlan(actor, planInput());
  await rows("INSERT INTO plan_prices (plan_id, amount, effective_from) VALUES (?, 220, '2026-12-01')", [target]);
  await assert.rejects(() => portalService().decide(managerActor, requested.id, { decision: 'approve', note: 'Review', expectedAmountCents: 20000, expectedEffectiveDate: '2026-12-01' }), /pricing/);
  assert.equal((await portalService().reviewDetail(managerActor, requested.id)).approvalQuote.amountCents, 22000);
  await rows("UPDATE plans SET status = 'inactive' WHERE id = ?", [target]);
  assert.match((await portalService().reviewDetail(managerActor, requested.id)).approvalQuote.blocked, /changed/);
  await assert.rejects(() => portalService().decide(managerActor, requested.id, { decision: 'approve', note: 'Review', expectedAmountCents: 22000, expectedEffectiveDate: '2026-12-01' }), /no longer active/);
});

test('portal: delayed approval recalculates next-month date and never backdates a change', async () => {
  const { actor } = await activatedCustomer(); await plan('PREMIUM', '200');
  const requested = await portalService().requestPlan(actor, planInput()); advance('2026-12-03');
  const detail = await portalService().reviewDetail(managerActor, requested.id);
  assert.equal(detail.approvalQuote.effectiveDate, '2027-01-01');
  const approved = await portalService().decide(managerActor, requested.id, { decision: 'approve', note: 'Approved this month', expectedAmountCents: 20000, expectedEffectiveDate: '2027-01-01' });
  assert.equal(approved.effectiveDate, '2027-01-01');
  assert.equal((await portalService().summary(actor)).plan.id, 'HOME');
});

test('portal: full activation HTTP flow creates a usable login token without returning the OTP or password hash', async () => {
  await customer();
  const sent = await http('/customer-portal/activation/code', { method: 'POST', authenticated: false, body: { customerId: '12345', phone: '0200000000' } });
  assert.equal(sent.body.code, 1);
  assert.equal(smsRequests[0].data.destinations[0], '233241234567');
  const verified = await http('/customer-portal/activation/verify', { method: 'POST', authenticated: false, body: { challenge: sent.body.data.challenge, code: lastActivationCode() } });
  assert.equal(verified.body.code, 1);
  const sixCharacters = 'abcdef';
  const setup = await http('/customer-portal/activation/password', { method: 'POST', authenticated: false, body: { setupToken: verified.body.data.setupToken, password: sixCharacters, confirmPassword: sixCharacters } });
  assert.equal(setup.body.code, 1);
  const login = await http('/login', { method: 'POST', authenticated: false, body: { username: '12345', password: sixCharacters } });
  assert.equal(login.body.user.role, 'Customer'); assert.equal(login.body.user.password, undefined);
  const response = await fetch(`${origin}/customer-portal/me`, { headers: { 'x-access-token': login.body.token } });
  assert.equal((await response.json()).data.customer.id, '12345');
  const staffUsers = await http('/admin/users');
  assert.equal(staffUsers.body.data.some((user) => user.role === 'Customer'), false);
});

test('portal: private verification SMS failures do not auto-retry or expose codes in notification history', async () => {
  await customer(); smsMode = 'reject';
  const first = await accessService().requestCode('12345');
  await assert.rejects(() => accessService().verifyCode(first.challenge, lastActivationCode()), /invalid/);
  clock.now = '2026-11-03T10:01:01Z'; smsMode = 'timeout';
  const second = await accessService().requestCode('12345');
  assert.equal((await rows('SELECT status FROM customer_activation_codes ORDER BY id DESC LIMIT 1'))[0].status, 'unknown');
  const calls = smsRequests.length; await sms.processQueue();
  assert.equal(smsRequests.length, calls); assert.equal(await count('sms_outbox'), 0);
  // A user entering the correct code proves receipt even after an uncertain HTTP response.
  assert.ok((await accessService().verifyCode(second.challenge, lastActivationCode())).setupToken);
});

test('password change: legacy credentials grant a restricted token until one successful password change', async () => {
  await rows("UPDATE users SET password = 'staff-existing-password' WHERE id = 1");
  const legacyPassword = 'staff-existing-password';
  const login = (username, password) => http('/login', { method: 'POST', authenticated: false, body: { username, password } });
  const staff = await login('test-admin', legacyPassword);
  assert.equal(staff.body.code, 1);
  assert.equal(staff.body.passwordChangeRequired, true);
  assert.equal(staff.body.token, undefined);
  assert.equal((await rows('SELECT password FROM users WHERE id = 1'))[0].password, legacyPassword);
  const auth = (token) => ({ 'x-access-token': token, 'Content-Type': 'application/json' });
  const legacySession = jwt.sign({ user_id: 1, role: 'Admin' }, secret);
  for (const path of ['/admin/customers', '/billing/customers', '/fleet/options', '/login/isUserAuth']) {
    assert.equal((await fetch(`${origin}${path}`, { headers: auth(staff.body.changeToken) })).status, 401);
    assert.equal((await fetch(`${origin}${path}`, { headers: auth(legacySession) })).status, 401);
  }
  const replacement = '123456';
  const change = (token, password = replacement, confirmPassword = password) => fetch(`${origin}/login/change-required-password`,
    { method: 'POST', headers: auth(token), body: JSON.stringify({ password, confirmPassword, userId: 999 }) });
  assert.equal((await change(legacySession)).status, 401);
  const claims = jwt.decode(staff.body.changeToken);
  const expired = jwt.sign({ ...claims, exp: Math.floor(Date.now() / 1000) - 1 }, secret);
  assert.equal((await change(expired)).status, 401);
  assert.equal((await change(staff.body.changeToken, legacyPassword)).status, 400);
  assert.equal((await change(staff.body.changeToken, replacement, 'different password')).status, 400);
  assert.equal((await change(staff.body.changeToken, 'short')).status, 400);
  const outcomes = await Promise.all([change(staff.body.changeToken), change(staff.body.changeToken)]);
  assert.deepEqual(outcomes.map((result) => result.status).sort(), [200, 401]);
  const completed = await outcomes.find((result) => result.ok).json();
  assert.equal(completed.user.id, 1);
  assert.equal(completed.user.password, undefined);
  assert.equal((await fetch(`${origin}/admin/customers`, { headers: auth(completed.token) })).status, 200);
  assert.equal((await login('test-admin', legacyPassword)).body.code, 2);
  assert.ok((await login('test-admin', replacement)).body.token);
  const [saved] = await rows('SELECT password, must_change_password FROM users WHERE id = 1');
  assert.match(saved.password, /^scrypt\$/);
  assert.equal(saved.must_change_password, 0);
  const con = await isolatedPool.getConnection();
  try { await require('../migrations/requiredPasswordChange')(con); } finally { con.release(); }
  assert.equal((await rows('SELECT must_change_password FROM users WHERE id = 1'))[0].must_change_password, 0);
  const [event] = await rows("SELECT details FROM activity_logs WHERE action = 'CHANGE_REQUIRED_PASSWORD'");
  assert.deepEqual(JSON.parse(event.details), { userId: 1 });
  await rows("INSERT INTO users (fullname, username, password, role) VALUES ('Unlinked legacy login', 'legacy-customer', 'plain-password', 'Customer')");
  const unlinked = await login('legacy-customer', 'plain-password');
  assert.equal(unlinked.body.code, 2);
});

test('password change: new staff have hashed temporary passwords, and existing linked customers also change once', async () => {
  const temporary = 'staff1';
  const login = (username, password) => http('/login', { method: 'POST', authenticated: false, body: { username, password } });
  const created = await http('/admin/users', { method: 'POST', body: { fullname: 'New Field Staff', username: 'new-field', password: temporary, workTitle: 'other' } });
  assert.equal(created.body.code, 1);
  const [staff] = await rows('SELECT password, must_change_password FROM users WHERE id = ?', [created.body.data.id]);
  assert.match(staff.password, /^scrypt\$/);
  assert.equal(staff.must_change_password, 1);
  assert.equal((await login('new-field', temporary)).body.passwordChangeRequired, true);
  await activatedCustomer();
  const first = await login('12345', testPassword);
  assert.ok(first.body.token); // A new activation already chose its permanent password.
  await rows("UPDATE users SET must_change_password=1 WHERE username='12345'");
  const gated = await login('12345', testPassword);
  assert.equal(gated.body.passwordChangeRequired, true);
  assert.equal(gated.body.token, undefined);
  const token = gated.body.changeToken;
  assert.equal((await fetch(`${origin}/customer-portal/me`, { headers: { 'x-access-token': token } })).status, 401);
  const replacement = 'New customer password 2026!';
  const changed = await fetch(`${origin}/login/change-required-password`, { method: 'POST',
    headers: { 'x-access-token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: replacement, confirmPassword: replacement }) });
  assert.equal(changed.status, 200);
  const result = await changed.json();
  assert.equal(result.user.role, 'Customer');
  assert.equal((await fetch(`${origin}/customer-portal/me`, { headers: { 'x-access-token': result.token } })).status, 200);
});

const registerRate = async (patch) => http('/admin/customers', { method: 'POST', body: { ...editBody(), ...patch } });
test('legacy plan cleanup: hides old choices, removes only unused Business Pro, and preserves customer billing terms', async () => {
  const homeBasic = await plan('HOME-BASIC', '120.00');
  const homePlus = await plan('HOME-PLUS', '220.00');
  const business = await plan('BIZ-PRO', '500.00');
  await rows('UPDATE plans SET pickup_frequency=2, bin_count=2 WHERE id=?', [homePlus]);
  const registration = await registerRate({ planId: 'HOME-PLUS', customPlanAmount: '194.50' });
  assert.equal(registration.body.code, 1);
  const before = await rows('SELECT * FROM billing_subscriptions');
  const rates = await rows('SELECT * FROM customer_plan_rates');
  const history = await rows('SELECT * FROM customer_plan_history');
  const run = async () => {
    const con = await isolatedPool.getConnection();
    try { return await require('../migrations/retireLegacyPlans')(con); } finally { con.release(); }
  };
  assert.equal((await run()).deletedBusinessPro, true);
  assert.equal((await run()).deletedBusinessPro, false);
  const plans = (await http('/admin/plans')).body.data;
  assert.deepEqual(plans.map(({ planCode }) => planCode), ['HOME']);
  const archived = await rows('SELECT status, archived_at FROM plans WHERE id IN (?)', [[homeBasic, homePlus]]);
  assert.equal(archived.length, 2);
  assert.ok(archived.every((item) => item.status === 'inactive' && item.archived_at));
  assert.equal((await rows('SELECT id FROM plan_prices WHERE plan_id=?', [business])).length, 0);
  assert.equal((await rows('SELECT id FROM plan_prices WHERE plan_id IN (?)', [[homeBasic, homePlus]])).length, 2);
  assert.deepEqual(await rows('SELECT * FROM billing_subscriptions'), before);
  assert.deepEqual(await rows('SELECT * FROM customer_plan_rates'), rates);
  assert.deepEqual(await rows('SELECT * FROM customer_plan_history'), history);
  const url = `/admin/customers/${registration.body.data.id}`;
  const detail = (await http(url)).body.data;
  assert.deepEqual([detail.planId, detail.pickupFrequency, Number(detail.customRateCents)], ['HOME-PLUS', 2, 19450]);
  assert.equal((await registerRate({ planId: 'HOME-PLUS' })).status, 400);
  assert.equal((await http(url, { method: 'PATCH', body: { ...editBody('HOME-PLUS'), standardBinCount: 2 } })).body.code, 1);
  assert.equal((await http(`/admin/plans/${homePlus}`, { method: 'PATCH', body: {
    planCode: 'HOME-PLUS', name: 'Home Plus', billingCycle: 'monthly', amount: '220', pickupFrequency: 2, graceDays: 5, status: 'active', binCount: 2
  } })).status, 409);
  assert.equal(await count('billing_invoices'), 0);
});

test('legacy plan cleanup: Business Pro with a linked customer or billing history is archived, never deleted', async () => {
  const business = await plan('BIZ-PRO', '500.00');
  const customerAccount = await customer({ planCode: 'BIZ-PRO' });
  const history = await rows('SELECT * FROM customer_plan_history');
  const con = await isolatedPool.getConnection();
  try { assert.equal((await require('../migrations/retireLegacyPlans')(con)).deletedBusinessPro, false); } finally { con.release(); }
  const [retired] = await rows('SELECT status, archived_at FROM plans WHERE id=?', [business]);
  assert.equal(retired.status, 'inactive');
  assert.ok(retired.archived_at);
  assert.deepEqual(await rows('SELECT * FROM customer_plan_history'), history);
  assert.equal((await account(customerAccount.customer_code)).subscription.cycleAmountCents, 50000);
  assert.equal((await rows('SELECT id FROM plan_prices WHERE plan_id=?', [business])).length, 1);
});
test('consolidate legacy Standard: copies configured counts once, preserves agreements and removes unreferenced old plans', async () => {
  const basic = await plan('HOME-BASIC', '87.30');
  const plus = await plan('HOME-PLUS', '225.00');
  await rows('UPDATE plans SET bin_count=1 WHERE id=?', [basic]);
  await rows('UPDATE plans SET bin_count=2, pickup_frequency=2, grace_days=10 WHERE id=?', [plus]);
  await rows("INSERT INTO plan_prices (plan_id, amount, effective_from) VALUES (?, 92.75, '2026-12-01')", [basic]);
  const first = await customer({ planCode: 'HOME-BASIC' });
  const other = await registerRate({ planId: 'HOME-PLUS', customPlanBinCount: 37, binCount: 12, customPlanAmount: '194.55' });
  assert.equal(other.body.code, 1, JSON.stringify(other.body));
  const unknown = await customer({ code: '45678', planCode: 'NO-MATCH' });
  const run = async () => {
    const con = await isolatedPool.getConnection();
    try {
      await require('../migrations/standardBinPlan')(con);
      await require('../migrations/retireLegacyPlans')(con);
      return await require('../migrations/consolidateLegacyStandardPlans')(con);
    } finally { con.release(); }
  };
  assert.deepEqual(await run(), { converted: 2, deferred: 0, removedPlans: ['HOME-BASIC', 'HOME-PLUS'] });
  assert.deepEqual(await run(), { converted: 0, deferred: 0, removedPlans: [] });
  const detail = async (code) => (await http(`/admin/customers/${code}`)).body.data;
  const migrated = await detail(other.body.data.id);
  assert.deepEqual([migrated.planId, migrated.planBinCount, migrated.customPlanBinCount, migrated.binCount, migrated.pickupFrequency, Number(migrated.customRateCents)],
    ['RYT-STANDARD-BINS', null, 37, 12, 2, 19455]);
  assert.equal((await detail(first.customer_code)).customPlanBinCount, 1);
  assert.equal((await detail(unknown.customer_code)).customPlanBinCount, null);
  const cycles = await rows('SELECT cycle_plan_id, cycle_plan_code, cycle_amount_cents, cycle_grace_days FROM billing_subscriptions WHERE cycle_amount_cents IS NOT NULL ORDER BY customer_id');
  assert.deepEqual(cycles.map((r) => [r.cycle_plan_id, r.cycle_plan_code, Number(r.cycle_amount_cents), r.cycle_grace_days]),
    [[null, 'HOME-BASIC', 8730, 5], [null, 'HOME-PLUS', 19455, 10]]);
  assert.equal(await count('billing_invoices'), 0);
  assert.equal(await count('account_ledger'), 0);
  assert.equal(await count('sms_outbox'), 0);
  advance('2026-12-01');
  assert.equal(Number((await detail(first.customer_code)).customRateCents), 9275);
  assert.equal(Number((await detail(other.body.data.id)).customRateCents), 19455);
});

test('standard bin plan: registration issues the first bill and preserves agreed prices until renewal', async () => {
  const { STANDARD_PLAN_CODE } = require('../utils/standardBins');
  const con = await isolatedPool.getConnection();
  try { await require('../migrations/standardBinPlan')(con); } finally { con.release(); }
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Field Staff', 'standard-field', 'Staff')");
  const staff = { role: 'Staff', userId: 9 };
  const capture = ({ planId, ...fields }) => fields;
  const register = (overrides) => http('/admin/customers', { ...staff, method: 'POST', body: { ...capture(editBody()), ...overrides } });
  for (const standardBinCount of [0, '', 0.5, 1.234, '9999.01', '10000']) assert.equal((await register({ standardBinCount })).status, 400);
  assert.equal((await register({ planId: STANDARD_PLAN_CODE })).status, 400);
  const tariff = (await http('/admin/plans')).body.data.find((plan) => plan.planCode === STANDARD_PLAN_CODE);
  assert.deepEqual([Number(tariff.amount), tariff.binCount, tariff.pickupFrequency], [120, 1, 1]);
  const first = await register({ standardBinCount: 37, customPlanAmount: '875.50' });
  const second = await register({ standardBinCount: 204 });
  assert.equal(first.body.code, 1, JSON.stringify(first.body));
  assert.equal(second.body.code, 1, JSON.stringify(second.body));
  const detail = async (result) => (await http(`/admin/customers/${result.body.data.id}`)).body.data;
  const existing = await detail(first);
  assert.deepEqual([existing.planId, existing.customPlanBinCount, Number(existing.customRateCents), existing.billingStatus, existing.currentPlanAmount],
    [STANDARD_PLAN_CODE, 37, 87550, 'active', null]);
  assert.equal(first.body.data.firstBill.amountCents, 87550);
  assert.equal((await account(existing.id)).subscription.serviceStatus, 'awaiting_payment');
  assert.equal(Number((await detail(second)).customRateCents), 2448000);
  const update = (actor, body) => http(`/admin/customers/${existing.id}`, { ...actor, method: 'PATCH', body: { ...capture(editBody()), ...body } });
  assert.equal((await update(staff, { standardBinCount: 127 })).body.code, 1);
  assert.equal(Number((await detail(first)).customRateCents), 87550);
  assert.equal((await update(staff, { standardBinCount: 127, customPlanAmount: '950' })).status, 403);
  assert.equal((await update({}, { standardBinCount: 127, customPlanAmount: '950' })).body.code, 1);
  assert.equal(Number((await detail(first)).customRateCents), 87550);
  const field = (await http('/admin/field-work/today', staff)).body.data;
  assert.deepEqual([field.clients, field.bins], [2, 331]);
  const planBody = { planCode: STANDARD_PLAN_CODE, name: 'Standard Plan', billingCycle: 'monthly', amount: '130', pickupFrequency: 1, graceDays: 7, status: 'active', binCount: 1 };
  const configure = (fields) => http(`/admin/plans/${tariff.id}`, { method: 'PATCH', body: { ...planBody, ...fields } });
  assert.equal((await configure({ pickupFrequency: 2 })).status, 400);
  assert.equal((await configure({})).body.data.nextEffectiveDate, '2026-12-01');
  assert.equal(await count('billing_invoices'), 2);
  assert.equal(await count('account_ledger'), 2);
  assert.equal(await count('sms_outbox'), 0);
  const future = await register({ standardBinCount: 2, joinedDate: '2026-12-01' });
  assert.equal(future.body.code, 1);
  advance('2026-12-01');
  assert.equal(Number((await detail(future)).customRateCents), 26000);
  assert.equal(Number((await detail(first)).customRateCents), 87550);
  assert.equal(future.body.data.firstBill.periodStart, '2026-12-01');
  advance('2026-12-03');
  assert.equal(Number((await detail(first)).customRateCents), 95000);
  await billing.runBilling(1, existing.id);
  assert.equal((await account(existing.id)).subscription.cycleAmountCents, 95000);
  assert.equal(await count('billing_invoices'), 4);
});

test('standard bin plan: decimal quantities persist, round estimates to pesewas and appear in enumeration totals', async () => {
  const con = await isolatedPool.getConnection();
  try { await require('../migrations/standardBinPlan')(con); } finally { con.release(); }
  await rows("UPDATE plan_prices pp JOIN plans p ON p.id = pp.plan_id SET pp.amount = 120.01 WHERE p.plan_code = 'RYT-STANDARD-BINS'");
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Field Staff', 'decimal-bins', 'Staff')");
  const staff = { role: 'Staff', userId: 9 };
  const create = (body) => http('/admin/customers', { ...staff, method: 'POST', body: { ...editBody(), binCount: 4, ...body } });
  const estimated = await create({ standardBinCount: '1.50' });
  const agreed = await create({ standardBinCount: 2.53, customPlanAmount: '280.45' });
  assert.ok([estimated, agreed].every((item) => item.body.code === 1), JSON.stringify([estimated.body, agreed.body]));
  const base = `/admin/customers/${agreed.body.data.id}`;
  assert.equal((await http(base, { ...staff, method: 'PATCH', body: { ...editBody(), standardBinCount: '2.55' } })).body.code, 1);
  const first = (await http(`/admin/customers/${estimated.body.data.id}`)).body.data;
  const second = (await http(base)).body.data;
  assert.deepEqual([first.customPlanBinCount, Number(first.customRateCents), second.customPlanBinCount, Number(second.customRateCents), second.binCount],
    [1.5, 18002, 2.55, 28045, 4]);
  const field = (await http('/admin/field-work/today', staff)).body.data;
  assert.deepEqual([field.clients, field.bins, field.missing], [2, 4.05, 0]);
  const report = await http('/admin/reports/enumeration?scope=latest&review=pending&enumerator=9');
  assert.equal(report.status, 200, JSON.stringify(report.body));
  const review = report.body.data;
  assert.deepEqual([review.totalBins, review.missingBins, review.rows[0].subscriptionBins], [4.05, 0, 2.55]);
  assert.equal(await count('billing_invoices'), 2);
});

test('standard bin plan: upfront bills restore month-end anchors and service follows settlement', async () => {
  const con = await isolatedPool.getConnection();
  try { await require('../migrations/standardBinPlan')(con); } finally { con.release(); }
  await enableSms('bill');
  advance('2027-01-31');
  const created = await http('/admin/customers', { method: 'POST', body: { ...editBody(), joinedDate: '2027-01-31', standardBinCount: 1 } });
  assert.equal(created.body.code, 1, JSON.stringify(created.body));
  const { id, firstBill } = created.body.data;
  assert.deepEqual([firstBill.periodStart, firstBill.periodEnd, firstBill.dueOn, firstBill.amountCents], ['2027-01-31', '2027-02-27', '2027-01-31', 12000]);
  assert.equal(await count('sms_outbox'), 1);
  assert.equal((await account(id)).subscription.serviceStatus, 'awaiting_payment');
  assert.equal((await billing.runBilling(1, id)).created, 0);
  const pay = (amount) => http(`/billing/customers/${id}/entries`, { method: 'POST', body: payment(amount) });
  assert.equal((await pay('50')).status, 200);
  assert.equal((await account(id)).subscription.serviceStatus, 'awaiting_payment');
  assert.equal((await pay('70')).status, 200);
  assert.equal((await account(id)).subscription.serviceStatus, 'active');
  advance('2027-02-28');
  assert.equal((await billing.runBilling(1, id)).created, 1);
  assert.equal((await billing.runBilling(1, id)).created, 0);
  const renewed = await account(id);
  assert.deepEqual([renewed.invoices[0].periodStart, renewed.invoices[0].periodEnd, renewed.subscription.billEligibleFrom, renewed.subscription.serviceStatus],
    ['2027-02-28', '2027-03-30', '2027-03-31', 'awaiting_payment']);
  advance('2027-05-31');
  assert.equal((await billing.runBilling(1, id)).created, 1);
  assert.deepEqual((await account(id)).invoices.map((invoice) => invoice.periodStart), ['2027-05-31', '2027-02-28', '2027-01-31']);
});

test('billing verification: pause registration and billing runs, then schedule existing clients by their saved registration day', async () => {
  const con = await isolatedPool.getConnection();
  try { await require('../migrations/standardBinPlan')(con); } finally { con.release(); }
  await customer(); // An already-active legacy account must not back-bill at cutover.
  const settings = (billingLive) => http('/admin/billing-settings', { method: 'PATCH',
    body: { firstMonthPolicy: 'full_month', automaticBilling: false, billingLive } });
  assert.equal((await settings(false)).body.data.billingLive, false);
  const register = (joinedDate) => http('/admin/customers', { method: 'POST', body: { ...editBody(), joinedDate, standardBinCount: 1 } });
  const newClient = await register('2026-11-03');
  const imported = await register('2026-08-31');
  assert.equal(newClient.body.code, 1, JSON.stringify(newClient.body));
  assert.equal(imported.body.code, 1, JSON.stringify(imported.body));
  assert.equal(newClient.body.data.firstBill, undefined);
  const id = imported.body.data.id;
  const activate = (serviceStart) => http(`/billing/customers/${id}/activate`, { method: 'POST', body: { serviceStart } });
  assert.equal((await activate('2026-11-03')).status, 409);
  assert.equal((await http('/billing/run', { method: 'POST', body: {} })).status, 409);
  assert.equal((await billing.runBilling(null, null, true)).created, 0);
  assert.equal(await count('billing_invoices'), 0);
  advance('2026-12-10');
  assert.equal((await settings(true)).body.data.billingLive, true);
  assert.equal((await billing.runBilling(1, '12345')).created, 0);
  assert.equal((await account('12345')).subscription.status, 'needs_review');
  assert.match((await activate('2026-12-10')).body.message, /2026-12-31/);
  const scheduled = await account(id);
  assert.equal(scheduled.customer.joinedDate, '2026-08-31');
  assert.equal(scheduled.subscription.serviceStatus, 'transition');
  assert.equal(scheduled.invoices.length, 0);
  advance('2026-12-31');
  assert.equal((await billing.runBilling(1, id)).created, 1);
  const current = await account(id);
  assert.equal(current.invoices.length, 1);
  assert.equal(current.invoices[0].periodStart, '2026-12-31');
  assert.equal(current.invoices[0].periodEnd, '2027-01-30');
  assert.equal((await http(`/billing/customers/${id}/entries`, { method: 'POST',
    body: payment('35', { type: 'debit_adjustment', note: 'Verified opening balance from legacy account' }) })).body.code, 1);
  const posted = await account(id);
  assert.equal(posted.invoices.length, 1);
  assert.equal(posted.summary.owingCents, 15500);
});

test('bulk billing status: selected accounts schedule without billing, pause safely and resume without back-billing', async () => {
  await enableSms('bill');
  await rows('UPDATE billing_settings SET billing_live = 0 WHERE id = 1');
  const first = await customer({ code: '19001', joined: '2026-08-31' });
  const second = await customer({ code: '19002', joined: '2026-09-03' });
  const excluded = await customer({ code: '19003', joined: '2026-09-03' });
  const inactive = await customer({ code: '19004', joined: '2026-09-03', status: 'inactive' });
  const endpoint = '/billing/subscription-status';
  const list = async () => {
    const response = await http(endpoint);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data;
  };
  const send = (action, selection) => http(endpoint, { method: 'POST', body: { action, selection } });
  const review = (accounts, ...clients) => clients.map(({ customer_code }) => accounts.find(({ id }) => id === customer_code));
  assert.equal((await http(endpoint, { role: 'Support' })).status, 403);
  assert.equal((await list()).billingLive, false);
  const candidates = review((await list()).accounts, first, second);
  assert.deepEqual(candidates.map(({ firstBillDate }) => firstBillDate), ['2026-11-30', '2026-11-03']);
  assert.equal((await send('activate', candidates)).body.data.changed.length, 0);
  await rows("UPDATE billing_settings SET billing_live = 1, billing_live_from = '2026-11-03' WHERE id = 1");
  const [inactiveRow] = review((await list()).accounts, inactive);
  assert.equal((await send('activate', [...candidates, candidates[0]])).status, 400);
  const stale = await send('activate', [{ ...candidates[0], firstBillDate: '2026-12-31' }]);
  assert.match(stale.body.data.skipped[0].reason, /date changed/);
  const activated = (await send('activate', [...candidates, inactiveRow])).body.data;
  assert.deepEqual(activated.changed.map(({ id }) => id), [first.customer_code, second.customer_code]);
  assert.match(activated.skipped[0].reason, /inactive/);
  assert.equal((await send('activate', candidates)).body.data.changed.length, 0);
  assert.equal((await account(excluded.customer_code)).subscription.status, 'needs_review');
  assert.equal(await count('billing_invoices'), 0);
  assert.equal(await count('sms_outbox'), 0);
  assert.equal((await billing.runBilling(1, second.customer_code)).created, 1);
  const beforePause = await account(second.customer_code);
  const selected = review((await list()).accounts, second);
  await rows('UPDATE billing_settings SET billing_live = 0 WHERE id = 1');
  assert.equal((await send('pause', selected)).body.data.changed.length, 1);
  assert.equal((await send('pause', selected)).body.data.changed.length, 0);
  const paused = await account(second.customer_code);
  assert.equal(paused.customer.status, 'active');
  assert.equal(paused.subscription.status, 'paused');
  assert.deepEqual(paused.statement, beforePause.statement);
  assert.deepEqual(paused.invoices, beforePause.invoices);
  advance('2026-12-10');
  await rows('UPDATE billing_settings SET billing_live = 1 WHERE id = 1');
  assert.equal((await billing.runBilling(1, second.customer_code)).created, 0);
  const resume = (await send('activate', review((await list()).accounts, second))).body.data;
  assert.deepEqual(resume.changed, [{ id: second.customer_code, firstBillDate: '2027-01-03' }]);
  assert.equal((await account(second.customer_code)).invoices.length, 1);
  assert.equal((await send('pause', selected)).body.data.changed.length, 0);
});

test('tally billing: scoped pickups request approval, bill 30 bins once, and keep billed counts immutable', async () => {
  await rows("INSERT INTO users (id,fullname,username,role,work_title) VALUES (9,'Tally Driver','tally-driver','Driver','driver')");
  await rows(`INSERT INTO drivers (user_id, driver_code, full_name, zone_id, status)
    SELECT 9, 'TALLY-DRIVER', 'Tally Driver', id, 'available' FROM zones WHERE zone_code = 'ZONE1'`);
  await rows('UPDATE billing_settings SET billing_live = 0 WHERE id = 1');
  const client = await customer({ joined: '2026-08-03' });
  const driver = { userId: 9, role: 'Driver' };
  const record = (bins, requestKey = randomUUID()) => http('/fleet/tally/pickups', {
    ...driver, method: 'POST', body: { customerId: client.customer_code, bins, requestKey }
  });
  assert.equal((await http('/fleet/tally/customers?search=AMA', driver)).body.data.length, 1);
  assert.equal((await record(0)).status, 400);
  const key = randomUUID();
  const first = await record(8, key);
  assert.equal(first.body.code, 1, JSON.stringify(first.body));
  assert.equal((await record(8, key)).body.data.repeated, true);
  assert.equal((await record(9, key)).status, 409);
  assert.equal((await record(11)).body.code, 1);
  const requests = '/billing/tally/requests';
  const [request] = (await http(requests)).body.data;
  assert.equal((await http(requests, driver)).status, 403);
  assert.equal((await http(`${requests}/${request.id}`)).body.data.blocked.includes('verification'), true);
  assert.equal(await count('tally_switch_requests'), 1);
  assert.equal(await count('billing_invoices'), 0);
  await rows("UPDATE billing_settings SET billing_live = 1, billing_live_from = '2026-11-03' WHERE id = 1");
  assert.equal((await http(`${requests}/${request.id}`)).body.data.effectiveFrom, '2026-11-03');
  const decide = (expectedStart) => http(`${requests}/${request.id}/review`, { method: 'POST', body: { decision: 'approved', note: 'Agreed per pickup charging', expectedStart } });
  assert.equal((await decide('2026-12-03')).status, 409);
  assert.equal((await decide('2026-11-03')).body.data.effectiveFrom, '2026-11-03');
  advance('2026-11-10');
  assert.equal((await record(10)).body.code, 1);
  const pickup = (await http('/billing/tally/pickups')).body.data.find(({ bins }) => bins === 11);
  const correct = () => http(`/billing/tally/pickups/${pickup.id}`, { method: 'PATCH', body: { bins: 12, expectedBins: 11, note: 'Verified count' } });
  assert.equal((await correct()).body.code, 1);
  assert.equal((await billing.runBilling(1)).created, 0);
  advance('2026-12-03');
  assert.equal((await billing.runBilling(1)).created, 1);
  assert.equal((await billing.runBilling(1)).created, 0);
  const [invoice] = (await account()).invoices;
  assert.deepEqual([invoice.amountCents, invoice.tallyBins, invoice.tallyRateCents, invoice.periodStart, invoice.periodEnd], [90000, 30, 3000, '2026-11-03', '2026-12-02']);
  assert.deepEqual(invoice.tallyPickups.map(({ bins }) => bins), [8, 12, 10]);
  assert.equal((await correct()).status, 409);
  advance('2027-01-03');
  assert.equal((await billing.runBilling(1)).created, 1);
  assert.deepEqual((await account()).invoices.map(({ amountCents, tallyBins }) => [amountCents, tallyBins]), [[12000, 0], [90000, 30]]);
});

test('tally billing: the first anniversary bills uncovered earlier pickups and empty cycles use the agreed monthly amount', async () => {
  const con = await isolatedPool.getConnection();
  try { await require('../migrations/standardBinPlan')(con); } finally { con.release(); }
  await rows("UPDATE billing_settings SET billing_live = 0, billing_live_from = '2026-11-13', tally_fallback_from = '2026-11-13' WHERE id = 1");
  advance('2026-11-13');
  const created = await http('/admin/customers', { method: 'POST', body: { ...editBody(), joinedDate: '2026-08-27', standardBinCount: 1, customPlanAmount: '155.25' } });
  assert.equal(created.body.code, 1, JSON.stringify(created.body));
  const { id } = created.body.data;
  await rows("UPDATE billing_settings SET billing_live = 1 WHERE id = 1");
  assert.equal((await http(`/billing/customers/${id}/activate`, { method: 'POST', body: { serviceStart: '2026-11-27' } })).body.code, 1);
  await rows("INSERT INTO users (id, fullname, username, role, menu_access) VALUES (9, 'Tally Clerk', 'tally-fallback', 'Staff', '[\"driver-tally\"]')");
  const record = (bins) => http('/fleet/tally/pickups', { userId: 9, role: 'Staff', method: 'POST',
    body: { customerId: id, bins, requestKey: randomUUID() } });
  assert.equal((await record(5)).body.code, 1);
  const [request] = (await http('/billing/tally/requests')).body.data;
  const approval = await http(`/billing/tally/requests/${request.id}/review`, { method: 'POST',
    body: { decision: 'approved', note: 'Tally agreed on the 27th', expectedStart: '2026-11-27' } });
  assert.equal(approval.body.code, 1, JSON.stringify(approval.body));
  assert.equal((await account(id)).subscription.billEligibleFrom, '2026-11-27');
  advance('2026-11-26');
  assert.equal((await record(3)).body.code, 1);
  assert.equal((await billing.runBilling(1, id)).created, 0);
  advance('2026-11-27');
  assert.equal((await billing.runBilling(1, id)).created, 1);
  assert.equal((await billing.runBilling(1, id)).created, 0);
  const [invoice] = (await account(id)).invoices;
  assert.deepEqual([invoice.tallyBins, invoice.amountCents, invoice.periodStart, invoice.periodEnd],
    [8, 24000, '2026-11-13', '2026-11-26']);
  advance('2026-12-27');
  assert.equal((await billing.runBilling(1, id)).created, 1);
  const [fallback] = (await account(id)).invoices;
  assert.deepEqual([fallback.tallyBins, fallback.amountCents, fallback.periodStart, fallback.periodEnd],
    [0, 15525, '2026-11-27', '2026-12-26']);
});

test('tally billing: a future switch preserves an upfront invoice and charges only post-switch collections', async () => {
  const con = await isolatedPool.getConnection();
  try { await require('../migrations/standardBinPlan')(con); } finally { con.release(); }
  const created = await http('/admin/customers', { method: 'POST', body: { ...editBody(), standardBinCount: 1 } });
  assert.equal(created.body.code, 1, JSON.stringify(created.body));
  const id = created.body.data.id;
  await rows("INSERT INTO users (id, fullname, username, role, work_title) VALUES (9,'Tally Driver','switch-driver','Driver','driver')");
  await rows(`INSERT INTO drivers (user_id, driver_code, full_name, zone_id, status)
    SELECT 9, 'SWITCH-DRIVER', 'Tally Driver', id, 'available' FROM zones WHERE zone_code = 'ZONE1'`);
  const record = (bins) => http('/fleet/tally/pickups', { userId: 9, role: 'Driver', method: 'POST',
    body: { customerId: id, bins, requestKey: randomUUID() } });
  assert.equal((await record(5)).body.code, 1);
  const [r] = (await http('/billing/tally/requests')).body.data;
  assert.equal((await http(`/billing/tally/requests/${r.id}`, {})).body.data.effectiveFrom, '2026-12-03');
  const approval = await http(`/billing/tally/requests/${r.id}/review`, { method: 'POST',
    body: { decision: 'approved', note: 'Move to Tally after upfront period', expectedStart: '2026-12-03' } });
  assert.equal(approval.body.code, 1, JSON.stringify(approval.body));
  advance('2026-12-03');
  assert.equal((await record(2)).body.code, 1);
  assert.equal((await billing.runBilling(1)).created, 0);
  advance('2027-01-03');
  assert.equal((await billing.runBilling(1)).created, 1);
  assert.deepEqual((await account(id)).invoices.map(({ amountCents, tallyBins }) => [amountCents, tallyBins]), [[6000, 2], [12000, null]]);
});

test('tally billing: assigned visits record one pickup through confirmation, not the standalone entry point', async () => {
  const { runId, client } = await fleetAssigned();
  await fleetStart(runId);
  const stop = (await fleetHttp(`/runs/${runId}`, asDriver)).body.data.stops[0];
  const separate = await fleetHttp('/tally/pickups', { ...asDriver, method: 'POST',
    body: { customerId: client.customer_code, bins: 2, requestKey: randomUUID() } });
  assert.equal(separate.status, 409);
  const url = `/runs/${runId}/stops/${stop.id}/confirm`;
  const body = { ...gpsPoint(), status: 'collected', note: 'Emptied both bins', tallyBins: 2 };
  assert.equal((await fleetHttp(url, { ...asDriver, method: 'POST', body })).body.code, 1);
  assert.equal((await fleetHttp(url, { ...asDriver, method: 'POST', body })).body.data.repeated, true);
  assert.equal(await count('tally_pickups'), 1);
  assert.equal(await count('tally_switch_requests'), 1);
  assert.equal((await fleetHttp(`/runs/${runId}`, asDriver)).body.data.stops[0].tallyBins, 2);
});

test('tally billing: staff of other roles can record only when the administrator assigns the menu card', async () => {
  await customer();
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9,'Support Recorder','tally-support','Support'), (10,'Staff Recorder','tally-staff','Staff'), (11,'Customer','tally-customer','Customer')");
  const pickup = { method: 'POST', body: { customerId: '12345', bins: 3, requestKey: randomUUID() } };
  const search = '/tally/customers?search=12345';
  for (const [id, role] of [[9, 'Support'], [10, 'Staff']]) {
    const actor = { userId: id, role };
    assert.equal((await fleetHttp(search, actor)).status, 403);
    assert.equal((await fleetHttp('/TALLY/customers/?search=12345', actor)).status, 403);
    await rows('UPDATE users SET menu_access=? WHERE id=?', [require('../utils/staffMenuAccess').validateMenuAccess(['driver-tally'], role), id]);
    assert.equal((await fleetHttp(search, actor)).body.data[0].id, '12345');
    assert.equal((await fleetHttp('/tally/pickups', { ...pickup, ...actor, body: { ...pickup.body, requestKey: randomUUID() } })).body.code, 1);
    assert.equal((await http('/billing/tally/requests', actor)).status, 403);
    await rows('UPDATE users SET menu_access=? WHERE id=?', ['[]', id]);
    assert.equal((await fleetHttp('/tally/pickups', { ...pickup, ...actor })).status, 403);
  }
  await rows("UPDATE users SET menu_access='[\"driver-tally\"]' WHERE id=11");
  assert.equal((await fleetHttp(search, { userId: 11, role: 'Customer' })).status, 403);
  assert.equal(await count('tally_pickups'), 2);
  assert.equal(await count('tally_switch_requests'), 1);
});

test('tally billing: per-client history includes other staff and only the recorder can remove an unbilled pickup', async () => {
  await rows('UPDATE billing_settings SET billing_live = 0 WHERE id = 1');
  const client = await customer();
  await customer({ code: '23456' });
  await rows(`INSERT INTO users (id, fullname, username, role, work_title, menu_access) VALUES
    (9,'First Driver','tally-history-driver','Driver','driver',NULL),
    (10,'Other Recorder','tally-history-staff','Staff','other','["driver-tally"]'),
    (11,'Outside Driver','tally-other-zone','Driver','driver',NULL)`);
  await rows(`INSERT INTO drivers (user_id, driver_code, full_name, zone_id, status)
    SELECT 9, 'HISTORY-DRIVER', 'First Driver', id, 'available' FROM zones WHERE zone_code = 'ZONE1'`);
  const driver = { userId: 9, role: 'Driver' };
  const staff = { userId: 10, role: 'Staff' };
  const record = (actor, bins, customerId = client.customer_code) => fleetHttp('/tally/pickups', { ...actor, method: 'POST',
    body: { customerId, bins, note: `${bins} bins verified on site`, requestKey: randomUUID() } });
  const own = (await record(driver, 4)).body.data.id;
  const other = (await record(staff, 6)).body.data.id;
  const different = (await record(staff, 10, '23456')).body.data.id;
  const subject = `/tally/customers/${client.customer_code}`;
  const load = () => fleetHttp(`${subject}/history?page=1&limit=10`, driver);
  const history = (await load()).body.data;
  assert.deepEqual([history.total, history.page, history.limit], [2, 0, 10]);
  assert.deepEqual(history.rows.map(({ id, bins, recordedBy, own: mine, canRemove }) => [id, bins, recordedBy, mine, canRemove]),
    [[other, 6, 'Other Recorder', 0, 0], [own, 4, 'First Driver', 1, 1]]);
  assert.deepEqual(history.rows.map(({ note }) => note), ['6 bins verified on site', '4 bins verified on site']);
  assert.equal('reference' in history.rows[0], false);
  assert.equal((await fleetHttp(`${subject}/history`, { userId: 11, role: 'Driver' })).status, 404);
  const remove = (actor, id, expectedBins) => fleetHttp(`${subject}/pickups/${id}/void`, { ...actor, method: 'POST',
    body: { expectedBins, note: 'Entered by mistake' } });
  assert.equal((await remove(driver, other, 6)).status, 403);
  assert.equal((await remove(staff, different, 10)).status, 404);
  assert.equal((await remove(driver, own, 4)).body.code, 1);
  assert.equal((await remove(driver, own, 4)).body.code, 1);
  const voided = (await load()).body.data.rows.find(({ id }) => id === own);
  assert.deepEqual([voided.billingStatus, voided.canRemove, voided.bins], ['Voided', 0, 4]);
  await rows("UPDATE billing_settings SET billing_live = 1, billing_live_from = '2026-11-03' WHERE id = 1");
  const request = (await http('/billing/tally/requests')).body.data.find(({ customerId }) => customerId === client.customer_code);
  assert.equal((await http(`/billing/tally/requests/${request.id}/review`, { method: 'POST',
    body: { decision: 'approved', note: 'Tally agreed', expectedStart: '2026-11-03' } })).body.code, 1);
  advance('2026-12-03');
  assert.equal((await billing.runBilling(1, client.customer_code)).created, 1);
  assert.equal((await remove(staff, other, 6)).status, 409);
  const office = (await http(`/billing/customers/${client.customer_code}/tally-history`)).body.data;
  assert.deepEqual(office.rows.map(({ billingStatus, bins }) => [billingStatus, bins]), [['Billed', 6], ['Voided', 4]]);
  assert.equal((await account()).hasTallyHistory, true);
  assert.equal((await account()).invoices[0].amountCents, 18000);
  assert.equal((await http(`/billing/customers/${client.customer_code}/tally-history`, driver)).status, 403);
});

test('standard bin plan: capturing existing quantities preserves legacy assignments, rates and pending switches', async () => {
  const original = await registerRate({ customPlanAmount: '94.50' });
  const base = `/admin/customers/${original.body.data.id}`;
  await plan('NEXT', '170.00');
  assert.equal((await http(base, { method: 'PATCH', body: editBody('NEXT') })).body.code, 1);
  const assignments = await rows('SELECT * FROM customer_plan_history ORDER BY id');
  const prices = await rows('SELECT * FROM customer_plan_rates ORDER BY history_id, effective_from');
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9,'Field Staff','retain-plan','Staff')");
  const response = await http(base, { method: 'PATCH', role: 'Staff', userId: 9, body: { ...editBody(), standardBinCount: 120 } });
  assert.equal(response.body.code, 1, JSON.stringify(response.body));
  const stored = (await http(base)).body.data;
  assert.deepEqual([stored.planId, stored.pendingPlanId, stored.customPlanBinCount, Number(stored.customRateCents)], ['HOME', 'NEXT', 120, 9450]);
  assert.deepEqual(await rows('SELECT * FROM customer_plan_history ORDER BY id'), assignments);
  assert.deepEqual(await rows('SELECT * FROM customer_plan_rates ORDER BY history_id, effective_from'), prices);
});
test('customer custom bins: saves a required positive quantity for field totals without changing pricing', async () => {
  await rows("UPDATE plans SET bin_count = 2 WHERE plan_code = 'HOME'");
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Field Staff', 'custom-bins', 'Staff')");
  const staff = { role: 'Staff', userId: 9 };
  const create = (overrides) => http('/admin/customers', { ...staff, method: 'POST', body: { ...editBody(), ...overrides } });
  for (const customPlanBinCount of ['', 0, -1, 1.5, 10000, true, '12 bins']) {
    assert.equal((await create({ customPlanBinCount })).status, 400);
  }
  assert.equal((await create({ customPlanBinCount: 7, planId: ':custom-bins' })).body.code, 2);
  const registered = await create({ customPlanBinCount: '7', binCount: 18 });
  assert.equal(registered.body.code, 1, JSON.stringify(registered.body));
  const url = `/admin/customers/${registered.body.data.id}`;
  const edit = (overrides = {}) => http(url, { ...staff, method: 'PATCH', body: { ...editBody(), ...overrides } });
  const detail = (await http(url, staff)).body.data;
  assert.deepEqual([detail.planId, detail.planBinCount, detail.customPlanBinCount, detail.binCount], ['HOME', 2, 7, 18]);
  const accountBefore = await rows('SELECT * FROM billing_subscriptions');
  const planBefore = await rows('SELECT * FROM customer_plan_history');
  const summary = async () => (await http('/admin/field-work/today', staff)).body.data;
  assert.equal((await summary()).bins, 7);
  assert.equal((await edit()).body.code, 1); // Older clients omit the override.
  assert.equal((await http(url, staff)).body.data.customPlanBinCount, 7);
  assert.equal((await edit({ customPlanBinCount: 9 })).body.code, 1);
  assert.equal((await summary()).bins, 9);
  assert.equal((await edit({ customPlanBinCount: null })).body.code, 1);
  assert.equal((await http(url, staff)).body.data.customPlanBinCount, null);
  assert.deepEqual([(await summary()).clients, (await summary()).bins], [1, 2]);
  assert.deepEqual(await rows('SELECT * FROM billing_subscriptions'), accountBefore);
  assert.deepEqual(await rows('SELECT * FROM customer_plan_history'), planBefore);
  assert.equal(await count('billing_invoices'), 0);
  assert.equal(await count('sms_outbox'), 0);
  const events = await rows("SELECT details FROM activity_logs WHERE action IN ('REGISTER_CUSTOMER', 'UPDATE_CUSTOMER') ORDER BY id");
  assert.deepEqual(events.map(({ details }) => JSON.parse(details).planBinCount), [7, 7, 9, 2]);
});
test('customer tags: staff can keep an existing tag at registration without creating duplicates', async () => {
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Field Staff', 'tag-field', 'Staff')");
  const staff = { role: 'Staff', userId: 9 };
  const create = (existingTagId) => http('/admin/customers', { ...staff, method: 'POST', body: { ...editBody(), existingTagId } });
  const lookup = (tag, actor = staff) => http(`/admin/customer-tags?tag=${encodeURIComponent(tag)}`, actor);
  assert.equal((await lookup('00123')).body.data, null);
  assert.equal((await lookup('00123', { authenticated: false })).status, 401);
  assert.equal((await lookup('00123', { role: 'Customer', userId: 8 })).status, 403);
  for (const tag of [12345, 'a/b', 'T A G', 'X'.repeat(41), '<tag>']) assert.equal((await create(tag)).status, 400);
  const existing = await create('00123');
  assert.equal(existing.body.data.id, '00123');
  assert.deepEqual((await lookup('00123')).body.data, { id: '00123', fullName: 'AMA BOATENG' });
  assert.equal((await http('/admin/customers?view=page&search=00123', staff)).body.data[0].id, '00123');
  const tries = await Promise.all([create(' mt-004 '), create('MT-004')]);
  assert.deepEqual(tries.map(({ status }) => status).sort(), [200, 409]);
  assert.equal(tries.find(({ status }) => status === 200).body.data.id, 'MT-004');
  assert.deepEqual(tries.find(({ status }) => status === 409).body.existingCustomer, { id: 'MT-004', fullName: 'AMA BOATENG' });
  assert.equal((await lookup('mt-004')).body.data.id, 'MT-004');
  const edit = (body) => http('/admin/customers/00123', { ...staff, method: 'PATCH', body: { ...editBody(), ...body } });
  assert.equal((await edit({ existingTagId: 'NEW-ID' })).status, 400);
  assert.equal((await edit({ fullName: 'Updated Customer' })).body.data.id, '00123');
  assert.deepEqual((await lookup('00123')).body.data, { id: '00123', fullName: 'UPDATED CUSTOMER' });
  const auto = await create('');
  assert.equal(auto.body.data.id, 'PP001');
  assert.equal(await count('customers'), 3);
});
test('customer tags: zone sequences skip globally assigned tags and preserve old and issued IDs', async () => {
  await rows("INSERT INTO zones (zone_code, name, status, abbreviation) VALUES ('DIGIT', 'Digit Zone', 'active', 'TM4'), ('LEGACY', 'Old Zone', 'active', NULL)");
  const create = (patch = {}) => registerRate(patch);
  assert.equal((await create({ zoneId: 'LEGACY' })).status, 409);
  // A tag on a different zone must still reserve the same ID everywhere.
  assert.equal((await create({ zoneId: 'LEGACY', existingTagId: 'pp001' })).body.data.id, 'PP001');
  assert.equal((await create({ zoneId: 'LEGACY', existingTagId: 'TM4001' })).body.data.id, 'TM4001');
  const batch = await Promise.all([create(), create(), create({ zoneId: 'DIGIT' })]);
  assert.ok(batch.every((response) => response.body.code === 1), JSON.stringify(batch.map(({ body }) => body)));
  assert.deepEqual(batch.map(({ body }) => body.data.id).sort(), ['PP002', 'PP003', 'TM4002']);
  const tag = 'TM4002';
  assert.equal((await http(`/admin/customers/${tag}`, { method: 'PATCH', body: { ...editBody(), zoneId: 'ZONE1' } })).body.data.id, tag);
  assert.equal((await checkout().lookup(' tm4002 ')).customerId, tag);
  await assert.rejects(() => checkout().lookup('TM4001'), /could not be confirmed/);
  const activate = (customerId) => http('/customer-portal/activation/code', { method: 'POST', authenticated: false, body: { customerId } });
  assert.equal((await activate('TM4001')).body.code, 1);
  assert.equal(await count('customer_activation_codes'), 0);
  assert.equal((await activate('tm4002')).body.code, 1);
  assert.equal(await count('customer_activation_codes'), 1);
  assert.equal(smsRequests.length, 1);
  await rows("UPDATE zones SET next_tag_number=999 WHERE zone_code='DIGIT'");
  assert.equal((await create({ zoneId: 'DIGIT' })).body.data.id, 'TM4999');
  assert.equal((await create({ zoneId: 'DIGIT' })).status, 409);
});
test('customer photo uploads: staged photos are private, scoped, and attach only on a committed save', async () => {
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Field Staff', 'upload-field', 'Staff')");
  const field = { role: 'Staff', userId: 9 };
  const stage = async (type, customerId, bytes, auth = field) => {
    const body = new FormData();
    if (customerId) body.append('customerId', customerId);
    body.append('photo', new Blob([bytes], { type: 'image/jpeg' }), 'sample.jpg');
    const headers = auth ? { 'x-access-token': signSession({ role: auth.role, user_id: auth.userId }) } : {};
    const response = await fetch(`${origin}/admin/customer-photo-uploads/${type}`, { method: 'POST', body, headers });
    return { status: response.status, body: await response.json() };
  };
  const house = Buffer.from([255, 216, 255, 224, 81, 82, 83]);
  const bin = Buffer.from([255, 216, 255, 224, 84, 85, 86]);
  const created = await registerRate({});
  const code = created.body.data.id;
  const other = (await registerRate({})).body.data.id;
  const url = `/admin/customers/${code}`;
  const edit = (payload, actor = field, target = url) => http(target, { ...actor, method: 'PATCH', body: { ...editBody(), ...payload } });
  assert.notEqual((await stage('house', code, house, null)).status, 201);
  assert.equal((await stage('bin', 'UNKNOWN', bin)).status, 404);
  assert.equal((await stage('bin', code, Buffer.from('invalid'))).status, 400);
  const [front, container] = await Promise.all([stage('house', code, house), stage('bin', code, bin)]);
  assert.equal(front.status, 201, JSON.stringify(front.body));
  assert.equal(container.status, 201, JSON.stringify(container.body));
  const housePhotoUploadId = front.body.data.uploadId;
  const binPhotoUploadId = container.body.data.uploadId;
  const payload = { housePhotoUploadId, binPhotoUploadId };
  assert.equal(await count('customer_photo_uploads'), 2);
  const token = { 'x-access-token': signSession({ user_id: 1, role: 'Admin' }) };
  const read = (type, customerUrl = url) => fetch(`${origin}${customerUrl}/${type}-photo`, { headers: token });
  assert.equal((await read('house')).status, 404);
  assert.equal((await edit(payload, {})).status, 409);
  assert.equal((await edit(payload, field, `/admin/customers/${other}`)).status, 409);
  assert.equal((await edit({ binPhotoUploadId: housePhotoUploadId })).body.photoType, 'bin');
  assert.equal((await edit({ ...payload, customPlanAmount: '35.00' })).status, 403);
  assert.equal(await count('customer_photo_uploads'), 2);
  assert.equal((await read('bin')).status, 404);
  // Both images attach from a small JSON request; no image bytes are sent again.
  assert.equal((await edit(payload)).body.code, 1);
  assert.equal(await count('customer_photo_uploads'), 0);
  assert.deepEqual(Buffer.from(await (await read('house')).arrayBuffer()), house);
  assert.deepEqual(Buffer.from(await (await read('bin')).arrayBuffer()), bin);
  assert.equal((await edit(payload)).status, 409);
  assert.equal((await http(`/admin/customer-photo-uploads/${housePhotoUploadId}`, { ...field, method: 'DELETE' })).body.code, 1);
  assert.equal((await read('house')).status, 200);

  const expiring = await stage('bin', code, bin);
  const expiredId = expiring.body.data.uploadId;
  const [expired] = await rows('SELECT photo_key FROM customer_photo_uploads WHERE upload_id=?', [expiredId]);
  await rows('UPDATE customer_photo_uploads SET expires_at = DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 1 SECOND) WHERE upload_id=?', [expiredId]);
  assert.equal((await edit({ binPhotoUploadId: expiredId })).body.photoType, 'bin');
  assert.equal(await load('services/customerPhotoUploads.js').sweepExpiredCustomerPhotos(), 1);
  assert.equal(fs.existsSync(path.join(evidenceDirectory, 'customer-bin-photos', expired.photo_key)), false);
  assert.equal((await read('bin')).status, 200);

  const draft = await stage('house', null, house);
  assert.equal(draft.status, 201);
  assert.equal((await edit({ housePhotoUploadId: draft.body.data.uploadId })).status, 409);
  const registration = await http('/admin/customers', { ...field, method: 'POST', body: { ...editBody(), housePhotoUploadId: draft.body.data.uploadId } });
  assert.equal(registration.body.code, 1);
  assert.deepEqual(Buffer.from(await (await read('house', `/admin/customers/${registration.body.data.id}`)).arrayBuffer()), house);
  assert.equal((await edit({ removeHousePhoto: true, removeBinPhoto: true })).body.code, 1);
  assert.equal((await edit({ removeHousePhoto: true }, field, `/admin/customers/${registration.body.data.id}`)).body.code, 1);
});
test('customer save performance: routine edits do not reschedule an existing pending plan', async (t) => {
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Field Staff', 'save-field', 'Staff')");
  await plan('PLUS', '175.00');
  const created = await registerRate({});
  assert.equal(created.body.code, 1);
  const url = `/admin/customers/${created.body.data.id}`;
  const change = await http(url, { method: 'PATCH', body: editBody('PLUS') });
  assert.equal(change.body.data.planEffectiveDate, '2026-12-01');
  const historyBefore = await rows('SELECT * FROM customer_plan_history ORDER BY id');
  const auditCount = () => rows("SELECT id FROM activity_logs WHERE action = 'SCHEDULE_CUSTOMER_PLAN'");
  const before = await auditCount();
  const result = await fetch(`${origin}${url}`, { method: 'PATCH',
    headers: { 'content-type': 'application/json', 'x-access-token': signSession({ user_id: 9, role: 'Staff' }) },
    body: JSON.stringify({ ...editBody('PLUS'), fullName: 'Edited By Field Staff' }) });
  assert.equal(result.status, 200);
  const timing = result.headers.get('server-timing');
  assert.match(timing, /^multipart;dur=\d+\.\d, save;dur=\d+\.\d$/);
  t.diagnostic(`Isolated local save timing: ${timing}`);
  assert.equal((await result.json()).data.planEffectiveDate, null);
  assert.deepEqual(await rows('SELECT * FROM customer_plan_history ORDER BY id'), historyBefore);
  assert.deepEqual(await auditCount(), before);
  const detail = (await http(url)).body.data;
  assert.deepEqual([detail.fullName, detail.planId, detail.pendingPlanId], ['EDITED BY FIELD STAFF', 'HOME', 'PLUS']);
  assert.equal((await http(url, { method: 'PATCH', body: { ...editBody('PLUS'), joinedDate: '2026-11-04' } })).status, 400);
});
test('zone setup: assigns unique codes and allows optional boundaries on create and edit', async () => {
  const fields = { name: 'West Zone', city: 'Accra', status: 'active' };
  const create = (body, actor = {}) => http('/admin/zones', { ...actor, method: 'POST', body });
  assert.equal((await create(fields)).status, 400);
  assert.equal((await create({ ...fields, abbreviation: '4TM' })).status, 400);
  const first = await create({ ...fields, abbreviation: ' w2 ' });
  const second = await create({ ...fields, abbreviation: 'W3', zoneCode: 'ZONE1', boundaryGeoJson: null });
  assert.equal(first.body.code, 1, JSON.stringify(first.body));
  assert.equal(second.body.code, 1);
  const { id, zoneCode, abbreviation } = first.body.data;
  assert.equal(abbreviation, 'W2');
  assert.equal((await create({ ...fields, abbreviation: 'w2' })).status, 409);
  assert.match(zoneCode, /^ZN-[A-F0-9]{8}$/);
  assert.match(second.body.data.zoneCode, /^ZN-[A-F0-9]{8}$/);
  assert.notEqual(zoneCode, second.body.data.zoneCode);
  const stored = async () => (await rows('SELECT zone_code, boundary_geojson, center_lat, center_lng FROM zones WHERE id=?', [id]))[0];
  assert.deepEqual(await stored(), { zone_code: zoneCode, boundary_geojson: null, center_lat: null, center_lng: null });
  const ring = [[-0.3, 5.6], [-0.2, 5.6], [-0.2, 5.7], [-0.3, 5.6]];
  const hole = [[-0.25, 5.61], [-0.23, 5.61], [-0.23, 5.62], [-0.25, 5.61]];
  const boundaryGeoJson = { type: 'Polygon', coordinates: [ring, hole] };
  const edit = (extra) => http(`/fleet/zones/${id}`, { method: 'PATCH', body: { ...fields, ...extra } });
  assert.equal((await create({ ...fields, abbreviation: 'WEST', boundaryGeoJson: { type: 'Polygon', coordinates: [ring.slice(0, 3)] } })).status, 400);
  assert.equal((await edit({ abbreviation: 'OTHER' })).status, 409);
  assert.equal((await edit({ abbreviation: '' })).status, 409);
  assert.equal((await edit({ boundaryGeoJson: { type: 'Polygon', coordinates: [ring, [[-181, 5.6]]] } })).status, 400);
  assert.equal((await edit({ boundaryGeoJson, zoneCode: 'CHANGED' })).body.code, 1);
  const mapped = await stored();
  assert.equal(mapped.zone_code, zoneCode);
  assert.deepEqual(typeof mapped.boundary_geojson === 'string' ? JSON.parse(mapped.boundary_geojson) : mapped.boundary_geojson, boundaryGeoJson);
  assert.equal(Number(mapped.center_lat), 5.6333333);
  assert.equal((await edit({ name: 'Renamed' })).body.code, 1);
  assert.deepEqual(await stored(), mapped);
  assert.equal((await edit({ boundaryGeoJson: null })).body.code, 1);
  assert.deepEqual(await stored(), { zone_code: zoneCode, boundary_geojson: null, center_lat: null, center_lng: null });
  const legacy = await rows("INSERT INTO zones (zone_code, name, status) VALUES ('OLD', 'Old Zone', 'active')");
  const setAbbreviation = (abbreviation) => http(`/fleet/zones/${legacy.insertId}`, { method: 'PATCH', body: { ...fields, abbreviation } });
  assert.equal((await setAbbreviation('w2')).status, 409);
  const changes = await Promise.all([setAbbreviation('Old'), setAbbreviation('OLD2')]);
  assert.deepEqual(changes.map(({ status }) => status).sort(), [200, 409]);
  const listing = await http('/admin/zones');
  assert.equal(listing.body.code, 1, JSON.stringify(listing.body));
  const zoneList = listing.body.data;
  assert.match(zoneList.find((zone) => zone.zone_code === 'OLD').abbreviation, /^OLD2?$/);
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9,'Field One','zone-field','Staff')");
  assert.equal((await create(fields, { role: 'Admin', userId: 9 })).status, 403);
});
test('field work: explicit shifts retain one location, reject stale and foreign fixes and protect operations', async () => {
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9,'Field One','field-one','Staff'),(10,'Field Two','field-two','Staff')");
  const staff = { role: 'Staff', userId: 9 };
  const base = '/admin/field-work';
  const post = (action, body, actor = staff) => http(`${base}/${action}`, { ...actor, method: 'POST', body });
  const fixes = { latitude: 5.7, longitude: -0.2, accuracy: 12, capturedMs: Date.parse(clock.now) };
  const tracked = async () => (await http(`${base}/operations`)).body.data;
  assert.deepEqual(await tracked(), []);
  assert.equal((await post('start', { ...fixes, capturedMs: fixes.capturedMs - 121000 })).status, 400);
  const start = await post('start', { ...fixes, userId: 10 });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const { shiftKey } = start.body.data;
  assert.equal((await http(`${base}/operations`, staff)).status, 403);
  assert.equal((await http(`${base}/shift`, staff)).body.data.shiftKey, shiftKey);
  assert.equal((await post('ping', { ...fixes, shiftKey }, { role: 'Staff', userId: 10 })).status, 409);
  assert.equal((await post('ping', { ...fixes, latitude: 90.1, shiftKey })).status, 400);
  assert.equal((await post('ping', { ...fixes, latitude: 5.9, shiftKey, capturedMs: fixes.capturedMs + 10000 })).status, 200);
  await post('ping', { ...fixes, latitude: 8, shiftKey });
  let [entry] = await tracked();
  assert.deepEqual([entry.id, Number(entry.latitude), entry.status], [9, 5.9, 'recent']);
  assert.equal('shiftKey' in entry, false);
  clock.now = '2026-11-03T10:04:00Z';
  [entry] = await tracked();
  assert.equal(entry.status, 'stale');
  assert.equal((await post('end', { shiftKey })).status, 200);
  assert.equal((await post('ping', { ...fixes, capturedMs: Date.parse(clock.now), shiftKey })).status, 409);
  assert.equal((await tracked())[0].status, 'stopped');
  const resumed = await post('start', { ...fixes, capturedMs: Date.parse(clock.now) });
  assert.notEqual(resumed.body.data.shiftKey, shiftKey);
  await post('end', { shiftKey });
  assert.equal((await tracked())[0].status, 'recent');
  assert.equal(await count('enumerator_locations'), 1);
});

test('field work: Ghana today totals use unique own customers and plan bin snapshots, not observed bins', async () => {
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9,'Field One','field-one','Staff')");
  const staff = { role: 'Staff', userId: 9 };
  const save = (binCount, actor = staff, planCode = 'HOME') => http('/admin/customers', { ...actor, method: 'POST', body: { ...editBody(planCode), binCount } });
  await rows("UPDATE plans SET bin_count = 1 WHERE plan_code = 'HOME'");
  await plan('UNSET', '170.00');
  const multi = { planCode: 'MULTI', name: '5 Bin Plan', billingCycle: 'monthly', amount: '175', pickupFrequency: 1, graceDays: 5, status: 'active' };
  const savePlan = (body, actor = {}) => http('/admin/plans', { ...actor, method: 'POST', body });
  assert.equal((await savePlan(multi)).status, 400);
  assert.equal((await savePlan({ ...multi, binCount: '2.5' })).status, 400);
  assert.equal((await savePlan({ ...multi, binCount: 5 }, staff)).status, 403);
  const createdPlan = await savePlan({ ...multi, binCount: 5 });
  assert.equal(createdPlan.body.code, 1);
  const editPlan = (body) => http(`/admin/plans/${createdPlan.body.data.id}`, { method: 'PATCH', body });
  assert.equal((await editPlan(multi)).body.code, 1); // Older edit clients leave the quantity unchanged.
  assert.equal((await http('/admin/plans')).body.data.find((item) => item.planCode === 'MULTI').binCount, 5);
  const prior = await save(20);
  assert.equal(prior.body.code, 1);
  await rows("UPDATE activity_logs SET created_at = '2026-11-02 23:59:59' WHERE user_id = 9");
  const first = await save(3);
  assert.equal(first.body.code, 1);
  const path = `/admin/customers/${first.body.data.id}`;
  assert.equal((await http(path, { ...staff, method: 'PATCH', body: { ...editBody(), binCount: 5 } })).body.code, 1);
  assert.equal((await http(path, { ...staff, method: 'PATCH', body: editBody() })).body.code, 1);
  assert.equal((await http(path, { method: 'PATCH', body: { ...editBody(), binCount: 9 } })).body.code, 1);
  assert.equal((await save('', staff, 'UNSET')).body.code, 1);
  assert.equal((await save(0)).body.code, 1);
  assert.equal((await save(100, staff, 'MULTI')).body.code, 1);
  assert.equal((await save(50, {})).body.code, 1);
  assert.equal((await save(-1)).status, 400);
  assert.equal((await save(1.25)).status, 400);
  assert.equal((await http(path, { method: 'PATCH', body: editBody('MULTI') })).body.data.planEffectiveDate, '2026-12-01');
  assert.equal((await http(path, { ...staff, method: 'PATCH', body: editBody('MULTI') })).body.code, 1);
  assert.equal((await http(path)).body.data.planBinCount, 1);
  assert.equal((await editPlan({ ...multi, binCount: 6 })).body.code, 1);
  const summary = await http('/admin/field-work/today', staff);
  assert.equal(summary.status, 200, JSON.stringify(summary.body));
  const result = summary.body.data;
  assert.deepEqual([result.date, result.clients, result.bins, result.missing], ['2026-11-03', 4, 7, 1]);
  assert.equal(result.rows.find(({ id }) => id === first.body.data.id).planBinCount, 1);
  assert.ok(result.rows.some(({ planBinCount }) => planBinCount === 5));
  advance('2026-12-01');
  assert.equal((await http(path, { ...staff, method: 'PATCH', body: editBody('MULTI') })).body.code, 1);
  assert.equal((await http(path)).body.data.planBinCount, 6);
  const next = (await http('/admin/field-work/today', staff)).body.data;
  assert.deepEqual([next.clients, next.bins, next.missing], [1, 6, 0]);
});
test('customer photos: private house and bin photos save, replace and remove independently', async () => {
  const house = Buffer.from([255, 216, 255, 224, 1, 2, 3]);
  const bin = Buffer.from([255, 216, 255, 224, 4, 5, 6]);
  const token = (role = 'Admin', user_id = 1) => ({ 'x-access-token': signSession({ role, user_id }) });
  const upload = async (url, method, files, extra = {}, headers = token()) => {
    const body = new FormData();
    Object.entries({ ...editBody(), ...extra }).forEach(([key, value]) => body.append(key, String(value)));
    files.forEach(([key, bytes]) => body.append(key, new Blob([bytes], { type: 'image/jpeg' }), `${key}.jpg`));
    const response = await fetch(`${origin}${url}`, { method, body, headers });
    return { status: response.status, body: await response.json() };
  };
  const base = '/admin/customers';
  const start = await upload(base, 'POST', [['binPhoto', bin]]);
  assert.equal(start.body.code, 1, JSON.stringify(start.body));
  const url = `${base}/${start.body.data.id}`;
  const read = async (type, expected) => {
    const response = await fetch(`${origin}${url}/${type}-photo`, { headers: token() });
    assert.equal(response.status, expected ? 200 : 404);
    if (expected) {
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
    }
  };
  await read('house');
  await read('bin', bin);
  assert.notEqual((await fetch(`${origin}${url}/bin-photo`)).status, 200);
  const report = '/admin/reports/enumeration?scope=latest';
  assert.equal((await http(report)).body.data.rows[0].completeness, 'partial');
  assert.equal((await upload(url, 'PATCH', [['housePhoto', house], ['binPhoto', Buffer.from('invalid')]])).status, 400);
  await read('house');
  await read('bin', bin);
  assert.equal((await upload(url, 'PATCH', [['housePhoto', house], ['binPhoto', house]])).body.code, 1);
  await read('house', house);
  await read('bin', house);
  const latest = (await http(report)).body.data.rows[0];
  assert.equal(latest.completeness, 'complete');
  assert.equal((await http(`/admin/reports/enumeration/${latest.id}`)).body.data.current.hasBinPhoto, true);
  const binFolder = path.join(evidenceDirectory, 'customer-bin-photos');
  const before = fs.readdirSync(binFolder).sort();
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Field Staff', 'photo-field', 'Staff')");
  const rejected = await upload(url, 'PATCH', [['binPhoto', bin]], { customPlanAmount: '35.00' }, token('Staff', 9));
  assert.equal(rejected.status, 403);
  assert.deepEqual(fs.readdirSync(binFolder).sort(), before);
  await read('bin', house);
  assert.equal((await upload(url, 'PATCH', [['housePhoto', bin]], { removeBinPhoto: true })).body.code, 1);
  await read('house', bin);
  await read('bin');
  assert.deepEqual(fs.readdirSync(binFolder), []);
  const detail = (await http(url)).body.data;
  assert.deepEqual([detail.hasHousePhoto, detail.hasBinPhoto], [1, 0]);
});

test('customer listing: pages, filters, single-customer details and map payload work with 5,000 customers', async (t) => {
  for (let offset = 0; offset < 5000; offset += 500) {
    const values = Array.from({ length: 500 }, (_, index) => {
      const id = offset + index;
      return [`PERF${String(id).padStart(4, '0')}`, id === 0 ? 'Literal 10%_ name' : `Customer ${id}`,
        '0241234567', 'ZONE1', 'HOME', id % 2 ? null : 2, 5.6, -0.18, 'active'];
    });
    await rows('INSERT INTO customers (customer_code, full_name, phone, zone_code, plan_code, category_id, latitude, longitude, status) VALUES ?', [values]);
  }
  const base = '/admin/customers';
  const get = async (path) => {
    const response = await http(path);
    assert.equal(response.status, 200, JSON.stringify(response.body).slice(0, 200));
    return response.body;
  };
  const started = performance.now();
  const first = await get(`${base}?view=page`);
  const pageMs = Math.round(performance.now() - started);
  assert.deepEqual([first.total, first.data.length, first.page, first.limit], [5000, 10, 0, 10]);
  const fullStart = performance.now();
  const full = await get(base);
  const fullMs = Math.round(performance.now() - fullStart);
  assert.deepEqual(first.data, full.data.slice(0, 10));
  const pageBytes = Buffer.byteLength(JSON.stringify(first));
  const fullBytes = Buffer.byteLength(JSON.stringify(full));
  assert.ok(pageBytes < fullBytes / 100);
  t.diagnostic(`Synthetic localhost response: ${pageBytes} bytes / ${pageMs} ms paged vs ${fullBytes} bytes / ${fullMs} ms full list (uncompressed).`);
  const last = await get(`${base}?view=page&page=900&limit=25&category=2&status=active&zone=ZONE1&plan=HOME&sort=planName`);
  assert.deepEqual([last.total, last.page, last.data.length], [2500, 99, 25]);
  assert.ok(last.data.every((row) => row.categoryId === 2));
  const sorted = await get(`${base}?view=page&sort=categoryName&direction=desc`);
  assert.equal(sorted.data[0].categoryId, 2);
  const literal = await get(`${base}?view=page&search=${encodeURIComponent('10%_')}`);
  assert.deepEqual(literal.data.map((row) => row.id), ['PERF0000']);
   assert.deepEqual((await get(`${base}/PERF0000`)).data, { ...literal.data[0], binRateNote: null });
  assert.equal((await http(`${base}/unknown`)).status, 404);
  assert.equal((await http(`${base}?view=page&sort=invalid`)).status, 400);
  assert.notEqual((await http('/admin/customer-locations', { authenticated: false })).status, 200);
  const map = await get('/admin/customer-locations');
  assert.equal(map.data.length, 5000);
  assert.ok(map.data.every((row) => !('hasAccountEntries' in row) && !('enumerationReviewNote' in row) && !('email' in row) && row.latitude != null));
  const mapSearch = await get(`/admin/customer-locations?category=2&plan=HOME&search=${encodeURIComponent('10%_')}`);
  assert.deepEqual(mapSearch.data.map((row) => row.id), ['PERF0000']);
  const unassigned = await get('/admin/customer-locations?category=unassigned');
  assert.equal(unassigned.data.length, 2500);
  assert.ok(unassigned.data.every((row) => row.categoryId == null));
});

test('customer enumeration: customer saves replace field visits, follow-up is visible, and a new save invalidates prior confirmation', async () => {
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Field Staff', 'enum-field', 'Staff')");
  const field = { role: 'Staff', userId: 9 };
  const base = '/admin/reports/enumeration';
  const example = await http('/admin/customers', { ...field, method: 'POST', body: editBody() });
  assert.equal(example.body.code, 1);
  const code = example.body.data.id;
  const customerRecord = async () => (await http('/admin/customers', field)).body.data.find((row) => row.id === code);
  const list = async (params = '?scope=latest') => {
    const response = await http(base + params);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data;
  };
  const update = async () => {
    assert.equal((await http(`/admin/customers/${code}`, { ...field, method: 'PATCH', body: editBody() })).body.code, 1);
    return (await list()).rows[0];
  };
  const review = (id, decision, note = '', actor = {}) => http(`${base}/${id}/review`, { ...actor, method: 'POST', body: { decision, note } });
  const first = (await list()).rows[0];
  assert.equal(first.completeness, 'partial');
  assert.deepEqual(first.evidence, { name: true, phone: true, gps: true, photo: false });
  assert.equal(first.enumeratorId, 9);
  assert.equal(first.reviewStatus, 'pending');
  assert.equal((await review(first.id, 'confirmed')).status, 400);
  assert.equal((await review(first.id, 'follow_up')).status, 400);
  assert.equal((await review(first.id, 'follow_up', 'Capture frontage', field)).status, 403);
  assert.equal((await review(first.id, 'follow_up', 'Capture frontage')).status, 200);
  const flagged = await customerRecord();
  assert.deepEqual([flagged.enumerationReviewStatus, flagged.enumerationReviewNote], ['follow_up', 'Capture frontage']);
  const followUps = await http('/admin/customers?view=page&enumeration=follow_up', field);
  assert.equal(followUps.body.total, 1);
  assert.equal(followUps.body.data[0].id, code);
  assert.equal((await list('?scope=latest&review=pending')).total, 0);
  await rows("UPDATE customers SET house_photo_key = 'synthetic-frontage.jpg' WHERE customer_code = ?", [code]);
  const second = await update();
  assert.equal(second.completeness, 'complete');
  assert.equal((await review(first.id, 'confirmed')).status, 409);
  assert.equal((await review(second.id, 'confirmed', 'Checked')).status, 200);
  assert.equal((await review(second.id, 'confirmed')).status, 409);
  const confirmed = (await http(`${base}/${second.id}`)).body.data;
  assert.equal(confirmed.reviewerId, 1);
  assert.equal(confirmed.reviewStatus, 'confirmed');
  const third = await update();
  assert.equal(third.reviewStatus, 'pending');
  assert.equal((await customerRecord()).enumerationReviewStatus, 'pending');
  assert.equal((await list('?scope=latest&review=pending')).total, 1);
  assert.deepEqual((await list('?enumerator=9')).rows.map((row) => row.reviewStatus), ['pending', 'confirmed', 'follow_up']);
  assert.equal(await count('enumeration_visits'), 0);
  assert.equal(await count('billing_invoices'), 0);
  assert.equal(await count('sms_outbox'), 0);
});
const visitBase = '/admin/enumeration';
const fieldUser = { role: 'Staff', userId: 9 };
const otherFieldUser = { role: 'Support', userId: 10 };
const addEnumerators = () => rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Field Staff', 'enum-staff', 'Staff'), (10, 'Other Staff', 'enum-other', 'Support')");
const visitPhoto = Buffer.from([255, 216, 255, 224, 1, 2, 3]);
async function uploadVisit(url, fields, buffer = visitPhoto) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, String(value));
  form.append('housePhoto', new Blob([buffer], { type: 'image/jpeg' }), 'frontage.jpg');
  const response = await fetch(`${origin}${url}`, { method: 'POST', headers: {
    'x-access-token': signSession({ user_id: fieldUser.userId, role: fieldUser.role })
  }, body: form });
  return { status: response.status, body: await response.json() };
}

test('enumeration visits: explicit unavailable, partial and completed statuses do not create customer, billing or SMS records', async () => {
  await addEnumerators();
  const make = (body) => http(visitBase, { ...fieldUser, method: 'POST', body });
  const unavailable = { outcome: 'unavailable', requestKey: randomUUID(), notes: 'Try again tomorrow' };
  const first = await make(unavailable);
  assert.equal(first.body.data.fieldStatus, 'unavailable');
  assert.equal((await make(unavailable)).body.data.id, first.body.data.id);
  assert.equal((await make({ ...unavailable, notes: 'Different' })).status, 409);
  assert.equal((await make({ outcome: 'collect', requestKey: randomUUID() })).status, 400);
  assert.equal((await make({ outcome: 'collect', requestKey: randomUUID(), phone: '1234' })).status, 400);
  assert.equal((await make({ outcome: 'collect', requestKey: randomUUID(), latitude: '5', longitude: '' })).status, 400);
  const evidence = { outcome: 'collect', latitude: '5.45', longitude: '-0.23' };
  const partial = await uploadVisit(visitBase, { ...evidence, requestKey: randomUUID() });
  assert.equal(partial.body.data.fieldStatus, 'partial');
  const complete = await uploadVisit(visitBase, { ...evidence, fullName: 'Ama Test', phone: '0241234567', requestKey: randomUUID(), fieldStatus: 'unavailable', enumeratorId: 10 });
  assert.equal(complete.body.data.fieldStatus, 'completed');
  const badFile = await uploadVisit(visitBase, { ...evidence, requestKey: randomUUID() }, Buffer.from('not a photo'));
  assert.equal(badFile.status, 400);
  const owned = (await http(visitBase, fieldUser)).body.data;
  assert.equal(owned.total, 3);
  assert.ok(owned.rows.every((row) => row.enumeratorId === 9 && !('phone' in row) && !('latitude' in row)));
  for (const table of ['customers', 'billing_subscriptions', 'billing_invoices', 'account_ledger', 'sms_outbox']) assert.equal(await count(table), 0, table);
});

test('enumeration visits: protected photos, manager follow-up, resubmission and immutable confirmation', async () => {
  await addEnumerators();
  const response = await uploadVisit(visitBase, { outcome: 'collect', latitude: 5, longitude: -1, requestKey: randomUUID() });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const url = `${visitBase}/${response.body.data.id}`;
  const review = (version, decision, note, actor = {}) => http(`${url}/review`, { ...actor, method: 'POST', body: { version, decision, note } });
  assert.equal((await http(url, otherFieldUser)).status, 404);
  assert.equal((await http(`${visitBase}?scope=review`, fieldUser)).status, 403);
  assert.equal((await http(`${url}/photo`, otherFieldUser)).status, 404);
  const image = await fetch(`${origin}${url}/photo`, { headers: { 'x-access-token': signSession({ user_id: 1, role: 'Admin' }) } });
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), visitPhoto);
  assert.equal((await review(1, 'follow_up', 'Get phone', fieldUser)).status, 403);
  assert.equal((await review(1, 'confirmed', '')).status, 400);
  assert.equal((await review(1, 'follow_up', '')).status, 400);
  assert.equal((await review(1, 'follow_up', 'Get name and phone')).status, 200);
  assert.equal((await review(1, 'follow_up', 'Duplicate')).status, 409);
  const write = (version, actor = fieldUser) => http(url, { ...actor, method: 'PATCH', body: { version, outcome: 'collect', fullName: 'Ama', phone: '0241234567', latitude: 5, longitude: -1 } });
  assert.equal((await write(2, otherFieldUser)).status, 404);
  assert.equal((await write(1)).status, 409);
  assert.equal((await write(2)).body.data.fieldStatus, 'completed');
  const pending = (await http(url, fieldUser)).body.data;
  assert.equal(pending.reviewStatus, 'pending');
  assert.equal(pending.reviewNote, 'Get name and phone');
  assert.equal((await review(3, 'confirmed', 'Checked')).status, 200);
  const confirmed = (await http(url, fieldUser)).body.data;
  assert.equal(confirmed.reviewStatus, 'confirmed');
  assert.equal(confirmed.reviewedBy, 1);
  assert.equal((await write(4)).status, 409);
  assert.equal((await http(`${visitBase}?scope=review&enumerator=9&field=completed&review=confirmed&from=2026-11-03&to=2026-11-03`)).body.data.total, 1);
  assert.equal((await http(`${visitBase}?scope=review&from=2026-11-04`)).body.data.total, 0);
  assert.equal((await rows("SELECT COUNT(*) AS total FROM activity_logs WHERE action = 'REVIEW_ENUMERATION_VISIT'"))[0].total, 2);
});
test('enumeration report: real registrations and repeat edits filter by actor, Ghana date and activity', async () => {
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (8, 'Manager', 'report-manager', 'Manager'), (9, 'Field Staff', 'field-staff', 'Support')");
  const first = await http('/admin/customers', { method: 'POST', role: 'Support', userId: 9, body: editBody() });
  assert.equal(first.body.code, 1);
  const code = first.body.data.id;
  clock.now = '2026-11-03T23:59:59Z';
  assert.equal((await http(`/admin/customers/${code}`, { method: 'PATCH', body: editBody() })).body.code, 1);
  clock.now = '2026-11-04T00:00:00Z';
  assert.equal((await http(`/admin/customers/${code}`, { method: 'PATCH', role: 'Support', userId: 9, body: editBody() })).body.code, 1);
  // Previous saves may lack evidence metadata. Other activity never belongs in this report.
  await rows("INSERT INTO activity_logs (user_id, action, details) VALUES (9, 'UPDATE_CUSTOMER', ?), (1, 'LOGIN', 'plain text'), (1, 'UPDATE_CUSTOMER', 'legacy plain text')", [JSON.stringify({ customerId: code })]);
  const report = async (query = '') => {
    const result = await http(`/admin/reports/enumeration${query}`, { role: 'Manager', userId: 8 });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body.data;
  };
  const all = await report();
  assert.deepEqual([all.total, all.registered, all.updated], [4, 1, 3]);
  assert.deepEqual(all.enumerators.map((actor) => actor.id), [9, 1]);
  assert.equal(all.rows[0].hasGps, null);
  assert.equal(all.rows[1].hasGps, true);
  assert.equal(all.rows[1].hasPhoto, false);
  assert.ok(all.rows.every((row) => row.customerId === code && row.customerName === 'AMA BOATENG'));
  const day = await report('?from=2026-11-03&to=2026-11-03&sort=oldest');
  assert.deepEqual(day.rows.map((row) => row.activity), ['registered', 'updated']);
  assert.equal(day.rows[1].recordedAt, '2026-11-03T23:59:59.000Z');
  assert.equal((await report('?enumerator=9&activity=updated')).total, 2);
  assert.equal((await report('?enumerator=1')).total, 1);
  assert.equal((await http('/admin/reports/enumeration', { role: 'Support', userId: 9 })).status, 403);
  assert.equal((await http('/admin/reports/enumeration', { role: 'Admin', userId: 9 })).status, 403);
  assert.equal((await http('/admin/reports/enumeration', { authenticated: false })).status, 401);
  assert.equal((await http('/admin/reports/enumeration?from=2026-11-04&to=2026-11-03')).status, 400);
});

test('enumeration report: exact totals span pages and tied dates sort deterministically', async () => {
  await customer();
  for (let i = 0; i < 12; i += 1) await rows("INSERT INTO activity_logs (user_id, action, details) VALUES (1, 'UPDATE_CUSTOMER', ?)", [JSON.stringify({ customerId: '12345', hasGps: true, hasPhoto: i % 2 === 1 })]);
  const query = async (params) => (await http(`/admin/reports/enumeration?${params}`)).body.data;
  const first = await query('limit=10&sort=oldest');
  const last = await query('limit=10&sort=oldest&page=1');
  assert.deepEqual([first.total, first.rows.length, last.total, last.rows.length], [12, 10, 12, 2]);
  assert.equal(new Set([...first.rows, ...last.rows].map((row) => row.id)).size, 12);
  assert.equal(last.rows[1].hasPhoto, true);
  assert.equal((await query('limit=10&enumerator=9')).total, 0);
});

test('personal enumeration report: own latest saves, totals and feedback cannot be widened by request parameters', async () => {
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Field Staff', 'personal-field', 'Support')");
  await customer({ code: '15000', enrol: false });
  await customer({ code: '15001', enrol: false });
  await customer({ code: '15002', enrol: false });
  const save = (actor, customerId, planBinCount) => rows("INSERT INTO activity_logs (user_id, action, details) VALUES (?, 'UPDATE_CUSTOMER', ?)",
    [actor, JSON.stringify({ customerId, planBinCount })]);
  await save(9, '15000', 1);
  const own = await save(9, '15000', 2.5);
  await rows("INSERT INTO customer_enumeration_reviews (activity_id, reviewed_by, decision, note) VALUES (?, 1, 'follow_up', 'Check frontage')", [own.insertId]);
  await save(1, '15000', 99);
  await save(1, '15001', 100);
  await save(9, '15002', 3);
  const endpoint = '/admin/reports/my-enumeration';
  const staff = { userId: 9, role: 'Support' };
  const response = await http(`${endpoint}?enumerator=1&scope=activity&sort=oldest`, staff);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const { total, totalBins, enumerators, rows: entries } = response.body.data;
  assert.deepEqual([total, totalBins, enumerators], [2, 5.5, []]);
  assert.deepEqual(entries.map((entry) => [entry.customerId, entry.enumeratorId, entry.reviewStatus, entry.reviewNote]),
    [['15000', 9, 'follow_up', 'Check frontage'], ['15002', 9, 'pending', null]]);
  assert.equal((await http(`${endpoint}?review=follow_up`, staff)).body.data.total, 1);
  assert.equal((await http(`${endpoint}?review=pending`, staff)).body.data.total, 1);
  assert.equal((await http(`${endpoint}?from=2099-01-01`, staff)).body.data.total, 0);
  assert.equal((await http(endpoint, { authenticated: false })).status, 401);
  assert.equal((await http(endpoint, { ...staff, role: 'Customer' })).status, 403);
  assert.equal((await http('/admin/reports/enumeration', staff)).status, 403);
});

test('enumeration report: review bin totals follow filters across pages and count each client only once', async () => {
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Field Staff', 'bins-field', 'Staff')");
  const save = (customerId, planBinCount, actor = 1) => rows("INSERT INTO activity_logs (user_id, action, details) VALUES (?, 'UPDATE_CUSTOMER', ?)",
    [actor, JSON.stringify({ customerId, planBinCount, binCount: 300 })]);
  for (let index = 0; index < 12; index += 1) {
    const code = String(15000 + index);
    await customer({ code, enrol: false });
    await save(code, 2);
  }
  await save('15000', 7);
  await save('15001', 5, 9);
  await save('15011', null);
  const base = '/admin/reports/enumeration';
  const report = async (params = '') => {
    const result = await http(`${base}?scope=latest&review=pending&limit=10&sort=oldest${params}`);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body.data;
  };
  const [first, last, filtered] = await Promise.all([report(), report('&page=1'), report('&enumerator=1')]);
  assert.deepEqual([first.total, first.rows.length, first.totalBins, first.missingBins], [12, 10, 30, 1]);
  assert.deepEqual([last.rows.length, last.totalBins, last.missingBins], [2, 30, 1]);
  assert.deepEqual([filtered.total, filtered.totalBins, filtered.missingBins], [11, 25, 1]);
  assert.deepEqual(last.rows.map((row) => row.subscriptionBins), [5, null]);
  const row = first.rows.find(({ subscriptionBins }) => subscriptionBins === 7);
  assert.equal((await http(`${base}/${row.id}`)).body.data.subscriptionBins, 7);
});
test('observed bins report: includes zero, excludes blanks and totals only observed bins across filtered pages', async () => {
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Field Staff', 'observed-field', 'Staff')");
  await rows("INSERT INTO zones (zone_code, name, status) VALUES ('SOUTH', 'South Zone', 'active')");
  for (let index = 0; index < 13; index += 1) {
    const code = String(16000 + index);
    await customer({ code, enrol: false });
    await rows('UPDATE customers SET bin_count = ?, custom_plan_bin_count = ?, zone_code = ? WHERE customer_code = ?',
      [index === 12 ? null : index, 2.5, index >= 10 ? 'SOUTH' : 'ZONE1', code]);
  }
  const base = '/admin/reports/observed-bins';
  const report = async (params) => {
    const response = await http(`${base}?${params}`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data;
  };
  const [first, last, zero, south, blank] = await Promise.all([
    report('limit=10'), report('limit=10&page=1'), report('search=16000'), report('search=south'), report('search=16012')
  ]);
  assert.deepEqual([first.total, first.totalBins, first.rows.length, last.totalBins, last.rows.length], [12, 66, 10, 66, 2]);
  assert.deepEqual(zero.rows, [{ id: '16000', name: 'AMA BOATENG', zoneName: 'Test Zone', observedBins: 0, binRateNote: null }]);
  assert.deepEqual([south.total, south.totalBins, blank.total, blank.totalBins], [2, 21, 0, 0]);
  assert.equal((await http(`${base}?limit=5000`)).status, 400);
  assert.equal((await http(base, { authenticated: false })).status, 401);
  assert.equal((await http(base, { userId: 9, role: 'Staff' })).status, 403);
});

test('bin rate review: flags current monthly amounts above and below the rate without using observed bins or future prices', async () => {
  const con = await isolatedPool.getConnection();
  try { await require('../migrations/standardBinPlan')(con); } finally { con.release(); }
  const register = async (standardBinCount, customPlanAmount, binRateNote) => {
    const result = await registerRate({ standardBinCount, customPlanAmount, binCount: 99, binRateNote });
    assert.equal(result.body.code, 1, JSON.stringify(result.body));
    return result.body.data.id;
  };
  const below = await register(1, '80', '  Agreed amount confirmed at registration.  ');
  const largest = await register(10, '600');
  const above = await register(5, '900');
  const matched = await register(1.5, '180');
  const zero = await register(1, '0');
  const legacy = await customer({ code: '17000' });
  await rows('UPDATE customers SET custom_plan_bin_count = 2 WHERE id = ?', [legacy.id]);
  const missing = await customer({ code: '17001', planCode: 'RYT-STANDARD-BINS', enrol: false });
  await rows('UPDATE customers SET custom_plan_bin_count = 1, bin_count = 20 WHERE id = ?', [missing.id]);
  const [tariff] = await rows("SELECT id FROM plans WHERE plan_code = 'RYT-STANDARD-BINS'");
  await rows("INSERT INTO plan_prices (plan_id, amount, effective_from) VALUES (?, 120.01, '2026-12-01')", [tariff.id]);
  const base = '/admin/reports/bin-rate-review';
  const report = async (params = '') => {
    const response = await http(`${base}?${params}`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data;
  };
  const before = await report();
  assert.deepEqual([before.asOf, before.rateCents, before.total, before.rows[0].id], ['2026-11-03', 12000, 5, largest]);
  const amounts = (entry) => [entry.subscribedBins, entry.expectedCents, entry.actualCents, entry.differenceCents];
  assert.deepEqual(amounts(before.rows.find(({ id }) => id === below)), [1, 12000, 8000, -4000]);
  assert.equal(before.rows.find(({ id }) => id === below).binRateNote, 'Agreed amount confirmed at registration.');
  assert.deepEqual(amounts(before.rows[0]), [10, 120000, 60000, -60000]);
  assert.deepEqual(amounts(before.rows.find(({ id }) => id === zero)), [1, 12000, 0, -12000]);
  assert.deepEqual(amounts(before.rows.find(({ id }) => id === legacy.customer_code)), [2, 24000, 12000, -12000]);
  assert.deepEqual((await report('direction=above')).rows.map(({ id }) => id), [above]);
  assert.equal((await report('direction=below')).total, 4);
  assert.equal((await report(`search=${below.toLowerCase()}`)).total, 1);
  assert.equal((await report(`search=${missing.customer_code}`)).total, 0);
  advance('2026-12-01');
  const next = await report(`search=${matched}`);
  assert.equal(next.rateCents, 12001);
  assert.deepEqual(amounts(next.rows[0]), [1.5, 18002, 18000, -2]);
  assert.equal((await http(`${base}?direction=invalid`)).status, 400);
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Field Staff', 'rates-field', 'Staff')");
  assert.equal((await http(base, { userId: 9, role: 'Staff' })).status, 403);
});

test('customer address merge: preserves omitted legacy texts and accepts a combined address without changing the map address', async () => {
  const mapAddress = 'Saved map address';
  const original = await registerRate({ address: 'Plot 18', locationDescription: 'Blue gate behind the shop.', locationAddress: mapAddress });
  assert.equal(original.body.code, 1, JSON.stringify(original.body));
  const id = original.body.data.id;
  const base = `/admin/customers/${id}`;
  const edit = (body) => http(base, { method: 'PATCH', body: { ...editBody(), locationAddress: mapAddress, ...body } });
  const detail = async () => (await http(base)).body.data;
  assert.equal((await edit({ binCount: 2 })).body.code, 1);
  const previous = await detail();
  assert.deepEqual([previous.address, previous.locationDescription, previous.locationAddress], ['Plot 18', 'Blue gate behind the shop.', mapAddress]);
  const combined = `Plot 18\nBlue gate behind the shop. ${'X'.repeat(270)}`;
  assert.equal((await edit({ address: combined, locationDescription: '' })).body.code, 1);
  const merged = await detail();
  assert.deepEqual([merged.address, merged.locationDescription, merged.locationAddress, merged.latitude, merged.longitude],
    [combined, '', mapAddress, previous.latitude, previous.longitude]);
  assert.equal((await edit({ address: 'X'.repeat(501), locationDescription: '' })).status, 400);
  assert.equal((await http('/admin/customers?view=page&search=Blue%20gate')).body.data[0].id, id);
});

test('customer bin and rate notes: keep numeric bins separate and preserve notes when omitted from edits', async () => {
  const note = 'Two bins observed; confirm the agreed amount with the office.';
  const saved = await registerRate({ binCount: 2, customPlanBinCount: 1, customPlanAmount: '80', binRateNote: note });
  assert.equal(saved.body.code, 1, JSON.stringify(saved.body));
  const id = saved.body.data.id;
  const base = `/admin/customers/${id}`;
  const edit = (body) => http(base, { method: 'PATCH', body: { ...editBody(), ...body } });
  const detail = async () => (await http(base)).body.data;
  assert.equal((await detail()).binRateNote, note);
  assert.equal((await edit({ binRateNote: 42 })).status, 400);
  assert.equal((await edit({ binRateNote: 'X'.repeat(501) })).status, 400);
  assert.equal((await edit({ binCount: 3 })).body.code, 1);
  const row = (await http(`/admin/reports/observed-bins?search=${id}`)).body.data.rows[0];
  assert.deepEqual([row.observedBins, row.binRateNote], [3, note]);
  assert.equal((await edit({ binRateNote: '  ' })).body.code, 1);
  const updated = await detail();
  assert.deepEqual([updated.binRateNote, updated.binCount, updated.customPlanBinCount, Number(updated.customRateCents)], [null, 3, 1, 8000]);
});

test('staff menu access: persists individual selections and protects administrator recovery', async () => {
  const accessFor = (userId, role) => http('/login/my-permissions', { userId, role });
  assert.equal((await accessFor(1, 'Admin')).body.menuAccess, null);
  const create = (body) => http('/admin/users', { method: 'POST', body: {
    fullname: 'Menu Test Staff', username: 'menu-test-staff', password: 'temporary123', workTitle: 'support', ...body
  } });
  assert.equal((await create({ menuAccess: ['unknown-card'] })).status, 400);
  assert.equal((await create({ menuAccess: ['manager-field-operations'] })).status, 400);
  const created = await create({ menuAccess: ['support-field', 'support-tickets'] });
  assert.equal(created.body.code, 1, JSON.stringify(created.body));
  const id = created.body.data.id;
  assert.deepEqual((await accessFor(id, 'Support')).body.menuAccess, ['support-field', 'support-tickets']);
  assert.equal((await accessFor(id, 'Admin')).status, 403);
  const data = (await http('/admin/users')).body.data.find((row) => row.id === id);
  assert.deepEqual(data.menuAccess, ['support-field', 'support-tickets']);
  const edit = (userId, body, actor = {}) => http(`/admin/users/${userId}`, { method: 'PATCH', ...actor, body });
  const staffEdit = { fullname: 'Menu Test Staff', username: 'menu-test-staff', workTitle: 'support', status: 1 };
  assert.equal((await edit(id, { ...staffEdit, menuAccess: ['admin-users'] }, { userId: id, role: 'Support' })).status, 403);
  assert.equal((await edit(id, staffEdit)).body.code, 1);
  assert.deepEqual((await accessFor(id, 'Support')).body.menuAccess, ['support-field', 'support-tickets']);
  assert.equal((await edit(id, { ...staffEdit, menuAccess: [] })).body.code, 1);
  assert.deepEqual((await accessFor(id, 'Support')).body.menuAccess, []);
  const adminEdit = { fullname: 'Test Admin', username: 'test-admin', workTitle: 'admin', status: 1 };
  assert.equal((await edit(1, { ...adminEdit, menuAccess: [] })).body.code, 1);
  assert.deepEqual((await accessFor(1, 'Admin')).body.menuAccess, ['admin-users']);
  assert.equal((await edit(1, { ...adminEdit, status: 0 })).body.code, 2);
});

test('staff phone: optional ten-digit contact stays separate from driver and customer contact data', async () => {
  const input = { fullname: 'Phone Test Staff', username: 'phone-test-staff', password: 'temporary123', workTitle: 'support', status: 1 };
  const create = (staffPhone) => http('/admin/users', { method: 'POST', body: { ...input, staffPhone } });
  for (const value of ['233241234567', '024-1234567', '024123456', 241234567]) assert.equal((await create(value)).status, 400);
  const saved = await create('0241234567');
  assert.equal(saved.body.code, 1, JSON.stringify(saved.body));
  const id = saved.body.data.id;
  const list = async (actor) => (await http('/admin/users', actor)).body.data.find((row) => row.id === id);
  assert.deepEqual([(await list()).staffPhone, (await list()).phone], ['0241234567', null]);
  assert.equal('staffPhone' in await list({ userId: id, role: 'Support' }), false);
  const edit = (fields) => http(`/admin/users/${id}`, { method: 'PATCH', body: { ...input, ...fields } });
  assert.equal((await edit({ staffPhone: 'not a phone' })).body.code, 2);
  assert.equal((await edit({ fullname: 'Renamed Staff' })).body.code, 1);
  assert.equal((await list()).staffPhone, '0241234567');
  assert.equal((await edit({ staffPhone: '' })).body.code, 1);
  assert.equal((await list()).staffPhone, null);
});

test('customer notes report: shows only saved notes independently of counts and rates, with search and pagination', async () => {
  for (let index = 0; index < 13; index += 1) {
    const code = String(19000 + index);
    await customer({ code, enrol: false });
    const note = index === 0 ? 'Gate behind 10%_ sign.' : index === 11 ? '  ' : index === 12 ? null : `Visit note ${index}`;
    await rows('UPDATE customers SET bin_rate_note = ? WHERE customer_code = ?', [note, code]);
  }
  const base = '/admin/reports/customer-notes';
  const report = async (params) => {
    const response = await http(`${base}?${params}`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data;
  };
  const [first, last, search, blank] = await Promise.all([
    report('limit=10'), report('limit=10&page=1'), report(`search=${encodeURIComponent('10%_')}`), report('search=19011')
  ]);
  assert.deepEqual([first.total, first.rows.length, last.total, last.rows.length, blank.total], [11, 10, 11, 1, 0]);
  assert.deepEqual(search.rows, [{ id: '19000', name: 'AMA BOATENG', zoneName: 'Test Zone', note: 'Gate behind 10%_ sign.' }]);
  assert.equal((await report('search=test%20zone')).total, 11);
  assert.equal((await http(base, { authenticated: false })).status, 401);
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Field Staff', 'notes-field', 'Staff')");
  assert.equal((await http(base, { userId: 9, role: 'Staff' })).status, 403);
});

test('attribution: customer registration and edits use authenticated staff IDs and preserve the original registrar', async () => {
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Registration Staff', 'reg-staff', 'Support')");
  const created = await http('/admin/customers', { method: 'POST', role: 'Support', userId: 9, body: { ...editBody(), createdByUserId: 1 } });
  assert.equal(created.body.code, 1, JSON.stringify(created.body));
  const code = created.body.data.id;
  const listed = async () => (await http('/admin/customers')).body.data.find((item) => item.id === code);
  assert.equal((await listed()).createdByUserId, 9);
  assert.equal((await listed()).updatedByUserId, null);
  const update = (options) => http(`/admin/customers/${code}`, { method: 'PATCH', body: { ...editBody(), createdByUserId: 500, updatedByUserId: 500 }, ...options });
  assert.equal((await update({ role: 'Customer', userId: 9 })).status, 403);
  assert.equal((await update({})).body.code, 1);
  let record = await listed();
  assert.equal(record.createdByName, 'Registration Staff');
  assert.equal(record.updatedByName, 'Test Admin');
  assert.equal(record.updatedByUserId, 1);
  assert.equal((await update({ role: 'Support', userId: 9 })).body.code, 1);
  record = await listed();
  assert.equal(record.createdByUserId, 9);
  assert.equal(record.updatedByUserId, 9);
  const log = await rows("SELECT user_id, action, details FROM activity_logs WHERE action IN ('REGISTER_CUSTOMER', 'UPDATE_CUSTOMER') ORDER BY id");
  assert.deepEqual(log.map((row) => [row.user_id, row.action, JSON.parse(row.details).customerId]), [[9, 'REGISTER_CUSTOMER', code], [1, 'UPDATE_CUSTOMER', code], [9, 'UPDATE_CUSTOMER', code]]);
});

test('attribution: user manager records both staff actors without changing legacy creator fields or permissions', async () => {
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Second Admin', 'second-admin', 'Admin'), (10, 'Support Staff', 'support-staff', 'Support')");
  const input = { fullname: 'A Staff User', username: 'a-staff', password: 'test-password', workTitle: 'support', status: 1, createdByUserId: 10 };
  const created = await http('/admin/users', { method: 'POST', body: input });
  assert.equal(created.body.code, 1, JSON.stringify(created.body));
  const id = created.body.data.id;
  const update = (userId) => http(`/admin/users/${id}`, { method: 'PATCH', userId, body: { ...input, fullname: 'Renamed Staff', updatedByUserId: 10 } });
  assert.equal((await update(10)).status, 403);
  assert.equal((await update(9)).body.code, 1);
  const result = await http('/admin/users', { role: 'Support', userId: 10 });
  const record = result.body.data.find((row) => row.id === id);
  assert.deepEqual([record.createdByUserId, record.createdByName, record.updatedByUserId, record.updatedByName], [1, 'Test Admin', 9, 'Second Admin']);
  assert.equal(result.body.data.find((row) => row.id === 1).createdByUserId, null);
  const log = await rows("SELECT user_id, action, details FROM activity_logs WHERE action IN ('CREATE_STAFF_USER', 'UPDATE_STAFF_USER') ORDER BY id");
  assert.deepEqual(log.map((row) => [row.user_id, row.action, JSON.parse(row.details).userId]), [[1, 'CREATE_STAFF_USER', id], [9, 'UPDATE_STAFF_USER', id]]);
  assert.ok(log.every((row) => !row.details.includes(input.password)));
});
test('customer zone: registrations and edits require a valid zone without backfilling legacy records', async () => {
  await rows("INSERT INTO zones (zone_code, name, status) VALUES ('INACTIVE', 'Inactive Zone', 'inactive')");
  for (const zoneId of [undefined, null, '', '   ', false, 'MISSING', 'INACTIVE']) {
    const rejected = await registerRate({ zoneId });
    assert.equal(rejected.status, 400, JSON.stringify(rejected.body));
    assert.match(rejected.body.message, /zone/i);
  }
  assert.equal(await count('customers'), 0);
  const created = await registerRate({ zoneId: 'ZONE1' }); // Active even without a map boundary.
  assert.equal(created.body.code, 1, JSON.stringify(created.body));
  const code = created.body.data.id;
  const save = (zoneId) => http(`/admin/customers/${code}`, { method: 'PATCH', body: { ...editBody(), zoneId } });
  const stored = async () => (await rows('SELECT zone_code FROM customers WHERE customer_code = ?', [code]))[0].zone_code;
  assert.equal(await stored(), 'ZONE1');
  assert.equal((await save(undefined)).body.code, 1);
  assert.equal(await stored(), 'ZONE1');
  for (const zoneId of ['', null, 'MISSING', 'INACTIVE']) assert.equal((await save(zoneId)).status, 400);
  assert.equal(await stored(), 'ZONE1');
  await rows('UPDATE customers SET zone_code = NULL WHERE customer_code = ?', [code]);
  assert.equal((await http(`/admin/customers/${code}`)).body.data.zoneId, null);
  assert.equal((await save(undefined)).status, 400);
  assert.equal((await save('')).status, 400);
  assert.equal(await stored(), null);
  assert.match((await save('MISSING')).body.message, /active zone/);
  assert.equal((await save('ZONE1')).body.code, 1);
  await rows("UPDATE zones SET status = 'inactive' WHERE zone_code = 'ZONE1'");
  assert.equal((await save('ZONE1')).body.code, 1);
});
test('customer zone: customer details migration seeds import categories and preserves existing statuses and zone values on rerun', async () => {
  await customer();
  const before = await rows('SELECT id, name, status FROM client_categories ORDER BY id');
  for (const name of ['Commercial', 'Household', 'Individual', 'School']) assert.equal(before.filter((item) => item.name === name).length, 1);
  const con = await isolatedPool.getConnection();
  try { await require('../migrations/customerDetails')(con); } finally { con.release(); }
  assert.deepEqual(await rows('SELECT id, name, status FROM client_categories ORDER BY id'), before);
  assert.equal((await rows('SELECT zone_code FROM customers'))[0].zone_code, 'ZONE1');
});
test('customer rates: registration saves the agreed rate without collecting money and keeps it through plan price changes', async () => {
  const created = await registerRate({ customPlanAmount: '96.25' });
  assert.equal(created.body.code, 1, JSON.stringify(created.body));
  const code = created.body.data.id;
  await customer({ code: '09999' });
  assert.equal((await account(code)).subscription.cycleAmountCents, 9625);
  assert.equal(await count('account_ledger'), 0);
  assert.equal(await count('billing_invoices'), 0);
  const customerRows = (await http('/admin/customers')).body.data;
  assert.equal(Number(customerRows.find((item) => item.id === code).customRateCents), 9625);
  await rows("INSERT INTO plan_prices (plan_id, amount, effective_from) SELECT id, 150, '2026-12-01' FROM plans WHERE plan_code = 'HOME'");
  advance('2027-01-01');
  await billing.__testing.billCustomer(code, 1);
  await billing.__testing.billCustomer('09999', 1);
  assert.deepEqual((await account(code)).invoices.map((row) => row.amountCents), [9625, 9625]);
  assert.deepEqual((await account('09999')).invoices.map((row) => row.amountCents), [15000, 12000]);
});

test('customer rates: authorized edits and reset take effect next month without changing frozen invoices', async () => {
  const result = await registerRate({ customPlanAmount: '90' }); assert.equal(result.body.code, 1);
  const code = result.body.data.id;
  await rows("INSERT INTO users (id, fullname, username, role) VALUES (9, 'Support Staff', 'rate-support', 'Support')");
  const edit = (amount, options) => http(`/admin/customers/${code}`, { method: 'PATCH', body: { ...editBody(), customPlanAmount: amount }, ...options });
  assert.equal((await edit('75', { role: 'Support', userId: 9 })).status, 403);
  assert.equal((await edit('75', { role: 'Accountant', userId: 9 })).status, 403);
  assert.equal((await edit('75')).body.code, 1);
  assert.equal((await account(code)).subscription.cycleAmountCents, 9000);
  assert.equal((await http(`/admin/customers/${code}`, { method: 'PATCH', body: { ...editBody(), email: 'updated@example.test' } })).body.code, 1);
  advance('2026-12-01'); await billing.__testing.billCustomer(code, 1);
  assert.equal((await account(code)).subscription.cycleAmountCents, 7500);
  assert.equal((await edit('')).body.code, 1);
  advance('2027-02-01'); await billing.__testing.billCustomer(code, 1);
  assert.deepEqual((await account(code)).invoices.map((row) => row.amountCents), [12000, 7500, 9000]);
});

test('customer rates: a new plan uses its own price and subsequent switches do not revive the original override', async () => {
  const created = await registerRate({ customPlanAmount: '0' }); assert.equal(created.body.code, 1);
  const code = created.body.data.id; await plan('PREMIUM', '200');
  assert.equal((await http(`/admin/customers/${code}`, { method: 'PATCH', body: { ...editBody('PREMIUM'), customPlanAmount: '80' } })).status, 400);
  assert.equal((await http(`/admin/customers/${code}`, { method: 'PATCH', body: editBody('PREMIUM') })).body.code, 1);
  advance('2026-12-01'); await billing.__testing.billCustomer(code, 1);
  assert.equal((await account(code)).invoices[0].amountCents, 0);
  assert.equal((await account(code)).subscription.cycleAmountCents, 20000);
  assert.equal((await http(`/admin/customers/${code}`, { method: 'PATCH', body: editBody() })).body.code, 1);
  advance('2027-01-01'); await billing.__testing.billCustomer(code, 1);
  assert.equal((await account(code)).subscription.cycleAmountCents, 12000);
});

test('customer rates: invalid or unsupported overrides are rejected without creating customers', async () => {
  await plan('QUARTER', '300', 'quarterly');
  for (const input of ['-1', '1.001', true, '100000000']) assert.equal((await registerRate({ customPlanAmount: input })).status, 400);
  assert.equal((await registerRate({ planId: 'QUARTER', customPlanAmount: '200' })).status, 400);
  assert.equal(await count('customers'), 0);
});
