'use strict';
const pool            = require('../config/db');
const DocumentModel   = require('../models/documentModel');
const WebAuthnModel   = require('../models/webAuthnModel');
const AuditService    = require('../services/auditService');
const DocumentService = require('../services/documentService');
const RecoveryCodeService = require('../services/recoveryCodeService');

// Result of the live document checks, kept 30 seconds to reduce CPU load under frequent polling
let cryptoAuditCache = {
    timestamp: 0,
    failures: { documents: 0, aes: 0, hmac: 0, rsa: 0 }
};

const invalidateCryptoAuditCache = () => {
    cryptoAuditCache.timestamp = 0;
};

// ── GET /api/dashboard ────────────────────────────────────────────────────────
const getDashboard = async (req, res) => {
    try {
        const isSuperAdmin = req.user.role === 'super_admin';
        const [usersRow]   = await pool.query('SELECT COUNT(*) AS c FROM users');

        let totalDocs = 0, totalEvents = 0, recentLogs = [];
        let classCounts = { PRIVATE: 0, 'SHARED WITH': 0, PUBLIC: 0 };
        let pendingSecurityTasks = [], actorFleet = [];
        let healthScore = 100;
        let healthLevel = 'nominal';
        let healthBadge = 'Subsystems Nominal';
        let healthMessage = 'Health score • Zero vulnerabilities detected';
        let pillars = {
            aes:       { name: 'AES-256-GCM', status: 'Active',    level: 'nominal', sub: 'Payload Vault' },
            hmac:      { name: 'HMAC-SHA256', status: 'Verified',  level: 'nominal', sub: 'Anti-Tamper' },
            rsa:       { name: 'RSA-2048',    status: 'Enforced',  level: 'nominal', sub: 'Signatures' },
            zeroTrust: { name: 'Zero Trust',  status: 'Nominal',   level: 'nominal', sub: 'Access Guard' },
            rbac:      { name: 'RBAC Matrix', status: 'Compliant', level: 'nominal', sub: '3 Roles Strict' }
        };

        if (isSuperAdmin) {
            const [docsRow]   = await pool.query('SELECT COUNT(*) AS c FROM documents');
            const [eventsRow] = await pool.query('SELECT COUNT(*) AS c FROM audit_logs WHERE timestamp >= CURDATE()');
            totalDocs   = docsRow[0].c;
            totalEvents = eventsRow[0].c;
            recentLogs  = await AuditService.getRecent(25);

            const [classRows] = await pool.query('SELECT classification, COUNT(*) AS count FROM documents GROUP BY classification');
            for (const r of classRows) {
                if (r.classification) classCounts[r.classification] = r.count;
            }

            const [usersList] = await pool.query(
                'SELECT id, username, email, role, is_active, locked_until, last_login FROM users ORDER BY id ASC'
            );
            actorFleet = usersList;

            const locked   = usersList.filter(u => u.locked_until && new Date(u.locked_until) > new Date());
            const inactive = usersList.filter(u => !u.is_active);

            // ── 1. Live cryptographic audit (cached for 30 s to spare the CPU) ─────────
            if (Date.now() - cryptoAuditCache.timestamp >= 30000) {
                const failures = await DocumentService.verify(await DocumentModel.findAll());
                cryptoAuditCache = { timestamp: Date.now(), failures };
            }
            const { documents: tamperedDocs, aes: aesFailures, hmac: hmacFailures, rsa: rsaFailures } = cryptoAuditCache.failures;

            // ── 2. Access violations (RBAC / IDOR attempts blocked today) ──────────────
            const [rbacRow] = await pool.query(
                "SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'UNAUTHORIZED_ACCESS' AND timestamp >= CURDATE()"
            );
            const rbacViolations = rbacRow[0].c;

            // ── 3. Live status of the 5 pillars ────────────────────────────────────────
            // AES pillar
            if (aesFailures > 0) {
                pillars.aes = {
                    name: 'AES-256-GCM',
                    status: 'Tampered',
                    level: 'critical',
                    sub: `${aesFailures} Decryption Error(s)`,
                    failures: aesFailures
                };
            }

            // HMAC pillar
            if (hmacFailures > 0) {
                pillars.hmac = {
                    name: 'HMAC-SHA256',
                    status: 'Tampered',
                    level: 'critical',
                    sub: `${hmacFailures} Integrity Violation(s)`,
                    failures: hmacFailures
                };
            }

            // RSA pillar
            if (rsaFailures > 0) {
                pillars.rsa = {
                    name: 'RSA-2048',
                    status: 'Invalid',
                    level: 'critical',
                    sub: `${rsaFailures} Signature Mismatch`,
                    failures: rsaFailures
                };
            }

            // Zero Trust pillar (locked accounts)
            if (locked.length > 0) {
                pillars.zeroTrust = {
                    name: 'Zero Trust',
                    status: 'Lockout Active',
                    level: 'warning',
                    sub: `${locked.length} Account(s) Locked`,
                    lockedCount: locked.length
                };
            } else if (inactive.length > 0) {
                pillars.zeroTrust = {
                    name: 'Zero Trust',
                    status: 'Review Needed',
                    level: 'warning',
                    sub: `${inactive.length} Inactive Account(s)`,
                    lockedCount: 0
                };
            }

            // RBAC pillar (permission violations)
            if (rbacViolations > 0) {
                pillars.rbac = {
                    name: 'RBAC Matrix',
                    status: `${rbacViolations} Blocked`,
                    level: 'warning',
                    sub: 'Unauthorized Access',
                    violations: rbacViolations
                };
            }

            // ── 4. Health score and overall level ──────────────────────────────────────
            let calculatedScore = 100;
            if (aesFailures > 0)  calculatedScore -= 35;
            if (hmacFailures > 0) calculatedScore -= 30;
            if (rsaFailures > 0)  calculatedScore -= 20;
            if (locked.length > 0) calculatedScore -= (15 * locked.length);
            if (rbacViolations > 0) calculatedScore -= Math.min(20, rbacViolations * 5);
            if (inactive.length > 0) calculatedScore -= Math.min(10, inactive.length * 2);

            calculatedScore = Math.max(15, Math.min(100, calculatedScore));
            healthScore = calculatedScore;

            if (tamperedDocs > 0) {
                healthLevel   = 'critical';
                healthBadge   = 'CRITICAL: Data Tampering';
                healthMessage = `Cryptographic violation detected: ${tamperedDocs} document(s) altered!`;
            } else if (locked.length > 0) {
                healthLevel   = 'warning';
                healthBadge   = 'WARNING: Account Lockout';
                healthMessage = `${locked.length} account(s) locked out after consecutive failed attempts`;
            } else if (rbacViolations > 0) {
                healthLevel   = 'warning';
                healthBadge   = 'WARNING: Access Intercepted';
                healthMessage = `${rbacViolations} unauthorized access attempt(s) blocked by RBAC today`;
            } else if (calculatedScore < 95) {
                healthLevel   = 'warning';
                healthBadge   = 'Subsystems Degraded';
                healthMessage = 'Security posture degraded • Maintenance advised';
            }

            // Pending security tasks
            if (tamperedDocs > 0) {
                pendingSecurityTasks.push({
                    title: 'Document Tampering Detected',
                    subtitle: `${tamperedDocs} document(s) modified outside HyperVault`,
                    priority: 'CRITICAL',
                    priorityClass: 'rose',
                    actionUrl: '/documents'
                });
            }
            if (await WebAuthnModel.hasCredentials(req.user.id) && await RecoveryCodeService.countLeft(req.user.id) === 0) {
                pendingSecurityTasks.push({
                    title: 'No Recovery Codes',
                    subtitle: 'Losing your phone would lock you out',
                    priority: 'HIGH PRIORITY',
                    priorityClass: 'amber',
                    actionUrl: '/security'
                });
            }
            if (locked.length > 0) {
                pendingSecurityTasks.push({
                    title: 'Account Lockout Detected',
                    subtitle: `${locked.length} account(s) currently locked`,
                    priority: 'HIGH PRIORITY',
                    priorityClass: 'amber',
                    actionUrl: '/admin/users'
                });
            }
            if (inactive.length > 0) {
                pendingSecurityTasks.push({
                    title: 'Inactive Accounts',
                    subtitle: `${inactive.length} account(s) disabled`,
                    priority: 'RECOMMENDED',
                    priorityClass: 'indigo',
                    actionUrl: '/admin/users'
                });
            }
            pendingSecurityTasks.push({
                title: 'Review Actor Privileges (RBAC)',
                subtitle: 'Quarterly review of role matrix compliance',
                priority: 'RECOMMENDED',
                priorityClass: 'teal',
                actionUrl: '/admin/users'
            });

        } else {
            const [myDocs] = await pool.query('SELECT COUNT(*) AS c FROM documents WHERE user_id = ?', [req.user.id]);
            totalDocs = myDocs[0].c;
        }

        res.json({
            user: req.user,
            stats: { totalUsers: usersRow[0].c, totalDocuments: totalDocs, totalEvents },
            recentLogs: recentLogs.map(l => ({ ...l, details: AuditService.formatLogDetails(l) })),
            isSuperAdmin,
            classCounts,
            actorFleet,
            pendingSecurityTasks,
            healthScore,
            healthLevel,
            healthBadge,
            healthMessage,
            pillars
        });
    } catch (err) {
        console.error('Dashboard error:', err.message);
        res.status(500).json({ error: 'Internal server error' });
    }
};

module.exports = { getDashboard, invalidateCryptoAuditCache };
