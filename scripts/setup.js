'use strict';
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const mysql  = require('mysql2/promise');
const { createCertificate } = require('./lib/certificate');
const { accountExists, connectAsAdmin, createDatabase } = require('./lib/database');
const { ENV_FILE, loadEnv, run, saveToEnv } = require('./lib/env');
const { isOpenToOthers, keepPrivate } = require('./lib/rights');
const createDbUser = require('./create-db-user');
const seed         = require('./seed');

const ROOT  = path.join(__dirname, '..');
const CERTS = path.join(ROOT, 'certs');

const ensureEnv = () => {
    if (fs.existsSync(ENV_FILE)) return console.log('➖ .env already exists');

    const key = (bytes) => crypto.randomBytes(bytes).toString('hex');
    fs.copyFileSync(path.join(ROOT, '.env.example'), ENV_FILE);
    saveToEnv({ JWT_SECRET: key(64), AES_KEY: key(32), HMAC_KEY: key(32) });
    console.log('✅ .env created with new keys. Keep a copy in a safe place: without it, the documents cannot be read.');
};

const ensureCertificate = () => {
    const exists = fs.existsSync(path.join(CERTS, 'key.pem')) && fs.existsSync(path.join(CERTS, 'cert.pem'));
    if (exists && !process.argv.includes('--new-certificate')) return console.log('➖ certs/ already contains a certificate');

    createCertificate(CERTS);
    console.log('✅ HTTPS certificate created in certs/. The README explains how to make the browser trust it.');
};

const checkKeys = async (admin, name) => {
    const [[user]] = await admin.query(`SELECT id, private_key_enc FROM ${mysql.escapeId(name)}.users LIMIT 1`);
    const AccountService = require('../src/services/accountService');
    try {
        if (user) AccountService.privateKeyOf(user);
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

    const name  = process.env.DB_APP_USER || 'hypervault_app';
    const admin = await connectAsAdmin();
    const taken = await accountExists(admin, name).finally(() => admin.end());
    if (taken) {
        throw new Error(`The MySQL account "${name}" already exists. To use it here: node scripts/create-db-user.js, then npm run setup. If another copy of HyperVault uses it, first choose another name with DB_APP_USER in .env.`);
    }
    await createDbUser();
};

const ensurePrivate = () => {
    if (!isOpenToOthers(ROOT)) return console.log('➖ The folder is already closed to the other accounts of this computer');
    keepPrivate(ROOT);
    console.log('✅ Folder closed to the other accounts of this computer');
};

run(async () => {
    ensureEnv();
    loadEnv();
    ensureCertificate();
    await ensureDatabase();
    await ensureAccount();
    await seed();
    ensurePrivate();
    console.log('\nReady. Build the interface once (npm run build), then start the server: npm start');
});
