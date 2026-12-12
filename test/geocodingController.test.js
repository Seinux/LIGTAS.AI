const test = require('node:test');
const assert = require('node:assert/strict');

const geocodingController = require('../controller/geocodingController');

const originalFetch = global.fetch;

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

test.after(() => {
    global.fetch = originalFetch;
});

test('searches Nominatim and returns Santa Ana, Manila', async () => {
    let requestedUrl;
    let requestedOptions;

    global.fetch = async (url, options) => {
        requestedUrl = url;
        requestedOptions = options;

        return {
            ok: true,
            json: async () => [{
                name: 'Santa Ana',
                lat: '14.5818357',
                lon: '121.0131656',
                address: {
                    suburb: 'Santa Ana',
                    city: 'Manila',
                    state_district: 'Capital District',
                    region: 'Metro Manila',
                    country: 'Philippines',
                    country_code: 'ph'
                }
            }]
        };
    };

    const response = makeResponse();
    await geocodingController.searchLocations({
        query: { q: 'Sta Ana Manila' }
    }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(requestedUrl.hostname, 'nominatim.openstreetmap.org');
    assert.equal(requestedUrl.searchParams.get('q'), 'Sta Ana Manila');
    assert.equal(requestedUrl.searchParams.get('countrycodes'), 'ph');
    assert.equal(requestedOptions.headers['User-Agent'], 'LIGTAS.AI/1.0 (location lookup)');
    assert.deepEqual(response.body.locations[0], {
        name: 'Santa Ana',
        barangay: 'Santa Ana',
        city: 'Manila',
        province: null,
        region: 'Metro Manila',
        country: 'Philippines',
        countryCode: 'PH',
        latitude: 14.5818357,
        longitude: 121.0131656,
        timezone: null
    });
});
