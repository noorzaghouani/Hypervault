'use strict';
const express        = require('express');
const router         = express.Router();
const { requireAuth, requirePassword, requireSession } = require('../middlewares/authMiddleware');
const { loginLimiter, passwordLimiter, recoveryLimiter, webAuthnLimiter } = require('../middlewares/rateLimiters');
const authController     = require('../controllers/authController');
const webAuthnController = require('../controllers/webAuthnController');
const { requirePendingAuth } = webAuthnController;

// ── Password authentication ──────────────────────────────────────────────────
router.post('/login',           loginLimiter,                    authController.login);
router.post('/logout',          requireSession,                  authController.logout);
router.get('/me',               requireSession,                  authController.me);
router.post('/change-password', requireSession, passwordLimiter, authController.changePassword);

// ── WebAuthn: registration (logged-in user, password confirmed again) ────────
router.get('/webauthn/status',            requireAuth, webAuthnController.status);
router.post('/webauthn/register-options', requireAuth, passwordLimiter, requirePassword, webAuthnController.registerOptions);
router.post('/webauthn/register-verify',  requireAuth, webAuthnLimiter, webAuthnController.registerVerify);
router.post('/webauthn/recovery-codes',   requireAuth, passwordLimiter, requirePassword, webAuthnController.renewRecoveryCodes);
router.delete('/webauthn/remove',         requireAuth, passwordLimiter, requirePassword, webAuthnController.remove);

// ── Second step of the login (once the password is accepted) ─────────────────
router.post('/webauthn/login-options',  requirePendingAuth, webAuthnLimiter, webAuthnController.loginOptions);
router.post('/webauthn/login-verify',   requirePendingAuth, webAuthnLimiter, webAuthnController.loginVerify);
router.post('/webauthn/login-recovery', requirePendingAuth, recoveryLimiter, webAuthnController.loginRecovery);

module.exports = router;
