'use strict';
const { spawnSync } = require('child_process');
const fs   = require('fs');
const path = require('path');

const findOpenssl = () => [
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe'
].find(command => spawnSync(command, ['version']).status === 0);

const createCertificate = (folder) => {
    const openssl = findOpenssl();
    if (!openssl) throw new Error('OpenSSL not found. Install Git, or put your own certs/key.pem and certs/cert.pem.');

    fs.mkdirSync(folder, { recursive: true });
    const { status, stderr } = spawnSync(openssl, [
        'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-sha256', '-days', '365',
        '-config', path.join(__dirname, '..', 'openssl.cnf'),
        '-keyout', path.join(folder, 'key.pem'), '-out', path.join(folder, 'cert.pem')
    ]);
    if (status !== 0) throw new Error(`The certificate could not be created. ${stderr}`);
};

module.exports = { createCertificate };
