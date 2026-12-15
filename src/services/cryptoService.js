'use strict';

const bcrypt = require('bcrypt');
const argon2 = require('argon2');
const crypto = require('crypto');

// ── Key helpers ───────────────────────────────────────────────────────────────

const _getAesKey = () => {
    const key = process.env.AES_KEY;
    if (!key || key.length !== 64) {
        throw new Error('AES_KEY must be a 64-character hex string. Check your .env file.');
    }
    return Buffer.from(key, 'hex');
};

// Separate key for HMAC — never the same material as AES_KEY
const _getHmacKey = () => {
    const key = process.env.HMAC_KEY;
    if (!key || key.length !== 64) {
        throw new Error('HMAC_KEY must be a 64-character hex string. Check your .env file.');
    }
    return key;  // used as string key for crypto.createHmac
};

class CryptoService {

    // ── Argon2id / bcrypt Password Hashing 

    static async hashPassword(password) {
        return await argon2.hash(password, {
            type: argon2.argon2id,
            memoryCost: 65536, // 64 MB (RFC 9106 / OWASP recommended)
            timeCost: 3,       // 3 iterations
            parallelism: 4
        });
    }

    static async verifyPassword(password, hash) {
        if (!hash || typeof hash !== 'string') return false;
        if (hash.startsWith('$argon2')) {
            try {
                return await argon2.verify(hash, password);
            } catch {
                return false;
            }
        }
        if (hash.startsWith('$2')) {
            try {
                return await bcrypt.compare(password, hash);
            } catch {
                return false;
            }
        }
        return false;
    }

    static needsRehash(hash) {
        return !hash || !hash.startsWith('$argon2id');
    }

    // ── AES-256-GCM
    // `context` names what is being encrypted. It is authenticated, not stored: data encrypted for
    // one document or field cannot be decrypted in the place of another.

    static encryptBuffer(data, context = '') {
        const iv     = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', _getAesKey(), iv, { authTagLength: 16 });
        cipher.setAAD(Buffer.from(context, 'utf8'));
        const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);

        return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
    }

    static decryptBuffer(data, context = '') {
        const decipher = crypto.createDecipheriv('aes-256-gcm', _getAesKey(), data.subarray(0, 12), { authTagLength: 16 });
        decipher.setAAD(Buffer.from(context, 'utf8'));
        decipher.setAuthTag(data.subarray(12, 28));

        return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]);
    }

    static encrypt(plaintext, context) {
        return CryptoService.encryptBuffer(Buffer.from(plaintext, 'utf8'), context).toString('hex');
    }

    static decrypt(encryptedHex, context) {
        return CryptoService.decryptBuffer(Buffer.from(encryptedHex, 'hex'), context).toString('utf8');
    }

    // ── SHA-256

    static sha256(data) {
        return crypto.createHash('sha256').update(data).digest('hex');
    }

    // ── HMAC-SHA256 (uses dedicated HMAC_KEY — separate from AES_KEY)

    static generateHMAC(message) {
        return crypto.createHmac('sha256', _getHmacKey()).update(message, 'utf8').digest('hex');
    }

    static verifyHMAC(message, storedHmacHex) {
        try {
            const computed = CryptoService.generateHMAC(message);
            return crypto.timingSafeEqual(
                Buffer.from(computed, 'hex'),
                Buffer.from(storedHmacHex, 'hex')
            );
        } catch {
            return false;
        }
    }

    // ── RSA-2048 Signature 

    static signDocument(content, privateKeyPem) {
        const sign = crypto.createSign('RSA-SHA256');
        sign.update(content, 'utf8');
        sign.end();
        return sign.sign(privateKeyPem, 'base64');
    }

    static verifySignature(content, signatureB64, publicKeyPem) {
        try {
            const verify = crypto.createVerify('RSA-SHA256');
            verify.update(content, 'utf8');
            verify.end();
            return verify.verify(publicKeyPem, signatureB64, 'base64');
        } catch {
            return false;
        }
    }
}

module.exports = CryptoService;
