'use strict';
const pool = require('../config/db');

// Names shown in the audit page for the roles stored in the database
const ROLE_LABELS = { super_admin: 'Super Admin', hr_manager: 'HR Manager', employee: 'Employee', all: 'All roles' };
const roleLabel   = (role) => ROLE_LABELS[role] || role || '';

// Titles and file names are confidential: the trail only shows the start of the document number
const docLabel    = (id) => `#${String(id || '').slice(0, 8)}`;
// Long lists are cut here; the CSV export has every name
const peopleLabel = (names) => names ? `: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}` : '';
const accessLabel = (d) => `[${d.classification || 'PRIVATE'}${d.classification === 'SHARED WITH' ? ` -> ${roleLabel(d.sharedWith)}${peopleLabel(d.recipients)}` : ''}]`;

// Longer values are cut: MySQL would refuse the whole entry, and the action would leave no trace
const fit = (text, length) => text?.slice(0, length) ?? null;

class AuditService {

    // ── Write log ─────────────────────────────────────────────────────────────

    static async log({ action, userId = null, details = null, ip = null, userAgent = null, success = true }) {
        await pool.execute(
            'INSERT INTO audit_logs (user_id, action, details, ip_address, user_agent, success) VALUES (?, ?, ?, ?, ?, ?)',
            [userId, action, details ? JSON.stringify(details) : null, fit(ip, 45), fit(userAgent, 255), success]
        );
    }

    // ── Read logs ─────────────────────────────────────────────────────────────

    static async getRecent(limit = 100) {
        const [rows] = await pool.query(
            `SELECT al.*, u.username, u.role
             FROM audit_logs al
             LEFT JOIN users u ON al.user_id = u.id
             ORDER BY al.id DESC
             LIMIT ?`,
            [Number(limit)]
        );
        return rows;
    }

    static async getPaginated(page = 1, limit = 10) {
        const safePage  = Math.max(1, parseInt(page, 10) || 1);
        const safeLimit = Math.max(1, parseInt(limit, 10) || 10);
        const offset    = (safePage - 1) * safeLimit;

        const [countRow] = await pool.query('SELECT COUNT(*) AS total FROM audit_logs');
        const total      = countRow[0].total;
        const totalPages = Math.max(1, Math.ceil(total / safeLimit));

        const [rows] = await pool.query(
            `SELECT al.*, u.username, u.role
             FROM audit_logs al
             LEFT JOIN users u ON al.user_id = u.id
             ORDER BY al.id DESC
             LIMIT ? OFFSET ?`,
            [safeLimit, offset]
        );

        return {
            logs: rows,
            page: safePage,
            limit: safeLimit,
            total,
            totalPages
        };
    }

    static async getStats() {
        const [rows] = await pool.execute(
            `SELECT action, COUNT(*) AS count FROM audit_logs GROUP BY action ORDER BY count DESC`
        );
        return rows;
    }

    // ── Export all logs ───────────────────────────────────────────────────────

    static async getAllForExport() {
        const [rows] = await pool.execute(
            `SELECT al.id, al.timestamp, al.action, u.username, u.role, al.success, al.ip_address, al.user_agent, al.details
             FROM audit_logs al
             LEFT JOIN users u ON al.user_id = u.id
             ORDER BY al.id DESC`
        );
        return rows;
    }

    // ── Format human-readable details ─────────────────────────────────────────

