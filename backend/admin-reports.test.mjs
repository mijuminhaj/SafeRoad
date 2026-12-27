import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { createAdminReportsHandler } from './admin-reports.mjs';

const env = {
  AWS_REGION: 'us-east-1',
  REPORTS_TABLE: 'fixture-reports',
  COGNITO_USER_POOL_ID: 'us-east-1_fixture',
  COGNITO_APP_CLIENT_ID: 'fixture-client'
};
const claims = {
  token_use: 'access',
  iss: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_fixture',
  client_id: env.COGNITO_APP_CLIENT_ID,
  sub: 'fixture-reviewer',
  exp: String(Math.floor(Date.now() / 1000) + 3600),
  'cognito:groups': '[Users Admins]'
};
const createdAt = '2026-12-01T13:12:11.123Z';
const reportId = 'a0f23c74-7e44-43bb-8e17-96377c404ec0';
const pendingReport = {
  reportId,
  status: 'PENDING',
  verified: false,
  createdAt,
  reportType: 'HAZARD',
  category: 'Pothole',
  severity: 'HIGH',
  incidentDate: '2026-11-30',
  incidentTime: '22:17',
  description: 'Two lanes blocked on 2026-12-01.\nEmail qa+fixture@example.test or call +1 (202) 555-0123 ext. 44.',
  location: {
    label: 'Main Street, near Exit 7. Call 020 7946 0958',
    latitude: 0,
    longitude: -180,
    phone: '+12025550123',
    accountId: 'fixture-owner'
  },
  userId: 'fixture-owner',
  email: 'fixture-private@example.test',
  emergencyContact: '+12025550123'
};

function event(method = 'GET', { jwtClaims = claims, ...overrides } = {}) {
  return {
    version: '2.0',
    routeKey: method === 'GET' ? 'GET /admin/reports' : 'PATCH /admin/reports/{reportId}',
    requestContext: { http: { method }, authorizer: { jwt: { claims: jwtClaims } } },
    ...(method === 'PATCH' && {
      headers: { 'content-type': 'application/json; charset=utf-8' },
      pathParameters: { reportId },
      body: JSON.stringify({ status: 'APPROVED' })
    }),
    ...overrides
  };
}

const unexpectedDynamo = {
  async send() { assert.fail('Rejected requests must never reach DynamoDB'); }
};
const rejectInvalid = createAdminReportsHandler({ env, dynamo: unexpectedDynamo });
const cursorFor = (...parts) => Buffer.from(JSON.stringify(parts)).toString('base64url');

test('authenticates both routes before evaluating group membership or reaching DynamoDB', async () => {
  for (const method of ['GET', 'PATCH']) {
    for (const invalidClaims of [
      null, { ...claims, token_use: 'id' }, { ...claims, iss: 'https://wrong.example.test' },
      { ...claims, client_id: 'wrong-client' }, { ...claims, sub: 'invalid subject' },
      { ...claims, sub: 42 }, { ...claims, exp: undefined }, { ...claims, exp: 'abc' },
      { ...claims, exp: String(Math.floor(Date.now() / 1000)) }
    ]) {
      const response = await rejectInvalid(event(method, {
        jwtClaims: invalidClaims,
        headers: { authorization: 'Bearer fixture-untrusted', 'cognito:groups': 'Admins' }
      }));
      assert.equal(response.statusCode, 401);
      assert.equal(response.headers['www-authenticate'], 'Bearer');
      assert.deepEqual(JSON.parse(response.body), { message: 'Unauthorized.' });
    }
    for (const groups of [
      undefined, [], ['Users'], ['SuperAdmins'], ['admins'], ['Admin'], ['Admins', 1], ['Admins '],
      '[Users SuperAdmins]', '[admins]', '[[Admins]]', '[Users,Admins]', '[Admins, Users]',
      'Admins', '["Admins"]', '[Users  Admins]', '[Users\tAdmins]'
    ]) {
      const response = await rejectInvalid(event(method, { jwtClaims: { ...claims, 'cognito:groups': groups } }));
      assert.equal(response.statusCode, 403);
    }
  }
});

test('accepts an exact Admins group in authorizer arrays and bracketed group claims', async () => {
  const handler = createAdminReportsHandler({ env, dynamo: { async send() { return {}; } } });
  for (const groups of [['Users', 'Admins'], '[Admins]', '[Users Admins]', '[Admins Ops,Team]']) {
    const response = await handler(event('GET', { jwtClaims: { ...claims, 'cognito:groups': groups } }));
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.deepEqual(JSON.parse(response.body), { reports: [], nextCursor: null });
  }
});

