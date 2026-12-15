'use strict';
const crypto            = require('crypto');
const CryptoService     = require('./cryptoService');
const RecoveryCodeModel = require('../models/recoveryCodeModel');

// One-time codes that replace the passkey at login when the phone is lost.
// They are shown once; only a keyed hash is stored.
const CODE_COUNT  = 10;
const CODE_LENGTH = 16;                                   // 80 random bits
const ALPHABET    = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // without I, L, O and U, easily misread

const generateCode = () => {
    const code = Array.from(crypto.randomBytes(CODE_LENGTH), byte => ALPHABET[byte % ALPHABET.length]).join('');
    return code.match(/.{4}/g).join('-');
};

// Accepts lower case, spaces, missing dashes and the usual confusions (O for 0, I or L for 1)
const normalize = (code) => String(code).toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');

const hashOf = (userId, code) => CryptoService.generateHMAC(`recovery-code:${userId}:${normalize(code)}`);

class RecoveryCodeService {

    // Creates new codes, which cancel the previous ones. The only time they can be read.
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
