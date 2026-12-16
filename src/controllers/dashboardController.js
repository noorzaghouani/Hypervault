'use strict';
const pool            = require('../config/db');
const DocumentModel   = require('../models/documentModel');
const UserModel       = require('../models/userModel');
const AccountService  = require('../services/accountService');
const Antivirus       = require('../services/antivirus');
const AuditService    = require('../services/auditService');
const DocumentService = require('../services/documentService');
const LoginGuard      = require('../services/loginGuard');
const RecoveryCodeService = require('../services/recoveryCodeService');

const TRAIL_PROBLEMS = {
    changed: 'Entries were changed, added or removed',
    erased : 'Entries were erased: the copy outside the database still has them',
    late   : 'The copy outside the database is not up to date'
};

let integrityCache = { timestamp: 0 };

const invalidateIntegrityCache = () => { integrityCache.timestamp = 0; };

const checkIntegrity = async () => {
    if (Date.now() - integrityCache.timestamp >= 30000) {
        integrityCache = {
            timestamp: Date.now(),
            failures : await DocumentService.verify(await DocumentModel.findAll()),
            trail    : await AuditService.verify()
        };
    }
    return integrityCache;
};

const midnight = () => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    return date.toISOString();
};

const count = async (query, values) => Object.values((await pool.query(query, values))[0][0])[0];

const plural = (number, word) => `${number} ${word}${number > 1 ? 's' : ''}`;