    static formatLogDetails(log) {
        let d = {};
        try {
            if (log.details) {
                d = typeof log.details === 'string' ? JSON.parse(log.details) : log.details;
            }
        } catch {
            return log.details || '—';
        }

        switch (log.action) {
            case 'DOCUMENT_CREATED':
                return `Created ${(d.fileType || '').toUpperCase()} file ${docLabel(d.docId)} ${accessLabel(d)}`;
            case 'DOCUMENT_UPDATED':
                return `Modified file ${docLabel(d.docId)} ${accessLabel(d)}${d.fileReplaced ? ' (new version of the file)' : ''}`;
            case 'DOCUMENT_DELETED':
                return `Deleted file ${docLabel(d.docId)}`;
            case 'DOCUMENT_VIEWED':
                return `Decrypted & viewed file ${docLabel(d.docId)}`;
            case 'DOCUMENT_DOWNLOADED':
                return `Decrypted & downloaded file ${docLabel(d.docId)}`;
            case 'UPLOAD_REJECTED':
                return `Upload refused: ${d.reason || ''}`;
            case 'INTEGRITY_VIOLATION':
                return `ALERT: file ${docLabel(d.docId)} was modified outside HyperVault (${d.part || 'record'})`;
            case 'LOGIN_SUCCESS':
                return `User logged in successfully`;
            case 'LOGIN_FAILED':
                return `Login failed: Invalid credentials ${d.attempts ? `(attempt ${d.attempts})` : ''} ${d.identifier ? `[${d.identifier}]` : ''}`;
            case 'LOGOUT':
                return `User logged out / session terminated`;
            case 'PASSWORD_CHANGED':
                return `User changed their password`;
            case 'PASSWORD_CHANGE_FAILED':
                return `Failed password change attempt (${d.reason || 'invalid'})`;
            case 'PASSWORD_RESET':
                return `Admin reset password for user "${d.targetUsername || d.targetUserId || ''}"`;
            case 'ROLE_CHANGED':
                return `Changed role of user #${d.targetId || ''} to [${roleLabel(d.newRole)}]`;
            case 'ACCOUNT_LOCKED':
                return `Account locked after 5 failed attempts`;
            case 'ACCOUNT_LOCKED_ATTEMPT':
                return `Attempted login to locked account`;
            case 'ACCOUNT_UNLOCKED':
                return `Account unlocked for user #${d.targetId || ''}`;
            case 'ACCOUNT_DISABLED':
                return `Account disabled for user #${d.targetId || ''}`;
            case 'ACCOUNT_ENABLED':
                return `Account re-enabled for user #${d.targetId || ''}`;
            case 'USER_CREATED':
                return `Created user "${d.username || ''}" as [${roleLabel(d.role)}]`;
            case 'USER_CREATION_FAILED':
                return `Failed user creation: ${d.reason || ''}`;
            case 'WEBAUTHN_REGISTER_INIT':
                return `WebAuthn registration initiated for "${d.username || ''}"`;
            case 'WEBAUTHN_REGISTERED':
                return `WebAuthn passkey enrolled (credential: ${d.credentialId || ''})`;
            case 'WEBAUTHN_REMOVED':
                return `WebAuthn passkey(s) removed (${d.deleted || 0} credential(s))`;
            case 'LOGIN_WEBAUTHN_REQUIRED':
                return `Password validated — WebAuthn biometric verification required`;
            case 'WEBAUTHN_LOGIN_SUCCESS':
                return `WebAuthn biometric authentication successful`;
            case 'WEBAUTHN_LOGIN_FAILED':
                return `WebAuthn biometric verification failed${d.reason ? ` (${d.reason})` : ''}`;
            case 'WEBAUTHN_REGISTER_FAILED':
                return `WebAuthn passkey enrollment refused${d.reason ? ` (${d.reason})` : ''}`;
            case 'RECOVERY_CODE_USED':
                return `Logged in with a recovery code instead of the passkey (${d.left ?? 0} left)`;
            case 'RECOVERY_CODE_FAILED':
                return `Recovery code refused${d.reason ? ` (${d.reason})` : ''}`;
            case 'RECOVERY_CODES_RENEWED':
                return `New recovery codes created`;
            case 'PASSKEY_RESET':
                return `Passkey of user "${d.targetUsername || d.targetId || ''}" removed by ${d.source || 'an admin'}`;
            case 'REAUTH_FAILED':
                return `Wrong password entered to confirm a sensitive action [${d.endpoint || ''}]`;
            case 'AUDIT_EXPORTED':
                return `Exported ${d.recordCount || 0} audit logs (${d.format || 'CSV'})`;
            case 'UNAUTHORIZED_ACCESS':
                return `BLOCKED: Forbidden access to ${d.endpoint || (d.targetDocId ? `file ${docLabel(d.targetDocId)}` : 'resource')} ${d.reason ? '(' + d.reason + ')' : ''}`;
            default:
                return log.details ? (typeof log.details === 'string' ? log.details : JSON.stringify(log.details)) : '—';
        }
    }
}

module.exports = AuditService;