test('queries the status index newest first with the full continuation key and a private projection', async () => {
  let calls = 0;
  const handler = createAdminReportsHandler({
    env,
    dynamo: {
      async send(command) {
        assert.ok(command instanceof QueryCommand);
        const { input } = command;
        assert.equal(input.TableName, env.REPORTS_TABLE);
        assert.equal(input.IndexName, 'StatusCreatedAtIndex');
        assert.equal(input.KeyConditionExpression, '#status = :status');
        assert.equal(input.ScanIndexForward, false);
        assert.equal(input.Select, 'SPECIFIC_ATTRIBUTES');
        assert.deepEqual(Object.values(input.ExpressionAttributeNames).sort(), [
          'category', 'createdAt', 'description', 'incidentDate', 'incidentTime', 'label',
          'latitude', 'location', 'longitude', 'photo', 'reportId', 'reportType', 'reviewedAt', 'severity', 'status', 'verified'
        ]);
        const paths = input.ProjectionExpression.split(', ');
        assert.deepEqual(paths.filter((path) => path.startsWith('#location')), [
          '#location.#label', '#location.#latitude', '#location.#longitude'
        ]);
        assert.ok(paths.includes('#description'));
        assert.deepEqual(input.ExpressionAttributeValues, { ':status': 'APPROVED' });
        assert.equal(input.Limit, 1);
        const key = { reportId, createdAt, status: 'APPROVED' };
        if (++calls === 1) {
          assert.equal(input.ExclusiveStartKey, undefined);
          return {
            Items: [{
              ...pendingReport,
              status: 'APPROVED',
              verified: true,
              reviewedAt: createdAt,
              reviewedBy: 'fixture-reviewer'
            }],
            LastEvaluatedKey: key
          };
        }
        assert.deepEqual(input.ExclusiveStartKey, key);
        return { Items: [] };
      }
    }
  });

  const first = await handler(event('GET', { queryStringParameters: { status: 'APPROVED', limit: '1' } }));
  assert.equal(first.statusCode, 200);
  const { reports, nextCursor } = JSON.parse(first.body);
  assert.deepEqual(reports, [{
    reportId, reportType: 'HAZARD', category: 'Pothole',
    incidentDate: '2026-11-30', incidentTime: '22:17', severity: 'HIGH',
    status: 'APPROVED', verified: true, createdAt, reviewedAt: createdAt,
    location: { label: 'Main Street, near Exit 7. Call [phone redacted]', latitude: 0, longitude: -180 },
    description: 'Two lanes blocked on 2026-12-01.\nEmail [email redacted] or call [phone redacted].'
  }]);
  assert.equal(nextCursor, cursorFor('APPROVED', createdAt, reportId));
  const second = await handler(event('GET', {
    queryStringParameters: { status: 'APPROVED', limit: '1', cursor: nextCursor }
  }));
  assert.deepEqual(JSON.parse(second.body), { reports: [], nextCursor: null });
  assert.equal(calls, 2);
});

test('returns label-only and coordinate-only reports and tolerates missing legacy details', async () => {
  const handler = createAdminReportsHandler({
    env,
    dynamo: {
      async send() {
        return { Items: [
          { reportId: 'label', status: 'PENDING', location: { label: 'Route 9' },
            description: '<img src=x onerror=alert(1)>\nAvoid the left lane.' },
          { reportId: 'coordinates', status: 'PENDING', location: { latitude: 90, longitude: 0 } },
          { reportId: 'legacy', status: 'PENDING', location: { latitude: 35, longitude: 181, email: 'private@example.test' },
            description: { accountId: 'fixture-owner' } }
        ] };
      }
    }
  });
  const response = await handler(event());
  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body).reports, [
    { reportId: 'label', status: 'PENDING', location: { label: 'Route 9' },
      description: '<img src=x onerror=alert(1)>\nAvoid the left lane.' },
    { reportId: 'coordinates', status: 'PENDING', location: { latitude: 90, longitude: 0 } },
    { reportId: 'legacy', status: 'PENDING' }
  ]);
});

