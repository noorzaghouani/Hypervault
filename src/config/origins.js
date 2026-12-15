'use strict';

// The only address of the application. A passkey works nowhere else than on the address where it
// was registered, so the pages opened from another one move here (see src/app.js). HTTPS only.
// 443 is the port of every https:// address: browsers do not show it.
const PORT = process.env.PORT || 443;
const { hostname: APP_HOST, origin: APP_URL } = new URL(`https://${process.env.APP_HOST || 'localhost'}:${PORT}`);

// Allowed to call the API and to use passkeys: the application and its Vite dev server
const ALLOWED_ORIGINS = [APP_URL, `https://${APP_HOST}:5173`];

module.exports = { ALLOWED_ORIGINS, APP_HOST, APP_URL, PORT };
