'use strict';
const pool        = require('../config/db');
const transaction = require('./transaction');
const { SESSION_IDLE_MS, SESSION_MAX_MS } = require('../config/security');
const CryptoService = require('../services/cryptoService');

const hashOf = (token) => CryptoService.sha256(token);

class SessionModel {
    static async create(userId, token, ip) {
        await transaction((connection) => connection.execute(
            'REPLACE INTO sessions (user_id, token_hash, expires_at, ip_address) VALUES (?, ?, NOW() + INTERVAL ? SECOND, ?)',
            [userId, hashOf(token), SESSION_MAX_MS / 1000, ip]
        ));
    }

    static async isOpen(token, userId) {
        const [rows] = await pool.execute(
            `SELECT last_seen_at < NOW() - INTERVAL 1 MINUTE AS stale FROM sessions
             WHERE token_hash = ? AND user_id = ? AND expires_at > NOW() AND last_seen_at > NOW() - INTERVAL ? SECOND`,
            [hashOf(token), userId, SESSION_IDLE_MS / 1000]
        );
        if (rows.length === 0) return false;
        if (rows[0].stale) await pool.execute('UPDATE sessions SET last_seen_at = NOW() WHERE user_id = ?', [userId]);
        return true;
    }

    static async close(userId, connection = pool) {
        await connection.execute('DELETE FROM sessions WHERE user_id = ?', [userId]);
    }

    static async removeExpired() {
        const [result] = await pool.execute(
            'DELETE FROM sessions WHERE expires_at < NOW() OR last_seen_at < NOW() - INTERVAL ? SECOND',
            [SESSION_IDLE_MS / 1000]
        );
        return result.affectedRows;
    }
}

module.exports = SessionModel;