test('the documented IAM rule permits exactly the top-level attributes in the admin projection', async () => {
  const guide = await readFile(new URL('./ADMIN-REPORTS.md', import.meta.url), 'utf8');
  const [, policyJson] = /^ *\x60{3}json\r?\n(\{\r?\n\s*"Version":[\s\S]+?)\r?\n\x60{3}/m.exec(guide);
  const { Statement: statements } = JSON.parse(policyJson);
  const query = statements.find(({ Sid }) => Sid === 'QueryModerationIndex');
  assert.equal(query.Resource, 'arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Reports/index/StatusCreatedAtIndex');
  assert.equal(query.Action, 'dynamodb:Query');

  const handler = createAdminReportsHandler({
    env,
    dynamo: {
      async send({ input }) {
        const topLevelAliases = input.ProjectionExpression.split(', ').map((path) => path.split('.')[0]);
        const attributes = [...new Set(topLevelAliases.map((alias) => input.ExpressionAttributeNames[alias]))].sort();
        assert.deepEqual(attributes, [...query.Condition['ForAllValues:StringEquals']['dynamodb:Attributes']].sort());
        assert.equal(input.Select, query.Condition.StringEquals['dynamodb:Select']);
        return {};
      }
    }
  });
  assert.equal((await handler(event())).statusCode, 200);
});

test('defaults to pending and handles rejected or empty nonterminal pages', async () => {
  const partitions = [];
  const handler = createAdminReportsHandler({
    env,
    dynamo: {
      async send({ input }) {
        const status = input.ExpressionAttributeValues[':status'];
        partitions.push(status);
        assert.equal(input.Limit, 20);
        return { Items: [], LastEvaluatedKey: { status, reportId, createdAt } };
      }
    }
  });
  for (const status of [undefined, 'REJECTED']) {
    const response = await handler(event('GET', { queryStringParameters: status && { status } }));
    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), {
      reports: [], nextCursor: cursorFor(status ?? 'PENDING', createdAt, reportId)
    });
  }
  assert.deepEqual(partitions, ['PENDING', 'REJECTED']);
});

test('rejects unknown filters, invalid limits and malformed or cross-status cursors', async () => {
  for (const queryStringParameters of [
    { ownerId: 'fixture-owner' }, { status: 'pending' }, { status: 'ALL' }, { status: '' },
    { status: 'PENDING,APPROVED' }, { limit: '0' }, { limit: '51' }, { limit: '01' },
    { limit: '1.5' }, { limit: 20 }, { cursor: 'word with spaces' }, { cursor: '' },
    { cursor: 'x'.repeat(257) }, { cursor: cursorFor('APPROVED', createdAt, reportId) },
    { cursor: cursorFor('PENDING', '2026-02-31T13:12:11.123Z', reportId) },
    { cursor: cursorFor('PENDING', createdAt, 'unsafe/id') },
    { cursor: cursorFor('PENDING', createdAt, reportId, 'extra') }
  ]) {
    assert.equal((await rejectInvalid(event('GET', { queryStringParameters }))).statusCode, 400);
  }
  assert.equal((await rejectInvalid(event('GET', { body: '{}' }))).statusCode, 400);
});

function createModerationMock() {
  const items = new Map([[reportId, { ...pendingReport }], ['SECOND-REPORT', {
    ...pendingReport, reportId: 'SECOND-REPORT'
  }]]);
  const handler = createAdminReportsHandler({
    env,
    dynamo: {
      async send(command) {
        assert.ok(command instanceof UpdateCommand);
        const { input } = command;
        assert.equal(input.TableName, env.REPORTS_TABLE);
        assert.equal(input.ConditionExpression, '#status = :pending');
        assert.equal(input.UpdateExpression,
          'SET #status = :status, verified = :verified, reviewedBy = :reviewer, reviewedAt = :reviewedAt');
        assert.deepEqual(input.ExpressionAttributeNames, { '#status': 'status' });
        assert.equal(input.ReturnValues, 'NONE');
        assert.equal(input.ReturnValuesOnConditionCheckFailure, 'NONE');
        const item = items.get(input.Key.reportId);
        const values = input.ExpressionAttributeValues;
        assert.equal(values[':pending'], 'PENDING');
        if (item?.status !== values[':pending']) {
          const error = new Error('Fixture condition failed');
          error.name = 'ConditionalCheckFailedException';
          throw error;
        }
        Object.assign(item, {
          status: values[':status'],
          verified: values[':verified'],
          reviewedBy: values[':reviewer'],
          reviewedAt: values[':reviewedAt']
        });
        return {};
      }
    }
  });
  return { handler, items };
}

