import { createHmac, timingSafeEqual } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand, DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand
} from '@aws-sdk/lib-dynamodb';

const windowMs = 7 * 24 * 60 * 60 * 1000;
const defaultLimit = 20;
const maxLimit = 50;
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

function validId(value) {
  return typeof value === 'string' && reportIdPattern.test(value);
}

function timestamp(value) {
  if (typeof value !== 'string' || !timestampPattern.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : NaN;
}

function parseReportId(event) {
  if (event.headers?.['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'Send application/json.');
  }
  const { body, isBase64Encoded } = event;
  if (typeof body !== 'string') throw new RequestError(400, 'Missing reportId.');
  if (body.length > 1368) throw new RequestError(413, 'Maximum body size is 1 KiB.');
  const bytes = Buffer.from(body, isBase64Encoded ? 'base64' : 'utf8');
  if (bytes.length > 1024) throw new RequestError(413, 'Maximum body size is 1 KiB.');
  try {
    if (isBase64Encoded && bytes.toString('base64') !== body) throw new Error();
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const data = JSON.parse(text);
    // Reject repeated keys too. A valid ID cannot contain a comma.
    if (validId(data?.reportId) && Object.keys(data).length === 1 && !text.includes(',')) return data.reportId;
  } catch {
    // Never echo the caller's payload.
  }
  throw new RequestError(400, 'Supply only a valid reportId.');
}

function projection(fields) {
  const names = {};
  const paths = fields.map(field => field.split('.').map(name => {
    names['#' + name] = name;
    return '#' + name;
  }).join('.'));
  return { ProjectionExpression: paths.join(', '), ExpressionAttributeNames: names };
}

const reportFields = ['reportId', 'reportType', 'category', 'status', 'verified', 'createdAt',
  'incidentDate', 'incidentTime', 'location.latitude', 'location.longitude'];
const reportProjection = projection(reportFields);
const historyProjection = projection(['userId', 'notificationId', 'reportId', 'reportType', 'category',
  'createdAt', 'isRead', 'expiresAt']);

function eligible(report, reportId, now) {
  if (report?.reportId !== reportId || report.status !== 'APPROVED' || report.verified !== true) return false;
  const { reportType, category, incidentDate, incidentTime, location } = report;
  const { latitude, longitude } = location ?? {};
  const submitted = timestamp(report.createdAt);
  return submitted <= now && submitted + windowMs > now &&
    categories.get(reportType)?.has(category) &&
    Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
    Number.isFinite(longitude) && Math.abs(longitude) <= 180 &&
    typeof incidentTime === 'string' && timePattern.test(incidentTime) &&
    typeof incidentDate === 'string' && datePattern.test(incidentDate) &&
    Number.isFinite(timestamp(incidentDate + 'T00:00:00.000Z'));
}

// Compare the fields used in the eligibility decision at transaction commit.
function unchangedReport(table, report) {
  const values = {};
  const conditions = reportFields.map(field => {
    const [parent, child] = field.split('.');
    const name = ':' + (child ?? parent);
    values[name] = child ? report[parent][child] : report[parent];
    return '#' + field.replace('.', '.#') + ' = ' + name;
  });
  return {
    TableName: table, Key: { reportId: report.reportId },
    ExpressionAttributeNames: reportProjection.ExpressionAttributeNames,
    ExpressionAttributeValues: values, ConditionExpression: conditions.join(' AND '),
  };
}

async function save(client, reports, table, userId, reportId, clock) {
  const { Item: report } = await client.send(new GetCommand({
    TableName: reports, Key: { reportId }, ConsistentRead: true, ...reportProjection,
  }));
  const now = clock();
  const unavailable = new RequestError(404, 'Report unavailable for notification.');
  if (!eligible(report, reportId, now)) throw unavailable;
  const expiresAt = Math.floor((timestamp(report.createdAt) + windowMs) / 1000);
  if (expiresAt * 1000 <= now) throw unavailable;
  const notificationId = reportId;
  const item = {
    userId, notificationId, reportId, reportType: report.reportType, category: report.category,
    createdAt: new Date(now).toISOString(), isRead: false, expiresAt,
  };
  try {
    await client.send(new TransactWriteCommand({
      TransactItems: [
        { ConditionCheck: unchangedReport(reports, report) },
        { Put: {
          TableName: table, Item: item,
          ConditionExpression: 'attribute_not_exists(#id)',
          ExpressionAttributeNames: { '#id': 'notificationId' },
        } },
      ],
    }));
  } catch (error) {
    if (error.name !== 'TransactionCanceledException') throw error;
    const [check, put] = error.CancellationReasons ?? [];
    if (check?.Code === 'ConditionalCheckFailed') throw unavailable;
    if (check?.Code === 'None' && put?.Code === 'ConditionalCheckFailed') {
      return json(200, { notificationId, created: false });
    }
    throw error;
  }
  return json(201, { notificationId, created: true });
}

function signature(key, userId, id) {
  return createHmac('sha256', key).update(JSON.stringify(['notifications-v1', userId, id])).digest('base64url');
}

function startKey(cursor, key, userId) {
  if (cursor === undefined) return undefined;
  if (typeof cursor === 'string' && cursor.length <= 172) {
    const [id, mac, extra] = cursor.split('.');
    if (validId(id) && extra === undefined && /^[A-Za-z0-9_-]{43}$/.test(mac) &&
        timingSafeEqual(Buffer.from(mac), Buffer.from(signature(key, userId, id)))) {
      return { userId, notificationId: id };
    }
  }
  throw new RequestError(400, 'Invalid notification cursor.');
}

function historyItem(row, userId, now) {
  if (row?.userId !== userId) return null;
  const { notificationId, reportId, category, reportType, createdAt, isRead, expiresAt } = row;
  const created = timestamp(createdAt);
  if (!validId(reportId) || notificationId !== reportId || !categories.get(reportType)?.has(category) ||
      typeof isRead !== 'boolean' || !Number.isSafeInteger(expiresAt) || expiresAt * 1000 <= now ||
      !(created <= now && expiresAt * 1000 <= created + windowMs)) return null;
  return { notificationId, reportId, category, reportType, createdAt, isRead, expiresAt };
}

async function history(client, table, userId, query, key, clock) {
  const { limit, cursor } = query;
  if (Object.keys(query).some(name => !['limit', 'cursor'].includes(name)) ||
      (limit !== undefined && (typeof limit !== 'string' || !/^[1-9]\d?$/.test(limit) || Number(limit) > maxLimit))) {
    throw new RequestError(400, 'Use only cursor and a limit from 1 to 50.');
  }
  const { Items = [], LastEvaluatedKey: last } = await client.send(new QueryCommand({
    TableName: table, ConsistentRead: true, Limit: limit === undefined ? defaultLimit : Number(limit),
    ExclusiveStartKey: startKey(cursor, key, userId),
    KeyConditionExpression: '#userId = :user',
    FilterExpression: '#expiresAt > :now',
    ExpressionAttributeValues: { ':user': userId, ':now': Math.floor(clock() / 1000) },
    Select: 'SPECIFIC_ATTRIBUTES', ...historyProjection,
  }));
  const now = clock();
  const notifications = Items.map(row => historyItem(row, userId, now)).filter(Boolean);
  let nextCursor = null;
  if (last && Object.keys(last).length) {
    if (last.userId !== userId || !validId(last.notificationId)) throw new Error('Invalid query position');
    nextCursor = last.notificationId + '.' + signature(key, userId, last.notificationId);
  }
  return json(200, { notifications, nextCursor, historical: true });
}

async function change(client, table, userId, notificationId, method, now) {
  if (!validId(notificationId)) throw new RequestError(400, 'Invalid notification ID.');
  const options = { TableName: table, Key: { userId, notificationId } };
  try {
    if (method === 'PATCH') {
      await client.send(new UpdateCommand({
        ...options, UpdateExpression: 'SET #read = :yes',
        ConditionExpression: 'attribute_exists(#id) AND #expiry > :now AND attribute_type(#expiry, :number)',
        ExpressionAttributeNames: { '#id': 'notificationId', '#read': 'isRead', '#expiry': 'expiresAt' },
        ExpressionAttributeValues: { ':yes': true, ':now': Math.floor(now / 1000), ':number': 'N' },
      }));
      return json(200, { notificationId, isRead: true });
    }
    await client.send(new DeleteCommand({
      ...options, ConditionExpression: 'attribute_exists(#id)',
      ExpressionAttributeNames: { '#id': 'notificationId' },
    }));
    return json(200, { notificationId, deleted: true });
  } catch (error) {
    if (error.name === 'ConditionalCheckFailedException') throw new RequestError(404, 'Notification unavailable.');
    throw error;
  }
}

export function createNotificationsHandler({ env = process.env, dynamo, clock = Date.now } = {}) {
  const { AWS_REGION: region, COGNITO_USER_POOL_ID: pool, COGNITO_APP_CLIENT_ID: app,
    REPORTS_TABLE: reports, NOTIFICATIONS_TABLE: table, NOTIFICATIONS_CURSOR_KEY: secret } = env;
  const key = typeof secret === 'string' && /^[A-Za-z0-9_-]{43}$/.test(secret) ? Buffer.from(secret, 'base64url') : null;
  const configured = region && pool?.startsWith(region + '_') && app && reports && table && reports !== table &&
    key?.length === 32 && key.toString('base64url') === secret;
  const client = dynamo ?? DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
  const issuer = 'https://cognito-idp.' + region + '.amazonaws.com/' + pool;

  return async function notificationsHandler(event) {
    if (event?.version !== '2.0') return json(400, { message: 'Unsupported request format.' });
    if (!configured) return json(500, { message: 'Notifications unavailable.' });
    if (!hasAccessToken(event, issuer, app, clock())) {
      return json(401, { message: 'Unauthorized.' }, { 'www-authenticate': 'Bearer' });
    }
    const userId = event.requestContext.authorizer.jwt.claims.sub;
    const method = event.requestContext.http?.method;
    const collection = method === 'POST' || method === 'GET';
    const path = collection ? '/notifications' : '/notifications/{notificationId}';
    if ((!collection && method !== 'PATCH' && method !== 'DELETE') || event.routeKey !== method + ' ' + path) {
      return json(404, { message: 'Route not found.' });
    }
    const query = event.queryStringParameters ?? {};
    if ((method !== 'GET' && Object.keys(query).length) || (method !== 'POST' && event.body)) {
      return json(400, { message: 'Unexpected query parameters or body.' });
    }
    try {
      if (method === 'POST') return await save(client, reports, table, userId, parseReportId(event), clock);
      if (method === 'GET') return await history(client, table, userId, query, key, clock);
      return await change(client, table, userId, event.pathParameters?.notificationId, method, clock());
    } catch (error) {
      if (error instanceof RequestError) return json(error.status, { message: error.message });
      return json(503, { message: 'Notifications temporarily unavailable. Try again.' });
    }
  };
}

export const handler = createNotificationsHandler();
