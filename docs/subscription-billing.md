# Subscription billing

## Account model

- New Standard Plan billing is upfront on the monthly anniversary. Existing active calendar accounts keep billing in arrears at month-end.
- Debit = service charge; credit = payment/discount/reversal, distinguished by entry type. Balance = debits minus credits; positive means owing, negative means available credit.
- Keep bill line amounts and service periods as immutable snapshots. Corrections use reversals, not deletion. Prevent duplicate bills for a customer/service period and apply payments oldest-first.
- Customer plan switches are scheduled for the next applicable cycle boundary, without a separate switch fee. The current cycle retains its assigned plan and price. The customer list and account show current and pending plans separately. Selecting the current plan cancels a pending change. Unrecognised legacy plans can be repaired without creating charges.
- Legacy calendar billing has a configurable first-month policy: **full_month** (default) or **prorated** (remaining days including service start / actual days in that month). Changing settings does not recalculate posted bills.
- Quarterly/yearly first-period and customer-switch alignment rules still need agreement before enabling billing for those cases. The monthly first-month option must not silently be applied to longer cycles.

## Implemented configuration

- Manager → Settings → Plan Settings: create/edit plans, current amount, next-cycle amount/effective date, assigned customer count, shared table, validated forms and protected saves.
- **Standard Plan** is the registration baseline for one weekly pickup. Enter 1–9,999 bins (default 1 on new registrations), with up to two decimal places, for example `1.5` or `2.5`. The estimate is the quantity times the configured per-bin monthly price (initially GH₵120), rounded half-up to the nearest pesewa. The actual agreed monthly amount is separate. Manage the per-bin estimate under **Manager → Settings → Plan Settings → Standard Plan**. Price changes follow the next-month rule and do not revise agreed rates.
- Standard invoices use the client's agreed rate, not the one-bin tariff. Unknown quantities are not backfilled. Capturing bins on an existing customer preserves their assignment, rate, pending changes and ledger. Authorized staff can explicitly schedule a rate adjustment for a later cycle. Multiple weekly pickups and formal discount rules are not priced automatically.
- Apply `server/migrations/standardBinPlan.js` after the pricing and bin-count schema migrations. It adds one real Standard plan, not one plan per bin count, and does not create charges or rewrite previous records.
- `server/migrations/retireLegacyPlans.js` archives Home Basic and Home Plus so they no longer appear as plan choices. Business Pro is deleted only if it has no customer, rate, plan-request, or billing references on the target database; otherwise it is archived too. Existing rates, pickup frequencies and billing records are retained. Apply this migration with the API stopped after backing up the target database; do not run a wholesale database setup for this update.
- Run `server/migrations/consolidateLegacyStandardPlans.js` after the Standard seed and legacy retirement on an existing database. It copies each known subscribed quantity onto the customer record (keeping any explicit override), then converts eligible monthly legacy assignments to Standard and preserves their rate schedules, pickup frequency, and grace days. It removes old plan rows only when no live or historical foreign-key references remain. Missing quantities, unresolved prices, non-monthly terms, and pending switches need review. Observed bins, posted invoices, ledger entries, and frozen cycle amounts are not changed.
- Admin → Configuration → Billing: full-month vs prorated first-month policy. The same component is also available from Manager → Settings → Billing Settings (administrator writes only).
- Accountant → Client Billing: live client accounts, bills, and payments. Customer Management's wallet action opens the same account statement inline. Accountant Dashboard, Payments and Invoices use real billing records rather than mock payments.
- Each account has Statement, Bills and Payments tabs, running balances, billed/paid/overdue totals, printable bills/statements/receipts, staff payment entry, debit/credit adjustments, and reasoned reversals. Client direct-MoMo Paystack payments now post to this same ledger after independent verification; see `docs/customer-payments.md` for payment provenance, gateway safeguards, live-key warnings and test-mode isolation.
- A plan's amount is for its entire selected cycle, not a monthly amount to multiply again for quarterly/yearly plans.
- Zero-priced plans and zero grace days are valid. Pickup frequency is a positive integer; grace days a non-negative integer; monetary amounts have at most two decimal places.
- Plan codes are immutable to preserve existing `customers.plan_code` links. An assigned plan's billing cycle cannot be changed; create a separate plan instead.
- Deactivation prevents new assignments while preserving existing accounts.

## Price changes

`plan_prices` stores date-effective price versions. New plans are available at their configured price today. Existing plan amount edits create/update a future version effective the first day of next month (UTC/Ghana). Editing the same pending change replaces that pending value; setting the amount back to the current amount cancels the unstarted change. Active/past price versions are not overwritten.

