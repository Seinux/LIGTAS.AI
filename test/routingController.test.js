const test = require('node:test');
const assert = require('node:assert/strict');

const routingController = require('../controller/routingController');
const CommunityReport = require('../model/CommunityReport');

const originalFindVerifiedWithinBounds = CommunityReport.findVerifiedWithinBounds;
let routeReports;
let requestedBounds;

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

const sampleRoute = {
    distance: 1250,
    duration: 540,
    geometry: {
        type: 'LineString',
        coordinates: [[121.0, 14.5], [121.01, 14.51]]
    }
};

test.beforeEach(() => {
    routeReports = [];
    requestedBounds = null;
    CommunityReport.findVerifiedWithinBounds = async (bounds) => {
        requestedBounds = bounds;
        return routeReports;
    };
});

test.after(() => {
    CommunityReport.findVerifiedWithinBounds = originalFindVerifiedWithinBounds;
});

test('requests alternative routes from the configured local OSRM service', async (context) => {
    const previousFetch = global.fetch;
    const previousBaseUrl = process.env.ROUTING_BASE_URL;
    let requestedUrl;

    context.after(() => {
        global.fetch = previousFetch;
        if (previousBaseUrl === undefined) delete process.env.ROUTING_BASE_URL;
        else process.env.ROUTING_BASE_URL = previousBaseUrl;
    });

    process.env.ROUTING_BASE_URL = 'http://127.0.0.1:5000';
    global.fetch = async (url) => {
        requestedUrl = new URL(url);
        return {
            ok: true,
            json: async () => ({ code: 'Ok', routes: [sampleRoute] })
        };
    };

    const response = makeResponse();
    await routingController.getRoutes({
        body: {
            origin: { latitude: 14.5, longitude: 121.0 },
            destination: { latitude: 14.51, longitude: 121.01 }
        }
    }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.routes.length, 1);
    assert.equal(response.body.routes[0].distanceMeters, sampleRoute.distance);
    assert.equal(response.body.routes[0].severityScore, 0);
    assert.equal(response.body.routes[0].incidentCount, 0);
    assert.equal(response.body.reportProximityMeters, 500);
    assert.ok(requestedBounds.minLatitude < 14.5);
    assert.ok(requestedBounds.maxLatitude > 14.51);
    assert.equal(
        requestedUrl.pathname,
        '/route/v1/driving/121,14.5;121.01,14.51'
    );
    assert.equal(requestedUrl.searchParams.get('alternatives'), 'true');
    assert.equal(requestedUrl.searchParams.get('geometries'), 'geojson');
});

test('ranks routes by nearby verified report severity before distance', async (context) => {
    const previousFetch = global.fetch;
    const previousBaseUrl = process.env.ROUTING_BASE_URL;
    context.after(() => {
        global.fetch = previousFetch;
        if (previousBaseUrl === undefined) delete process.env.ROUTING_BASE_URL;
        else process.env.ROUTING_BASE_URL = previousBaseUrl;
    });

    process.env.ROUTING_BASE_URL = 'http://127.0.0.1:5000';
    global.fetch = async () => ({
        ok: true,
        json: async () => ({
            code: 'Ok',
            routes: [
                {
                    ...sampleRoute,
                    distance: 1000,
                    geometry: {
                        type: 'LineString',
                        coordinates: [[121, 14.5], [121.01, 14.5]]
                    }
                },
                {
                    ...sampleRoute,
                    distance: 1500,
                    geometry: {
                        type: 'LineString',
                        coordinates: [[121, 14.52], [121.01, 14.52]]
                    }
                }
            ]
        })
    });
    routeReports = [{
        severity: 'critical',
        latitude: '14.5001',
        longitude: '121.005'
    }];

    const response = makeResponse();
    await routingController.getRoutes({
        body: {
            origin: { latitude: 14.5, longitude: 121.0 },
            destination: { latitude: 14.51, longitude: 121.01 }
        }
    }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.routes[0].distanceMeters, 1500);
    assert.equal(response.body.routes[0].severityScore, 0);
    assert.equal(response.body.routes[0].incidentCount, 0);
    assert.equal(response.body.routes[1].incidentCount, 1);
    assert.ok(response.body.routes[1].severityScore > 0);
});

test('does not present routes as safety-ranked when report lookup fails', async (context) => {
    const previousFetch = global.fetch;
    const previousBaseUrl = process.env.ROUTING_BASE_URL;
    context.after(() => {
        global.fetch = previousFetch;
        if (previousBaseUrl === undefined) delete process.env.ROUTING_BASE_URL;
        else process.env.ROUTING_BASE_URL = previousBaseUrl;
    });

    process.env.ROUTING_BASE_URL = 'http://127.0.0.1:5000';
    global.fetch = async () => ({
        ok: true,
        json: async () => ({ code: 'Ok', routes: [sampleRoute] })
    });
    CommunityReport.findVerifiedWithinBounds = async () => {
        throw new Error('database unavailable');
    };

    const response = makeResponse();
    await routingController.getRoutes({
        body: {
            origin: { latitude: 14.5, longitude: 121.0 },
            destination: { latitude: 14.51, longitude: 121.01 }
        }
    }, response);

    assert.equal(response.statusCode, 503);
    assert.match(response.body.message, /cannot be safety-ranked/i);
});

test('rejects invalid coordinates before contacting the routing service', async (context) => {
    const previousFetch = global.fetch;
    let fetchCalled = false;
    context.after(() => { global.fetch = previousFetch; });
    global.fetch = async () => {
        fetchCalled = true;
        throw new Error('Should not be called');
    };

    const response = makeResponse();
    await routingController.getRoutes({
        body: {
            origin: { latitude: 91, longitude: 121 },
            destination: { latitude: 14.51, longitude: 121.01 }
        }
    }, response);

    assert.equal(response.statusCode, 400);
    assert.equal(fetchCalled, false);
});

test('returns not found when OSRM has no route', async (context) => {
    const previousFetch = global.fetch;
    context.after(() => { global.fetch = previousFetch; });
    global.fetch = async () => ({
        ok: true,
        json: async () => ({ code: 'NoRoute', routes: [] })
    });

    const response = makeResponse();
    await routingController.getRoutes({
        body: {
            origin: { latitude: 14.5, longitude: 121.0 },
            destination: { latitude: 14.51, longitude: 121.01 }
        }
    }, response);

    assert.equal(response.statusCode, 404);
    assert.match(response.body.message, /no driving route/i);
});

test('explains when a point cannot snap to a drivable road', async (context) => {
    const previousFetch = global.fetch;
    context.after(() => { global.fetch = previousFetch; });
    global.fetch = async () => ({
        ok: true,
        json: async () => ({ code: 'NoSegment' })
    });

    const response = makeResponse();
    await routingController.getRoutes({
        body: {
            origin: { latitude: 14.5, longitude: 121.0 },
            destination: { latitude: 14.51, longitude: 121.01 }
        }
    }, response);

    assert.equal(response.statusCode, 422);
    assert.match(response.body.message, /drivable road/i);
});
