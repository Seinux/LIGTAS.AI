const routeForm = document.getElementById('routeForm');
const routeOriginLabel = document.getElementById('routeOrigin');
const routeDestinationInput = document.getElementById('routeDestination');
const routeDestinationResults = document.getElementById('routeDestinationResults');
const routeUseCurrentLocation = document.getElementById('routeUseCurrentLocation');
const routePickOnMap = document.getElementById('routePickOnMap');
const findRoutesButton = document.getElementById('findRoutesButton');
const routeMessage = document.getElementById('routeMessage');
const routeResults = document.getElementById('routeResults');

let routeOrigin = null;
let routeDestination = null;
let routeOptions = [];
let destinationSearchTimer;
let destinationSearchRequest = 0;
let routeRequestId = 0;
let findingRoutes = false;

const formatDistance = (meters) => meters < 1000
    ? `${Math.round(meters)} m`
    : `${(meters / 1000).toFixed(1)} km`;

const formatDuration = (seconds) => {
    const minutes = Math.max(1, Math.round(seconds / 60));
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    return remainingMinutes
        ? `${hours} hr ${remainingMinutes} min`
        : `${hours} hr`;
};

function setRouteMessage(message, type = '') {
    routeMessage.textContent = message;
    routeMessage.className = `route-message${type ? ` ${type}` : ''}`;
}

function updateRouteButton() {
    findRoutesButton.disabled = findingRoutes || !routeOrigin || !routeDestination;
}

function setRouteOrigin(point, label) {
    routeRequestId += 1;
    findingRoutes = false;
    routeOrigin = {
        latitude: point.latitude,
        longitude: point.longitude
    };
    routeOptions = [];
    routeResults.replaceChildren();
    window.clearPlannedRoutes?.();
    findRoutesButton.textContent = 'Find routes';
    routeOriginLabel.textContent = `Starting point: ${label}`;
    updateRouteButton();
}

async function loadSavedOrigin() {
    try {
        const response = await fetch('/api/dashboard/location', {
            credentials: 'same-origin'
        });
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.message || 'Unable to load your saved location.');
        }

        if (!data.hasLocation || !data.location) {
            routeOriginLabel.textContent =
                'Choose a saved location or use your current location as the starting point.';
            setRouteMessage('A starting location is required to plan a route.');
            return;
        }

        const location = data.location;
        setRouteOrigin({
            latitude: Number(location.latitude),
            longitude: Number(location.longitude)
        }, [
            location.barangay,
            location.city,
            location.province
        ].filter(Boolean).join(', ') || 'your saved location');
    } catch (error) {
        console.error('Route origin error:', error);
        routeOriginLabel.textContent = 'Could not load your saved starting location.';
        setRouteMessage(error.message, 'error');
    }
}

function handleDestinationSearch() {
    clearTimeout(destinationSearchTimer);
    const query = routeDestinationInput.value.trim();
    const requestId = ++destinationSearchRequest;

    window.cancelRouteDestinationPick?.();
    routePickOnMap.setAttribute('aria-pressed', 'false');
    routePickOnMap.classList.remove('active');
    routeRequestId += 1;
    findingRoutes = false;
    routeDestination = null;
    routeOptions = [];
    routeDestinationResults.replaceChildren();
    routeDestinationResults.classList.add('hidden');
    routeResults.replaceChildren();
    window.clearPlannedRoutes?.();
    findRoutesButton.textContent = 'Find routes';
    updateRouteButton();

    if (query.length < 2) return;

    destinationSearchTimer = setTimeout(async () => {
        try {
            const response = await fetch(
                `/api/geocoding/search?q=${encodeURIComponent(query)}`,
                { credentials: 'same-origin' }
            );
            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.message || 'Destination search failed.');
            }

            if (requestId !== destinationSearchRequest) return;

            const locations = data.locations || [];
            if (!locations.length) {
                const emptyResult = document.createElement('li');
                emptyResult.textContent = 'No destinations found.';
                routeDestinationResults.appendChild(emptyResult);
                routeDestinationResults.classList.remove('hidden');
                return;
            }

            locations.forEach((location) => {
                const item = document.createElement('li');
                const button = document.createElement('button');
                const placeName = [
                    location.name,
                    location.city,
                    location.province
                ].filter(Boolean);
                const displayName = [...new Set(placeName)].join(', ');
                const details = [
                    location.province,
                    location.country
                ].filter(Boolean).join(', ');

                button.type = 'button';
                button.className = 'route-destination-option';
                button.textContent = details
                    ? `${displayName} — ${details}`
                    : displayName;
                button.addEventListener('click', () => {
                    window.cancelRouteDestinationPick?.();
                    routePickOnMap.setAttribute('aria-pressed', 'false');
                    routePickOnMap.classList.remove('active');
                    routeDestination = {
                        latitude: Number(location.latitude),
                        longitude: Number(location.longitude),
                        name: displayName || 'Destination'
                    };
                    routeDestinationInput.value = routeDestination.name;
                    routeDestinationResults.replaceChildren();
                    routeDestinationResults.classList.add('hidden');
                    setRouteMessage('Destination selected. Find routes to see driving options.');
                    updateRouteButton();
                });
                item.appendChild(button);
                routeDestinationResults.appendChild(item);
            });

            routeDestinationResults.classList.remove('hidden');
        } catch (error) {
            if (requestId === destinationSearchRequest) {
                setRouteMessage(error.message, 'error');
            }
        }
    }, 350);
}

