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
const { changeNotification, loadNotifications } = await import('./notifications.js');
const { ReportAuthError } = await import('./reports.js');
hooks.deregister();


const options = () => ({ accountId: 'a', signal: new AbortController().signal });
const row = {
  notificationId: 'r1', reportId: 'r1', reportType: 'ACCIDENT', category: 'Other',
  createdAt: new Date().toISOString(), expiresAt: Math.floor(Date.now() / 1000) + 3600, isRead: false,
};
const page = (notifications, nextCursor = null) => ({ historical: true, notifications, nextCursor });
function setup(t, ...pages) {
  globalThis.testSession = { tokens: { accessToken: {
    payload: { sub: 'a', token_use: 'access' }, toString: () => 'mock',
  } } };
  t.after(() => { delete globalThis.testSession; });
  return t.mock.method(globalThis, 'fetch', async () => {
    const data = pages.shift();
    return { status: typeof data === 'number' ? data : data.created ? 201 : 200, json: async () => data };
  }).mock;
}


test('authenticated save sends only reportId and accepts both created and duplicate responses', async t => {
  const mock = setup(t, { notificationId: 'r1', created: true }, { notificationId: 'r1', created: false },
    page([{ ...row, isRead: true }]));
  for (const created of [true, false]) {
    assert.equal((await changeNotification('POST', 'r1', { ...options(), latitude: 10, km: 1 })).created, created);
  }
  for (const { arguments: [url, init] } of mock.calls) {
    assert.equal(url.href, 'https://example.invalid/dev/notifications');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.Authorization, 'Bearer mock');
    assert.equal(init.body, '{"reportId":"r1"}');
  }
  assert.equal((await loadNotifications(options())).items[0].isRead, true);
});

test('mark and delete send no body and reject unexpected confirmation IDs', async t => {
  const mock = setup(t, { notificationId: 'r1', isRead: true }, { notificationId: 'r1', deleted: true },
    { notificationId: 'other', deleted: true });
  for (const method of ['PATCH', 'DELETE']) {
    await changeNotification(method, 'r1', options());
    const [url, init] = mock.calls.at(-1).arguments;
    assert.equal(url.pathname, '/dev/notifications/r1');
    assert.equal(init.method, method);
    assert.equal(init.body, undefined);
  }
  await assert.rejects(changeNotification('DELETE', 'r1', options()));
  await assert.rejects(changeNotification('PATCH', '../x', options()));
  assert.equal(mock.callCount(), 3);
});

test('history follows empty pages, deduplicates, strips extra data and drops expired rows', async t => {
  const mock = setup(t, page([], 'r1.sig'), page([row], 'r2.sig'), page([
    { ...row, isRead: true, latitude: 10, contact: 'private' },
    { ...row, reportId: 'r2', notificationId: 'r2', expiresAt: 1 },
  ]));
  const result = await loadNotifications(options());
  assert.deepEqual(result.items, [{ ...row, isRead: true }]);
  assert.equal(result.partial, false);
  assert.equal(mock.calls[1].arguments[0].searchParams.get('cursor'), 'r1.sig');
  assert.equal(mock.calls[1].arguments[0].searchParams.get('limit'), '50');
});

test('bounded requests can resume through manual load more', async t => {
  const mock = setup(t, ...Array.from({ length: 10 }, (_, i) => page([], 'id.' + i)), page([row]));
  const first = await loadNotifications(options());
  assert.equal(mock.callCount(), 10);
  assert.equal(first.partial, true);
  const next = await loadNotifications(options(), first);
  assert.equal(next.partial, false);
  assert.deepEqual(next.items, [row]);
});

test('flags malformed rows and repeated cursors and recovers from a failed page', async t => {
  setup(t, page([row], 'a'), page([{ ...row, category: '<script>' }], 'a'), page([row], 'b'), 503, page([]));
  const invalid = await loadNotifications(options());
  assert.ok(invalid.skipped && invalid.partial && !invalid.cursor);
  const partial = await loadNotifications(options());
  assert.ok(partial.failed && partial.partial);
  const recovered = await loadNotifications(options(), partial);
  assert.deepEqual(recovered.items, [row]);
  assert.equal(recovered.partial, false);
});

test('stale account, abort and access rejection cannot return partial history', async t => {
  const mock = setup(t, page([row], 'c'), 401);
  await assert.rejects(loadNotifications(options()), ReportAuthError);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(loadNotifications({ accountId: 'a', signal: controller.signal }), { name: 'AbortError' });
  globalThis.testSession.tokens.accessToken.payload.sub = 'b';
  await assert.rejects(changeNotification('POST', 'r1', options()), ReportAuthError);
  assert.equal(mock.callCount(), 2);
});
