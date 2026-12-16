'use strict';
const UserModel         = require('../models/userModel');
const AccountService    = require('../services/accountService');
const AuditService      = require('../services/auditService');
const LoginGuard        = require('../services/loginGuard');
const Refusal           = require('../services/refusal');
const ValidationService = require('../services/validationService');

const ROLES = ['super_admin', 'hr_manager', 'employee'];

const targetOf = (req) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) throw new Refusal(400, 'Invalid user ID.');
    return id;
};

const checkRole = async (req, role) => {
    if (ROLES.includes(role)) return;
    await AuditService.recordOnce(req, 'INVALID_REQUEST', { reason: 'unknown role' });
    throw new Refusal(400, 'Invalid role.');
};

const isLocked = (user) => LoginGuard.isBlocked(user) || Boolean(user.locked_until && new Date(user.locked_until) > new Date());

const listUsers = async (req, res) => {
    const users = (await UserModel.findAll()).map(user => ({
        id                  : user.id,
        username            : user.username,
        email               : user.email,
        role                : user.role,
        is_active           : Boolean(user.is_active),
        must_change_password: Boolean(user.must_change_password),
        has_passkey         : user.passkeys.length > 0,
        locked              : isLocked(user),
        tampered            : !AccountService.isIntact(user),
        last_login          : user.last_login
    }));
    res.json({ users: users.reverse() });
};

const createUser = async (req, res) => {
    const username = ValidationService.sanitize(req.body.username);
    const email    = ValidationService.sanitize(req.body.email).toLowerCase();
    const role     = req.body.role || 'employee';

    await checkRole(req, role);
    if (!ValidationService.isValidUsername(username)) throw new Refusal(400, 'Username must be 3-30 alphanumeric characters.');
    if (!ValidationService.isValidEmail(email))       throw new Refusal(400, 'Invalid email address.');

    let account;
    try {
        account = await AccountService.create({ username, email, role });
    } catch (err) {
        if (err.code !== 'ER_DUP_ENTRY') throw err;
        throw new Refusal(409, `${/for key '(\w+\.)?username'/.test(err.sqlMessage) ? 'Username' : 'Email'} already registered.`);
    }
    await AuditService.record(req, 'USER_CREATED', { createdUserId: account.id, username, role, email });

    res.status(201).json({ success: true, userId: account.id, username, tempPassword: account.tempPassword });
};

const updateRole = async (req, res) => {
    const targetId = targetOf(req), newRole = req.body.role;
    await checkRole(req, newRole);

    await AccountService.setRole(targetId, newRole);
    await AuditService.record(req, 'ROLE_CHANGED', { targetId, newRole });
    res.json({ success: true, message: `Role updated to ${newRole}.` });
};

const toggleActive = async (req, res) => {
    const targetId = targetOf(req);
    const isActive = await AccountService.toggleActive(targetId);
    await AuditService.record(req, isActive ? 'ACCOUNT_ENABLED' : 'ACCOUNT_DISABLED', { targetId });
    res.json({ success: true, isActive });
};

const unlockUser = async (req, res) => {
    const user = await UserModel.findById(targetOf(req));
    if (!user) throw new Refusal(404, 'User not found.');

    LoginGuard.unblock(user);
    await UserModel.resetAttempts(user.id);
    await AuditService.record(req, 'ACCOUNT_UNLOCKED', { targetId: user.id });
    res.json({ success: true, message: 'Account unlocked.' });
};

const resetPassword = async (req, res) => {
    const targetId = targetOf(req);
    if (targetId === req.user.id) throw new Refusal(400, 'Change your own password from the Change Password page.');

    const { username, tempPassword } = await AccountService.resetPassword(targetId);
    LoginGuard.unblock(await UserModel.findById(targetId));
    await AuditService.record(req, 'PASSWORD_RESET', { targetUserId: targetId, targetUsername: username });
    res.json({ success: true, tempPassword, username });
};

const resetPasskey = async (req, res) => {
    const targetId = targetOf(req);
    if (targetId === req.user.id) throw new Refusal(400, 'Manage your own passkey from the Biometric Passkey page.');

    const removed = await AccountService.removePasskeys(targetId, { closeSessions: true });
    if (removed === 0) throw new Refusal(409, 'This user has no passkey.');

    const { username } = await UserModel.findById(targetId);
    await AuditService.record(req, 'PASSKEY_RESET', { targetId, targetUsername: username });
    res.json({ success: true, message: `${username} can log in with their password and register a new phone.` });
};

module.exports = { listUsers, createUser, updateRole, toggleActive, unlockUser, resetPassword, resetPasskey };
