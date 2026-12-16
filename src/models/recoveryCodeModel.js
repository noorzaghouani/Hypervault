'use strict';
const pool        = require('../config/db');
const transaction = require('./transaction');

class RecoveryCodeModel {
    static async replaceAll(userId, hashes) {
        await transaction(async (connection) => {
            await connection.execute('DELETE FROM recovery_codes WHERE user_id = ?', [userId]);
            await connection.query('INSERT INTO recovery_codes (user_id, code_hash) VALUES ?', [hashes.map(hash => [userId, hash])]);
        });
    }

    static async use(userId, hash) {
        const [result] = await pool.execute(
            'UPDATE recovery_codes SET used_at = NOW() WHERE user_id = ? AND code_hash = ? AND used_at IS NULL',
            [userId, hash]
        );
        return result.affectedRows === 1;
    }

    static async countUnused(userId) {
        const [rows] = await pool.execute(
            'SELECT COUNT(*) AS total FROM recovery_codes WHERE user_id = ? AND used_at IS NULL',
            [userId]
        );
        return rows[0].total;
    }

    static async deleteByUserId(connection, userId) {
        await connection.execute('DELETE FROM recovery_codes WHERE user_id = ?', [userId]);
    }
}

module.exports = RecoveryCodeModel;
