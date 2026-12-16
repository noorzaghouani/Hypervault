'use strict';
const fs    = require('fs');
const https = require('https');
const path  = require('path');

const ENV_FILE = process.env.ENV_FILE || path.join(__dirname, '..', '..', '.env');

const loadEnv = () => require('dotenv').config({ path: ENV_FILE, quiet: true, override: false });

const withValues = (text, values) => {
    for (const [key, value] of Object.entries(values)) {
        const line = new RegExp(`^${key}=[^\\r\\n]*`, 'm');
        text = line.test(text) ? text.replace(line, () => `${key}=${value}`) : `${text.trimEnd()}\n${key}=${value}\n`;
    }
    return text;
};

const saveToEnv = (values) => {
    fs.writeFileSync(ENV_FILE, withValues(fs.readFileSync(ENV_FILE, 'utf8'), values));
    Object.assign(process.env, values);
};

const ensureStopped = async () => {
    const { APP_HOST = 'localhost', PORT = 443 } = process.env;
    const running = await new Promise((resolve) => {
        const request = https.get({ host: APP_HOST, port: PORT, path: '/api/health', timeout: 3000, rejectUnauthorized: false }, (response) => {
            let body = '';
            response.on('data', part => { body += part; }).on('end', () => resolve(/"status":"(ONLINE|OFFLINE)"/.test(body)));
        });
        request.on('error', () => resolve(false)).on('timeout', () => request.destroy());
    });
    if (running) throw new Error('HyperVault is running. Stop it first (Ctrl+C in its terminal), then try again.');
};

const run = (main) => main().catch((err) => {
    const message = err.code === 'ECONNREFUSED'
        ? 'MySQL does not answer. Start it, then try again.'
        : err.message;
    console.error(`❌ ${message}`);
    process.exitCode = 1;
});

module.exports = { ENV_FILE, ensureStopped, loadEnv, run, saveToEnv, withValues };
