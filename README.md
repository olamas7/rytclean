# RytClean

Cleaner Today, Greener Tomorrow.

RytClean brings waste collection, customer subscriptions, payments and fleet operations together.

- **Customers:** activate an account by SMS, view their collection plan and balance, request a plan change, and pay online.
- **Managers and accountants:** manage service plans, review plan requests, issue bills, and record payments and fuel issues.
- **Collection teams:** assign routes and vehicles, monitor reported GPS positions, and record pickups and evidence.

## Quick start

1) Install dependencies

```bash
cd client
npm install
cd ../server
npm install
```

2) Configure environment files

- Copy `client/.env.example` to `client/.env`
- Copy `server/.env.example` to `server/.env`

3) Initialize database

```bash
cd server
node setup_db.js
```

Default login: `admin` / `admin123`.

4) Run both apps

```bash
cd server
npm run devStart
```

```bash
cd client
npm start
```

Client: `http://localhost:8101`
Server: `http://localhost:3101`

## Google Maps

Set `VITE_GOOGLE_MAPS_API_KEY` and `VITE_GOOGLE_MAPS_MAP_ID` in `client/.env`.
Enable Maps JavaScript API and Places API (New), restrict the browser key to your websites, then restart the client.
See [Google Maps integration](docs/google-maps.md) for features, configuration and limitations.

## Client billing

Open **Accountant → Client Billing**, or the wallet action on a customer row, for account statements, bills, payments and receipts.
Existing accounts require explicit monthly billing activation; the migration does not create historical arrears.
Automatic billing is off by default and can be enabled under **Admin → Configuration → Billing**.
See [subscription billing](docs/subscription-billing.md) for activation, scheduling, supported cycles and financial safeguards.

## Docker update: Standard Plan migration

Copying the app files or rebuilding the containers does not migrate the existing database. If you are updating an existing Docker deployment:

1. Confirm which MySQL database the running API uses and back it up. Stop the API and billing workers for the update, but keep MySQL running and keep all Docker volumes.
2. Confirm the existing pricing, billing, customer plan request, rate, and bin-count schema is in place. From the updated server code, invoke these modules in order with a connection to the **existing** database:
   - `server/migrations/standardBinPlan.js`
   - `server/migrations/retireLegacyPlans.js`
   - `server/migrations/consolidateLegacyStandardPlans.js`
3. Before restarting, report how many customers moved to Standard, which old plans were removed or retained, and how many customers have no recorded subscription bin count. Verify that agreed rates, pickup frequencies, invoices, and ledger entries are preserved. Missing quantities stay blank; do not fill them from **Bins Observed** or force-delete plans that still have references.
4. Rebuild and restart the updated app. Check that Customer Management loads, registration shows the Standard Plan bins field, and existing customers show their recorded quantities and amounts.

Do not run `setup_db.js` as a deployment migration, recreate the database, or enable automatic billing. See [subscription billing](docs/subscription-billing.md) for what the migration changes and what it preserves.

## Docker update: Monthly upfront Standard billing

Back up the existing database and apply `server/migrations/prepaidAnniversaryBilling.js` to the live database before starting the updated API and client. It only adds the subscription billing-mode column. Existing active subscriptions keep their current schedule; this migration creates no invoice, payment or SMS. See [subscription billing](docs/subscription-billing.md#standard-plan-monthly-upfront).

Apply `server/migrations/billingVerificationMode.js` next. It starts the updated deployment in verification mode. Keep **Allow customer billing** off while checking imported records, then follow the [cutover steps](docs/subscription-billing.md#verification-and-cutover).

Apply `server/migrations/bulkBillingStatus.js` before deploying **Manage Billing Status**. It adds a revision used to detect stale bulk selections and does not activate or pause any accounts.

For **Tally Billing**, apply `server/migrations/tallyBilling.js` after the billing and fleet schemas and before deploying the API/client. The migration leaves all existing clients on their current billing method. See [Tally Billing](docs/subscription-billing.md#tally-billing).

Then apply `server/migrations/tallyStandardFallback.js` to use the client's agreed monthly rate for Tally cycles without recordings. The migration can bring a future opening bill forward to the existing anniversary, but creates no charges itself.

## Docker update: Wrong-customer payment corrections

Back up the existing database and stop the API/workers before deploying the updated app. From the updated server code, invoke `server/migrations/paymentCorrections.js` with a MySQL connection to the existing database (after `customerPayments.js` and the billing ledger schema). The migration only creates the corrections table and can be run again safely. Keep the database volumes; do not run `setup_db.js` on an existing deployment.

After restart, check **Client Billing → Paystack Transactions** and **Payment Corrections**. Do not make a live charge or correct a real payment just to smoke-test the rollout. See [customer payments](docs/customer-payments.md#wrong-customer-payment-corrections) for the staff workflow.

## Docker update: Zone-based customer tags

Back up the existing database. Apply `server/migrations/zoneCustomerTags.js` against that database before rolling out the updated API and client together. This additive migration does not rename zones or change any existing customer tags. Do not recreate the database or remove Docker volumes.

After rollout, managers can fill in missing **Tag Abbreviations** under **Zones & Routes**. Do not guess or prefill these on deployment. Abbreviations cannot change after saving. Automatic registration tags use the abbreviation and the next unused three-digit number; existing tags are checked across all zones. Verify that registration shows the saved tag and that online payment and portal activation accept the new format without changing previous five-digit IDs. Do not run a live payment or send an activation SMS just to smoke-test the rollout.

## Docker update: Decimal Standard Plan bins

Back up the existing database and run the updated `server/migrations/customerCustomBins.js` before starting the new API and client. It widens the existing subscribed-bin column to support two decimal places, preserves whole counts and blanks, and can run again safely. It does not change observed bins, agreed rates, or billing history. Do not recreate the database.

## Docker update: Bin & Rate Notes

Back up the existing database and run `server/migrations/customerBinRateNote.js` against it before starting the updated API and client. The migration adds an optional staff note and is safe to repeat. It does not change existing counts, rates, or billing. Keep the database volumes and do not run `setup_db.js` on the existing deployment.

## Docker update: Combined customer address field

Back up the existing database and apply `server/migrations/customerAddressLength.js` before starting the updated API and client. It widens the customer address to 500 characters without merging or rewriting existing records. Staff see old address and description text together in one field; GPS/map addresses and photos stay separate.

## Docker update: Per-user menu access

Back up the existing database and apply `server/migrations/staffMenuAccess.js` before starting the updated API and client. It adds an optional menu selection to staff accounts and does not change existing users. Check **Admin → User Manager → Edit User → Menu Access**. Existing users keep their current menus until a selection is saved; a workspace without selected cards disappears. This does not replace server role permissions.

## Docker update: Staff phone numbers

Before starting the updated API and client, back up the existing database and apply `server/migrations/staffPhone.js`. It adds an optional contact number in **Admin → User Manager** without modifying existing accounts or customer/driver phone numbers.
