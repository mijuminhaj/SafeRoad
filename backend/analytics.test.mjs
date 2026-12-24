import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { env, event, harness, rows } from './analytics-fixtures.mjs';
import { createAnalyticsHandler } from './analytics.mjs';
import { cellId, bounds } from './analytics-domain.mjs';

const month = 'from=2024-02-01&to=2024-02-29';

test('access token, issuer, subject, audience, expiry, route and method checked before reads', async () => {
  const { handler, calls } = harness();
  for (const update of [{ token_use: 'id' }, { client_id: 'other' }, { sub: ' ' }, { iss: 'bad' }, { exp: 1 }, { exp: 'Infinity' }]) {
    const e = event();
    Object.assign(e.requestContext.authorizer.jwt.claims, update);
    assert.equal((await handler(e)).statusCode, 401);
  }
  assert.equal((await handler({})).statusCode, 401);
  const e = event();
  e.requestContext.http.method = 'POST';
  assert.equal((await handler(e)).statusCode, 405);
  assert.equal((await handler({ ...event(), routeKey: 'GET /reports' })).statusCode, 404);
  assert.equal((await createAnalyticsHandler({ env: {}, dynamo: {} })(event())).statusCode, 500);
  assert.equal(calls.length, 0);
});

test('invalid, future, repeated, reversed, too long or unsupported filters never read data', async () => {
  const { handler, calls } = harness();
  for (const filter of ['from=2024-01-01', 'to=2024-03-01', 'interval=year', 'interval=day&interval=week',
    'from=2024-02-30&to=2024-03-01', 'limit=5', 'from=2024-03-01&to=2024-02-01',
    'from=2023-01-01&to=2024-02-01', 'from=2024-03-01&to=2024-03-16', 'userId=private']) {
    assert.equal((await handler(event(filter))).statusCode, 400, filter);
  }
  assert.equal((await handler({ ...event(), body: '{}' })).statusCode, 400);
  assert.equal(calls.length, 0);
});

test('UTC inclusive periods, leap day, month boundaries, Monday and clipped weeks', async () => {
  const records = rows(3);
  records[1].createdAt = '2024-03-01T00:00:00.000Z';
  records[2].createdAt = '2024-02-29T23:59:59.999Z';
  const { get } = harness(records);
  assert.equal((await get()).trends.length, 30);
  assert.equal((await get(month)).trends.at(-1).total, 2);
  assert.deepEqual((await get('interval=month')).trends.map(x => x.total), [2, 1]);
  assert.deepEqual((await get(month + '&interval=week')).trends.map(x => x.date),
    ['2024-02-01', '2024-02-05', '2024-02-12', '2024-02-19', '2024-02-26']);
  assert.equal((await get('from=2023-12-17&to=2024-03-15&interval=day')).trends.length, 90);
});

test('only current approved, verified records count, regardless of missing coordinates', async () => {
  const records = rows(8);
  records[0].status = 'PENDING';
  records[1].status = 'REJECTED';
  records[2].verified = false;
  records[3].location = null;
  for (const [i, severity] of ['HIGH', 'CRITICAL', 'missing', undefined].entries()) {
    Object.assign(records[i + 4], { reportType: 'HAZARD', category: 'Other', severity });
  }
  const data = await harness(records).get();
  assert.deepEqual(data.summary, { totalReports: 5, accidentReports: 1, hazardReports: 4, highCriticalHazards: 2 });
  assert.equal(data.hazardSeverity.UNKNOWN, 2);
  assert.deepEqual(data.categories.hazards, [{ category: 'Other', count: 4 }]);
  assert.deepEqual(data.hotspots.areas, []);
});

