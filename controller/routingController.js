const CommunityReport = require('../model/CommunityReport');
const { getRouteBounds, scoreRoutes } = require('../utils/routeSafety');

const isValidCoordinate = (value, min, max) => (
    typeof value === 'number'
    && Number.isFinite(value)
    && value >= min
    && value <= max
);

const isValidPoint = (point) => (
    point
    && isValidCoordinate(point.latitude, -90, 90)
    && isValidCoordinate(point.longitude, -180, 180)
);

const getRoutes = async (req, res) => {
    const { origin, destination } = req.body || {};

    if (!isValidPoint(origin) || !isValidPoint(destination)) {
        return res.status(400).json({
            message: 'Valid origin and destination coordinates are required.'
        });
    }

    let routingUrl;

    try {
        const baseUrl = new URL(
            process.env.ROUTING_BASE_URL || 'http://127.0.0.1:5000'
        );

        if (!['http:', 'https:'].includes(baseUrl.protocol)
            || baseUrl.username
            || baseUrl.password
            || baseUrl.search
            || baseUrl.hash) {
            throw new Error('ROUTING_BASE_URL must be an HTTP(S) base URL.');
        }

        const basePath = baseUrl.pathname.replace(/\/+$/, '');
        baseUrl.pathname = `${basePath}/route/v1/driving/${
            origin.longitude
        },${origin.latitude};${destination.longitude},${destination.latitude}`;
        baseUrl.searchParams.set('alternatives', 'true');
        baseUrl.searchParams.set('overview', 'full');
        baseUrl.searchParams.set('geometries', 'geojson');
        baseUrl.searchParams.set('steps', 'false');
        routingUrl = baseUrl;
    } catch (error) {
        console.error('Routing service configuration error:', error.message);

        return res.status(503).json({
            message: 'Routing is unavailable. Check the ROUTING_BASE_URL configuration.'
        });
    }

    try {
        const response = await fetch(routingUrl, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(10000)
        });

        if (!response.ok) {
            throw new Error(`Routing service returned HTTP ${response.status}.`);
        }

        const data = await response.json();

        if (data?.code === 'NoRoute') {
            return res.status(404).json({
                message: 'No driving route was found between those locations.'
            });
        }

        if (data?.code === 'NoSegment') {
            return res.status(422).json({
                message: 'The starting point or destination is too far from a drivable road.'
            });
        }

        if (data?.code !== 'Ok' || !Array.isArray(data.routes)) {
            throw new Error(`Routing service returned ${data?.code || 'an invalid response'}.`);
        }

        if (!data.routes.length) {
            return res.status(404).json({
                message: 'No driving route was found between those locations.'
            });
        }

        const routes = data.routes
            .filter((route) => (
                route
                &&
                Number.isFinite(route.distance)
                && Number.isFinite(route.duration)
                && route.geometry?.type === 'LineString'
                && Array.isArray(route.geometry.coordinates)
                && route.geometry.coordinates.length >= 2
                && route.geometry.coordinates.every((coordinate) => (
                    Array.isArray(coordinate)
                    && isValidCoordinate(coordinate[0], -180, 180)
                    && isValidCoordinate(coordinate[1], -90, 90)
                ))
            ))
            .map((route) => ({
                distanceMeters: route.distance,
                durationSeconds: route.duration,
                geometry: route.geometry
            }));

        if (!routes.length) {
            throw new Error('Routing service returned no usable route geometry.');
        }

        let reports;

        try {
            reports = await CommunityReport.findVerifiedWithinBounds(
                getRouteBounds(routes)
            );
        } catch (error) {
            console.error('Route safety report lookup error:', error.message);

            return res.status(503).json({
                message: 'Could not check current verified incident reports, so routes cannot be safety-ranked. Please try again later.'
            });
        }

        return res.status(200).json({
            routes: scoreRoutes(routes, reports),
            reportWindowHours: 24,
            reportProximityMeters: 500
        });
    } catch (error) {
        console.error('Routing request error:', error.message);

        return res.status(503).json({
            message: 'Could not reach the self-hosted routing service. Make sure OSRM is running and ROUTING_BASE_URL is correct.'
        });
    }
};

module.exports = {
    getRoutes
};
