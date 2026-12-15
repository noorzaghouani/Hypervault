'use strict';
const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const jwt    = require('jsonwebtoken');
const { PASSWORD, startApp } = require('../helpers/app');

let app, alice;
before(async () => { app = await startApp(); alice = await app.login('alice'); });
after(() => app.stop());

const isLoggedIn = async (client) => (await client.get('/api/auth/me')).status === 200;
const onUser     = (name, action, body) => alice.post(`/api/admin/users/${app.users[name].id}/${action}`, body);

test('only a fingerprint of the session is stored, never the cookie itself', async () => {
    const emma = await app.login('emma');
    const [rows] = await app.db.query('SELECT token_hash FROM sessions');
    assert.ok(rows.every(({ token_hash }) => /^[0-9a-f]{64}$/.test(token_hash) && token_hash !== emma.cookies.get('jwt')));
});

test('a token with a valid signature but no session is refused', async () => {
    const forger = app.visitor();
    forger.cookies.set('jwt', jwt.sign({ id: app.users.alice.id, role: 'super_admin' }, process.env.JWT_SECRET));
    assert.equal((await forger.get('/api/admin/users')).status, 401);
});

test('logging out closes the session, stolen copies included', async () => {
    const emma = await app.login('emma'), thief = emma.thief();
    await emma.post('/api/auth/logout');
    assert.equal(await isLoggedIn(thief), false);
});

test('logging in again replaces the previous session', async () => {
    const first = await app.login('emma'), second = await app.login('emma');
    assert.equal(await isLoggedIn(first), false);
    assert.equal(await isLoggedIn(second), true);
});

test('changing the password throws thieves out and keeps the user logged in', async () => {
    const emma = await app.login('emma'), thief = emma.thief();
    const { status } = await emma.post('/api/auth/change-password', { current_password: PASSWORD, new_password: 'Another-Horse-43!', confirm_password: 'Another-Horse-43!' });
    assert.equal(status, 200);
    assert.equal(await isLoggedIn(emma), true);
    assert.equal(await isLoggedIn(thief), false);
    app.users.emma.password = 'Another-Horse-43!';
});

test('a wrong current password is explained without ending the session', async () => {
    const emma = await app.login('emma');
    const { status, body } = await emma.post('/api/auth/change-password', { current_password: 'nope', new_password: 'New-Horse-44!', confirm_password: 'New-Horse-44!' });
    assert.equal(status, 400);   // a 401 would send the browser to the login page
    assert.equal(body.error, 'Current password is incorrect.');
    assert.equal(await isLoggedIn(emma), true);
});

test('disabling an account cuts it off at once, enabling it does not revive the session', async () => {
    const emma = await app.login('emma');
    await onUser('emma', 'toggle');
    assert.equal(await isLoggedIn(emma.thief()), false);
    await onUser('emma', 'toggle');
    assert.equal(await isLoggedIn(emma), false);
});

test('a new role applies after a new login, and the old rights stop at once', async () => {
    const emma = await app.login('emma');
    await onUser('emma', 'role', { role: 'super_admin' });
    assert.equal(await isLoggedIn(emma), false);

    const promoted = await app.login('emma');
    assert.equal((await promoted.get('/api/admin/users')).status, 200);
    await onUser('emma', 'role', { role: 'employee' });
    assert.equal((await promoted.get('/api/admin/users')).status, 401);
    assert.equal((await (await app.login('emma')).get('/api/admin/users')).status, 403);
});

test('the role is read from the database at every request', async () => {
    const oscar = await app.login('oscar');
    await app.db.query("UPDATE users SET role = 'super_admin' WHERE username = 'oscar'");
    assert.equal((await oscar.get('/api/admin/users')).status, 200);
    await app.db.query("UPDATE users SET role = 'employee' WHERE username = 'oscar'");
    assert.equal((await oscar.get('/api/admin/users')).status, 403);
});

test('a password reset by an admin ends the sessions of the user', async () => {
    const oscar = await app.login('oscar');
    const { body } = await onUser('oscar', 'reset-password');
    assert.equal(await isLoggedIn(oscar), false);
    assert.equal((await app.visitor().login(app.users.oscar)).status, 401, 'old password');
    assert.equal((await app.visitor().login({ username: 'oscar', password: body.tempPassword })).status, 200, 'temporary password');
});

test('an admin who resets their own password stays logged in to read it', async () => {
    const thief = alice.thief();
    const { body } = await onUser('alice', 'reset-password');
    assert.ok(body.tempPassword);
    assert.equal(await isLoggedIn(alice), true);
    assert.equal(await isLoggedIn(thief), false);
});
