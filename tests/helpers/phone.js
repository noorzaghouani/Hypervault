'use strict';
const crypto = require('node:crypto');

const ORIGIN = 'https://localhost';
const sha256 = (data) => crypto.createHash('sha256').update(data).digest();

// Minimal CBOR, the binary format of passkeys
const cbor = (value) => {
    const head = (type, n) => n < 24 ? Buffer.from([type << 5 | n])
        : n < 256 ? Buffer.from([type << 5 | 24, n])
        : Buffer.from([type << 5 | 25, n >> 8, n & 255]);
    if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
    if (typeof value === 'string') return Buffer.concat([head(3, value.length), Buffer.from(value)]);
    if (Buffer.isBuffer(value))    return Buffer.concat([head(2, value.length), value]);
    return Buffer.concat([head(5, value.size), ...[...value].flatMap(([key, item]) => [cbor(key), cbor(item)])]);
};

// A phone that registers a passkey and signs with it
class Phone {

    constructor() {
        this.id      = crypto.randomBytes(32);
        this.keys    = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
        this.counter = 0;
    }

    // `fingerprint: false`: the phone was only touched, its owner was not checked
    #authenticatorData(fingerprint, extraFlags = 0) {
        const data = Buffer.alloc(37);
        sha256('localhost').copy(data);
        data[32] = 0x01 | (fingerprint ? 0x04 : 0) | extraFlags;
        data.writeUInt32BE(this.counter, 33);
        return data;
    }

    #answer(response) {
        const id = this.id.toString('base64url');
        return { id, rawId: id, type: 'public-key', clientExtensionResults: {}, response };
    }

    register({ challenge }, { fingerprint = true, origin = ORIGIN } = {}) {
        const { x, y } = this.keys.publicKey.export({ format: 'jwk' });
        const publicKey = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(x, 'base64url')], [-3, Buffer.from(y, 'base64url')]]));
        const authData  = Buffer.concat([this.#authenticatorData(fingerprint, 0x40), Buffer.alloc(16), Buffer.from([0, 32]), this.id, publicKey]);
        return this.#answer({
            clientDataJSON   : Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin })).toString('base64url'),
            attestationObject: cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]])).toString('base64url'),
            transports       : ['hybrid']
        });
    }

    sign({ challenge }, { fingerprint = true, origin = ORIGIN, counter = this.counter + 1, forged = false } = {}) {
        this.counter = counter;
        const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin }));
        const authData   = this.#authenticatorData(fingerprint);
        const signature  = crypto.sign('sha256', Buffer.concat([authData, sha256(clientData)]), this.keys.privateKey);
        if (forged) signature[signature.length - 1] ^= 1;
        return this.#answer({
            clientDataJSON   : clientData.toString('base64url'),
            authenticatorData: authData.toString('base64url'),
            signature        : signature.toString('base64url')
        });
    }
}

module.exports = Phone;
