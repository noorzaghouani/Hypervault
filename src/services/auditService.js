'use strict';
const pool          = require('../config/db');
const { MINUTE }    = require('../config/security');
const AuditCopy     = require('./auditCopy');
const CryptoService = require('./cryptoService');

const ROLE_LABELS = { super_admin: 'Super Admin', hr_manager: 'HR Manager', employee: 'Employee', all: 'All roles' };
const roleLabel   = (role) => ROLE_LABELS[role] || role || '';

const docLabel    = (id) => `#${String(id || '').slice(0, 8)}`;
const peopleLabel = (names) => names ? `: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}` : '';
const accessLabel = (d) => `[${d.classification || 'PRIVATE'}${d.classification === 'SHARED WITH' ? ` -> ${roleLabel(d.sharedWith)}${peopleLabel(d.recipients)}` : ''}]`;

const fit = (text, length) => text?.slice(0, length) ?? null;

const FIELDS = ['logged_at', 'user_id', 'action', 'details', 'ip_address', 'user_agent', 'success', 'hmac'];
const sealOf = (previousHmac, { logged_at, user_id, action, details, ip_address, user_agent, success }) => CryptoService.generateHMAC(
    `audit:${JSON.stringify([previousHmac, logged_at, user_id, action, details, ip_address, user_agent, Boolean(success)])}`
);

const LOCK = `hypervault_audit:${process.env.DB_NAME || 'hypervault_db'}`.slice(0, 64);

const append = async (entry) => {
    const connection = await pool.getConnection();
    try {
        const [[{ locked }]] = await connection.query('SELECT GET_LOCK(?, 10) AS locked', [LOCK]);
        if (locked !== 1) throw new Error('The audit trail is locked by another program.');

        const [[latest]] = await connection.query('SELECT hmac FROM audit_logs ORDER BY id DESC LIMIT 1');
        const previous   = latest?.hmac ?? '';
        const row        = { logged_at: new Date().toISOString(), ...entry };
        row.hmac         = sealOf(previous, row);

        const [{ insertId }] = await connection.execute(
            `INSERT INTO audit_logs (${FIELDS.join(', ')}) VALUES (${FIELDS.map(() => '?').join(', ')})`,
            FIELDS.map(field => row[field])
        );
        await AuditCopy.add({ id: insertId, ...row }, previous,
            async (id) => (await connection.query('SELECT * FROM audit_logs WHERE id > ? ORDER BY id', [id]))[0]);
    } finally {
        await connection.query('DO RELEASE_LOCK(?)', [LOCK]).catch(() => {});
        connection.release();
    }
};

let queue = Promise.resolve();
const inTurn = (work) => {
    const done = queue.then(work);
    queue = done.catch(() => {});
    return done;
};

const recent = new Map();

class AuditService {
    static log({ action, userId = null, details = null, ip = null, userAgent = null, success = true }) {
        return inTurn(() => append({
            user_id: userId, action, details: details ? JSON.stringify(details) : null,
            ip_address: fit(ip, 45), user_agent: fit(userAgent, 255), success: Boolean(success)
        }));
    }

    static record(req, action, details = null, success = true, userId = req.user?.id ?? null) {
        if (details?.endpoint) details = { ...details, endpoint: details.endpoint.slice(0, 200) };
        return AuditService.log({ action, userId, details, success, ip: req.ip, userAgent: req.headers['user-agent'] });
    }

    static async recordOnce(req, action, details) {
        const key = `${action}|${req.ip}`, now = Date.now();
        if (now - (recent.get(key) ?? 0) < MINUTE) return;
        if (recent.size >= 10000) recent.clear();
        recent.set(key, now);
        await AuditService.record(req, action, details, false);
    }

    static unknownName(typed) {
        return `unknown name ${CryptoService.generateHMAC(`login:${typed.toLowerCase()}`).slice(0, 12)}`;
    }

    static sealOf = sealOf;
    static startNewCopy = () => inTurn(() => AuditCopy.startAgain());

