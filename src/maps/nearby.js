import { isIncidentCoordinatePair } from '../api/reportFields.js';

export const radii = [1, 5, 10, 20];
const radians = Math.PI / 180;

export function distanceKm(origin, [longitude, latitude]) {
  if (!isIncidentCoordinatePair(origin) || !isIncidentCoordinatePair({ longitude, latitude })) return Infinity;
  const dLat = (latitude - origin.latitude) * radians;
  const dLon = (longitude - origin.longitude) * radians;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(origin.latitude * radians) *
    Math.cos(latitude * radians) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(Math.min(1, a)));
}

export function nearbyReports(reports, origin, radius, enabledTypes) {
  const matches = new Map();
  for (const report of reports) {
    if (!enabledTypes[report.reportType] || matches.has(report.reportId)) continue;
    const km = distanceKm(origin, report.position);
    if (km <= radius) matches.set(report.reportId, { ...report, km });
  }
  return [...matches.values()].sort((a, b) => a.km - b.km);
}

export function watchLocation(gps, onPoint, onFailure) {
  let active = true;
  let id;
  function stop() {
    active = false;
    if (id !== undefined) gps.clearWatch(id);
    id = undefined;
  }
  function fail(error) {
    if (!active) return;
    stop();
    onFailure(error?.code === 1
      ? 'Location permission denied. Allow location in your browser settings, then retry.'
      : 'Location unavailable. Check your device location settings and retry.');
  }
  try {
    id = gps.watchPosition(({ coords }) => {
      if (!active) return;
      if (!isIncidentCoordinatePair(coords)) return fail();
      onPoint({ latitude: coords.latitude, longitude: coords.longitude });
    }, fail, { timeout: 20000, maximumAge: 30000 });
    if (!active) stop();
  } catch {
    fail();
  }
  return stop;
}
