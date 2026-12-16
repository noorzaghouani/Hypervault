'use strict';
const argon2 = require('argon2');
const crypto = require('crypto');
const { promisify } = require('util');

const hexKey = (name, length = 64) => {
    const key = process.env[name];
    if (!key || key.length < length || !/^[0-9a-f]+$/i.test(key)) {
        throw new Error(`${name} must be a hexadecimal key of ${length} characters. Check your .env file.`);
    }
    return key;
};

const aesKeyNumber = () => {
    const number = Number(process.env.AES_KEY_ID || 1);
    if (!Number.isInteger(number) || number < 1 || number > 255) throw new Error('AES_KEY_ID must be between 1 and 255. Check your .env file.');
    return number;
};

class CryptoService {
    static checkKeys() {
        hexKey('AES_KEY');
        hexKey('HMAC_KEY');
        hexKey('JWT_SECRET', 128);
        aesKeyNumber();
    }

    static async hashPassword(password) {
        return await argon2.hash(password, {
            type: argon2.argon2id,
            memoryCost: 65536,
            timeCost: 3,
            parallelism: 4
        });
    }

    static async verifyPassword(password, hash) {
        if (typeof password !== 'string' || !String(hash).startsWith('$argon2')) return false;
        return argon2.verify(hash, password);
    }

    static encryptBuffer(data, context = '') {
        const number = aesKeyNumber();
        const iv     = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(hexKey('AES_KEY'), 'hex'), iv, { authTagLength: 16 });
        cipher.setAAD(Buffer.from(`${number}:${context}`, 'utf8'));
        const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);

        return Buffer.concat([Buffer.from([number]), iv, cipher.getAuthTag(), encrypted]);
    }

    static decryptBuffer(data, context = '') {
        const number = aesKeyNumber();
        if (data[0] !== number) throw new Error(`Encrypted with key number ${data[0]}, while .env has number ${number}.`);

        const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(hexKey('AES_KEY'), 'hex'), data.subarray(1, 13), { authTagLength: 16 });
        decipher.setAAD(Buffer.from(`${number}:${context}`, 'utf8'));
        decipher.setAuthTag(data.subarray(13, 29));

        return Buffer.concat([decipher.update(data.subarray(29)), decipher.final()]);
    }

    static encrypt(plaintext, context) {
        return CryptoService.encryptBuffer(Buffer.from(plaintext, 'utf8'), context).toString('hex');
    }

    static decrypt(encryptedHex, context) {
        return CryptoService.decryptBuffer(Buffer.from(encryptedHex, 'hex'), context).toString('utf8');
    }

    static sha256(data) {
        return crypto.createHash('sha256').update(data).digest('hex');
    }

    static generateHMAC(message) {
        return crypto.createHmac('sha256', hexKey('HMAC_KEY')).update(message, 'utf8').digest('hex');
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

    static newSigningKeys() {
        return promisify(crypto.generateKeyPair)('ed25519', {
            publicKeyEncoding : { type: 'spki',  format: 'pem' },
            privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
        });
    }

    static signDocument(content, privateKeyPem) {
        return crypto.sign(null, Buffer.from(content, 'utf8'), privateKeyPem).toString('base64');
    }

    static verifySignature(content, signatureB64, publicKeyPem) {
        try {
            const key = crypto.createPublicKey(publicKeyPem);
            return key.asymmetricKeyType === 'ed25519'
                && crypto.verify(null, Buffer.from(content, 'utf8'), key, Buffer.from(signatureB64, 'base64'));
        } catch {
            return false;
        }
    }
}

module.exports = CryptoService;
