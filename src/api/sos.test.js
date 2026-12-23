import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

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
const { createSimulationSave, simulationDetails, simulationPage, simulationError } = await import('./sos.js');
const { ReportAuthError } = await import('./reports.js');
hooks.deregister();


const options = () => ({ accountId: 'a', signal: new AbortController().signal });

const id = '12345678-1234-4321-8123-123456789abc';
function makeRecord(requestId = id, time = Date.now()) {
  return {
    requestId, sosId: 'sim_' + requestId, deliveryMode: 'SIMULATION', deliveryStatus: 'SIMULATED',
    recipientMasked: '•••• 0123', createdAt: new Date(time).toISOString(), expiresAt: Math.floor(time / 1000) + 604800,
  };
}
function setup(t, reply) {
  globalThis.testSession = { tokens: { accessToken: {
    payload: { sub: 'a', token_use: 'access' }, toString: () => 'mock-access',
  } } };
  t.after(() => { delete globalThis.testSession; });
  return t.mock.method(globalThis, 'fetch', reply).mock;
}
const response = (data, status = 200) => ({ status, json: async () => data });
const page = (items, nextCursor = null) => response({ items, nextCursor });

test('save is explicit, coalesces concurrent clicks and only sends a fresh UUID v4', async t => {
  const mock = setup(t, (_, init) => response({
    created: true, sos: makeRecord(JSON.parse(init.body).requestId),
  }, 201));
  const save = createSimulationSave('a');
  assert.equal(mock.callCount(), 0);
  const { signal } = options();
  const [first, second] = await Promise.all([save(signal), save(signal)]);
  assert.deepEqual(first, second);
  assert.deepEqual(await save(signal), first);
  assert.equal(mock.callCount(), 1);
  const [url, init] = mock.calls[0].arguments;
  assert.equal(url.href, 'https://example.invalid/dev/sos');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.Authorization, 'Bearer mock-access');
  assert.deepEqual(JSON.parse(init.body), { requestId: first.requestId });
  assert.match(first.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const next = await createSimulationSave('a')(signal);
  assert.notEqual(next.requestId, first.requestId);
});

test('uncertain saves and mismatched responses preserve the original request ID on manual retry', async t => {
  const attempts = [];
  setup(t, (_, init) => {
    const requestId = JSON.parse(init.body).requestId;
    attempts.push(requestId);
    if (attempts.length === 1) throw new Error('connection lost');
    if (attempts.length === 2) return response({ created: true, sos: makeRecord() }, 201);
    return response({ created: false, sos: makeRecord(requestId) });
  });
  const save = createSimulationSave('a');
  await assert.rejects(save(options().signal));
  await assert.rejects(save(options().signal));
  const saved = await save(options().signal);
  assert.deepEqual(attempts, Array(3).fill(saved.requestId));
});

test('history follows empty pages, deduplicates and omits expired rows and extra fields', async t => {
  const expired = makeRecord(id.replace('1', '2'), Date.now() - 8 * 86400000);
  const record = makeRecord();
  const pages = [page([], 'one.sig'), page([record, expired], 'two.sig'), page([{ ...record, phone: 'private' }])];
  const mock = setup(t, () => pages.shift());
  const first = await simulationPage(options());
  assert.equal(first.items.length, 1);
  assert.equal(first.cursor, 'two.sig');
  const second = await simulationPage(options(), first);
  assert.equal(second.items.length, 1);
  assert.equal(second.cursor, null);
  assert.ok(!JSON.stringify(second.items).includes('private'));
  assert.equal(mock.calls[1].arguments[0].searchParams.get('cursor'), 'one.sig');
  assert.equal(mock.calls[2].arguments[0].searchParams.get('cursor'), 'two.sig');
});

test('history bounds empty pages and rejects repeated cursors', async t => {
  let i = 0;
  const mock = setup(t, () => page([], 'page.' + Math.min(++i, 5)));
  const result = await simulationPage(options());
  assert.equal(mock.callCount(), 5);
  assert.equal(result.cursor, 'page.5');
  await assert.rejects(simulationPage(options(), result));
});

test('details reject invalid IDs, unmasked contacts, unexpected delivery states and wrong records', async t => {
  const row = makeRecord();
  const changes = [{ recipientMasked: '+12025550123' }, { deliveryStatus: 'SENT' },
    { deliveryMode: 'LIVE' }, makeRecord(id.replace('1', '2')), { expiresAt: 9999999999 }, {}];
  const mock = setup(t, () => response({ sos: { ...row, ...changes.shift() } }));
  await assert.rejects(simulationDetails('../other', options()));
  assert.equal(mock.callCount(), 0);
  for (let i = 0; i < 5; i++) await assert.rejects(simulationDetails(row.sosId, options()));
  assert.equal((await simulationDetails(row.sosId, options())).recipientMasked, row.recipientMasked);
  const [url, init] = mock.calls.at(-1).arguments;
  assert.equal(url.pathname, '/dev/sos/' + row.sosId);
  assert.equal(init.method, 'GET');
  assert.equal(init.body, undefined);
});

test('rate limits respect Retry-After and missing contacts and expired sessions give safe feedback', async t => {
  const replies = [{ status: 429, headers: new Headers({ 'Retry-After': '30' }) }, { status: 409 }, { status: 401 }];
  setup(t, () => replies.shift());
  const save = createSimulationSave('a');
  const before = Date.now();
  await assert.rejects(save(options().signal), error => simulationError(error).retryAt >= before + 30000);
  await assert.rejects(save(options().signal), error => simulationError(error).message.includes('Profile'));
  await assert.rejects(save(options().signal), error => simulationError(error).auth);
});

test('aborted and foreign sessions cannot submit or read history', async t => {
  const mock = setup(t, () => response({}));
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(createSimulationSave('a')(controller.signal), { name: 'AbortError' });
  globalThis.testSession.tokens.accessToken.payload.sub = 'b';
  await assert.rejects(simulationPage(options()), ReportAuthError);
  await assert.rejects(createSimulationSave('a')(options().signal), ReportAuthError);
  assert.equal(mock.callCount(), 0);
});