    static verify() {
        return inTurn(async () => {
            let previous = '', lastId = 0;
            for (;;) {
                const [rows] = await pool.query('SELECT * FROM audit_logs WHERE id > ? ORDER BY id LIMIT 5000', [lastId]);
                if (rows.length === 0) break;
                for (const row of rows) {
                    if (sealOf(previous, row) !== row.hmac) return 'changed';
                    previous = row.hmac;
                }
                lastId = rows.at(-1).id;
            }

            const { entries, first, last, problem } = await AuditCopy.summary();
            const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM audit_logs WHERE id >= ?', [first?.id ?? 0]);
            if (problem || entries < total) return 'late';
            return entries > total || (last?.hmac ?? '') !== previous ? 'erased' : null;
        });
    }

    static async getRecent(limit) {
        const [rows] = await pool.query(
            `SELECT al.id, al.logged_at AS timestamp, al.action, al.details, al.success, u.username, u.role
             FROM audit_logs al
             LEFT JOIN users u ON al.user_id = u.id
             ORDER BY al.id DESC
             LIMIT ?`,
            [limit]
        );
        return rows;
    }

    static async getPaginated(page, limit) {
        const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM audit_logs');
        const totalPages    = Math.max(1, Math.ceil(total / limit));

        const [rows] = await pool.query(
            `SELECT al.id, al.logged_at AS timestamp, al.action, al.details, al.success, u.username, u.role
             FROM audit_logs al
             LEFT JOIN users u ON al.user_id = u.id
             ORDER BY al.id DESC
             LIMIT ? OFFSET ?`,
            [limit, (page - 1) * limit]
        );
        return { logs: rows, page, limit, total, totalPages };
    }

    static async getStats() {
        const [rows] = await pool.execute(
            `SELECT action, COUNT(*) AS count FROM audit_logs GROUP BY action ORDER BY count DESC`
        );
        return rows;
    }

    static async getAllForExport() {
        const [rows] = await pool.execute(
            `SELECT al.id, al.logged_at AS timestamp, al.action, u.username, u.role, al.success, al.ip_address, al.user_agent, al.details
             FROM audit_logs al
             LEFT JOIN users u ON al.user_id = u.id
             ORDER BY al.id DESC`
        );
        return rows;
    }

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
                return d.targetUsername
                    ? `ALERT: the account "${d.targetUsername}" was modified outside HyperVault and is blocked`
                    : `ALERT: file ${docLabel(d.docId)} was modified outside HyperVault (${d.part || 'record'})`;
            case 'LOGIN_SUCCESS':
                return `User logged in successfully`;
            case 'LOGIN_FAILED':
                return `Login failed: ${d.reason || 'Invalid credentials'} ${d.attempts ? `(attempt ${d.attempts})` : ''} ${d.identifier ? `[${d.identifier}]` : ''}`;
            case 'LOGIN_BLOCKED':
                return `Too many wrong passwords for one name from this address: blocked for 15 minutes ${d.identifier ? `[${d.identifier}]` : ''}`;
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
                return d.failures
                    ? `ALERT: ${d.failures} wrong passwords from several addresses. New addresses are refused for 15 minutes`
                    : `Account locked after 5 failed attempts`;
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
            case 'LIMIT_REACHED':
                return `Too many requests refused [${d.endpoint || ''}]`;
            case 'CSRF_REFUSED':
                return `Request refused without a valid CSRF token [${d.endpoint || ''}]`;
            case 'SESSION_REFUSED':
                return `Forged session token refused [${d.endpoint || ''}]`;
            case 'INVALID_REQUEST':
                return `Request that the interface never sends refused: ${d.reason || ''}`;
            case 'ACCOUNT_REPAIRED':
                return `Account "${d.targetUsername || ''}" checked and sealed again from the command line, with a new temporary password`;
            case 'AUDIT_TRAIL_ACCEPTED':
                return `The audit trail was accepted as it is from the command line (${d.problem || 'no problem'})`;
            case 'KEYS_REPLACED':
                return `New keys: ${(d.keys || []).join(', ')}. ${d.documents ?? 0} document(s) encrypted and signed again`;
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
