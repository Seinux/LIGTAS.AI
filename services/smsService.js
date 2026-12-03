const getDeliveryMode = () => process.env.OTP_DELIVERY_MODE
    || (process.env.NODE_ENV === 'production' ? 'textbee' : 'console');

const sendVerificationCode = async (phoneNumber, otp) => {
    const mode = getDeliveryMode();

    if (mode === 'console') {
        if (process.env.NODE_ENV === 'production') {
            throw new Error('Console OTP delivery is not allowed in production.');
        }

        console.info(`[OTP development only] ${phoneNumber}: ${otp}`);
        return;
    }

    if (mode !== 'textbee') {
        throw new Error(`Unsupported OTP_DELIVERY_MODE: ${mode}`);
    }

    const apiKey = process.env.TEXTBEE_API_KEY;

    if (!apiKey) {
        throw new Error('TEXTBEE_API_KEY is required for TextBee OTP delivery.');
    }

    const payload = {
        recipients: [phoneNumber],
        message: `LIGTAS.AI verification code: ${otp}. It expires in 5 minutes.`
    };

    if (process.env.TEXTBEE_DEVICE_ID) {
        payload.deviceId = process.env.TEXTBEE_DEVICE_ID;
    }

    const response = await fetch(
        'https://api.textbee.dev/api/v1/gateway/send-sms',
        {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': apiKey
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(10000)
        }
    );

    let result;
    try {
        result = await response.json();
    } catch {
        result = null;
    }

    if (!response.ok || result?.data?.success !== true) {
        const providerMessage = result?.message || result?.error;
        const detail = providerMessage ? `: ${providerMessage}` : '.';
        throw new Error(
            `TextBee rejected the OTP request (HTTP ${response.status})${detail}`
        );
    }
};

module.exports = {
    getDeliveryMode,
    sendVerificationCode
};
