'use strict';
const crypto        = require('crypto');
const { COOKIE_OPTIONS, CSRF_COOKIE, PENDING_COOKIE, SESSION_COOKIE } = require('../config/cookies');
const AuditService  = require('../services/auditService');
const CryptoService = require('../services/cryptoService');

const visitorOf = ({ cookies }) => cookies[SESSION_COOKIE] ?? cookies[PENDING_COOKIE] ?? cookies[CSRF_COOKIE];
const messageOf = (visitor) => `csrf:${visitor}`;

const giveToken = (req, res) => {
    let visitor = visitorOf(req);
    if (!visitor) {
        visitor = crypto.randomBytes(32).toString('hex');
        res.cookie(CSRF_COOKIE, visitor, COOKIE_OPTIONS);
    }
    res.json({ csrfToken: CryptoService.generateHMAC(messageOf(visitor)) });
};

const csrfProtection = async (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

    const visitor = visitorOf(req);
    if (visitor && CryptoService.verifyHMAC(messageOf(visitor), req.headers['x-csrf-token'])) return next();

    await AuditService.recordOnce(req, 'CSRF_REFUSED', { endpoint: req.originalUrl });
    res.status(403).json({ error: 'This page is out of date. Reload it and try again.', code: 'CSRF' });
};

module.exports = { csrfProtection, giveToken };
