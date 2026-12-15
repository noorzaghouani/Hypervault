'use strict';
const crypto            = require('crypto');
const UserModel         = require('../models/userModel');
const SessionModel      = require('../models/sessionModel');
const AccountService    = require('../services/accountService');
const AuditService      = require('../services/auditService');
const CryptoService     = require('../services/cryptoService');
const SessionService    = require('../services/sessionService');
const ValidationService = require('../services/validationService');

// ── Helper: validate numeric route param ──────────────────────────────────────
const parseId = (param) => {
    const id = parseInt(param, 10);
    return (isNaN(id) || id < 1) ? null : id;
};

// ── GET /api/admin/users ──────────────────────────────────────────────────────
const listUsers = async (req, res) => {
    try {
        const users = await UserModel.findAll();
        res.json({ users });
    } catch {
        res.status(500).json({ error: 'Failed to retrieve users.' });
    }
};

// ── POST /api/admin/users/:id/unlock ─────────────────────────────────────────
const unlockUser = async (req, res) => {
    try {
        const targetId = parseId(req.params.id);
        if (!targetId) return res.status(400).json({ error: 'Invalid user ID.' });
        await UserModel.unlock(targetId);
        await AuditService.log({ action: 'ACCOUNT_UNLOCKED', userId: req.user.id, details: { targetId }, ip: req.ip, userAgent: req.headers['user-agent'], success: true });
        res.json({ success: true, message: 'Account unlocked.' });
    } catch {
        res.status(500).json({ error: 'Failed to unlock account.' });
    }
};

// ── POST /api/admin/users/:id/role ────────────────────────────────────────────
const updateRole = async (req, res) => {
    try {
        const targetId = parseId(req.params.id);
        if (!targetId) return res.status(400).json({ error: 'Invalid user ID.' });
        const newRole  = req.body.role;
        const allowed  = ['super_admin', 'hr_manager', 'employee'];
        if (!allowed.includes(newRole)) return res.status(400).json({ error: 'Invalid role.' });

        const target = await UserModel.findById(targetId);
        if (!target) return res.status(404).json({ error: 'User not found.' });

        // Guard: prevent demoting the last active super_admin
        if (target.role === 'super_admin' && newRole !== 'super_admin') {
            const count = await UserModel.countActiveSuperAdmins();
            if (count <= 1) {
                return res.status(409).json({ error: 'Cannot demote the last active super_admin.' });
            }
        }

        await UserModel.updateRole(targetId, newRole);
        if (target.role !== newRole) await SessionModel.invalidateAll(targetId);   // new privileges require a new login
        await AuditService.log({ action: 'ROLE_CHANGED', userId: req.user.id, details: { targetId, newRole }, ip: req.ip, userAgent: req.headers['user-agent'], success: true });
        res.json({ success: true, message: `Role updated to ${newRole}.` });
    } catch {
        res.status(500).json({ error: 'Failed to update role.' });
    }
};

// ── POST /api/admin/users/:id/toggle ─────────────────────────────────────────
const toggleActive = async (req, res) => {
    try {
        const targetId = parseId(req.params.id);
        if (!targetId) return res.status(400).json({ error: 'Invalid user ID.' });
        const target   = await UserModel.findById(targetId);
        if (!target) return res.status(404).json({ error: 'User not found.' });

        // Guard: prevent disabling the last active super_admin
        if (target.role === 'super_admin' && target.is_active) {
            const count = await UserModel.countActiveSuperAdmins();
            if (count <= 1) {
                return res.status(409).json({ error: 'Cannot disable the last active super_admin.' });
            }
        }

        await UserModel.setActive(targetId, !target.is_active);
        if (target.is_active) await SessionModel.invalidateAll(targetId);   // re-enabling must not revive old sessions
        const action = target.is_active ? 'ACCOUNT_DISABLED' : 'ACCOUNT_ENABLED';
        await AuditService.log({ action, userId: req.user.id, details: { targetId }, ip: req.ip, userAgent: req.headers['user-agent'], success: true });
        res.json({ success: true, isActive: !target.is_active });
    } catch {
        res.status(500).json({ error: 'Failed to toggle account status.' });
    }
};

