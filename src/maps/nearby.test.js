import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceKm, nearbyReports, radii, watchLocation } from './nearby.js';

const origin = { latitude: 0, longitude: 0 };
const both = { ACCIDENT: true, HAZARD: true };
const incident = (reportId, longitude, reportType = 'ACCIDENT') => ({
  reportId, reportType, position: [longitude, 0],
});

test('Haversine uses latitude and longitude in the correct order and crosses the date line', () => {
  assert.equal(distanceKm(origin, [0, 0]), 0);
  assert.ok(Math.abs(distanceKm(origin, [0, 1]) - 111.195) < 0.001);
  assert.ok(Math.abs(distanceKm({ latitude: 60, longitude: 179.5 }, [-179.5, 60]) - 55.597) < 0.01);
  assert.equal(distanceKm(origin, [0, 91]), Infinity);
  assert.equal(distanceKm(null, [0, 0]), Infinity);
});

test('all radii include boundary points and exclude invalid or distant coordinates', () => {
  const reports = [0, 0.02, 0.06, 0.12, 0.3, NaN].map((lng, i) => incident(String(i), lng));
  assert.deepEqual(radii.map(radius => nearbyReports(reports, origin, radius, both).length), [1, 2, 3, 4]);
  const boundary = distanceKm(origin, reports[1].position);
  assert.equal(nearbyReports(reports, origin, boundary, both).length, 2);
});

test('deduplicates by ID, keeps distinct co-located reports and sorts nearest first', () => {
  const reports = [incident('a', 0.02), incident('b', 0, 'HAZARD'), incident('b', 0), incident('c', 0)];
  assert.deepEqual(nearbyReports(reports, origin, 5, both).map(r => r.reportId), ['b', 'c', 'a']);
});

test('accident and hazard switches work independently', () => {
  const reports = [incident('a', 0), incident('b', 0, 'HAZARD')];
  for (const type of Object.keys(both)) {
    assert.deepEqual(nearbyReports(reports, origin, 5, { [type]: true }).map(r => r.reportType), [type]);
  }
  assert.deepEqual(nearbyReports(reports, origin, 5, {}), []);
});

function fakeGps() {
  return {
    cleared: [],
    watchPosition(success, failure) {
      this.success = success;
      this.failure = failure;
      return 0;
    },
    clearWatch(id) { this.cleared.push(id); },
  };
}

test('permission denial and GPS errors stop monitoring, ignoring late callbacks', () => {
  for (const code of [1, 2, 3]) {
    const gps = fakeGps();
    const errors = [];
    const stop = watchLocation(gps, assert.fail, message => errors.push(message));
    gps.failure({ code });
    gps.success({ coords: origin });
    stop();
    assert.deepEqual(gps.cleared, [0]);
    assert.equal(errors.length, 1);
    assert.match(errors[0], code === 1 ? /permission denied/ : /unavailable/);
  }
});

test('unsupported GPS, synchronous failures and invalid fixes return safe errors', () => {
  const failures = [];
  const fail = message => failures.push(message);
  watchLocation(undefined, assert.fail, fail)();
  watchLocation({ watchPosition() { throw new Error('private'); } }, assert.fail, fail)();
  const gps = fakeGps();
  watchLocation(gps, assert.fail, fail);
  gps.success({ coords: { ...origin, latitude: 91 } });
  assert.equal(failures.length, 3);
  assert.ok(failures.every(message => message.includes('unavailable') && !message.includes('private')));
});

test('cleanup clears watch ID zero once and drops stale positions and errors', () => {
  const gps = fakeGps();
  const points = [];
  const stop = watchLocation(gps, point => points.push(point), assert.fail);
  gps.success({ coords: { ...origin, altitude: 42 } });
  stop();
  stop();
  gps.success({ coords: origin });
  gps.failure({ code: 1 });
  assert.deepEqual(points, [origin]);
  assert.deepEqual(gps.cleared, [0]);
});
