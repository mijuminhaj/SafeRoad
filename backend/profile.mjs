import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const defaults = Object.freeze({
  nearbyAlertsEnabled: false,
  alertRadiusKm: 3,
  phone: null,
  emergencyContact: null
});

const maxBodyBytes = 4096;
const minAlertRadiusKm = 1;
const maxAlertRadiusKm = 50;
const phonePattern = /^\+[1-9][0-9]{6,14}$/;
const subjectPattern = /^[^\s\p{C}]{1,256}$/u;

function json(statusCode, body, headers = {}) {
  return {
    statusCode,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      ...headers
    },
    body: JSON.stringify(body)
  };
}

function isValidPreference(field, value) {
  switch (field) {
    case 'nearbyAlertsEnabled':
      return typeof value === 'boolean';
    case 'alertRadiusKm':
      return Number.isInteger(value) && value >= minAlertRadiusKm && value <= maxAlertRadiusKm;
    case 'phone':
    case 'emergencyContact':
      return value === null || (typeof value === 'string' && phonePattern.test(value));
    default:
      return false;
  }
}

function parsePreferences(event) {
  if (typeof event.body !== 'string') {
    return { error: json(400, { message: 'A JSON object is required.' }) };
  }

  const encoding = event.isBase64Encoded ? 'base64' : 'utf8';
  if (Buffer.byteLength(event.body, encoding) > maxBodyBytes) {
    return { error: json(413, { message: 'Request body is too large.' }) };
  }

  let preferences;
  try {
    const body = event.isBase64Encoded ? Buffer.from(event.body, encoding).toString('utf8') : event.body;
    preferences = JSON.parse(body);
  } catch {
    return { error: json(400, { message: 'Request body must be valid JSON.' }) };
  }

  if (preferences === null || typeof preferences !== 'object' || Array.isArray(preferences)) {
    return { error: json(400, { message: 'A JSON object is required.' }) };
  }

  const entries = Object.entries(preferences);
  if (entries.length === 0 || !entries.every(([field, value]) => isValidPreference(field, value))) {
    return { error: json(400, { message: 'Supply at least one supported preference with a valid value.' }) };
  }

  return { preferences };
}

function profileResponse(item) {
  const profile = { ...defaults };
  for (const field of Object.keys(defaults)) {
    if (isValidPreference(field, item[field])) {
      profile[field] = item[field];
    }
  }
  return json(200, { profile });
}

async function saveProfile(client, target, preferences = {}) {
  const names = { '#updatedAt': 'updatedAt' };
  const values = { ':updatedAt': new Date().toISOString() };
  const assignments = [
    Object.keys(preferences).length > 0
      ? '#updatedAt = :updatedAt'
      : '#updatedAt = if_not_exists(#updatedAt, :updatedAt)'
  ];

  for (const [field, defaultValue] of Object.entries(defaults)) {
    const name = '#' + field;
    const value = ':' + field;
    names[name] = field;
    if (Object.hasOwn(preferences, field)) {
      values[value] = preferences[field];
      assignments.push(name + ' = ' + value);
    } else {
      values[value] = defaultValue;
      assignments.push(name + ' = if_not_exists(' + name + ', ' + value + ')');
    }
  }

  const { Attributes } = await client.send(new UpdateCommand({
    ...target,
    UpdateExpression: 'SET ' + assignments.join(', '),
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
    ReturnValues: 'ALL_NEW'
  }));
  return Attributes;
}

export function createProfileHandler({ env = process.env, dynamo } = {}) {
  const {
    AWS_REGION: region,
    USER_PROFILES_TABLE: tableName,
    COGNITO_USER_POOL_ID: poolId,
    COGNITO_APP_CLIENT_ID: appClientId
  } = env;
  const configured = Boolean(region && tableName && poolId?.startsWith(region + '_') && appClientId);
  const issuer = 'https://cognito-idp.' + region + '.amazonaws.com/' + poolId;
  const client = dynamo ?? DynamoDBDocumentClient.from(new DynamoDBClient({ region }));

  return async function profileHandler(event) {
    if (event?.version !== '2.0') {
      return json(400, { message: 'Unsupported request format.' });
    }
    if (!configured) {
      return json(500, { message: 'Unable to process the profile request.' });
    }

    const claims = event.requestContext?.authorizer?.jwt?.claims;
    if (
      claims?.token_use !== 'access' ||
      claims.client_id !== appClientId ||
      claims.iss !== issuer ||
      typeof claims.sub !== 'string' ||
      !subjectPattern.test(claims.sub)
    ) {
      return json(401, { message: 'Unauthorized.' }, { 'www-authenticate': 'Bearer' });
    }

    const method = event.requestContext?.http?.method;
    if (event.routeKey !== method + ' /profile') {
      return json(404, { message: 'Route not found.' });
    }
    const target = { TableName: tableName, Key: { userId: claims.sub } };

    try {
      if (method === 'GET') {
        const { Item } = await client.send(new GetCommand({ ...target, ConsistentRead: true }));
        return profileResponse(Item ?? await saveProfile(client, target));
      }
      if (method === 'PUT') {
        const { preferences, error } = parsePreferences(event);
        if (error) return error;
        return profileResponse(await saveProfile(client, target, preferences));
      }
      return json(405, { message: 'Method not allowed.' }, { allow: 'GET, PUT' });
    } catch {
      return json(500, { message: 'Unable to process the profile request.' });
    }
  };
}

export const handler = createProfileHandler();
