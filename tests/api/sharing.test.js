'use strict';
// Sharing with people by name: they and the owner open the document, nobody else, not even a super_admin
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app');
const { form, pdf } = require('../helpers/files');
const CryptoService = require('../../src/services/cryptoService');

const DOCS = '/api/documents';
let app, alice, harry, emma, oscar, id;

before(async () => {
    app = await startApp();
    id  = Object.fromEntries(Object.entries(app.users).map(([name, user]) => [name, user.id]));
});
beforeEach(async () => {   // new logins: each test has its own limit of uploads per minute
    await app.db.query("UPDATE users SET is_active = 1, role = CASE username WHEN 'alice' THEN 'super_admin' WHEN 'harry' THEN 'hr_manager' ELSE 'employee' END");
    [alice, harry, emma, oscar] = await Promise.all(['alice', 'harry', 'emma', 'oscar'].map(app.login));
});
after(() => app.stop());

const send = (owner, shared_with, recipients) => owner.post(DOCS, form({ title: 'Shared report', classification: 'SHARED WITH', shared_with, ...(recipients !== undefined && { recipients }) }, pdf(), 'report.pdf'));
const share = async (...choice) => {
    const { status, body } = await send(...choice);
    assert.equal(status, 201, body.error);
    return body.docId;
};
const view = async (client, doc) => (await client.get(`${DOCS}/${doc}`)).body.document;

// Details, file and list must all give the same answer
const opens = async (client, doc) => {
    const details = (await client.get(`${DOCS}/${doc}`)).status, file = (await client.get(`${DOCS}/${doc}/file`)).status;
    const listed  = (await client.get(DOCS)).body.documents.some(item => item.id === doc);
    assert.deepEqual([details, file, listed], details === 200 ? [200, 200, true] : [403, 403, false]);
    return details === 200;
};
const whoOpens = async (doc) => {
    const names = [];
    for (const [name, client] of Object.entries({ alice, harry, emma, oscar })) if (await opens(client, doc)) names.push(name);
    return names;
};

test('only the owner and the people named open the document', async () => {
    assert.deepEqual(await whoOpens(await share(harry, 'employee', id.oscar)), ['harry', 'oscar']);
    assert.deepEqual(await whoOpens(await share(emma, 'hr_manager', id.harry)), ['harry', 'emma']);
    assert.deepEqual(await whoOpens(await share(emma, 'all', `${id.oscar},${id.harry}`)), ['harry', 'emma', 'oscar'], 'people of several roles');
});

test('a super_admin who is not named can neither read, change nor delete it', async () => {
    const doc = await share(emma, 'employee', id.oscar);
    assert.equal((await alice.put(`${DOCS}/${doc}`, form({ title: 'Taken over', classification: 'PUBLIC' }))).status, 403);
    assert.equal((await alice.delete(`${DOCS}/${doc}`)).status, 403);
    assert.equal((await view(emma, doc)).title, 'Shared report');
});

test('a super_admin who is named has the usual rights, other people named can only read', async () => {
    const doc = await share(emma, 'all', `${id.alice},${id.oscar}`);
    assert.equal((await oscar.put(`${DOCS}/${doc}`, form({ title: 'Changed' }))).status, 403);
    assert.equal((await alice.put(`${DOCS}/${doc}`, form({ title: 'Corrected' }))).status, 200);
    assert.deepEqual(await whoOpens(doc), ['alice', 'emma', 'oscar'], 'the people named stay the same');
});

test('opening to a whole role has to be asked for', async () => {
    for (const nothing of [undefined, '', ',']) {
        const { status, body } = await send(emma, 'employee', nothing);
        assert.deepEqual([status, body.error], [400, 'Choose at least one person, or everyone with this role.']);
    }
    assert.deepEqual(await whoOpens(await share(harry, 'employee', 'everyone')), ['alice', 'harry', 'emma', 'oscar']);

    const open = (await emma.post(DOCS, form({ title: 'Open', classification: 'PUBLIC' }, pdf(), 'open.pdf'))).body.docId;
    assert.equal((await emma.put(`${DOCS}/${open}`, form({ classification: 'SHARED WITH' }))).status, 400, 'PUBLIC does not become "everyone"');
});

test('only active people with the chosen role can be named, and not the owner', async () => {
    await app.db.query("UPDATE users SET is_active = 0 WHERE username = 'harry'");
    const refused = { 'another role': id.alice, 'the owner': id.emma, nobody: 999999, text: 'oscar', 'someone disabled': id.harry, 'one wrong among others': `${id.oscar},999999` };
    for (const [label, recipients] of Object.entries(refused)) {
        assert.equal((await send(emma, label === 'someone disabled' ? 'all' : 'employee', recipients)).status, 400, label);
    }
    assert.match((await send(emma, 'employee', Array.from({ length: 51 }, (_, i) => i + 1).join(','))).body.error, /50 people at most/);

    const twice = form({ title: 'Field sent twice', classification: 'SHARED WITH', shared_with: 'employee', recipients: 999999 }, pdf(), 'report.pdf');
    twice.append('recipients', String(id.alice));
    assert.equal((await emma.post(DOCS, twice)).status, 400);
    assert.equal((await app.db.query('SELECT COUNT(*) AS total FROM document_recipients WHERE user_id IN (999999, ?)', [id.emma]))[0][0].total, 0);
});

