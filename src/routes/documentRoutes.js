'use strict';
const express         = require('express');
const router          = express.Router();
const { requireAuth } = require('../middlewares/authMiddleware');
const { requireRole } = require('../middlewares/rbacMiddleware');
const { receiveFile } = require('../middlewares/uploadMiddleware');
const { downloadLimiter, uploadLimiter } = require('../middlewares/rateLimiters');
const docController   = require('../controllers/documentController');

router.use(requireAuth);
router.use(requireRole('super_admin', 'hr_manager', 'employee'));

router.get('/',         docController.listDocuments);
router.post('/',        uploadLimiter, receiveFile, docController.createDocument);
router.get('/people',   docController.listPeople);
router.get('/:id',      downloadLimiter, docController.viewDocument);
router.get('/:id/file', downloadLimiter, docController.sendFile);
router.put('/:id',      uploadLimiter, receiveFile, docController.updateDocument);
router.delete('/:id',   docController.deleteDocument);

module.exports = router;
