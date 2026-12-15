'use strict';
const { generateKeyPair } = require('crypto');
const { promisify }       = require('util');
const UserModel           = require('../models/userModel');
const WebAuthnModel       = require('../models/webAuthnModel');
const RecoveryCodeModel   = require('../models/recoveryCodeModel');
const SessionModel        = require('../models/sessionModel');
const CryptoService       = require('./cryptoService');

const newKeyPair = () => promisify(generateKeyPair)('rsa', {
    modulusLength     : 2048,
    publicKeyEncoding : { type: 'spki',  format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
});

// Used by the administration pages and by the command line (scripts/)
class AccountService {

    // Creates a user: Argon2id password hash, RSA key pair, private key encrypted at rest.
    // Returns the new user id.
    static async create({ username, email, role, password }) {
        const passwordHash = await CryptoService.hashPassword(password);
        const { publicKey, privateKey } = await newKeyPair();
        return UserModel.create({
            username, email, role, passwordHash, publicKey,
            privateKeyEnc: CryptoService.encrypt(privateKey)
        });
    }

    // Removes every passkey and recovery code. Returns the number of passkeys removed.
    static async removePasskeys(userId) {
        const removed = await WebAuthnModel.deleteByUserId(userId);
        await RecoveryCodeModel.deleteByUserId(userId);
        return removed;
    }

    // Phone lost and no recovery code left: the password alone opens the account again,
    // and whoever holds the phone is logged out.
    static async resetPasskey(userId) {
        const removed = await AccountService.removePasskeys(userId);
        if (removed > 0) await SessionModel.invalidateAll(userId);
        return removed;
    }
}

module.exports = AccountService;
