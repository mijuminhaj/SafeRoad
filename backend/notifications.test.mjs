import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createNotificationsHandler } from './notifications.mjs';

const now = Date.parse('2026-05-10T12:00:00.000Z');
const seconds = now / 1000;
const env = {
  AWS_REGION: 'us-east-1', COGNITO_USER_POOL_ID: 'us-east-1_fixture', COGNITO_APP_CLIENT_ID: 'app',
  REPORTS_TABLE: 'SafeRoad-Reports', NOTIFICATIONS_TABLE: 'SafeRoad-Notifications',
  NOTIFICATIONS_CURSOR_KEY: Buffer.alloc(32, 1).toString('base64url'),
};
const report = {
  reportId: 'r1', reportType: 'HAZARD', category: 'Pothole', status: 'APPROVED', verified: true,
  incidentDate: '2026-04-01', incidentTime: '09:30', createdAt: '2026-05-05T12:00:00.999Z',
  location: { latitude: 10, longitude: 76, label: 'private' }, description: 'private',
  userId: 'reporter', contact: 'private', severity: 'HIGH',
};
const saved = {
  userId: 'alice', notificationId: 'r1', reportId: 'r1', category: 'Pothole', reportType: 'HAZARD',
  createdAt: new Date(now).toISOString(), isRead: false, expiresAt: seconds + 2 * 86400,
};

function event(method, user = 'alice', extra = {}) {
  const collection = ['POST', 'GET'].includes(method);
  return {
    version: '2.0', routeKey: method + ' /notifications' + (collection ? '' : '/{notificationId}'),
    requestContext: { http: { method }, authorizer: { jwt: { claims: {
      token_use: 'access', sub: user, client_id: 'app', exp: String(seconds + 3600),
      iss: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_fixture',
    } } } },
    headers: { 'content-type': 'application/json; charset=utf-8' },
    ...(method === 'POST' && { body: '{"reportId":"r1"}' }),
    ...(!collection && { pathParameters: { notificationId: 'r1' } }),
    ...extra,
  };
}

function setup(send = () => ({}), options = {}) {
  const calls = [];
  const dynamo = { async send(command) {
    const name = command.constructor.name;
    calls.push({ name, ...command.input });
    return send(name, command.input);
  } };
  const handle = createNotificationsHandler({ env, clock: () => now, dynamo, ...options });
  async function request(input, status) {
    const response = await handle(input);
    assert.equal(response.statusCode, status, response.body);
    assert.equal(response.headers['cache-control'], 'no-store');
    return JSON.parse(response.body);
  }
  return { calls, request };
}

test('every route requires current access claims for the configured issuer and app', async () => {
  const { request, calls } = setup();
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
    for (const changes of [{ token_use: 'id' }, { exp: seconds }, { exp: 'Infinity' }, { iss: 'other' },
      { client_id: 'other' }, { sub: '' }, { sub: 'a b' }, { sub: null }]) {
      const input = event(method);
      Object.assign(input.requestContext.authorizer.jwt.claims, changes);
      await request(input, 401);
    }
    await request(event(method, 'alice', { requestContext: {} }), 401);
  }
  assert.equal(calls.length, 0);
});

test('unsupported payloads, route confusion and missing configuration fail closed', async () => {
  const { request, calls } = setup();
  await request(event('POST', 'alice', { version: '1.0' }), 400);
  await request(event('PATCH', 'alice', { routeKey: 'DELETE /notifications/{notificationId}' }), 404);
  await request(event('PUT'), 404);
  for (const field of Object.keys(env)) {
    const bad = setup(undefined, { env: { ...env, [field]: '' } });
    await bad.request(event('GET'), 500);
    assert.equal(bad.calls.length, 0);
  }
  assert.equal(calls.length, 0);
});

test('POST rejects client-controlled fields, malformed or oversized input before reads', async () => {
  const { request, calls } = setup();
  for (const field of ['title', 'message', 'userId', 'severity', 'location', 'expiresAt', 'createdAt', 'isRead']) {
    await request(event('POST', 'alice', { body: JSON.stringify({ reportId: 'r1', [field]: 'x' }) }), 400);
  }
  for (const body of ['null', '[]', '{', '{}', '{"reportId":"a","reportId":"b"}',
    ...[null, [], 3, 'a/b', '_x', 'a'.repeat(129)].map(reportId => JSON.stringify({ reportId }))]) {
    await request(event('POST', 'alice', { body }), 400);
  }
  await request(event('POST', 'alice', { body: '!', isBase64Encoded: true }), 400);
  await request(event('POST', 'alice', { body: 'a'.repeat(1025) }), 413);
  await request(event('POST', 'alice', { headers: {} }), 415);
  assert.equal(calls.length, 0);
});