function useCurrentLocation() {
    if (!navigator.geolocation) {
        setRouteMessage('This browser does not support current-location access.', 'error');
        return;
    }

    routeUseCurrentLocation.disabled = true;
    setRouteMessage('Getting your current location…');

    navigator.geolocation.getCurrentPosition(
        (position) => {
            const { latitude, longitude } = position.coords;
            setRouteOrigin({ latitude, longitude }, 'your current GPS location');
            setRouteMessage('Current location selected as the route starting point.');
            routeUseCurrentLocation.disabled = false;
        },
        (error) => {
            const message = error.code === error.PERMISSION_DENIED
                ? 'Location permission was denied. Allow location access or use your saved location.'
                : error.code === error.TIMEOUT
                    ? 'Getting your location timed out. Please try again.'
                    : 'Your current location is unavailable. Use your saved location instead.';
            setRouteMessage(message, 'error');
            routeUseCurrentLocation.disabled = false;
        },
        {
            enableHighAccuracy: true,
            timeout: 15000,
            maximumAge: 30000
        }
    );
}

async function selectRoute(index) {
    const selected = routeOptions[index];
    if (!selected) return;

    routeResults.querySelectorAll('[data-route-index]').forEach((button) => {
        const isSelected = Number(button.dataset.routeIndex) === index;
        button.classList.toggle('selected', isSelected);
        button.setAttribute('aria-pressed', String(isSelected));
    });

    let displayed = window.showPlannedRoutes?.(
        routeOptions,
        index,
        routeOrigin,
        routeDestination
    );

    if (displayed === false) {
        const mapReady = await new Promise((resolve) => {
            const timeout = setTimeout(() => resolve(false), 15000);
            window.addEventListener('barangay-map-ready', () => {
                clearTimeout(timeout);
                resolve(true);
            }, { once: true });
        });

        if (mapReady) {
            displayed = window.showPlannedRoutes?.(
                routeOptions,
                index,
                routeOrigin,
                routeDestination
            );
        }
    }

    if (displayed === false) {
        setRouteMessage('Route found, but the map did not finish loading. Try selecting the route again.', 'error');
    } else {
        setRouteMessage(
            `Showing route ${index + 1} of ${routeOptions.length}. Closures, live traffic, and passability are not checked; follow posted signs.`
        );
    }
}

function renderRoutes(routes) {
    routeOptions = routes;
    routeResults.replaceChildren();

    routes.forEach((route, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'route-option';
        button.dataset.routeIndex = String(index);
        button.setAttribute('aria-pressed', 'false');

        const title = document.createElement('strong');
        title.textContent = `Route ${index + 1}`;
        const details = document.createElement('span');
        details.textContent = `${formatDistance(route.distanceMeters)} · ${formatDuration(route.durationSeconds)}`;
        button.append(title, details);
        button.addEventListener('click', () => selectRoute(index));
        routeResults.appendChild(button);
    });
}

