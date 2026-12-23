import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createSosHandler } from './sos.mjs';

const start = Date.parse('2026-12-01T00:00:00.123Z');
const day = 86400000;
const env = {
  AWS_REGION: 'us-east-1', COGNITO_USER_POOL_ID: 'us-east-1_fixture', COGNITO_APP_CLIENT_ID: 'fixture',
  SOS_TABLE: 'SafeRoad-SOS', USER_PROFILES_TABLE: 'SafeRoad-UserProfiles',
  SOS_CURSOR_KEY: Buffer.alloc(32, 7).toString('base64url'),
};
const id = i => '10000000-0000-4000-8000-' + String(i).padStart(12, '0');
const contact = '+12025550123';

function event(route = 'POST /sos', user = 'alice', n = 1) {
  const method = route.split(' ')[0];
  return {
    version: '2.0', routeKey: route, headers: { 'content-type': 'application/json' },
    requestContext: { http: { method }, authorizer: { jwt: { claims: {
      sub: user, token_use: 'access', iss: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_fixture',
      client_id: 'fixture', exp: String(Math.floor(start / 1000) + 3000000),
    } } } },
    ...(method === 'POST' && { body: JSON.stringify({ requestId: id(n) }) }),
    ...(route.includes('{') && { pathParameters: { sosId: 'sim_' + id(n) } }),
  };
}
const post = (n, user) => event('POST /sos', user, n);
const get = (n, user) => event('GET /sos/{sosId}', user, n);
const list = (params = {}, user) => ({ ...event('GET /sos', user), queryStringParameters: params });

function setup(config = {}) {
  const rows = new Map();
  const calls = [];
  const key = item => item.userId + '/' + item.sosId;
  const db = {
    now: start, contact, calls, rows, conflicts: 0,
    async send({ input }) {
      calls.push(input);
      if (db.fail?.(input)) throw new Error(contact);
      if (input.TableName === env.USER_PROFILES_TABLE) return { Item: { emergencyContact: db.contact } };
      if (input.Key) return { Item: rows.get(key(input.Key)) };
      if (input.TransactItems) {
        // Both racing requests can observe the same snapshot before this atomic section.
        const [{ Put: record }, { Put: rate }] = input.TransactItems;
        const existing = rows.get(key(record.Item));
        const prior = rows.get(key(rate.Item));
        const stale = rate.ConditionExpression === 'attribute_not_exists(sosId)' ? !!prior :
          prior?.revision !== rate.ExpressionAttributeValues[':revision'];
        if (stale || (existing && existing.expiresAt > record.ExpressionAttributeValues[':now'])) {
          db.conflicts++;
          throw Object.assign(new Error('conditional conflict'), { name: 'TransactionCanceledException' });
        }
        rows.set(key(record.Item), record.Item);
        rows.set(key(rate.Item), rate.Item);
        return {};
      }
      if (db.query) return db.query(input);
      const values = input.ExpressionAttributeValues;
      const items = [...rows.values()].filter(row => row.userId === values[':user'] &&
        row.sosId.startsWith(values[':prefix']) && row.sosId > (input.ExclusiveStartKey?.sosId ?? ''))
        .sort((a, b) => a.sosId.localeCompare(b.sosId));
      const page = items.slice(0, input.Limit);
      const last = page.at(-1);
      return {
        Items: page.filter(row => row.expiresAt > values[':now']),
        LastEvaluatedKey: items.length > input.Limit ? { userId: last.userId, sosId: last.sosId } : undefined,
      };
    },
  };
  const handle = createSosHandler({ env: { ...env, ...config }, dynamo: db, clock: () => db.now });
  db.handle = handle;
  db.request = async (input, expected = 200) => {
    const response = await handle(input);
    assert.equal(response.statusCode, expected, response.body);
    assert.equal(response.headers['cache-control'], 'no-store');
    return JSON.parse(response.body);
  };
  return db;
}

