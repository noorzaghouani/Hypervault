'use strict';
const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const mysql  = require('mysql2/promise');
const { startApp } = require('../helpers/app');

let app, alice;
before(async () => { app = await startApp(); alice = await app.login('alice'); });
after(() => app.stop());

const newUser = (changes) => ({ username: 'nina', email: 'nina@example.test', role: 'employee', password: 'Brand-New-User-1!', ...changes });

test('the administration is closed to employees and HR managers', async () => {
    for (const name of ['emma', 'harry']) {
        const client = await app.login(name);
        for (const path of ['/api/admin/users', '/api/audit/logs', '/api/audit/export']) assert.equal((await client.get(path)).status, 403, path);
        assert.equal((await client.post(`/api/admin/users/${app.users.emma.id}/role`, { role: 'super_admin' })).status, 403);
    }
    assert.ok((await app.audit('UNAUTHORIZED_ACCESS')).length >= 8, 'every attempt is recorded');
});

test('a new user can log in; secrets never leave the server', async () => {
    assert.equal((await alice.post('/api/admin/users', newUser())).status, 201);
    assert.equal((await app.visitor().login(newUser())).status, 200);

    const { body: { users } } = await alice.get('/api/admin/users');
    assert.doesNotMatch(JSON.stringify(users), /argon2|password_hash|PRIVATE KEY|private_key/);
});

test('a name or an address already taken is explained, even with simultaneous requests', async () => {
    const create = async (changes) => { const { status, body } = await alice.post('/api/admin/users', newUser(changes)); return [status, body.error]; };
    assert.deepEqual(await create({ username: 'EMMA', email: 'free@example.test' }), [409, 'Username already registered.']);
    assert.deepEqual(await create({ username: 'free', email: 'EMMA@example.test' }), [409, 'Email already registered.']);

    const both = await Promise.all(['twin_1', 'twin_2'].map(username => create({ username, email: 'twins@example.test' })));
    assert.deepEqual(both.map(([status]) => status).sort(), [201, 409]);
});

test('weak passwords and unknown roles are refused', async () => {
    for (const changes of [{ password: 'short' }, { role: 'god' }, { username: 'a b' }, { email: 'nowhere' }]) {
        assert.equal((await alice.post('/api/admin/users', newUser({ username: 'other', email: 'other@example.test', ...changes }))).status, 400);
    }
});

test('the last super_admin cannot be disabled nor demoted', async () => {
    const path = `/api/admin/users/${app.users.alice.id}`;
    assert.equal((await alice.post(`${path}/toggle`)).status, 409);
    assert.equal((await alice.post(`${path}/role`, { role: 'employee' })).status, 409);
});

test('the audit trail is readable and can be exported', async () => {
    await alice.post(`/api/admin/users/${app.users.oscar.id}/role`, { role: 'hr_manager' });
    const { body: { logs, pagination } } = await alice.get('/api/audit/logs?page=1');
    assert.equal(logs[0].detailsFormatted, `Changed role of user #${app.users.oscar.id} to [HR Manager]`);

    const { headers, data } = await alice.get('/api/audit/export');
    assert.match(headers.get('content-disposition'), /attachment; filename="hypervault_audit_\d{4}-\d{2}-\d{2}\.csv"/);
    assert.ok(data.toString().trim().split('\n').length > pagination.total);
});

test('an exported cell cannot run a formula in Excel', async () => {
    const visitor = app.visitor();
    visitor.headers = { 'User-Agent': '=HYPERLINK("http://evil.test")' };
    await visitor.login({ username: 'nobody', password: 'x' });
    assert.ok((await alice.get('/api/audit/export')).data.toString().includes(`"'=HYPERLINK(`));
});

test('the MySQL account of the application cannot rewrite its own trail nor change the structure', async () => {
    const db = await mysql.createConnection({ host: 'localhost', user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
    for (const query of [
        "UPDATE audit_logs SET action = 'nothing'", 'DELETE FROM audit_logs', 'TRUNCATE audit_logs',
        'DELETE FROM users', 'DROP TABLE documents', 'ALTER TABLE users ADD x INT', 'SELECT User FROM mysql.user'
    ]) {
        await assert.rejects(db.query(query), /denied/, query);
    }
    await db.end();
});
