import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { filterReports, showIncidents } from '../maps/incidents.js';
import { bindMapFocus } from '../maps/mapFocus.js';

// Substitute Amplify and Vite configuration only in this isolated Node test file.
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'aws-amplify/auth') return {
      shortCircuit: true,
      url: 'data:text/javascript,export const fetchAuthSession = () => globalThis.testSession',
    };
    return next(name, context);
  },
  load(url, context, next) {
    const result = next(url, context);
    if (url.endsWith('/api/reports.js')) {
      result.source = result.source.toString().replace('import.meta.env.VITE_API_BASE_URL', "'https://example.invalid/dev/'");
    }
    return result;
  },
});
const { loadMapReports } = await import('./mapReports.js');
const { ReportAuthError } = await import('./reports.js');
hooks.deregister();

const hazard = {
  reportId: 'one', reportType: 'HAZARD', category: 'Pothole', incidentDate: '2026-01-01',
  incidentTime: '09:15', severity: 'HIGH', location: { latitude: 10, longitude: 76 },
  description: 'private', reporter: 'private', contact: 'private',
};
const accident = { ...hazard, reportId: 'two', reportType: 'ACCIDENT', category: 'Other' };
const page = (reports, nextCursor = null) => ({ reports, nextCursor });
const load = (signal = new AbortController().signal) => loadMapReports({ accountId: 'a', signal });

function setup(t, ...pages) {
  globalThis.testSession = { tokens: { accessToken: {
    payload: { sub: 'a', token_use: 'access' }, toString: () => 'mock',
  } } };
  t.after(() => { delete globalThis.testSession; });
  return t.mock.method(globalThis, 'fetch', async () => {
    const data = pages.shift();
    return { status: typeof data === 'number' ? data : 200, json: async () => data };
  }).mock;
}

test('checks access token and account before sending any request', async t => {
  const mock = setup(t);
  const payload = globalThis.testSession.tokens.accessToken.payload;
  payload.sub = 'b';
  await assert.rejects(load(), ReportAuthError);
  Object.assign(payload, { sub: 'a', token_use: 'id' });
  await assert.rejects(load(), ReportAuthError);
  assert.equal(mock.callCount(), 0);
});

test('passes opaque cursor after empty page, authenticates and deduplicates', async t => {
  const mock = setup(t, page([], 'ab_-'), page([hazard, hazard]));
  const result = await load();
  assert.equal(result.partial, false);
  assert.equal(result.reports.length, 1);
  assert.equal(mock.callCount(), 2);
  const [url, options] = mock.calls[1].arguments;
  assert.equal(url.href, 'https://example.invalid/dev/reports/map?cursor=ab_-&limit=50');
  assert.equal(options.method, 'GET');
  assert.equal(options.headers.Authorization, 'Bearer mock');
  assert.ok(!JSON.stringify(result).includes('private'));
});

test('caps changing cursors and stops repeated cursors', async t => {
  const mock = setup(t, page([], 'x'), page([], 'x'), ...Array.from({ length: 10 }, (_, i) => page([], String(i))));
  assert.ok((await load()).partial);
  assert.equal(mock.callCount(), 2);
  assert.ok((await load()).partial);
  assert.equal(mock.callCount(), 12);
});

test('retry succeeds after failures, partial data never survives auth rejection', async t => {
  setup(t, 503, page([hazard], 'x'), 503, page([hazard], 'x'), 401, page([]));
  await assert.rejects(load());
  const result = await load();
  assert.ok(result.partial);
  assert.equal(result.reports.length, 1);
  await assert.rejects(load(), ReportAuthError);
  assert.deepEqual(await load(), { reports: [], partial: false });
});

test('aborted session cannot send a stale request', async t => {
  const mock = setup(t);
  const controller = new AbortController();
  const pending = load(controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(mock.callCount(), 0);
});

test('drops invalid points, dates, times, types and categories', async t => {
  setup(t, page([
    ...[[91, 0], [-91, 0], [0, 181], [0, -181], ['10', 76], [NaN, 0]].map(
      ([latitude, longitude]) => ({ ...hazard, location: { latitude, longitude } })),
    ...[{ incidentDate: '2026-02-29' }, { incidentTime: '24:00' }, { category: '<script>' },
      { reportType: 'OTHER' }, { reportId: '' }].map(fields => ({ ...hazard, ...fields })),
  ]));
  assert.deepEqual(await load(), { reports: [], partial: true });
});

test('filtered pins use correct colors, text-only popups, selection and cleanup', async t => {
  setup(t, page([hazard, accident]));
  const { reports } = await load();
  assert.deepEqual(filterReports(reports, 'ACCIDENT'), [reports[1]]);
  assert.deepEqual(filterReports(reports, 'HAZARD'), [reports[0]]);
  const pins = [];
  class Popup {
    setText(text) { this.text = text; return this; }
    remove() { this.open = false; }
  }
  class Marker {
    constructor({ color }) { this.color = color; }
    setLngLat(point) { this.point = point; return this; }
    setPopup(popup) { this.popup = popup; return this; }
    getPopup() { return this.popup; }
    togglePopup() { this.popup.open = true; }
    addTo() { pins.push(this); return this; }
    getElement() { return { setAttribute() {} }; }
    remove() { this.removed = true; }
  }
  const map = { flyTo(options) { this.options = options; } };
  const layer = showIncidents({ map, Marker, Popup }, filterReports(reports, 'ALL'));
  assert.deepEqual(pins.map(pin => pin.color), ['#ff901f', '#ef333e']);
  assert.deepEqual(pins[0].point, [76, 10]);
  assert.match(pins[0].popup.text, /Pothole\nRoad hazard · 2026-01-01 09:15 · Severity: High/);
  assert.doesNotMatch(pins[1].popup.text, /Severity|private/);
  layer.select(reports[1]);
  assert.deepEqual(map.options, { center: [76, 10], zoom: 16 });
  assert.ok(pins[1].popup.open);
  layer.remove();
  assert.ok(pins.every(pin => pin.removed));
});

test('canvas clicks and taps focus, marker clicks, gestures and drags do not', () => {
  const events = {};
  const canvas = {};
  let pending;
  const map = {
    getCanvas: () => canvas, on: (name, handler) => { events[name] = handler; },
    isMoving: () => false, getZoom: () => 8, getMaxZoom: () => 22,
    easeTo: options => assert.equal(options.zoom, 12),
  };
  bindMapFocus({ map, styleReady: true }, () => { pending = null; }, fn => { pending = fn; }, 5, 500);
  const originalEvent = { target: {}, pointerType: 'mouse', timeStamp: 0, touches: [{}] };
  const event = { originalEvent, point: { dist: () => 0 } };
  events.click(event);
  events.touchstart(event);
  originalEvent.touches = [];
  events.touchend(event);
  assert.ok(!pending);
  originalEvent.target = canvas;
  events.click(event);
  pending();
  events.dblclick();
  assert.ok(!pending);
  events.dragstart();
  events.click(event);
  assert.ok(!pending);
  originalEvent.touches = [{}];
  events.touchstart(event);
  originalEvent.touches = [];
  events.touchend(event);
  pending();
  events.movestart();
  assert.ok(!pending);
});