test('someone who is disabled or leaves the role loses the document, and the owner sees it', async () => {
    const doc = await share(emma, 'hr_manager', id.harry), readers = async () => (await view(emma, doc)).recipients.map(({ username }) => username);
    assert.deepEqual(await readers(), ['harry']);

    await app.db.query("UPDATE users SET role = 'employee' WHERE username = 'harry'");
    assert.equal(await opens(harry, doc), false);
    assert.deepEqual(await readers(), []);

    await app.db.query("UPDATE users SET role = 'hr_manager', is_active = 0 WHERE username = 'harry'");
    assert.deepEqual(await readers(), []);
});

test('only those who manage the document learn who else can read it', async () => {
    const doc = await share(emma, 'all', `${id.harry},${id.oscar}`);
    const listed = async (client) => (await client.get(DOCS)).body.documents.find(item => item.id === doc);
    for (const seen of [await view(emma, doc), await listed(emma)]) {
        assert.deepEqual([seen.named, seen.recipients], [true, [{ id: id.harry, username: 'harry' }, { id: id.oscar, username: 'oscar' }]]);
    }
    for (const seen of [await view(oscar, doc), await listed(oscar)]) assert.deepEqual([seen.named, seen.recipients], [true, undefined]);
});

test('the people named can be changed, and other changes leave them alone', async () => {
    const doc = await share(emma, 'employee', id.oscar), change = async (fields) => (await emma.put(`${DOCS}/${doc}`, form(fields))).status;
    assert.equal(await change({ title: 'New title' }), 200);
    assert.deepEqual(await whoOpens(doc), ['emma', 'oscar']);

    assert.equal(await change({ shared_with: 'hr_manager' }), 400, 'another role: the people have to be chosen again');
    assert.equal(await change({ shared_with: 'hr_manager', recipients: id.harry }), 200);
    assert.deepEqual(await whoOpens(doc), ['harry', 'emma']);

    assert.equal(await change({ classification: 'PRIVATE' }), 200);
    assert.deepEqual(await whoOpens(doc), ['emma']);
    assert.equal((await app.db.query('SELECT COUNT(*) AS total FROM document_recipients WHERE document_id = ?', [doc]))[0][0].total, 0);
});

test('two changes of the people at the same moment: one wins, the document stays valid', async () => {
    const doc = await share(emma, 'all', id.oscar), { version } = await view(emma, doc);
    const answers = await Promise.all([id.harry, id.alice].map(recipients => emma.put(`${DOCS}/${doc}`, form({ recipients, version }))));
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
    assert.equal((await whoOpens(doc)).length, 2);
});

test('the list of people gives names and roles, nothing else, and only of active users', async () => {
    await app.db.query("UPDATE users SET is_active = 0 WHERE username = 'harry'");
    const { status, body } = await oscar.get(`${DOCS}/people`);
    assert.equal(status, 200);
    assert.deepEqual(body.people, [
        { id: id.alice, username: 'alice', role: 'super_admin' }, { id: id.emma, username: 'emma', role: 'employee' }, { id: id.oscar, username: 'oscar', role: 'employee' }
    ]);
    assert.equal((await app.visitor().get(`${DOCS}/people`)).status, 401);
});

test('the audit trail says with whom a document was shared, never its title', async () => {
    await share(emma, 'employee', id.oscar);
    const { logs } = (await alice.get('/api/audit/logs')).body;
    assert.match(logs[0].detailsFormatted, /^Created PDF file #[0-9a-f]{8} \[SHARED WITH -> Employee: oscar\]$/);
    assert.deepEqual((await app.audit('DOCUMENT_CREATED'))[0].details.recipients, ['oscar']);
});

test('documents shared with a role keep the seal they had before people could be named', async () => {
    const doc = await share(emma, 'employee', 'everyone');
    const [[row]] = await app.db.query('SELECT * FROM documents WHERE id = ?', [doc]);
    const { title, fileName, sha256 } = JSON.parse(CryptoService.decrypt(row.metadata_enc, `document:${doc}:metadata`));
    const record = JSON.stringify([row.id, row.user_id, row.classification, row.shared_with, row.file_type, row.file_size, row.storage_name, row.signed_by, title, fileName, sha256]);
    assert.equal(CryptoService.verifyHMAC(`${record}.${row.signature}`, row.hmac), true);
});
