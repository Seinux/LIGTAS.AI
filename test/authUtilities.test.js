const test = require('node:test');
const assert = require('node:assert/strict');

const { normalizePhilippineMobileNumber } = require('../utils/phoneNumber');
const {
    getDeliveryMode,
    sendVerificationCode
} = require('../services/smsService');
const emailService = require('../services/emailService');
const brevoService = require('../services/brevoService');
const nodemailer = require('nodemailer');

test('normalizes Philippine mobile numbers to E.164', () => {
    assert.equal(
        normalizePhilippineMobileNumber('09171234567'),
        '+639171234567'
    );
    assert.equal(
        normalizePhilippineMobileNumber('+639171234567'),
        '+639171234567'
    );
});

test('rejects invalid Philippine mobile numbers', () => {
    assert.throws(
        () => normalizePhilippineMobileNumber('0212345678'),
        /valid Philippine mobile number/
    );
});

test('defaults to console delivery in development and TextBee in production', () => {
    const previousMode = process.env.OTP_DELIVERY_MODE;
    const previousEnvironment = process.env.NODE_ENV;

    try {
        delete process.env.OTP_DELIVERY_MODE;
        process.env.NODE_ENV = 'development';
        assert.equal(getDeliveryMode(), 'console');

        process.env.NODE_ENV = 'production';
        assert.equal(getDeliveryMode(), 'textbee');
    } finally {
        if (previousMode === undefined) delete process.env.OTP_DELIVERY_MODE;
        else process.env.OTP_DELIVERY_MODE = previousMode;

        if (previousEnvironment === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousEnvironment;
    }
});

test('prevents console OTP delivery in production', async () => {
    const previousMode = process.env.OTP_DELIVERY_MODE;
    const previousEnvironment = process.env.NODE_ENV;

    try {
        process.env.OTP_DELIVERY_MODE = 'console';
        process.env.NODE_ENV = 'production';

        await assert.rejects(
            sendVerificationCode('+639171234567', '123456'),
            /not allowed in production/
        );
    } finally {
        if (previousMode === undefined) delete process.env.OTP_DELIVERY_MODE;
        else process.env.OTP_DELIVERY_MODE = previousMode;

        if (previousEnvironment === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousEnvironment;
    }
});

test('requires a TextBee API key before sending', async () => {
    const previousMode = process.env.OTP_DELIVERY_MODE;
    const previousApiKey = process.env.TEXTBEE_API_KEY;

    try {
        process.env.OTP_DELIVERY_MODE = 'textbee';
        delete process.env.TEXTBEE_API_KEY;

        await assert.rejects(
            sendVerificationCode('+639171234567', '123456'),
            /TEXTBEE_API_KEY is required/
        );
    } finally {
        if (previousMode === undefined) delete process.env.OTP_DELIVERY_MODE;
        else process.env.OTP_DELIVERY_MODE = previousMode;

        if (previousApiKey === undefined) delete process.env.TEXTBEE_API_KEY;
        else process.env.TEXTBEE_API_KEY = previousApiKey;
    }
});

test('sends TextBee requests with the configured device and OTP message', async () => {
    const previousMode = process.env.OTP_DELIVERY_MODE;
    const previousApiKey = process.env.TEXTBEE_API_KEY;
    const previousDeviceId = process.env.TEXTBEE_DEVICE_ID;
    const previousFetch = global.fetch;

    try {
        process.env.OTP_DELIVERY_MODE = 'textbee';
        process.env.TEXTBEE_API_KEY = 'test-api-key';
        process.env.TEXTBEE_DEVICE_ID = 'test-device';
        global.fetch = async (url, options) => {
            assert.equal(
                url,
                'https://api.textbee.dev/api/v1/gateway/send-sms'
            );
            assert.equal(options.method, 'POST');
            assert.equal(options.headers['x-api-key'], 'test-api-key');
            const payload = JSON.parse(options.body);
            assert.deepEqual(payload.recipients, ['+639171234567']);
            assert.equal(payload.deviceId, 'test-device');
            assert.match(payload.message, /123456/);

            return {
                ok: true,
                json: async () => ({
                    data: { success: true, smsBatchId: 'batch-1' }
                })
            };
        };

        await sendVerificationCode('+639171234567', '123456');
    } finally {
        if (previousMode === undefined) delete process.env.OTP_DELIVERY_MODE;
        else process.env.OTP_DELIVERY_MODE = previousMode;

        if (previousApiKey === undefined) delete process.env.TEXTBEE_API_KEY;
        else process.env.TEXTBEE_API_KEY = previousApiKey;

        if (previousDeviceId === undefined) delete process.env.TEXTBEE_DEVICE_ID;
        else process.env.TEXTBEE_DEVICE_ID = previousDeviceId;

        global.fetch = previousFetch;
    }
});

test('reports TextBee delivery failures', async () => {
    const previousMode = process.env.OTP_DELIVERY_MODE;
    const previousApiKey = process.env.TEXTBEE_API_KEY;
    const previousFetch = global.fetch;

    try {
        process.env.OTP_DELIVERY_MODE = 'textbee';
        process.env.TEXTBEE_API_KEY = 'test-api-key';
        global.fetch = async () => ({
            ok: true,
            json: async () => ({
                data: { success: false },
                message: 'No enabled gateway device'
            })
        });

        await assert.rejects(
            sendVerificationCode('+639171234567', '123456'),
            /TextBee rejected the OTP request/
        );
    } finally {
        if (previousMode === undefined) delete process.env.OTP_DELIVERY_MODE;
        else process.env.OTP_DELIVERY_MODE = previousMode;

        if (previousApiKey === undefined) delete process.env.TEXTBEE_API_KEY;
        else process.env.TEXTBEE_API_KEY = previousApiKey;

        global.fetch = previousFetch;
    }
});

test('sends the OTP through configured SMTP', async () => {
    const previousConfig = {
        host: process.env.SMTP_HOST,
        port: process.env.SMTP_PORT,
        user: process.env.SMTP_USER,
        password: process.env.SMTP_PASSWORD,
        from: process.env.SMTP_FROM,
        brevoApiKey: process.env.BREVO_API_KEY,
        brevoSenderEmail: process.env.BREVO_SENDER_EMAIL
    };
    const previousCreateTransport = nodemailer.createTransport;

    try {
        process.env.SMTP_HOST = 'smtp.example.test';
        process.env.SMTP_PORT = '587';
        process.env.SMTP_USER = 'user@example.test';
        process.env.SMTP_PASSWORD = 'test-password';
        process.env.SMTP_FROM = 'noreply@example.test';
        delete process.env.BREVO_API_KEY;
        delete process.env.BREVO_SENDER_EMAIL;

        nodemailer.createTransport = (config) => {
            assert.equal(config.host, 'smtp.example.test');
            assert.equal(config.port, 587);
            assert.equal(config.secure, false);
            return {
                sendMail: async (message) => {
                    assert.equal(message.from, 'noreply@example.test');
                    assert.equal(message.to, 'recipient@example.test');
                    assert.match(message.text, /123456/);
                }
            };
        };

        await emailService.sendVerificationCode(
            'recipient@example.test',
            '123456'
        );
    } finally {
        Object.entries(previousConfig).forEach(([key, value]) => {
            const environmentKey = {
                host: 'SMTP_HOST',
                port: 'SMTP_PORT',
                user: 'SMTP_USER',
                password: 'SMTP_PASSWORD',
                from: 'SMTP_FROM',
                brevoApiKey: 'BREVO_API_KEY',
                brevoSenderEmail: 'BREVO_SENDER_EMAIL'
            }[key];
            if (value === undefined) delete process.env[environmentKey];
            else process.env[environmentKey] = value;
        });

        test('sends OTP through Brevo HTTP API when API credentials are configured', async () => {
            const previousConfig = {
                apiKey: process.env.BREVO_API_KEY,
                senderEmail: process.env.BREVO_SENDER_EMAIL,
                senderName: process.env.BREVO_SENDER_NAME
            };
            const previousFetch = global.fetch;

            try {
                process.env.BREVO_API_KEY = 'test-brevo-key';
                process.env.BREVO_SENDER_EMAIL = 'verified@example.test';
                process.env.BREVO_SENDER_NAME = 'LIGTAS Tests';

                global.fetch = async (url, options) => {
                    assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
                    assert.equal(options.headers['api-key'], 'test-brevo-key');

                    const payload = JSON.parse(options.body);
                    assert.deepEqual(payload.sender, {
                        name: 'LIGTAS Tests',
                        email: 'verified@example.test'
                    });
                    assert.deepEqual(payload.to, [{ email: 'recipient@example.test' }]);
                    assert.match(payload.textContent, /123456/);

                    return { ok: true, status: 201 };
                };

                await emailService.sendVerificationCode(
                    'recipient@example.test',
                    '123456'
                );
            } finally {
                const mappings = {
                    BREVO_API_KEY: previousConfig.apiKey,
                    BREVO_SENDER_EMAIL: previousConfig.senderEmail,
                    BREVO_SENDER_NAME: previousConfig.senderName
                };
                Object.entries(mappings).forEach(([key, value]) => {
                    if (value === undefined) delete process.env[key];
                    else process.env[key] = value;
                });
                global.fetch = previousFetch;
            }
        });

        test('sends password reset email through the Brevo transactional API', async () => {
            const previousConfig = {
                apiKey: process.env.BREVO_API_KEY,
                senderEmail: process.env.BREVO_SENDER_EMAIL,
                senderName: process.env.BREVO_SENDER_NAME,
                appBaseUrl: process.env.APP_BASE_URL,
                environment: process.env.NODE_ENV
            };
            const previousFetch = global.fetch;

            try {
                process.env.BREVO_API_KEY = 'test-brevo-key';
                process.env.BREVO_SENDER_EMAIL = 'verified@example.test';
                process.env.BREVO_SENDER_NAME = 'LIGTAS Tests';
                process.env.APP_BASE_URL = 'https://ligtas.example.test/';
                process.env.NODE_ENV = 'production';

                global.fetch = async (url, options) => {
                    assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
                    assert.equal(options.method, 'POST');
                    assert.equal(options.headers['api-key'], 'test-brevo-key');

                    const payload = JSON.parse(options.body);
                    assert.deepEqual(payload.sender, {
                        name: 'LIGTAS Tests',
                        email: 'verified@example.test'
                    });
                    assert.deepEqual(payload.to, [{ email: 'recipient@example.test' }]);
                    assert.equal(payload.subject, 'Reset your LIGTAS.AI password');
                    assert.match(
                        payload.textContent,
                        /https:\/\/ligtas\.example\.test\/reset-password\?token=abc123/
                    );

                    return { ok: true, status: 201 };
                };

                await brevoService.sendPasswordResetEmail(
                    'recipient@example.test',
                    'abc123'
                );
            } finally {
                const mappings = {
                    BREVO_API_KEY: previousConfig.apiKey,
                    BREVO_SENDER_EMAIL: previousConfig.senderEmail,
                    BREVO_SENDER_NAME: previousConfig.senderName,
                    APP_BASE_URL: previousConfig.appBaseUrl,
                    NODE_ENV: previousConfig.environment
                };

                Object.entries(mappings).forEach(([key, value]) => {
                    if (value === undefined) delete process.env[key];
                    else process.env[key] = value;
                });
                global.fetch = previousFetch;
            }
        });

        test('requires HTTPS for production Brevo reset links', async () => {
            const previousConfig = {
                apiKey: process.env.BREVO_API_KEY,
                senderEmail: process.env.BREVO_SENDER_EMAIL,
                appBaseUrl: process.env.APP_BASE_URL,
                environment: process.env.NODE_ENV
            };

            try {
                process.env.BREVO_API_KEY = 'test-brevo-key';
                process.env.BREVO_SENDER_EMAIL = 'verified@example.test';
                process.env.APP_BASE_URL = 'http://ligtas.example.test';
                process.env.NODE_ENV = 'production';

                await assert.rejects(
                    brevoService.sendPasswordResetEmail(
                        'recipient@example.test',
                        'abc123'
                    ),
                    /must be HTTPS in production/
                );
            } finally {
                const mappings = {
                    BREVO_API_KEY: previousConfig.apiKey,
                    BREVO_SENDER_EMAIL: previousConfig.senderEmail,
                    APP_BASE_URL: previousConfig.appBaseUrl,
                    NODE_ENV: previousConfig.environment
                };

                Object.entries(mappings).forEach(([key, value]) => {
                    if (value === undefined) delete process.env[key];
                    else process.env[key] = value;
                });
            }
        });
        nodemailer.createTransport = previousCreateTransport;
    }
});
