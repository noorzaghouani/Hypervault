'use strict';
/**
 * Updates the database for encrypted PDF, Word and Excel files.
 *
 *     node scripts/migrate.js          shows what will change, without changing anything
 *     node scripts/migrate.js --yes    applies the changes
 *
 * WARNING: the former text documents are deleted for good.
 *
 * Stop the server first. Needs the MySQL administrator: root without a password by default (XAMPP),
 * otherwise set DB_ADMIN_USER and DB_ADMIN_PASSWORD for this command. Steps already done are skipped.
 */
const path  = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

// Columns other than the dates are covered by the HMAC and the signature (src/services/documentService.js)
const DOCUMENTS_TABLE = `(
    id             CHAR(36)     NOT NULL PRIMARY KEY,
    user_id        INT          NOT NULL,
    metadata_enc   TEXT         NOT NULL COMMENT 'title, file name and SHA-256, AES-256-GCM',
    file_type      ENUM('pdf', 'docx', 'xlsx') NOT NULL,
    file_size      INT UNSIGNED NOT NULL,
    storage_name   CHAR(36)     NOT NULL UNIQUE COMMENT 'encrypted file in storage/',
    classification ENUM('PRIVATE', 'SHARED WITH', 'PUBLIC') NOT NULL,
    shared_with    ENUM('author', 'all', 'super_admin', 'hr_manager', 'employee') NOT NULL,
    signature      TEXT         NOT NULL COMMENT 'RSA, by signed_by',
    signed_by      INT          NOT NULL,
    hmac           CHAR(64)     NOT NULL,
    created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY user_id (user_id),
    CONSTRAINT documents_owner  FOREIGN KEY (user_id)   REFERENCES users (id),
    CONSTRAINT documents_signer FOREIGN KEY (signed_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

const findSteps = async (db) => {
    const one   = async (sql) => (await db.query(sql))[0][0];
    const steps = [];

    if (await one("SHOW COLUMNS FROM documents LIKE 'content_enc'")) {
        const { total } = await one('SELECT COUNT(*) AS total FROM documents');
        steps.push({
            text: `Delete the ${total} text document(s) FOR GOOD and create the table for encrypted files`,
            sql : [
                'DROP TABLE IF EXISTS documents_new',
                `CREATE TABLE documents_new ${DOCUMENTS_TABLE}`,   // created first: if it fails, nothing is lost
                'DROP TABLE documents',
                'RENAME TABLE documents_new TO documents'
            ]
        });
    }

    const { total: titles } = await one(`SELECT COUNT(*) AS total FROM audit_logs
        WHERE action LIKE 'DOCUMENT%' AND JSON_VALID(details) AND JSON_EXTRACT(details, '$.title') IS NOT NULL`);
    if (titles > 0) {
        steps.push({
            text: `Remove the document titles still readable in ${titles} audit log(s)`,
            sql : [`UPDATE audit_logs SET details = JSON_REMOVE(details, '$.title')
                    WHERE action LIKE 'DOCUMENT%' AND JSON_VALID(details) AND JSON_EXTRACT(details, '$.title') IS NOT NULL`]
        });
    }

    if ((await one("SHOW COLUMNS FROM users LIKE 'role'")).Type.includes("'rh_manager'")) {
        steps.push({
            text: 'Rename the role rh_manager to hr_manager',
            sql : [
                "ALTER TABLE users MODIFY role ENUM('super_admin', 'rh_manager', 'hr_manager', 'employee') NOT NULL",
                "UPDATE users SET role = 'hr_manager' WHERE role = 'rh_manager'",
                "ALTER TABLE users MODIFY role ENUM('super_admin', 'hr_manager', 'employee') NOT NULL",
                `UPDATE audit_logs SET details = REPLACE(details, '"rh_manager"', '"hr_manager"') WHERE details LIKE '%"rh_manager"%'`
            ]
        });
    }
    return steps;
};

const main = async () => {
    const db = await mysql.createConnection({
        host    : process.env.DB_HOST || 'localhost',
        user    : process.env.DB_ADMIN_USER || 'root',
        password: process.env.DB_ADMIN_PASSWORD || '',
        database: process.env.DB_NAME || 'hypervault_db'
    });
    try {
        const steps = await findSteps(db);
        if (steps.length === 0) return console.log('✅ The database is already up to date.');

        if (!process.argv.includes('--yes')) {
            console.log('This will:');
            steps.forEach(({ text }) => console.log(`  - ${text}`));
            return console.log('\nNothing has been changed. To apply: node scripts/migrate.js --yes');
        }
        for (const { text, sql } of steps) {
            for (const query of sql) await db.query(query);
            console.log(`✅ ${text}`);
        }
        console.log('\nThe database is up to date. Start the server: npm start');
    } finally {
        await db.end();
    }
};

main().catch((err) => {
    console.error(`❌ ${err.message}`);
    process.exitCode = 1;
});
