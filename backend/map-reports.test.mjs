import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mock, test } from 'node:test';
import { BatchGetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { createMapReportsHandler } from './map-reports.mjs';

const env = {
  AWS_REGION: 'us-east-1',
  REPORTS_TABLE: 'SafeRoad-Reports',
  COGNITO_USER_POOL_ID: 'us-east-1_TestPool',
  COGNITO_APP_CLIENT_ID: 'test-client',
  MAP_REPORTS_CURSOR_KEY: Buffer.alloc(32, 42).toString('base64url')
};
const clock = Date.parse('2026-04-10T14:00:00.000Z');
const cutoff = '2026-04-03T14:00:00.000Z';
const claims = {
  token_use: 'access',
  iss: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_TestPool',
  client_id: env.COGNITO_APP_CLIENT_ID,
  sub: 'test-caller',
  exp: String(clock / 1000 + 3600)
};

const approved = {
  reportId: 'accident-one',
  reportType: 'ACCIDENT',
  category: 'Vehicle Collision',
  status: 'APPROVED',
  verified: true,
  createdAt: '2026-04-09T10:00:00.000Z',
  incidentDate: '2026-03-27',
  incidentTime: '09:05',
  location: { latitude: 0, longitude: -180, label: 'Private address', contact: 'private@example.test' },
  userId: 'private-reporter',
  reviewedBy: 'private-reviewer',
  reviewedAt: '2026-04-09T11:00:00.000Z',
  phone: '555-123-4567',
  description: 'Private description',
  severity: 'LOW'
};
const hazard = {
  ...approved,
  reportId: 'hazard-one',
  reportType: 'HAZARD',
  category: 'Pothole',
  severity: 'HIGH',
  createdAt: cutoff,
  location: { latitude: -90, longitude: 180, label: 'Private address' }
};

function request(queryStringParameters, token = claims) {
  return {
    version: '2.0',
    routeKey: 'GET /reports/map',
    queryStringParameters,
    requestContext: { http: { method: 'GET' }, authorizer: { jwt: { claims: token } } }
  };
}

function setup(results, options = {}) {
  const send = mock.fn(async () => {
    assert.ok(results.length > 0, 'Unexpected database call');
    const result = results.shift();
    if (result instanceof Error) throw result;
    return result;
  });
  return {
    send,
    handler: createMapReportsHandler({ env, dynamo: { send }, clock: () => clock, ...options })
  };
}

const indexRow = ({ reportId, createdAt }) => ({ reportId, createdAt });
const keyFor = (report) => ({ ...indexRow(report), status: 'APPROVED' });
const batch = (items) => ({ Responses: { [env.REPORTS_TABLE]: items } });
const body = (response) => JSON.parse(response.body);
const commandAt = (send, index) => send.mock.calls[index].arguments[0];

test('requires verified and current Cognito access claims before reading DynamoDB', async () => {
  const { handler, send } = setup([]);
  for (const token of [
    null, { ...claims, token_use: 'id' }, { ...claims, iss: claims.iss + 'different' },
    { ...claims, client_id: 'another-client' }, { ...claims, exp: String(clock / 1000) },
    { ...claims, exp: '1e20' }, { ...claims, sub: 'bad\nsubject' }
  ]) {
    const response = await handler(request(undefined, token));
    assert.equal(response.statusCode, 401);
    assert.equal(response.headers['www-authenticate'], 'Bearer');
  }
  const withoutAuthorizer = request();
  delete withoutAuthorizer.requestContext.authorizer;
  withoutAuthorizer.headers = { authorization: 'Bearer fixture' };
  assert.equal((await handler(withoutAuthorizer)).statusCode, 401);
  assert.equal(send.mock.callCount(), 0);
});

test('rejects incompatible events, routes and unsafe or unexpected pagination input', async () => {
  const { handler, send } = setup([]);
  assert.equal((await handler({ ...request(), version: '1.0' })).statusCode, 400);
  assert.equal((await handler({ ...request(), routeKey: 'GET /reports/me' })).statusCode, 404);
  assert.equal((await handler({ ...request(), body: '{}' })).statusCode, 400);
  for (const params of [
    { status: 'PENDING' }, { limit: '0' }, { limit: '51' }, { limit: '1,2' },
    { limit: 20 }, { limit: '05' }, { cursor: '' }, { cursor: 'abc=' },
    { cursor: 'x'.repeat(257) }, { cursor: Buffer.from(JSON.stringify(['APPROVED', cutoff, 'fixture'])).toString('base64url') }
  ]) assert.equal((await handler(request(params))).statusCode, 400);
  assert.equal(send.mock.callCount(), 0);
});

test('queries only the approved index for the past seven days and strongly reads the base table in index order', async () => {
  const staleDate = { ...approved, reportId: 'too-old', createdAt: '2026-04-03T13:59:59.999Z' };
  const future = { ...approved, reportId: 'future', createdAt: '2026-04-10T14:00:00.001Z' };
  const { handler, send } = setup([
    { Items: [approved, hazard, staleDate, future].map(indexRow) },
    batch([hazard, approved])
  ]);
  const response = await handler(request());
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['cache-control'], 'no-store');
  const query = commandAt(send, 0);
  assert.ok(query instanceof QueryCommand);
  assert.deepEqual(query.input, {
    TableName: env.REPORTS_TABLE,
    IndexName: 'StatusCreatedAtIndex',
    KeyConditionExpression: '#status = :approved AND #createdAt BETWEEN :from AND :through',
    ExpressionAttributeNames: { '#status': 'status', '#createdAt': 'createdAt', '#reportId': 'reportId' },
    ExpressionAttributeValues: { ':approved': 'APPROVED', ':from': cutoff, ':through': '2026-04-10T14:00:00.000Z' },
    ProjectionExpression: '#reportId, #createdAt',
    Select: 'SPECIFIC_ATTRIBUTES',
    ScanIndexForward: false,
    Limit: 20,
    ExclusiveStartKey: undefined
  });

  const read = commandAt(send, 1);
  assert.ok(read instanceof BatchGetCommand);
  assert.deepEqual(read.input.RequestItems[env.REPORTS_TABLE].Keys, [
    { reportId: approved.reportId }, { reportId: hazard.reportId }
  ]);
  assert.equal(read.input.RequestItems[env.REPORTS_TABLE].ConsistentRead, true);
  assert.deepEqual(body(response), {
    reports: [
      {
        reportId: approved.reportId, reportType: 'ACCIDENT', category: 'Vehicle Collision',
        location: { latitude: 0, longitude: -180 }, incidentDate: '2026-03-27', incidentTime: '09:05'
      },
      {
        reportId: hazard.reportId, reportType: 'HAZARD', category: 'Pothole',
        location: { latitude: -90, longitude: 180 }, incidentDate: '2026-03-27',
        incidentTime: '09:05', severity: 'HIGH'
      }
    ],
    nextCursor: null
  });
  assert.doesNotMatch(response.body, /private|description|reviewed|userId|createdAt|verified|status|555-123/iu);
});

