import test from 'node:test';
import assert from 'node:assert/strict';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';
import { readFile } from 'node:fs/promises';
import * as react from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformWithOxc } from 'vite';
import { harness, event, rows } from '../backend/analytics-fixtures.mjs';

const query = { from: '2024-02-01', to: '2024-02-29', interval: 'month' };
const session = async () => ({ tokens: { accessToken: {
  payload: { sub: 'account', token_use: 'access' }, toString: () => 'test-token'
} } });

async function client(fetch, auth = session) {
  const context = createContext({ URL, fetch });
  const modules = new Map();
  const stub = (id, exports) => modules.set(id, new SyntheticModule(Object.keys(exports), function () {
    for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
  }, { context }));
  stub('aws-amplify/auth', { fetchAuthSession: auth });
  for (const path of ['./reports.js', './reportFields.js', './analytics.js', '../../backend/analytics-domain.mjs']) {
    const source = await readFile(new URL('../src/api/' + path, import.meta.url), 'utf8');
    modules.set(path, new SourceTextModule(source, { context, initializeImportMeta(meta) {
      meta.env = { VITE_API_BASE_URL: 'https://fixture.invalid/v1' };
    } }));
  }
  const api = modules.get('./analytics.js');
  await api.link(name => modules.get(name));
  await api.evaluate();
  return api.namespace;
}

test('real client through mocked HTTP API and DynamoDB returns only aggregate data', async () => {
  const { handler } = harness(rows(6));
  const api = await client(async (url, options) => {
    assert.equal(url.pathname, '/v1/analytics');
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.method, 'GET');
    const response = await handler(event(url.search.slice(1)));
    return { status: response.statusCode, json: async () => JSON.parse(response.body) };
  });
  const data = await api.loadAnalytics({ accountId: 'account', query });
  assert.equal(data.summary.totalReports, 6);
  assert.equal(data.trends.length, 1);
  assert.equal(data.hotspots.areas.length, 1);
  assert.doesNotMatch(JSON.stringify(data), /private|userId|reportId|location|description/);
});

test('missing session, account change, pre-abort, late abort and HTTP failures', async () => {
  let calls = 0;
  const fetch = async () => { calls++; };
  const options = { accountId: 'account', query };
  const api = await client(fetch);
  await assert.rejects(api.loadAnalytics({ ...options, accountId: 'other' }), /account changed/);
  await assert.rejects(api.loadAnalytics({ ...options, signal: AbortSignal.abort() }));
  await assert.rejects((await client(fetch, async () => ({}))).loadAnalytics(options), /expired/);
  assert.equal(calls, 0);
  const controller = new AbortController();
  const late = await client(async () => ({ status: 200, json: () => { controller.abort(); return {}; } }));
  await assert.rejects(late.loadAnalytics({ ...options, signal: controller.signal }), { name: 'AbortError' });
  for (const status of [401, 403, 429, 503]) {
    await assert.rejects((await client(async () => ({ status }))).loadAnalytics(options));
  }
});

test('client rejects altered periods, precise locations, extra fields, inconsistent sums and partial hotspots', async () => {
  const { validateAnalytics } = await client();
  const data = await harness(rows(6)).get(new URLSearchParams(query).toString());
  for (const mutate of [
    d => { d.summary.totalReports = -1; }, d => { d.trends = []; }, d => { d.period.interval = 'day'; },
    d => { d.hazardSeverity.HIGH = 1; }, d => { d.categories.accidents[0].category = 'unsafe'; },
    d => { d.hotspots.areas[0].userId = 'x'; }, d => { d.hotspots.areas[0].bounds.east += 0.001; },
    d => { d.hotspots.areas[0].reportCountBand = '6'; }, d => { d.hotspots.to = '2024-03-01'; },
    d => { d.hotspots.complete = false; d.hotspots.reason = 'READ_LIMIT'; },
    d => { d.completeness = { complete: false, reason: 'READ_LIMIT' }; d.trends = []; },
    d => { d.hotspots.areas.push(d.hotspots.areas[0]); }
  ]) {
    const copy = structuredClone(data);
    mutate(copy);
    assert.throws(() => validateAnalytics(copy, query));
  }
});

// Render the actual dashboard markup with map/network modules stubbed.
async function loadView() {
  const source = await readFile(new URL('../src/pages/AnalyticsDashboard.jsx', import.meta.url), 'utf8');
  const { code } = await transformWithOxc(source, 'AnalyticsDashboard.jsx', { jsx: { runtime: 'automatic' } });
  const stubs = {
    react, 'react/jsx-runtime': jsx, 'react-router-dom': { Link: 'a' },
    'lucide-react': { ArrowLeft: 'i', ShieldCheck: 'i' }, '../auth/useAuth': { useAuth: () => ({ user: { id: 'account' } }) },
    '../api/analytics': { loadAnalytics() {} }, '../api/reports': { ReportAuthError: Error },
    '../../backend/analytics-domain.mjs': await import('../backend/analytics-domain.mjs'),
    '../components/AnalyticsHotspotMap': { default: () => null }, './AnalyticsDashboard.css': {}
  };
  const view = new SourceTextModule(code);
  await view.link(name => new SyntheticModule(Object.keys(stubs[name]), function () {
    for (const [key, value] of Object.entries(stubs[name])) this.setExport(key, value);
  }));
  await view.evaluate();
  return view.namespace;
}

test('dashboard exposes labeled filters, loading state and accessible real chart values', async () => {
  const view = await loadView();
  const initial = renderToStaticMarkup(react.createElement(view.default));
  assert.match(initial, /Loading approved reports/);
  assert.match(initial, /Apply filters/);
  assert.match(initial, /Month/);
  const data = await harness(rows(6)).get();
  const html = renderToStaticMarkup(react.createElement(view.Overview, { data }));
  assert.match(html, /<caption>/);
  assert.match(html, /scope="row"/);
  assert.match(html, /5-9 accident reports/);
  assert.match(html, /100.0%/);
  assert.doesNotMatch(html, /NaN|Infinity|private|sample data/);
});

test('empty and incomplete render differently, with no partial percentages or hotspot map', async () => {
  const { Overview } = await loadView();
  const { validateAnalytics } = await client();
  const empty = await harness().get();
  const partial = await harness(rows(6), c => c.IndexName ? { Items: [{}] } : undefined).get();
  for (const data of [empty, partial]) validateAnalytics(data, {});
  const render = data => renderToStaticMarkup(react.createElement(Overview, { data }));
  assert.match(render(empty), /No approved reports/);
  assert.match(render(empty), /No areas meet/);
  assert.match(render(partial), /Partial counts/);
  assert.match(render(partial), /Hotspots withheld/);
  assert.doesNotMatch(render(partial), /No approved reports|%|<table|NaN|Infinity/);
});
