const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const bcrypt = require('bcrypt');

const state = {
    users: new Map(),
    verification: null,
    sentCodes: [],
    emailedCodes: [],
    smsFailure: false,
    emailFailure: false,
    resetRequest: null,
    resetEmails: [],
    resetEmailFailure: false,
    nextUserId: 1
};

const fakePool = {
    connect: async () => ({
        query: async (sql, values = []) => {
            const query = sql.replace(/\s+/g, ' ').trim();

            if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(query)) {
                return { rows: [], rowCount: 0 };
            }

            if (query.startsWith('SELECT * FROM phone_verifications')) {
                return {
                    rows: state.verification ? [{ ...state.verification }] : [],
                    rowCount: state.verification ? 1 : 0
                };
            }

            if (query.startsWith('UPDATE phone_verifications')) {
                state.verification.attempts += 1;
                return { rows: [], rowCount: 1 };
            }

            if (query.startsWith('UPDATE users SET phone_verified = TRUE')
                || query.startsWith('UPDATE users SET email_verified = TRUE')) {
                const user = state.users.get(String(values[0]));
                if (!user) return { rows: [], rowCount: 0 };

                if (query.startsWith('UPDATE users SET email_verified = TRUE')) {
                    user.email_verified = true;
                } else {
                    user.phone_verified = true;
                }

                return { rows: [{
                    id: user.id,
                    username: user.username,
                    email: user.email,
                    phone_number: user.phone_number,
                    phone_verified: user.phone_verified,
                    email_verified: user.email_verified
                }], rowCount: 1 };
            }

            if (query.startsWith('DELETE FROM phone_verifications')) {
                state.verification = null;
                return { rows: [], rowCount: 1 };
            }

            throw new Error(`Unexpected SQL in auth controller test: ${query}`);
        },
        release: () => {}
    })
};

const userModel = {
    findByEmail: async (email) => [...state.users.values()].find(
        (user) => user.email.toLowerCase() === email.toLowerCase()
    ) || null,
    findByPhone: async (phoneNumber) => {
        const user = [...state.users.values()].find(
            (entry) => entry.phone_number === phoneNumber
        );
        return user ? { id: user.id } : null;
    },
    findById: async (id) => state.users.get(String(id)) || null,
    createUser: async (username, email, phoneNumber, password) => {
        const id = String(state.nextUserId++);
        const user = {
            id,
            username,
            email,
            phone_number: phoneNumber,
            password,
            phone_verified: false,
            email_verified: false
        };
        state.users.set(id, user);
        return { ...user, password: undefined };
    }
};

const phoneVerificationModel = {
    createOrUpdateOTP: async (userId, otpHash) => {
        state.verification = {
            id: '1',
            user_id: userId,
            otp_hash: otpHash,
            expires_at: new Date(Date.now() + 5 * 60 * 1000),
            attempts: 0,
            resend_count: 0,
            last_sent_at: new Date(),
            delivery_channel: 'phone'
        };
        return state.verification;
    },
    findOTPByUserId: async () => state.verification
        ? { ...state.verification }
        : null,
    resendOTP: async (userId, otpHash, deliveryChannel = 'phone') => {
        const record = state.verification;
        if (!record
            || String(record.user_id) !== String(userId)
            || Date.now() - new Date(record.last_sent_at).getTime() < 60000
            || record.resend_count >= 5) {
            return null;
        }

        record.otp_hash = otpHash;
        record.expires_at = new Date(Date.now() + 5 * 60 * 1000);
        record.attempts = 0;
        record.resend_count += 1;
        record.last_sent_at = new Date();
        record.delivery_channel = deliveryChannel;
        return { ...record };
    },
    restoreOTPAfterDeliveryFailure: async (userId, failedOtpHash, previousOTP) => {
        const record = state.verification;
        if (!record
            || String(record.user_id) !== String(userId)
            || record.otp_hash !== failedOtpHash) {
            return false;
        }

        record.otp_hash = previousOTP.otp_hash;
        record.expires_at = previousOTP.expires_at;
        record.attempts = previousOTP.attempts;
        record.resend_count = previousOTP.resend_count;
        record.delivery_channel = previousOTP.delivery_channel;
        return true;
    },
    setDeliveryChannel: async (userId, deliveryChannel) => {
        if (!state.verification
            || String(state.verification.user_id) !== String(userId)) {
            return null;
        }

        state.verification.delivery_channel = deliveryChannel;
        return { delivery_channel: deliveryChannel };
    }
};

