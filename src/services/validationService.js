'use strict';
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const { MIN_PASSWORD_LENGTH } = require('../config/security');

const LEAKED_FILE = path.join(__dirname, '..', 'data', 'leaked-passwords.bin');
let leaked;

const CONTEXT = ['hypervault', 'superadmin', 'manager', 'employee', 'password'];

const ROWS = ['abcdefghijklmnopqrstuvwxyz', '01234567890123456789', 'qwertyuiopasdfghjklzxcvbnm', 'azertyuiopqsdfghjklmwxcvbn']
    .flatMap(row => [row, [...row].reverse().join('')]);

class ValidationService {
    static sanitize(input) {
        if (typeof input !== 'string') return '';
        return input.replace(/[\0\u0008\u000B\u000C]/g, '').trim().replace(/[<>]/g, '');
    }

    static isValidEmail(email) {
        if (typeof email !== 'string' || email.length > 100) return false;
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    }

    static isValidUsername(username) {
        if (typeof username !== 'string') return false;
        return /^[a-zA-Z0-9_]{3,30}$/.test(username);
    }

    static fingerprint(password) {
        return crypto.createHash('sha256').update(password.toLowerCase()).digest('hex').slice(0, 12);
    }

    static problemWithPassword(password, { username = '', email = '' } = {}) {
        if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
            return `At least ${MIN_PASSWORD_LENGTH} characters are required. A short sentence works well.`;
        }
        let own = password.toLowerCase();
        for (const word of [...CONTEXT, username, email.split('@')[0]]) {
            if (word.length >= 3) own = own.replaceAll(word.toLowerCase(), '');
        }
        if (own.length < MIN_PASSWORD_LENGTH) {
            return `Too easy to guess: your name, "password" and the name of the application do not count. Add ${MIN_PASSWORD_LENGTH - own.length} characters.`;
        }
        const text = own.replace(/[^\p{L}\p{N}]/gu, '') || own;
        if ((text + text).indexOf(text, 1) < text.length) return 'Too easy to guess: the same word is repeated.';
        if (ROWS.some(row => row.includes(text)))         return 'Too easy to guess: these keys follow each other.';

        leaked ??= new Set(fs.readFileSync(LEAKED_FILE, 'hex').match(/.{12}/g));
        if (leaked.has(ValidationService.fingerprint(password))) return 'This password is in a list of stolen passwords. Choose another one.';
        return null;
    }

    static isValidDocumentTitle(title) {
        if (typeof title !== 'string') return false;
        const t = title.trim();
        return t.length >= 3 && t.length <= 200;
    }
}

module.exports = ValidationService;
