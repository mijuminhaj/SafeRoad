import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';
import { createNotificationsHandler } from '../backend/notifications.mjs';
import { nearbyReports } from '../src/maps/nearby.js';

async function loadClient(fetch, getSession) {
  const context = createContext({ URL, fetch });
  const modules = new Map();
  modules.set('aws-amplify/auth', new SyntheticModule(['fetchAuthSession'], function () {
    this.setExport('fetchAuthSession', getSession);
  }, { context }));
  for (const file of ['reportFields.js', 'reports.js', 'notifications.js']) {
    const source = await readFile(new URL('../src/api/' + file, import.meta.url), 'utf8');
    modules.set('./' + file, new SourceTextModule(source, {
      context,
      initializeImportMeta(meta) { meta.env = { VITE_API_BASE_URL: 'https://fixture.invalid' }; },
    }));
  }
  const client = modules.get('./notifications.js');
  await client.link(name => modules.get(name));
  await client.evaluate();
  return client.namespace;
}

test('explicit saves round-trip through the handler without GPS data, read resets or automatic recreation', async () => {
  const report = {
    reportId: 'r1', category: 'Other', reportType: 'ACCIDENT', createdAt: new Date().toISOString(),
    status: 'APPROVED', verified: true, incidentDate: '2026-01-01', incidentTime: '12:15',
    location: { latitude: 10, longitude: 76 },
  };
  const rows = new Map();
  const handler = createNotificationsHandler({
    env: {
      AWS_REGION: 'us-east-1', COGNITO_USER_POOL_ID: 'us-east-1_fixture', COGNITO_APP_CLIENT_ID: 'fixture',
      REPORTS_TABLE: 'reports', NOTIFICATIONS_TABLE: 'notifications',
      NOTIFICATIONS_CURSOR_KEY: Buffer.alloc(32, 3).toString('base64url'),
    },
    dynamo: { async send({ input }) {
      if (input.TableName === 'reports') return { Item: report };
      if (input.TransactItems) {
        const item = input.TransactItems[1].Put.Item;
        if (rows.has(item.userId)) throw Object.assign(new Error(), {
          name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }],
        });
        rows.set(item.userId, item);
      } else if (input.Key) {
        if (input.UpdateExpression) rows.get(input.Key.userId).isRead = true;
        else rows.delete(input.Key.userId);
      } else {
        const item = rows.get(input.ExpressionAttributeValues[':user']);
        return { Items: item ? [item] : [] };
      }
      return {};
    } },
  });
  let user = 'alice';
  const requests = [];
  const client = await loadClient(async (url, { method, headers, body }) => {
    requests.push({ method, url: url.href, body, auth: headers.Authorization, user });
    const member = url.pathname === '/notifications/r1';
    const response = await handler({
      version: '2.0', routeKey: method + ' ' + (member ? '/notifications/{notificationId}' : url.pathname),
      requestContext: { http: { method }, authorizer: { jwt: { claims: {
        iss: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_fixture', client_id: 'fixture',
        token_use: 'access', sub: user, exp: Math.floor(Date.now() / 1000) + 300,
      } } } },
      pathParameters: member ? { notificationId: 'r1' } : {},
      queryStringParameters: Object.fromEntries(url.searchParams),
      headers: { 'content-type': headers['Content-Type'] }, body,
    });
    return { status: response.statusCode, json: async () => JSON.parse(response.body) };
  }, async () => ({ tokens: { accessToken: {
    payload: { sub: user, token_use: 'access' }, toString: () => 'fixture-' + user,
  } } }));

  const options = () => ({ accountId: user, signal: new AbortController().signal });
  const matches = () => nearbyReports([{ reportId: 'r1', reportType: 'ACCIDENT', position: [76, 10] }],
    { latitude: 10.001, longitude: 76.002 }, 5, { ACCIDENT: true });
  const id = matches()[0].reportId;
  const change = method => client.changeNotification(method, id, options());
  const history = async () => (await client.loadNotifications(options())).items;
  assert.equal((await change('POST')).created, true);
  assert.equal((await history())[0].isRead, false);
  await change('PATCH');
  assert.equal((await change('POST')).created, false);
  assert.equal((await history())[0].isRead, true);
  user = 'bob';
  assert.equal((await history()).length, 0);
  user = 'alice';
  await change('DELETE');
  assert.equal(matches().length, 1);
  assert.equal((await history()).length, 0);
  assert.equal((await history()).length, 0);
  assert.equal(requests.filter(r => r.method === 'POST').length, 2);
  for (const request of requests) {
    assert.equal(request.auth, 'Bearer fixture-' + request.user);
    assert.equal(request.body, request.method === 'POST' ? '{"reportId":"r1"}' : undefined);
    assert.equal(request.url, 'https://fixture.invalid/notifications' +
      ({ GET: '?limit=50', POST: '', PATCH: '/r1', DELETE: '/r1' })[request.method]);
  }
});
