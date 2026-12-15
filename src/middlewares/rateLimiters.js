'use strict';
const rateLimit = require('express-rate-limit');

// Requests allowed per minute and per IP address
const perMinute = (max, error) => rateLimit({
    windowMs: 60 * 1000, max, standardHeaders: true, legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error })
});

module.exports = {
    loginLimiter   : perMinute(10, 'Too many login attempts. Please wait 1 minute.'),
    // One counter for every route that checks the current password, so guesses add up across them
    passwordLimiter: perMinute(5,  'Too many password attempts. Please wait 1 minute.'),
    recoveryLimiter: perMinute(5,  'Too many recovery codes tried. Please wait 1 minute.'),
    webAuthnLimiter: perMinute(20, 'Too many WebAuthn requests.'),
    adminLimiter   : perMinute(15, 'Too many administrative requests.'),
    uploadLimiter  : perMinute(20, 'Too many uploads. Please wait 1 minute.')
};
