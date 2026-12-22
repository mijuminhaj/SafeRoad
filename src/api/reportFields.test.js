import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeReport } from './reportFields.js';

function reportFields(type, location = '') {
  const fields = new FormData();
  fields.set('category', type === 'ACCIDENT' ? 'Vehicle Collision' : 'Pothole');
  fields.set('location', location);
  fields.set('incidentDate', '2024-02-29');
  fields.set('incidentTime', '09:05');
  fields.set('description', 'Traffic is affected.');
  if (type === 'HAZARD') fields.set('severity', 'HIGH');
  return fields;
}

test('submits a text-only accident after the pin is removed', () => {
  const fields = reportFields('ACCIDENT', '  Main Street  ');
  assert.deepEqual(makeReport('ACCIDENT', fields, null).location, { label: 'Main Street' });
});

test('sends numeric coordinates with a label and preserves hazard severity', () => {
  const fields = reportFields('HAZARD', 'Main Street');
  const report = makeReport('HAZARD', fields, { latitude: 0, longitude: -180 });
  assert.equal(report.severity, 'HIGH');
  assert.deepEqual(report.location, { label: 'Main Street', latitude: 0, longitude: -180 });
});

test('accepts a pin without a location label', () => {
  const pair = { latitude: 90, longitude: 180 };
  assert.deepEqual(makeReport('ACCIDENT', reportFields('ACCIDENT'), pair).location, pair);
});

test('requires text when there is no pin and still validates entered text when there is a pin', () => {
  assert.throws(() => makeReport('ACCIDENT', reportFields('ACCIDENT')), /Location label/);
  const fields = reportFields('ACCIDENT', 'x'.repeat(201));
  assert.throws(() => makeReport('ACCIDENT', fields, { latitude: 0, longitude: 0 }), /Location label/);
});

test('rejects incomplete, nonnumeric, nonfinite, and out-of-range coordinate pairs', () => {
  const fields = reportFields('HAZARD', 'Main Street');
  for (const pair of [
    { latitude: 12 }, { longitude: 77 },
    { latitude: '12', longitude: 77 }, { latitude: Infinity, longitude: 0 },
    { latitude: 90.1, longitude: 0 }, { latitude: -90.1, longitude: 0 },
    { latitude: 0, longitude: 180.1 }, { latitude: 0, longitude: -180.1 },
  ]) {
    assert.throws(() => makeReport('HAZARD', fields, pair), /within latitude and longitude bounds/);
  }
});
