'use strict';
const pool = require('../config/db');

class UserModel {

    // ── Find ──────────────────────────────────────────────────────────────────

    static async findByEmail(email) {
        if (!email) return null;
        const [rows] = await pool.execute(
            'SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1',
            [email.trim().toLowerCase()]
        );
        return rows[0] || null;
    }

    // FIXED: removed LIKE partial match (was allowing username enumeration)
    static async findByIdentifier(identifier) {
        if (!identifier) return null;
        const clean = identifier.trim().toLowerCase();
        const [rows] = await pool.execute(
            `SELECT * FROM users WHERE LOWER(email) = ? OR LOWER(username) = ? LIMIT 1`,
            [clean, clean]
        );
        return rows[0] || null;
    }

    static async findById(id) {
        const [rows] = await pool.execute('SELECT * FROM users WHERE id = ?', [id]);
        return rows[0] || null;
    }

    static async findAll() {
        const [rows] = await pool.execute(
            `SELECT id, username, email, role, is_active, must_change_password, failed_attempts, locked_until, last_login, created_at,
                    EXISTS (SELECT 1 FROM webauthn_credentials w WHERE w.user_id = users.id) AS has_passkey
             FROM users ORDER BY created_at DESC`
        );
        return rows;
    }

    // People a document can be shared with. Every user sees this list: name and role, nothing else.
    static async findPeople() {
        const [rows] = await pool.execute('SELECT id, username, role FROM users WHERE is_active = 1 ORDER BY username');
        return rows;
    }

    // What the interface receives about the logged-in user
    static toClient({ id, username, role, email, must_change_password }) {
        return { id, username, role, email, mustChangePassword: Boolean(must_change_password) };
    }

    // ── Account lockout ───────────────────────────────────────────────────────

    static async incrementFailedAttempts(id) {
        await pool.execute('UPDATE users SET failed_attempts = failed_attempts + 1 WHERE id = ?', [id]);
        const user = await UserModel.findById(id);
        return user.failed_attempts;
    }

    static async lockAccount(id) {
        await pool.execute(
            "UPDATE users SET locked_until = DATE_ADD(NOW(), INTERVAL 15 MINUTE), failed_attempts = 0 WHERE id = ?",
            [id]
        );
    }

    static async resetFailedAttempts(id) {
        await pool.execute('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', [id]);
    }

    static async unlock(id) {
        await pool.execute('UPDATE users SET locked_until = NULL, failed_attempts = 0 WHERE id = ?', [id]);
    }

    // ── Login tracking ────────────────────────────────────────────────────────

    static async updateLastLogin(id, ip) {
        await pool.execute('UPDATE users SET last_login = NOW(), last_ip = ? WHERE id = ?', [ip, id]);
    }

    // ── Password ──────────────────────────────────────────────────────────────

    // mustChange: someone else knows this password, the user has to replace it at the next login
    static async updatePassword(id, hash, mustChange) {
        await pool.execute('UPDATE users SET password_hash = ?, must_change_password = ? WHERE id = ?', [hash, mustChange, id]);
    }

    // ── Admin ─────────────────────────────────────────────────────────────────

    // The password comes from someone else: the user will have to replace it (must_change_password)
    static async create({ username, email, passwordHash, role, publicKey, privateKeyEnc }) {
        const [result] = await pool.execute(
            'INSERT INTO users (username, email, password_hash, role, public_key, private_key_enc) VALUES (?, ?, ?, ?, ?, ?)',
            [username, email, passwordHash, role, publicKey, privateKeyEnc]
        );
        return result.insertId;
    }

    static async updateRole(id, role) {
        await pool.execute('UPDATE users SET role = ? WHERE id = ?', [role, id]);
    }

    static async setActive(id, isActive) {
        await pool.execute('UPDATE users SET is_active = ? WHERE id = ?', [isActive, id]);
    }

    // Guard: count how many active super_admins exist (used to prevent locking out last one)
    static async countActiveSuperAdmins() {
        const [rows] = await pool.execute(
            'SELECT COUNT(*) AS cnt FROM users WHERE role = ? AND is_active = 1',
            ['super_admin']
        );
        return rows[0].cnt;
    }
}

module.exports = UserModel;
