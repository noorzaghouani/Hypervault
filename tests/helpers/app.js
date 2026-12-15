'use strict';
require('./environment');
const http = require('node:http');
const { accountOf, connectAsAdmin, createAccount, createDatabase } = require('../../scripts/lib/database');
const app            = require('../../src/app');
const pool           = require('../../src/config/db');
const AccountService = require('../../src/services/accountService');
const Client         = require('./client');

const { DB_NAME, DB_USER, DB_PASSWORD, STORAGE_DIR } = process.env;
const PASSWORD = 'Correct-Horse-42!';
const ROLES    = { alice: 'super_admin', harry: 'hr_manager', emma: 'employee', oscar: 'employee' };

const removeEverything = async (db) => {
    await db.query(`DROP DATABASE IF EXISTS ${DB_NAME}`);
    await db.query(`DROP USER IF EXISTS ${accountOf(DB_USER)}`);
};

// Runs the real application on an empty database, with its restricted MySQL account.
// Users: alice (super_admin), harry (hr_manager), emma and oscar (employees).
const startApp = async () => {
    const db = await connectAsAdmin();
    await removeEverything(db);
    await createDatabase(db, DB_NAME);
    await createAccount(db, DB_NAME, DB_USER, DB_PASSWORD);

    const users = {};
    for (const [username, role] of Object.entries(ROLES)) {
        const id = await AccountService.create({ username, email: `${username}@example.test`, role, password: PASSWORD });
        users[username] = { id, username, role, password: PASSWORD };
    }
    await db.query('UPDATE users SET must_change_password = 0');   // they chose this password themselves

    app.set('trust proxy', 1);   // each test client announces its own IP address
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, 'localhost', resolve));
    const url = `http://localhost:${server.address().port}`;

    return {
        users,
        db,   // MySQL administrator: to check the stored data, or to tamper with it
        visitor: () => new Client(url),
        login  : async (username) => {
            const client = new Client(url);
            const { status } = await client.login(users[username]);
            if (status !== 200) throw new Error(`${username} could not log in (${status})`);
            return client;
        },
        // Entries of the audit trail for an action, latest first
        audit: async (action) => {
            const [rows] = await db.query('SELECT * FROM audit_logs WHERE action = ? ORDER BY id DESC', [action]);
            return rows.map(row => ({ ...row, details: JSON.parse(row.details) }));
        },
        stop: async () => {
            server.closeAllConnections();
            server.close();
            await pool.end();
            await removeEverything(db);
            await db.end();
        }
    };
};

module.exports = { PASSWORD, STORAGE_DIR, startApp };
