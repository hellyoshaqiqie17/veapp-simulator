// ==========================================
// VEHICLE MOVEMENT SIMULATOR
// ==========================================
// Simulasi pergerakan kendaraan pada peta
// menggunakan Mapbox dan Firebase Realtime Database
// ==========================================

// Firebase Configuration
const firebaseConfig = {
    apiKey: "AIzaSyB9qUzLViR5uALw9Qf_xzJpd20acoV0FEs",
    authDomain: "velinked-web.firebaseapp.com",
    databaseURL: "https://velinked-web-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "velinked-web",
    storageBucket: "velinked-web.appspot.com",
    messagingSenderId: "844821073092",
    appId: "1:844821073092:web:f243c25668079240ec0d91",
    measurementId: "G-CLGQ4RWWTX"
};

// Mapbox Configuration
const MAPBOX_TOKEN = 'pk.eyJ1IjoiaGVsbHlvc2hhcWlxaWUiLCJhIjoiY200OWw2a2tlMDRkdDJpcjF1Y2d2cGl1NyJ9.h_Hs-sARvb30CHyRaTclOA';

// Initialize Firebase
firebase.initializeApp(firebaseConfig);
const database = firebase.database();

// Initialize Mapbox
mapboxgl.accessToken = MAPBOX_TOKEN;

// ==========================================
// SIMULATOR STATE
// ==========================================
let map;
let carMarker;
let destinationMarker;
let routeLayer;
let currentRoute = [];
let currentRouteIndex = 0;
let isRunning = false;
let isPaused = false; // New: pause state for engine control
let animationFrame;
let vehicleData = null;
let allVehicles = {}; // Store all vehicles
let selectedVehicleKey = null; // Currently selected vehicle key
let simulationSpeed = 50; // km/h
let engineListener = null; // Firebase listener for isEngineOn
let engineActionTimeout = null; // Timeout for delayed actions

// DOM Elements
const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const speedRange = document.getElementById('speedRange');
const speedValue = document.getElementById('speedValue');
const statusIndicator = document.getElementById('statusIndicator');
const simStatus = document.getElementById('simStatus');
const vehicleName = document.getElementById('vehicleName');
const plateNumber = document.getElementById('plateNumber');
const firebasePath = document.getElementById('firebasePath');
const currentLat = document.getElementById('currentLat');
const currentLng = document.getElementById('currentLng');
const routeDistance = document.getElementById('routeDistance');
const routeProgress = document.getElementById('routeProgress');
const activityLog = document.getElementById('activityLog');
const vehicleSelect = document.getElementById('vehicleSelect');

// ==========================================
// LOGGING UTILITY
// ==========================================
function log(message, type = 'info') {
    const time = new Date().toLocaleTimeString();
    const entry = document.createElement('div');
    entry.className = `log-entry ${type}`;
    entry.innerHTML = `<span class="time">[${time}]</span> <span class="message">${message}</span>`;
    activityLog.insertBefore(entry, activityLog.firstChild);
    
    // Also log to console for debugging
    console.log(`[${time}] ${message}`);
    
    // Keep only last 50 entries
    while (activityLog.children.length > 50) {
        activityLog.removeChild(activityLog.lastChild);
    }
}

// ==========================================
// GET FIREBASE PATH FOR SELECTED VEHICLE
// ==========================================
function getVehiclePath() {
    return selectedVehicleKey ? `Vehicle/${selectedVehicleKey}` : null;
}

// ==========================================
// INITIALIZE MAP
// ==========================================
function initMap(lat, lng) {
    if (map) {
        // Update existing map
        map.setCenter([lng, lat]);
        if (carMarker) {
            carMarker.setLngLat([lng, lat]);
        }
        return;
    }
    
    map = new mapboxgl.Map({
        container: 'map',
        style: 'mapbox://styles/mapbox/streets-v12',
        center: [lng, lat],
        zoom: 16
    });

    map.addControl(new mapboxgl.NavigationControl(), 'bottom-right');

    // Create car marker element
    const carEl = document.createElement('div');
    carEl.className = 'car-marker';
    carMarker = new mapboxgl.Marker(carEl)
        .setLngLat([lng, lat])
        .addTo(map);

    // Create destination marker element
    const destEl = document.createElement('div');
    destEl.className = 'destination-marker';
    destinationMarker = new mapboxgl.Marker(destEl);

    map.on('load', () => {
        // Add route source and layer
        map.addSource('route', {
            type: 'geojson',
            data: {
                type: 'Feature',
                properties: {},
                geometry: {
                    type: 'LineString',
                    coordinates: []
                }
            }
        });

        map.addLayer({
            id: 'route',
            type: 'line',
            source: 'route',
            layout: {
                'line-join': 'round',
                'line-cap': 'round'
            },
            paint: {
                'line-color': '#3b82f6',
                'line-width': 5,
                'line-opacity': 0.8
            }
        });

        log('Map initialized successfully', 'success');
    });
}