Future billing must use `resolvePlanPrice(connection, planId, cycleStart)` from `server/services/planPricing.js`, then snapshot the result on the bill. A price that becomes available while a cycle is underway does not change that cycle: lookup uses the **cycle start**, not invoice creation date. For longer cycles, the new amount applies when their next cycle starts after the price's effective date.

**Do not bill directly from `plans.amount`:** it is the latest configured amount (which may be scheduled). `GET /api/admin/plans` exposes `amount` as the currently effective amount and `nextAmount` / `nextEffectiveDate` separately. These dates indicate plan-rate availability, not the individual customer's billing date.

The initial migration records the currently known plan prices from the migration date onward. It cannot reconstruct past price history. Billing a service cycle starting before this baseline must be reviewed/seeded explicitly; the resolver intentionally refuses to guess. It is not safe to generate historical arrears from today's plan amounts.

### Customer-specific monthly rates

- Registration prefills the Standard estimate using the subscribed quantity and the tariff applicable on the joined date. Staff can enter a different agreed monthly amount, including zero. Standard registration uses the saved amount for the first bill and never records a payment.
- An agreed rate applies only to that plan assignment. It persists through standard price changes but does not carry to a different plan or reappear when switching back. Activation and first-month proration use the agreed rate where applicable.
- Financial staff can edit the current monthly plan's rate from the next applicable cycle boundary. Clearing an eligible non-Standard override returns to the tariff from that boundary. Plan switches and rate edits are separate; no adjustment is allowed while a plan switch is scheduled. Current frozen cycles and previously posted invoices stay unchanged.
- The additive `server/migrations/customerRates.js` creates `customer_plan_rates` and is shared by setup/tests. Applied locally; no existing records were changed. Quarterly/yearly custom rates are not supported.
- **Manager → Reports → Bin Rate Review** flags differences between the monthly amount on file and subscribed bins × the current Standard per-bin rate (the one-pickup-per-week baseline). It shows both amounts, the difference, and recorded pickup frequency. The report uses Ghana's current date, includes recorded zero rates, and excludes unknown quantities, unknown monthly rates, non-monthly plans and future joiners. It does not use observed bins, collected payments or frozen invoices, and does not label differences as discounts or change billing.
- The optional staff-only **Bin or Rate Notes / Other Observed Notes** field is saved next to **Bins Observed** in Customer Management and shown in both the Bin Rate Review and Observed Bins reports. It can record a rate agreement, a bin observation, or anything else noticed during a visit. Notes are separate from all counts and prices.

## Database

The additive pricing schema update is already applied and verified locally. Its completed standalone script was removed; initial setup/tests reuse `server/migrations/subscriptionPricing.js`. It creates price versions and a singleton billing-settings row; no charges, invoices, payments or ledger entries are generated. No separate user command is needed.

Plan/configuration mutations are permission-checked and audited. Plan and price changes commit transactionally. Builds/tests and browser execution have not been run, per user preference.

The focused subscription-pricing migration has been applied successfully to the configured development database.

## Activation and first bills

### Verification and cutover

1. Leave **Allow customer billing** off under **Admin → Configuration → Billing** while importing, checking, or registering client records. Registration and both manual and automatic runs cannot create bills in verification mode. Existing invoices and payments remain visible and untouched.
2. When verification is complete, switch **Allow customer billing** on and save. Activate an individual client in their account, or go to **Accountant → Client Billing → Manage Billing Status** to activate verified accounts together. The first bill is scheduled for the first available anniversary of the saved registration day. For a client registered on 18 May and activated from 10 December, the first bill starts on 18 December. Previously billed periods and historical unbilled cycles are not charged through activation. A legacy account on an older calendar schedule is held for review before otherwise generating pre-cutover charges.
3. Enable automatic runs if desired, or use **Generate Due Bills**. Record only confirmed old-system debt as an **Add Debit** entry on the customer's account. Include the old reference or service period in the reason. This adds a balance without generating an old subscription invoice.

Verification mode applies to bill creation and doesn't erase balances or reverse payments. The `billingVerificationMode.js` migration defaults the switch off and preserves all financial rows.

