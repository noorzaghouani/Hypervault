'use strict';
// Someone who can write in the database or on the disk, but does not have the keys of .env
const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs     = require('node:fs');
const path   = require('node:path');
const { STORAGE_DIR, startApp } = require('../helpers/app');
const { form, pdf } = require('../helpers/files');
const DocumentService = require('../../src/services/documentService');
const UserModel       = require('../../src/models/userModel');

const DOCS = '/api/documents';
let app, alice, emma, oscar, victim, other, named, original;

const row = async (id) => (await app.db.query('SELECT * FROM documents WHERE id = ?', [id]))[0][0];
const set = async (id, values) => {
    const { id: _, created_at, updated_at, ...fields } = values;
    await app.db.query('SET FOREIGN_KEY_CHECKS = 0, UNIQUE_CHECKS = 0');
    await app.db.query('UPDATE documents SET ? WHERE id = ?', [fields, id]);
};
const fileOf = ({ storage_name }) => path.join(STORAGE_DIR, `${storage_name}.enc`);

before(async () => {
    app = await startApp();
    [alice, emma, oscar] = await Promise.all(['alice', 'emma', 'oscar'].map(app.login));
    const add = async (title, content) => (await emma.post(DOCS, form({ title, classification: 'PRIVATE' }, pdf(content), 'secret.pdf'))).body.docId;
    victim   = await add('Secret plan', 'plan');
    other    = await add('Other secret', 'other');
    original = { [victim]: await row(victim), [other]: await row(other) };
    named    = (await emma.post(DOCS, form({ title: 'For Harry', classification: 'SHARED WITH', shared_with: 'all', recipients: app.users.harry.id }, pdf('named'), 'named.pdf'))).body.docId;
});
after(() => app.stop());

// Changing a document refreshes the checks, otherwise kept for 30 seconds
const dashboard = async () => {
    await emma.put(`${DOCS}/${other}`, form({ title: `Other ${crypto.randomUUID()}` }));
    return (await alice.get('/api/dashboard')).body;
};

const assertBlocked = async (label, doc = victim) => {
    for (const [name, client] of [['oscar', oscar], ['emma', emma]]) {
        for (const url of [`${DOCS}/${doc}`, `${DOCS}/${doc}/file`]) {
            const { status, body } = await client.get(url);
            assert.equal(status, 409, `${label}: ${name} ${url}`);
            assert.equal(body.tampered, true);
            assert.equal(body.document, undefined);
        }
        const listed = (await client.get(DOCS)).body.documents.find(({ id }) => id === doc);
        assert.equal(listed?.title, undefined, `${label}: title shown to ${name}`);
    }
};

test('any change made directly in the database blocks the document for everyone', async () => {
    const changes = {
        'PRIVATE to PUBLIC'     : { classification: 'PUBLIC', shared_with: 'all' },
        'shared with everyone'  : { classification: 'SHARED WITH', shared_with: 'all' },
        'another owner'         : { user_id: app.users.oscar.id },
        'another signer'        : { signed_by: app.users.alice.id },
        'a signer that is gone' : { signed_by: 999999 },
        'another type'          : { file_type: 'xlsx' },
        'another size'          : { file_size: 1 },
        'another signature'     : { signature: 'AAAA' },
        'another HMAC'          : { hmac: '0'.repeat(64) },
        'title of another one'  : { metadata_enc: original[other].metadata_enc },
        'a path outside storage': { storage_name: '../../../../../../../../../.env' }
    };
    for (const [label, change] of Object.entries(changes)) {
        await set(victim, change);
        await assertBlocked(label);
        await set(victim, original[victim]);
    }
    assert.equal((await emma.get(`${DOCS}/${victim}/file`)).status, 200, 'restored');
});