routePickOnMap.addEventListener('click', () => {
    const isPicking = routePickOnMap.getAttribute('aria-pressed') === 'true';

    if (isPicking) {
        window.cancelRouteDestinationPick?.();
        routePickOnMap.setAttribute('aria-pressed', 'false');
        routePickOnMap.classList.remove('active');
        setRouteMessage('Map destination selection cancelled.');
        return;
    }

    const started = window.startRouteDestinationPick?.();
    if (!started) {
        setRouteMessage('The map is not ready yet. Try again when it has finished loading.', 'error');
        return;
    }

    routePickOnMap.setAttribute('aria-pressed', 'true');
    routePickOnMap.classList.add('active');
    setRouteMessage('Tap anywhere on the map to place your destination pin. Click this button again to cancel.');
    document.getElementById('barangayMapSection').scrollIntoView({
        behavior: 'smooth',
        block: 'center'
    });
});

window.addEventListener('barangay-map-ready', () => {
    routePickOnMap.disabled = false;
});

window.addEventListener('route-destination-picked', async (event) => {
    const { latitude, longitude } = event.detail;
    const requestId = ++destinationSearchRequest;
    const coordinateLabel = `Pinned location (${latitude.toFixed(5)}, ${longitude.toFixed(5)})`;

    clearTimeout(destinationSearchTimer);
    routePickOnMap.setAttribute('aria-pressed', 'false');
    routePickOnMap.classList.remove('active');
    routeDestination = { latitude, longitude, name: coordinateLabel };
    routeDestinationInput.value = coordinateLabel;
    routeDestinationResults.replaceChildren();
    routeDestinationResults.classList.add('hidden');
    routeOptions = [];
    routeResults.replaceChildren();
    routeRequestId += 1;
    findingRoutes = false;
    findRoutesButton.textContent = 'Find routes';
    window.clearPlannedRoutes?.();
    window.showRouteDestinationPin?.(routeDestination);
    updateRouteButton();
    setRouteMessage('Pin selected. Looking up a nearby place name…');

    try {
        const response = await fetch(
            `/api/geocoding/reverse?latitude=${latitude}&longitude=${longitude}`,
            { credentials: 'same-origin' }
        );
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.message || 'Place name lookup failed.');
        }

        if (requestId !== destinationSearchRequest) return;

        const location = data.location || {};
        const placeName = [
            location.name,
            location.barangay,
            location.city,
            location.province
        ].filter(Boolean);
        const displayName = [...new Set(placeName)].join(', ');

        if (displayName) {
            routeDestination.name = displayName;
            routeDestinationInput.value = displayName;
            setRouteMessage('Pinned destination selected. Find routes to see driving options.');
        } else {
            setRouteMessage(`Pinned at ${coordinateLabel}. Find routes to continue.`);
        }
    } catch (error) {
        if (requestId !== destinationSearchRequest) return;
        console.error('Pinned destination lookup error:', error);
        setRouteMessage(`Pinned at ${coordinateLabel}; place-name lookup failed. You can still find routes.`, 'error');
    }
});

routeDestinationInput.addEventListener('input', handleDestinationSearch);
routeUseCurrentLocation.addEventListener('click', useCurrentLocation);

routeForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!routeOrigin || !routeDestination) return;

    const requestId = ++routeRequestId;
    const origin = { ...routeOrigin };
    const destination = { ...routeDestination };
    findingRoutes = true;
    updateRouteButton();
    findRoutesButton.textContent = 'Finding routes…';
    routeResults.replaceChildren();
    window.clearPlannedRoutes?.();
    window.showRouteDestinationPin?.(routeDestination);
    setRouteMessage('Requesting route options from the local routing service…');

    try {
        const response = await fetch('/api/routing/routes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({
                origin,
                destination: {
                    latitude: destination.latitude,
                    longitude: destination.longitude
                }
            })
        });
        const data = await response.json();
        if (requestId !== routeRequestId) return;

        if (!response.ok) {
            throw new Error(data.message || 'Unable to calculate routes.');
        }

        renderRoutes(data.routes);
        setRouteMessage(
            `${data.routes.length} driving route${data.routes.length === 1 ? '' : 's'} found. Select one to show it on the map.`
        );
        selectRoute(0);
    } catch (error) {
        if (requestId !== routeRequestId) return;
        console.error('Route planning error:', error);
        setRouteMessage(error.message, 'error');
    } finally {
        if (requestId === routeRequestId) {
            findingRoutes = false;
            findRoutesButton.textContent = 'Find routes';
            updateRouteButton();
        }
    }
});

loadSavedOrigin();
