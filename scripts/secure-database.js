'use strict';
const { connectAsAdmin } = require('./lib/database');
const { loadEnv, run }   = require('./lib/env');
const { askPassword }    = require('./lib/prompt');
const Validation         = require('../src/services/validationService');

const WITHOUT_PASSWORD = `SELECT User AS user, Host AS host FROM mysql.user
    WHERE authentication_string = '' AND plugin IN ('', 'mysql_native_password', 'caching_sha2_password') AND User <> 'mariadb.sys'`;

const askNewPassword = async () => {
    for (;;) {
        const password = await askPassword('New password of the MySQL administrator: ');
        const problem  = Validation.problemWithPassword(password, { username: 'root' });
        if (problem) console.log(`   ${problem}`);
        else if (await askPassword('The same again: ') === password) return password;
        else console.log('   They are different.');
    }
};

run(async () => {
    loadEnv();
    const db = await connectAsAdmin();
    try {
        const [accounts] = await db.query(WITHOUT_PASSWORD);
        if (accounts.length === 0) return console.log('✅ Every MySQL account has a password.');

        console.log(`MySQL accounts without a password: ${accounts.map(({ user, host }) => `${user}@${host}`).join(', ')}`);
        if (!process.argv.includes('--yes')) return console.log('To give them one: node scripts/secure-database.js --yes');
        if (!process.stdin.isTTY) throw new Error('Run this in a terminal: the new password is typed there.');

        const password = await askNewPassword();
        for (const { user, host } of accounts) await db.query('ALTER USER ?@? IDENTIFIED BY ?', [user, host, password]);
        console.log('✅ Password set. Keep it in a safe place, never in .env.');
    } finally {
        await db.end();
    }
});
