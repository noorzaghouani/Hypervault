'use strict';

const PORT = process.env.PORT || 443;
const { hostname: APP_HOST, origin: APP_URL } = new URL(`https://${process.env.APP_HOST || 'localhost'}:${PORT}`);

const ALLOWED_ORIGINS = [APP_URL];
if (process.argv.includes('--development')) ALLOWED_ORIGINS.push(`https://${APP_HOST}:5173`);

module.exports = { ALLOWED_ORIGINS, APP_HOST, APP_URL, PORT };
