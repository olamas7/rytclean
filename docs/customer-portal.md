# Customer activation and plan approvals

## First-time access

1. Choose **First Time? Activate Customer Account** on the login screen, or open `/customer/activate`.
2. Enter the system-generated zone tag (e.g. `TM4002`) or existing five-digit customer ID. A deliberately requested six-digit code goes **only to the registered phone** of an active customer; the browser cannot supply a replacement destination.
3. Verify the code, then set/confirm a **6–128 character password**. Sign in using the customer ID and that password.

Activation creates a Customer-role user and a unique customer/user link, never a default password, bulk-created login, inferred identity or takeover of an existing username. New customer passwords use salted asynchronous **scrypt**. A customer choosing their own password during a new activation does not have to change it again. Existing linked accounts are subject to the one-time password change on rollout. Legacy unlinked customer-role/plaintext logins cannot bypass verification.

Codes expire after ten minutes with five wrong valid-format attempts. A correct code is consumed and grants a separate single-use, ten-minute password-setup capability. Resending after 60 seconds revokes previous challenges/setup capabilities. Persistent customer/registered-phone limits allow five sends/hour and ten/day, with a one-minute cooldown. Process-local IP limits additionally protect activation/login. Customer login locks for 15 minutes after five wrong passwords. Production needs shared multi-process limiting, trusted proxy configuration and abuse monitoring.

Code digests are keyed HMACs; random challenge/setup tokens are stored only as SHA-256 digests. `CUSTOMER_OTP_SECRET` can supply a dedicated strong secret, otherwise the configured `JWT_SECRET` is used. Missing SMS key/sender/HMAC secret disables activation. Unknown/ineligible/already-activated IDs receive a generic response. Codes, passwords and setup capabilities are not returned as debug data, persisted in browser storage, written to activity logs or placed in the readable SMS history/outbox. Refresh restarts activation.

Authentication SMS is an explicit request independent of automatic/event/bulk switches and uses the existing environment-only SMSOnlineGH transport. HTTP 200 means submitted/unverified, not delivered. A timeout is uncertain and never automatically retried; entering a valid code proves receipt. Use HTTPS. SMS possession is not SIM-swap/phishing-resistant.

Every account request rechecks the current active Customer-role user, unique link, customer status and verified-phone match. A phone/role/status change blocks access. The required password change still needs a successful login with the old credential and a valid link. Forgotten-password recovery, verified-phone replacement, and linking existing legacy accounts remain office-assisted; activation is not a reset bypass.

## Connected customer pages

- Dashboard/Subscription show the real current effective plan, cycle price, pickups/week, billing status, unbilled-cycle frozen rate/date, next invoice eligibility and any approved future plan.
- Balances use the existing immutable integer-pesewa ledger: owing, available credit, overdue invoices and actual Total Paid. No invented arrears.
- Latest **five payments** include staff collections and verified live Paystack payments, source/method/reference, reversals and printable receipts. Reversed payments remain visible but do not inflate Total Paid. Sandbox payments never credit real balances.
- Oldest **five unpaid invoices** show service period, due date and remaining amount. Overall balance includes all postings/adjustments even when there are more invoices or no associated invoice.
- Subscription shows real active monthly plans with next-cycle prices, request submission and latest ten request/review results.
- The internal Standard Plan uses the customer's agreed monthly amount, not the one-bin estimate. Changes to bin quantity or pickup arrangements for these accounts are handled by the office, not by portal plan switches.
- Payments uses the same personal balance/history view and links to `/pay`. ID-only public checkout still cannot expose financial history; `*412*99#` remains an informational alternative, without a USSD backend.
- Profile shows actual registered details read-only. Changes require the office; no pretend save/preferences/password actions.

Customer menus contain only the Customer Portal; staff land on role-appropriate pages. `/api/admin` now explicitly rejects customer tokens/current Customer-role users, including legacy customer lists, staff records and private house photos. Staff User Manager excludes customer activation accounts.

Pickup booking/tracking and online complaints remain **unimplemented in this phase**. Their pages now give honest office-contact guidance, not fake submissions, fixed customer identities or fabricated tracking. Staff fleet/complaint workflows remain intact.

## Plan requests and approvals

1. An active, started monthly billing account requests a different active monthly plan with optional notes. Validate the displayed next-cycle price/date; snapshot the original plan/quote. Submission does not change the plan or create bills.
2. A unique generated-column index plus customer row locks enforce one pending request. Request keys/fingerprints prevent duplicate/differing retries.
3. **Manager → Plan Change Requests:** Admin/Super Admin/Manager can search/filter, open an inline review and approve/reject with a customer-visible note. Customers/accountants cannot approve.
4. Approval revalidates current DB role, customer/billing state, original plan, target active monthly plan, absence of an existing scheduled change, and current next-cycle price. The screen shows the actual approval quote and rejects stale price/date confirmations.
5. Approval uses existing `schedulePlan`/`customer_plan_history`. Start is the **first day of the month after approval**; late reviews never backdate changes. Existing invoice/cycle snapshots stay unchanged. Future prices still follow normal date-effective price policy.
6. Rejection leaves the plan unchanged and records the explanation. Concurrent identical reviews cannot schedule twice; conflicting reviews fail. Review, scheduling and audit commit transactionally. Approval SMS follows existing optional automatic/event switches; reviewing does not force paid messages.

Accounts needing review, inactive/future-start billing, quarterly/yearly plans, missing recorded prices, existing scheduled changes and stale original plans cannot bypass these checks. Resolve in Client Billing or reject with an explanation. Manager history currently caps at 500 requests.

## Schema, checks and limits

Reusable `server/migrations/customerPortal.js` is included in setup/tests and applied directly locally. It creates `customer_portal_accounts`, private `customer_activation_codes` and `customer_plan_requests` with foreign keys and uniqueness/rate indexes. Repeat application was verified. Before/after snapshots confirmed existing users, customers, subscriptions, plan history, bills, ledger, gateway, fuel and SMS rows unchanged. No real account was activated, password changed, plan switched, bill/payment created or SMS sent. No one-off runner remains.

The combined suite passed **108 tests**, including **15 portal cases**: registered-phone-only/generic OTP requests, private code storage, expiry/attempts/resends, setup replay, scrypt, username collisions, login lockout, phone/status/role revocation, staff credential compatibility, full activation HTTP/JWT flow, scoped accounts/latest-five ledger history, staff API isolation, request concurrency, manager-only approval/rejection, stale price/date/state safeguards and late approvals. Tests use synthetic credentials and mocked SMS/Paystack in a disposable MySQL database.

Run `npm run test:billing` in `server/`; focused cases: `node --test --test-name-pattern=^portal: tests/billing.test.cjs`. Client checks: `node scripts/check-customer-portal-ui.cjs`, `node scripts/check-payments-ui.cjs`, `node scripts/check-inline-navigation.cjs` and focused ESLint.

Server syntax (43 files), focused lint and render/navigation checks passed. No production build, live provider request or paid SMS was run. Real phone delivery, full browser/mobile activation, approval interactions and print dialogs remain unverified. Protect/back up authentication/account records and agree retention for expired challenges/history. Harden remaining legacy staff authentication/security before production use.
