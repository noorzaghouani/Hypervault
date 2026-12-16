'use strict';
const { SESSION_MAX_MS } = require('../config/security');
const { COOKIE_OPTIONS, PENDING_COOKIE, SESSION_COOKIE } = require('../config/cookies');
const SessionModel = require('../models/sessionModel');
const UserModel    = require('../models/userModel');
const AuditService = require('./auditService');
const TokenService = require('./tokenService');

class SessionService {
    static async logIn(req, res, user, action, details) {
        await UserModel.updateLastLogin(user.id, req.ip);
        await AuditService.record(req, action, details, true, user.id);

        res.clearCookie(PENDING_COOKIE, COOKIE_OPTIONS);
        await SessionService.open(res, user.id, req.ip);
        res.json({ success: true, user: UserModel.toClient(user) });
    }

    static async open(res, userId, ip) {
        const token = TokenService.create('session', userId, SESSION_MAX_MS);
        await SessionModel.create(userId, token, ip);
        res.cookie(SESSION_COOKIE, token, COOKIE_OPTIONS);
    }
}

module.exports = SessionService;
