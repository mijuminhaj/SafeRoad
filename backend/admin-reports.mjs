import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const indexName = 'StatusCreatedAtIndex';
const statuses = new Set(['PENDING', 'APPROVED', 'REJECTED']);
const decisions = new Set(['APPROVED', 'REJECTED']);
const reportIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;
const subjectPattern = /^[^\s\p{C}]{1,256}$/u;
const groupNamePattern = /^[\p{L}\p{M}\p{S}\p{N}\p{P}]{1,128}$/u;
const listFields = [
  'reportId', 'reportType', 'category', 'incidentDate', 'incidentTime', 'severity',
  'status', 'verified', 'createdAt', 'reviewedAt', 'photo'
];
const detailNames = {
  '#description': 'description',
  '#location': 'location',
  '#label': 'label',
  '#latitude': 'latitude',
  '#longitude': 'longitude'
};
const listNames = {
  ...Object.fromEntries(listFields.map((field) => ['#' + field, field])),
  ...detailNames
};
const listProjection = [
  ...listFields.map((field) => '#' + field), '#description',
  '#location.#label', '#location.#latitude', '#location.#longitude'
].join(', ');
const emailPattern = /[\p{L}\p{M}\p{N}._%+!-]+@[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)*/gu;
const phonePattern = /(?<![\p{L}\p{N}])\+?\(?\p{Nd}[\p{Nd}\p{Zs}().-]{4,35}\p{Nd}(?: *(?:ext\.?|x) *\p{Nd}{1,8})?(?![\p{L}\p{N}])/giu;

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

function getReviewer(claims, issuer, clientId) {
  if (claims?.token_use !== 'access' || claims.iss !== issuer || claims.client_id !== clientId ||
    typeof claims.sub !== 'string' || !subjectPattern.test(claims.sub)) return null;

  const { exp } = claims;
  const expiresAt = typeof exp === 'string' && /^[1-9][0-9]{0,15}$/.test(exp) ? Number(exp) : exp;
  return Number.isSafeInteger(expiresAt) && expiresAt > Math.floor(Date.now() / 1000) ? claims.sub : null;
}

function isAdmin(groups) {
  // HTTP API JWT authorizers can serialize array claims as bracketed, space-separated values.
  // Cognito group names cannot contain spaces, so splitting only on a space preserves exact names.
  if (typeof groups === 'string' && groups.startsWith('[') && groups.endsWith(']')) {
    groups = groups.slice(1, -1).split(' ');
  }
  return Array.isArray(groups) && groups.every((group) => typeof group === 'string' && groupNamePattern.test(group)) &&
    groups.includes('Admins');
}

function isReportId(value) {
  return typeof value === 'string' && reportIdPattern.test(value);
}

function isCreatedAt(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

function parseCursor(cursor, status) {
  if (cursor === undefined) return undefined;
  try {
    if (typeof cursor !== 'string' || cursor.length > 256 || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
      throw new Error('Invalid cursor encoding');
    }
    const bytes = Buffer.from(cursor, 'base64url');
    if (bytes.toString('base64url') !== cursor) throw new Error('Invalid cursor encoding');
    const position = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!Array.isArray(position) || position.length !== 3) throw new Error('Invalid cursor shape');
    const [partition, createdAt, reportId] = position;
    if (partition !== status || !isCreatedAt(createdAt) || !isReportId(reportId)) {
      throw new Error('Invalid cursor key');
    }
    return { status, createdAt, reportId };
  } catch {
    throw new RequestError(400, 'The moderation cursor is invalid for this status.');
  }
}

function nextCursor(key, status) {
  if (!key || Object.keys(key).length === 0) return null;
  if (key.status !== status || !isCreatedAt(key.createdAt) || !isReportId(key.reportId)) {
    throw new Error('Invalid moderation index key');
  }
  return Buffer.from(JSON.stringify([status, key.createdAt, key.reportId])).toString('base64url');
}

function reviewText(value, maxLength) {
  if (typeof value !== 'string' || value.length > 2 * maxLength || [...value].length > maxLength) return undefined;
  return value.normalize('NFKC')
    .replace(emailPattern, '[email redacted]')
    .replace(phonePattern, (match) => {
      const digits = match.match(/\p{Nd}/gu);
      if (digits.length < 7 || /^\d{4}-\d{2}-\d{2}$/.test(match)) return match;
      return '[phone redacted]';
    });
}

function reviewLocation(location) {
  const label = reviewText(location?.label, 200);
  const { latitude, longitude } = location ?? {};
  const hasCoordinates = Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
    Number.isFinite(longitude) && Math.abs(longitude) <= 180;
  if (!label && !hasCoordinates) return undefined;
  return { label, ...(hasCoordinates && { latitude, longitude }) };
}

function adminReportView(item) {
  const view = {
    ...Object.fromEntries(listFields.filter((field) => field !== 'photo').map((field) => [field, item[field]])),
    location: reviewLocation(item.location),
    description: reviewText(item.description, 2000)
  };
  const photo = item.photo;
  if (photo && typeof photo.photoId === 'string' &&
    Number.isInteger(photo.width) && Number.isInteger(photo.height) &&
    Number.isInteger(photo.sizeBytes) && typeof photo.uploadedAt === 'string' &&
    Number.isInteger(photo.expiresAt)) {
    view.photo = {
      photoId: photo.photoId,
      contentType: 'image/jpeg',
      width: photo.width,
      height: photo.height,
      sizeBytes: photo.sizeBytes,
      uploadedAt: photo.uploadedAt,
      expiresAt: photo.expiresAt
    };
  }
  return view;
}

async function listReports(event, client, tableName) {
  const query = event.queryStringParameters ?? {};
  const { status = 'PENDING', limit, cursor } = query;
  if (event.body || Object.keys(query).some((key) => !['status', 'limit', 'cursor'].includes(key))) {
    throw new RequestError(400, 'Supply only status, limit, and cursor as query parameters.');
  }
  if (!statuses.has(status)) throw new RequestError(400, 'Status must be PENDING, APPROVED, or REJECTED.');
  if (limit !== undefined && (typeof limit !== 'string' || !/^[1-9][0-9]?$/.test(limit) || Number(limit) > 50)) {
    throw new RequestError(400, 'Limit must be an integer from 1 to 50.');
  }

  const { Items = [], LastEvaluatedKey } = await client.send(new QueryCommand({
    TableName: tableName,
    IndexName: indexName,
    Select: 'SPECIFIC_ATTRIBUTES',
    ProjectionExpression: listProjection,
    KeyConditionExpression: '#status = :status',
    ExpressionAttributeNames: listNames,
    ExpressionAttributeValues: { ':status': status },
    ScanIndexForward: false,
    Limit: limit === undefined ? 20 : Number(limit),
    ExclusiveStartKey: parseCursor(cursor, status)
  }));

  return json(200, {
    reports: Items.filter((item) => item.status === status).map(adminReportView),
    nextCursor: nextCursor(LastEvaluatedKey, status)
  });
}

function parseDecision(event) {
  const contentType = event.headers?.['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') throw new RequestError(415, 'Send the decision as application/json.');

  const maxBytes = 1024;
  const { body, isBase64Encoded } = event;
  if (typeof body !== 'string') throw new RequestError(400, 'A JSON decision object is required.');
  if (body.length > (isBase64Encoded ? 4 * Math.ceil(maxBytes / 3) : maxBytes)) {
    throw new RequestError(413, 'Decision body exceeds 1 KiB.');
  }

  const bytes = Buffer.from(body, isBase64Encoded ? 'base64' : 'utf8');
  if (bytes.length > maxBytes) throw new RequestError(413, 'Decision body exceeds 1 KiB.');

  let decision;
  try {
    if (isBase64Encoded && bytes.toString('base64') !== body) throw new Error('Invalid base64');
    decision = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new RequestError(400, 'Decision body must be valid UTF-8 JSON.');
  }
  if (!decision || typeof decision !== 'object' || Array.isArray(decision) ||
    Object.keys(decision).length !== 1 || !decisions.has(decision.status)) {
    throw new RequestError(400, 'Supply only status, set to APPROVED or REJECTED.');
  }
  return decision.status;
}

async function reviewReport(event, client, tableName, reviewer) {
  const params = event.pathParameters ?? {};
  const { reportId } = params;
  if (!isReportId(reportId) || Object.keys(params).length !== 1) {
    throw new RequestError(400, 'A valid report ID is required.');
  }
  if (Object.keys(event.queryStringParameters ?? {}).length > 0) {
    throw new RequestError(400, 'Moderation updates do not accept query parameters.');
  }

  const status = parseDecision(event);
  const verified = status === 'APPROVED';
  const reviewedAt = new Date().toISOString();
  try {
    await client.send(new UpdateCommand({
      TableName: tableName,
      Key: { reportId },
      ConditionExpression: '#status = :pending',
      UpdateExpression: 'SET #status = :status, verified = :verified, reviewedBy = :reviewer, reviewedAt = :reviewedAt',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ':pending': 'PENDING',
        ':status': status,
        ':verified': verified,
        ':reviewer': reviewer,
        ':reviewedAt': reviewedAt
      },
      ReturnValues: 'NONE',
      ReturnValuesOnConditionCheckFailure: 'NONE'
    }));
  } catch (error) {
    if (error?.name === 'ConditionalCheckFailedException') {
      throw new RequestError(409, 'The report is no longer available for moderation.');
    }
    throw error;
  }
  return json(200, { report: { reportId, status, verified, reviewedAt } });
}

