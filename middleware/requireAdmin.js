const userModel = require('../model/User');

const requireAdmin = async (req, res, next) => {
    try {
        const user = await userModel.findById(req.session.userId);

        if (!user || user.role !== 'admin') {
            if (!req.originalUrl.startsWith('/api/') && req.accepts('html')) {
                return res.status(403).send('Forbidden. Administrator access is required.');
            }

            return res.status(403).json({
                error: 'Administrator access is required.'
            });
        }

        return next();
    } catch (error) {
        console.error('Administrator authorization error:', error);

        return res.status(500).json({
            error: 'Unable to verify administrator access.'
        });
    }
};

module.exports = requireAdmin;