test('approves and rejects pending reports, deriving the decision metadata server-side', async () => {
  const { handler, items } = createModerationMock();
  const started = Date.now();
  const approval = await handler(event('PATCH'));
  const rejection = await handler(event('PATCH', {
    pathParameters: { reportId: 'SECOND-REPORT' },
    jwtClaims: { ...claims, sub: 'second-reviewer' },
    isBase64Encoded: true,
    body: Buffer.from('{"status":"REJECTED"}').toString('base64')
  }));
  for (const [response, id, status, reviewer] of [
    [approval, reportId, 'APPROVED', 'fixture-reviewer'],
    [rejection, 'SECOND-REPORT', 'REJECTED', 'second-reviewer']
  ]) {
    assert.equal(response.statusCode, 200);
    const report = items.get(id);
    assert.equal(report.reviewedBy, reviewer);
    assert.equal(report.status, status);
    assert.equal(report.verified, status === 'APPROVED');
    assert.equal(report.createdAt, createdAt);
    const timestamp = Date.parse(report.reviewedAt);
    assert.ok(timestamp >= started && timestamp <= Date.now());
    assert.deepEqual(JSON.parse(response.body), {
      report: { reportId: id, status, verified: report.verified, reviewedAt: report.reviewedAt }
    });
  }
});

test('atomically rejects concurrent, repeated and missing-report decisions without changing audit fields', async () => {
  const { handler, items } = createModerationMock();
  const [first, competing] = await Promise.all([
    handler(event('PATCH')),
    handler(event('PATCH', {
      body: '{"status":"REJECTED"}',
      jwtClaims: { ...claims, sub: 'competing-reviewer' }
    }))
  ]);
  assert.equal(first.statusCode, 200);
  assert.equal(competing.statusCode, 409);
  const reviewed = structuredClone(items.get(reportId));
  assert.equal(reviewed.reviewedBy, 'fixture-reviewer');
  assert.equal((await handler(event('PATCH'))).statusCode, 409);
  assert.equal((await handler(event('PATCH', { pathParameters: { reportId: 'MISSING-REPORT' } }))).statusCode, 409);
  assert.deepEqual(items.get(reportId), reviewed);
  assert.equal(items.has('MISSING-REPORT'), false);
});

test('rejects invalid decision bodies, server-controlled fields and unsupported request inputs', async () => {
  for (const [overrides, statusCode] of [
    [{ pathParameters: undefined }, 400],
    [{ pathParameters: { reportId: 'bad/id' } }, 400],
    [{ pathParameters: { reportId: 'a'.repeat(129) } }, 400],
    [{ queryStringParameters: { status: 'APPROVED' } }, 400],
    [{ headers: { 'content-type': 'text/plain' } }, 415],
    [{ headers: {} }, 415],
    [{ body: ' '.repeat(1025) }, 413],
    [{ body: 'é'.repeat(513) }, 413],
    [{ isBase64Encoded: true, body: 'not base64' }, 400],
    [{ isBase64Encoded: true, body: '/w==' }, 400],
    ...[undefined, '', '{', '{}', 'null', '[]', '{"status":"PENDING"}', '{"status":"approved"}',
      '{"status":1}', '{"status":"APPROVED","verified":true}', '{"status":"APPROVED","reviewedBy":"fake"}',
      '{"status":"REJECTED","reviewedAt":"fake"}', '{"status":"APPROVED","reportId":"other"}',
      '{"status":"APPROVED","__proto__":{}}'].map((body) => [{ body }, 400])
  ]) {
    assert.equal((await rejectInvalid(event('PATCH', overrides))).statusCode, statusCode);
  }
});

test('fails closed on invalid configuration, routing or storage failures', async () => {
  assert.equal((await rejectInvalid(event('GET', { version: '1.0' }))).statusCode, 400);
  assert.equal((await rejectInvalid(event('GET', { routeKey: 'GET /reports/me' }))).statusCode, 404);
  assert.equal((await rejectInvalid(event('GET', {
    routeKey: 'PATCH /admin/reports/{reportId}'
  }))).statusCode, 404);

  const brokenConfig = createAdminReportsHandler({ env: { ...env, REPORTS_TABLE: '' }, dynamo: unexpectedDynamo });
  assert.equal((await brokenConfig(event())).statusCode, 500);
  const unavailable = createAdminReportsHandler({
    env, dynamo: { async send() { throw new Error('fixture-private-error'); } }
  });
  for (const method of ['GET', 'PATCH']) {
    const response = await unavailable(event(method));
    assert.equal(response.statusCode, 500);
    assert.deepEqual(JSON.parse(response.body), { message: 'Unable to process the moderation request.' });
  }

  const foreignIndexKey = createAdminReportsHandler({
    env, dynamo: { async send() { return { LastEvaluatedKey: { status: 'APPROVED', reportId, createdAt } }; } }
  });
  assert.equal((await foreignIndexKey(event())).statusCode, 500);
});
