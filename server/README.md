# RytClean Server

Express and MySQL API for RytClean customer accounts, waste collection routes, fleet operations, billing and payments.

## Commands

```bash
cd server
npm install
npm run devStart
```

Initialize database schema:

```bash
node setup_db.js
```

Setup creates the schema, required configuration defaults, and the bootstrap administrator. It does not seed sample customers, zones, plans, drivers, or pickups, or remove records from an existing database.

## Environment

Copy `server/.env.example` to `server/.env` and set values.

## Authentication endpoints

- `POST /api/login`
- `GET /api/login/isUserAuth`
- `GET /api/login/my-permissions`
- `POST /api/login/change-required-password`

### One-time password change

Apply `server/migrations/requiredPasswordChange.js` before deploying the client and API together. Existing staff and linked customer accounts sign in with their current password once, then choose a different 6–128 character password before receiving a full session. No specific mix of characters is required. New staff accounts also start with a temporary password. New customer activations already choose a permanent password. The migration does not replace old credentials or mark completed accounts again on repeat runs.

Set a strong `JWT_SECRET` on the deployed API. This rollout invalidates older session tokens, so currently signed-in users will need to sign in again. Password-change tokens are short-lived and cannot access protected APIs. Keep authentication on HTTPS.

## Default admin

- Username: `admin`
- Password: `admin123`

Change it after first login.
