'use strict';
const pool = require('../config/db');
const { CHALLENGE_MS } = require('../config/security');

const challenges = new Map();

class WebAuthnModel {
    static saveChallenge(userId, challenge) {
        const valid = (challenges.get(userId) ?? []).filter(item => item.expiresAt > Date.now());
        challenges.set(userId, [...valid.slice(-4), { challenge, expiresAt: Date.now() + CHALLENGE_MS }]);
    }

    static consumeChallenge(userId, challenge) {
        const list  = challenges.get(userId) ?? [];
        const index = list.findIndex(item => item.challenge === challenge && item.expiresAt > Date.now());
        if (index === -1) return false;
        list.splice(index, 1);
        return true;
    }

    static async findByUserId(userId) {
        const [rows] = await pool.execute('SELECT * FROM webauthn_credentials WHERE user_id = ? ORDER BY id', [userId]);
        return rows;
    }

    static async updateCounter(credentialId, counter) {
        await pool.execute('UPDATE webauthn_credentials SET counter = ? WHERE credential_id = ?', [counter, credentialId]);
    }

    static async create(connection, { userId, credentialId, publicKey, counter, transports }) {
        await connection.execute(
            'INSERT INTO webauthn_credentials (user_id, credential_id, credential_public_key, counter, transports) VALUES (?, ?, ?, ?, ?)',
            [userId, credentialId, publicKey, counter, transports]
        );
    }

    static async deleteByUserId(connection, userId) {
        const [result] = await connection.execute('DELETE FROM webauthn_credentials WHERE user_id = ?', [userId]);
        return result.affectedRows;
    }
}

module.exports = WebAuthnModel;
