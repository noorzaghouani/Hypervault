'use strict';
const MINUTE = 60 * 1000;
const HOUR   = 60 * MINUTE;

module.exports = {
    MINUTE,

    SESSION_MAX_MS      : 8 * HOUR,
    SESSION_IDLE_MS     : 30 * MINUTE,
    PENDING_LOGIN_MS    : 5 * MINUTE,
    CHALLENGE_MS        : 5 * MINUTE,

    MIN_PASSWORD_LENGTH : 15,
    TEMP_PASSWORD_MS    : 72 * HOUR,

    MAX_FAILURES        : 5,
    FAILURE_WINDOW_MS   : 15 * MINUTE,
    MAX_ACCOUNT_FAILURES: 50,

    MAX_FILE_MB         : 10,
    MAX_UNPACKED_MB     : 100,
    MAX_ARCHIVE_ENTRIES : 5000,
    INSPECTION_MS       : 5000,
    USER_QUOTA_MB       : Number(process.env.USER_QUOTA_MB) || 1024,

    PASSKEY_REQUIRED_FOR: process.env.PASSKEY_REQUIRED_FOR === 'super_admin' ? 'super_admin' : 'everyone'
};
