'use strict';
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { PASSWORD, startApp } = require('../helpers/app');
const Phone = require('../helpers/phone');

let app;
before(async () => { app = await startApp(); });
beforeEach(async () => {
    await app.db.query('DELETE FROM webauthn_credentials');
    await app.db.query('DELETE FROM recovery_codes');
    await app.db.query('UPDATE users SET is_active = 1');
});
after(() => app.stop());

const API      = '/api/auth/webauthn';
const password = { current_password: PASSWORD };
const passkeys = async () => (await app.db.query('SELECT * FROM webauthn_credentials'))[0];

// Registers a phone for emma. Returns the phone and the recovery codes.
const enroll = async (options) => {
    const emma = await app.login('emma'), phone = new Phone();
    const challenge = (await emma.post(`${API}/register-options`, password)).body;
    const answer    = await emma.post(`${API}/register-verify`, phone.register(challenge, options));
    return { emma, phone, answer, codes: answer.body.recoveryCodes };
};

// Types the password: the second step remains
const secondStep = async () => {
    const client = app.visitor();
    assert.equal((await client.login(app.users.emma)).body.requiresWebAuthn, true);
    return client;
};
const signIn = async (client, phone, options) => client.post(`${API}/login-verify`, phone.sign((await client.post(`${API}/login-options`)).body, options));

// ── Registration ──────────────────────────────────────────────────────────────

test('registering a phone requires the password, not just an open session', async () => {
    const emma = await app.login('emma');
    for (const body of [undefined, {}, { current_password: 'nope' }, { current_password: { a: 1 } }]) {
        const { status, body: { challenge } } = await emma.post(`${API}/register-options`, body);
        assert.equal(status, 400);
        assert.equal(challenge, undefined);
    }
    assert.equal((await emma.get('/api/auth/me')).status, 200, 'still logged in');
});

test('registering a phone requires a fingerprint, a face or a PIN', async () => {
    const { answer } = await enroll({ fingerprint: false });
    assert.equal(answer.status, 400);
    assert.equal((await passkeys()).length, 0);
    assert.match((await app.audit('WEBAUTHN_REGISTER_FAILED'))[0].details.reason, /User verification/);
});

test('each account gives the phone its own number', async () => {
    const numbers = [];
    for (const name of ['emma', 'oscar']) {
        const client = await app.login(name);
        numbers.push((await client.post(`${API}/register-options`, password)).body.user.id);
    }
    assert.notEqual(numbers[0], numbers[1]);   // otherwise the second passkey would replace the first one
});

test('a passkey belongs to the official address, whatever the address of the request', async () => {
    const { emma } = await enroll();
    const client = await secondStep();
    for (const browser of [emma, client]) browser.headers = { 'X-Forwarded-Host': 'hypervault.com' };
    assert.equal((await emma.post(`${API}/register-options`, password)).body.rp.id, 'localhost');
    assert.equal((await client.post(`${API}/login-options`)).body.rpId, 'localhost');
});

// ── Login ─────────────────────────────────────────────────────────────────────

test('with a passkey, the password alone opens nothing', async () => {
    await enroll();
    const client = await secondStep();
    assert.equal((await client.get('/api/documents')).status, 401);
});

test('login with the phone', async () => {
    const { phone } = await enroll();
    const client = await secondStep();
    assert.equal((await signIn(client, phone)).status, 200);
    assert.equal((await client.get('/api/documents')).status, 200);
});

test('login is refused without the fingerprint, from a fake site, or with a forged signature', async () => {
    const { phone } = await enroll();
    for (const trick of [{ fingerprint: false }, { origin: 'https://hypervault.evil' }, { forged: true }]) {
        const client = await secondStep();
        assert.equal((await signIn(client, phone, trick)).status, 401, JSON.stringify(trick));
        assert.equal((await client.get('/api/documents')).status, 401);
    }
});

test('login is refused with a copy of the phone (counter going backwards)', async () => {
    const { phone } = await enroll();
    assert.equal((await signIn(await secondStep(), phone, { counter: 10 })).status, 200);
    assert.equal((await signIn(await secondStep(), phone, { counter: 10 })).status, 401);
    assert.match((await app.audit('WEBAUTHN_LOGIN_FAILED'))[0].details.reason, /counter/);
});

