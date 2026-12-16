'use strict';
require('dotenv').config({ quiet: true });

const https        = require('https');
const path         = require('path');
const fs           = require('fs');
const app          = require('./app');
const { APP_HOST, APP_URL, PORT } = require('./config/origins');
const { MINUTE }   = require('./config/security');
const tls          = require('./config/tls');
const pool         = require('./config/db');
const SessionModel = require('./models/sessionModel');
const UserModel    = require('./models/userModel');
const AccountService = require('./services/accountService');
const Antivirus      = require('./services/antivirus');
const CryptoService  = require('./services/cryptoService');
const { reportError } = require('./services/logFiles');

const CERTS = path.join(__dirname, '..', 'certs');

const stop = (message) => {
    console.error(`❌ ${message}`);
    process.exit(1);
};

try {
    CryptoService.checkKeys();
} catch (err) {
    stop(err.message);
}
if (fs.existsSync(path.join(__dirname, '..', '.env.next'))) {
    stop('A change of keys was interrupted. Finish it with: node scripts/rotate-keys.js');
}

let credentials;
try {
    credentials = {
        key : fs.readFileSync(path.join(CERTS, 'key.pem')),
        cert: fs.readFileSync(path.join(CERTS, 'cert.pem'))
    };
} catch {
    stop('certs/key.pem and certs/cert.pem are required: HyperVault only runs over HTTPS. Create them with: npm run setup');
}

const server = https.createServer({ ...credentials, ...tls }, app);

const NOT_HERE = `${APP_HOST} does not lead to this computer. Add "127.0.0.1 ${APP_HOST}" to the hosts file, or change APP_HOST in .env.`;
const PROBLEMS = {
    EADDRINUSE   : `Port ${PORT} is already in use: HyperVault may be running already. Otherwise choose another PORT in .env, such as 3000.`,
    EACCES       : `Port ${PORT} is reserved or needs administrator rights. Choose another PORT in .env, such as 3000.`,
    EADDRNOTAVAIL: NOT_HERE,
    ENOTFOUND    : NOT_HERE
};
server.on('error', (err) => stop(PROBLEMS[err.code] ?? err.message));

server.listen({ host: APP_HOST, port: PORT }, async () => {
    console.log(`\n🛡️  HyperVault → ${APP_URL}\n`);
    try {
        await pool.query('SELECT (SELECT COUNT(seal) FROM users), (SELECT COUNT(hmac) FROM audit_logs), (SELECT COUNT(last_seen_at) FROM sessions)');
        console.log('✅ MySQL connected.');
        console.log(Antivirus.isConfigured() ? '✅ Files are scanned by ClamAV.' : '➖ No antivirus connected: files are inspected, not scanned.');

        const tampered = (await UserModel.findAll()).filter(user => !AccountService.isIntact(user));
        if (tampered.length > 0) {
            console.error(`❌ Modified outside HyperVault, and blocked: ${tampered.map(({ username }) => username).join(', ')}. See: node scripts/repair.js`);
        }
    } catch (err) {
        if (['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_TABLEACCESS_DENIED_ERROR'].includes(err.code)) {
            stop('The database must be updated first. Run: node scripts/migrate.js');
        }
        console.error('❌ MySQL failed:', err.message);
    }
});

setInterval(() => SessionModel.removeExpired().catch(err => reportError('Expired sessions', err)), 60 * MINUTE).unref();
