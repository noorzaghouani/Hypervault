'use strict';
require('../helpers/environment');
const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const CryptoService = require('../../src/services/cryptoService');

test('AES: what is encrypted can be decrypted, accents and binary data included', () => {
    assert.equal(CryptoService.decrypt(CryptoService.encrypt('Café à Noël 📄')), 'Café à Noël 📄');
    const binary = Buffer.from([0, 255, 128, 10]);
    assert.deepEqual(CryptoService.decryptBuffer(CryptoService.encryptBuffer(binary)), binary);
});

test('AES: encrypting the same text twice gives different results', () => {
    assert.notEqual(CryptoService.encrypt('same'), CryptoService.encrypt('same'));
});

test('AES: any change, even of one bit, makes the decryption fail', () => {
    const encrypted = CryptoService.encryptBuffer(Buffer.from('secret'));
    for (let i = 0; i < encrypted.length; i++) {
        const changed = Buffer.from(encrypted);
        changed[i] ^= 1;
        assert.throws(() => CryptoService.decryptBuffer(changed), `byte ${i}`);
    }
    assert.throws(() => CryptoService.decryptBuffer(encrypted.subarray(0, 20)), 'cut short');
});

test('AES: data encrypted for one document cannot be decrypted in the place of another', () => {
    const encrypted = CryptoService.encrypt('title', 'document:1');
    assert.equal(CryptoService.decrypt(encrypted, 'document:1'), 'title');
    assert.throws(() => CryptoService.decrypt(encrypted, 'document:2'));
    assert.throws(() => CryptoService.decrypt(encrypted));
});

test('HMAC: accepts the right message only', () => {
    const hmac = CryptoService.generateHMAC('message');
    assert.equal(CryptoService.verifyHMAC('message', hmac), true);
    assert.equal(CryptoService.verifyHMAC('messagE', hmac), false);
    assert.equal(CryptoService.verifyHMAC('message', 'not a hash'), false);
});

test('RSA: a signature is tied to the text and to the signer', () => {
    const pem = { publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } };
    const signer    = generateKeyPairSync('rsa', { modulusLength: 2048, ...pem });
    const other     = generateKeyPairSync('rsa', { modulusLength: 2048, ...pem });
    const signature = CryptoService.signDocument('text', signer.privateKey);
    assert.equal(CryptoService.verifySignature('text',  signature, signer.publicKey), true);
    assert.equal(CryptoService.verifySignature('text!', signature, signer.publicKey), false);
    assert.equal(CryptoService.verifySignature('text',  signature, other.publicKey),  false);
});

test('passwords: hashed with Argon2id, never readable', async () => {
    const hash = await CryptoService.hashPassword('Correct-Horse-42!');
    assert.match(hash, /^\$argon2id\$v=19\$/);
    for (const cost of ['m=65536', 't=3', 'p=4']) assert.ok(hash.includes(cost), cost);
    assert.equal(await CryptoService.verifyPassword('Correct-Horse-42!', hash), true);
    assert.equal(await CryptoService.verifyPassword('correct-horse-42!', hash), false);
    assert.equal(await CryptoService.verifyPassword({ not: 'text' }, hash), false);
});