test('POST strongly reads projected eligibility fields and writes only minimal server metadata', async () => {
  const { calls, request } = setup(() => ({ Item: report }));
  const input = event('POST');
  input.body = Buffer.from(input.body).toString('base64');
  input.isBase64Encoded = true;
  assert.deepEqual(await request(input, 201), { notificationId: 'r1', created: true });
  const [read, write] = calls;
  assert.equal(read.name, 'GetCommand');
  assert.deepEqual(read.Key, { reportId: 'r1' });
  assert.equal(read.TableName, env.REPORTS_TABLE);
  assert.equal(read.ConsistentRead, true);
  assert.doesNotMatch(read.ProjectionExpression, /label|description|contact|userId/);
  assert.equal(write.name, 'TransactWriteCommand');
  const [{ ConditionCheck: check }, { Put: put }] = write.TransactItems;
  assert.deepEqual(check.Key, read.Key);
  assert.equal(check.TableName, read.TableName);
  for (const field of ['status', 'verified', 'createdAt', 'latitude', 'longitude', 'category', 'reportType']) {
    assert.ok(check.ConditionExpression.includes('#' + field));
  }
  assert.equal(put.TableName, env.NOTIFICATIONS_TABLE);
  assert.equal(put.ConditionExpression, 'attribute_not_exists(#id)');
  assert.deepEqual(put.Item, saved);
});

test('missing, ineligible, expired, malformed and future reports cannot be saved', async () => {
  for (const changes of [null, { reportId: 'other' }, { verified: 1 }, { status: 'PENDING' }, { status: 'REJECTED' },
    { reportType: 'bogus' }, { category: 'Vehicle Collision' }, { incidentDate: '2026-02-30' },
    { incidentTime: '24:00' }, { createdAt: 'invalid' }, { createdAt: new Date(now + 1).toISOString() },
    { createdAt: new Date(now - 604800000).toISOString() }, { createdAt: new Date(now - 604799999).toISOString() },
    ...[null, { latitude: 0 }, { latitude: '0', longitude: 1 }, { latitude: -91, longitude: 1 },
      { latitude: 1, longitude: 181 }, { latitude: NaN, longitude: 0 }].map(location => ({ location }))]) {
    const { request, calls } = setup(() => ({ Item: changes && { ...report, ...changes } }));
    await request(event('POST'), 404);
    assert.equal(calls.length, 1);
  }
});

function canceled(first, second) {
  return Object.assign(new Error('private'), { name: 'TransactionCanceledException',
    CancellationReasons: [{ Code: first }, { Code: second }] });
}

test('a changed report cancels the save even on a duplicate, conflicts remain retryable', async () => {
  for (const [first, second, status] of [['ConditionalCheckFailed', 'ConditionalCheckFailed', 404],
    ['TransactionConflict', 'None', 503], ['None', 'ThrottlingError', 503]]) {
    const { request } = setup(name => {
      if (name === 'GetCommand') return { Item: report };
      throw canceled(first, second);
    });
    await request(event('POST'), status);
  }
});