test('nobody adds themselves to the people named, nor opens the document to the whole role', async () => {
    const people = (sql, ...values) => app.db.query(sql, values), { harry, oscar: me } = app.users;
    const restore = async () => {
        await people('DELETE FROM document_recipients');
        await people('INSERT INTO document_recipients VALUES (?, ?)', named, harry.id);
        assert.equal((await emma.get(`${DOCS}/${named}/file`)).status, 200, 'restored');
    };
    await people('INSERT INTO document_recipients VALUES (?, ?)', named, me.id);
    await assertBlocked('oscar added', named);
    await restore();

    await people('UPDATE document_recipients SET user_id = ?', me.id);
    await assertBlocked('oscar instead of harry', named);
    await restore();

    await people('DELETE FROM document_recipients');
    await assertBlocked('opened to every role', named);
    await restore();

    await people('INSERT INTO document_recipients VALUES (?, ?)', victim, me.id);
    await assertBlocked('names on a document that had none');
    await restore();
});

test('a document cannot take the place of another, even as a whole', async () => {
    await set(other, { storage_name: crypto.randomUUID() });
    for (const change of [{ storage_name: original[other].storage_name }, original[other]]) {
        await set(victim, change);
        await assertBlocked('swapped');
    }
    await set(victim, original[victim]);
    await set(other, original[other]);
});

test('a file changed, swapped, cut short or deleted on disk is never served', async () => {
    const file = fileOf(original[victim]), content = fs.readFileSync(file);
    const oneBit = Buffer.from(content);
    oneBit[oneBit.length - 1] ^= 1;

    for (const [label, change] of Object.entries({
        'one bit changed'      : () => fs.writeFileSync(file, oneBit),
        'file of another one'  : () => fs.copyFileSync(fileOf(original[other]), file),
        'cut short'            : () => fs.writeFileSync(file, content.subarray(0, 10)),
        'deleted'              : () => fs.rmSync(file)
    })) {
        change();
        assert.equal((await emma.get(`${DOCS}/${victim}/file`)).status, 409, label);
        assert.equal((await emma.get(`${DOCS}/${victim}`)).body.document.aesValid, false, label);
        fs.writeFileSync(file, content);
    }
    assert.equal((await emma.get(`${DOCS}/${victim}/file`)).status, 200, 'restored');
});

test('the dashboard raises the alarm, for the database and for the disk', async () => {
    assert.equal((await dashboard()).healthLevel, 'nominal');

    await set(victim, { classification: 'PUBLIC' });
    let { healthLevel, healthMessage, pillars } = await dashboard();
    assert.deepEqual([healthLevel, pillars.hmac.failures], ['critical', 1]);
    assert.match(healthMessage, /1 document/);
    await set(victim, original[victim]);

    const file = fileOf(original[victim]), content = fs.readFileSync(file);
    fs.writeFileSync(file, Buffer.concat([content, Buffer.from('x')]));
    ({ healthLevel, pillars } = await dashboard());
    assert.deepEqual([healthLevel, pillars.aes.failures], ['critical', 1]);
    fs.writeFileSync(file, content);
});

test('with the HMAC key alone, a forger is still betrayed by the signature', async () => {
    const [{ id }, { private_key_enc }] = await Promise.all(['emma', 'oscar'].map(name => UserModel.findByIdentifier(name)));
    const record = { ...original[victim], recipients: [] };
    const { recipients, ...forged } = DocumentService.seal({ ...record, classification: 'PUBLIC', shared_with: 'all' }, DocumentService.openMetadata(record), { id, private_key_enc });
    await set(victim, forged);

    const { document } = (await emma.get(`${DOCS}/${victim}`)).body;
    assert.deepEqual([document.hmacValid, document.signatureValid, document.signedBy], [true, false, 'emma']);
    const { healthLevel, pillars } = await dashboard();
    assert.deepEqual([healthLevel, pillars.rsa.failures], ['critical', 1]);
    await set(victim, original[victim]);
});

test('the admin can clear a blocked document, other users cannot', async () => {
    await set(victim, { classification: 'PUBLIC' });
    assert.ok((await app.audit('INTEGRITY_VIOLATION')).length > 0, 'recorded');
    assert.equal((await oscar.delete(`${DOCS}/${victim}`)).status, 403);
    assert.equal((await alice.delete(`${DOCS}/${victim}`)).status, 200);
});
