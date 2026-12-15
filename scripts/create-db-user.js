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
const mysql  = require('mysql2/promise');
const { connectAsAdmin, createAccount } = require('./lib/database');
const { ENV_FILE, loadEnv, run, saveToEnv } = require('./lib/env');

const createDbUser = async () => {
    if (!fs.existsSync(ENV_FILE)) throw new Error('.env not found. Run: npm run setup');
    loadEnv();

    const database = process.env.DB_NAME || 'hypervault_db';
    const user     = process.env.DB_APP_USER || 'hypervault_app';
    const password = crypto.randomBytes(24).toString('base64url');

    const admin = await connectAsAdmin();
    try {
        await createAccount(admin, database, user, password);
    } finally {
        await admin.end();
    }

    // Make sure the account works before .env points to it
    const app = await mysql.createConnection({ host: process.env.DB_HOST || 'localhost', user, password, database });
    await app.query('SELECT 1 FROM users LIMIT 1');
    await app.end();

    saveToEnv({ DB_USER: user, DB_PASSWORD: password });
    console.log(`✅ MySQL account "${user}" is ready and saved in .env.`);
};

module.exports = createDbUser;

if (require.main === module) run(createDbUser);
