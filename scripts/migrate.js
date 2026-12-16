'use strict';
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const { accountExists, adminAccount, connectAsAdmin, ensureDedicated, grantAccess } = require('./lib/database');
const { ensureStopped, loadEnv, run, saveToEnv } = require('./lib/env');

loadEnv();
const DATABASE = process.env.DB_NAME || 'hypervault_db';

const { TEMP_PASSWORD_MS } = require('../src/config/security');
const pool            = require('../src/config/db');
const AuditService    = require('../src/services/auditService');
const CryptoService   = require('../src/services/cryptoService');
const DocumentService = require('../src/services/documentService');
const FileStorage     = require('../src/services/fileStorage');
const { backup }      = require('./lib/backup');
const { rechainTrail, rewriteVault } = require('./lib/rewrite');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'database', 'schema.sql'), 'utf8');
const createTable = (name, as = name) => SCHEMA
    .match(new RegExp(`^CREATE TABLE ${name} \\([\\s\\S]*?^\\).*?;`, 'm'))[0]
    .replace(`CREATE TABLE ${name} `, `CREATE TABLE ${as} `);

const CHOSE_PASSWORD = `EXISTS (SELECT 1 FROM audit_logs c
    WHERE c.user_id = users.id AND c.action = 'PASSWORD_CHANGED' AND c.success = 1
    AND NOT EXISTS (SELECT 1 FROM audit_logs r WHERE r.id > c.id AND r.action = 'PASSWORD_RESET'
        AND JSON_VALID(r.details) AND JSON_UNQUOTE(JSON_EXTRACT(r.details, '$.targetUserId')) = users.id))`;

const formerOpen = (data, context) => {
    const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(process.env.AES_KEY, 'hex'), data.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(context, 'utf8'));
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]);
};

const openFormerDocument = async (doc) => {
    try {
        const metadata  = JSON.parse(formerOpen(Buffer.from(doc.metadata_enc, 'hex'), `document:${doc.id}:metadata`).toString('utf8'));
        const record    = DocumentService.recordOf(doc, metadata);
        const file      = formerOpen(await FileStorage.read(doc.storage_name), `document:${doc.id}:file:${doc.storage_name}`);
        const unchanged = CryptoService.verifyHMAC(`${record}.${doc.signature}`, doc.hmac)
            && crypto.verify('sha256', Buffer.from(record, 'utf8'), doc.signer_public_key, Buffer.from(doc.signature, 'base64'))
            && CryptoService.sha256(file) === metadata.sha256;
        return unchanged ? { metadata, file } : null;
    } catch {
        return null;
    }
};

const FORMER_KEYS = 'LENGTH(public_key) > 200';

const modernise = async (db) => {
    const [users] = await db.query(`SELECT id, username, must_change_password, password_hash FROM users WHERE ${FORMER_KEYS}`);
    const { written, blocked } = await rewriteVault(db, {
        users,
        keysOf: () => CryptoService.newSigningKeys(),
        open  : openFormerDocument,
        also  : () => db.query('UPDATE users SET password_expires_at = ? WHERE must_change_password = 1 AND id IN (?)',
            [new Date(Date.now() + TEMP_PASSWORD_MS).toISOString(), users.map(({ id }) => id)])
    });
    console.log(`   ${written} document(s) encrypted and signed again${blocked > 0 ? `, ${blocked} left as they are because they were already blocked` : ''}`);
    const old = users.filter(({ password_hash }) => !password_hash.startsWith('$argon2'));
    if (old.length > 0) console.log(`   A new password is needed for: ${old.map(({ username }) => username).join(', ')} (node scripts/repair.js account <username>)`);
};

const sealTrail = async (db) => rechainTrail(db, (row) => {
    let { details } = row;
    try {
        const parsed = JSON.parse(details);
        if (row.action === 'LOGIN_FAILED' && row.user_id === null && parsed?.identifier) details = JSON.stringify({ ...parsed, identifier: AuditService.unknownName(String(parsed.identifier)) });
    } catch {}
    return { ...row, details, logged_at: row.timestamp.toISOString() };
});

