'use strict';
const jwt           = require('jsonwebtoken');
const SessionModel  = require('../models/sessionModel');
const UserModel     = require('../models/userModel');
const AuditService  = require('../services/auditService');
const CryptoService = require('../services/cryptoService');

const COOKIE_CLEAR_OPTIONS = {
    httpOnly: true,
    sameSite: 'strict',
    secure  : true
};

// Logged in: enough to know who it is, to log out and to change the password
const requireSession = async (req, res, next) => {
    const token = req.cookies?.jwt;
    if (!token) return res.status(401).json({ error: 'Authentication required. Please log in.' });

    try {
        jwt.verify(token, process.env.JWT_SECRET);
        const user = await SessionModel.findActiveUser(token);
        if (!user) {
            res.clearCookie('jwt', COOKIE_CLEAR_OPTIONS);
            return res.status(401).json({ error: 'Session expired. Please log in again.' });
        }
        req.user = user;   // always from the DB, never from the JWT claims
        next();
    } catch {
        res.clearCookie('jwt', COOKIE_CLEAR_OPTIONS);
        res.status(401).json({ error: 'Invalid or expired session.' });
    }
};

// Logged in with a password that nobody else knows: required for everything else
const requireAuth = [requireSession, (req, res, next) => {
    if (req.user.must_change_password) return res.status(403).json({ error: 'Choose your own password first.' });
    next();
}];

// Asks for the password again before changing the second factor: an open session alone
// (stolen cookie, unattended computer) is not enough. Runs after requireAuth.
const requirePassword = async (req, res, next) => {
    const user  = await UserModel.findById(req.user.id);
    const valid = user && await CryptoService.verifyPassword(req.body?.current_password || '', user.password_hash);

    if (!valid) {
        await AuditService.log({
            action   : 'REAUTH_FAILED',
            userId   : req.user.id,
            details  : { endpoint: req.originalUrl },
            ip       : req.ip,
            userAgent: req.headers['user-agent'],
            success  : false
        });
        // 400 and not 401: the session is still valid, and the client redirects to /login on 401
        return res.status(400).json({ error: 'Current password is incorrect.' });
    }
    next();
};

module.exports = { requireAuth, requirePassword, requireSession };
