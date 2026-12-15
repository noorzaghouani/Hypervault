'use strict';
const jwt               = require('jsonwebtoken');
const UserModel         = require('../models/userModel');
const SessionModel      = require('../models/sessionModel');
const AuditService      = require('../services/auditService');
const CryptoService     = require('../services/cryptoService');
const SessionService    = require('../services/sessionService');
const ValidationService = require('../services/validationService');
const WebAuthnModel     = require('../models/webAuthnModel');

const LOCKOUT_THRESHOLD = 5;

// Dummy Argon2id hash used to normalize response time when user doesn't exist
// (prevents timing-based account enumeration)
const DUMMY_HASH = '$argon2id$v=19$m=65536,t=3,p=4$dummysaltdummysalt$dummyhash00000000000000000000000000000000000000000000';

const getIp = (req) => req.ip || req.connection?.remoteAddress || 'unknown';
const getUA = (req) => req.headers['user-agent'] || 'unknown';

// ── POST /api/auth/login ──────────────────────────────────────────────────────
const login = async (req, res) => {
    const ip         = getIp(req);
    const ua         = getUA(req);
    const identifier = ValidationService.sanitize(req.body.email || req.body.username || req.body.identifier || '');
    const pwd        = req.body.password || '';

    if (!identifier || !pwd) {
        return res.status(400).json({ error: 'Please enter your corporate email or username and password.' });
    }

    const user = await UserModel.findByIdentifier(identifier);

    if (!user || !user.is_active) {
        // Run dummy verify to match timing of a real Argon2id check (anti-enumeration)
        await CryptoService.verifyPassword(pwd, DUMMY_HASH).catch(() => {});
        await AuditService.log({ action: 'LOGIN_FAILED', ip, userAgent: ua, details: { identifier: identifier.slice(0, 100) }, success: false });
        return res.status(401).json({ error: 'Invalid credentials.' });
    }

    if (user.locked_until && new Date(user.locked_until) > new Date()) {
        const mins = Math.ceil((new Date(user.locked_until) - new Date()) / 60000);
        await AuditService.log({ action: 'ACCOUNT_LOCKED_ATTEMPT', userId: user.id, ip, userAgent: ua, success: false });
        return res.status(423).json({ error: `Account locked. Try again in ${mins} minute(s).` });
    }

    const valid = await CryptoService.verifyPassword(pwd, user.password_hash);
    if (!valid) {
        const attempts = await UserModel.incrementFailedAttempts(user.id);
        const locked   = attempts >= LOCKOUT_THRESHOLD;
        if (locked) await UserModel.lockAccount(user.id);   // first: the lock must not depend on the log

        await AuditService.log({ action: 'LOGIN_FAILED', userId: user.id, details: { attempts }, ip, userAgent: ua, success: false });
        if (locked) {
            await AuditService.log({ action: 'ACCOUNT_LOCKED', userId: user.id, ip, userAgent: ua, success: false });
            return res.status(423).json({ error: 'Account locked after 5 failed attempts. Try again in 15 minutes.' });
        }
        return res.status(401).json({ error: 'Invalid credentials.' });
    }

    await UserModel.resetFailedAttempts(user.id);

    // Automatic migration bcrypt → Argon2id
    if (CryptoService.needsRehash(user.password_hash)) {
        try {
            const newHash = await CryptoService.hashPassword(pwd);
            await UserModel.updatePassword(user.id, newHash, user.must_change_password);
        } catch {}
    }

    // ── WebAuthn gate: the user has a registered passkey ───────────────────────
    const hasPasskey = await WebAuthnModel.hasCredentials(user.id);
    if (hasPasskey) {
        // Issue a temporary token (5 min) for the second step: passkey or recovery code
        const pendingToken = jwt.sign(
            { id: user.id, pendingWebAuthn: true },
            process.env.JWT_SECRET,
            { expiresIn: '5m' }
        );
        res.cookie('jwt_pending', pendingToken, {
            httpOnly: true,
            sameSite: 'strict',
            secure  : true,   // server always runs HTTPS
            maxAge  : 5 * 60 * 1000
        });
        await AuditService.log({ action: 'LOGIN_WEBAUTHN_REQUIRED', userId: user.id, ip, userAgent: ua, success: true });
        return res.json({ requiresWebAuthn: true, message: 'Password accepted. Biometric verification required.' });
    }
    // ──────────────────────────────────────────────────────────────────────────

    // Logged before the session is opened: no access without an audit trace
    await UserModel.updateLastLogin(user.id, ip);
    await AuditService.log({ action: 'LOGIN_SUCCESS', userId: user.id, ip, userAgent: ua, success: true });
    await SessionService.open(res, user.id, ip);

    res.json({ success: true, user: UserModel.toClient(user) });
};

// ── POST /api/auth/logout ─────────────────────────────────────────────────────
const logout = async (req, res) => {
    if (req.user?.id) {
        await SessionModel.invalidateAll(req.user.id);
        await AuditService.log({ action: 'LOGOUT', userId: req.user.id, ip: getIp(req), userAgent: getUA(req), success: true });
    }
    res.clearCookie('jwt', { httpOnly: true, sameSite: 'strict', secure: true });
    res.json({ success: true });
};

// ── GET /api/auth/me ──────────────────────────────────────────────────────────
const me = (req, res) => {
    res.json({ user: UserModel.toClient(req.user) });
};

// ── POST /api/auth/change-password ───────────────────────────────────────────
const changePassword = async (req, res) => {
    const ip         = getIp(req);
    const ua         = getUA(req);
    const currentPwd = req.body.current_password || '';
    const newPwd     = req.body.new_password || '';
    const confirmPwd = req.body.confirm_password || '';

    if (newPwd !== confirmPwd) {
        await AuditService.log({ action: 'PASSWORD_CHANGE_FAILED', userId: req.user.id, details: { reason: 'Passwords do not match' }, ip, userAgent: ua, success: false });
        return res.status(400).json({ error: 'New passwords do not match.' });
    }

    const strength = ValidationService.isStrongPassword(newPwd);
    const reason   = newPwd === currentPwd ? 'The new password must be different from the current one.' : strength.reason;
    if (reason) {
        await AuditService.log({ action: 'PASSWORD_CHANGE_FAILED', userId: req.user.id, details: { reason }, ip, userAgent: ua, success: false });
        return res.status(400).json({ error: reason });
    }

    const user = await UserModel.findById(req.user.id);
    const validCurrent = await CryptoService.verifyPassword(currentPwd, user.password_hash);
    if (!validCurrent) {
        await AuditService.log({ action: 'PASSWORD_CHANGE_FAILED', userId: req.user.id, details: { reason: 'Incorrect current password' }, ip, userAgent: ua, success: false });
        // 400 and not 401: the session is still valid, and the client redirects to /login on 401
        return res.status(400).json({ error: 'Current password is incorrect.' });
    }

    // Hash with Argon2id
    const newHash = await CryptoService.hashPassword(newPwd);
    await UserModel.updatePassword(req.user.id, newHash, false);

    // Revoke every session, including a stolen copy of this one, and keep the user logged in with a new token
    await SessionService.open(res, req.user.id, ip);
    await AuditService.log({ action: 'PASSWORD_CHANGED', userId: req.user.id, ip, userAgent: ua, success: true });

    res.json({ success: true, message: 'Password changed successfully. Hashed with Argon2id.' });
};

module.exports = { login, logout, me, changePassword };
