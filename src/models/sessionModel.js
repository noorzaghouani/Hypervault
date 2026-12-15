'use strict';
const crypto = require('crypto');
const pool   = require('../config/db');

// Hash the JWT before DB storage — raw token never persisted
// If DB leaks, attacker cannot replay sessions
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

class SessionModel {

    // ── Create ────────────────────────────────────────────────────────────────

    static async create(userId, token, expiresAt, ip) {
        await pool.execute(
            'INSERT INTO sessions (user_id, token_hash, expires_at, ip_address) VALUES (?, ?, ?, ?)',
            [userId, hashToken(token), expiresAt, ip]
        );
    }

    // ── Validate ──────────────────────────────────────────────────────────────

    // Returns the session owner as stored in DB right now, or null if the session is
    // unknown, revoked or expired, or if the account has been disabled
    static async findActiveUser(token) {
        const [rows] = await pool.execute(
            `SELECT u.id, u.username, u.email, u.role, u.must_change_password
             FROM sessions s
             JOIN users u ON u.id = s.user_id
             WHERE s.token_hash = ? AND s.is_valid = TRUE AND s.expires_at > NOW() AND u.is_active = TRUE`,
            [hashToken(token)]
        );
        return rows[0] || null;
    }

    // ── Invalidate ────────────────────────────────────────────────────────────

    static async invalidateAll(userId) {
        await pool.execute('UPDATE sessions SET is_valid = FALSE WHERE user_id = ?', [userId]);
    }

    // ── Cleanup expired/invalid sessions ─────────────────────────────────────

    static async cleanupExpired() {
        const [result] = await pool.execute(
            'DELETE FROM sessions WHERE expires_at < NOW() OR is_valid = FALSE'
        );
        return result.affectedRows;
    }
}

module.exports = SessionModel;
