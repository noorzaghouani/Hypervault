'use strict';
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs     = require('node:fs');
const path   = require('node:path');
const { STORAGE_DIR, startApp } = require('../helpers/app');
const { docm, docx, form, pdf, xlsx } = require('../helpers/files');

const DOCS = '/api/documents';
let app, alice, harry, emma, oscar;

before(async () => { app = await startApp(); });
beforeEach(async () => {   // new logins: each test has its own limit of uploads per minute
    [alice, harry, emma, oscar] = await Promise.all(['alice', 'harry', 'emma', 'oscar'].map(app.login));
});
after(() => app.stop());

const storedFiles = () => fs.existsSync(STORAGE_DIR) ? fs.readdirSync(STORAGE_DIR) : [];
const countRows   = async () => (await app.db.query('SELECT COUNT(*) AS total FROM documents'))[0][0].total;

const add = async (owner, fields = {}, file = pdf(), name = 'report.pdf') => {
    const { status, body } = await owner.post(DOCS, form({ title: 'Annual report', classification: 'PRIVATE', ...fields }, file, name));
    assert.equal(status, 201, body.error);
    return body.docId;
};
const view = async (client, id) => (await client.get(`${DOCS}/${id}`)).body.document;

// ── Adding and reading ────────────────────────────────────────────────────────

test('PDF, Word and Excel files come back identical', async () => {
    for (const [file, name, type] of [[pdf(), 'report.pdf', 'pdf'], [docx(), 'letter.docx', 'wordprocessingml'], [xlsx(), 'budget.xlsx', 'spreadsheetml']]) {
        const id = await add(emma, {}, file, name);
        const { status, data, headers } = await emma.get(`${DOCS}/${id}/file?download=1`);
        assert.equal(status, 200);
        assert.deepEqual(data, file);
        assert.ok(headers.get('content-type').includes(type));

        const document = await view(emma, id);
        assert.equal(document.sha256, crypto.createHash('sha256').update(file).digest('hex'));
        assert.deepEqual([document.aesValid, document.hmacValid, document.signatureValid, document.signedBy], [true, true, true, 'emma']);
    }
});

test('a PDF opens in the browser, Word and Excel are downloaded', async () => {
    const opens = async (id) => (await emma.get(`${DOCS}/${id}/file`)).headers.get('content-disposition').split(';')[0];
    assert.equal(await opens(await add(emma)), 'inline');
    assert.equal(await opens(await add(emma, {}, docx(), 'letter.docx')), 'attachment');
});

test('file names keep their accents and symbols', async () => {
    const name = "L'été à Noël (n°2) – 100% 📄.pdf";
    const { headers } = await emma.get(`${DOCS}/${await add(emma, {}, pdf(), name)}/file`);
    assert.equal(decodeURIComponent(headers.get('content-disposition').split("UTF-8''")[1]), name);
});

test('titles, names and contents are unreadable in the database, in the logs and on disk', async () => {
    await add(emma, { title: 'TOPSECRET title' }, pdf('TOPSECRET content'), 'TOPSECRET.pdf');
    const tables = await Promise.all(['documents', 'audit_logs'].map(async table => (await app.db.query(`SELECT * FROM ${table}`))[0]));
    assert.ok(!JSON.stringify(tables).includes('TOPSECRET'));
    for (const file of storedFiles()) assert.ok(!fs.readFileSync(path.join(STORAGE_DIR, file)).includes('TOPSECRET'));
});

// ── Refused files ─────────────────────────────────────────────────────────────

test('refused files leave nothing behind and are recorded', async () => {
    const before = [await countRows(), storedFiles().length];
    const send = (file, name, fields = {}) => emma.post(DOCS, form({ title: 'Annual report', classification: 'PRIVATE', ...fields }, file, name));

    assert.equal((await send(docm(), 'letter.docx')).status, 415, 'macros');
    assert.equal((await send(Buffer.from('MZ'), 'report.pdf')).status, 415, 'program renamed');
    assert.equal((await send(pdf(), 'report.exe')).status, 415, 'extension');
    assert.equal((await send(Buffer.concat([pdf(), Buffer.alloc(10 * 1024 * 1024)]), 'big.pdf')).status, 413, 'larger than 10 MB');
    assert.equal((await send(null)).status, 400, 'no file');
    assert.equal((await send(pdf(), 'report.pdf', { title: 'ab' })).status, 400, 'title too short');
    assert.equal((await send(pdf(), 'report.pdf', { classification: 'SECRET' })).status, 400, 'unknown classification');
    assert.equal((await send(pdf(), 'report.pdf', { classification: 'SHARED WITH' })).status, 400, 'shared with nobody');

    assert.deepEqual([await countRows(), storedFiles().length], before);
    assert.ok((await app.audit('UPLOAD_REJECTED')).some(({ details }) => /macros/.test(details.reason)));
});

test('20 uploads per minute', async () => {
    const statuses = [];
    for (let i = 0; i < 21; i++) statuses.push((await emma.post(DOCS, form({}))).status);
    assert.deepEqual([statuses[19], statuses[20]], [400, 429]);
});

