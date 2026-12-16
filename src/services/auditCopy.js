'use strict';
const fs   = require('fs/promises');
const path = require('path');
const { append, list } = require('./logFiles');

let last, problem = null;

const readLast = async () => {
    for (const file of (await list('audit')).reverse()) {
        const text     = await fs.readFile(file, 'utf8');
        const complete = text.slice(0, text.lastIndexOf('\n') + 1);
        if (complete !== text) await fs.truncate(file, Buffer.byteLength(complete));
        if (complete) return JSON.parse(complete.trimEnd().split('\n').at(-1));
    }
    return null;
};

class AuditCopy {
    static async add(entry, previousHmac, readAfter) {
        try {
            const follows = () => last !== undefined && (last?.hmac ?? '') === previousHmac;
            if (!follows()) last = await readLast();

            const missed  = follows() ? [] : await readAfter(last?.id ?? 0);
            const entries = missed.length > 0 ? missed : [entry];
            for (const [month, group] of Object.entries(Object.groupBy(entries, ({ logged_at }) => logged_at.slice(0, 7)))) {
                await append('audit', month, group);
            }
            last    = entries.at(-1);
            problem = null;
        } catch (err) {
            last    = undefined;
            problem = err.message;
            console.error('The copy of the audit trail failed:', err.message);
        }
    }

    static async startAgain() {
        const prefix = `replaced-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-`;
        for (const file of await list('audit')) await fs.rename(file, path.join(path.dirname(file), prefix + path.basename(file)));
        last = undefined;
    }

    static async summary() {
        const lines = [];
        for (const file of await list('audit')) lines.push(...(await fs.readFile(file, 'utf8')).split('\n').filter(Boolean));
        const read = (line) => line ? JSON.parse(line) : null;
        return { entries: lines.length, first: read(lines[0]), last: read(lines.at(-1)), problem };
    }
}

module.exports = AuditCopy;
