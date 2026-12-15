'use strict';
// Reading and writing .env, the private configuration of this machine
const fs   = require('fs');
const path = require('path');

const ENV_FILE = path.join(__dirname, '..', '..', '.env');

const loadEnv = () => require('dotenv').config({ path: ENV_FILE, quiet: true, override: false });

// Changes values in .env, and in the running script
const saveToEnv = (values) => {
    let text = fs.readFileSync(ENV_FILE, 'utf8');
    for (const [key, value] of Object.entries(values)) {
        const line = new RegExp(`^${key}=[^\\r\\n]*`, 'm');
        text = line.test(text) ? text.replace(line, `${key}=${value}`) : `${text.trimEnd()}\n${key}=${value}\n`;
        process.env[key] = value;
    }
    fs.writeFileSync(ENV_FILE, text);
};

// Runs a script and reports errors in one line
const run = (main) => main().catch((err) => {
    const message = err.code === 'ECONNREFUSED'
        ? 'MySQL does not answer. Start it (XAMPP control panel), then try again.'
        : err.message;
    console.error(`❌ ${message}`);
    process.exitCode = 1;
});

module.exports = { ENV_FILE, loadEnv, run, saveToEnv };