test('an answer of the phone cannot be used twice', async () => {
    const { phone } = await enroll();
    const client = await secondStep(), copy = client.thief();
    // Passkeys saved in the cloud always count 0: only the one-time challenge protects them
    const answer = phone.sign((await client.post(`${API}/login-options`)).body, { counter: 0 });
    assert.equal((await client.post(`${API}/login-verify`, answer)).status, 200);
    assert.notEqual((await copy.post(`${API}/login-verify`, answer)).status, 200);
});

test('an account disabled between the password and the second step stays closed', async () => {
    const { phone, codes } = await enroll();
    const withPhone = await secondStep(), withCode = await secondStep();
    await app.db.query("UPDATE users SET is_active = 0 WHERE username = 'emma'");
    assert.equal((await signIn(withPhone, phone)).status, 401);
    assert.equal((await withCode.post(`${API}/login-recovery`, { code: codes[0] })).status, 401);
});

// ── Recovery codes ────────────────────────────────────────────────────────────

test('10 recovery codes are given with the first passkey, and only their hash is stored', async () => {
    const { codes } = await enroll();
    assert.equal(new Set(codes).size, 10);
    for (const code of codes) assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/);

    const [stored] = await app.db.query('SELECT * FROM recovery_codes');
    assert.equal(stored.length, 10);
    assert.ok(!codes.some(code => JSON.stringify(stored).includes(code) || JSON.stringify(stored).includes(code.replaceAll('-', ''))));
});

test('a recovery code replaces the phone once', async () => {
    const { codes } = await enroll();
    const client = await secondStep();
    assert.equal((await client.post(`${API}/login-recovery`, { code: codes[0] })).status, 200);
    assert.equal((await client.get(`${API}/status`)).body.recoveryCodesLeft, 9);
    assert.equal((await app.audit('RECOVERY_CODE_USED'))[0].details.left, 9);
    assert.equal((await (await secondStep()).post(`${API}/login-recovery`, { code: codes[0] })).status, 401, 'second use');
});

test('a recovery code sent twice at the same moment works once', async () => {
    const { codes } = await enroll();
    const [first, second] = [await secondStep(), await secondStep()];
    const answers = await Promise.all([first, second].map(client => client.post(`${API}/login-recovery`, { code: codes[0] })));
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 401]);
});

test('recovery codes can be typed carelessly', async () => {
    const { codes } = await enroll();
    const typed = ` ${codes[0].toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o').replaceAll('1', 'l')} `;
    assert.equal((await (await secondStep()).post(`${API}/login-recovery`, { code: typed })).status, 200);
});

test('a recovery code is useless without the password, for someone else, or when it is wrong', async () => {
    const { codes } = await enroll();
    assert.equal((await app.visitor().post(`${API}/login-recovery`, { code: codes[0] })).status, 401, 'no password');

    const client = await secondStep();
    for (const code of ['AAAA-AAAA-AAAA-AAAA', '', null, { a: 1 }]) {
        assert.equal((await client.post(`${API}/login-recovery`, { code })).status, 401);
    }
    await app.db.query("INSERT INTO webauthn_credentials (user_id, credential_id, credential_public_key) VALUES (?, 'x', 'x')", [app.users.oscar.id]);
    const oscar = app.visitor();
    await oscar.login(app.users.oscar);
    assert.equal((await oscar.post(`${API}/login-recovery`, { code: codes[0] })).status, 401, 'code of emma');
});

test('5 recovery codes per minute can be tried', async () => {
    const { codes } = await enroll();
    const client = await secondStep();
    for (let i = 0; i < 5; i++) assert.equal((await client.post(`${API}/login-recovery`, { code: 'wrong' })).status, 401);
    assert.equal((await client.post(`${API}/login-recovery`, { code: codes[0] })).status, 429);
});

test('new recovery codes require the password and cancel the previous ones', async () => {
    const { emma, codes } = await enroll();
    assert.equal((await emma.post(`${API}/recovery-codes`, { current_password: 'nope' })).status, 400);
    const { body } = await emma.post(`${API}/recovery-codes`, password);
    assert.equal(body.recoveryCodes.length, 10);
    assert.equal((await (await secondStep()).post(`${API}/login-recovery`, { code: codes[1] })).status, 401);
    assert.equal((await (await secondStep()).post(`${API}/login-recovery`, { code: body.recoveryCodes[1] })).status, 200);
});