// ==========================================
// FIREBASE OPERATIONS
// ==========================================
async function loadAllVehicles() {
    try {
        log('Loading vehicles from Firebase...');
        
        const snapshot = await database.ref('Vehicle').once('value');
        allVehicles = snapshot.val() || {};
        
        console.log('All vehicles loaded:', allVehicles);
        
        const keys = Object.keys(allVehicles);
        
        if (keys.length === 0) {
            log('No vehicles found in database', 'error');
            vehicleSelect.innerHTML = '<option value="">No vehicles found</option>';
            return null;
        }
        
        // Populate vehicle selector
        vehicleSelect.innerHTML = '';
        keys.forEach(key => {
            const vehicle = allVehicles[key];
            const option = document.createElement('option');
            option.value = key;
            option.textContent = `${vehicle.name || 'Unknown'} (${vehicle.plateNumber || key})`;
            vehicleSelect.appendChild(option);
        });
        
        vehicleSelect.disabled = false;
        log(`Found ${keys.length} vehicle(s)`, 'success');
        
        // Select first vehicle by default
        selectVehicle(keys[0]);
        
        return allVehicles;
    } catch (error) {
        console.error('Firebase Error:', error);
        log(`Firebase error: ${error.message}`, 'error');
        vehicleSelect.innerHTML = '<option value="">Error loading vehicles</option>';
        return null;
    }
}

function selectVehicle(key) {
    if (!key || !allVehicles[key]) {
        log('Invalid vehicle key', 'error');
        return;
    }
    
    selectedVehicleKey = key;
    vehicleData = allVehicles[key];
    vehicleData._key = key;
    
    const path = getVehiclePath();
    
    // Update UI
    vehicleName.textContent = vehicleData.name || 'Unknown';
    plateNumber.textContent = vehicleData.plateNumber || '-';
    firebasePath.textContent = path;
    currentLat.textContent = vehicleData.lat?.toFixed(8) || '-';
    currentLng.textContent = vehicleData.lng?.toFixed(8) || '-';
    
    // Update dropdown selection
    vehicleSelect.value = key;
    
    log(`Selected: ${vehicleData.name} (Path: ${path})`, 'success');
    
    // Initialize or update map with vehicle position
    if (vehicleData.lat && vehicleData.lng) {
        initMap(vehicleData.lat, vehicleData.lng);
    }
}

async function updateVehiclePosition(lat, lng) {
    const path = getVehiclePath();
    
    if (!path) {
        log('No vehicle selected!', 'error');
        return;
    }
    
    try {
        await database.ref(path).update({
            lat: lat,
            lng: lng,
            time: 'Just Now'
        });
        
        currentLat.textContent = lat.toFixed(8);
        currentLng.textContent = lng.toFixed(8);
        
        // Debug log every update
        console.log(`Updated ${path}: lat=${lat}, lng=${lng}`);
    } catch (error) {
        console.error('Update Error:', error);
        log(`Update error: ${error.message}`, 'error');
    }
}

// ==========================================
// ENGINE STATE LISTENER
// ==========================================
// Listen for isEngineOn changes from Firebase and pause/resume accordingly
// When isEngineOn = true -> pause after 2 seconds
// When isEngineOn = false -> resume after 10 seconds

function setupEngineListener() {
    const path = getVehiclePath();
    if (!path) return;
    
    // Remove existing listener if any
    if (engineListener) {
        database.ref(path + '/isEngineOn').off('value', engineListener);
    }
    
    log('Engine listener started - monitoring isEngineOn', 'info');
    
    // Listen for changes to isEngineOn
    engineListener = database.ref(path + '/isEngineOn').on('value', (snapshot) => {
        const isEngineOn = snapshot.val();
        
        console.log(`isEngineOn changed to: ${isEngineOn}`);
        
        // Clear any pending timeout
        if (engineActionTimeout) {
            clearTimeout(engineActionTimeout);
            engineActionTimeout = null;
        }
        
        if (isEngineOn === true) {
            // Engine turned ON -> Pause simulation after 2 seconds
            log(`Engine ON detected - will pause in 2 seconds`, 'warning');
            
            engineActionTimeout = setTimeout(() => {
                if (isRunning && !isPaused) {
                    pauseSimulation();
                    log('Simulation PAUSED (Engine ON)', 'warning');
                }
            }, 2000); // 2 seconds delay
            
        } else if (isEngineOn === false) {
            // Engine turned OFF -> Resume simulation after 10 seconds
            log(`Engine OFF detected - will resume in 10 seconds`, 'info');
            
            engineActionTimeout = setTimeout(() => {
                if (isRunning && isPaused) {
                    resumeSimulation();
                    log('Simulation RESUMED (Engine OFF)', 'success');
                }
            }, 10000); // 10 seconds delay
        }
    });
}