// ── Who can do what ───────────────────────────────────────────────────────────

test('access follows the classification and the role', async () => {
    const ids = [
        await add(emma, { classification: 'PRIVATE' }),
        await add(emma, { classification: 'SHARED WITH', shared_with: 'hr_manager', recipients: 'everyone' }),
        await add(emma, { classification: 'SHARED WITH', shared_with: 'all', recipients: 'everyone' }),
        await add(emma, { classification: 'PUBLIC' })
    ];
    const check = async (client, expected, name) => {
        const list = (await client.get(DOCS)).body.documents.map(({ id }) => id);
        for (const [i, id] of ids.entries()) {
            const allowed = expected[i] === 1;
            assert.equal((await client.get(`${DOCS}/${id}`)).status, allowed ? 200 : 403, `${name}, details of document ${i}`);
            assert.equal((await client.get(`${DOCS}/${id}/file`)).status, allowed ? 200 : 403, `${name}, file of document ${i}`);
            assert.equal(list.includes(id), allowed, `${name}, list, document ${i}`);
        }
    };
    await check(emma,  [1, 1, 1, 1], 'owner');
    await check(oscar, [0, 0, 1, 1], 'employee');
    await check(harry, [0, 1, 1, 1], 'hr_manager');
    await check(alice, [0, 1, 1, 1], 'super_admin');
});

test('only the owner and the super_admin change a document, and never a private one of someone else', async () => {
    const secret = await add(emma), open = await add(emma, { classification: 'PUBLIC' });
    for (const [client, id, expected] of [[oscar, open, 403], [harry, open, 403], [alice, secret, 403], [alice, open, 200], [emma, secret, 200]]) {
        assert.equal((await client.put(`${DOCS}/${id}`, form({ title: 'New title' }))).status, expected);
    }
    for (const [client, id, expected] of [[oscar, open, 403], [harry, open, 403], [alice, secret, 403], [alice, open, 200], [emma, secret, 200]]) {
        assert.equal((await client.delete(`${DOCS}/${id}`)).status, expected);
    }
});

test('an hr_manager cannot delete documents, even their own', async () => {
    const id = await add(harry);
    assert.equal((await harry.delete(`${DOCS}/${id}`)).status, 403);
    assert.equal((await view(harry, id)).canDelete, false);
});

test('unknown or fanciful document numbers are not found', async () => {
    for (const id of ['1', 'abc', crypto.randomUUID(), encodeURIComponent("' OR 1=1 --"), encodeURIComponent('../../.env')]) {
        assert.equal((await emma.get(`${DOCS}/${id}`)).status, 404, id);
    }
});

// ── Changing ──────────────────────────────────────────────────────────────────

test('a document changed by an admin stays valid and shows who signed it', async () => {
    const id = await add(emma, { classification: 'PUBLIC' });
    await alice.put(`${DOCS}/${id}`, form({ title: 'Corrected' }));
    const document = await view(emma, id);
    assert.deepEqual([document.title, document.username, document.signedBy, document.signatureValid], ['Corrected', 'emma', 'alice', true]);
    assert.notEqual((await alice.get('/api/dashboard')).body.healthLevel, 'critical', 'no false alarm');
});

test('replacing the file removes the old version', async () => {
    const id = await add(emma), before = storedFiles().length;
    assert.equal((await emma.put(`${DOCS}/${id}`, form({}, docx(), 'letter.docx'))).status, 200);
    assert.equal((await view(emma, id)).fileType, 'docx');
    assert.equal(storedFiles().length, before);

    assert.equal((await emma.put(`${DOCS}/${id}`, form({}, docm(), 'macro.docx'))).status, 415);
    assert.deepEqual((await emma.get(`${DOCS}/${id}/file`)).data, docx(), 'a refused replacement changes nothing');
});

test('nobody overwrites the change of someone else without knowing', async () => {
    const id = await add(emma, { classification: 'PUBLIC' }), { version } = await view(emma, id);
    const answers = await Promise.all([emma, alice].map(client => client.put(`${DOCS}/${id}`, form({ title: 'My version', version }, pdf('new'), 'new.pdf'))));
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
    assert.equal((await emma.put(`${DOCS}/${id}`, form({ title: 'Late', version }))).status, 409);
    assert.equal(storedFiles().length, await countRows(), 'no orphan file');
});

test('reading while the file is being replaced never raises a false alarm', async () => {
    const id = await add(emma, { classification: 'PUBLIC' });
    let replacing = true;
    const reader = (async () => { while (replacing) assert.equal((await oscar.get(`${DOCS}/${id}/file`)).status, 200); })();
    for (let i = 0; i < 10; i++) await emma.put(`${DOCS}/${id}`, form({}, pdf(`version ${i}`), 'report.pdf'));
    replacing = false;
    await reader;
});

test('deleting removes the record and the file', async () => {
    const id = await add(emma), before = storedFiles().length;
    assert.equal((await emma.delete(`${DOCS}/${id}`)).status, 200);
    assert.equal((await emma.get(`${DOCS}/${id}`)).status, 404);
    assert.equal(storedFiles().length, before - 1);
});
