'use strict';
const { connectAsAdmin } = require('./lib/database');
const { loadEnv, run }   = require('./lib/env');

loadEnv();
const pool            = require('../src/config/db');
const DocumentModel   = require('../src/models/documentModel');
const RecoveryCodeModel = require('../src/models/recoveryCodeModel');
const SessionModel    = require('../src/models/sessionModel');
const transaction     = require('../src/models/transaction');
const UserModel       = require('../src/models/userModel');
const WebAuthnModel   = require('../src/models/webAuthnModel');
const AccountService  = require('../src/services/accountService');
const AuditService    = require('../src/services/auditService');
const CryptoService   = require('../src/services/cryptoService');
const DocumentService = require('../src/services/documentService');
const { rechainTrail } = require('./lib/rewrite');

const YES = process.argv.includes('--yes');

const TRAIL = {
    changed: '❌ Audit trail: entries were changed, added or removed in the database',
    erased : '❌ Audit trail: entries were erased from the database. Compare it with the copy in the folder of the logs',
    late   : '⚠️  Audit trail: the copy outside the database is not up to date (it catches up with the next entry)',
    null   : '✅ Audit trail: intact'
};

const show = async () => {
    const tampered = (await UserModel.findAll()).filter(user => !AccountService.isIntact(user));
    if (tampered.length === 0) console.log('✅ Accounts: intact');
    for (const { username } of tampered) console.log(`❌ Account modified: ${username}. To look at it: node scripts/repair.js account ${username}`);

    const { documents } = await DocumentService.verify(await DocumentModel.findAll());
    console.log(documents === 0 ? '✅ Documents: intact' : `❌ Documents modified: ${documents}. A super_admin can delete them, or restore a backup`);

    const trail = await AuditService.verify();
    console.log(TRAIL[trail]);
    if (['changed', 'erased'].includes(trail)) console.log('   To accept it as it is: node scripts/repair.js audit --yes');
};

const hasUsableKeys = (user) => {
    try {
        return CryptoService.verifySignature('test', CryptoService.signDocument('test', AccountService.privateKeyOf(user)), user.public_key);
    } catch {
        return false;
    }
};

const repairAccount = async (username) => {
    const user = await UserModel.findByIdentifier(username ?? '');
    if (!user) throw new Error(username ? `User "${username}" not found.` : 'Which user? Usage: node scripts/repair.js account <username>');

    console.log(`${AccountService.isIntact(user) ? 'This account matches its seal' : 'This account does NOT match its seal'}. In the database, it is now:
  name    ${user.username}
  email   ${user.email}
  role    ${user.role}
  status  ${user.is_active ? 'active' : 'disabled'}`);
    if (!YES) return console.log(`\nNothing has been changed. If this is right: node scripts/repair.js account ${user.username} --yes`);

    const keys = hasUsableKeys(user) ? null : await CryptoService.newSigningKeys();
    const tempPassword = await transaction(async (connection) => {
        await UserModel.lock(connection, user.id);
        await WebAuthnModel.deleteByUserId(connection, user.id);
        await RecoveryCodeModel.deleteByUserId(connection, user.id);
        await SessionModel.close(user.id, connection);
        if (keys) await AccountService.setKeys(connection, user.id, keys.publicKey, keys.privateKey);
        const password = await AccountService.giveTempPassword(connection, user.id);
        await AccountService.seal(connection, user.id);
        return password;
    });
    await AuditService.log({ action: 'ACCOUNT_REPAIRED', details: { targetId: user.id, targetUsername: user.username } });

    console.log(`\n✅ Account sealed again. Temporary password of ${user.username}, valid for 72 hours: ${tempPassword}`);
    if (keys) console.log('⚠️  Its signing keys had been changed too, so it has new ones: the documents it signed show an invalid signature until they are saved again.');
};

const acceptTrail = async () => {
    const problem = await AuditService.verify();
    console.log(TRAIL[problem]);
    if (!['changed', 'erased'].includes(problem)) return;
    if (!YES) return console.log('\nNothing has been changed. To accept the trail as it is now: node scripts/repair.js audit --yes');

    const db = await connectAsAdmin(process.env.DB_NAME || 'hypervault_db');
    try {
        await db.beginTransaction();
        const total = await rechainTrail(db);
        await db.commit();
        await AuditService.startNewCopy();
        await AuditService.log({ action: 'AUDIT_TRAIL_ACCEPTED', details: { problem } });
        console.log(`✅ ${total} entries sealed as they are. The former copy was kept under another name in the folder of the logs.`);
    } finally {
        await db.end();
    }
};

run(async () => {
    const [what, username] = process.argv.slice(2).filter(argument => !argument.startsWith('--'));
    try {
        if (what === 'account')    await repairAccount(username);
        else if (what === 'audit') await acceptTrail();
        else await show();
    } finally {
        await pool.end();
    }
});
