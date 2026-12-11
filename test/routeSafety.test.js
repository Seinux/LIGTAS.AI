const test = require('node:test');
const assert = require('node:assert/strict');

const { getRouteBounds, scoreRoutes } = require('../utils/routeSafety');

const route = (name, latitude) => ({
    name,
    distanceMeters: 1000,
    durationSeconds: 300,
    geometry: {
        type: 'LineString',
        coordinates: [[121, latitude], [121.01, latitude]]
    }
});

test('scores reports within 500 metres of route geometry and ranks lower scores first', () => {
    const routes = [
        route('near-report', 14.5),
        route('clear', 14.52)
    ];
    const reports = [{
        severity: 'critical',
        latitude: 14.5001,
        longitude: 121.005
    }];

    const ranked = scoreRoutes(routes, reports);

    assert.equal(ranked[0].name, 'clear');
    assert.equal(ranked[0].severityScore, 0);
    assert.equal(ranked[0].incidentCount, 0);
    assert.equal(ranked[1].incidentCount, 1);
    assert.ok(ranked[1].severityScore > 0);
});

test('pads report lookup bounds to cover the route risk corridor', () => {
    const bounds = getRouteBounds([route('sample', 14.5)]);

    assert.ok(bounds.minLatitude < 14.5);
    assert.ok(bounds.maxLatitude > 14.5);
    assert.ok(bounds.minLongitude < 121);
    assert.ok(bounds.maxLongitude > 121.01);
});