function removeEngineListener() {
    const path = getVehiclePath();
    if (path && engineListener) {
        database.ref(path + '/isEngineOn').off('value', engineListener);
        engineListener = null;
        log('Engine listener stopped', 'info');
    }
    
    // Clear any pending timeout
    if (engineActionTimeout) {
        clearTimeout(engineActionTimeout);
        engineActionTimeout = null;
    }
}

function pauseSimulation() {
    if (!isRunning || isPaused) return;
    
    isPaused = true;
    stopAnimationLoop();
    
    // Update UI
    simStatus.textContent = 'Paused';
    simStatus.classList.remove('running');
    simStatus.classList.add('paused');
    statusIndicator.classList.remove('active');
    statusIndicator.classList.add('paused');
    
    log('Vehicle movement paused', 'warning');
}

function resumeSimulation() {
    if (!isRunning || !isPaused) return;
    
    isPaused = false;
    lastAnimationTime = performance.now();
    startAnimationLoop();
    
    // Update UI
    simStatus.textContent = 'Running';
    simStatus.classList.add('running');
    simStatus.classList.remove('paused');
    statusIndicator.classList.add('active');
    statusIndicator.classList.remove('paused');
    
    log('Vehicle movement resumed', 'success');
}

// ==========================================
// ROUTE GENERATION
// ==========================================
function generateRandomDestination(currentLat, currentLng) {
    // Generate random destination within ~500m - 1.5km radius
    const distance = 0.005 + Math.random() * 0.01; // ~0.5km to 1.5km in degrees
    const angle = Math.random() * 2 * Math.PI;
    
    const destLat = currentLat + distance * Math.cos(angle);
    const destLng = currentLng + distance * Math.sin(angle);
    
    return { lat: destLat, lng: destLng };
}

