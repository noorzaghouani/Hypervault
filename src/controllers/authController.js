'use strict';
const { COOKIE_OPTIONS, PENDING_COOKIE, SESSION_COOKIE } = require('../config/cookies');
const { MAX_ACCOUNT_FAILURES, PENDING_LOGIN_MS } = require('../config/security');
const { refuseTampered } = require('../middlewares/authMiddleware');
const SessionModel       = require('../models/sessionModel');
const UserModel          = require('../models/userModel');
const AccountService     = require('../services/accountService');
const AuditService       = require('../services/auditService');
const CryptoService      = require('../services/cryptoService');
const LoginGuard         = require('../services/loginGuard');
const SessionService     = require('../services/sessionService');
const TokenService       = require('../services/tokenService');
const ValidationService  = require('../services/validationService');

const DUMMY_HASH = '$argon2id$v=19$m=65536,p=4,t=3$C6KJicthLjMrTP893Q3nlQ$qTIS4d0vfhOhvp30z+hHLOFywyfOwlEWGpKLohJxrys';

const login = async (req, res) => {
    const identifier = ValidationService.sanitize(req.body.email || req.body.username || req.body.identifier);
    const password   = req.body.password;
    if (!identifier || !password) {
        return res.status(400).json({ error: 'Please enter your corporate email or username and password.' });
    }

    const user = await UserModel.findByIdentifier(identifier);
    const name = user?.username ?? AuditService.unknownName(identifier);

    if (!LoginGuard.take(identifier, req.ip)) {
        await AuditService.recordOnce(req, 'LOGIN_BLOCKED', { identifier: name });
        return res.status(429).json({ error: 'Too many wrong passwords for this name. Wait 15 minutes, then try again.' });
    }
    if (user && !AccountService.isIntact(user)) return refuseTampered(req, res, user);

    const mayTry = Boolean(user?.is_active) && LoginGuard.take(LoginGuard.accountOf(user), req.ip) && await UserModel.takeAttempt(user.id, req.ip);
    const valid  = await CryptoService.verifyPassword(password, mayTry ? user.password_hash : DUMMY_HASH);
    if (!mayTry || !valid) {
        await AuditService.record(req, 'LOGIN_FAILED', user ? null : { identifier: name }, false, user?.id);
        if (mayTry && await UserModel.closeIfAttacked(user.id)) {
            await AuditService.record(req, 'ACCOUNT_LOCKED', { failures: MAX_ACCOUNT_FAILURES }, false, user.id);
        }
        return res.status(401).json({ error: 'Invalid credentials.' });
    }

    LoginGuard.clear(identifier, req.ip);
    LoginGuard.clear(LoginGuard.accountOf(user), req.ip);
    await UserModel.resetAttempts(user.id);

    if (user.password_expires_at && user.password_expires_at < new Date().toISOString()) {
        await AuditService.record(req, 'LOGIN_FAILED', { reason: 'The temporary password has expired' }, false, user.id);
        return res.status(401).json({ error: 'This temporary password has expired. Ask an administrator for a new one.' });
    }

    if (user.passkeys.length === 0) return SessionService.logIn(req, res, user, 'LOGIN_SUCCESS');

    await AuditService.record(req, 'LOGIN_WEBAUTHN_REQUIRED', null, true, user.id);
    res.cookie(PENDING_COOKIE, TokenService.create('pending', user.id, PENDING_LOGIN_MS), { ...COOKIE_OPTIONS, maxAge: PENDING_LOGIN_MS });
    res.json({ requiresWebAuthn: true, message: 'Password accepted. Biometric verification required.' });
};

const logout = async (req, res) => {
    await SessionModel.close(req.user.id);
    await AuditService.record(req, 'LOGOUT');
    res.clearCookie(SESSION_COOKIE, COOKIE_OPTIONS);
    res.json({ success: true });
};

const me = (req, res) => {
    res.json({ user: UserModel.toClient(req.user) });
};

const changePassword = async (req, res) => {
    const { current_password: current, new_password: next, confirm_password: confirmation } = req.body;

    const refuse = async (reason) => {
        await AuditService.record(req, 'PASSWORD_CHANGE_FAILED', { reason }, false);
        res.status(400).json({ error: reason });
    };
    if (next !== confirmation) return refuse('New passwords do not match.');

    const { password_hash } = await UserModel.findById(req.user.id);
    if (!await CryptoService.verifyPassword(current, password_hash)) return refuse('Current password is incorrect.');
    req.passwordConfirmed = true;

    if (next === current) return refuse('The new password must be different from the current one.');
    const problem = ValidationService.problemWithPassword(next, req.user);
    if (problem) return refuse(problem);

    await AccountService.setPassword(req.user.id, next);
    await SessionService.open(res, req.user.id, req.ip);
    await AuditService.record(req, 'PASSWORD_CHANGED');

    res.json({ success: true, message: 'Password changed successfully. Hashed with Argon2id.' });
};

module.exports = { login, logout, me, changePassword };
