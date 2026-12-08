# RytClean Client

Customer and staff web portal for RytClean waste management. Built with React, Vite and MUI.

## Commands

```bash
cd client
npm install
npm start
```

Build:

```bash
npm run build
```

Lint/format:

```bash
npm run lint:fix
npm run prettier
```

## Portal entry points

- `/login`: sign in to a customer or staff workspace.
- `/customer/activate`: verify your registered phone and set a customer password.
- `/pay`: pay for waste collection using a customer ID.
- Signed-in users are directed to their workspace.
- Auth check endpoint: `GET /api/login/isUserAuth`
- Permissions endpoint: `GET /api/login/my-permissions`

## Notes

- Keep the public metadata in `client/index.html` and the shared copy in `client/src/constants/branding.js` aligned.
- Keep shared building blocks in `client/src/ui-component` and `client/src/utils`.
