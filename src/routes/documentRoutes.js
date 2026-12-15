'use strict';
const express         = require('express');
const router          = express.Router();
const { requireAuth } = require('../middlewares/authMiddleware');
const { requireRole } = require('../middlewares/rbacMiddleware');
const { receiveFile } = require('../middlewares/uploadMiddleware');
const rateLimit       = require('express-rate-limit');
const docController   = require('../controllers/documentController');

const uploadLimiter = rateLimit({
    windowMs: 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'Too many uploads. Please wait 1 minute.' })
});

router.use(requireAuth);
router.use(requireRole('super_admin', 'hr_manager', 'employee'));

router.get('/',         docController.listDocuments);
router.post('/',        uploadLimiter, receiveFile, docController.createDocument);
router.get('/:id',      docController.viewDocument);
router.get('/:id/file', docController.sendFile);
router.put('/:id',      uploadLimiter, receiveFile, docController.updateDocument);
router.delete('/:id',   docController.deleteDocument);

module.exports = router;
