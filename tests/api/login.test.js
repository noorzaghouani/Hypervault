'use strict';
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app');

let app;
before(async () => { app = await startApp(); });
beforeEach(() => app.db.query('UPDATE users SET failed_attempts = 0, locked_until = NULL, is_active = 1'));
after(() => app.stop());

const wrongPassword = (client, username, times) => Promise.all(
    Array.from({ length: times }, () => client.login({ username, password: 'Wrong-Password-1!' }))
);

test('login with the username or the email address', async () => {
    for (const username of ['emma', 'EMMA', 'emma@example.test']) {
        const { status, body } = await app.visitor().login({ ...app.users.emma, username });
        assert.equal(status, 200, username);
        assert.deepEqual(body.user, { id: app.users.emma.id, username: 'emma', role: 'employee', email: 'emma@example.test', mustChangePassword: false });
    }
});

test('the session cookie cannot be read by scripts nor sent to other sites', async () => {
    const { headers } = await app.visitor().login(app.users.emma);
    const cookie = headers.getSetCookie().find(value => value.startsWith('jwt='));
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Max-Age=86400']) assert.ok(cookie.includes(flag), flag);
});

test('a wrong password and an unknown user get the same answer', async () => {
    const wrong   = await app.visitor().login({ username: 'emma', password: 'Wrong-Password-1!' });
    const unknown = await app.visitor().login({ username: 'nobody', password: 'Wrong-Password-1!' });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.deepEqual(wrong.body, unknown.body);
});

test('SQL injection does not open a session', async () => {
    assert.equal((await app.visitor().login({ username: "' OR 1=1 -- ", password: "x' OR '1'='1" })).status, 401);
});

test('5 wrong passwords lock the account, even for the right password', async () => {
    const answers = await wrongPassword(app.visitor(), 'emma', 5);
    assert.ok(answers.some(({ status }) => status === 423));
    assert.equal((await app.visitor().login(app.users.emma)).status, 423);
    assert.equal((await app.audit('ACCOUNT_LOCKED')).length > 0, true);
});

test('an oversized User-Agent neither avoids the lock nor hides from the audit trail', async () => {
    const attacker = app.visitor();
    attacker.headers = { 'User-Agent': 'X'.repeat(3000) };
    const before  = (await app.audit('LOGIN_FAILED')).length;
    const answers = await wrongPassword(attacker, 'oscar', 5);

    assert.ok(answers.every(({ status }) => [401, 423].includes(status)), 'no server error');
    assert.equal((await app.visitor().login(app.users.oscar)).status, 423);
    const entries = await app.audit('LOGIN_FAILED');
    assert.equal(entries.length, before + 5);
    assert.equal(entries[0].user_agent, 'X'.repeat(255));
});

test('a failure of the server is not counted as a wrong password', async () => {
    await app.db.query("UPDATE users SET password_hash = '$argon2id$broken' WHERE username = 'harry'");
    assert.equal((await app.visitor().login(app.users.harry)).status, 500);
    const [[{ failed_attempts }]] = await app.db.query("SELECT failed_attempts FROM users WHERE username = 'harry'");
    assert.equal(failed_attempts, 0);
});

test('a disabled user cannot log in, and is not told why', async () => {
    await app.db.query("UPDATE users SET is_active = 0 WHERE username = 'emma'");
    const { status, body } = await app.visitor().login(app.users.emma);
    assert.equal(status, 401);
    assert.equal(body.error, 'Invalid credentials.');
});

test('10 login attempts per minute from the same address', async () => {
    const visitor  = app.visitor();
    const statuses = [];
    for (let i = 0; i < 11; i++) statuses.push((await visitor.login({ username: `nobody${i}`, password: 'x' })).status);
    assert.deepEqual(statuses, [...Array(10).fill(401), 429]);
});
