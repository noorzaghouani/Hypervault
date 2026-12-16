'use strict';
const fs    = require('fs');
const path  = require('path');
const mysql = require('mysql2/promise');
const { askPassword } = require('./prompt');

const SCHEMA_FILE = path.join(__dirname, '..', '..', 'database', 'schema.sql');

const GRANTS = {
    users               : 'SELECT, INSERT, UPDATE',
    sessions            : 'SELECT, INSERT, UPDATE, DELETE',
    webauthn_credentials: 'SELECT, INSERT, UPDATE, DELETE',
    recovery_codes      : 'SELECT, INSERT, UPDATE, DELETE',
    documents           : 'SELECT, INSERT, UPDATE, DELETE',
    document_recipients : 'SELECT, INSERT, DELETE',
    audit_logs          : 'SELECT, INSERT'
};

const accountHost = () => process.env.DB_ACCOUNT_HOST || 'localhost';
const accountOf   = (user) => `${mysql.escape(user)}@${mysql.escape(accountHost())}`;

const adminAccount = () => ({
    host    : process.env.DB_HOST || 'localhost',
    user    : process.env.DB_ADMIN_USER || 'root',
    password: process.env.DB_ADMIN_PASSWORD || ''
});

const connectAsAdmin = async (database) => {
    const connect = () => mysql.createConnection({ ...adminAccount(), database, multipleStatements: true });
    try {
        return await connect();
    } catch (err) {
        if (err.code !== 'ER_ACCESS_DENIED_ERROR') throw err;
        if (process.env.DB_ADMIN_PASSWORD) throw new Error(`MySQL refuses the password of its administrator "${adminAccount().user}".`);
        process.env.DB_ADMIN_PASSWORD = await askPassword(`Password of the MySQL administrator "${adminAccount().user}": `);
        return connectAsAdmin(database);
    }
};

const createDatabase = async (admin, name) => {
    await admin.query(`CREATE DATABASE IF NOT EXISTS ${mysql.escapeId(name)} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`);
    await admin.query(`USE ${mysql.escapeId(name)}`);
    await admin.query(fs.readFileSync(SCHEMA_FILE, 'utf8'));
};

const accountExists = async (admin, user) => {
    const [rows] = await admin.query('SELECT 1 FROM mysql.user WHERE User = ? AND Host = ?', [user, accountHost()]);
    return rows.length > 0;
};

const ensureDedicated = async (admin, database, user) => {
    const account = accountOf(user);
    const [[elsewhere]] = await admin.query(`
        SELECT 'every database' AS place FROM information_schema.USER_PRIVILEGES WHERE GRANTEE = ? AND PRIVILEGE_TYPE <> 'USAGE'
        UNION SELECT TABLE_SCHEMA FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE = ? AND TABLE_SCHEMA <> ?
        UNION SELECT TABLE_SCHEMA FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE = ? AND TABLE_SCHEMA <> ?
            AND TABLE_SCHEMA IN (SELECT SCHEMA_NAME FROM information_schema.SCHEMATA)`, [account, account, database, account, database]);
    if (elsewhere) {
        throw new Error(`The MySQL account "${user}" also has rights on ${elsewhere.place}: it was left as it is. Give this copy of HyperVault an account of its own: add DB_APP_USER=another_name to .env, then run node scripts/create-db-user.js`);
    }
};

const grantAccess = async (admin, database, user) => {
    await ensureDedicated(admin, database, user);
    await admin.query(`REVOKE ALL PRIVILEGES, GRANT OPTION FROM ${accountOf(user)}`);
    for (const [table, privileges] of Object.entries(GRANTS)) {
        await admin.query(`GRANT ${privileges} ON ${mysql.escapeId(database)}.${mysql.escapeId(table)} TO ${accountOf(user)}`);
    }
};

const createAccount = async (admin, database, user, password) => {
    await ensureDedicated(admin, database, user);
    const identity = `${accountOf(user)} IDENTIFIED BY ${mysql.escape(password)}`;
    await admin.query(`CREATE USER IF NOT EXISTS ${identity}`);
    await admin.query(`ALTER USER ${identity}`);
    await grantAccess(admin, database, user);
};

module.exports = { accountExists, accountOf, adminAccount, connectAsAdmin, createAccount, createDatabase, ensureDedicated, grantAccess };
