'use strict';
/**
 * Creates the restricted MySQL account used by HyperVault and saves it in .env:
 *
 *     node scripts/create-db-user.js
 *
 * Running it again gives the account a new password. The MySQL administrator defaults to root
 * without a password (XAMPP); otherwise set DB_ADMIN_USER and DB_ADMIN_PASSWORD for this command.
 */
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const mysql  = require('mysql2/promise');

const ENV_FILE = path.join(__dirname, '..', '.env');
require('dotenv').config({ path: ENV_FILE, quiet: true });

const HOST     = process.env.DB_HOST || 'localhost';
const DATABASE = process.env.DB_NAME || 'hypervault_db';
const APP_USER = process.env.DB_APP_USER || 'hypervault_app';

// Least privilege: the app cannot change the schema, delete a user, or rewrite its own audit trail
const GRANTS = {
    users               : 'SELECT, INSERT, UPDATE',
    sessions            : 'SELECT, INSERT, UPDATE, DELETE',
    documents           : 'SELECT, INSERT, UPDATE, DELETE',
    webauthn_credentials: 'SELECT, INSERT, UPDATE, DELETE',
    audit_logs          : 'SELECT, INSERT'
};

const saveToEnv = (values) => {
    let text = fs.readFileSync(ENV_FILE, 'utf8');
    for (const [key, value] of Object.entries(values)) {
        const line = new RegExp(`^${key}=[^\\r\\n]*`, 'm');
        text = line.test(text) ? text.replace(line, `${key}=${value}`) : `${text.trimEnd()}\n${key}=${value}\n`;
    }
    fs.writeFileSync(ENV_FILE, text);
};

const main = async () => {
    if (!fs.existsSync(ENV_FILE)) throw new Error('.env not found. Copy .env.example to .env first.');

    const password = crypto.randomBytes(24).toString('base64url');
    const account  = `${mysql.escape(APP_USER)}@'localhost'`;   // usable from this machine only
    const identity = `IDENTIFIED BY ${mysql.escape(password)}`;

    const admin = await mysql.createConnection({
        host    : HOST,
        user    : process.env.DB_ADMIN_USER || 'root',
        password: process.env.DB_ADMIN_PASSWORD || ''
    });
    try {
        await admin.query(`CREATE USER IF NOT EXISTS ${account} ${identity}`);
        await admin.query(`ALTER USER ${account} ${identity}`);   // new password if the account already existed
        await admin.query(`REVOKE ALL PRIVILEGES, GRANT OPTION FROM ${account}`);
        for (const [table, privileges] of Object.entries(GRANTS)) {
            await admin.query(`GRANT ${privileges} ON ${mysql.escapeId(DATABASE)}.${mysql.escapeId(table)} TO ${account}`);
        }
    } finally {
        await admin.end();
    }

    // Make sure the account works before .env points to it
    const app = await mysql.createConnection({ host: HOST, user: APP_USER, password, database: DATABASE });
    await app.query('SELECT 1 FROM users LIMIT 1');
    await app.end();

    saveToEnv({ DB_USER: APP_USER, DB_PASSWORD: password });
    console.log(`✅ MySQL account "${APP_USER}" is ready and saved in .env. Restart the server.`);
};

main().catch((err) => {
    console.error(`❌ ${err.message}`);
    process.exitCode = 1;
});
