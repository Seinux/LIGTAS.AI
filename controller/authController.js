const pool = require('../config/database')
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const phoneVerificationModel = require('../model/PhoneVerification');
const passwordResetModel = require('../model/PasswordReset');
const userModel = require('../model/User');
const otpDeliveryService = require('../services/otpDeliveryService');
const emailService = require('../services/emailService');
const brevoService = require('../services/brevoService');
const { normalizePhilippineMobileNumber } = require('../utils/phoneNumber');

const deliverAndRecordOTP = async (user, otp) => {
    const deliveryChannel = await otpDeliveryService.sendVerificationCode(
        user.phone_number,
        user.email,
        otp
    );

    await phoneVerificationModel.setDeliveryChannel(user.id, deliveryChannel);
    return deliveryChannel;
};

const getDeliveryMessage = (deliveryChannel) => (
    deliveryChannel === 'email'
        ? 'SMS could not be sent. The verification code was emailed to you.'
        : 'Verification code sent. Enter it to verify your account.'
);

const requestPasswordReset = async (req, res) => {
    const email = req.body?.email;

    if (typeof email !== 'string'
        || !email.trim()
        || email.trim().length > 254
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        return res.status(400).json({
            message: 'Enter a valid email address.'
        });
    }

    const responseMessage =
        'If an account exists for that email, a password reset link will be sent.';

    try {
        const user = await userModel.findByEmail(email.trim().toLowerCase());

        if (user) {
            const token = crypto.randomBytes(32).toString('hex');
            const tokenHash = crypto
                .createHash('sha256')
                .update(token)
                .digest('hex');
            const resetRequest = await passwordResetModel.createOrReplace(
                user.id,
                tokenHash
            );

            if (resetRequest) {
                try {
                    await brevoService.sendPasswordResetEmail(user.email, token);
                } catch (error) {
                    console.error('Password reset email delivery error:', error);
                }
            }
        }

        return res.status(200).json({ message: responseMessage });
    } catch (error) {
        console.error('Password reset request error:', error);

        return res.status(500).json({
            message: 'Unable to process the password reset request right now.'
        });
    }
};

const resetPassword = async (req, res) => {
    const { token, password } = req.body || {};

    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
        return res.status(400).json({
            message: 'This password reset link is invalid or has expired.'
        });
    }

    if (typeof password !== 'string'
        || password.length < 8
        || password.length > 72) {
        return res.status(400).json({
            message: 'Password must be between 8 and 72 characters.'
        });
    }

    try {
        const tokenHash = crypto
            .createHash('sha256')
            .update(token)
            .digest('hex');
        const passwordHash = await bcrypt.hash(password, 12);
        const wasReset = await passwordResetModel.resetPassword(
            tokenHash,
            passwordHash
        );

        if (!wasReset) {
            return res.status(400).json({
                message: 'This password reset link is invalid or has expired.'
            });
        }

        return res.status(200).json({
            message: 'Password reset successfully. You can now sign in.'
        });
    } catch (error) {
        console.error('Password reset error:', error);

        return res.status(500).json({
            message: 'Unable to reset the password right now.'
        });
    }
};

