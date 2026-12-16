'use strict';
const fs   = require('fs/promises');
const path = require('path');

const LOG_DIR = path.resolve(process.env.LOG_DIR || path.join(__dirname, '..', '..', 'logs'));

const list = async (kind) => {
    const names = await fs.readdir(LOG_DIR).catch(() => []);
    return names.filter(name => new RegExp(`^${kind}-\\d{4}-\\d{2}\\.jsonl$`).test(name)).sort().map(name => path.join(LOG_DIR, name));
};

const append = async (kind, date, entries) => {
    await fs.mkdir(LOG_DIR, { recursive: true });
    await fs.appendFile(path.join(LOG_DIR, `${kind}-${date.slice(0, 7)}.jsonl`), entries.map(entry => `${JSON.stringify(entry)}\n`).join(''));
};

const reportError = (where, err) => {
    console.error(`${where} error:`, err.message);
    const at = new Date().toISOString();
    return append('errors', at, [{ at, where, code: err.code, message: err.message, stack: err.stack?.split('\n').slice(1, 4).map(line => line.trim()) }])
        .catch(failure => console.error('The error could not be saved:', failure.message));
};

module.exports = { append, list, LOG_DIR, reportError };