test('a second phone does not replace the codes already saved', async () => {
    const { emma } = await enroll();
    const second = new Phone();
    const challenge = (await emma.post(`${API}/register-options`, password)).body;
    assert.equal(challenge.excludeCredentials.length, 1, 'the first phone cannot be registered twice');
    const { status, body } = await emma.post(`${API}/register-verify`, second.register(challenge));
    assert.equal(status, 200);
    assert.equal(body.recoveryCodes, undefined);
    assert.equal((await signIn(await secondStep(), second)).status, 200);
});

test('the dashboard reminds a super_admin who has a passkey but no recovery code', async () => {
    const alice    = await app.login('alice');
    const reminded = async () => (await alice.get('/api/dashboard')).body.pendingSecurityTasks.some(({ title }) => title === 'No Recovery Codes');
    assert.equal(await reminded(), false, 'no passkey');
    await app.db.query("INSERT INTO webauthn_credentials (user_id, credential_id, credential_public_key) VALUES (?, 'x', 'x')", [app.users.alice.id]);
    assert.equal(await reminded(), true, 'no code');
    assert.equal((await alice.post(`${API}/recovery-codes`, password)).status, 200);
    assert.equal(await reminded(), false, '10 codes');
});

// ── Lost phone, no code left ──────────────────────────────────────────────────

test('removing the passkey requires the password and removes the codes', async () => {
    const { emma } = await enroll();
    for (const body of [undefined, { current_password: 'nope' }]) assert.equal((await emma.delete(`${API}/remove`, body)).status, 400);
    assert.equal((await passkeys()).length, 1);

    assert.equal((await emma.delete(`${API}/remove`, password)).status, 200);
    assert.deepEqual(await Promise.all([passkeys(), app.db.query('SELECT * FROM recovery_codes').then(([rows]) => rows)]), [[], []]);
    assert.equal((await emma.post(`${API}/recovery-codes`, password)).status, 400, 'no codes without a passkey');
});

test('an admin can remove the passkey of a lost phone, with their own password', async () => {
    const { emma } = await enroll();
    const alice = await app.login('alice'), path = `/api/admin/users/${app.users.emma.id}/reset-passkey`;
    const { body: { users } } = await alice.get('/api/admin/users');
    assert.deepEqual(users.filter(user => user.has_passkey).map(user => user.username), ['emma']);

    assert.equal((await alice.post(path, { current_password: 'nope' })).status, 400);
    assert.equal((await alice.post(path, password)).status, 200);
    assert.equal((await emma.get('/api/auth/me')).status, 401, 'whoever holds the phone is logged out');
    assert.equal((await app.visitor().login(app.users.emma)).body.requiresWebAuthn, undefined, 'the password is enough again');
    assert.equal((await app.audit('PASSKEY_RESET'))[0].details.targetUsername, 'emma');

    const again = await app.login('emma');
    assert.equal((await alice.post(path, password)).status, 409, 'nothing left to remove');
    assert.equal((await again.get('/api/auth/me')).status, 200, 'and nobody is logged out for nothing');
});

test('only a super_admin can do it, and never on their own account', async () => {
    await enroll();
    const harry = await app.login('harry'), alice = await app.login('alice');
    assert.equal((await harry.post(`/api/admin/users/${app.users.emma.id}/reset-passkey`, password)).status, 403);
    assert.equal((await alice.post(`/api/admin/users/${app.users.alice.id}/reset-passkey`, password)).status, 400);
    assert.equal((await passkeys()).length, 1);
});

test('password checks share one limit of 5 per minute', async () => {
    const emma = await app.login('emma');
    const tries = [
        () => emma.post(`${API}/register-options`, { current_password: 'x' }),
        () => emma.delete(`${API}/remove`, { current_password: 'x' }),
        () => emma.post(`${API}/recovery-codes`, { current_password: 'x' })
    ];
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await tries[i % 3]()).status);
    assert.deepEqual(statuses, [400, 400, 400, 400, 400, 429]);
});
