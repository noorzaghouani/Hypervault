'use strict';
/**
 * Brings an existing database to the structure of database/schema.sql.
 *
 *     node scripts/migrate.js          shows what will change, without changing anything
 *     node scripts/migrate.js --yes    applies the changes
 *
 * WARNING: some steps delete old data for good. They say so before anything is done.
 *
 * Stop the server first. Needs the MySQL administrator: root without a password by default (XAMPP),
 * otherwise set DB_ADMIN_USER and DB_ADMIN_PASSWORD for this command. Steps already done are skipped.
 */
const fs   = require('fs');
const path = require('path');
const { accountExists, connectAsAdmin, grantAccess } = require('./lib/database');
const { loadEnv, run } = require('./lib/env');

loadEnv();
const DATABASE = process.env.DB_NAME || 'hypervault_db';

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'database', 'schema.sql'), 'utf8');
const createTable = (name, as = name) => SCHEMA
    .match(new RegExp(`^CREATE TABLE ${name} \\([\\s\\S]*?^\\).*?;`, 'm'))[0]
    .replace(`CREATE TABLE ${name} `, `CREATE TABLE ${as} `);

// Users who replaced, themselves, the password they were given
const CHOSE_PASSWORD = `EXISTS (SELECT 1 FROM audit_logs c
    WHERE c.user_id = users.id AND c.action = 'PASSWORD_CHANGED' AND c.success = 1
    AND NOT EXISTS (SELECT 1 FROM audit_logs r WHERE r.id > c.id AND r.action = 'PASSWORD_RESET'
        AND JSON_VALID(r.details) AND JSON_UNQUOTE(JSON_EXTRACT(r.details, '$.targetUserId')) = users.id))`;

// Each step: needed(one) tells whether it applies (a count, or true), text describes it, sql does it.
// `one` runs a query and returns its first row.
const STEPS = [
    {
        needed: async (one) => await one("SHOW COLUMNS FROM documents LIKE 'content_enc'")
            && `${(await one('SELECT COUNT(*) AS total FROM documents')).total}`,
        text: (total) => `Delete the ${total} text document(s) FOR GOOD and create the table for encrypted files`,
        sql : [
            'DROP TABLE IF EXISTS documents_new',
            createTable('documents', 'documents_new'),   // created first: if it fails, nothing is lost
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
            MODIFY locked_until    DATETIME   DEFAULT NULL COMMENT '15 minutes after 5 failed logins',
            MODIFY password_hash   VARCHAR(255) NOT NULL COMMENT 'Argon2id',
            MODIFY public_key      TEXT       NOT NULL COMMENT 'RSA-2048',
            MODIFY private_key_enc TEXT       NOT NULL COMMENT 'RSA-2048, encrypted with AES-256-GCM',
            MODIFY created_at      DATETIME   NOT NULL DEFAULT CURRENT_TIMESTAMP`]
    },
    {
        needed: async (one) => await one("SHOW INDEX FROM webauthn_credentials WHERE Key_name = 'unique_credential'"),
        text: () => 'Compare passkey numbers exactly (upper and lower case differ)',
        sql : async (one) => [`ALTER TABLE webauthn_credentials
            MODIFY credential_id VARCHAR(512) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'base64url: upper and lower case differ',
            MODIFY credential_public_key TEXT NOT NULL,
            MODIFY counter       BIGINT NOT NULL DEFAULT 0 COMMENT 'anti-cloning',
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
        needed: async (one) => !await one("SHOW INDEX FROM audit_logs WHERE Key_name = 'timestamp'"),
        text: () => 'Speed up the audit trail and link it to the users',
        sql : [`ALTER TABLE audit_logs
            MODIFY details   TEXT DEFAULT NULL COMMENT 'JSON',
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
            `ALTER TABLE users ADD must_change_password TINYINT(1) NOT NULL DEFAULT 1
                COMMENT 'until the user replaces the password they were given' AFTER password_hash`,
            `UPDATE users SET must_change_password = 0 WHERE ${CHOSE_PASSWORD}`
        ]
    },
    {
        needed: async (one) => !await one("SHOW TABLES LIKE 'document_recipients'"),
        text: () => 'Create the table of the people each document is shared with by name',
        sql : [createTable('document_recipients')]
    }
];

const migrate = async () => {
    const db  = await connectAsAdmin(DATABASE);
    const one = async (sql) => (await db.query(sql))[0][0];
    try {
        const todo = [];
        for (const step of STEPS) {
            const found = await step.needed(one);
            if (found) todo.push({ text: step.text(found), sql: step.sql });
        }
        if (todo.length === 0) return console.log('✅ The database is already up to date.');

        if (!process.argv.includes('--yes')) {
            console.log(`Database "${DATABASE}". This will:`);
            todo.forEach(({ text }) => console.log(`  - ${text}`));
            return console.log('\nNothing has been changed. To apply: node scripts/migrate.js --yes');
        }
        for (const { text, sql } of todo) {
            for (const query of typeof sql === 'function' ? await sql(one) : sql) await db.query(query);
            console.log(`✅ ${text}`);
        }

        // Rights of the restricted account on the new tables
        const user = process.env.DB_APP_USER || 'hypervault_app';
        if (await accountExists(db, user)) await grantAccess(db, DATABASE, user);

        console.log('\nThe database is up to date. Start the server: npm start');
    } finally {
        await db.end();
    }
};

run(migrate);