export function createAdminReportsHandler({ env = process.env, dynamo } = {}) {
  const {
    AWS_REGION: region,
    REPORTS_TABLE: tableName,
    COGNITO_USER_POOL_ID: poolId,
    COGNITO_APP_CLIENT_ID: clientId
  } = env;
  const configured = Boolean(region && tableName && poolId?.startsWith(region + '_') && clientId);
  const issuer = 'https://cognito-idp.' + region + '.amazonaws.com/' + poolId;
  const client = dynamo ?? DynamoDBDocumentClient.from(new DynamoDBClient({ region }));

  return async function adminReportsHandler(event) {
    if (event?.version !== '2.0') return json(400, { message: 'Unsupported request format.' });
    if (!configured) return json(500, { message: 'Unable to process the moderation request.' });

    const claims = event.requestContext?.authorizer?.jwt?.claims;
    const reviewer = getReviewer(claims, issuer, clientId);
    if (!reviewer) return json(401, { message: 'Unauthorized.' }, { 'www-authenticate': 'Bearer' });
    if (!isAdmin(claims['cognito:groups'])) return json(403, { message: 'Administrator access required.' });

    const method = event.requestContext?.http?.method;
    try {
      if (event.routeKey === 'GET /admin/reports' && method === 'GET') {
        return await listReports(event, client, tableName);
      }
      if (event.routeKey === 'PATCH /admin/reports/{reportId}' && method === 'PATCH') {
        return await reviewReport(event, client, tableName, reviewer);
      }
      return json(404, { message: 'Route not found.' });
    } catch (error) {
      if (error instanceof RequestError) return json(error.status, { message: error.message });
      return json(500, { message: 'Unable to process the moderation request.' });
    }
  };
}

export const handler = createAdminReportsHandler();
