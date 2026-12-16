'use strict';
const crypto            = require('crypto');
const CryptoService     = require('./cryptoService');
const RecoveryCodeModel = require('../models/recoveryCodeModel');

const CODE_COUNT  = 10;
const CODE_LENGTH = 28;
const ALPHABET    = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

const generateCode = () => {
    const code = Array.from(crypto.randomBytes(CODE_LENGTH), byte => ALPHABET[byte % ALPHABET.length]).join('');
    return code.match(/.{4}/g).join('-');
};

const normalize = (code) => String(code).toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');

const hashOf = (userId, code) => CryptoService.generateHMAC(`recovery-code:${userId}:${normalize(code)}`);

class RecoveryCodeService {
    static async renew(userId) {
        const codes = Array.from({ length: CODE_COUNT }, generateCode);
        await RecoveryCodeModel.replaceAll(userId, codes.map(code => hashOf(userId, code)));
        return codes;
    }

    static async use(userId, code) {
        return RecoveryCodeModel.use(userId, hashOf(userId, code));
    }

    static async countLeft(userId) {
        return RecoveryCodeModel.countUnused(userId);
    }
}

module.exports = RecoveryCodeService;
