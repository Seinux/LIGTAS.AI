const express = require('express');
const router = express.Router();

const adminReportController = require('../controller/adminReportController');
const authMiddleware = require('../middleware/authMiddleware');
const requireAdmin = require('../middleware/requireAdmin');

router.use(authMiddleware, requireAdmin);

router.get('/pending', adminReportController.getPendingReports);
router.patch('/:id/review', adminReportController.reviewReport);

module.exports = router;
