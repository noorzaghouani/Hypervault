'use strict';
const { test } = require('node:test');
const assert   = require('node:assert/strict');
const ValidationService = require('../../src/services/validationService');

test('passwords: 12 characters with upper case, lower case, digit and symbol', () => {
    assert.equal(ValidationService.isStrongPassword('Correct-Horse-42!').valid, true);
    for (const weak of ['Short-1!', 'no-upper-case-1!', 'NO-LOWER-CASE-1!', 'No-Digit-Here!!', 'NoSymbolHere123', 42, undefined]) {
        assert.equal(ValidationService.isStrongPassword(weak).valid, false, String(weak));
    }
});

test('usernames and email addresses', () => {
    assert.equal(ValidationService.isValidUsername('emma_01'), true);
    for (const bad of ['ab', 'with space', "quote'", 'a'.repeat(31), null]) assert.equal(ValidationService.isValidUsername(bad), false);
    assert.equal(ValidationService.isValidEmail('emma@example.test'), true);
    for (const bad of ['emma', 'emma@', '@example.test', 'a b@example.test', `${'a'.repeat(100)}@example.test`]) assert.equal(ValidationService.isValidEmail(bad), false);
});

test('texts are cleaned of HTML brackets and invisible characters', () => {
    assert.equal(ValidationService.sanitize('  <b>Report</b>\0 '), 'bReport/b');
    assert.equal(ValidationService.sanitize({ not: 'text' }), '');
});
