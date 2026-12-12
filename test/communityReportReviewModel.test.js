const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const poolPath = require.resolve('../config/database');
const reportModelPath = require.resolve('../model/CommunityReport');
const previousPool = require.cache[poolPath];
const previousReportModel = require.cache[reportModelPath];

let queries;
let queryValues;
let failAuditInsert;

const fakePool = {
    query: async (sql, values) => {
        const query = sql.replace(/\s+/g, ' ').trim();
        queries.push(query);
        queryValues.push(values);

        if (query.includes('SELECT COUNT(*) AS total')) {
            return {
                rows: [{ total: '0' }],
                rowCount: 1
            };
        }

        return {
            rows: [],
            rowCount: 0
        };
    },
    connect: async () => ({
        query: async (sql, values) => {
            const query = sql.replace(/\s+/g, ' ').trim();
            queries.push(query);
            queryValues.push(values);

            if (query.startsWith('UPDATE community_reports')) {
                return {
                    rows: [{ id: '15', status: 'verified' }],
                    rowCount: 1
                };
            }

            if (query.startsWith('WITH admin_location')) {
                if (query.includes('SELECT COUNT(*) AS total')) {
                    return {
                        rows: [{ total: '0' }],
                        rowCount: 1
                    };
                }

                return {
                    rows: [],
                    rowCount: 0
                };
            }

            if (query.startsWith('INSERT INTO community_report_reviews') && failAuditInsert) {
                throw new Error('audit insert failed');
            }

            return { rows: [], rowCount: 0 };
        },
        release: () => { queries.push('RELEASE'); }
    })
};

const mockedPool = new Module(poolPath);
mockedPool.filename = poolPath;
mockedPool.loaded = true;
mockedPool.exports = fakePool;
require.cache[poolPath] = mockedPool;

delete require.cache[reportModelPath];
const CommunityReport = require('../model/CommunityReport');

test.beforeEach(() => {
    queries = [];
    queryValues = [];
    failAuditInsert = false;
});

test.after(() => {
    delete require.cache[reportModelPath];
    if (previousReportModel) require.cache[reportModelPath] = previousReportModel;
    if (previousPool) require.cache[poolPath] = previousPool;
    else delete require.cache[poolPath];
});

test('updates the status and writes the audit decision in one transaction', async () => {
    const report = await CommunityReport.reviewPending('15', '7', 'verified', null);

    assert.deepEqual(report, { id: '15', status: 'verified' });
    assert.equal(queries[0], 'BEGIN');
    assert.match(queries[1], /^UPDATE community_reports/);
    assert.match(queries[1], /report\.barangay IS NOT NULL/);
    assert.match(queries[1], /admin_location\.user_id = \$3/);
    assert.deepEqual(queryValues[1], ['15', 'verified', '7', 5]);
    assert.match(queries[2], /^INSERT INTO community_report_reviews/);
    assert.equal(queries[3], 'COMMIT');
    assert.equal(queries[4], 'RELEASE');
});

test('rolls back the status change if writing the audit record fails', async () => {
    failAuditInsert = true;

    await assert.rejects(
        CommunityReport.reviewPending('15', '7', 'verified', null),
        /audit insert failed/
    );

    assert.equal(queries[0], 'BEGIN');
    assert.match(queries[1], /^UPDATE community_reports/);
    assert.match(queries[2], /^INSERT INTO community_report_reviews/);
    assert.equal(queries[3], 'ROLLBACK');
    assert.equal(queries[4], 'RELEASE');
});

test('requires pending status before applying the admin area filter', async () => {
    await CommunityReport.findPending(20, 0, '19', 5);

    const pendingQuery = queries.find(query => (
        query.startsWith('WITH admin_location')
        && query.includes('SELECT report.id')
    ));

    assert.match(
        pendingQuery,
        /WHERE report\.status = 'pending' AND \( \( report\.barangay IS NOT NULL/
    );
});
