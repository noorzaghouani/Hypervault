'use strict';
require('dotenv').config({ quiet: true });

const https        = require('https');
const path         = require('path');
const fs           = require('fs');
const app          = require('./app');
const { APP_HOST, APP_URL, PORT } = require('./config/origins');
const pool         = require('./config/db');
const SessionModel = require('./models/sessionModel');

const CERTS = path.join(__dirname, '..', 'certs');

const stop = (message) => {
    console.error(`❌ ${message}`);
    process.exit(1);
};

// ── HTTPS only ────────────────────────────────────────────────────────────────
let credentials;
try {
    credentials = {
        key : fs.readFileSync(path.join(CERTS, 'key.pem')),
        cert: fs.readFileSync(path.join(CERTS, 'cert.pem'))
    };
} catch {
    stop('certs/key.pem and certs/cert.pem are required: HyperVault only runs over HTTPS. Create them with: npm run setup');
}

const server = https.createServer(credentials, app);

const NOT_HERE = `${APP_HOST} does not lead to this computer. Add "127.0.0.1 ${APP_HOST}" to the hosts file, or change APP_HOST in .env.`;
const PROBLEMS = {
    EADDRINUSE   : `Port ${PORT} is already in use: HyperVault may be running already. Otherwise choose another PORT in .env, such as 3000.`,
    EACCES       : `Port ${PORT} is reserved or needs administrator rights. Choose another PORT in .env, such as 3000.`,
    EADDRNOTAVAIL: NOT_HERE,
    ENOTFOUND    : NOT_HERE
};
server.on('error', (err) => stop(PROBLEMS[err.code] ?? err.message));

// Only on the address of APP_HOST: not open to the network, and Apache (XAMPP) can keep the same port for the others
server.listen({ host: APP_HOST, port: PORT }, async () => {
    console.log(`\n🛡️  HyperVault → ${APP_URL}\n`);
    try {
        // The latest changes of database/schema.sql, and the rights on its tables
        await pool.query('SELECT must_change_password FROM users LIMIT 1');
        await pool.query('SELECT code_hash FROM recovery_codes LIMIT 1');
        console.log('✅ MySQL connected.\n');
        const purged = await SessionModel.cleanupExpired();
        if (purged > 0) console.log(`🧹 Purged ${purged} expired session(s).\n`);
    } catch (err) {
        if (['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_TABLEACCESS_DENIED_ERROR'].includes(err.code)) {
            stop('The database must be updated first. Run: node scripts/migrate.js');
        }
        console.error('❌ MySQL failed:', err.message);
    }
});
