import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { DeleteObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { createReportsHandler } from './reports.mjs';

const env = {
  AWS_REGION: 'us-east-1',
  REPORTS_TABLE: 'Test-Reports',
  COGNITO_USER_POOL_ID: 'us-east-1_TestPool',
  COGNITO_APP_CLIENT_ID: 'test-app-client'
};

const claims = {
  token_use: 'access',
  iss: 'https://cognito-idp.us-east-1.amazonaws.com/' + env.COGNITO_USER_POOL_ID,
  client_id: env.COGNITO_APP_CLIENT_ID,
  sub: 'test-user-one',
  exp: String(Math.floor(Date.now() / 1000) + 3600)
};

const accident = {
  reportType: 'ACCIDENT',
  category: 'Vehicle Collision',
  location: { label: 'Main Street', latitude: 12.5, longitude: 77.6 },
  incidentDate: '2024-02-29',
  incidentTime: '09:05',
  description: 'Two vehicles collided.'
};

const hazard = {
  ...accident,
  reportType: 'HAZARD',
  category: 'Pothole',
  location: { latitude: -90, longitude: 180 },
  severity: 'HIGH'
};

function event(method = 'POST', body = JSON.stringify(accident), queryStringParameters, token = claims) {
  return {
    version: '2.0',
    routeKey: method === 'POST' ? 'POST /reports' : 'GET /reports/me',
    requestContext: { http: { method }, authorizer: { jwt: { claims: token } } },
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body,
    queryStringParameters
  };
}

function setup(implementation, config = env) {
  const send = mock.fn(implementation);
  return { send, handler: createReportsHandler({ env: config, dynamo: { send } }) };
}

const bodyOf = (response) => JSON.parse(response.body);
const encodedCursor = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

test('creates a pending accident with a server-generated ID, verified owner, and sanitized text', async () => {
  const { handler, send } = setup();
  const request = event('POST', JSON.stringify({
    ...accident,
    category: '  Vehicle Collision ',
    location: { ...accident.location, label: '  Cafe\u0301 Road ' },
    description: '  Stopped traffic.\r\nUse another road.  '
  }));

  const response = await handler(request);
  assert.equal(response.statusCode, 201);
  assert.equal(response.headers['cache-control'], 'no-store');
  const report = bodyOf(response).report;
  assert.match(report.reportId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(new Date(report.createdAt).toISOString(), report.createdAt);
  assert.deepEqual(report, {
    ...accident,
    category: 'Vehicle Collision',
    location: { ...accident.location, label: 'Café Road' },
    description: 'Stopped traffic.\nUse another road.',
    reportId: report.reportId,
    createdAt: report.createdAt,
    status: 'PENDING',
    verified: false
  });

  assert.equal(send.mock.callCount(), 1);
  const [command] = send.mock.calls[0].arguments;
  assert.ok(command instanceof PutCommand);
  assert.deepEqual(command.input, {
    TableName: env.REPORTS_TABLE,
    Item: { ...report, userId: claims.sub },
    ConditionExpression: 'attribute_not_exists(reportId)'
  });
});

test('supports hazards, both location input modes, and API Gateway base64 bodies', async () => {
  const { handler, send } = setup();
  const response = await handler({
    ...event('POST', Buffer.from(JSON.stringify(hazard)).toString('base64')),
    isBase64Encoded: true
  });
  assert.equal(response.statusCode, 201);
  assert.deepEqual(bodyOf(response).report.location, hazard.location);
  assert.equal(bodyOf(response).report.severity, 'HIGH');

  const textOnly = await handler(event('POST', JSON.stringify({ ...accident, location: { label: 'Main Street' } })));
  assert.equal(textOnly.statusCode, 201);
  assert.deepEqual(bodyOf(textOnly).report.location, { label: 'Main Street' });
  const ids = send.mock.calls.map(({ arguments: [command] }) => command.input.Item.reportId);
  assert.notEqual(ids[0], ids[1]);
});

test('rejects unauthenticated, expired, ID-token, and mismatched claims before using DynamoDB', async () => {
  const { handler, send } = setup();
  const invalidTokens = [
    null,
    { ...claims, token_use: 'id' },
    { ...claims, iss: claims.iss + '/other' },
    { ...claims, client_id: 'different', aud: claims.client_id },
    { ...claims, sub: ' user' },
    { ...claims, sub: 100 },
    { ...claims, exp: undefined },
    { ...claims, exp: true },
    { ...claims, exp: '1e20' },
    { ...claims, exp: String(Math.floor(Date.now() / 1000) - 1) }
  ];
  for (const token of invalidTokens) {
    const response = await handler(event('GET', undefined, undefined, token));
    assert.equal(response.statusCode, 401);
    assert.equal(response.headers['www-authenticate'], 'Bearer');
  }
  const headersOnly = event('POST');
  delete headersOnly.requestContext.authorizer;
  headersOnly.headers.authorization = 'Bearer fixture';
  assert.equal((await handler(headersOnly)).statusCode, 401);
  assert.equal(send.mock.callCount(), 0);
});

test('rejects invalid reports, client-managed metadata, and photo fields without writing', async () => {
  const { handler, send } = setup();
  const invalid = [
    null, [], {},
    { ...accident, reportType: 'constructor' },
    { ...accident, reportType: 'accident' },
    { ...accident, category: 'Pothole' },
    { ...hazard, severity: undefined },
    { ...hazard, severity: 'EXTREME' },
    { ...accident, severity: 'LOW' },
    { ...accident, location: {} },
    { ...accident, location: 'Main Street' },
    { ...accident, location: { label: 'One\nTwo' } },
    { ...accident, location: { label: 'Main Street', status: 'APPROVED' } },
    { ...accident, location: { label: 'Main Street', latitude: 12 } },
    { ...hazard, location: { label: 'Main Street', longitude: 0 } },
    { ...hazard, location: { label: 'Main Street', latitude: 0, longitude: 181 } },
    { ...accident, location: { latitude: '12', longitude: 77 } },
    { ...accident, location: { latitude: 90.1, longitude: 0 } },
    { ...accident, location: { latitude: 0, longitude: -180.1 } },
    { ...accident, incidentDate: '2025-02-29' },
    { ...accident, incidentDate: '2024-04-31' },
    { ...accident, incidentDate: '0000-01-01' },
    { ...accident, incidentTime: '24:00' },
    { ...accident, incidentTime: '10:60' },
    { ...accident, description: '   ' },
    { ...accident, description: 'unsafe\u0000text' },
    { ...accident, description: 'unsafe\u202etext' },
    { ...accident, description: 'x'.repeat(2001) }
  ];
  for (const field of ['userId', 'reportId', 'verified', 'status', 'createdAt', 'updatedAt', 'reviewedBy', 'reviewedAt', 'photo', 'photoUrl', '__proto__']) {
    invalid.push({ ...accident, [field]: true });
  }
  for (const payload of invalid) {
    assert.equal((await handler(event('POST', JSON.stringify(payload)))).statusCode, 400);
  }
  const overflowingCoordinates = JSON.stringify({ ...accident, location: { latitude: 0, longitude: 0 } })
    .replace('"longitude":0', '"longitude":1e309');
  assert.equal((await handler(event('POST', overflowingCoordinates))).statusCode, 400);
  assert.equal((await handler(event('POST', '{'))).statusCode, 400);
  assert.equal((await handler(event('POST', undefined, { userId: 'other-user' }))).statusCode, 400);
  assert.equal((await handler(event('POST', 'é'.repeat(8193)))).statusCode, 413);
  assert.equal((await handler({ ...event('POST', 'a'.repeat(22000)), isBase64Encoded: true })).statusCode, 413);
  assert.equal((await handler({ ...event('POST', 'YQ==!!'), isBase64Encoded: true })).statusCode, 400);
  assert.equal((await handler({ ...event('POST', '/w=='), isBase64Encoded: true })).statusCode, 400);
  assert.equal((await handler({ ...event('POST'), headers: { 'content-type': 'multipart/form-data' } })).statusCode, 415);
  assert.equal(send.mock.callCount(), 0);
});

test('queries only the caller index partition and continues with the full DynamoDB key', async () => {
  const first = {
    ...accident,
    userId: claims.sub,
    reportId: 'legacy-report-id',
    createdAt: '2025-01-02T00:00:00Z',
    status: 'PENDING',
    verified: false,
    reviewedBy: 'private-reviewer'
  };
  const firstKey = { reportId: first.reportId, createdAt: first.createdAt, userId: claims.sub };
  const second = {
    ...hazard,
    userId: claims.sub,
    reportId: 'report-at-the-same-time',
    createdAt: first.createdAt,
    status: 'REJECTED',
    verified: false
  };
  const foreign = { ...first, userId: 'other-user', description: 'private to another account' };
  const { handler, send } = setup(async ({ input }) => input.ExclusiveStartKey
    ? { Items: [second] }
    : { Items: [{ ...first, location: { ...first.location, internalNote: 'private' } }, foreign], LastEvaluatedKey: firstKey });

  const firstPage = await handler(event('GET', undefined, { limit: '2' }));
  assert.equal(firstPage.statusCode, 200);
  const data = bodyOf(firstPage);
  assert.equal(data.reports.length, 1);
  assert.deepEqual(data.reports[0].location, accident.location);
  assert.equal(data.reports[0].reportId, first.reportId);
  assert.equal(data.reports[0].userId, undefined);
  assert.equal(data.reports[0].reviewedBy, undefined);
  assert.ok(data.nextCursor);
  const [firstCommand] = send.mock.calls[0].arguments;
  assert.ok(firstCommand instanceof QueryCommand);
  assert.deepEqual(firstCommand.input, {
    TableName: env.REPORTS_TABLE,
    IndexName: 'UserCreatedAtIndex',
    KeyConditionExpression: 'userId = :userId',
    ExpressionAttributeValues: { ':userId': claims.sub },
    ScanIndexForward: false,
    Limit: 2
  });

  const nextPage = await handler(event('GET', undefined, { limit: '2', cursor: data.nextCursor }));
  const next = bodyOf(nextPage);
  assert.equal(nextPage.statusCode, 200);
  assert.equal(next.nextCursor, null);
  assert.equal(next.reports[0].reportId, second.reportId);
  assert.deepEqual(send.mock.calls[1].arguments[0].input.ExclusiveStartKey, firstKey);
});

test('rejects foreign or malformed cursors and invalid limits before querying', async () => {
  const key = ['other-user', '2025-01-02T00:00:00.000Z', 'report-1'];
  const { handler, send } = setup();
  for (const query of [
    { userId: 'other-user' }, { limit: '0' }, { limit: '51' }, { limit: '1,2' }, { limit: '1.0' },
    { cursor: 'a!' }, { cursor: 'a'.repeat(8193) }, { cursor: encodedCursor(key) },
    { cursor: encodedCursor([claims.sub, key[1]]) }, { cursor: encodedCursor([claims.sub, key[1], {}]) },
    { cursor: encodedCursor([claims.sub, 'x'.repeat(1025), key[2]]) }
  ]) {
    assert.equal((await handler(event('GET', undefined, query))).statusCode, 400);
  }
  assert.equal(send.mock.callCount(), 0);
});

test('uses a default limit and refuses to disclose a foreign continuation key', async () => {
  const { handler, send } = setup();
  send.mock.mockImplementationOnce(async () => ({}));
  const empty = await handler(event('GET'));
  assert.deepEqual(bodyOf(empty), { reports: [], nextCursor: null });
  assert.equal(send.mock.calls[0].arguments[0].input.Limit, 20);

  send.mock.mockImplementationOnce(async () => ({
    Items: [accident],
    LastEvaluatedKey: { userId: 'other-user', createdAt: '2025-01-02T00:00:00Z', reportId: 'private' }
  }));
  const response = await handler(event('GET'));
  assert.equal(response.statusCode, 500);
  assert.deepEqual(bodyOf(response), { message: 'Unable to process the reports request.' });
});

test('retries ID collisions with fresh IDs and returns safe errors on DynamoDB failures', async () => {
  const collision = Object.assign(new Error('private details'), { name: 'ConditionalCheckFailedException' });
  const { handler, send } = setup();
  send.mock.mockImplementationOnce(async () => { throw collision; });
  const response = await handler(event('POST'));
  assert.equal(response.statusCode, 201);
  assert.equal(send.mock.callCount(), 2);
  assert.notEqual(send.mock.calls[0].arguments[0].input.Item.reportId, send.mock.calls[1].arguments[0].input.Item.reportId);

  const exhausted = setup(async () => { throw collision; });
  assert.equal((await exhausted.handler(event('POST'))).statusCode, 500);
  assert.equal(exhausted.send.mock.callCount(), 3);

  const failure = setup(async () => { throw new Error('private database detail'); });
  for (const method of ['POST', 'GET']) {
    const failed = await failure.handler(event(method));
    assert.equal(failed.statusCode, 500);
    assert.deepEqual(bodyOf(failed), { message: 'Unable to process the reports request.' });
  }
  assert.equal(failure.send.mock.callCount(), 2);
});

test('requires payload 2.0, complete configuration, and the exact method and route', async () => {
  const notConfigured = setup(undefined, { ...env, REPORTS_TABLE: undefined });
  assert.equal((await notConfigured.handler(event('GET'))).statusCode, 500);
  assert.equal(notConfigured.send.mock.callCount(), 0);

  const { handler, send } = setup();
  assert.equal((await handler({ ...event(), version: '1.0' })).statusCode, 400);
  assert.equal((await handler({ ...event('GET'), routeKey: 'GET /reports' })).statusCode, 404);
  assert.equal((await handler({ ...event('GET'), routeKey: 'POST /reports' })).statusCode, 404);
  assert.equal(send.mock.callCount(), 0);
});

test('stores only a re-encoded private JPEG and metadata for an uploaded photo', async () => {
  const png = await sharp({
    create: { width: 320, height: 180, channels: 3, background: '#4f46e5' }
  }).png().toBuffer();
  const photoEnv = { ...env, REPORT_PHOTOS_BUCKET: 'test-private-report-photos' };
  const dynamoSend = mock.fn(async () => ({}));
  const s3Send = mock.fn(async () => ({}));
  const s3 = { send: s3Send };
  const handler = createReportsHandler({
    env: photoEnv,
    dynamo: { send: dynamoSend },
    s3
  });

  const response = await handler(event('POST', JSON.stringify({
    ...accident,
    photo: { data: png.toString('base64') }
  })));
  assert.equal(response.statusCode, 201);
  const report = bodyOf(response).report;
  assert.equal(report.photo.contentType, 'image/jpeg');
  assert.equal(report.photo.width, 320);
  assert.equal(report.photo.height, 180);
  assert.ok(report.photo.sizeBytes <= 1024 * 1024);
  assert.equal(report.photo.objectKey, undefined);

  assert.equal(dynamoSend.mock.callCount(), 1);
  const put = dynamoSend.mock.calls[0].arguments[0];
  assert.ok(put instanceof PutCommand);
  assert.match(put.input.Item.photo.objectKey, /^reports\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/);
  assert.equal(put.input.Item.photo.contentType, 'image/jpeg');
  assert.equal(put.input.Item.photo.expiresAt,
    Math.floor((Date.parse(put.input.Item.createdAt) + 30 * 24 * 60 * 60 * 1000) / 1000));

  assert.equal(s3Send.mock.callCount(), 1);
  const upload = s3Send.mock.calls[0].arguments[0];
  assert.ok(upload instanceof PutObjectCommand);
  assert.equal(upload.input.Bucket, photoEnv.REPORT_PHOTOS_BUCKET);
  assert.equal(upload.input.ContentType, 'image/jpeg');
  assert.equal(upload.input.ServerSideEncryption, 'AES256');
  assert.equal(upload.input.CacheControl, 'private, no-store');
});

test('rejects invalid, oversized, or unsupported photo payloads before storage', async () => {
  const photoEnv = { ...env, REPORT_PHOTOS_BUCKET: 'test-private-report-photos' };
  const dynamoSend = mock.fn(async () => ({}));
  const s3Send = mock.fn(async () => ({}));
  const handler = createReportsHandler({
    env: photoEnv,
    dynamo: { send: dynamoSend },
    s3: { send: s3Send }
  });
  const gif = await sharp({
    create: { width: 20, height: 20, channels: 4, background: '#ffffff' }
  }).gif().toBuffer();

  for (const photo of [
    true,
    {},
    { data: 'not base64!' },
    { data: Buffer.alloc(1024 * 1024 + 1).toString('base64') },
    { data: gif.toString('base64') },
    { data: Buffer.from('not an image').toString('base64'), extra: true }
  ]) {
    assert.equal((await handler(event('POST', JSON.stringify({ ...accident, photo })))).statusCode, 400);
  }
  assert.equal(dynamoSend.mock.callCount(), 0);
  assert.equal(s3Send.mock.callCount(), 0);
});

test('retrieves a private photo only for its owner or an Admin', async () => {
  const photoEnv = { ...env, REPORT_PHOTOS_BUCKET: 'test-private-report-photos' };
  const now = Date.now();
  const reportId = '8864d515-3a13-4a08-aedd-516f34277da1';
  const photoId = '7a4f6cc3-14f2-4f36-ae1d-5c29b60f6c3d';
  const objectKey = `reports/${reportId}/${photoId}.jpg`;
  const expiresAt = Math.floor(now / 1000) + 86400;
  const item = {
    ...accident,
    reportId,
    userId: claims.sub,
    photo: {
      photoId,
      objectKey,
      contentType: 'image/jpeg',
      width: 320,
      height: 180,
      sizeBytes: 1234,
      uploadedAt: new Date().toISOString(),
      expiresAt
    }
  };
  const dynamoSend = mock.fn(async command => {
    assert.ok(command instanceof GetCommand);
    return { Item: item };
  });
  const s3Send = mock.fn(async command => {
    assert.ok(command instanceof HeadObjectCommand);
    return {};
  });
  let elapsed = 0;
  const presign = mock.fn(async () => 'https://private.example.test/report-photo');
  const handler = createReportsHandler({
    env: photoEnv,
    dynamo: { send: dynamoSend },
    s3: { send: s3Send },
    presign,
    clock: () => now + elapsed
  });
  const photoEvent = token => ({
    version: '2.0',
    routeKey: 'GET /reports/{reportId}/photo',
    requestContext: { http: { method: 'GET' }, authorizer: { jwt: { claims: token } } },
    headers: {},
    pathParameters: { reportId },
    queryStringParameters: {}
  });

  const owner = await handler(photoEvent(claims));
  assert.equal(owner.statusCode, 200);
  assert.equal(bodyOf(owner).photo.url, 'https://private.example.test/report-photo');
  assert.equal(bodyOf(owner).photo.objectKey, undefined);
  assert.equal(bodyOf(owner).photo.urlExpiresIn, 300);

  const admin = await handler(photoEvent({
    ...claims,
    sub: 'admin-user',
    'cognito:groups': '[Admins]'
  }));
  assert.equal(admin.statusCode, 200);

  const foreign = await handler(photoEvent({ ...claims, sub: 'other-user' }));
  assert.equal(foreign.statusCode, 404);
  const malformed = await handler(photoEvent({
    ...claims, sub: 'other-user', 'cognito:groups': ['Admins', null]
  }));
  assert.equal(malformed.statusCode, 404);

  item.photo.expiresAt = Math.floor(now / 1000) + 2;
  const nearExpiry = await handler(photoEvent(claims));
  assert.equal(nearExpiry.statusCode, 200);
  assert.equal(bodyOf(nearExpiry).photo.urlExpiresIn, 2);
  assert.deepEqual(presign.mock.calls.at(-1).arguments[2], {
    expiresIn: 2, signingDate: new Date(now)
  });

  const signed = presign.mock.callCount();
  s3Send.mock.mockImplementationOnce(async () => { elapsed = 2000; });
  assert.equal((await handler(photoEvent(claims))).statusCode, 410);
  assert.equal(presign.mock.callCount(), signed);

  item.photo.expiresAt = Math.floor(Date.now() / 1000) - 1;
  const expired = await handler(photoEvent(claims));
  assert.equal(expired.statusCode, 410);
});

test('cleans up an uploaded object when DynamoDB report creation fails', async () => {
  const png = await sharp({
    create: { width: 100, height: 100, channels: 3, background: '#ffffff' }
  }).png().toBuffer();
  const photoEnv = { ...env, REPORT_PHOTOS_BUCKET: 'test-private-report-photos' };
  const dynamoSend = mock.fn(async () => { throw new Error('private database failure'); });
  const s3Send = mock.fn(async () => ({}));
  const handler = createReportsHandler({
    env: photoEnv,
    dynamo: { send: dynamoSend },
    s3: { send: s3Send }
  });
  const response = await handler(event('POST', JSON.stringify({
    ...accident,
    photo: { data: png.toString('base64') }
  })));
  assert.equal(response.statusCode, 500);
  assert.equal(s3Send.mock.callCount(), 2);
  assert.ok(s3Send.mock.calls[0].arguments[0] instanceof PutObjectCommand);
  assert.ok(s3Send.mock.calls[1].arguments[0] instanceof DeleteObjectCommand);
});
