const nodemailer = require('nodemailer');
const brevoService = require('./brevoService');

const getSMTPConfig = () => {
    const host = process.env.SMTP_HOST;
    const user = process.env.SMTP_USER;
    const password = process.env.SMTP_PASSWORD;
    const from = process.env.SMTP_FROM || user;
    const port = Number(process.env.SMTP_PORT || 587);

    if (!host || !user || !password || !from) {
        throw new Error(
            'SMTP_HOST, SMTP_USER, and SMTP_PASSWORD are required for email OTP delivery.'
        );
    }

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('SMTP_PORT must be a valid port number.');
    }

    return {
        host,
        port,
        secure: port === 465,
        auth: { user, pass: password },
        from
    };
};

const sendVerificationCode = async (email, otp) => {
    if (process.env.BREVO_API_KEY && process.env.BREVO_SENDER_EMAIL) {
        return brevoService.sendVerificationCodeEmail(email, otp);
    }

    const config = getSMTPConfig();
    const transporter = nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        auth: config.auth
    });

    await transporter.sendMail({
        from: config.from,
        to: email,
        subject: 'Your LIGTAS.AI verification code',
        text: `Your LIGTAS.AI verification code is ${otp}. It expires in 5 minutes.`
    });
};

module.exports = {
    getSMTPConfig,
    sendVerificationCode
};