const register = async (req, res) => {
    let client;
    let transactionStarted = false;

    try {
        const {
            username,
            email,
            phoneNumber,
            password
        } = req.body;

        // Validate required fields
        if (typeof username !== 'string'
            || typeof email !== 'string'
            || typeof phoneNumber !== 'string'
            || typeof password !== 'string'
            || !username
            || !email
            || !phoneNumber
            || !password) {
            return res.status(400).json({
                message: 'All fields are required.'
            });
        }

        // Validate password length
        if (password.length < 8 || password.length > 72) {
            return res.status(400).json({
                message: 'Password must be between 8 and 72 characters.'
            });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const normalizedPhoneNumber =
            normalizePhilippineMobileNumber(phoneNumber);

        // Check existing email
        const existingEmail = await userModel.findByEmail(normalizedEmail);
        const existingPhone = await userModel.findByPhone(normalizedPhoneNumber);

        if (existingEmail || existingPhone) {
            const sameUnverifiedAccount = existingEmail
                && existingPhone
                && String(existingEmail.id) === String(existingPhone.id)
                && !existingEmail.phone_verified
                && !existingEmail.email_verified
                && await bcrypt.compare(password, existingEmail.password);

            if (!sameUnverifiedAccount) {
                return res.status(409).json({
                    message: 'Email or phone number is already registered.'
                });
            }

            req.session.pendingVerificationUserId = existingEmail.id;
            await new Promise((resolve, reject) => {
                req.session.save((error) => {
                    if (error) reject(error);
                    else resolve();
                });
            });

            const pendingOTP =
                await phoneVerificationModel.findOTPByUserId(existingEmail.id);
            let deliveryChannel;

            if (!pendingOTP) {
                const otp = crypto.randomInt(100000, 1000000).toString();
                const otpHash = await bcrypt.hash(otp, 10);
                await phoneVerificationModel.createOrUpdateOTP(
                    existingEmail.id,
                    otpHash
                );

                try {
                    deliveryChannel = await deliverAndRecordOTP(
                        existingEmail,
                        otp
                    );
                } catch (error) {
                    console.error('OTP recovery delivery error:', error);

                    return res.status(502).json({
                        message: 'Account is ready for verification, but the code could not be sent. Please try resending it.'
                    });
                }
            }

            return res.status(200).json({
                message: deliveryChannel
                    ? getDeliveryMessage(deliveryChannel)
                    : 'Account is awaiting verification. Request a new code if needed.',
                user: {
                    id: existingEmail.id,
                    username: existingEmail.username,
                    email: existingEmail.email,
                    phone_number: existingEmail.phone_number
                }
            });
        }

        // Hash password
        const hashedPassword = await bcrypt.hash(password, 12);

        // Generate and hash the OTP before opening the transaction.
        const otp = crypto.randomInt(100000, 1000000).toString();
        const otpHash = await bcrypt.hash(otp, 10);

        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;

        const user = await userModel.createUser(
            username,
            normalizedEmail,
            normalizedPhoneNumber,
            hashedPassword,
            client
        );

        await phoneVerificationModel.createOrUpdateOTP(
            user.id,
            otpHash,
            client
        );

        await client.query('COMMIT');
        transactionStarted = false;

        req.session.pendingVerificationUserId = user.id;

        await new Promise((resolve, reject) => {
            req.session.save((error) => {
                if (error) reject(error);
                else resolve();
            });
        });

        let deliveryChannel;
        try {
            deliveryChannel = await deliverAndRecordOTP(user, otp);
        } catch (error) {
            console.error('OTP delivery error:', error);

            return res.status(502).json({
                message: 'Account created, but neither SMS nor email could deliver the verification code. Check the server configuration and try resending.'
            });
        }

        return res.status(201).json({
            message: getDeliveryMessage(deliveryChannel),
            user
        });

    } catch (error) {
        if (transactionStarted && client) {
            await client.query('ROLLBACK');
        }

        if (error.code === '23505') {
            return res.status(409).json({
                message: 'Email or phone number is already registered.'
            });
        }

        console.error('Registration error:', error);

        return res.status(500).json({
            message: 'Internal server error.'
        });

    } finally {
        if (client) {
            client.release();
        }
    }
};



const verifyOTP = async (req, res) => {
    let client;
    let transactionStarted = false;

    try {
        const { otp } = req.body;
        const userId = req.session.pendingVerificationUserId;

        // Check pending verification session
        if (!userId) {
            return res.status(401).json({
                message: 'No pending verification session found.'
            });
        }

        // Validate OTP
        if (!otp) {
            return res.status(400).json({
                message: 'OTP is required.'
            });
        }

        if (!/^\d{6}$/.test(String(otp))) {
            return res.status(400).json({
                message: 'OTP must contain exactly 6 digits.'
            });
        }

        client = await pool.connect();

        // Start database transaction
        await client.query('BEGIN');
        transactionStarted = true;

        // Retrieve OTP record and lock it
        const result = await client.query(
            `SELECT *
             FROM phone_verifications
             WHERE user_id = $1
             FOR UPDATE`,
            [userId]
        );

        const verification = result.rows[0];

        if (!verification) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(400).json({
                message: 'No pending OTP found.'
            });
        }

        // Check expiration
        if (new Date(verification.expires_at) <= new Date()) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(400).json({
                message: 'OTP has expired. Request a new one.'
            });
        }

        // Check maximum attempts
        if (verification.attempts >= 5) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(429).json({
                message: 'Too many attempts. Request a new OTP.'
            });
        }

        // Compare submitted OTP with stored hash
        const isValid = await bcrypt.compare(
            String(otp),
            verification.otp_hash
        );

        if (!isValid) {
            await client.query(
                `UPDATE phone_verifications
                 SET attempts = attempts + 1
                 WHERE user_id = $1`,
                [userId]
            );

            await client.query('COMMIT');
            transactionStarted = false;

            return res.status(400).json({
                message: 'Incorrect OTP.'
            });
        }

        const verificationColumn =
            verification.delivery_channel === 'email'
                ? 'email_verified'
                : 'phone_verified';
        const userResult = await client.query(
            `UPDATE users
             SET ${verificationColumn} = TRUE,
                 updated_at = NOW()
             WHERE id = $1
             RETURNING id, username, email, phone_number,
                       phone_verified, email_verified`,
            [userId]
        );

        if (userResult.rowCount === 0) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(404).json({
                message: 'User not found.'
            });
        }

        // Delete used OTP
        await client.query(
            'DELETE FROM phone_verifications WHERE user_id = $1',
            [userId]
        );

        // Commit database changes
        await client.query('COMMIT');
        transactionStarted = false;

        // Clear pending verification session
        delete req.session.pendingVerificationUserId;

        await new Promise((resolve, reject) => {
            req.session.save((error) => {
                if (error) reject(error);
                else resolve();
            });
        });

        return res.status(200).json({
            message: verification.delivery_channel === 'email'
                ? 'Email verified successfully.'
                : 'Phone number verified successfully.',
            user: userResult.rows[0],
            isLoggedIn: Boolean(req.session.userId)
        });

    } catch (error) {
        if (transactionStarted && client) {
            await client.query('ROLLBACK');
        }

        console.error('OTP verification error:', error);

        return res.status(500).json({
            message: 'Internal server error.'
        });

    } finally {
        if (client) {
            client.release();
        }
    }
};




