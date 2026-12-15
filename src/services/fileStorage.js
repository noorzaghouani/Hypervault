'use strict';
const fs   = require('fs/promises');
const path = require('path');

// Encrypted files are kept on disk, one per document version, under a random name
const STORAGE_DIR = path.resolve(process.env.STORAGE_DIR || path.join(__dirname, '..', '..', 'storage'));

const pathOf = (name) => {
    if (!/^[0-9a-f-]{36}$/.test(name)) throw new Error('Invalid storage name.');
    return path.join(STORAGE_DIR, `${name}.enc`);
};

class FileStorage {

    static async write(name, data) {
        await fs.mkdir(STORAGE_DIR, { recursive: true });
        try {
            await fs.writeFile(pathOf(name), data, { flag: 'wx', flush: true });
        } catch (err) {
            if (err.code !== 'EEXIST') await FileStorage.remove(name);   // no half-written file (disk full…)
            throw err;
        }
    }

    static async read(name) {
        return fs.readFile(pathOf(name));
    }

    static async remove(name) {
        await fs.rm(pathOf(name), { force: true });
    }

    // Changes whenever the file is written again
    static async stamp(name) {
        const { size, mtimeMs } = await fs.stat(pathOf(name));
        return `${size}:${mtimeMs}`;
    }
}

module.exports = FileStorage;