const STEPS = [
    {
        needed: async (one) => await one("SHOW COLUMNS FROM documents LIKE 'content_enc'")
            && `${(await one('SELECT COUNT(*) AS total FROM documents')).total}`,
        text: (total) => `Delete the ${total} text document(s) FOR GOOD and create the table for encrypted files`,
        sql : [
            'DROP TABLE IF EXISTS documents_new',
            createTable('documents', 'documents_new'),
            'DROP TABLE documents',
            'RENAME TABLE documents_new TO documents'
        ]
    },
    {
        needed: async (one) => (await one(`SELECT COUNT(*) AS total FROM audit_logs
            WHERE action LIKE 'DOCUMENT%' AND JSON_VALID(details) AND JSON_EXTRACT(details, '$.title') IS NOT NULL`)).total,
        text: (total) => `Remove the document titles still readable in ${total} audit log(s)`,
        sql : [`UPDATE audit_logs SET details = JSON_REMOVE(details, '$.title')
                WHERE action LIKE 'DOCUMENT%' AND JSON_VALID(details) AND JSON_EXTRACT(details, '$.title') IS NOT NULL`]
    },
    {
        needed: async (one) => (await one("SHOW COLUMNS FROM users LIKE 'role'")).Type.includes("'rh_manager'"),
        text: () => 'Rename the role rh_manager to hr_manager',
        sql : [
            "ALTER TABLE users MODIFY role ENUM('super_admin', 'rh_manager', 'hr_manager', 'employee') NOT NULL",
            "UPDATE users SET role = 'hr_manager' WHERE role = 'rh_manager'",
            "ALTER TABLE users MODIFY role ENUM('super_admin', 'hr_manager', 'employee') NOT NULL",
            `UPDATE audit_logs SET details = REPLACE(details, '"rh_manager"', '"hr_manager"') WHERE details LIKE '%"rh_manager"%'`
        ]
    },
    {
        needed: async (one) => !await one("SHOW TABLES LIKE 'recovery_codes'"),
        text: () => 'Create the table of the recovery codes (lost phone)',
        sql : [createTable('recovery_codes')]
    },
    {
        needed: async (one) => await one("SHOW COLUMNS FROM users LIKE 'totp_secret'"),
        text: () => 'Delete FOR GOOD the secrets of the former code-based 2FA, which the application no longer uses',
        sql : ['ALTER TABLE users DROP COLUMN totp_secret, DROP COLUMN totp_enabled']
    },
    {
        needed: async (one) => (await one("SHOW COLUMNS FROM users LIKE 'public_key'")).Null === 'YES',
        text: () => 'Make the keys and the status of every user mandatory',
        sql : [`ALTER TABLE users
            MODIFY is_active       TINYINT(1) NOT NULL DEFAULT 1,
            MODIFY failed_attempts INT        NOT NULL DEFAULT 0,
            MODIFY locked_until    DATETIME   DEFAULT NULL,
            MODIFY password_hash   VARCHAR(255) NOT NULL,
            MODIFY public_key      TEXT       NOT NULL,
            MODIFY private_key_enc TEXT       NOT NULL,
            MODIFY created_at      DATETIME   NOT NULL DEFAULT CURRENT_TIMESTAMP`]
    },
    {
        needed: async (one) => await one("SHOW INDEX FROM webauthn_credentials WHERE Key_name = 'unique_credential'"),
        text: () => 'Compare passkey numbers exactly (upper and lower case differ)',
        sql : async (one) => [`ALTER TABLE webauthn_credentials
            MODIFY credential_id VARCHAR(512) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
            MODIFY credential_public_key TEXT NOT NULL,
            MODIFY counter       BIGINT NOT NULL DEFAULT 0,
            MODIFY transports    VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
            MODIFY created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            DROP INDEX unique_credential,
            ADD UNIQUE KEY credential_id (credential_id),
            ${await one(`SELECT 1 FROM information_schema.table_constraints WHERE constraint_schema = DATABASE()
                AND table_name = 'webauthn_credentials' AND constraint_name = 'webauthn_credentials_ibfk_1'`)
                ? 'DROP FOREIGN KEY webauthn_credentials_ibfk_1,' : ''}
            ADD CONSTRAINT webauthn_credentials_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
            DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`]
    },
    {
        needed: async (one) => await one("SHOW COLUMNS FROM audit_logs LIKE 'timestamp'") && !await one("SHOW INDEX FROM audit_logs WHERE Key_name = 'timestamp'"),
        text: () => 'Speed up the audit trail and link it to the users',
        sql : [`ALTER TABLE audit_logs
            MODIFY details   TEXT DEFAULT NULL,
            MODIFY timestamp DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            ADD KEY timestamp (timestamp),
            ADD CONSTRAINT audit_logs_user FOREIGN KEY (user_id) REFERENCES users (id)`]
    },
    {
        needed: async (one) => await one("SHOW COLUMNS FROM sessions LIKE 'jwt_token'"),
        text: () => 'Rebuild the table of sessions with an index (everyone will have to log in again)',
        sql : ['DROP TABLE sessions', createTable('sessions')]
    },
    {
        needed: async (one) => !await one("SHOW COLUMNS FROM users LIKE 'must_change_password'")
            && `${(await one(`SELECT COUNT(*) AS total FROM users WHERE NOT ${CHOSE_PASSWORD}`)).total}`,
        text: (total) => `Ask ${total} user(s), who still have the password they were given, to choose their own at the next login`,
        sql : [
            `ALTER TABLE users ADD must_change_password TINYINT(1) NOT NULL DEFAULT 1 AFTER password_hash`,
            `UPDATE users SET must_change_password = 0 WHERE ${CHOSE_PASSWORD}`
        ]
    },
    {
        needed: async (one) => !await one("SHOW TABLES LIKE 'document_recipients'"),
        text: () => 'Create the table of the people each document is shared with by name',
        sql : [createTable('document_recipients')]
    },
    {
        needed: async (one) => !await one("SHOW COLUMNS FROM sessions LIKE 'last_seen_at'"),
        text: () => 'Rebuild the table of sessions, now closed after 30 minutes without activity (everyone will have to log in again)',
        sql : ['DROP TABLE sessions', createTable('sessions')]
    },
    {
        needed: async (one) => await one("SHOW COLUMNS FROM audit_logs LIKE 'timestamp'")
            && `${(await one('SELECT COUNT(*) AS total FROM audit_logs')).total}`,
        text: (total) => `Seal the ${total} entries of the audit trail one after the other, date them in UTC and hide what was typed by mistake in the name field`,
        sql : async (one) => await one("SHOW COLUMNS FROM audit_logs LIKE 'hmac'") ? [] : [
            "ALTER TABLE audit_logs ADD logged_at CHAR(24) NOT NULL DEFAULT '' AFTER id, ADD hmac CHAR(64) NOT NULL DEFAULT ''"
        ],
        work: async (db) => {
            await db.beginTransaction();
            await sealTrail(db);
            await db.commit();
            await db.query('ALTER TABLE audit_logs DROP COLUMN timestamp, ALTER logged_at DROP DEFAULT, ALTER hmac DROP DEFAULT, ADD KEY logged_at (logged_at)');
        }
    },
    {
        needed: async (one) => {
            const { total } = await one(`SELECT COUNT(*) AS total FROM users WHERE ${FORMER_KEYS}`);
            return total > 0 && {
                accounts : (await one(`SELECT GROUP_CONCAT(username, ' (', role, IF(is_active, '', ', disabled'), ')' SEPARATOR ', ') AS list FROM users WHERE ${FORMER_KEYS}`)).list,
                documents: await one("SHOW COLUMNS FROM documents LIKE 'content_enc'") ? 0 : (await one('SELECT COUNT(*) AS total FROM documents')).total
            };
        },
        text: ({ accounts, documents }) => `Give new Ed25519 keys to these accounts, then seal them AS THEY ARE NOW. Check the list: ${accounts}\n    ${documents} document(s) will be checked, encrypted and signed again`,
        sql : async (one) => [
            ...(await one("SHOW COLUMNS FROM users LIKE 'seal'") ? [] : [`ALTER TABLE users
                ADD password_expires_at CHAR(24) DEFAULT NULL AFTER must_change_password,
                ADD seal CHAR(64) NOT NULL DEFAULT '',
                MODIFY public_key      TEXT NOT NULL,
                MODIFY private_key_enc TEXT NOT NULL`]),
            ...(await one("SHOW COLUMNS FROM users LIKE 'webauthn_challenge'") ? ['ALTER TABLE users DROP COLUMN webauthn_challenge'] : [])
        ],
        work: modernise
    },
    {
        needed: async () => process.env.NODE_ENV === 'development',
        text: () => 'Set NODE_ENV=production in .env (npm run dev does not need "development" any more)',
        sql : [],
        work: async () => saveToEnv({ NODE_ENV: 'production' })
    }
];

