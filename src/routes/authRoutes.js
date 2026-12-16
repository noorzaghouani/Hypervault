'use strict';
const express        = require('express');
const router         = express.Router();
const { requireOwnPassword, requirePassword, requireSession } = require('../middlewares/authMiddleware');
const { loginLimiter, passwordLimiter, recoveryLimiter, webAuthnLimiter } = require('../middlewares/rateLimiters');
const authController     = require('../controllers/authController');
const webAuthnController = require('../controllers/webAuthnController');
const { requirePendingAuth } = webAuthnController;

router.post('/login',           loginLimiter,                    authController.login);
router.post('/logout',          requireSession,                  authController.logout);
router.get('/me',               requireSession,                  authController.me);
router.post('/change-password', requireSession, passwordLimiter, authController.changePassword);

router.get('/webauthn/status',            requireOwnPassword, webAuthnController.status);
router.post('/webauthn/register-options', requireOwnPassword, passwordLimiter, requirePassword, webAuthnController.registerOptions);
router.post('/webauthn/register-verify',  requireOwnPassword, webAuthnLimiter, webAuthnController.registerVerify);
router.post('/webauthn/recovery-codes',   requireOwnPassword, passwordLimiter, requirePassword, webAuthnController.renewRecoveryCodes);
router.delete('/webauthn/remove',         requireOwnPassword, passwordLimiter, requirePassword, webAuthnController.remove);

router.post('/webauthn/login-options',  requirePendingAuth, webAuthnLimiter, webAuthnController.loginOptions);
router.post('/webauthn/login-verify',   requirePendingAuth, webAuthnLimiter, webAuthnController.loginVerify);
router.post('/webauthn/login-recovery', requirePendingAuth, recoveryLimiter, webAuthnController.loginRecovery);

module.exports = router;