test('all routes require verified access claims from the configured Cognito app and pool', async () => {
  const db = setup();
  for (const input of [post(1), list(), get(1)]) {
    const jwt = input.requestContext.authorizer.jwt;
    const original = jwt.claims;
    for (const change of [{ token_use: 'id' }, { sub: '' }, { sub: 'bad id' }, { exp: start / 1000 },
      { exp: Math.floor(start / 1000) }, { exp: 'Infinity' }, { client_id: 'other' }, { iss: 'other' }]) {
      jwt.claims = { ...original, ...change };
      await db.request(input, 401);
    }
    delete input.requestContext.authorizer;
    await db.request(input, 401);
  }
  assert.equal(db.calls.length, 0);
});

test('rejects spoofed owners, destinations, coordinates, messages, timestamps and invalid IDs', async () => {
  const db = setup();
  for (const field of ['userId', 'recipient', 'emergencyContact', 'location', 'shareLocation',
    'message', 'deliveryStatus', 'deliveryMode', 'createdAt', 'expiresAt', 'sosId']) {
    await db.request({ ...post(1), body: JSON.stringify({ requestId: id(1), [field]: contact }) }, 400);
  }
  for (const body of [undefined, 'null', '{}', '[1]', '{', '{"requestId":"bad"}',
    '{"requestId":"x","requestId":"' + id(1) + '"}', '{"requestId":"' + contact + '"}']) {
    await db.request({ ...post(1), body }, 400);
  }
  await db.request({ ...post(1), headers: {} }, 415);
  await db.request({ ...post(1), body: 'x'.repeat(1025) }, 413);
  await db.request({ ...post(1), isBase64Encoded: true, body: '!!' }, 400);
  await db.request({ ...post(1), version: '1.0' }, 400);
  await db.request({ ...get(1), pathParameters: { sosId: 'rate' } }, 400);
  await db.request({ ...list(), body: '{}' }, 400);
  await db.request({ ...get(1), queryStringParameters: { userId: 'bob' } }, 400);
  await db.request({ ...post(1), routeKey: 'GET /sos' }, 404);
  assert.equal(db.calls.length, 0);
});

test('only masked simulation metadata reaches storage and responses', async () => {
  const db = setup();
  const input = post(1);
  input.isBase64Encoded = true;
  input.body = Buffer.from(input.body).toString('base64');
  const saved = await db.request(input, 201);
  assert.deepEqual(saved, { created: true, sos: {
    requestId: id(1), sosId: 'sim_' + id(1), createdAt: new Date(start).toISOString(),
    expiresAt: Math.floor((start + 7 * day) / 1000), recipientMasked: '•••• 0123',
    deliveryMode: 'SIMULATION', deliveryStatus: 'SIMULATED',
  } });
  const profile = db.calls.find(call => call.TableName === env.USER_PROFILES_TABLE);
  assert.deepEqual(profile.Key, { userId: 'alice' });
  assert.equal(profile.ConsistentRead, true);
  assert.equal(profile.ProjectionExpression, '#emergencyContact');
  assert.ok(!JSON.stringify(db.calls).includes(contact));
  const row = db.rows.get('alice/' + saved.sos.sosId);
  assert.deepEqual(row, { ...saved.sos, userId: 'alice' });
  row.extra = contact;
  assert.deepEqual((await db.request(get(1))).sos, saved.sos);
  assert.deepEqual((await db.request(list())).items, [saved.sos]);
  row.recipientMasked = contact;
  await db.request(get(1), 404);
  assert.deepEqual((await db.request(list())).items, []);
});

test('missing or malformed contacts cannot create records or counters', async () => {
  const db = setup();
  for (const value of [undefined, null, '', '1234', '+000000000', 123456789]) {
    db.contact = value;
    await db.request(post(1), 409);
  }
  assert.equal(db.rows.size, 0);
});

