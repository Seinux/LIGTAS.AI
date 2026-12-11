const REPORT_PROXIMITY_METERS = 500;
const SEVERITY_WEIGHTS = {
    low: 1,
    moderate: 2,
    high: 4,
    critical: 8
};

const isValidCoordinate = (value, min, max) => (
    Number.isFinite(value)
    && value >= min
    && value <= max
);

const getRouteBounds = (routes) => {
    let minLatitude = Infinity;
    let maxLatitude = -Infinity;
    let minLongitude = Infinity;
    let maxLongitude = -Infinity;

    routes.forEach((route) => {
        route.geometry.coordinates.forEach(([longitude, latitude]) => {
            minLatitude = Math.min(minLatitude, latitude);
            maxLatitude = Math.max(maxLatitude, latitude);
            minLongitude = Math.min(minLongitude, longitude);
            maxLongitude = Math.max(maxLongitude, longitude);
        });
    });

    const middleLatitude = (minLatitude + maxLatitude) / 2;
    const latitudePadding = REPORT_PROXIMITY_METERS / 110540;
    const longitudePadding = REPORT_PROXIMITY_METERS
        / (111320 * Math.max(0.01, Math.cos(middleLatitude * Math.PI / 180)));

    return {
        minLatitude: Math.max(-90, minLatitude - latitudePadding),
        maxLatitude: Math.min(90, maxLatitude + latitudePadding),
        minLongitude: Math.max(-180, minLongitude - longitudePadding),
        maxLongitude: Math.min(180, maxLongitude + longitudePadding)
    };
};

const distanceToRouteMeters = (report, coordinates) => {
    const latitudeScale = 110540;
    const longitudeScale = 111320 * Math.cos(report.latitude * Math.PI / 180);
    let minimumDistanceSquared = Infinity;

    for (let index = 1; index < coordinates.length; index += 1) {
        const [startLongitude, startLatitude] = coordinates[index - 1];
        const [endLongitude, endLatitude] = coordinates[index];
        const startX = (startLongitude - report.longitude) * longitudeScale;
        const startY = (startLatitude - report.latitude) * latitudeScale;
        const segmentX = (endLongitude - startLongitude) * longitudeScale;
        const segmentY = (endLatitude - startLatitude) * latitudeScale;
        const segmentLengthSquared = segmentX ** 2 + segmentY ** 2;
        const projection = segmentLengthSquared
            ? Math.max(0, Math.min(1, -(startX * segmentX + startY * segmentY) / segmentLengthSquared))
            : 0;
        const nearestX = startX + projection * segmentX;
        const nearestY = startY + projection * segmentY;
        const distanceSquared = nearestX ** 2 + nearestY ** 2;

        minimumDistanceSquared = Math.min(minimumDistanceSquared, distanceSquared);
    }

    return Math.sqrt(minimumDistanceSquared);
};

const scoreRoutes = (routes, reports) => routes
    .map((route) => {
        let severityScore = 0;
        let incidentCount = 0;

        reports.forEach((report) => {
            const latitude = Number(report.latitude);
            const longitude = Number(report.longitude);
            const severityWeight = SEVERITY_WEIGHTS[report.severity];

            if (
                !severityWeight
                || !isValidCoordinate(latitude, -90, 90)
                || !isValidCoordinate(longitude, -180, 180)
            ) {
                return;
            }

            const distance = distanceToRouteMeters(
                { latitude, longitude },
                route.geometry.coordinates
            );

            if (distance < REPORT_PROXIMITY_METERS) {
                incidentCount += 1;
                severityScore += severityWeight
                    * (1 - distance / REPORT_PROXIMITY_METERS);
            }
        });

        return {
            ...route,
            severityScore: Number(severityScore.toFixed(2)),
            incidentCount
        };
    })
    .sort((first, second) => (
        first.severityScore - second.severityScore
        || first.distanceMeters - second.distanceMeters
        || first.durationSeconds - second.durationSeconds
    ));

module.exports = {
    getRouteBounds,
    scoreRoutes
};
