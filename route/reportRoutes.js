
const express = require('express');
const router = express.Router();

const reportController = require('../controller/reportController');
const authMiddleware = require('../middleware/authMiddleware');
const requireVerifiedContact = require('../middleware/requireVerifiedContact');

// ==========================================
// COMMUNITY INCIDENT REPORT ROUTES
// ==========================================

// Submit a new incident report
router.post(
    '/',
    authMiddleware,
    requireVerifiedContact,
    reportController.createReport
);
router.get('/nearby', authMiddleware, reportController.getNearbyReports);
router.get('/mine', authMiddleware, reportController.getMyReports);

module.exports = router;
