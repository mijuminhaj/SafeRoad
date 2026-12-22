import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchGetCommand, DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';

const indexName = 'StatusCreatedAtIndex';
const approvalStatus = 'APPROVED';
const windowMs = 7 * 24 * 60 * 60 * 1000;
const defaultLimit = 20;
const maxLimit = 50;
const retryDelays = [20, 40];
const cursorContext = Buffer.from('GET /reports/map v1');
const reportIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const subjectPattern = /^[^\s\p{C}]{1,256}$/u;
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const datePattern = /^(?!0000)\d{4}-\d{2}-\d{2}$/;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

// Match the allowlists in the Reports submission handler.
const categories = new Map([
  ['ACCIDENT', new Set([
    'Vehicle Collision', 'Vehicle-Pedestrian Accident', 'Motorcycle Accident', 'Multi-Vehicle Accident', 'Other'
  ])],
  ['HAZARD', new Set([
    'Pothole', 'Damaged Road', 'Fallen Tree', 'Blocked Road', 'Waterlogging or Flooding', 'Broken Streetlight', 'Other'
  ])]
]);
const severities = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);

const readFields = [
  'reportId', 'reportType', 'category', 'incidentDate', 'incidentTime', 'severity',
  'status', 'verified', 'createdAt'
];
const readNames = {
  ...Object.fromEntries(readFields.map((field) => ['#' + field, field])),
  '#location': 'location',
  '#latitude': 'latitude',
  '#longitude': 'longitude'
};
const readProjection = [
  ...readFields.map((field) => '#' + field),
  '#location.#latitude', '#location.#longitude'
].join(', ');

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(statusCode, body, headers = {}) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
    body: JSON.stringify(body)
  };
}

function hasAccessToken(event, issuer, clientId, now) {
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  if (claims?.token_use !== 'access' || claims.iss !== issuer || claims.client_id !== clientId ||
    typeof claims.sub !== 'string' || !subjectPattern.test(claims.sub)) return false;

  const { exp } = claims;
  const expiresAt = typeof exp === 'string' && /^[1-9][0-9]{0,15}$/.test(exp) ? Number(exp) : exp;
  return Number.isSafeInteger(expiresAt) && expiresAt > Math.floor(now / 1000);
}

function isRecentTimestamp(value, from, through) {
  if (typeof value !== 'string' || !timestampPattern.test(value) || value < from || value > through) {
    return false;
  }
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

function isIndexPosition({ reportId, createdAt }, from, through) {
  return typeof reportId === 'string' && reportIdPattern.test(reportId) &&
    isRecentTimestamp(createdAt, from, through);
}

function decodeCursor(cursor, key, from, through) {
  if (cursor === undefined) return undefined;

  try {
    if (typeof cursor !== 'string' || cursor.length > 256 || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
      throw new Error('Invalid encoding');
    }
    const bytes = Buffer.from(cursor, 'base64url');
    if (bytes.length <= 28 || bytes.toString('base64url') !== cursor) throw new Error('Invalid cursor');
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decipher.setAAD(cursorContext);
    decipher.setAuthTag(bytes.subarray(12, 28));

    const position = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]));
    if (!Array.isArray(position) || position.length !== 2) throw new Error('Invalid position');
    const [createdAt, reportId] = position;
    if (!isIndexPosition({ reportId, createdAt }, from, through)) throw new Error('Expired position');
    return { status: approvalStatus, createdAt, reportId };
  } catch {
    throw new RequestError(400, 'The map cursor is invalid or outside the current seven-day window.');
  }
}

function encodeCursor(position, key, from, through) {
  if (!position || Object.keys(position).length === 0) return null;
  if (position.status !== approvalStatus || !isIndexPosition(position, from, through)) {
    throw new Error('Invalid map index position');
  }

  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(cursorContext);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify([position.createdAt, position.reportId])), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

function parsePage(event, key, from, through) {
  const query = event.queryStringParameters ?? {};
  if (event.body || Object.keys(query).some((field) => field !== 'limit' && field !== 'cursor')) {
    throw new RequestError(400, 'Supply only limit and cursor as query parameters.');
  }

  const { limit, cursor } = query;
  if (limit !== undefined && (typeof limit !== 'string' || !/^[1-9]\d?$/.test(limit) || Number(limit) > maxLimit)) {
    throw new RequestError(400, 'Limit must be an integer from 1 to 50.');
  }
  return {
    Limit: limit === undefined ? defaultLimit : Number(limit),
    ExclusiveStartKey: decodeCursor(cursor, key, from, through)
  };
}

