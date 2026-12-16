'use strict';
module.exports = {
    SESSION_COOKIE: '__Host-session',
    PENDING_COOKIE: '__Host-pending',
    CSRF_COOKIE   : '__Host-csrf',
    COOKIE_OPTIONS: { httpOnly: true, secure: true, sameSite: 'strict', path: '/' }
};