async function getRouteFromMapbox(startLng, startLat, endLng, endLat) {
    const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${startLng},${startLat};${endLng},${endLat}?geometries=geojson&steps=true&access_token=${MAPBOX_TOKEN}`;
    
    try {
        const response = await fetch(url);
        const data = await response.json();
        
        if (data.routes && data.routes.length > 0) {
            const route = data.routes[0];
            const coordinates = route.geometry.coordinates;
            const distance = (route.distance / 1000).toFixed(2); // km
            
            log(`Route found: ${distance} km, ${coordinates.length} points`);
            routeDistance.textContent = `${distance} km`;
            
            return coordinates;
        } else {
            log('No route found, generating new destination', 'warning');
            return null;
        }
    } catch (error) {
        log(`Route API error: ${error.message}`, 'error');
        return null;
    }
}

// ==========================================
// DRAW ROUTE ON MAP
// ==========================================
function drawRoute(coordinates) {
    if (!map.getSource('route')) return;
    
    map.getSource('route').setData({
        type: 'Feature',
        properties: {},
        geometry: {
            type: 'LineString',
            coordinates: coordinates
        }
    });
}

// ==========================================
// VEHICLE ANIMATION
// ==========================================
function calculateBearing(start, end) {
    const startLng = start[0] * Math.PI / 180;
    const startLat = start[1] * Math.PI / 180;
    const endLng = end[0] * Math.PI / 180;
    const endLat = end[1] * Math.PI / 180;
    
    const dLng = endLng - startLng;
    
    const x = Math.sin(dLng) * Math.cos(endLat);
    const y = Math.cos(startLat) * Math.sin(endLat) - Math.sin(startLat) * Math.cos(endLat) * Math.cos(dLng);
    
    let bearing = Math.atan2(x, y) * 180 / Math.PI;
    bearing = (bearing + 360) % 360;
    
    return bearing;
}

function interpolate(start, end, t) {
    return [
        start[0] + (end[0] - start[0]) * t,
        start[1] + (end[1] - start[1]) * t
    ];
}

function getPointsPerSegment() {
    // Return more points for smoother animation
    return 100;
}

// Calculate actual distance in meters between two coordinates
function getDistanceMeters(coord1, coord2) {
    const R = 6371000; // Earth's radius in meters
    const lat1 = coord1[1] * Math.PI / 180;
    const lat2 = coord2[1] * Math.PI / 180;
    const deltaLat = (coord2[1] - coord1[1]) * Math.PI / 180;
    const deltaLng = (coord2[0] - coord1[0]) * Math.PI / 180;

    const a = Math.sin(deltaLat / 2) * Math.sin(deltaLat / 2) +
              Math.cos(lat1) * Math.cos(lat2) *
              Math.sin(deltaLng / 2) * Math.sin(deltaLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return R * c;
}

// Calculate total route distance in meters
function calculateTotalRouteDistance(route) {
    let totalDistance = 0;
    for (let i = 0; i < route.length - 1; i++) {
        totalDistance += getDistanceMeters(route[i], route[i + 1]);
    }
    return totalDistance;
}

let isGeneratingRoute = false;

async function startNewRoute() {
    if (!vehicleData || isGeneratingRoute) return false;
    
    isGeneratingRoute = true;
    
    const currentPos = carMarker.getLngLat();
    const destination = generateRandomDestination(currentPos.lat, currentPos.lng);
    
    log(`Generating route to (${destination.lat.toFixed(6)}, ${destination.lng.toFixed(6)})`);
    
    // Show destination marker
    destinationMarker.setLngLat([destination.lng, destination.lat]).addTo(map);
    
    // Get route from Mapbox
    const route = await getRouteFromMapbox(
        currentPos.lng, currentPos.lat,
        destination.lng, destination.lat
    );
    
    if (!route) {
        isGeneratingRoute = false;
        // Try again with a new destination
        return startNewRoute();
    }
    
    currentRoute = route;
    currentRouteIndex = 0;
    lastAnimationTime = performance.now();
    
    // Calculate total route distance for speed calculation
    totalRouteDistance = calculateTotalRouteDistance(route);
    log(`Route distance: ${(totalRouteDistance / 1000).toFixed(2)} km`);
    
    // Draw route on map
    drawRoute(route);
    
    // Fit map to route bounds
    const bounds = route.reduce((bounds, coord) => {
        return bounds.extend(coord);
    }, new mapboxgl.LngLatBounds(route[0], route[0]));
    
    map.fitBounds(bounds, { padding: 100 });
    
    isGeneratingRoute = false;
    return true;
}

let updateCounter = 0;
let lastAnimationTime = 0;
let totalRouteDistance = 0;
let distanceTraveled = 0;
let animationInterval = null;
let currentBearing = 0;

function animateVehicle() {
    if (!isRunning) return;
    
    // Don't animate while generating new route
    if (isGeneratingRoute) {
        return;
    }
    
    // Check if we need a new route
    if (currentRoute.length < 2 || currentRouteIndex >= currentRoute.length - 1) {
        log('Destination reached! Starting new route...', 'success');
        if (destinationMarker) {
            try { destinationMarker.remove(); } catch(e) {}
        }
        startNewRoute();
        return;
    }
    
    // Time-based animation with capped delta
    const now = performance.now();
    let deltaTime = (now - lastAnimationTime) / 1000; // seconds
    lastAnimationTime = now;
    
    // Cap deltaTime to prevent huge jumps (max 100ms)
    if (deltaTime > 0.1) {
        deltaTime = 0.1;
    }
    
    // Calculate distance to move based on speed
    // simulationSpeed is in km/h, convert to meters per second
    const metersPerSecond = (simulationSpeed * 1000) / 3600;
    const distanceToMove = metersPerSecond * deltaTime;
    
    // Find current segment
    const segment = Math.floor(currentRouteIndex);
    const segmentProgress = currentRouteIndex - segment;
    
    if (segment < currentRoute.length - 1) {
        const start = currentRoute[segment];
        const end = currentRoute[segment + 1];
        
        // Calculate segment distance
        const segmentDistance = getDistanceMeters(start, end);
        
        // Calculate how much of this segment to move
        let progressIncrement = 0;
        if (segmentDistance > 0) {
            progressIncrement = distanceToMove / segmentDistance;
        }
        
        // Update position within segment
        let newProgress = segmentProgress + progressIncrement;
        
        // Handle segment overflow
        if (newProgress >= 1) {
            // Move to next segment
            currentRouteIndex = segment + 1;
        } else {
            currentRouteIndex = segment + newProgress;
        }
        
        // Calculate position
        const currentSegment = Math.floor(currentRouteIndex);
        const currentProgress = currentRouteIndex - currentSegment;
        
        if (currentSegment < currentRoute.length - 1) {
            const segStart = currentRoute[currentSegment];
            const segEnd = currentRoute[currentSegment + 1];
            const position = interpolate(segStart, segEnd, currentProgress);
            
            // Calculate target bearing for car rotation
            const targetBearing = calculateBearing(segStart, segEnd);
            
            // Smooth bearing transition (interpolate bearing)
            let bearingDiff = targetBearing - currentBearing;
            // Handle wrap-around
            if (bearingDiff > 180) bearingDiff -= 360;
            if (bearingDiff < -180) bearingDiff += 360;
            // Smoothly interpolate bearing
            currentBearing += bearingDiff * 0.1;
            if (currentBearing < 0) currentBearing += 360;
            if (currentBearing >= 360) currentBearing -= 360;
            
            // Update car marker position and rotation together
            carMarker.setLngLat(position);
            const markerEl = carMarker.getElement();
            if (markerEl) {
                markerEl.style.transform = `rotate(${currentBearing}deg)`;
            }
            
            // Update Firebase position (every 20th frame to reduce load)
            updateCounter++;
            if (updateCounter % 20 === 0) {
                updateVehiclePosition(position[1], position[0]);
            }
            
            // Update progress display
            const progressPercent = ((currentRouteIndex / (currentRoute.length - 1)) * 100).toFixed(1);
            routeProgress.textContent = `${progressPercent}%`;
        }
    }
}

function startAnimationLoop() {
    // Clear any existing interval
    if (animationInterval) {
        clearInterval(animationInterval);
    }
    
    lastAnimationTime = performance.now();
    
    // Use setInterval for consistent timing (60ms = ~16 FPS for smooth movement)
    animationInterval = setInterval(animateVehicle, 60);
}

function stopAnimationLoop() {
    if (animationInterval) {
        clearInterval(animationInterval);
        animationInterval = null;
    }
}

// ==========================================
// SIMULATION CONTROLS
// ==========================================
async function startSimulation() {
    if (isRunning) return;
    
    const path = getVehiclePath();
    if (!path) {
        log('Please select a vehicle first!', 'error');
        return;
    }
    
    isRunning = true;
    isPaused = false;
    updateCounter = 0;
    startBtn.disabled = true;
    stopBtn.disabled = false;
    vehicleSelect.disabled = true; // Disable vehicle selection during simulation
    statusIndicator.classList.add('active');
    simStatus.textContent = 'Running';
    simStatus.classList.add('running');
    
    log(`Simulation started for ${vehicleData.name}`, 'success');
    log(`Updating Firebase path: ${path}`, 'info');
    
    // Update status in Firebase (don't set isEngineOn - let external control handle it)
    try {
        await database.ref(path).update({
            status: 'online'
        });
    } catch (error) {
        log(`Failed to update status: ${error.message}`, 'error');
    }
    
    // Setup engine listener to monitor isEngineOn changes
    setupEngineListener();
    
    // Start first route
    const routeReady = await startNewRoute();
    
    if (routeReady) {
        startAnimationLoop();
    }
}

function stopSimulation() {
    isRunning = false;
    isPaused = false;
    startBtn.disabled = false;
    stopBtn.disabled = true;
    vehicleSelect.disabled = false; // Re-enable vehicle selection
    statusIndicator.classList.remove('active');
    statusIndicator.classList.remove('paused');
    simStatus.textContent = 'Stopped';
    simStatus.classList.remove('running');
    simStatus.classList.remove('paused');
    
    // Remove engine listener
    removeEngineListener();
    
    // Stop animation loop
    stopAnimationLoop();
    
    if (animationFrame) {
        cancelAnimationFrame(animationFrame);
    }
    
    // Update status in Firebase
    const path = getVehiclePath();
    if (path) {
        database.ref(path).update({
            status: 'offline'
        });
    }
    
    log('Simulation stopped', 'warning');
}

// ==========================================
// EVENT LISTENERS
// ==========================================
startBtn.addEventListener('click', startSimulation);
stopBtn.addEventListener('click', stopSimulation);

speedRange.addEventListener('input', (e) => {
    simulationSpeed = parseInt(e.target.value);
    speedValue.textContent = simulationSpeed;
    log(`Speed changed to ${simulationSpeed} km/h`);
});

vehicleSelect.addEventListener('change', (e) => {
    const key = e.target.value;
    if (key) {
        selectVehicle(key);
    }
});

// ==========================================
// INITIALIZE APPLICATION
// ==========================================
async function init() {
    log('Initializing simulator...');
    log('Connecting to Firebase: ' + firebaseConfig.databaseURL);
    
    await loadAllVehicles();
    
    if (vehicleData && vehicleData.lat && vehicleData.lng) {
        log('Ready to start simulation', 'success');
    } else {
        log('No valid vehicle position found', 'error');
        startBtn.disabled = true;
    }
}

// Start the application
init();
