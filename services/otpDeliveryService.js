const smsService = require('./smsService');
const emailService = require('./emailService');

const sendVerificationCode = async (phoneNumber, email, otp) => {
    try {
        await smsService.sendVerificationCode(phoneNumber, otp);
        return 'phone';
    } catch (smsError) {
        console.error(
            'SMS OTP delivery failed; attempting email fallback:',
            smsError.message
        );

        try {
            await emailService.sendVerificationCode(email, otp);
            return 'email';
        } catch (emailError) {
            throw new AggregateError(
                [smsError, emailError],
                'SMS and email OTP delivery both failed.'
            );
        }
    }
};

module.exports = {
    sendVerificationCode
};
