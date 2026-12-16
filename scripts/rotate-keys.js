'use strict';
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const { connectAsAdmin } = require('./lib/database');
const { ENV_FILE, ensureStopped, loadEnv, run, withValues } = require('./lib/env');

loadEnv();
const pool            = require('../src/config/db');
const DocumentModel   = require('../src/models/documentModel');
const UserModel       = require('../src/models/userModel');
const AccountService  = require('../src/services/accountService');
const AuditService    = require('../src/services/auditService');
const DocumentService = require('../src/services/documentService');
const { backup }      = require('./lib/backup');
const { rechainTrail, rewriteVault } = require('./lib/rewrite');

const NEXT_FILE = `${ENV_FILE}.next`;
const ALL       = process.argv.includes('--all');

const using = async (keys, work) => {
    const current = Object.fromEntries(Object.keys(keys).map(name => [name, process.env[name]]));
    Object.assign(process.env, keys);
    try { return await work(); } finally { Object.assign(process.env, current); }
};

const keysIn = (file) => {
    const { JWT_SECRET, AES_KEY, AES_KEY_ID = '1', HMAC_KEY } = require('dotenv').parse(fs.readFileSync(file));
    return { JWT_SECRET, AES_KEY, AES_KEY_ID, HMAC_KEY };
};

const finishFormer = async () => {
    if (!fs.existsSync(NEXT_FILE)) return false;
    const [user]  = await UserModel.findAll();
    const applied = await using(keysIn(NEXT_FILE), () => { try { return Boolean(AccountService.privateKeyOf(user)); } catch { return false; } });
    if (applied) fs.renameSync(NEXT_FILE, ENV_FILE);
    else fs.rmSync(NEXT_FILE);
    console.log(applied ? '✅ The last change of keys had been interrupted. It is now finished.' : '➖ The last change of keys had been interrupted before changing anything.');
    return true;
};

const ensureIntact = async () => {
    const tampered = (await UserModel.findAll()).filter(user => !AccountService.isIntact(user)).length;
    const trail    = await AuditService.verify();
    if (tampered > 0 || ['changed', 'erased'].includes(trail)) throw new Error('Something was modified outside HyperVault. First see: node scripts/repair.js');
    return (await DocumentService.verify(await DocumentModel.findAll())).documents;
};

const rotate = async () => {
    const db = await connectAsAdmin(process.env.DB_NAME || 'hypervault_db');
    try {
        await ensureStopped();
        if (await finishFormer()) return;

        const blocked = await ensureIntact(), users = await UserModel.findAll(), documents = (await DocumentModel.findAll()).length;
        if (!process.argv.includes('--yes')) {
            console.log(`This will replace ${ALL ? 'every key' : 'the AES key and the JWT key'} of .env:
  - ${documents - blocked} document(s) encrypted and signed again${blocked > 0 ? `, ${blocked} blocked one(s) lost for good: delete or restore them first` : ''}
  - everyone has to log in again${ALL ? '\n  - the recovery codes of everyone stop working: each user creates new ones' : ''}

Nothing has been changed. To apply: node scripts/rotate-keys.js ${ALL ? '--all ' : ''}--yes`);
            return;
        }

        const former = keysIn(ENV_FILE), hex = (bytes) => crypto.randomBytes(bytes).toString('hex');
        if (Object.entries(former).some(([name, value]) => value !== (process.env[name] ?? '1'))) throw new Error('This terminal has other keys than .env. Open a new one, then try again.');
        const next   = { ...former, JWT_SECRET: hex(64), AES_KEY: hex(32), AES_KEY_ID: String(Number(former.AES_KEY_ID) % 255 + 1), ...(ALL && { HMAC_KEY: hex(32) }) };
        if (!process.argv.includes('--no-backup')) {
            const folder = await backup(db, process.env.DB_NAME || 'hypervault_db');
            fs.copyFileSync(ENV_FILE, path.join(folder, '.env'));
            console.log(`✅ Backup in ${folder}, with the former .env: move them to a safe place, or delete them when they are no longer useful.`);
        }
        fs.writeFileSync(NEXT_FILE, withValues(fs.readFileSync(ENV_FILE, 'utf8'), next), { mode: 0o600 });

        const { written } = await using(next, () => rewriteVault(db, {
            users,
            keysOf: (user) => using(former, () => ({ publicKey: user.public_key, privateKey: AccountService.privateKeyOf(user) })),
            open  : (doc) => using(former, async () => {
                const metadata = DocumentService.openMetadata(doc);
                const file     = metadata && DocumentService.isSignatureValid(doc, metadata) ? await DocumentService.openFile(doc, metadata) : null;
                return file && { metadata, file };
            }),
            also: async () => {
                await db.query('DELETE FROM sessions');
                if (!ALL) return;
                await db.query('DELETE FROM recovery_codes');
                await rechainTrail(db);
            }
        }));
        fs.renameSync(NEXT_FILE, ENV_FILE);
        Object.assign(process.env, next);

        if (ALL) await AuditService.startNewCopy();
        await AuditService.log({ action: 'KEYS_REPLACED', details: { keys: ALL ? ['AES', 'JWT', 'HMAC'] : ['AES', 'JWT'], documents: written } });
        console.log(`✅ New keys in .env, ${written} document(s) written again. Make a new copy of .env in a safe place, then start the server: npm start`);
    } finally {
        await db.end();
        await pool.end();
    }
};

run(rotate);
