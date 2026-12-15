'use strict';
const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app');

let app;
before(async () => { app = await startApp(); });
after(() => app.stop());

test('pages: nothing can be loaded from another site, no inline code', async () => {
    const policy = (await app.visitor().get('/')).headers.get('content-security-policy');
    assert.match(policy, /default-src 'self'/);
    assert.match(policy, /object-src 'none'/);
    assert.match(policy, /frame-ancestors 'self'/);
    assert.doesNotMatch(policy, /unsafe|https?:|\*/);
});

test('pages: HTTPS is remembered by the browser, the server does not introduce itself', async () => {
    const { headers } = await app.visitor().get('/');
    assert.match(headers.get('strict-transport-security'), /max-age=31536000/);
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headers.get('x-powered-by'), null);
});

test('pages: any other address leads to the official one, where the passkeys work', async () => {
    const visitor = app.visitor();
    visitor.headers = { 'X-Forwarded-Host': 'hypervault.com' };
    const { status, headers } = await visitor.get('/documents?page=2');
    assert.equal(status, 302);
    assert.equal(headers.get('location'), 'https://localhost/documents?page=2');
});

test('API: answers are never kept in the browser cache', async () => {
    assert.equal((await app.visitor().get('/api/health')).headers.get('cache-control'), 'no-store');
});

test('health check: says nothing about the accounts', async () => {
    const { status, body } = await app.visitor().get('/api/health');
    assert.equal(status, 200);
    assert.deepEqual(body, { status: 'ONLINE' });
});

test('API: only the HTTPS addresses of the application may call it from a browser', async () => {
    const allowedFor = async (origin) => {
        const visitor = app.visitor();
        visitor.headers = { Origin: origin };
        return (await visitor.get('/api/health')).headers.get('access-control-allow-origin');
    };
    assert.equal(await allowedFor('https://localhost'), 'https://localhost');
    assert.equal(await allowedFor('http://localhost'), null);
    assert.equal(await allowedFor('https://evil.test'), null);
});

test('API: everything private requires a login', async () => {
    for (const path of ['/api/auth/me', '/api/dashboard', '/api/documents', '/api/admin/users', '/api/audit/logs', '/api/audit/export']) {
        assert.equal((await app.visitor().get(path)).status, 401, path);
    }
});

test('API: changes are refused without the CSRF token', async () => {
    const emma = await app.login('emma');
    for (const token of [undefined, 'a'.repeat(64)]) {
        const thief = emma.thief();
        thief.csrf = token ?? ' ';
        assert.equal((await thief.post('/api/auth/logout')).status, 403);
    }
    assert.equal((await emma.get('/api/auth/me')).status, 200, 'emma is still logged in');
});

test('API: unreadable requests are client errors, not server errors', async () => {
    const emma = await app.login('emma');
    assert.equal((await emma.get('/api/unknown')).status, 404);
    emma.headers = { 'Content-Type': 'application/json' };
    assert.equal((await emma.post('/api/auth/change-password', '{"broken": ')).status, 400);
    assert.equal((await emma.post('/api/auth/change-password', JSON.stringify({ x: 'a'.repeat(20000) }))).status, 413);
    emma.headers = {};
    for (const path of ['/api/auth/login', '/api/auth/change-password', '/api/documents']) {
        assert.equal((await emma.post(path)).status, 400, `${path} without a body`);
    }
});