**Manage Billing Status** lists all customers with Activated / Not activated filters and search by name or tag. **Select all matching** selects eligible rows across the filtered pages; uncheck any exceptions and confirm the selected list. Bulk activation schedules the previewed dates without issuing bills in that action. Accounts that changed after preview, are inactive, or lack valid monthly terms are skipped with reasons. **Pause Selected** stops future bill generation without changing customer status, invoices, receipts or balances. A previously settled period retains service coverage. Resuming follows the original registration day and does not catch up expired periods. Each change is audited.

## Tally Billing

- Standard remains the default. Any customer category can use Tally after a switch request is approved. **Supervisor / Driver → Record Bin Pickup** is selectable for any staff role in User Manager. Drivers search their own zone and assigned clients; other staff assigned the card can search active clients for standalone records. For a customer on an assigned route, only the assigned driver records the count through visit confirmation with the existing GPS and evidence requirements. Enter the whole number actually emptied on that visit. Multiple real visits count separately; retries and assigned-stop confirmations do not duplicate records.
- The first recorded Tally pickup requests a switch. Billing staff approve or reject in **Accountant → Tally Billing** with a note. Approval previews and rechecks the date; a currently active Standard customer switches on their usual billing boundary. Any eligible pickups in the unbilled period closing on that date count toward the first bill. Periods already covered by an invoice are never billed again. Opening periods cannot begin before registration or billing cutover. Approval is blocked in verification mode; pickup recording can continue.
- At each billing boundary, Tally charges **GH₵30 per bin emptied per pickup** in the closing period. If there were no valid pickups, it uses the client's agreed monthly amount instead. The fallback isn't a minimum for periods that have pickups. The calculation and dated pickups are frozen on the invoice. Tally uses the same **Generate Due Bills**, automatic-billing setting, ledger and payment methods as Standard. Tally does not require paying for the current cycle before collection.
- **Recorded Pickups** allows a reasoned correction or void (zero) before a pickup is billed. Billing staff can search by client name/tag. Billed counts are immutable; resolve billing mistakes through the existing financial adjustment/reversal process. A paused Tally account can resume from a future eligible period without billing skipped periods.
- A selected client in **Record Bin Pickup** shows a paginated history of all counts for that client, with the recorder and billing status. Field staff can remove only their own unbilled entries, with a reason. Removal voids the count for billing and preserves the pickup history and any route confirmation. Billing staff can open **Tally Pickup History** in the client account to see the applicable invoice reference.
- Apply `server/migrations/tallyBilling.js` after billing and fleet schema setup, followed by `server/migrations/tallyStandardFallback.js`. The fallback applies only to cycles closing from its rollout date. The update may reschedule an eligible future opening bill to the switch date; it issues no invoice, makes no payment, and does not enable billing.

### Standard Plan: monthly upfront

- Registering an active Standard client with a joined date of today or later issues their first full-month bill in the registration transaction. The confirmation shows the customer tag, period, bill reference, amount and due date. There is no separate registration fee or automatic payment. Clients pay using the existing verified MoMo flow where eligible, or billing staff record a payment received. Backdated and inactive registrations remain for review. Staff can activate eligible Standard accounts using a service start date of today or later, without overlapping previously billed periods.
- A 10 December start covers 10 December–9 January, then renews on 10 January. A 31st anchor uses the last day of a shorter month and returns to the 31st when possible. The first bill is due at service start. Renewals are due on the anniversary or actual issue date if generated late. The legacy proration and grace-day rules do not apply.
- Service requires a fully settled, non-voided bill covering the current date. A future bill still waits for its service date; partial payment does not unlock service. Staff and clients can see service eligibility, and fleet collection confirmations enforce it. Reversals and payment corrections affect eligibility through regular ledger settlement.
- If a run is missed for an entire prepaid cycle, the next run issues only the current cycle; it does not invent charges for expired unbilled periods. Already-issued unpaid bills remain on the account for review.
- `server/migrations/prepaidAnniversaryBilling.js` adds the billing mode without altering existing billing schedules, invoices or payments. Already-active calendar accounts are not switched automatically.

### Legacy calendar billing

The additive billing-account schema update is applied and verified locally. Its completed standalone script was removed; initial setup/tests reuse `server/migrations/billingAccounts.js`. Existing customers start as **needs_review**, without charges, payments or invented arrears. Open their account and activate billing with a service start date of today or later. Old amounts owing must be reviewed and posted as explicit debit adjustments with a reason, not inferred from today's prices. A legacy customer with an unknown plan needs its plan corrected before activation.

New active monthly customers joining today or in the future are enrolled from their joined date. Backdated registrations, inactive customers, and non-monthly plans require review. An active account's joined date is locked; accounts with posted ledger entries also retain their joined date.

