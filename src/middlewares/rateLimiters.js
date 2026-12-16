'use strict';
const { ipKeyGenerator, rateLimit } = require('express-rate-limit');
const { SESSION_COOKIE } = require('../config/cookies');
const AuditService = require('../services/auditService');
const TokenService = require('../services/tokenService');

const perMinute = (limit, error, options) => rateLimit({
    windowMs: 60 * 1000, limit, standardHeaders: true, legacyHeaders: false,
    handler: async (req, res) => {
        if (req.rateLimit.used === limit + 1) await AuditService.record(req, 'LIMIT_REACHED', { endpoint: req.originalUrl }, false);
        res.status(429).json({ error });
    },
    ...options
});

const byPerson = (req) => `user:${(req.user ?? req.pendingUser).id}`;

const byPersonOrAddress = (req) => {
    const { id } = TokenService.read('session', req.cookies[SESSION_COOKIE]);
    return id ? `user:${id}` : ipKeyGenerator(req.ip);
};

module.exports = {
    apiLimiter     : perMinute(300, 'Too many requests. Please wait 1 minute.', { keyGenerator: byPersonOrAddress }),
    loginLimiter   : perMinute(30, 'Too many login attempts. Please wait 1 minute.', {
        skipSuccessfulRequests: true, requestWasSuccessful: (req, res) => res.statusCode !== 401
    }),
    passwordLimiter: perMinute(5,  'Too many wrong passwords. Please wait 1 minute.', {
        keyGenerator: byPerson, skipSuccessfulRequests: true, requestWasSuccessful: (req) => Boolean(req.passwordConfirmed)
    }),
    recoveryLimiter: perMinute(5,  'Too many recovery codes tried. Please wait 1 minute.', { keyGenerator: byPerson }),
    webAuthnLimiter: perMinute(20, 'Too many WebAuthn requests.', { keyGenerator: byPerson }),
    uploadLimiter  : perMinute(20, 'Too many uploads. Please wait 1 minute.', { keyGenerator: byPerson }),
    downloadLimiter: perMinute(60, 'Too many files opened. Please wait 1 minute.', { keyGenerator: byPerson })
};
