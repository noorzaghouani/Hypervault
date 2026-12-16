'use strict';
const fs    = require('fs');
const mysql = require('mysql2/promise');

const { DB_HOST = 'localhost', DB_USER, DB_PASSWORD, DB_CA, NODE_ENV } = process.env;

if (!DB_USER || DB_USER === 'root' || !DB_PASSWORD) {
    const message = 'MySQL is used as root or without a password. Create a restricted account with: node scripts/create-db-user.js';
    if (NODE_ENV === 'production') throw new Error(message);
    console.warn(`⚠️  ${message}`);
}

if (!['localhost', '127.0.0.1', '::1'].includes(DB_HOST) && !DB_CA) {
    throw new Error('The database is on another computer: set DB_CA in .env to the certificate that signed its own.');
}

const pool = mysql.createPool({
    host:     DB_HOST,
    user:     DB_USER,
    password: DB_PASSWORD,
    database: process.env.DB_NAME || 'hypervault_db',
    ssl:      DB_CA ? { ca: fs.readFileSync(DB_CA), minVersion: 'TLSv1.2' } : undefined,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

pool.on('connection', (connection) => {
    connection.query("SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION'");
});

module.exports = pool;
