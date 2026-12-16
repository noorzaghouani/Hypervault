'use strict';
const { ipKeyGenerator } = require('express-rate-limit');
const { FAILURE_WINDOW_MS, MAX_FAILURES } = require('../config/security');

const attempts = new Map();

const startOf = (name) => `${name.trim().toLowerCase()}|`;
const keyOf   = (name, ip) => startOf(name) + ipKeyGenerator(ip);
const startsOf = (user) => [user.username, user.email, LoginGuard.accountOf(user)].map(startOf);

class LoginGuard {
    static accountOf({ id }) {
        return `account ${id}`;
    }

    static take(name, ip) {
        const now = Date.now(), key = keyOf(name, ip);
        if (attempts.size >= 10000) for (const [old, { until }] of attempts) if (until <= now) attempts.delete(old);

        if (!(attempts.get(key)?.until > now)) attempts.set(key, { count: 0, until: now + FAILURE_WINDOW_MS });
        return ++attempts.get(key).count <= MAX_FAILURES;
    }

    static clear(name, ip) {
        attempts.delete(keyOf(name, ip));
    }

    static isBlocked(user) {
        const starts = startsOf(user), now = Date.now();
        return [...attempts].some(([key, { count, until }]) => count >= MAX_FAILURES && until > now && starts.some(start => key.startsWith(start)));
    }

    static unblock(user) {
        const starts = startsOf(user);
        for (const key of attempts.keys()) if (starts.some(start => key.startsWith(start))) attempts.delete(key);
    }
}

module.exports = LoginGuard;
