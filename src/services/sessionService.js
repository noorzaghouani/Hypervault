'use strict';
const crypto       = require('crypto');
const jwt          = require('jsonwebtoken');
const SessionModel = require('../models/sessionModel');

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const COOKIE_OPTIONS = {
    httpOnly: true,
    secure  : true,   // server always runs HTTPS
    sameSite: 'strict',
    maxAge  : SESSION_TTL_MS
};

class SessionService {

    // ── Open a session ────────────────────────────────────────────────────────

    // Revokes every previous session of the user, then issues a new one.
    // The JWT only identifies the session: role and account status are read from the DB
    // on each request (see requireAuth), so they can never be stale.
    static async open(res, userId, ip) {
        const token = jwt.sign(
            { id: userId, jti: crypto.randomUUID() },   // jti: two tokens issued in the same second stay distinct
            process.env.JWT_SECRET,
            { expiresIn: SESSION_TTL_MS / 1000 }
        );

        await SessionModel.invalidateAll(userId);
        await SessionModel.create(userId, token, new Date(Date.now() + SESSION_TTL_MS), ip);

        res.cookie('jwt', token, COOKIE_OPTIONS);
    }
}

module.exports = SessionService;
