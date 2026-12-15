'use strict';

// Browser origins allowed to call the API and to use passkeys. HTTPS only.
const ALLOWED_ORIGINS = [
    'https://hypervault.com:3000',
    'https://hypervault.com',
    'https://localhost:3000',
    'https://localhost:5173'   // Vite dev server
];

module.exports = { ALLOWED_ORIGINS };
