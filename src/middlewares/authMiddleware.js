'use strict';
const { COOKIE_OPTIONS, SESSION_COOKIE } = require('../config/cookies');
const SessionModel  = require('../models/sessionModel');
const UserModel     = require('../models/userModel');
const AccountService = require('../services/accountService');
const AuditService  = require('../services/auditService');
const CryptoService = require('../services/cryptoService');
const TokenService  = require('../services/tokenService');

const endSession = (res) => {
    res.clearCookie(SESSION_COOKIE, COOKIE_OPTIONS);
    res.status(401).json({ error: 'Your session has ended. Please log in again.', code: 'SESSION_ENDED' });
};

const refuseTampered = async (req, res, user) => {
    await AuditService.recordOnce(req, 'INTEGRITY_VIOLATION', { part: 'account', targetId: user.id, targetUsername: user.username });
    res.clearCookie(SESSION_COOKIE, COOKIE_OPTIONS);
    res.status(409).json({ error: AccountService.TAMPERED });
};

const requireSession = async (req, res, next) => {
    const token = req.cookies[SESSION_COOKIE];
    if (!token) return res.status(401).json({ error: 'Authentication required. Please log in.' });

    const { id, problem } = TokenService.read('session', token);
    if (problem === 'forged') await AuditService.recordOnce(req, 'SESSION_REFUSED', { endpoint: req.originalUrl });
    if (problem || !await SessionModel.isOpen(token, id)) return endSession(res);

    const user = await UserModel.findById(id);
    if (!user?.is_active) return endSession(res);
    if (!AccountService.isIntact(user)) return refuseTampered(req, res, user);

    const { username, email, role, must_change_password, passkeys } = user;
    req.user = { id, username, email, role, must_change_password, passkeys };
    next();
};

const requireOwnPassword = [requireSession, (req, res, next) => {
    if (req.user.must_change_password) return res.status(403).json({ error: 'Choose your own password first.' });
    next();
}];

const requireAuth = [...requireOwnPassword, (req, res, next) => {
    if (UserModel.needsPasskey(req.user)) return res.status(403).json({ error: 'Register a passkey first: your account requires one.' });
    next();
}];

const requirePassword = async (req, res, next) => {
    const { password_hash } = await UserModel.findById(req.user.id);
    req.passwordConfirmed = await CryptoService.verifyPassword(req.body.current_password, password_hash);
    if (req.passwordConfirmed) return next();

    await AuditService.record(req, 'REAUTH_FAILED', { endpoint: req.originalUrl }, false);
    res.status(400).json({ error: 'Current password is incorrect.' });
};

module.exports = { refuseTampered, requireAuth, requireOwnPassword, requirePassword, requireSession };