const smsService = {
    sendVerificationCode: async (phoneNumber, otp) => {
        if (state.smsFailure) {
            throw new Error('TextBee unavailable');
        }

        state.sentCodes.push({ phoneNumber, otp });
    }
};

const emailService = {
    sendVerificationCode: async (email, otp) => {
        if (state.emailFailure) {
            throw new Error('SMTP unavailable');
        }

        state.emailedCodes.push({ email, otp });
    }
};

const passwordResetModel = {
    createOrReplace: async (userId, tokenHash) => {
        if (state.resetRequest
            && Date.now() - state.resetRequest.requestedAt < 60000) {
            return null;
        }

        state.resetRequest = {
            userId: String(userId),
            tokenHash,
            expiresAt: Date.now() + 30 * 60 * 1000,
            requestedAt: Date.now()
        };
        return { user_id: userId };
    },
    resetPassword: async (tokenHash, passwordHash) => {
        const request = state.resetRequest;
        if (!request
            || request.tokenHash !== tokenHash
            || request.expiresAt <= Date.now()) {
            return false;
        }

        const user = state.users.get(request.userId);
        if (!user) return false;

        user.password = passwordHash;
        state.resetRequest = null;
        return true;
    }
};

const brevoService = {
    sendPasswordResetEmail: async (email, token) => {
        if (state.resetEmailFailure) {
            throw new Error('Brevo unavailable');
        }

        state.resetEmails.push({ email, token });
    }
};

const mockedModules = [
    [require.resolve('../config/database'), fakePool],
    [require.resolve('../model/User'), userModel],
    [require.resolve('../model/PhoneVerification'), phoneVerificationModel],
    [require.resolve('../services/smsService'), smsService],
    [require.resolve('../services/emailService'), emailService],
    [require.resolve('../model/PasswordReset'), passwordResetModel],
    [require.resolve('../services/brevoService'), brevoService]
];

const previousModules = new Map();
for (const [filename, exports] of mockedModules) {
    previousModules.set(filename, require.cache[filename]);
    const mockedModule = new Module(filename);
    mockedModule.filename = filename;
    mockedModule.loaded = true;
    mockedModule.exports = exports;
    require.cache[filename] = mockedModule;
}

const deliveryServicePath = require.resolve('../services/otpDeliveryService');
const previousDeliveryService = require.cache[deliveryServicePath];
delete require.cache[deliveryServicePath];
const controllerPath = require.resolve('../controller/authController');
delete require.cache[controllerPath];
const authController = require('../controller/authController');

test.beforeEach(() => {
    state.users.clear();
    state.verification = null;
    state.sentCodes.length = 0;
    state.emailedCodes.length = 0;
    state.smsFailure = false;
    state.emailFailure = false;
    state.resetRequest = null;
    state.resetEmails.length = 0;
    state.resetEmailFailure = false;
    state.nextUserId = 1;
});

test.after(() => {
    delete require.cache[controllerPath];
    if (previousDeliveryService) {
        require.cache[deliveryServicePath] = previousDeliveryService;
    } else {
        delete require.cache[deliveryServicePath];
    }

    for (const [filename, previousModule] of previousModules) {
        if (previousModule) require.cache[filename] = previousModule;
        else delete require.cache[filename];
    }
});

const makeRequest = (body = {}, session = {}) => ({
    body,
    session: {
        ...session,
        save(callback) {
            callback(null);
        },
        regenerate(callback) {
            delete this.userId;
            delete this.pendingVerificationUserId;
            callback(null);
        }
    }
});

const makeResponse = () => ({
    statusCode: 200,
    body: null,
    status(code) {
        this.statusCode = code;
        return this;
    },
    json(body) {
        this.body = body;
        return this;
    }
});

const registration = {
    username: 'test_user',
    email: 'test@example.com',
    phoneNumber: '09171234567',
    password: 'a-strong-password'
};

