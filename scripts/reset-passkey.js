'use strict';
const { loadEnv, run } = require('./lib/env');

const resetPasskey = async () => {
    const username = process.argv[2];
    if (!username) throw new Error('Which user? Usage: node scripts/reset-passkey.js <username>');

    loadEnv();
    const pool           = require('../src/config/db');
    const UserModel      = require('../src/models/userModel');
    const AccountService = require('../src/services/accountService');
    const AuditService   = require('../src/services/auditService');

    try {
        const user = await UserModel.findByIdentifier(username);
        if (!user) throw new Error(`User "${username}" not found.`);

        const removed = await AccountService.removePasskeys(user.id, { closeSessions: true });
        if (removed === 0) return console.log(`➖ "${user.username}" has no passkey: the password is enough to log in.`);

        await AuditService.log({ action: 'PASSKEY_RESET', details: { targetId: user.id, targetUsername: user.username, source: 'the command line' } });
        console.log(`✅ Passkey of "${user.username}" removed. Log in with the password, then register the new phone.`);
    } finally {
        await pool.end();
    }
};

run(resetPasskey);