const resendOTP = async (req, res) => {
    try {
        const requestedChannel = req.body?.channel === undefined
            ? 'phone'
            : req.body.channel;

        if (!['phone', 'email'].includes(requestedChannel)) {
            return res.status(400).json({
                message: 'Delivery channel must be phone or email.'
            });
        }

        // Get user ID from the server-side session
        const userId = req.session.pendingVerificationUserId;

        if (!userId) {
            return res.status(401).json({
                    message: 'No pending verification session found.'
            });
        }

        // Find user
        const user = await userModel.findById(userId);

        if (!user) {
            return res.status(404).json({
                message: 'User not found.'
            });
        }

        if (user.phone_verified || user.email_verified) {
            return res.status(400).json({
                message: 'The account is already verified.'
            });
        }

        // Find existing OTP
        const existingOTP =
            await phoneVerificationModel.findOTPByUserId(userId);

        if (!existingOTP) {
            return res.status(400).json({
                message: 'No pending verification found.'
            });
        }

        // Check resend limit
        if (existingOTP.resend_count >= 5) {
            return res.status(429).json({
                message: 'Maximum OTP resend limit reached.'
            });
        }

        // Check 60-second cooldown
        const secondsSinceLastSent =
            (Date.now() - new Date(existingOTP.last_sent_at).getTime()) / 1000;

        if (secondsSinceLastSent < 60) {
            return res.status(429).json({
                message: `Please wait ${Math.ceil(60 - secondsSinceLastSent)} seconds before requesting another OTP.`
            });
        }

        // Generate new OTP
        const otp = crypto.randomInt(100000, 1000000).toString();
        const otpHash = await bcrypt.hash(otp, 10);

        // Update OTP in database
        const updatedOTP = await phoneVerificationModel.resendOTP(
            userId,
            otpHash,
            requestedChannel
        );

        if (!updatedOTP) {
            return res.status(429).json({
                message: 'OTP could not be resent. Please wait or restart verification.'
            });
        }

        try {
            if (requestedChannel === 'email') {
                await emailService.sendVerificationCode(user.email, otp);

                return res.status(200).json({
                    message: 'A new code was sent to your registered email. Enter it to verify your email address.'
                });
            }

            const deliveryChannel = await deliverAndRecordOTP(user, otp);

            return res.status(200).json({
                message: getDeliveryMessage(deliveryChannel)
            });
        } catch (error) {
            console.error('OTP resend delivery error:', error);

            try {
                const restored = await phoneVerificationModel
                    .restoreOTPAfterDeliveryFailure(
                        userId,
                        otpHash,
                        existingOTP
                    );

                if (!restored) {
                    console.error(
                        'OTP restore skipped because the verification record changed.'
                    );
                }
            } catch (restoreError) {
                console.error('OTP restore after delivery failure error:', restoreError);
            }

            return res.status(502).json({
                message: requestedChannel === 'email'
                    ? 'Could not send the verification code to your email. Check the email delivery configuration and try again after the resend cooldown.'
                    : 'Neither SMS nor email could deliver the verification code. Check the server configuration and try again.',
                retryAfterSeconds: 60
            });
        }

    } catch (error) {
        console.error('Resend OTP error:', error);

        return res.status(500).json({
            message: 'Internal server error.'
        });
    }
};