test('concurrent identical requests consume one slot and preserve the original snapshot', async () => {
  const db = setup();
  const responses = await Promise.all([db.handle(post(1)), db.handle(post(1))]);
  assert.deepEqual(responses.map(r => r.statusCode).sort(), [200, 201]);
  assert.equal(db.conflicts, 1);
  const [{ Put: record }, { Put: rate }] = db.calls.find(call => call.TransactItems).TransactItems;
  assert.match(record.ConditionExpression, /attribute_not_exists\(sosId\) OR expiresAt <= :now/);
  assert.equal(rate.ConditionExpression, 'attribute_not_exists(sosId)');
  assert.equal(db.rows.size, 2);
  assert.deepEqual(db.rows.get('alice/rate').attemptTimes, [start]);
  db.contact = null;
  db.now += 2000;
  const replay = await db.request(post(1));
  assert.equal(replay.created, false);
  assert.deepEqual(replay.sos, JSON.parse(responses[0].body).sos);
});

test('racing distinct requests cannot bypass cooldown, other users have independent limits and history', async () => {
  const db = setup();
  const requests = await Promise.all([db.handle(post(1)), db.handle(post(2))]);
  assert.deepEqual(requests.map(r => r.statusCode).sort(), [201, 429]);
  assert.equal(requests.find(r => r.statusCode === 429).headers['retry-after'], '60');
  const first = JSON.parse(requests.find(r => r.statusCode === 201).body).sos;
  const number = first.requestId === id(1) ? 1 : 2;
  await db.request(get(number, 'bob'), 404);
  assert.deepEqual((await db.request(list({}, 'bob'))).items, []);
  db.contact = '+12025550456';
  await db.request(post(number, 'bob'), 201);
  assert.equal((await db.request(get(number, 'bob'))).sos.recipientMasked, '•••• 0456');
  assert.deepEqual((await db.request(list())).items, [first]);
});

test('rolling hourly and daily limits use exact boundaries and return retry delays', async () => {
  const db = setup({ SOS_COOLDOWN_SECONDS: '1', SOS_HOURLY_LIMIT: '2', SOS_DAILY_LIMIT: '3' });
  await db.request(post(1), 201);
  db.now += 1000;
  await db.request(post(2), 201);
  assert.equal((await db.handle(post(3))).headers['retry-after'], '3599');
  db.now = start + 3600000;
  await db.request(post(3), 201);
  assert.equal((await db.handle(post(4))).headers['retry-after'], '82800');
  db.now = start + day;
  await db.request(post(4), 201);
  const latest = db.calls.filter(c => c.TransactItems).at(-1).TransactItems[1].Put;
  assert.equal(latest.ConditionExpression, '#rev = :revision');
  assert.equal(latest.ExpressionAttributeValues[':revision'].length, 36);
});

test('history cursors bind to account and signature, including an empty filtered page', async () => {
  const db = setup();
  await db.request(post(1), 201);
  db.now += 60000;
  const second = await db.request(post(2), 201);
  db.now = start + 7 * day;
  await db.request(get(1), 404);
  const page = await db.request(list({ limit: '1' }));
  assert.deepEqual(page.items, []);
  assert.ok(page.nextCursor);
  const query = db.calls.at(-1);
  assert.equal(query.Limit, 1);
  assert.equal(query.ConsistentRead, true);
  assert.match(query.KeyConditionExpression, /begins_with/);
  assert.equal(query.FilterExpression, 'expiresAt > :now');
  const cursor = page.nextCursor;
  await db.request(list({ cursor }, 'bob'), 400);
  await db.request(list({ cursor: cursor.slice(0, 41) + 'z'.repeat(43) }), 400);
  assert.deepEqual(await db.request(list({ cursor })), { items: [second.sos], nextCursor: null });
  assert.equal(db.calls.at(-1).Limit, 20);
  assert.deepEqual(db.calls.at(-1).ExclusiveStartKey, { userId: 'alice', sosId: 'sim_' + id(1) });
});

