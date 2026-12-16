'use strict';
const pool = require('../config/db');
const { MAX_ACCOUNT_FAILURES, PASSKEY_REQUIRED_FOR } = require('../config/security');

const load = async (connection, condition = '', values = []) => {
    const [users] = await connection.execute(`SELECT * FROM users ${condition}`, values);
    if (users.length === 0) return [];

    const [passkeys] = await connection.query(
        'SELECT user_id, credential_id, credential_public_key FROM webauthn_credentials WHERE user_id IN (?)',
        [users.map(user => user.id)]
    );
    return users.map(user => ({ ...user, passkeys: passkeys.filter(passkey => passkey.user_id === user.id) }));
};

const first = async (...query) => (await load(...query))[0] ?? null;

class UserModel {
    static async findByIdentifier(identifier) {
        const clean = String(identifier).trim().toLowerCase();
        const user  = clean && await first(pool, 'WHERE email = ? OR username = ? LIMIT 1', [clean, clean]);
        return user && [user.username, user.email].some(name => name.toLowerCase() === clean) ? user : null;
    }

    static async findById(id, connection = pool) {
        return first(connection, 'WHERE id = ?', [id]);
    }

    static async findAll(connection = pool) {
        return load(connection, 'ORDER BY id');
    }

    static async findPeople() {
        const [rows] = await pool.execute('SELECT id, username, role FROM users WHERE is_active = 1 ORDER BY username');
        return rows;
    }

    static async lock(connection, id) {
        return first(connection, 'WHERE id = ? FOR UPDATE', [id]);
    }

    static async lockSuperAdmins(connection) {
        const [rows] = await connection.query("SELECT id FROM users WHERE role = 'super_admin' AND is_active = 1 FOR UPDATE");
        return rows.map(({ id }) => id);
    }

    static needsPasskey({ role, passkeys }) {
        return passkeys.length === 0 && ['everyone', role].includes(PASSKEY_REQUIRED_FOR);
    }

    static toClient(user) {
        const { id, username, role, email, must_change_password } = user;
        return { id, username, role, email, mustChangePassword: Boolean(must_change_password), mustRegisterPasskey: UserModel.needsPasskey(user) };
    }

    static async takeAttempt(id, ip) {
        const [result] = await pool.execute(
            `UPDATE users SET failed_attempts = failed_attempts + 1
             WHERE id = ? AND (last_ip = ? OR (failed_attempts < ? AND (locked_until IS NULL OR locked_until < NOW())))`,
            [id, ip, MAX_ACCOUNT_FAILURES]
        );
        return result.affectedRows === 1;
    }

    static async closeIfAttacked(id) {
        const [result] = await pool.execute(
            `UPDATE users SET locked_until = NOW() + INTERVAL 15 MINUTE, failed_attempts = 0
             WHERE id = ? AND failed_attempts >= ?`,
            [id, MAX_ACCOUNT_FAILURES]
        );
        return result.affectedRows === 1;
    }

    static async resetAttempts(id) {
        await pool.execute('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', [id]);
    }

    static async updateLastLogin(id, ip) {
        await pool.execute('UPDATE users SET last_login = NOW(), last_ip = ? WHERE id = ?', [ip, id]);
    }
}

module.exports = UserModel;
