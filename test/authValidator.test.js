const test = require('node:test');
const assert = require('node:assert/strict');

const { registerValidation } = require('../middleware/validator/authValidator');

const validateRegistration = async (email) => {
    const request = {
        body: {
            username: 'test_user',
            email,
            phoneNumber: '09171234567',
            password: 'a-strong-password'
        }
    };

    await Promise.all(
        registerValidation.map((validation) => validation.run(request))
    );

    return request.body.email;
};

test('preserves dots in Gmail registration addresses', async () => {
    assert.equal(
        await validateRegistration('vidad.j.m.bscs@gmail.com'),
        'vidad.j.m.bscs@gmail.com'
    );
});

test('preserves plus-address tags during email normalization', async () => {
    assert.equal(
        await validateRegistration('vidad.j.m.bscs+ligtas@gmail.com'),
        'vidad.j.m.bscs+ligtas@gmail.com'
    );
});