Activation snapshots the first-month policy and currently applicable monthly rate. Future-start cycles are re-snapshotted when service begins. The bill stores the plan/name/rate/service dates, first-month calculation, actual month/service days, issue date, due date and final charge in integer pesewas. Proration includes the starting service day and rounds to the nearest pesewa. A bill is issued only after its calendar month is complete; grace days run from its actual issue date.

Inactivating a customer prevents future cycles: an already started/frozen service cycle is billed before billing is paused; a not-yet-started cycle is paused without charge. Cancellation-specific proration is not implemented.

## Runs and automatic billing

**Generate Due Bills** processes eligible upfront renewals and completed legacy service months on billing-enabled accounts. Database uniqueness and account row locking protect against duplicates across retries/workers. Processing is bounded to 250 accounts per run and 24 legacy catch-up periods per account. The first Standard bill is issued at registration or activation even if automatic renewals are off.

Automatic billing defaults to **off**. Administrators may enable it under Configuration → Billing. The server checks every 15 minutes while running. No external cron, gateway or always-on worker is provisioned; keep the server online. Scheduled operational plan changes are synchronised by this task even when automatic charging is disabled. Customer/account reads use effective plan history so they don't need to wait for that sync.

## Ledger safeguards

- All amounts are GHS, stored as integer pesewas. Debits increase what is owed, credits decrease it. Negative balances are available customer credit.
- Payments and discounts/credit adjustments are different entry types, so Total Paid does not count discounts as money collected.
- Credits, including advance payments, settle oldest outstanding charges first; unused credit carries forward. Bill settlement values are rebuilt transactionally after a posting or reversal. Debit adjustments also consume available credit according to charge date.
- Entries are not edited/deleted. Reversing an entry appends its opposite, records the reason, and excludes the reversed pair from current allocation; reversing a bill marks it voided without allowing duplicate automatic regeneration of the same period.
- Payment/adjustment requests carry idempotency keys and fingerprints. Retrying the same request returns its original result; reusing a key with different details is rejected. Non-cash payments require a transaction reference; method/reference duplicates are also rejected across accounts, even when a different request key is used.
- Account row locks serialize posting, reversal, activation and billing. Mutations are audited with actor and reason. Financial endpoints allow Admin, Super Admin, Manager and Accountant roles only. Other staff can register clients but cannot change an existing client's plan.
- Statements run in posting order, not user-entered transaction date. Backdated manual entries retain their recorded transaction date and posting/audit trail. Future-dated payments/adjustments are not allowed.

## Remaining scope / verification

All-account financial screens remain staff-only. Customers can now activate a linked login by SMS code to their registered phone and password setup. `/api/customer-portal/me` exposes only their current plan, balances, latest five payments/receipts and oldest five outstanding invoices. Customer plan changes require manager approval and take effect next month after approval; see `docs/customer-portal.md`. Public ID-only payment at `/pay` is still not history authentication; its private capability grants only that session's payment/receipt. Do not grant customer-role users all-account financial access.

Quarterly/yearly billing alignment, gateway refunds/chargebacks, customer password recovery/phone re-verification and remaining financial-report screens are separate work. Customer identity linking, direct-MoMo Paystack collection, verification/reconciliation and signed webhooks are implemented; USSD is an informational alternative only, not an integrated backend. Old financial report/template pages outside this change may still contain mock data.

On the user's explicit test request, 21 billing integration tests passed against real MySQL in an isolated disposable database. Coverage includes money/date handling, activation, arrears safeguards, full-month/prorated charges, price/plan changes, credits, payment/invoice reversals, role/JWT checks, concurrency, idempotency, automatic-billing opt-in and transaction rollback. The temporary database was removed; application customer/financial data was not modified.

The client production build, shared UI smoke checks and focused billing/customer UI lint checks also passed. A JSX closure error in the automatic-billing switch was found and fixed. Build warnings remain for legacy Sass API usage and a large JavaScript chunk. Browser/device testing (including Google Maps, camera/GPS, actual print dialogs and end-to-end user interactions) remains outstanding before production use.

To rerun on request: `npm run test:billing` from `server/`. This uses Node's built-in test runner and existing MySQL credentials, requires permission to create/drop its uniquely named `rytclean_billing_test_*` database, and never posts to the running application API. The test-only server uses an ephemeral localhost port and its own JWT secret. Tests control session time only in the temporary database, not the real server clock or application DB. No external test framework is installed.
