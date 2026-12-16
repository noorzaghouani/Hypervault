'use strict';
const { spawnSync } = require('child_process');
const fs   = require('fs');
const path = require('path');
const { adminAccount } = require('./database');
const FileStorage      = require('../../src/services/fileStorage');

const findDump = async (db) => {
    const [[{ basedir }]] = await db.query('SELECT @@basedir AS basedir');
    return ['mysqldump', 'mariadb-dump'].flatMap(name => [path.join(basedir, 'bin', name), name])
        .find(command => spawnSync(command, ['--version']).status === 0);
};

const backup = async (db, database) => {
    const dump = await findDump(db);
    if (!dump) throw new Error('mysqldump was not found, so no backup could be made. Make one yourself, then add --no-backup to the command.');

    const folder = process.env.BACKUP_DIR || path.join(__dirname, '..', '..', 'backups');
    const target = path.join(folder, new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-'));
    fs.mkdirSync(target, { recursive: true });

    const { host, user, password } = adminAccount();
    const output = fs.openSync(path.join(target, 'database.sql'), 'w');
    const { status, stderr } = spawnSync(dump, ['--single-transaction', '--loose-column-statistics=0', `--host=${host}`, `--user=${user}`, '--databases', database], {
        stdio: ['ignore', output, 'pipe'],
        env  : { ...process.env, ...(password && { MYSQL_PWD: password }) }
    });
    fs.closeSync(output);
    if (status !== 0) throw new Error(`The backup failed, nothing was changed. ${stderr}`);

    if (fs.existsSync(FileStorage.DIR)) fs.cpSync(FileStorage.DIR, path.join(target, 'storage'), { recursive: true });
    return target;
};

module.exports = { backup };
