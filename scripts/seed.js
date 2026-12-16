'use strict';
const fs   = require('fs');
const path = require('path');
const { loadEnv, run } = require('./lib/env');

const SEEDS_FILE = path.join(__dirname, '..', 'seeds.config.json');
const ROLES      = ['super_admin', 'hr_manager', 'employee'];

const findProblem = (Validation, { username, email, role }) => {
    if (!Validation.isValidUsername(username)) return 'the username must have 3 to 30 letters, digits or _';
    if (!Validation.isValidEmail(email))       return 'the email address is invalid';
    if (!ROLES.includes(role))                 return `the role must be ${ROLES.join(', ')}`;
    return null;
};

const seed = async () => {
    if (!fs.existsSync(SEEDS_FILE)) {
        return console.log('➖ No seeds.config.json. To create the first users, copy seeds.config.example.json, fill it in, then run: npm run seed');
    }
    loadEnv();
    const pool           = require('../src/config/db');
    const UserModel      = require('../src/models/userModel');
    const AccountService = require('../src/services/accountService');
    const Validation     = require('../src/services/validationService');

    try {
        const { actors } = JSON.parse(fs.readFileSync(SEEDS_FILE, 'utf8')), created = [];
        for (const actor of actors) {
            if (await UserModel.findByIdentifier(actor.username) || await UserModel.findByIdentifier(actor.email)) {
                console.log(`➖ User "${actor.username}" already exists`);
                continue;
            }
            const problem = findProblem(Validation, actor);
            if (problem) throw new Error(`User "${actor.username}" not created: ${problem}`);

            const { tempPassword } = await AccountService.create({ ...actor, email: actor.email.toLowerCase() });
            console.log(`✅ User "${actor.username}" created (${actor.role})`);
            created.push(`  ${actor.username.padEnd(30)} ${tempPassword}`);
        }
        if (created.length > 0) {
            console.log(`\nTemporary passwords, valid for 72 hours. They will not be shown again:\n${created.join('\n')}`);
        }
        if (actors.some(({ password }) => password)) {
            console.log('\n⚠️  seeds.config.json contains passwords. They are no longer used: delete them, or the file.');
        }
    } finally {
        await pool.end();
    }
};

module.exports = seed;

if (require.main === module) run(seed);
