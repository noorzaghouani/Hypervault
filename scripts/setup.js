'use strict';
/**
 * Prepares HyperVault on a new computer:
 *
 *     npm run setup
 *
 *   1. .env           private configuration, with new random keys
 *   2. certs/         HTTPS certificate of this computer
 *   3. database       created from database/schema.sql
 *   4. MySQL account  with the only rights the application needs
 *   5. users          listed in seeds.config.json
 *
 * Whatever already exists is kept: it can be run again at any time.
 */
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const mysql  = require('mysql2/promise');
const { accountExists, connectAsAdmin, createDatabase } = require('./lib/database');
const { ENV_FILE, loadEnv, run, saveToEnv } = require('./lib/env');
const createDbUser  = require('./create-db-user');
const seed          = require('./seed');
const CryptoService = require('../src/services/cryptoService');

const ROOT  = path.join(__dirname, '..');
const CERTS = path.join(ROOT, 'certs');

const ensureEnv = () => {
    if (fs.existsSync(ENV_FILE)) return console.log('➖ .env already exists');

    const key = (bytes) => crypto.randomBytes(bytes).toString('hex');
    fs.copyFileSync(path.join(ROOT, '.env.example'), ENV_FILE);
    saveToEnv({ JWT_SECRET: key(64), AES_KEY: key(32), HMAC_KEY: key(32) });
    console.log('✅ .env created with new keys. Keep a copy in a safe place: without it, the documents cannot be read.');
};

// OpenSSL comes with XAMPP and Git on Windows, and with macOS and Linux
const findOpenssl = () => [
    'openssl',
    'C:\\xampp\\apache\\bin\\openssl.exe',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe'
].find(command => spawnSync(command, ['version']).status === 0);

const ensureCertificate = () => {
    if (fs.existsSync(path.join(CERTS, 'key.pem')) && fs.existsSync(path.join(CERTS, 'cert.pem'))) {
        return console.log('➖ certs/ already contains a certificate');
    }
    const openssl = findOpenssl();
    if (!openssl) throw new Error('OpenSSL not found. Install Git or XAMPP, or put your own certs/key.pem and certs/cert.pem.');

    fs.mkdirSync(CERTS, { recursive: true });
    const { status, stderr } = spawnSync(openssl, [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '365',
        '-config', path.join(__dirname, 'openssl.cnf'),
        '-keyout', path.join(CERTS, 'key.pem'), '-out', path.join(CERTS, 'cert.pem')
    ]);
    if (status !== 0) throw new Error(`The certificate could not be created. ${stderr}`);
    console.log('✅ HTTPS certificate created in certs/. The README explains how to make the browser trust it.');
};

// New keys with an old database (second copy of the project, lost .env…): its documents would be
// unreadable. Stop before changing anything.
const checkKeys = async (admin, name) => {
    const [[user]] = await admin.query(`SELECT private_key_enc FROM ${mysql.escapeId(name)}.users LIMIT 1`);
    try {
        if (user) CryptoService.decrypt(user.private_key_enc);
    } catch {
        throw new Error(`The keys in .env cannot read the existing database "${name}". Put back the .env that goes with it, or choose another DB_NAME in .env.`);
    }
};

const ensureDatabase = async () => {
    const name  = process.env.DB_NAME || 'hypervault_db';
    const admin = await connectAsAdmin();
    try {
        const [tables] = await admin.query('SELECT 1 FROM information_schema.tables WHERE table_schema = ? LIMIT 1', [name]);
        if (tables.length > 0) {
            await checkKeys(admin, name);
            return console.log(`➖ Database "${name}" already exists`);
        }
        await createDatabase(admin, name);
        console.log(`✅ Database "${name}" created`);
    } finally {
        await admin.end();
    }
};

const ensureAccount = async () => {
    const { DB_HOST: host, DB_USER: user, DB_PASSWORD: password, DB_NAME: database } = process.env;
    if (user && user !== 'root' && password) {
        const works = await mysql.createConnection({ host, user, password, database }).then(c => c.end()).then(() => true, () => false);
        if (works) return console.log(`➖ MySQL account "${user}" already works`);
    }

    // Taking over the account of another copy of the project would lock that copy out
    const name  = process.env.DB_APP_USER || 'hypervault_app';
    const admin = await connectAsAdmin();
    const taken = await accountExists(admin, name).finally(() => admin.end());
    if (taken) {
        throw new Error(`The MySQL account "${name}" already exists. To use it here: node scripts/create-db-user.js, then npm run setup. If another copy of HyperVault uses it, first choose another name with DB_APP_USER in .env.`);
    }
    await createDbUser();
};

run(async () => {
    ensureEnv();
    loadEnv();
    ensureCertificate();
    await ensureDatabase();
    await ensureAccount();
    await seed();
    console.log('\nReady. Build the interface once (npm run build), then start the server: npm start');
});
