'use strict';
const express         = require('express');
const router          = express.Router();
const { requireAuth, requirePassword } = require('../middlewares/authMiddleware');
const { requireRole } = require('../middlewares/rbacMiddleware');
const { passwordLimiter } = require('../middlewares/rateLimiters');
const adminController = require('../controllers/adminController');

router.use(requireAuth);
router.use(requireRole('super_admin'));

const confirmed = [passwordLimiter, requirePassword];

router.get('/users',                     adminController.listUsers);
router.post('/users',                    confirmed, adminController.createUser);
router.post('/users/:id/role',           confirmed, adminController.updateRole);
router.post('/users/:id/toggle',         confirmed, adminController.toggleActive);
router.post('/users/:id/reset-password', confirmed, adminController.resetPassword);
router.post('/users/:id/reset-passkey',  confirmed, adminController.resetPasskey);
router.post('/users/:id/unlock',         adminController.unlockUser);

module.exports = router;
