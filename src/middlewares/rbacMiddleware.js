'use strict';
const AuditService = require('../services/auditService');

const requireRole = (...roles) => async (req, res, next) => {
    if (roles.includes(req.user.role)) return next();

    await AuditService.record(req, 'UNAUTHORIZED_ACCESS', { endpoint: req.originalUrl, required: roles, userRole: req.user.role }, false);
    res.status(403).json({ error: 'Access denied. Insufficient permissions.' });
};

module.exports = { requireRole };