const findAccount = async (db) => {
    const { DB_USER: user } = process.env;
    return user && user !== adminAccount().user && await accountExists(db, user) ? user : null;
};

const migrate = async () => {
    const db  = await connectAsAdmin(DATABASE);
    const one = async (sql) => (await db.query(sql))[0][0];
    try {
        const todo = [];
        for (const step of STEPS) {
            const found = await step.needed(one);
            if (found) todo.push({ text: step.text(found), sql: step.sql, work: step.work ?? (() => {}) });
        }
        if (todo.length === 0) return console.log('✅ The database is already up to date.');

        if (!process.argv.includes('--yes')) {
            console.log(`Database "${DATABASE}". This will:`);
            todo.forEach(({ text }) => console.log(`  - ${text}`));
            return console.log('\nNothing has been changed. To apply: node scripts/migrate.js --yes');
        }
        await ensureStopped();
        const account = await findAccount(db);
        if (account) await ensureDedicated(db, DATABASE, account);
        if (!process.argv.includes('--no-backup')) console.log(`✅ Backup in ${await backup(db, DATABASE)}`);

        for (const { text, sql, work } of todo) {
            for (const query of typeof sql === 'function' ? await sql(one) : sql) await db.query(query);
            await work(db);
            console.log(`✅ ${text}`);
        }

        if (account) await grantAccess(db, DATABASE, account);
        else console.log('⚠️  HyperVault should not use the MySQL administrator. Give it its own account: node scripts/create-db-user.js');

        console.log('\nThe database is up to date. Start the server: npm start');
    } finally {
        await db.end();
        await pool.end();
    }
};

run(migrate);