test('registers, verifies, and logs in an account', async () => {
    const registerRequest = makeRequest(registration);
    const registerResponse = makeResponse();

    await authController.register(registerRequest, registerResponse);

    assert.equal(registerResponse.statusCode, 201);
    assert.equal(state.users.get('1').phone_number, '+639171234567');
    assert.equal(registerRequest.session.pendingVerificationUserId, '1');
    assert.equal(state.sentCodes.length, 1);
    assert.equal(state.emailedCodes.length, 0);

    const wrongCodeResponse = makeResponse();
    await authController.verifyOTP(
        makeRequest({ otp: '000000' }, registerRequest.session),
        wrongCodeResponse
    );
    assert.equal(wrongCodeResponse.statusCode, 400);
    assert.equal(state.verification.attempts, 1);

    const verifyResponse = makeResponse();
    await authController.verifyOTP(
        makeRequest({ otp: state.sentCodes[0].otp }, registerRequest.session),
        verifyResponse
    );
    assert.equal(verifyResponse.statusCode, 200);
    assert.equal(state.users.get('1').phone_verified, true);
    assert.equal(state.users.get('1').email_verified, false);
    assert.equal(state.verification, null);

    const loginRequest = makeRequest({
        email: registration.email,
        password: registration.password
    });
    const loginResponse = makeResponse();
    await authController.login(loginRequest, loginResponse);

    assert.equal(loginResponse.statusCode, 200);
    assert.equal(loginRequest.session.userId, '1');
});

test('falls back to email and verifies email when TextBee fails', async () => {
    state.smsFailure = true;

    const registerRequest = makeRequest(registration);
    const registerResponse = makeResponse();
    await authController.register(registerRequest, registerResponse);

    assert.equal(registerResponse.statusCode, 201);
    assert.match(registerResponse.body.message, /emailed/i);
    assert.equal(state.sentCodes.length, 0);
    assert.equal(state.emailedCodes.length, 1);
    assert.equal(state.verification.delivery_channel, 'email');

    const verifyResponse = makeResponse();
    await authController.verifyOTP(
        makeRequest({ otp: state.emailedCodes[0].otp }, registerRequest.session),
        verifyResponse
    );

    assert.equal(verifyResponse.statusCode, 200);
    assert.equal(state.users.get('1').phone_verified, false);
    assert.equal(state.users.get('1').email_verified, true);

    const loginResponse = makeResponse();
    await authController.login(
        makeRequest({
            email: registration.email,
            password: registration.password
        }),
        loginResponse
    );
    assert.equal(loginResponse.statusCode, 200);
});

test('uses email fallback when a resent TextBee OTP cannot be sent', async () => {
    const registerRequest = makeRequest(registration);
    await authController.register(registerRequest, makeResponse());

    state.smsFailure = true;
    state.verification.last_sent_at = new Date(Date.now() - 61000);

    const resendResponse = makeResponse();
    await authController.resendOTP(
        makeRequest({}, registerRequest.session),
        resendResponse
    );

    assert.equal(resendResponse.statusCode, 200);
    assert.match(resendResponse.body.message, /emailed/i);
    assert.equal(state.verification.delivery_channel, 'email');
    assert.equal(state.emailedCodes.length, 1);
});

test('allows choosing email for a resent OTP and verifies the email address', async () => {
    const registerRequest = makeRequest(registration);
    await authController.register(registerRequest, makeResponse());
    state.verification.last_sent_at = new Date(Date.now() - 61000);

    const resendResponse = makeResponse();
    await authController.resendOTP(
        makeRequest({ channel: 'email' }, registerRequest.session),
        resendResponse
    );

    assert.equal(resendResponse.statusCode, 200);
    assert.match(resendResponse.body.message, /registered email/i);
    assert.equal(state.sentCodes.length, 1);
    assert.equal(state.emailedCodes.length, 1);
    assert.equal(state.verification.delivery_channel, 'email');

    const verifyResponse = makeResponse();
    await authController.verifyOTP(
        makeRequest({ otp: state.emailedCodes[0].otp }, registerRequest.session),
        verifyResponse
    );

    assert.equal(verifyResponse.statusCode, 200);
    assert.equal(state.users.get('1').phone_verified, false);
    assert.equal(state.users.get('1').email_verified, true);
});

test('preserves the previous valid OTP when email delivery fails', async () => {
    const registerRequest = makeRequest(registration);
    await authController.register(registerRequest, makeResponse());
    const originalOtp = state.sentCodes[0].otp;
    const originalRecord = { ...state.verification };
    state.verification.last_sent_at = new Date(Date.now() - 61000);
    state.emailFailure = true;

    const resendResponse = makeResponse();
    await authController.resendOTP(
        makeRequest({ channel: 'email' }, registerRequest.session),
        resendResponse
    );

    assert.equal(resendResponse.statusCode, 502);
    assert.equal(state.verification.otp_hash, originalRecord.otp_hash);
    assert.equal(state.verification.delivery_channel, originalRecord.delivery_channel);
    assert.equal(state.verification.resend_count, originalRecord.resend_count);
    assert.ok(Date.now() - new Date(state.verification.last_sent_at).getTime() < 5000);

    const verifyResponse = makeResponse();
    await authController.verifyOTP(
        makeRequest({ otp: originalOtp }, registerRequest.session),
        verifyResponse
    );

    assert.equal(verifyResponse.statusCode, 200);
    assert.equal(state.users.get('1').phone_verified, true);
});