test('history rejects invalid bounds and suppresses leaked, stale or private rows', async () => {
  const db = setup();
  for (const params of [{ limit: '51' }, { limit: '0' }, { limit: '03' }, { cursor: '' },
    { cursor: 'x'.repeat(85) }, { userId: 'other' }]) await db.request(list(params), 400);
  assert.equal(db.calls.length, 0);
  const { sos } = await db.request(post(1), 201);
  db.query = () => ({ Items: [{ ...sos, userId: 'bob' }, { ...sos, userId: 'alice', deliveryStatus: 'SENT' },
    { ...sos, userId: 'alice', expiresAt: sos.expiresAt + 1 }, { ...sos, userId: 'alice' }] });
  db.now += 7 * day;
  assert.deepEqual((await db.request(list())).items, []);
});

test('configuration fails closed on missing secrets or invalid rate limits', async () => {
  for (const config of [...Object.keys(env).map(key => ({ [key]: '' })), { SOS_CURSOR_KEY: 'invalid' },
    { SOS_COOLDOWN_SECONDS: '0' }, { SOS_HOURLY_LIMIT: 'x' }, { SOS_DAILY_LIMIT: '1001' }]) {
    const db = setup(config);
    await db.request(list(), 500);
    assert.equal(db.calls.length, 0);
  }
});

test('storage failures and corrupt quota state produce sanitized responses and logs', async t => {
  const log = t.mock.method(console, 'error', () => {}).mock;
  const db = setup();
  for (const [input, fail] of [[post(1), c => c.TableName === env.USER_PROFILES_TABLE],
    [post(1), c => !!c.TransactItems], [get(1), () => true], [list(), () => true]]) {
    db.fail = fail;
    const result = await db.request(input, 503);
    assert.ok(!JSON.stringify(result).includes(contact));
  }
  db.fail = null;
  db.rows.set('alice/rate', { userId: 'alice', sosId: 'rate' });
  await db.request(post(1), 503);
  assert.equal(db.rows.size, 1);
  assert.equal(log.callCount(), 5);
  for (const call of log.calls) assert.deepEqual(call.arguments, ['SOS_SIMULATION_OPERATION_FAILED']);
});

test('documented execution policy permits only projected reads, transactional writes and dedicated logs', async () => {
  const guide = await readFile(new URL('./SOS.md', import.meta.url), 'utf8');
  const policy = JSON.parse(guide.split('## Dedicated execution policy')[1].split('```json')[1].split('```')[0]);
  const db = setup();
  await db.request(post(1), 201);
  await db.request(list());
  const [rate, record, profile, write, query] = db.calls;
  const reads = input => [...Object.keys(input.Key ?? {}), ...Object.values(input.ExpressionAttributeNames)];
  const actions = [
    ['GetItem', env.USER_PROFILES_TABLE, reads(profile)],
    ['GetItem', env.SOS_TABLE, [...reads(rate), ...reads(record)]],
    ['Query', env.SOS_TABLE, reads(query)],
    ['PutItem', env.SOS_TABLE, write.TransactItems.flatMap(({ Put }) => Object.keys(Put.Item))],
  ];
  assert.equal(policy.Statement.length, actions.length + 1);
  for (const [action, table, attributes] of actions) {
    const resource = 'arn:aws:dynamodb:us-east-1:<account-id>:table/' + table;
    const grant = policy.Statement.find(s => s.Action === 'dynamodb:' + action && s.Resource === resource);
    assert.equal(grant.Effect, 'Allow');
    assert.deepEqual(new Set(grant.Condition['ForAllValues:StringEquals']['dynamodb:Attributes']), new Set(attributes));
    if (action === 'PutItem') assert.equal(grant.Condition.StringEquals['dynamodb:EnclosingOperation'], 'TransactWriteItems');
    else assert.equal(grant.Condition.StringEquals['dynamodb:Select'], 'SPECIFIC_ATTRIBUTES');
  }
  const logs = policy.Statement.find(s => s.Sid === 'WriteFunctionLogs');
  assert.deepEqual(logs.Action, ['logs:CreateLogStream', 'logs:PutLogEvents']);
  assert.ok(logs.Resource.endsWith('/aws/lambda/SafeRoad-SOS-Function:log-stream:*'));
});
