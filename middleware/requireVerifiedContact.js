const userModel = require('../model/User');

const requireVerifiedContact = async (req, res, next) => {
    try {
        const user = await userModel.findById(req.session.userId);

        if (!user) {
            return res.status(401).json({
                error: 'Authenticated user was not found.'
            });
        }

        if (!user.phone_verified && !user.email_verified) {
            return res.status(403).json({
                error: 'Verify your phone number or email before submitting a report.',
                verificationRequired: true
            });
        }

        return next();
    } catch (error) {
        console.error('Account verification check error:', error);

        return res.status(500).json({
            error: 'Unable to confirm account verification status.'
        });
    }
};

module.exports = requireVerifiedContact;
