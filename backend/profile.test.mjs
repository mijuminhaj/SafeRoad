import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { createProfileHandler } from './profile.mjs';

const env = {
  AWS_REGION: 'us-east-1',
  USER_PROFILES_TABLE: 'Test-UserProfiles',
  COGNITO_USER_POOL_ID: 'us-east-1_TestPool',
  COGNITO_APP_CLIENT_ID: 'test-app-client'
};

const claims = {
  token_use: 'access',
  client_id: env.COGNITO_APP_CLIENT_ID,
  iss: 'https://cognito-idp.us-east-1.amazonaws.com/' + env.COGNITO_USER_POOL_ID,
  sub: 'f3199ec0-86f1-4cfb-8d0f-e61a0707ed7e'
};

const defaults = {
  nearbyAlertsEnabled: false,
  alertRadiusKm: 3,
  phone: null,
  emergencyContact: null
};

function event(method = 'GET', body, tokenClaims = claims) {
  return {
    version: '2.0',
    routeKey: method + ' /profile',
    requestContext: { http: { method }, authorizer: { jwt: { claims: tokenClaims } } },
    body
  };
}

function setup(implementation, config = env) {
  const send = mock.fn(implementation);
  return { send, handler: createProfileHandler({ env: config, dynamo: { send } }) };
}

test('GET uses the verified subject and returns only profile preferences', async () => {
  const { handler, send } = setup(async () => ({
    Item: { nearbyAlertsEnabled: true, roles: ['Admins'], email: 'private@example.test' }
  }));
  const request = event('GET', '{"userId":"body-subject"}');
  request.queryStringParameters = { userId: 'query-subject' };
  const response = await handler(request);

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.deepEqual(JSON.parse(response.body), { profile: { ...defaults, nearbyAlertsEnabled: true } });
  assert.equal(send.mock.callCount(), 1);
  const [command] = send.mock.calls[0].arguments;
  assert.ok(command instanceof GetCommand);
  assert.deepEqual(command.input, {
    TableName: env.USER_PROFILES_TABLE,
    Key: { userId: claims.sub },
    ConsistentRead: true
  });
});

test('GET initializes a missing profile with defaults without replacing a racing write', async () => {
  const { handler, send } = setup(async (command) => {
    if (command instanceof GetCommand) return {};
    return { Attributes: { ...defaults, alertRadiusKm: 12 } };
  });

  const response = await handler(event());
  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body), { profile: { ...defaults, alertRadiusKm: 12 } });
  assert.equal(send.mock.callCount(), 2);
  const [command] = send.mock.calls[1].arguments;
  assert.ok(command instanceof UpdateCommand);
  assert.deepEqual(command.input.Key, { userId: claims.sub });
  assert.equal(command.input.ReturnValues, 'ALL_NEW');
  for (const [field, value] of Object.entries(defaults)) {
    assert.ok(command.input.UpdateExpression.includes('#' + field + ' = if_not_exists('));
    assert.equal(command.input.ExpressionAttributeValues[':' + field], value);
  }
  assert.match(command.input.UpdateExpression, /#updatedAt = if_not_exists/);
});

test('PUT creates or atomically updates supplied preferences while preserving omitted values', async () => {
  const updates = { nearbyAlertsEnabled: true, phone: null, emergencyContact: '+12025550123' };
  const saved = { ...defaults, ...updates, alertRadiusKm: 9 };
  const { handler, send } = setup(async () => ({ Attributes: saved }));
  const response = await handler(event('PUT', JSON.stringify(updates)));

  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body), { profile: saved });
  assert.equal(send.mock.callCount(), 1);
  const [command] = send.mock.calls[0].arguments;
  assert.ok(command instanceof UpdateCommand);
  assert.equal(command.input.TableName, env.USER_PROFILES_TABLE);
  assert.deepEqual(command.input.Key, { userId: claims.sub });
  assert.equal(command.input.ConditionExpression, undefined);
  assert.equal(command.input.ReturnValues, 'ALL_NEW');
  assert.match(command.input.UpdateExpression, /SET #updatedAt = :updatedAt/);
  assert.ok(Number.isFinite(Date.parse(command.input.ExpressionAttributeValues[':updatedAt'])));
  for (const [field, value] of Object.entries(updates)) {
    assert.ok(command.input.UpdateExpression.includes('#' + field + ' = :' + field));
    assert.equal(command.input.ExpressionAttributeValues[':' + field], value);
  }
  assert.match(command.input.UpdateExpression, /#alertRadiusKm = if_not_exists/);
  assert.equal(command.input.ExpressionAttributeValues[':alertRadiusKm'], 3);
});