const login = async (req, res) => {
    try {
        const { email, password } = req.body;

        // Validate required fields
        if (typeof email !== 'string'
            || typeof password !== 'string'
            || !email
            || !password) {
            return res.status(400).json({
                message: 'Email and password are required.'
            });
        }

        // Find user
        const user = await userModel.findByEmail(
            email.trim().toLowerCase()
        );

        if (!user) {
            return res.status(401).json({
                message: 'Invalid email or password.'
            });
        }

        // Check password
        const isPasswordValid = await bcrypt.compare(
            password,
            user.password
        );

        if (!isPasswordValid) {
            return res.status(401).json({
                message: 'Invalid email or password.'
            });
        }

        // Successful login
        // Regenerate session to prevent session fixation
        req.session.regenerate((err) => {
            if (err) {
                console.error('Session regeneration error:', err);

                return res.status(500).json({
                    message: 'Could not create session.'
                });
            }

            req.session.userId = user.id;
            if (!user.phone_verified && !user.email_verified) {
                req.session.pendingVerificationUserId = user.id;
            }

            req.session.save((err) => {
                if (err) {
                    console.error('Session save error:', err);

                    return res.status(500).json({
                        message: 'Could not save session.'
                    });
                }

                return res.status(200).json({
                    message: 'Login successful.',
                    user: {
                        id: user.id,
                        username: user.username,
                        email: user.email,
                        phone_number: user.phone_number
                    }
                });
            });
});

    } catch (error) {
        console.error('Login error:', error);

        return res.status(500).json({
            message: 'Internal server error.'
        });
    }
};


const getCurrentUser = async (req, res) => {
    try {
        const user = await userModel.findById(req.session.userId);

        if (!user) {
            return res.status(404).json({
                message: 'User not found.'
            });
        }

        return res.status(200).json({
            message: 'Authenticated user.',
            user
        });

    } catch (error) {
        console.error('Get current user error:', error);

        return res.status(500).json({
            message: 'Internal server error.'
        });
    }
};


const logout = (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            console.error('Logout error:', err);

            return res.status(500).json({
                message: 'Could not log out.'
            });
        }

        res.clearCookie('connect.sid');

        return res.status(200).json({
            message: 'Logout successful.'
        });
    });
};




module.exports = {
    register,
    verifyOTP,
    resendOTP,
    requestPasswordReset,
    resetPassword,
    login,
    getCurrentUser,
    logout
};
