'use strict';
/**
 * Creates the users listed in seeds.config.json (model: seeds.config.example.json):
 *
 *     npm run seed
 *
 * Users who already exist are left untouched.
 */
const fs   = require('fs');
const path = require('path');
const { loadEnv, run } = require('./lib/env');

const SEEDS_FILE = path.join(__dirname, '..', 'seeds.config.json');
const ROLES      = ['super_admin', 'hr_manager', 'employee'];

const findProblem = (Validation, { username, email, role, password }) => {
    if (!Validation.isValidUsername(username)) return 'the username must have 3 to 30 letters, digits or _';
    if (!Validation.isValidEmail(email))       return 'the email address is invalid';
    if (!ROLES.includes(role))                 return `the role must be ${ROLES.join(', ')}`;
    const strength = Validation.isStrongPassword(password);
    return strength.valid ? null : `weak password. ${strength.reason}`;
};

const seed = async () => {
    if (!fs.existsSync(SEEDS_FILE)) {
        return console.log('➖ No seeds.config.json. To create the first users, copy seeds.config.example.json, fill it in, then run: npm run seed');
    }
    loadEnv();
    // Loaded now: they read the configuration of .env
    const pool           = require('../src/config/db');
    const UserModel      = require('../src/models/userModel');
    const AccountService = require('../src/services/accountService');
    const Validation     = require('../src/services/validationService');

    try {
        for (const actor of JSON.parse(fs.readFileSync(SEEDS_FILE, 'utf8')).actors) {
            if (await UserModel.findByIdentifier(actor.username) || await UserModel.findByEmail(actor.email)) {
                console.log(`➖ User "${actor.username}" already exists`);
                continue;
            }
            const problem = findProblem(Validation, actor);
            if (problem) throw new Error(`User "${actor.username}" not created: ${problem}`);

            await AccountService.create({ ...actor, email: actor.email.toLowerCase() });
            console.log(`✅ User "${actor.username}" created (${actor.role})`);
        }
    } finally {
        await pool.end();
    }
};

module.exports = seed;

if (require.main === module) run(seed);
