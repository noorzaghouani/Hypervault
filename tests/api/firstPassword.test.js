'use strict';
// A password given by an admin is known by two people: the user has to replace it before anything else
const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const { PASSWORD, startApp } = require('../helpers/app');
const { form, pdf } = require('../helpers/files');
const Phone = require('../helpers/phone');

const GIVEN = 'Given-By-Admin-1!', CHOSEN = 'Chosen-By-Nina-2!';
const nina  = { username: 'nina', email: 'nina@example.test', role: 'super_admin', password: GIVEN };

let app, alice;
before(async () => {
    app   = await startApp();
    alice = await app.login('alice');
    assert.equal((await alice.post('/api/admin/users', nina)).status, 201);
});
after(() => app.stop());

const change = (client, current, next) => client.post('/api/auth/change-password', { current_password: current, new_password: next, confirm_password: next });
const logIn  = async (username, password) => {
    const client = app.visitor(), { body } = await client.login({ username, password });
    return { client, user: body.user };
};

test('nothing opens before the password is replaced, even for an admin', async () => {
    const { client, user } = await logIn('nina', GIVEN);
    assert.equal(user.mustChangePassword, true);

    const attempts = [
        () => client.get('/api/dashboard'), () => client.get('/api/documents'), () => client.get('/api/admin/users'), () => client.get('/api/audit/export'),
        () => client.get('/api/auth/webauthn/status'), () => client.post('/api/auth/webauthn/register-options', { current_password: GIVEN }),
        () => client.post('/api/documents', form({ title: 'Report', classification: 'PUBLIC' }, pdf(), 'report.pdf')),
        () => client.post(`/api/admin/users/${app.users.emma.id}/reset-password`)
    ];
    for (const attempt of attempts) {
        const { status, body } = await attempt();
        assert.deepEqual([status, body.error], [403, 'Choose your own password first.']);
    }
    assert.equal((await app.db.query('SELECT COUNT(*) AS total FROM documents'))[0][0].total, 0);
    assert.equal((await client.get('/api/auth/me')).body.user.mustChangePassword, true);
    assert.equal((await client.post('/api/auth/logout')).status, 200, 'but the user can leave');
});

test('the given password cannot be kept', async () => {
    const { client } = await logIn('nina', GIVEN);
    const { status, body } = await change(client, GIVEN, GIVEN);
    assert.deepEqual([status, body.error], [400, 'The new password must be different from the current one.']);
    assert.equal((await client.get('/api/documents')).status, 403);
});

test('once replaced, everything opens, and the admin no longer knows the password', async () => {
    const { client } = await logIn('nina', GIVEN), thief = client.thief();
    assert.equal((await change(client, 'Not-This-One-9!', CHOSEN)).status, 400);
    assert.equal((await change(client, GIVEN, CHOSEN)).status, 200);

    assert.equal((await client.get('/api/auth/me')).body.user.mustChangePassword, false);
    assert.equal((await client.get('/api/documents')).status, 200);
    assert.equal((await thief.get('/api/auth/me')).status, 401, 'a session opened with the given password is closed');
    assert.equal((await app.visitor().login({ username: 'nina', password: GIVEN })).status, 401);
    assert.equal((await logIn('nina', CHOSEN)).user.mustChangePassword, false);
});

test('a password reset by an admin has to be replaced too', async () => {
    const { tempPassword } = (await alice.post(`/api/admin/users/${app.users.emma.id}/reset-password`)).body;
    const listed = (await alice.get('/api/admin/users')).body.users.filter(user => user.must_change_password).map(({ username }) => username);
    assert.deepEqual(listed, ['emma'], 'the admin sees who has not done it yet');

    const { client, user } = await logIn('emma', tempPassword);
    assert.equal(user.mustChangePassword, true);
    assert.equal((await change(client, tempPassword, PASSWORD)).status, 200);
    assert.equal((await client.get('/api/documents')).status, 200);
});

test('with a passkey, the phone comes first, then the password', async () => {
    const API = '/api/auth/webauthn', oscar = await app.login('oscar'), phone = new Phone();
    await oscar.post(`${API}/register-verify`, phone.register((await oscar.post(`${API}/register-options`, { current_password: PASSWORD })).body));
    const { tempPassword } = (await alice.post(`/api/admin/users/${app.users.oscar.id}/reset-password`)).body;

    const { client, user } = await logIn('oscar', tempPassword);
    assert.equal(user, undefined, 'not logged in yet');
    assert.equal((await change(client, tempPassword, PASSWORD)).status, 401);

    const { body } = await client.post(`${API}/login-verify`, phone.sign((await client.post(`${API}/login-options`)).body));
    assert.equal(body.user.mustChangePassword, true);
    assert.equal((await client.get('/api/documents')).status, 403);
    assert.equal((await change(client, tempPassword, PASSWORD)).status, 200);
    assert.equal((await client.get('/api/documents')).status, 200);
});

test('an admin who resets their own password is not asked: nobody else has seen it', async () => {
    const { tempPassword } = (await alice.post(`/api/admin/users/${app.users.alice.id}/reset-password`)).body;
    assert.equal((await alice.get('/api/admin/users')).status, 200);
    assert.equal((await logIn('alice', tempPassword)).user.mustChangePassword, false);
});