test('rejects unknown OTP delivery channels', async () => {
    const response = makeResponse();
    await authController.resendOTP(
        makeRequest({ channel: 'other' }, { pendingVerificationUserId: '1' }),
        response
    );

    assert.equal(response.statusCode, 400);
    assert.match(response.body.message, /phone or email/i);
});

test('reports failure when both TextBee and SMTP delivery fail', async () => {
    state.smsFailure = true;
    state.emailFailure = true;

    const response = makeResponse();
    await authController.register(makeRequest(registration), response);

    assert.equal(response.statusCode, 502);
    assert.match(response.body.message, /neither SMS nor email/i);
});

test('requests and consumes a one-time email password reset token', async () => {
    const registrationResponse = makeResponse();
    await authController.register(
        makeRequest(registration),
        registrationResponse
    );
    const user = state.users.get('1');
    const oldPasswordHash = user.password;

    const requestResponse = makeResponse();
    await authController.requestPasswordReset(
        makeRequest({ email: registration.email }),
        requestResponse
    );

    assert.equal(requestResponse.statusCode, 200);
    assert.match(requestResponse.body.message, /if an account exists/i);
    assert.equal(state.resetEmails.length, 1);
    assert.equal(state.resetEmails[0].email, registration.email);
    assert.notEqual(
        state.resetRequest.tokenHash,
        state.resetEmails[0].token
    );

    const resetResponse = makeResponse();
    await authController.resetPassword(
        makeRequest({
            token: state.resetEmails[0].token,
            password: 'a-new-strong-password'
        }),
        resetResponse
    );

    assert.equal(resetResponse.statusCode, 200);
    assert.equal(state.resetRequest, null);
    assert.equal(await bcrypt.compare('a-new-strong-password', user.password), true);
    assert.equal(await bcrypt.compare('a-strong-password', user.password), false);
    assert.notEqual(user.password, oldPasswordHash);
});

test('does not disclose whether an email has an account', async () => {
    state.users.set('1', {
        id: '1',
        username: 'test_user',
        email: registration.email,
        phone_number: '+639171234567',
        password: 'stored-hash',
        phone_verified: true,
        email_verified: false
    });

    const knownResponse = makeResponse();
    await authController.requestPasswordReset(
        makeRequest({ email: registration.email }),
        knownResponse
    );

    state.resetRequest = null;
    const unknownResponse = makeResponse();
    await authController.requestPasswordReset(
        makeRequest({ email: 'unknown@example.com' }),
        unknownResponse
    );

    assert.equal(knownResponse.statusCode, 200);
    assert.equal(unknownResponse.statusCode, 200);
    assert.equal(knownResponse.body.message, unknownResponse.body.message);
    assert.equal(state.resetEmails.length, 1);
});

test('keeps the generic response and request cooldown when Brevo fails', async () => {
    state.resetEmailFailure = true;
    const registrationResponse = makeResponse();
    await authController.register(
        makeRequest(registration),
        registrationResponse
    );

    const response = makeResponse();
    await authController.requestPasswordReset(
        makeRequest({ email: registration.email }),
        response
    );

    assert.equal(response.statusCode, 200);
    assert.ok(state.resetRequest);
    assert.equal(state.resetEmails.length, 0);
});

test('rejects expired, malformed, and reused password reset tokens', async () => {
    const registrationResponse = makeResponse();
    await authController.register(
        makeRequest(registration),
        registrationResponse
    );
    await authController.requestPasswordReset(
        makeRequest({ email: registration.email }),
        makeResponse()
    );

    const token = state.resetEmails[0].token;
    state.resetRequest.expiresAt = Date.now() - 1;
    const expiredResponse = makeResponse();
    await authController.resetPassword(
        makeRequest({ token, password: 'a-new-strong-password' }),
        expiredResponse
    );
    assert.equal(expiredResponse.statusCode, 400);

    const malformedResponse = makeResponse();
    await authController.resetPassword(
        makeRequest({ token: 'not-a-token', password: 'a-new-strong-password' }),
        malformedResponse
    );
    assert.equal(malformedResponse.statusCode, 400);

    state.resetRequest.expiresAt = Date.now() + 60000;
    const validResponse = makeResponse();
    await authController.resetPassword(
        makeRequest({ token, password: 'a-new-strong-password' }),
        validResponse
    );
    assert.equal(validResponse.statusCode, 200);

    const reusedResponse = makeResponse();
    await authController.resetPassword(
        makeRequest({ token, password: 'another-new-password' }),
        reusedResponse
    );
    assert.equal(reusedResponse.statusCode, 400);
});