test('omits stale, deleted, unverified and invalid reports using current base-table data', async () => {
  const invalid = [
    { status: 'REJECTED' }, { status: 'PENDING' }, { verified: false }, { verified: 'true' },
    { location: { latitude: 90.01, longitude: 0 } }, { location: { latitude: 0, longitude: 180.01 } },
    { location: { latitude: '0', longitude: 0 } }, { location: { latitude: Infinity, longitude: 0 } },
    { location: { latitude: 0 } }, { location: { label: 'Private address' } },
    { reportType: 'HAZARD', category: 'Vehicle Collision' }, { reportType: 'OTHER' },
    { category: 'Private report category' }, { incidentDate: '2026-02-30' }, { incidentTime: '24:00' }
  ].map((fields, index) => ({ ...approved, ...fields, reportId: 'invalid-' + index }));
  const deleted = { ...approved, reportId: 'deleted' };
  const changed = { ...approved, reportId: 'changed' };
  const updated = { ...changed, createdAt: '2026-04-10T11:00:00.000Z' };
  const legacy = { ...hazard, severity: 'Private unrecognized severity' };
  const { handler } = setup([
    { Items: [...invalid, deleted, changed, legacy].map(indexRow) },
    batch([...invalid, updated, legacy])
  ]);
  const { reports } = body(await handler(request()));
  assert.equal(reports.length, 1);
  assert.equal(reports[0].reportId, legacy.reportId);
  assert.equal(Object.hasOwn(reports[0], 'severity'), false);
});

test('continues after an empty filtered page and rejects altered, foreign or expired cursors', async () => {
  const { handler, send } = setup([
    { Items: [indexRow(approved)], LastEvaluatedKey: keyFor(approved) },
    batch([{ ...approved, status: 'PENDING' }]),
    { Items: [indexRow(hazard)] },
    batch([hazard])
  ]);
  const first = body(await handler(request({ limit: '1' })));
  assert.deepEqual(first.reports, []);
  assert.equal(typeof first.nextCursor, 'string');
  assert.equal(commandAt(send, 0).input.Limit, 1);
  assert.equal(Buffer.from(first.nextCursor, 'base64url').includes(approved.reportId), false);
  assert.equal(Buffer.from(first.nextCursor, 'base64url').includes(approved.createdAt), false);

  const second = body(await handler(request({ limit: '50', cursor: first.nextCursor })));
  assert.equal(second.reports[0].reportId, hazard.reportId);
  assert.equal(second.nextCursor, null);
  assert.equal(commandAt(send, 2).input.Limit, 50);
  assert.deepEqual(commandAt(send, 2).input.ExclusiveStartKey, keyFor(approved));

  const replacement = first.nextCursor[12] === 'A' ? 'B' : 'A';
  const altered = first.nextCursor.slice(0, 12) + replacement + first.nextCursor.slice(13);
  assert.equal((await handler(request({ cursor: altered }))).statusCode, 400);
  assert.equal(send.mock.callCount(), 4);

  const foreign = setup([], { env: { ...env, MAP_REPORTS_CURSOR_KEY: Buffer.alloc(32, 11).toString('base64url') } });
  assert.equal((await foreign.handler(request({ cursor: first.nextCursor }))).statusCode, 400);
  assert.equal(foreign.send.mock.callCount(), 0);

  const later = clock + 7 * 24 * 60 * 60 * 1000;
  const expired = setup([], { clock: () => later });
  assert.equal((await expired.handler(request({ cursor: first.nextCursor }, {
    ...claims, exp: later / 1000 + 3600
  }))).statusCode, 400);
  assert.equal(expired.send.mock.callCount(), 0);
});

