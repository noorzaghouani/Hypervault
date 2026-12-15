'use strict';
// Loaded before the application: a throw-away database, storage folder and set of keys.
// The .env file, the real database and the real documents are never used.
const crypto = require('node:crypto');
const fs     = require('node:fs');
const os     = require('node:os');
const path   = require('node:path');

const key = (bytes) => crypto.randomBytes(bytes).toString('hex');

Object.assign(process.env, {
    NODE_ENV   : 'test',
    APP_HOST   : 'localhost',
    PORT       : '443',
    DB_NAME    : 'hypervault_test',
    DB_USER    : 'hypervault_test',
    DB_PASSWORD: key(16),
    JWT_SECRET : key(64),
    AES_KEY    : key(32),
    HMAC_KEY   : key(32),
    STORAGE_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'hypervault-test-'))
});

process.on('exit', () => {
    // Windows may hold the folder for a moment (antivirus): not a reason to fail the tests
    try { fs.rmSync(process.env.STORAGE_DIR, { recursive: true, force: true, maxRetries: 5 }); } catch {}
});
