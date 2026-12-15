'use strict';
// Everything that needs the MySQL administrator, shared by the scripts and the tests
const fs    = require('fs');
const path  = require('path');
const mysql = require('mysql2/promise');

const SCHEMA_FILE = path.join(__dirname, '..', '..', 'database', 'schema.sql');

// Least privilege: the application cannot change the structure, delete a user, or rewrite its own audit trail
const GRANTS = {
    users               : 'SELECT, INSERT, UPDATE',
    sessions            : 'SELECT, INSERT, UPDATE, DELETE',
    webauthn_credentials: 'SELECT, INSERT, UPDATE, DELETE',
    recovery_codes      : 'SELECT, INSERT, UPDATE, DELETE',
    documents           : 'SELECT, INSERT, UPDATE, DELETE',
    document_recipients : 'SELECT, INSERT, DELETE',
    audit_logs          : 'SELECT, INSERT'
};

const accountOf = (user) => `${mysql.escape(user)}@'localhost'`;   // usable from this machine only

// root without a password by default (XAMPP); otherwise set DB_ADMIN_USER and DB_ADMIN_PASSWORD
const connectAsAdmin = (database) => mysql.createConnection({
    host    : process.env.DB_HOST || 'localhost',
    user    : process.env.DB_ADMIN_USER || 'root',
    password: process.env.DB_ADMIN_PASSWORD || '',
    database,
    multipleStatements: true
});

// Creates the database with all its tables, then selects it
const createDatabase = async (admin, name) => {
    await admin.query(`CREATE DATABASE IF NOT EXISTS ${mysql.escapeId(name)} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`);
    await admin.query(`USE ${mysql.escapeId(name)}`);
    await admin.query(fs.readFileSync(SCHEMA_FILE, 'utf8'));
};

const accountExists = async (admin, user) => {
    const [rows] = await admin.query("SELECT 1 FROM mysql.user WHERE User = ? AND Host = 'localhost'", [user]);
    return rows.length > 0;
};

// Gives the account exactly the rights above, and nothing else
const grantAccess = async (admin, database, user) => {
    await admin.query(`REVOKE ALL PRIVILEGES, GRANT OPTION FROM ${accountOf(user)}`);
    for (const [table, privileges] of Object.entries(GRANTS)) {
        await admin.query(`GRANT ${privileges} ON ${mysql.escapeId(database)}.${mysql.escapeId(table)} TO ${accountOf(user)}`);
    }
};

// Creates the restricted account of the application, or gives it a new password
const createAccount = async (admin, database, user, password) => {
    const identity = `${accountOf(user)} IDENTIFIED BY ${mysql.escape(password)}`;
    await admin.query(`CREATE USER IF NOT EXISTS ${identity}`);
    await admin.query(`ALTER USER ${identity}`);
    await grantAccess(admin, database, user);
};

module.exports = { accountExists, accountOf, connectAsAdmin, createAccount, createDatabase, grantAccess };