test('PUT accepts a base64-encoded API Gateway JSON body', async () => {
  const { handler } = setup(async () => ({ Attributes: { ...defaults, alertRadiusKm: 5 } }));
  const request = event('PUT', Buffer.from('{"alertRadiusKm":5}').toString('base64'));
  const response = await handler({ ...request, isBase64Encoded: true });

  assert.equal(response.statusCode, 200);
  assert.equal(JSON.parse(response.body).profile.alertRadiusKm, 5);
});

test('rejects missing, malformed, or mismatched authorizer claims before using DynamoDB', async () => {
  const { handler, send } = setup();
  const requests = [
    { ...event(), requestContext: { http: { method: 'GET' } }, headers: { authorization: 'Bearer placeholder' } },
    event('GET', undefined, { ...claims, token_use: 'id' }),
    event('GET', undefined, { ...claims, client_id: 'another-client', aud: claims.client_id }),
    event('GET', undefined, { ...claims, iss: claims.iss + '/other' }),
    event('GET', undefined, { ...claims, sub: undefined }),
    event('GET', undefined, { ...claims, sub: 123 }),
    event('GET', undefined, { ...claims, sub: '' }),
    event('GET', undefined, { ...claims, sub: '  ' }),
    event('GET', undefined, { ...claims, sub: 'user\n' })
  ];
  for (const request of requests) {
    const response = await handler(request);
    assert.equal(response.statusCode, 401);
    assert.equal(response.headers['www-authenticate'], 'Bearer');
  }
  assert.equal(send.mock.callCount(), 0);
});

test('PUT rejects invalid preferences, protected fields, and malformed JSON without writing', async () => {
  const { handler, send } = setup();
  const invalidBodies = [
    undefined, '', '{', 'null', '[]', '"text"', '{}',
    '{"nearbyAlertsEnabled":"true"}', '{"alertRadiusKm":0}', '{"alertRadiusKm":51}',
    '{"alertRadiusKm":1.5}', '{"alertRadiusKm":"3"}', '{"phone":"123"}',
    '{"phone":"+12025550123\\n"}', '{"emergencyContact":{"number":"+12025550123"}}',
    '{"unknown":true}', '{"__proto__":{}}'
  ];
  for (const field of ['userId', 'name', 'email', 'role', 'roles', 'isAdmin', 'updatedAt', 'emergencyContacts']) {
    invalidBodies.push(JSON.stringify({ nearbyAlertsEnabled: true, [field]: 'protected' }));
  }
  for (const body of invalidBodies) {
    assert.equal((await handler(event('PUT', body))).statusCode, 400, body);
  }
  assert.equal((await handler(event('PUT', ' '.repeat(4097)))).statusCode, 413);
  assert.equal(send.mock.callCount(), 0);
});

test('routes payload 2.0 only and returns an Allow header for an unsupported method', async () => {
  const { handler, send } = setup();
  assert.equal((await handler({ ...event(), version: '1.0' })).statusCode, 400);
  assert.equal((await handler({ ...event(), routeKey: 'GET /other' })).statusCode, 404);
  const response = await handler(event('POST'));
  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.allow, 'GET, PUT');
  assert.equal(send.mock.callCount(), 0);
});

test('returns a generic error for missing configuration and DynamoDB failures', async () => {
  const invalid = setup(undefined, { ...env, COGNITO_APP_CLIENT_ID: undefined });
  assert.equal((await invalid.handler(event())).statusCode, 500);
  assert.equal(invalid.send.mock.callCount(), 0);

  const failed = setup(async () => {
    throw new Error('Internal detail including sensitive data');
  });
  for (const request of [event(), event('PUT', '{"nearbyAlertsEnabled":false}')]) {
    const response = await failed.handler(request);
    assert.equal(response.statusCode, 500);
    assert.deepEqual(JSON.parse(response.body), { message: 'Unable to process the profile request.' });
  }
});