test('retries only unprocessed keys and returns a retryable error if approval cannot be confirmed', async () => {
  const missing = { UnprocessedKeys: { [env.REPORTS_TABLE]: { Keys: [{ reportId: hazard.reportId }] } } };
  const pending = { ...batch([approved]), ...missing };
  const recovery = setup([{ Items: [indexRow(approved), indexRow(hazard)] }, pending, batch([hazard])]);
  const response = await recovery.handler(request());
  const firstRead = commandAt(recovery.send, 1).input.RequestItems[env.REPORTS_TABLE];
  const secondRead = commandAt(recovery.send, 2).input.RequestItems[env.REPORTS_TABLE];
  assert.deepEqual(secondRead, { ...firstRead, Keys: [{ reportId: hazard.reportId }] });
  assert.equal(body(response).reports.length, 2);

  const failed = setup([{ Items: [indexRow(approved), indexRow(hazard)] }, pending, missing, missing]);
  const unavailable = await failed.handler(request());
  assert.equal(unavailable.statusCode, 503);
  assert.deepEqual(body(unavailable), { message: 'The map reports are temporarily unavailable. Try again.' });
  assert.equal(failed.send.mock.callCount(), 4);
});

test('fails closed on bad configuration, a storage error, or an unexpected continuation key', async () => {
  const missing = setup([], { env: { ...env, MAP_REPORTS_CURSOR_KEY: 'bad-key' } });
  assert.equal((await missing.handler(request())).statusCode, 500);
  assert.equal(missing.send.mock.callCount(), 0);

  const storage = setup([new Error('Internal private details')]);
  const response = await storage.handler(request());
  assert.equal(response.statusCode, 500);
  assert.doesNotMatch(response.body, /private/i);

  const badKey = setup([{ Items: [], LastEvaluatedKey: { ...keyFor(approved), status: 'PENDING' } }]);
  assert.equal((await badKey.handler(request())).statusCode, 500);
});

test('keeps the deployment policy aligned with the index and base-table projections', async () => {
  const markdown = await readFile(new URL('./MAP-REPORTS.md', import.meta.url), 'utf8');
  const block = /^\x60{3}json\r?\n(\{\r?\n\s*"Version":[\s\S]+?)\r?\n\x60{3}/m.exec(markdown);
  assert.ok(block, 'Expected the IAM execution policy in the deployment guide');
  const policy = JSON.parse(block[1]);
  const { handler, send } = setup([{ Items: [indexRow(approved)] }, batch([approved])]);
  assert.equal((await handler(request())).statusCode, 200);
  const [query, batchRead, log] = policy.Statement;
  assert.equal(policy.Statement.length, 3);
  assert.equal(query.Action, 'dynamodb:Query');
  assert.match(query.Resource, /:table\/SafeRoad-Reports\/index\/StatusCreatedAtIndex$/);
  assert.deepEqual(query.Condition['ForAllValues:StringEquals']['dynamodb:LeadingKeys'], ['APPROVED']);
  assert.equal(query.Condition.StringEquals['dynamodb:Select'], 'SPECIFIC_ATTRIBUTES');
  assert.deepEqual(query.Condition['ForAllValues:StringEquals']['dynamodb:Attributes'].sort(),
    Object.values(commandAt(send, 0).input.ExpressionAttributeNames).sort());

  assert.equal(batchRead.Action, 'dynamodb:BatchGetItem');
  assert.match(batchRead.Resource, /:table\/SafeRoad-Reports$/);
  assert.equal(batchRead.Condition.StringEquals['dynamodb:Select'], 'SPECIFIC_ATTRIBUTES');
  const projection = commandAt(send, 1).input.RequestItems[env.REPORTS_TABLE];
  assert.deepEqual(batchRead.Condition['ForAllValues:StringEquals']['dynamodb:Attributes'].sort(),
    [...new Set(projection.ProjectionExpression.split(', ').map((path) =>
      projection.ExpressionAttributeNames[path.split('.')[0]]))].sort());
  assert.deepEqual(projection.ProjectionExpression.split(', ').filter((path) => path.startsWith('#location')),
    ['#location.#latitude', '#location.#longitude']);
  assert.deepEqual(log.Action, ['logs:CreateLogStream', 'logs:PutLogEvents']);
});
