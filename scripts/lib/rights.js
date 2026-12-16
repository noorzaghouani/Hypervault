'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');

const SYSTEM = '*S-1-5-18', EVERY_ACCOUNT = '*S-1-5-11';

const icacls = (...options) => {
    const { status, stdout, stderr } = spawnSync('icacls', options, { encoding: 'latin1' });
    if (status !== 0) throw new Error(`The rights could not be changed. ${stderr || stdout}`.trim());
    return stdout;
};

const isOpenToOthers = (folder) => process.platform === 'win32'
    ? icacls(folder, '/findsid', EVERY_ACCOUNT).toLowerCase().includes(folder.toLowerCase())
    : (fs.statSync(folder).mode & 0o077) !== 0;

const keepPrivate = (folder) => {
    if (process.platform !== 'win32') return fs.chmodSync(folder, 0o700);
    const user = [process.env.USERDOMAIN, os.userInfo().username].filter(Boolean).join('\\');
    icacls(folder, '/inheritance:r', '/grant:r', `${user}:(OI)(CI)(F)`, `${SYSTEM}:(OI)(CI)(F)`);
};

module.exports = { isOpenToOthers, keepPrivate };
