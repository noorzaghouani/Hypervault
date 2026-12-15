'use strict';
const express         = require('express');
const router          = express.Router();
const { requireAuth, requirePassword } = require('../middlewares/authMiddleware');
const { requireRole } = require('../middlewares/rbacMiddleware');
const { adminLimiter, passwordLimiter } = require('../middlewares/rateLimiters');
const adminController = require('../controllers/adminController');

router.use(requireAuth);
router.use(requireRole('super_admin'));

router.get('/users',                     adminController.listUsers);
router.post('/users',                    adminLimiter, adminController.createUser);
router.post('/users/:id/role',           adminController.updateRole);
router.post('/users/:id/toggle',         adminController.toggleActive);
router.post('/users/:id/unlock',         adminController.unlockUser);
router.post('/users/:id/reset-password', adminLimiter, adminController.resetPassword);
router.post('/users/:id/reset-passkey',  passwordLimiter, requirePassword, adminController.resetPasskey);

module.exports = router;
