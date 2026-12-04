const express = require('express');
const router = express.Router();

const routingController = require('../controller/routingController');
const authMiddleware = require('../middleware/authMiddleware');
const { routingLimiter } = require('../middleware/rateLimiter');

router.post(
    '/routes',
    authMiddleware,
    routingLimiter,
    routingController.getRoutes
);

module.exports = router;