// ── POST /api/admin/users ─────────────────────────────────────────────────────
const createUser = async (req, res) => {
    const username = ValidationService.sanitize(req.body.username || '');
    const email    = (req.body.email || '').trim().toLowerCase();
    const role     = req.body.role || 'employee';
    const password = req.body.password || '';

    const allowedRoles = ['super_admin', 'hr_manager', 'employee'];
    if (!allowedRoles.includes(role))            return res.status(400).json({ error: 'Invalid role.' });
    if (!ValidationService.isValidUsername(username)) return res.status(400).json({ error: 'Username must be 3-30 alphanumeric characters.' });
    if (!ValidationService.isValidEmail(email))  return res.status(400).json({ error: 'Invalid email address.' });

    const strength = ValidationService.isStrongPassword(password);
    if (!strength.valid) return res.status(400).json({ error: strength.reason });

    try {
        const existing = await UserModel.findByEmail(email);
        if (existing) return res.status(409).json({ error: 'Email already registered.' });

        const newUserId = await AccountService.create({ username, email, role, password });

        await AuditService.log({ action: 'USER_CREATED', userId: req.user.id, details: { createdUserId: newUserId, username, role, email }, ip: req.ip, userAgent: req.headers['user-agent'], success: true });

        // Return temp password in response body (NEVER in URL)
        res.status(201).json({ success: true, userId: newUserId, username, tempPassword: password, message: 'User created successfully.' });
    } catch (err) {
        // The unique keys of the users table have the last word, even on simultaneous requests
        if (err.code === 'ER_DUP_ENTRY') {
            const field = /for key '(\w+\.)?username'/.test(err.sqlMessage) ? 'Username' : 'Email';
            return res.status(409).json({ error: `${field} already registered.` });
        }
        console.error('createUser error:', err.message);
        res.status(500).json({ error: 'Failed to create user.' });
    }
};

// ── POST /api/admin/users/:id/reset-password ─────────────────────────────────
const resetPassword = async (req, res) => {
    try {
        const targetId = parseId(req.params.id);
        if (!targetId) return res.status(400).json({ error: 'Invalid user ID.' });
        const target   = await UserModel.findById(targetId);
        if (!target) return res.status(404).json({ error: 'User not found.' });

        const tempPassword = 'HyperVault#' + crypto.randomBytes(4).toString('hex') + '!' + new Date().getFullYear();
        const newHash      = await CryptoService.hashPassword(tempPassword);

        await UserModel.updatePassword(targetId, newHash, targetId !== req.user.id);   // their own: nobody else has seen it
        await UserModel.unlock(targetId);

        // Sessions opened with the old password are revoked. An admin resetting their own password
        // gets a new session, otherwise they would be logged out before reading the temp password.
        if (targetId === req.user.id) await SessionService.open(res, targetId, req.ip);
        else await SessionModel.invalidateAll(targetId);

        await AuditService.log({ action: 'PASSWORD_RESET', userId: req.user.id, details: { targetUserId: targetId, targetUsername: target.username }, ip: req.ip, userAgent: req.headers['user-agent'], success: true });

        res.json({ success: true, tempPassword, username: target.username });
    } catch {
        res.status(500).json({ error: 'Password reset failed.' });
    }
};

// ── POST /api/admin/users/:id/reset-passkey ───────────────────────────────────
// For a user who lost their phone and has no recovery code left. The admin confirms their own password.
const resetPasskey = async (req, res) => {
    try {
        const targetId = parseId(req.params.id);
        if (!targetId) return res.status(400).json({ error: 'Invalid user ID.' });
        if (targetId === req.user.id) return res.status(400).json({ error: 'Manage your own passkey from the Biometric Passkey page.' });

        const target = await UserModel.findById(targetId);
        if (!target) return res.status(404).json({ error: 'User not found.' });

        const removed = await AccountService.resetPasskey(targetId);
        if (removed === 0) return res.status(409).json({ error: 'This user has no passkey.' });

        await AuditService.log({ action: 'PASSKEY_RESET', userId: req.user.id, details: { targetId, targetUsername: target.username }, ip: req.ip, userAgent: req.headers['user-agent'], success: true });
        res.json({ success: true, message: `${target.username} can log in with their password and register a new phone.` });
    } catch {
        res.status(500).json({ error: 'Passkey reset failed.' });
    }
};

module.exports = { listUsers, unlockUser, updateRole, toggleActive, createUser, resetPassword, resetPasskey };
