'use strict';

let clients = 0;

// A browser: keeps its cookies, sends the CSRF token, and has its own IP address so that
// the rate limits reached by one client do not disturb the others.
class Client {

    constructor(url) {
        clients++;
        this.url     = url;
        this.ip      = `10.1.${Math.floor(clients / 250)}.${(clients % 250) + 1}`;
        this.cookies = new Map();
        this.headers = {};
    }

    async request(method, path, body) {
        if (!this.csrf && path !== '/api/csrf-token') this.csrf = (await this.get('/api/csrf-token')).body.csrfToken;

        const headers = {
            'X-Forwarded-For': this.ip,
            Cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '),
            ...(this.csrf && { 'X-CSRF-Token': this.csrf }),
            ...(body !== undefined && !(body instanceof FormData) && { 'Content-Type': 'application/json' }),
            ...this.headers
        };
        const response = await fetch(this.url + path, {
            method, headers, redirect: 'manual', body: body === undefined || body instanceof FormData || typeof body === 'string' ? body : JSON.stringify(body)
        });

        for (const cookie of response.headers.getSetCookie()) {
            const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/);
            if (value) this.cookies.set(name, value);
            else this.cookies.delete(name);
        }
        const data = Buffer.from(await response.arrayBuffer());
        return {
            status : response.status,
            headers: response.headers,
            data,
            body   : response.headers.get('content-type')?.includes('json') ? JSON.parse(data) : null
        };
    }

    get(path)          { return this.request('GET', path); }
    post(path, body)   { return this.request('POST', path, body); }
    put(path, body)    { return this.request('PUT', path, body); }
    delete(path, body) { return this.request('DELETE', path, body); }

    login({ username, password }) { return this.post('/api/auth/login', { email: username, password }); }

    // Same cookies in another browser: what someone who stole them would have
    thief() {
        const thief = new Client(this.url);
        thief.cookies = new Map(this.cookies);
        thief.csrf    = this.csrf;
        return thief;
    }
}

module.exports = Client;