async function readCurrentReports(client, tableName, candidates) {
  let keys = [...candidates.keys()].map((reportId) => ({ reportId }));
  const items = new Map();

  for (let attempt = 0; keys.length > 0; attempt++) {
    const result = await client.send(new BatchGetCommand({
      RequestItems: {
        [tableName]: {
          Keys: keys,
          ConsistentRead: true,
          ProjectionExpression: readProjection,
          ExpressionAttributeNames: readNames
        }
      }
    }));
    for (const item of result.Responses?.[tableName] ?? []) items.set(item.reportId, item);

    keys = result.UnprocessedKeys?.[tableName]?.Keys ?? [];
    if (keys.length > 0) {
      if (attempt >= retryDelays.length) {
        throw new RequestError(503, 'The map reports are temporarily unavailable. Try again.');
      }
      await delay(retryDelays[attempt]);
    }
  }
  return items;
}

function reportView(item, indexedCreatedAt) {
  if (!item || item.status !== approvalStatus || item.verified !== true || item.createdAt !== indexedCreatedAt) {
    return null;
  }
  const { reportId, reportType, category, location, incidentDate, incidentTime, severity } = item;
  const { latitude, longitude } = location ?? {};

  if (!categories.get(reportType)?.has(category) ||
    !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
    !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
    typeof incidentDate !== 'string' || !datePattern.test(incidentDate) ||
    typeof incidentTime !== 'string' || !timePattern.test(incidentTime)) return null;

  const date = new Date(incidentDate + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== incidentDate) return null;

  return {
    reportId, reportType, category, location: { latitude, longitude }, incidentDate, incidentTime,
    ...(reportType === 'HAZARD' && severities.has(severity) && { severity })
  };
}

async function listMapReports(event, client, tableName, cursorKey, now) {
  const from = new Date(now - windowMs).toISOString();
  const through = new Date(now).toISOString();
  const page = parsePage(event, cursorKey, from, through);
  const { Items = [], LastEvaluatedKey } = await client.send(new QueryCommand({
    TableName: tableName,
    IndexName: indexName,
    KeyConditionExpression: '#status = :approved AND #createdAt BETWEEN :from AND :through',
    ExpressionAttributeNames: { '#status': 'status', '#createdAt': 'createdAt', '#reportId': 'reportId' },
    ExpressionAttributeValues: { ':approved': approvalStatus, ':from': from, ':through': through },
    Select: 'SPECIFIC_ATTRIBUTES',
    ProjectionExpression: '#reportId, #createdAt',
    ScanIndexForward: false,
    ...page
  }));

  const candidates = new Map();
  for (const position of Items) {
    if (!candidates.has(position.reportId) && isIndexPosition(position, from, through)) {
      candidates.set(position.reportId, position.createdAt);
    }
  }
  const current = await readCurrentReports(client, tableName, candidates);
  const reports = [...candidates]
    .map(([reportId, createdAt]) => reportView(current.get(reportId), createdAt))
    .filter(Boolean);

  return json(200, { reports, nextCursor: encodeCursor(LastEvaluatedKey, cursorKey, from, through) });
}

export function createMapReportsHandler({ env = process.env, dynamo, clock = Date.now } = {}) {
  const {
    AWS_REGION: region,
    REPORTS_TABLE: tableName,
    COGNITO_USER_POOL_ID: poolId,
    COGNITO_APP_CLIENT_ID: clientId,
    MAP_REPORTS_CURSOR_KEY: encodedKey
  } = env;
  const cursorKey = typeof encodedKey === 'string' && /^[A-Za-z0-9_-]{43}$/.test(encodedKey)
    ? Buffer.from(encodedKey, 'base64url') : null;
  const configured = Boolean(region && tableName && poolId?.startsWith(region + '_') && clientId &&
    cursorKey?.length === 32 && cursorKey.toString('base64url') === encodedKey);
  const issuer = 'https://cognito-idp.' + region + '.amazonaws.com/' + poolId;
  const client = dynamo ?? DynamoDBDocumentClient.from(new DynamoDBClient({ region }));

  return async function mapReportsHandler(event) {
    if (event?.version !== '2.0') return json(400, { message: 'Unsupported request format.' });
    if (!configured) return json(500, { message: 'Unable to load map reports.' });

    const now = clock();
    if (!hasAccessToken(event, issuer, clientId, now)) {
      return json(401, { message: 'Unauthorized.' }, { 'www-authenticate': 'Bearer' });
    }
    if (event.routeKey !== 'GET /reports/map' || event.requestContext?.http?.method !== 'GET') {
      return json(404, { message: 'Route not found.' });
    }

    try {
      return await listMapReports(event, client, tableName, cursorKey, now);
    } catch (error) {
      if (error instanceof RequestError) return json(error.status, { message: error.message });
      return json(500, { message: 'Unable to load map reports.' });
    }
  };
}

export const handler = createMapReportsHandler();