test('resumes an unverified registration and resends after expiry', async () => {
    const firstRegistrationResponse = makeResponse();
    await authController.register(
        makeRequest(registration),
        firstRegistrationResponse
    );
    state.verification.expires_at = new Date(Date.now() - 1000);
    state.verification.last_sent_at = new Date(Date.now() - 61000);

    const resumeRequest = makeRequest(registration);
    const resumeResponse = makeResponse();
    await authController.register(resumeRequest, resumeResponse);
    assert.equal(resumeResponse.statusCode, 200);

    const resendResponse = makeResponse();
    await authController.resendOTP(
        makeRequest({}, resumeRequest.session),
        resendResponse
    );
    assert.equal(resendResponse.statusCode, 200);
    assert.equal(state.sentCodes.length, 2);

    const verifyResponse = makeResponse();
    await authController.verifyOTP(
        makeRequest({ otp: state.sentCodes[1].otp }, resumeRequest.session),
        verifyResponse
    );
    assert.equal(verifyResponse.statusCode, 200);
});

test('repairs an unverified account with no pending OTP record', async () => {
    const initialResponse = makeResponse();
    await authController.register(makeRequest(registration), initialResponse);
    state.verification = null;

    const resumeRequest = makeRequest(registration);
    const resumeResponse = makeResponse();
    await authController.register(resumeRequest, resumeResponse);

    assert.equal(resumeResponse.statusCode, 200);
    assert.ok(state.verification);
    assert.equal(state.sentCodes.length, 2);

    const verifyResponse = makeResponse();
    await authController.verifyOTP(
        makeRequest({ otp: state.sentCodes[1].otp }, resumeRequest.session),
        verifyResponse
    );
    assert.equal(verifyResponse.statusCode, 200);
});

test('allows an unverified user into the dashboard session and supports verification there', async () => {
    const registerResponse = makeResponse();
    await authController.register(
        makeRequest(registration),
        registerResponse
    );

    const user = state.users.get('1');
    const loginResponse = makeResponse();
    const loginRequest = makeRequest({
        email: registration.email,
        password: registration.password
    });
    await authController.login(loginRequest, loginResponse);

    assert.equal(loginResponse.statusCode, 200);
    assert.equal(loginRequest.session.userId, user.id);
    assert.equal(loginRequest.session.pendingVerificationUserId, user.id);

    const verifyRequest = makeRequest(
        { otp: state.sentCodes[0].otp },
        loginRequest.session
    );
    const verifyResponse = makeResponse();
    await authController.verifyOTP(verifyRequest, verifyResponse);

    assert.equal(verifyResponse.statusCode, 200);
    assert.equal(verifyResponse.body.isLoggedIn, true);
    assert.equal(verifyRequest.session.userId, user.id);
    assert.equal(verifyRequest.session.pendingVerificationUserId, undefined);
    assert.equal(user.phone_verified, true);
});

test('allows resend after OTP attempt lockout', async () => {
    const registerResponse = makeResponse();
    const registerRequest = makeRequest(registration);
    await authController.register(registerRequest, registerResponse);

    for (let attempt = 0; attempt < 5; attempt += 1) {
        const response = makeResponse();
        await authController.verifyOTP(
            makeRequest({ otp: '000000' }, registerRequest.session),
            response
        );
        assert.equal(response.statusCode, 400);
    }

    const lockedResponse = makeResponse();
    await authController.verifyOTP(
        makeRequest({ otp: '000000' }, registerRequest.session),
        lockedResponse
    );
    assert.equal(lockedResponse.statusCode, 429);
    assert.equal(state.verification.attempts, 5);

    state.verification.last_sent_at = new Date(Date.now() - 61000);
    const resendResponse = makeResponse();
    await authController.resendOTP(
        makeRequest({}, registerRequest.session),
        resendResponse
    );
    assert.equal(resendResponse.statusCode, 200);
    assert.equal(state.verification.attempts, 0);
});