const getDashboard = async (req, res) => {
    if (req.user.role !== 'super_admin') {
        return res.json({
            isSuperAdmin: false,
            stats       : { totalDocuments: await count('SELECT COUNT(*) FROM documents WHERE user_id = ?', [req.user.id]) }
        });
    }

    const users    = await UserModel.findAll();
    const tampered = users.filter(user => !AccountService.isIntact(user));
    const inactive = users.filter(user => !user.is_active);
    const locked   = users.filter(user => LoginGuard.isBlocked(user) || (user.locked_until && new Date(user.locked_until) > new Date()));
    const exposed  = users.filter(user => user.is_active && user.passkeys.length === 0);
    const refused  = await count("SELECT COUNT(*) FROM audit_logs WHERE action = 'UNAUTHORIZED_ACCESS' AND logged_at >= ?", [midnight()]);
    const { failures, trail } = await checkIntegrity();
    const trailAltered = ['changed', 'erased'].includes(trail);

    const classCounts = { PRIVATE: 0, 'SHARED WITH': 0, PUBLIC: 0 };
    for (const row of (await pool.query('SELECT classification, COUNT(*) AS total FROM documents GROUP BY classification'))[0]) {
        classCounts[row.classification] = row.total;
    }

    const altered = failures.hmac + tampered.length + (trailAltered ? 1 : 0);
    const pillar  = (name, status, sub) => ({ name, status, level: 'nominal', sub });
    const pillars = {
        aes      : pillar('AES-256-GCM', 'Active',    'Encrypted files'),
        hmac     : pillar('HMAC-SHA256', 'Verified',  'Documents, accounts, trail'),
        signature: pillar('Ed25519',     'Enforced',  'Signatures'),
        zeroTrust: pillar('Zero Trust',  'Nominal',   'Access Guard'),
        rbac     : pillar('RBAC Matrix', 'Compliant', '3 Roles Strict')
    };
    if (failures.aes > 0)       Object.assign(pillars.aes,       { status: 'Tampered', level: 'critical', sub: plural(failures.aes, 'unreadable file'), failures: failures.aes });
    if (altered > 0)            Object.assign(pillars.hmac,      { status: 'Tampered', level: 'critical', sub: plural(altered, 'broken seal'), failures: altered });
    if (failures.signature > 0) Object.assign(pillars.signature, { status: 'Invalid',  level: 'critical', sub: plural(failures.signature, 'wrong signature'), failures: failures.signature });
    if (locked.length > 0)        Object.assign(pillars.zeroTrust, { status: 'Lockout Active', level: 'warning', sub: plural(locked.length, 'account') + ' locked' });
    else if (inactive.length > 0) Object.assign(pillars.zeroTrust, { status: 'Review Needed',  level: 'warning', sub: plural(inactive.length, 'disabled account') });
    if (refused > 0)              Object.assign(pillars.rbac,      { status: `${refused} Blocked`, level: 'warning', sub: 'Refused today' });

    const broken = [
        failures.documents > 0 && plural(failures.documents, 'document') + ' altered',
        tampered.length > 0    && plural(tampered.length, 'account') + ' altered',
        trailAltered           && 'audit trail altered'
    ].filter(Boolean);

    let health = { healthLevel: 'nominal', healthBadge: 'Subsystems Nominal', healthMessage: 'Health score • No tampering detected' };
    if (broken.length > 0)        health = { healthLevel: 'critical', healthBadge: 'CRITICAL: Data Tampering', healthMessage: `Modified outside HyperVault: ${broken.join(', ')}` };
    else if (locked.length > 0)   health = { healthLevel: 'warning', healthBadge: 'WARNING: Account Lockout', healthMessage: `${plural(locked.length, 'account')} stopped after too many wrong passwords` };
    else if (refused > 0)         health = { healthLevel: 'warning', healthBadge: 'WARNING: Access Intercepted', healthMessage: `${plural(refused, 'forbidden request')} refused today` };
    else if (trail === 'late')    health = { healthLevel: 'warning', healthBadge: 'WARNING: Audit Copy Late', healthMessage: TRAIL_PROBLEMS.late };

    const healthScore = Math.max(15, 100
        - (failures.aes > 0 ? 35 : 0) - (altered > 0 ? 30 : 0) - (failures.signature > 0 ? 20 : 0)
        - 15 * locked.length - Math.min(20, refused * 5) - Math.min(10, inactive.length * 2) - (trail === 'late' ? 5 : 0));

    const task = (priority, priorityClass, title, subtitle, actionUrl) => ({ priority, priorityClass, title, subtitle, actionUrl });
    const pendingSecurityTasks = [
        failures.documents > 0 && task('CRITICAL', 'rose', 'Document Tampering Detected', `${plural(failures.documents, 'document')} modified outside HyperVault`, '/documents'),
        tampered.length > 0    && task('CRITICAL', 'rose', 'Account Tampering Detected', `Blocked: ${tampered.map(({ username }) => username).join(', ')}`, '/admin/users'),
        trail                  && task(trailAltered ? 'CRITICAL' : 'HIGH PRIORITY', trailAltered ? 'rose' : 'amber', trailAltered ? 'Audit Trail Altered' : 'Audit Copy Late', TRAIL_PROBLEMS[trail], '/audit/logs'),
        req.user.passkeys.length > 0 && await RecoveryCodeService.countLeft(req.user.id) === 0
                               && task('HIGH PRIORITY', 'amber', 'No Recovery Codes', 'Losing your phone would lock you out', '/security'),
        locked.length > 0      && task('HIGH PRIORITY', 'amber', 'Account Lockout Detected', `${plural(locked.length, 'account')} currently locked`, '/admin/users'),
        exposed.length > 0     && task('RECOMMENDED', 'indigo', 'Accounts Without a Passkey', `${plural(exposed.length, 'user')} protected by a password only`, '/admin/users'),
        !Antivirus.isConfigured() && task('RECOMMENDED', 'indigo', 'No Antivirus Connected', 'Files are inspected, not scanned', '/documents'),
        inactive.length > 0    && task('RECOMMENDED', 'indigo', 'Inactive Accounts', `${plural(inactive.length, 'account')} disabled`, '/admin/users'),
    ].filter(Boolean);

    res.json({
        isSuperAdmin: true,
        stats       : {
            totalUsers    : users.length,
            totalDocuments: await count('SELECT COUNT(*) FROM documents'),
            totalEvents   : await count('SELECT COUNT(*) FROM audit_logs WHERE logged_at >= ?', [midnight()])
        },
        recentLogs  : (await AuditService.getRecent(5)).map(log => ({ ...log, details: AuditService.formatLogDetails(log) })),
        actorFleet  : users.map(({ id, username, email, role, is_active }) => ({ id, username, email, role, is_active: Boolean(is_active) })),
        classCounts, pendingSecurityTasks, healthScore, ...health, pillars
    });
};

module.exports = { getDashboard, invalidateIntegrityCache };
