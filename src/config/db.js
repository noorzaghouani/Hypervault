'use strict';
const mysql = require('mysql2/promise');

const { DB_USER, DB_PASSWORD, NODE_ENV } = process.env;

// The app must use its own restricted account, never the MySQL administrator
if (!DB_USER || DB_USER === 'root' || !DB_PASSWORD) {
    const message = 'MySQL is used as root or without a password. Create a restricted account with: node scripts/create-db-user.js';
    if (NODE_ENV === 'production') throw new Error(message);
    console.warn(`⚠️  ${message}`);
}

const pool = mysql.createPool({
    host:     process.env.DB_HOST || 'localhost',
    user:     DB_USER,
    password: DB_PASSWORD,
    database: process.env.DB_NAME || 'hypervault_db',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

// Same rules on every server: XAMPP would otherwise silently cut or replace invalid values
pool.on('connection', (connection) => {
    connection.query("SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION'");
});

module.exports = pool;