test('query and consistent batch use only policy attributes and the named index', async () => {
  const policy = JSON.parse(await readFile(new URL('./analytics-policy.json', import.meta.url)));
  const [query, batch] = policy.Statement;
  const records = rows(108);
  records[0].createdAt = '2024-03-01T00:00:00.000Z';
  const { calls, get } = harness(records);
  assert.equal((await get()).summary.totalReports, 108);
  assert.equal(query.Action, 'dynamodb:Query');
  assert.equal(batch.Action, 'dynamodb:BatchGetItem');
  assert.equal(query.Resource.length, 2);
  assert.deepEqual(query.Condition['ForAllValues:StringEquals']['dynamodb:LeadingKeys'], ['APPROVED']);
  assert.equal(query.Condition.StringEquals['dynamodb:Select'], 'SPECIFIC_ATTRIBUTES');
  assert.ok(calls.some(c => c.ExclusiveStartKey));
  let nonGeo = false;
  for (const c of calls) {
    const q = !!c.IndexName;
    const stmt = q ? query : batch;
    const request = q ? c : c.RequestItems[env.REPORTS_TABLE];
    if (q) {
      assert.equal(c.IndexName, 'StatusCreatedAtIndex');
      assert.ok(query.Resource.some(arn => arn.endsWith('/' + c.TableName + '/index/' + c.IndexName)));
      assert.equal(c.ExpressionAttributeValues[':approved'], 'APPROVED');
      assert.equal(c.Select, 'SPECIFIC_ATTRIBUTES');
      assert.equal(c.ProjectionExpression, '#reportId, #createdAt');
    } else {
      assert.ok(request.ConsistentRead && request.Keys.length <= 100);
      if (!request.ProjectionExpression.includes('#location')) {
        nonGeo = true;
        assert.doesNotMatch(request.ProjectionExpression, /userId/);
      } else assert.match(request.ProjectionExpression, /#location\.#latitude, #location\.#longitude/);
    }
    const attrs = stmt.Condition['ForAllValues:StringEquals']['dynamodb:Attributes'];
    assert.equal(stmt.Condition.Null['dynamodb:Attributes'], 'false');
    for (const name of Object.values(request.ExpressionAttributeNames)) {
      if (!['latitude', 'longitude'].includes(name)) assert.ok(attrs.includes(name));
    }
    assert.ok(!attrs.includes('description'));
  }
  assert.ok(nonGeo);
});

test('missing base rows and repeated index IDs never inflate totals', async () => {
  const records = rows(2);
  const data = await harness(records, c => c.IndexName ? { Items: [records[0], records[0], records[1]] }
    : { Responses: { [env.REPORTS_TABLE]: [records[0]] } }).get(month);
  assert.equal(data.summary.totalReports, 1);
});

test('candidate cap applies across disjoint periods, incomplete hotspot data suppressed', async () => {
  const records = rows(2001);
  records[0].createdAt = '2024-03-01T00:00:00.000Z';
  const { get, calls } = harness(records);
  const data = await get('from=2024-03-01&to=2024-03-01');
  assert.equal(data.summary.totalReports, 1);
  assert.ok(data.completeness.complete);
  assert.equal(data.hotspots.reason, 'PROCESSING_LIMIT');
  assert.deepEqual(data.hotspots.areas, []);
  assert.equal(calls.reduce((n, c) => n + (c.RequestItems?.[env.REPORTS_TABLE].Keys.length ?? 0), 0), 2000);
});

test('bounded retries, recovery, incomplete data never zero-fill trends', async () => {
  for (const recover of [true, false]) {
    let attempts = 0;
    const data = await harness(rows(5), c => {
      if (c.RequestItems && (++attempts < 3 || !recover)) return { UnprocessedKeys: c.RequestItems };
    }).get(month);
    assert.equal(attempts, 3);
    assert.equal(data.completeness.complete, recover);
    assert.equal(data.hotspots.areas.length, recover ? 1 : 0);
    assert.equal(data.trends.length, recover ? 29 : 0);
  }
});

test('repeated cursor, invalid category, bad index timestamp and exhausted time fail safely', async () => {
  const cursor = { status: 'APPROVED', reportId: 'a', createdAt: rows(1)[0].createdAt };
  const repeated = harness([], () => ({ Items: [], LastEvaluatedKey: cursor }));
  assert.equal((await repeated.get()).completeness.reason, 'READ_LIMIT');
  assert.equal(repeated.calls.length, 2);
  const items = rows(6);
  items[5].category = 'private';
  const invalid = await harness(items).get();
  assert.equal(invalid.completeness.reason, 'INVALID_RECORDS');
  assert.deepEqual(invalid.hotspots.areas, []);
  assert.equal((await harness([], () => ({ Items: [{}] })).get()).completeness.reason, 'INVALID_RECORDS');
  assert.equal((await harness().handler(event(), { getRemainingTimeInMillis: () => 100 })).statusCode, 503);
});

test('aborted SDK calls, throttling and outages never expose exceptions', async () => {
  const timed = harness([], (_, calls, signal) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('private')));
    setTimeout(resolve, 60);
  }));
  const reply = await timed.handler(event(), { getRemainingTimeInMillis: () => 1510 });
  assert.equal(JSON.parse(reply.body).completeness.reason, 'TIME_LIMIT');
  for (const throttling of [false, true]) {
    const result = await harness([], () => { throw { message: 'private', $retryable: { throttling } }; }).handler(event());
    assert.equal(result.statusCode, throttling ? 429 : 503);
    assert.doesNotMatch(result.body, /private/);
    assert.equal(result.headers['cache-control'], 'no-store');
  }
});

test('hotspot cells need five valid geolocated accidents and three distinct contributors', async () => {
  for (const mutate of [
    a => a.pop(), a => a.forEach((r, i) => { r.userId = String(i % 2); }),
    a => { a[0].location = { latitude: 91, longitude: 0 }; },
    a => { a[0].location = {}; }, a => { a[0].userId = ''; },
    a => { a[0].location.longitude += 1; }, a => { a[0].verified = false; },
    a => Object.assign(a[0], { reportType: 'HAZARD', category: 'Other' })
  ]) {
    const records = rows(5);
    mutate(records);
    const data = await harness(records).get();
    assert.deepEqual(data.hotspots.areas, []);
  }
});

test('custom filters cannot change fixed completed month, bands or cell geometry', async () => {
  for (const [n, band] of [[5, '5-9'], [9, '5-9'], [10, '10-19'], [20, '20-49'], [50, '50+']]) {
    const { get } = harness(rows(n));
    const a = (await get(month)).hotspots;
    const b = (await get('from=2024-03-01&to=2024-03-01')).hotspots;
    assert.deepEqual(a, b);
    assert.equal(a.from, '2024-02-01');
    assert.equal(a.to, '2024-02-29');
    assert.equal(a.areas[0].reportCountBand, band);
    assert.deepEqual(Object.keys(a.areas[0]).sort(), ['bounds', 'cellId', 'reportCountBand']);
    assert.doesNotMatch(JSON.stringify(a), /private|10\.12567891|76\.123456789|userId|reportId/);
  }
});

test('ten area limit, fixed boundaries, dateline and invalid inputs', async () => {
  const items = rows(55);
  items.forEach((r, i) => { r.location.longitude += Math.floor(i / 5); });
  assert.equal((await harness(items).get()).hotspots.areas.length, 10);
  for (const latitude of [-90, -30, 0, 89, 90]) {
    assert.equal(cellId({ latitude, longitude: 180 }), cellId({ latitude, longitude: -180 }));
    const box = bounds(cellId({ latitude, longitude: 0 }));
    assert.ok(box.south <= latitude && box.north >= latitude);
  }
  assert.equal(bounds('5000-20000'), null);
  assert.equal(cellId({ latitude: NaN, longitude: 2 }), null);
});