test('same report for two accounts stays isolated through mark-read, duplicate save and deletion', async () => {
  const rows = new Map();
  const { request, calls } = setup((name, input) => {
    if (name === 'GetCommand') return { Item: { ...report, reportType: 'ACCIDENT', category: 'Other' } };
    if (name === 'TransactWriteCommand') {
      const item = input.TransactItems[1].Put.Item;
      if (rows.has(item.userId)) throw canceled('None', 'ConditionalCheckFailed');
      rows.set(item.userId, item);
      return {};
    }
    if (name === 'QueryCommand') return { Items: [...rows.values()] };
    const row = rows.get(input.Key.userId);
    if (!row || row.notificationId !== input.Key.notificationId ||
        (name === 'UpdateCommand' && row.expiresAt <= input.ExpressionAttributeValues[':now'])) {
      throw Object.assign(new Error(), { name: 'ConditionalCheckFailedException' });
    }
    if (name === 'UpdateCommand') row.isRead = input.ExpressionAttributeValues[':yes'];
    if (name === 'DeleteCommand') rows.delete(input.Key.userId);
    return {};
  });
  await request(event('POST'), 201);
  for (const method of ['PATCH', 'DELETE']) await request(event(method, 'bob'), 404);
  await request(event('POST', 'bob'), 201);
  await request(event('PATCH'), 200);
  const update = calls.at(-1);
  assert.equal(update.UpdateExpression, 'SET #read = :yes');
  assert.match(update.ConditionExpression, /attribute_exists.*#expiry > :now/);
  await request(event('PATCH'), 200);
  assert.deepEqual(await request(event('POST'), 200), { notificationId: 'r1', created: false });
  assert.equal(rows.get('alice').isRead, true);
  assert.equal(rows.get('bob').isRead, false);
  const page = await request(event('GET', 'bob'), 200);
  assert.equal(page.notifications.length, 1);
  assert.equal(page.notifications[0].isRead, false);
  assert.equal(calls.at(-1).ExpressionAttributeValues[':user'], 'bob');
  rows.get('alice').expiresAt = seconds;
  await request(event('PATCH'), 404);
  await request(event('DELETE'), 200);
  assert.deepEqual(calls.at(-1).Key, { userId: 'alice', notificationId: 'r1' });
  assert.ok(rows.has('bob'));
  assert.equal(rows.size, 1);
});

test('history filters expired and malformed records, strips private fields and binds pagination to caller', async () => {
  const last = { userId: 'alice', notificationId: 'r1' };
  const { request, calls } = setup((_, input) => input.ExclusiveStartKey
    ? { Items: [{ ...saved, notificationId: 'r2', reportId: 'r2', contact: 'private' }] }
    : { Items: [{ ...saved, expiresAt: seconds }, { ...saved, isRead: 'false' }], LastEvaluatedKey: last });
  const query = (params, user) => event('GET', user, { queryStringParameters: params });
  const { notifications, nextCursor } = await request(query({ limit: '2' }), 200);
  assert.deepEqual(notifications, []);
  assert.ok(nextCursor);
  assert.equal(calls[0].Limit, 2);
  assert.equal(calls[0].KeyConditionExpression, '#userId = :user');
  assert.equal(calls[0].FilterExpression, '#expiresAt > :now');
  assert.equal(calls[0].ExpressionAttributeValues[':now'], seconds);
  await request(query({ cursor: nextCursor }, 'bob'), 400);
  await request(query({ cursor: nextCursor.replace('r1.', 'r2.') }), 400);
  assert.equal(calls.length, 1);
  const page = await request(query({ cursor: nextCursor }), 200);
  assert.deepEqual(calls[1].ExclusiveStartKey, last);
  assert.equal(calls[1].Limit, 20);
  assert.equal(page.nextCursor, null);
  assert.equal(page.historical, true);
  assert.deepEqual(page.notifications, [{
    notificationId: 'r2', reportId: 'r2', category: 'Pothole', reportType: 'HAZARD',
    createdAt: saved.createdAt, isRead: false, expiresAt: saved.expiresAt,
  }]);
});

test('path, query and body injection cannot override the account or pagination bounds', async () => {
  const { request, calls } = setup();
  for (const method of ['GET', 'PATCH', 'DELETE', 'POST']) {
    await request(event(method, 'alice', { queryStringParameters: { userId: 'bob' } }), 400);
    if (method !== 'POST') await request(event(method, 'alice', { body: '{}' }), 400);
    if (['PATCH', 'DELETE'].includes(method)) {
      await request(event(method, 'alice', { pathParameters: { notificationId: '../x' } }), 400);
    }
  }
  for (const queryStringParameters of [{ limit: '0' }, { limit: '51' }, { limit: '01' }, { cursor: '' },
    { cursor: 'a'.repeat(173) }, { cursor: 'invalid' }]) {
    await request(event('GET', 'alice', { queryStringParameters }), 400);
  }
  assert.equal(calls.length, 0);
});

test('DynamoDB failures are sanitized for every operation', async () => {
  const { request } = setup(() => { throw new Error('private'); });
  for (const method of ['POST', 'GET', 'PATCH', 'DELETE']) {
    const body = await request(event(method), 503);
    assert.doesNotMatch(JSON.stringify(body), /private/);
  }
});

test('published role covers the exact table actions and projected attributes', async () => {
  const guide = await readFile(new URL('./NOTIFICATIONS.md', import.meta.url), 'utf8');
  const policy = JSON.parse(guide.split('## Execution role policy')[1].split('```json')[1].split('```')[0]);
  const { request, calls } = setup(() => ({ Item: report }));
  for (const method of ['POST', 'GET', 'PATCH', 'DELETE']) await request(event(method), method === 'POST' ? 201 : 200);
  const [read, write, query, update, remove] = calls;
  const [{ ConditionCheck: check }, { Put: put }] = write.TransactItems;
  const actions = { GetItem: read, ConditionCheckItem: check, PutItem: put, Query: query, UpdateItem: update, DeleteItem: remove };
  assert.equal(policy.Statement.length, 7);
  for (const [action, input] of Object.entries(actions)) {
    const grant = policy.Statement.find(s => s.Action === 'dynamodb:' + action);
    assert.equal(grant.Effect, 'Allow');
    assert.equal(grant.Resource, 'arn:aws:dynamodb:us-east-1:<account-id>:table/' + input.TableName);
    const attributes = new Set([...Object.keys(input.Item ?? input.Key ?? {}),
      ...Object.values(input.ExpressionAttributeNames)]);
    attributes.delete('latitude');
    attributes.delete('longitude');
    assert.deepEqual(new Set(grant.Condition['ForAllValues:StringEquals']['dynamodb:Attributes']), attributes);
  }
  const logs = policy.Statement.find(s => s.Sid === 'WriteFunctionLogs');
  assert.deepEqual(logs.Action, ['logs:CreateLogStream', 'logs:PutLogEvents']);
  assert.ok(logs.Resource.endsWith('/aws/lambda/SafeRoad-Notifications:log-stream:*'));
});
