const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const userModelPath = require.resolve('../model/User');
const middlewarePath = require.resolve('../middleware/requireVerifiedContact');
const previousUserModel = require.cache[userModelPath];
let currentUser;

const mockedUserModel = new Module(userModelPath);
mockedUserModel.filename = userModelPath;
mockedUserModel.loaded = true;
mockedUserModel.exports = {
    findById: async () => currentUser
};
require.cache[userModelPath] = mockedUserModel;

delete require.cache[middlewarePath];
const requireVerifiedContact = require('../middleware/requireVerifiedContact');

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

test.beforeEach(() => {
    currentUser = {
        id: '1',
        phone_verified: false,
        email_verified: false
    };
});

test.after(() => {
    delete require.cache[middlewarePath];
    if (previousUserModel) require.cache[userModelPath] = previousUserModel;
    else delete require.cache[userModelPath];
});

test('blocks report requests when neither phone nor email is verified', async () => {
    const response = makeResponse();
    let nextCalled = false;

    await requireVerifiedContact(
        { session: { userId: '1' } },
        response,
        () => { nextCalled = true; }
    );

    assert.equal(response.statusCode, 403);
    assert.equal(response.body.verificationRequired, true);
    assert.equal(nextCalled, false);
});

test('allows reports when the phone is verified', async () => {
    currentUser.phone_verified = true;
    let nextCalled = false;

    await requireVerifiedContact(
        { session: { userId: '1' } },
        makeResponse(),
        () => { nextCalled = true; }
    );

    assert.equal(nextCalled, true);
});

test('allows reports when the email is verified', async () => {
    currentUser.email_verified = true;
    let nextCalled = false;

    await requireVerifiedContact(
        { session: { userId: '1' } },
        makeResponse(),
        () => { nextCalled = true; }
    );

    assert.equal(nextCalled, true);
});
