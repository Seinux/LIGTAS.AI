const test = require('node:test');
const assert = require('node:assert/strict');

const routingController = require('../controller/routingController');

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
    assert.equal(
        requestedUrl.pathname,
        '/route/v1/driving/121,14.5;121.01,14.51'
    );
    assert.equal(requestedUrl.searchParams.get('alternatives'), 'true');
    assert.equal(requestedUrl.searchParams.get('geometries'), 'geojson');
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
