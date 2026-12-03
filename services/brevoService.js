const getConfig = () => {
    const apiKey = process.env.BREVO_API_KEY;
    const senderEmail = process.env.BREVO_SENDER_EMAIL;
    const senderName = process.env.BREVO_SENDER_NAME || 'LIGTAS.AI';
    const baseUrl = process.env.APP_BASE_URL;

    if (!apiKey || !senderEmail || !baseUrl) {
        throw new Error(
            'BREVO_API_KEY, BREVO_SENDER_EMAIL, and APP_BASE_URL are required for password reset email.'
        );
    }

    let parsedBaseUrl;
    try {
        parsedBaseUrl = new URL(baseUrl);
    } catch {
        throw new Error('APP_BASE_URL must be a valid HTTP or HTTPS URL.');
    }

    if (!['http:', 'https:'].includes(parsedBaseUrl.protocol)
        || parsedBaseUrl.username
        || parsedBaseUrl.password
        || (process.env.NODE_ENV === 'production'
            && parsedBaseUrl.protocol !== 'https:')) {
        throw new Error(
            'APP_BASE_URL must be HTTPS in production and must not contain credentials.'
        );
    }

    return {
        apiKey,
        senderEmail,
        senderName,
        baseUrl: parsedBaseUrl.origin
    };
};

const sendPasswordResetEmail = async (email, token) => {
    const config = getConfig();
    const resetUrl = new URL('/reset-password', config.baseUrl);
    resetUrl.searchParams.set('token', token);

    const payload = {
        sender: {
            name: config.senderName,
            email: config.senderEmail
        },
        to: [{ email }],
        subject: 'Reset your LIGTAS.AI password',
        textContent: [
            'We received a request to reset your LIGTAS.AI password.',
            `Use this link within 30 minutes: ${resetUrl.toString()}`,
            'If you did not request a reset, you can ignore this email.'
        ].join('\n\n'),
        htmlContent: `<p>We received a request to reset your LIGTAS.AI password.</p>
<p><a href="${resetUrl.toString()}">Reset your password</a></p>
<p>This link expires in 30 minutes. If you did not request a reset, you can ignore this email.</p>`
    };

    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
            'api-key': config.apiKey,
            'Content-Type': 'application/json',
            'Accept': 'application/json'
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000)
    });

    if (!response.ok) {
        throw new Error(
            `Brevo rejected the password reset email (HTTP ${response.status}).`
        );
    }
};

module.exports = {
    getConfig,
    sendPasswordResetEmail
};
