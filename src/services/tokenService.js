'use strict';
const crypto = require('crypto');
const jwt    = require('jsonwebtoken');

const ALGORITHM = 'HS256';

class TokenService {

    static create(type, userId, durationMs) {
        return jwt.sign(
            { id: userId, type, jti: crypto.randomUUID() },
            process.env.JWT_SECRET,
            { algorithm: ALGORITHM, expiresIn: durationMs / 1000 }
        );
    }

    static read(type, token) {
        try {
            const claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: [ALGORITHM] });
            return claims.type === type ? { id: claims.id, problem: null } : { problem: 'forged' };
        } catch (err) {
            if (!(err instanceof jwt.JsonWebTokenError)) throw err;
            return { problem: err instanceof jwt.TokenExpiredError ? 'expired' : 'forged' };
        }
    }
}

module.exports = TokenService;
