const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const userModelPath = require.resolve('../model/User');
const reportModelPath = require.resolve('../model/CommunityReport');
const adminMiddlewarePath = require.resolve('../middleware/requireAdmin');
const adminControllerPath = require.resolve('../controller/adminReportController');
const previousUserModel = require.cache[userModelPath];
const previousReportModel = require.cache[reportModelPath];
const previousAdminMiddleware = require.cache[adminMiddlewarePath];
const previousAdminController = require.cache[adminControllerPath];

let currentUser;
let reviewedReport;
let reviewCall;

const mockedUserModel = new Module(userModelPath);
mockedUserModel.filename = userModelPath;
mockedUserModel.loaded = true;
mockedUserModel.exports = {
    findById: async () => currentUser
};
require.cache[userModelPath] = mockedUserModel;

const mockedReportModel = new Module(reportModelPath);
mockedReportModel.filename = reportModelPath;
mockedReportModel.loaded = true;
mockedReportModel.exports = {
    findPending: async () => ({ reports: [], total: 0 }),
    reviewPending: async (...args) => {
        reviewCall = args;
        return reviewedReport;
    }
};
require.cache[reportModelPath] = mockedReportModel;

delete require.cache[adminMiddlewarePath];
delete require.cache[adminControllerPath];
const requireAdmin = require('../middleware/requireAdmin');
const adminReportController = require('../controller/adminReportController');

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
    },
    send(body) {
        this.body = body;
        return this;
    }
});

test.beforeEach(() => {
    currentUser = { id: '7', role: 'user' };
    reviewedReport = { id: '15', status: 'verified' };
    reviewCall = null;
});

test.after(() => {
    for (const [filePath, previous] of [
        [userModelPath, previousUserModel],
        [reportModelPath, previousReportModel],
        [adminMiddlewarePath, previousAdminMiddleware],
        [adminControllerPath, previousAdminController]
    ]) {
        if (previous) require.cache[filePath] = previous;
        else delete require.cache[filePath];
    }
});

test('requires an administrator role from the stored user record', async () => {
    const response = makeResponse();
    let nextCalled = false;

    await requireAdmin(
        { session: { userId: '7' }, originalUrl: '/api/admin/reports/pending' },
        response,
        () => { nextCalled = true; }
    );

    assert.equal(response.statusCode, 403);
    assert.equal(nextCalled, false);

    currentUser.role = 'admin';
    await requireAdmin(
        { session: { userId: '7' }, originalUrl: '/api/admin/reports/pending' },
        makeResponse(),
        () => { nextCalled = true; }
    );

    assert.equal(nextCalled, true);
});

test('requires a valid rejection reason and forwards valid review decisions', async () => {
    const invalidResponse = makeResponse();
    await adminReportController.reviewReport(
        { params: { id: '15' }, body: { decision: 'rejected', reason: 'no' }, session: { userId: '7' } },
        invalidResponse
    );

    assert.equal(invalidResponse.statusCode, 400);
    assert.equal(reviewCall, null);

    const validResponse = makeResponse();
    await adminReportController.reviewReport(
        {
            params: { id: '15' },
            body: { decision: 'rejected', reason: 'Duplicate report' },
            session: { userId: '7' }
        },
        validResponse
    );

    assert.equal(validResponse.statusCode, 200);
    assert.deepEqual(reviewCall, [
        '15',
        '7',
        'rejected',
        'Duplicate report',
        5
    ]);
});

test('reports when another reviewer already decided the report', async () => {
    reviewedReport = null;
    const response = makeResponse();

    await adminReportController.reviewReport(
        {
            params: { id: '15' },
            body: { decision: 'verified' },
            session: { userId: '7' }
        },
        response
    );

    assert.equal(response.statusCode, 409);
});
