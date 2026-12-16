'use strict';
const crypto            = require('crypto');
const { TEMP_PASSWORD_MS } = require('../config/security');
const RecoveryCodeModel = require('../models/recoveryCodeModel');
const SessionModel      = require('../models/sessionModel');
const transaction       = require('../models/transaction');
const UserModel         = require('../models/userModel');
const WebAuthnModel     = require('../models/webAuthnModel');
const CryptoService     = require('./cryptoService');
const Refusal           = require('./refusal');

const sealedText = (user) => `account:${JSON.stringify([
    user.id, user.username, user.email, user.role, Boolean(user.is_active),
    user.password_hash, Boolean(user.must_change_password), user.password_expires_at,
    user.public_key, user.private_key_enc,
    user.passkeys.map(passkey => [passkey.credential_id, passkey.credential_public_key]).sort(([a], [b]) => a < b ? -1 : 1)
])}`;

const keyContext = (id) => `user:${id}:private-key`;

const newPassword = () => ({
    password : crypto.randomBytes(16).toString('base64url'),
    expiresAt: new Date(Date.now() + TEMP_PASSWORD_MS).toISOString()
});

class AccountService {
    static isIntact(user) {
        return CryptoService.verifyHMAC(sealedText(user), user.seal);
    }

    static async seal(connection, id) {
        const user = await UserModel.findById(id, connection);
        await connection.execute('UPDATE users SET seal = ? WHERE id = ?', [CryptoService.generateHMAC(sealedText(user)), id]);
    }

    static async change(id, work) {
        return transaction(async (connection) => {
            const superAdmins = await UserModel.lockSuperAdmins(connection);
            const account     = await UserModel.lock(connection, id);
            if (!account) throw new Refusal(404, 'User not found.');
            if (!AccountService.isIntact(account)) throw new Refusal(409, AccountService.TAMPERED);

            const result = await work(connection, account, superAdmins);
            await AccountService.seal(connection, id);
            return result;
        });
    }

    static TAMPERED = 'This account was modified outside HyperVault and has been blocked. Contact the person who runs the server.';

    static async create({ username, email, role }) {
        const { password, expiresAt }   = newPassword();
        const passwordHash              = await CryptoService.hashPassword(password);
        const { publicKey, privateKey } = await CryptoService.newSigningKeys();

        const id = await transaction(async (connection) => {
            const [{ insertId }] = await connection.execute(
                `INSERT INTO users (username, email, password_hash, must_change_password, password_expires_at, role, public_key, private_key_enc, seal)
                 VALUES (?, ?, ?, 1, ?, ?, ?, '', '')`,
                [username, email, passwordHash, expiresAt, role, publicKey]
            );
            await AccountService.setKeys(connection, insertId, publicKey, privateKey);
            await AccountService.seal(connection, insertId);
            return insertId;
        });
        return { id, tempPassword: password };
    }

    static async setKeys(connection, id, publicKey, privateKey) {
        await connection.execute(
            'UPDATE users SET public_key = ?, private_key_enc = ? WHERE id = ?',
            [publicKey, AccountService.encryptKey(id, privateKey), id]
        );
    }

    static encryptKey(id, privateKey) {
        return CryptoService.encrypt(privateKey, keyContext(id));
    }

    static privateKeyOf({ id, private_key_enc }) {
        return CryptoService.decrypt(private_key_enc, keyContext(id));
    }

    static async setPassword(id, password) {
        const hash = await CryptoService.hashPassword(password);
        await AccountService.change(id, (connection) => connection.execute(
            'UPDATE users SET password_hash = ?, must_change_password = 0, password_expires_at = NULL WHERE id = ?', [hash, id]
        ));
    }

    static async resetPassword(id) {
        return AccountService.change(id, async (connection, { username }) => {
            const tempPassword = await AccountService.giveTempPassword(connection, id);
            await SessionModel.close(id, connection);
            return { username, tempPassword };
        });
    }

    static async giveTempPassword(connection, id) {
        const { password, expiresAt } = newPassword();
        await connection.execute(
            'UPDATE users SET password_hash = ?, must_change_password = 1, password_expires_at = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?',
            [await CryptoService.hashPassword(password), expiresAt, id]
        );
        return password;
    }

    static async setRole(id, role) {
        await AccountService.change(id, async (connection, account, superAdmins) => {
            if (role !== 'super_admin' && superAdmins.length === 1 && superAdmins[0] === id) {
                throw new Refusal(409, 'Cannot demote the last active super_admin.');
            }
            await connection.execute('UPDATE users SET role = ? WHERE id = ?', [role, id]);
            if (role !== account.role) await SessionModel.close(id, connection);
        });
    }

    static async toggleActive(id) {
        return AccountService.change(id, async (connection, account, superAdmins) => {
            if (account.is_active && superAdmins.length === 1 && superAdmins[0] === id) {
                throw new Refusal(409, 'Cannot disable the last active super_admin.');
            }
            await connection.execute('UPDATE users SET is_active = ? WHERE id = ?', [!account.is_active, id]);
            await SessionModel.close(id, connection);
            return !account.is_active;
        });
    }

    static async addPasskey(id, passkey) {
        await AccountService.change(id, (connection) => WebAuthnModel.create(connection, { userId: id, ...passkey }));
    }

    static async removePasskeys(id, { closeSessions = false } = {}) {
        return AccountService.change(id, async (connection) => {
            const removed = await WebAuthnModel.deleteByUserId(connection, id);
            await RecoveryCodeModel.deleteByUserId(connection, id);
            if (closeSessions && removed > 0) await SessionModel.close(id, connection);
            return removed;
        });
    }
}

module.exports = AccountService;
