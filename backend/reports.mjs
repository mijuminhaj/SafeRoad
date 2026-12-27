import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import {
  DeleteObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  GetObjectCommand
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const userIndex = 'UserCreatedAtIndex';
const maxTextBodyBytes = 16 * 1024;
const maxPhotoBodyBytes = 2 * 1024 * 1024;
const maxInputPhotoBytes = 1024 * 1024;
const maxProcessedPhotoBytes = 1024 * 1024;
const maxPhotoDimension = 4096;
const maxPhotoPixels = 40 * 1000 * 1000;
const photoRetentionDays = 30;
const photoRetentionSeconds = photoRetentionDays * 24 * 60 * 60;
const photoViewSeconds = 300;
const defaultLimit = 20;
const maxLimit = 50;

const categories = {
  ACCIDENT: new Set([
    'Vehicle Collision', 'Vehicle-Pedestrian Accident', 'Motorcycle Accident', 'Multi-Vehicle Accident', 'Other'
  ]),
  HAZARD: new Set([
    'Pothole', 'Damaged Road', 'Fallen Tree', 'Blocked Road', 'Waterlogging or Flooding', 'Broken Streetlight', 'Other'
  ])
};
const severities = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
const reportFields = new Set(['reportType', 'category', 'location', 'incidentDate', 'incidentTime', 'description', 'photo']);
const locationFields = new Set(['label', 'latitude', 'longitude']);
const subjectPattern = /^[^\s\p{C}]{1,256}$/u;
const unsafeText = /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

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

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getUserId(event, issuer, clientId) {
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  if (claims?.token_use !== 'access' || claims.iss !== issuer || claims.client_id !== clientId ||
    typeof claims.sub !== 'string' || !subjectPattern.test(claims.sub)) return null;

  const { exp } = claims;
  const expiresAt = typeof exp === 'string' && /^[1-9][0-9]{0,15}$/.test(exp) ? Number(exp) : exp;
  return Number.isSafeInteger(expiresAt) && expiresAt > Math.floor(Date.now() / 1000) ? claims.sub : null;
}

function parseBody(event) {
  const contentType = event.headers?.['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    throw new RequestError(415, 'Send the report as application/json.');
  }

  const { body } = event;
  if (typeof body !== 'string') throw new RequestError(400, 'A JSON report object is required.');
  if (body.length > (event.isBase64Encoded ? 4 * Math.ceil(maxPhotoBodyBytes / 3) : maxPhotoBodyBytes)) {
    throw new RequestError(413, 'Report body exceeds the size limit.');
  }

  const bytes = Buffer.from(body, event.isBase64Encoded ? 'base64' : 'utf8');
  if (bytes.length > maxPhotoBodyBytes) throw new RequestError(413, 'Report body exceeds the size limit.');

  try {
    if (event.isBase64Encoded && bytes.toString('base64') !== body) throw new Error('Invalid base64');
    const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (bytes.length > maxTextBodyBytes &&
      (!isObject(input) || !Object.hasOwn(input, 'photo'))) {
      throw new RequestError(413, 'Text-only report exceeds 16 KiB.');
    }
    return input;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    if (bytes.length > maxTextBodyBytes) {
      throw new RequestError(413, 'Text-only report exceeds 16 KiB.');
    }
    throw new RequestError(400, 'Report body must be valid UTF-8 JSON.');
  }
}

function cleanText(value, field, maxLength, multiline = false) {
  if (typeof value !== 'string') throw new RequestError(400, field + ' must be text.');

  const normalized = value.normalize('NFC');
  const lines = multiline ? normalized.replace(/\r\n?/g, '\n') : normalized;
  const controls = multiline ? lines.replace(/[\n\t]/g, '') : lines;
  if (unsafeText.test(controls) || (!multiline && /[\p{Zl}\p{Zp}]/u.test(lines))) {
    throw new RequestError(400, field + ' contains unsupported characters.');
  }

  const cleaned = lines.trim();
  if (cleaned.length === 0 || [...cleaned].length > maxLength) {
    throw new RequestError(400, field + ' must contain 1 to ' + maxLength + ' characters.');
  }
  return cleaned;
}

function parseLocation(value) {
  if (!isObject(value) || Object.keys(value).some((key) => !locationFields.has(key))) {
    throw new RequestError(400, 'Location accepts a label, latitude, and longitude.');
  }
  const location = {};
  if (Object.hasOwn(value, 'label')) location.label = cleanText(value.label, 'Location label', 200);
  if (Object.hasOwn(value, 'latitude') || Object.hasOwn(value, 'longitude')) {
    const { latitude, longitude } = value;
    if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
      throw new RequestError(400, 'Supply both numeric coordinates within latitude and longitude bounds.');
    }
    Object.assign(location, { latitude, longitude });
  }
  if (Object.keys(location).length === 0) {
    throw new RequestError(400, 'Supply a location label or a coordinate pair.');
  }
  return location;
}

function isCalendarDate(date) {
  if (typeof date !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date) || date.startsWith('0000')) return false;
  const parsed = new Date(date + 'T00:00:00.000Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function parsePhotoPayload(value) {
  if (!isObject(value) || Object.keys(value).length !== 1 || typeof value.data !== 'string') {
    throw new RequestError(400, 'Photo must contain only base64 image data.');
  }
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.data)) {
    throw new RequestError(400, 'Photo must contain valid base64 data.');
  }
  const bytes = Buffer.from(value.data, 'base64');
  if (bytes.length === 0 || bytes.length > maxInputPhotoBytes ||
    bytes.toString('base64') !== value.data) {
    throw new RequestError(400, 'Photo must be a JPEG or PNG no larger than 1 MiB.');
  }
  return bytes;
}

async function processPhoto(input) {
  let sharp;
  try {
    ({ default: sharp } = await import('sharp'));
  } catch {
    throw new RequestError(500, 'Photo processing is unavailable.');
  }

  let metadata;
  try {
    metadata = await sharp(input, { limitInputPixels: maxPhotoPixels }).rotate().metadata();
  } catch {
    throw new RequestError(400, 'Photo must be a valid JPEG or PNG.');
  }
  if (!['jpeg', 'png'].includes(metadata.format) ||
    !Number.isInteger(metadata.width) || !Number.isInteger(metadata.height) ||
    metadata.width < 1 || metadata.height < 1 || metadata.width > maxPhotoDimension ||
    metadata.height > maxPhotoDimension || metadata.width * metadata.height > maxPhotoPixels) {
    throw new RequestError(400, 'Photo dimensions or format are not supported.');
  }

  try {
    for (const quality of [82, 72, 62, 52, 42]) {
      for (const width of [2048, 1600, 1200]) {
        const output = await sharp(input, { limitInputPixels: maxPhotoPixels })
          .rotate()
          .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality, mozjpeg: true, progressive: true, chromaSubsampling: '4:4:4' })
          .toBuffer();
        if (output.length <= maxProcessedPhotoBytes) {
          const processedMetadata = await sharp(output, { limitInputPixels: maxPhotoPixels }).metadata();
          return {
            bytes: output,
            width: processedMetadata.width,
            height: processedMetadata.height,
            sizeBytes: output.length
          };
        }
      }
    }
  } catch {
    throw new RequestError(400, 'Photo could not be processed safely.');
  }
  throw new RequestError(413, 'Compressed photo exceeds 1 MiB.');
}

function photoMetadataView(photo) {
  if (!isObject(photo)) return undefined;
  const { photoId, width, height, sizeBytes, uploadedAt, expiresAt } = photo;
  if (typeof photoId !== 'string' || !/^[0-9a-f-]{36}$/.test(photoId) ||
    !Number.isInteger(width) || width < 1 || width > maxPhotoDimension ||
    !Number.isInteger(height) || height < 1 || height > maxPhotoDimension ||
    !Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > maxProcessedPhotoBytes ||
    typeof uploadedAt !== 'string' || typeof expiresAt !== 'number') return undefined;
  return { photoId, contentType: 'image/jpeg', width, height, sizeBytes, uploadedAt, expiresAt };
}

function parseReport(event) {
  const input = parseBody(event);
  if (!isObject(input)) throw new RequestError(400, 'A JSON report object is required.');

  const { reportType, incidentDate, incidentTime, severity } = input;
  if (typeof reportType !== 'string' || !Object.hasOwn(categories, reportType)) {
    throw new RequestError(400, 'Report type must be ACCIDENT or HAZARD.');
  }
  if (Object.keys(input).some((key) => !reportFields.has(key) && !(reportType === 'HAZARD' && key === 'severity'))) {
    throw new RequestError(400, 'The report contains an unsupported field.');
  }
  const photoInput = Object.hasOwn(input, 'photo') ? parsePhotoPayload(input.photo) : null;

  const category = cleanText(input.category, 'Category', 50);
  if (!categories[reportType].has(category)) throw new RequestError(400, 'Category does not match the report type.');
  if (!isCalendarDate(incidentDate)) throw new RequestError(400, 'Incident date must be a real date in YYYY-MM-DD format.');
  if (typeof incidentTime !== 'string' || !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(incidentTime)) {
    throw new RequestError(400, 'Incident time must be in 24-hour HH:mm format.');
  }
  if (reportType === 'HAZARD' && !severities.has(severity)) {
    throw new RequestError(400, 'Hazard severity must be LOW, MEDIUM, HIGH, or CRITICAL.');
  }

  const report = {
    reportType,
    category,
    location: parseLocation(input.location),
    incidentDate,
    incidentTime,
    description: cleanText(input.description, 'Description', 2000, true)
  };
  if (reportType === 'HAZARD') report.severity = severity;
  return { report, photoInput };
}

function reportView(report) {
  const {
    reportId, reportType, category, location, incidentDate, incidentTime, description,
    severity, status, verified, createdAt, photo
  } = report;
  const { label, latitude, longitude } = location ?? {};
  return {
    reportId, reportType, category, location: { label, latitude, longitude },
    incidentDate, incidentTime, description, severity, status, verified, createdAt,
    ...(photoMetadataView(photo) && { photo: photoMetadataView(photo) })
  };
}

function isKeyString(value, maxBytes) {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= maxBytes && !unsafeText.test(value);
}

function parsePage(query, userId) {
  const { limit, cursor } = query;
  if (Object.keys(query).some((key) => key !== 'limit' && key !== 'cursor')) {
    throw new RequestError(400, 'Only limit and cursor are supported.');
  }
  if (limit !== undefined && (typeof limit !== 'string' || !/^[1-9][0-9]?$/.test(limit) || Number(limit) > maxLimit)) {
    throw new RequestError(400, 'Limit must be an integer from 1 to 50.');
  }

  const page = { Limit: limit === undefined ? defaultLimit : Number(limit) };
  if (cursor === undefined) return page;

  try {
    if (typeof cursor !== 'string' || cursor.length > 8192 || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
      throw new Error('Invalid cursor encoding');
    }
    const bytes = Buffer.from(cursor, 'base64url');
    if (bytes.toString('base64url') !== cursor) throw new Error('Invalid cursor encoding');
    const position = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!Array.isArray(position) || position.length !== 3) throw new Error('Invalid cursor shape');
    const [owner, createdAt, reportId] = position;
    if (owner !== userId || !isKeyString(createdAt, 1024) || !isKeyString(reportId, 2048)) {
      throw new Error('Invalid cursor position');
    }
    page.ExclusiveStartKey = { userId, createdAt, reportId };
    return page;
  } catch {
    throw new RequestError(400, 'The report history cursor is invalid.');
  }
}

function nextCursor(key, userId) {
  if (!key || Object.keys(key).length === 0) return null;
  if (key.userId !== userId || !isKeyString(key.createdAt, 1024) || !isKeyString(key.reportId, 2048)) {
    throw new Error('Invalid report index key');
  }
  return Buffer.from(JSON.stringify([userId, key.createdAt, key.reportId])).toString('base64url');
}

async function submitReport(event, client, tableName, userId, s3, photoBucket, clock) {
  if (Object.keys(event.queryStringParameters ?? {}).length > 0) {
    throw new RequestError(400, 'POST /reports does not accept query parameters.');
  }
  const parsed = parseReport(event);
  const report = {
    ...parsed.report,
    userId,
    status: 'PENDING',
    verified: false,
    createdAt: new Date(clock()).toISOString()
  };

  for (let attempt = 0; attempt < 3; attempt++) {
    const item = { ...report, reportId: randomUUID() };
    let objectKey;
    let processedPhoto;
    if (parsed.photoInput) {
      if (!photoBucket || !s3) throw new RequestError(500, 'Photo uploads are unavailable.');
      processedPhoto = await processPhoto(parsed.photoInput);
      const photoId = randomUUID();
      objectKey = `reports/${item.reportId}/${photoId}.jpg`;
      item.photo = {
        photoId,
        objectKey,
        contentType: 'image/jpeg',
        width: processedPhoto.width,
        height: processedPhoto.height,
        sizeBytes: processedPhoto.sizeBytes,
        uploadedAt: item.createdAt,
        expiresAt: Math.floor((Date.parse(item.createdAt) + photoRetentionSeconds * 1000) / 1000)
      };
      try {
        await s3.send(new PutObjectCommand({
          Bucket: photoBucket,
          Key: objectKey,
          Body: processedPhoto.bytes,
          ContentType: 'image/jpeg',
          CacheControl: 'private, no-store',
          ContentDisposition: 'inline',
          ServerSideEncryption: 'AES256',
          Metadata: { reportId: item.reportId, photoId }
        }));
      } catch {
        throw new RequestError(503, 'Photo upload could not be completed. Retry the report.');
      }
    }
    try {
      await client.send(new PutCommand({
        TableName: tableName,
        Item: item,
        ConditionExpression: 'attribute_not_exists(reportId)'
      }));
      return json(201, { report: reportView(item) });
    } catch (error) {
      if (objectKey) {
        try {
          await s3.send(new DeleteObjectCommand({ Bucket: photoBucket, Key: objectKey }));
        } catch {
          // The object is subject to the bucket lifecycle rule; preserve the original response.
        }
      }
      if (error?.name !== 'ConditionalCheckFailedException') throw error;
    }
  }
  throw new Error('Could not allocate a report ID');
}

async function listReports(event, client, tableName, userId) {
  const page = parsePage(event.queryStringParameters ?? {}, userId);
  const { Items = [], LastEvaluatedKey } = await client.send(new QueryCommand({
    TableName: tableName,
    IndexName: userIndex,
    KeyConditionExpression: 'userId = :userId',
    ExpressionAttributeValues: { ':userId': userId },
    ScanIndexForward: false,
    ...page
  }));
  return json(200, {
    reports: Items.filter((item) => item.userId === userId).map(reportView),
    nextCursor: nextCursor(LastEvaluatedKey, userId)
  });
}

function isAdminGroup(groups) {
  if (typeof groups === 'string' && groups.startsWith('[') && groups.endsWith(']')) {
    groups = groups.slice(1, -1).split(' ');
  }
  return Array.isArray(groups) && groups.every(group =>
    typeof group === 'string' && /^[\p{L}\p{M}\p{S}\p{N}\p{P}]{1,128}$/u.test(group)
  ) && groups.includes('Admins');
}

async function retrieveReportPhoto(event, client, tableName, s3, photoBucket, presign, clock, issuer, clientId) {
  if (!photoBucket || !s3 || !presign) throw new RequestError(500, 'Photo retrieval is unavailable.');
  if (Object.keys(event.queryStringParameters ?? {}).length > 0 || event.body) {
    throw new RequestError(400, 'Photo retrieval does not accept query parameters or a body.');
  }
  const reportId = event.pathParameters?.reportId;
  if (!isKeyString(reportId, 2048) || reportId.length > 128) {
    throw new RequestError(400, 'A valid report ID is required.');
  }
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  const userId = getUserId(event, issuer, clientId);
  if (!userId) throw new RequestError(401, 'Unauthorized.');

  const { Item } = await client.send(new GetCommand({
    TableName: tableName,
    Key: { reportId },
    ConsistentRead: true
  }));
  if (!Item || (Item.userId !== userId && !isAdminGroup(claims['cognito:groups']))) {
    throw new RequestError(404, 'Photo unavailable.');
  }
  const photo = photoMetadataView(Item.photo);
  if (!photo || typeof Item.photo?.objectKey !== 'string' ||
    !/^reports\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/.test(Item.photo.objectKey) ||
    Item.photo.objectKey !== `reports/${reportId}/${photo.photoId}.jpg`) {
    throw new RequestError(404, 'Photo unavailable.');
  }
  if (!Number.isInteger(Item.photo.expiresAt) || Item.photo.expiresAt <= Math.floor(clock() / 1000)) {
    throw new RequestError(410, 'Photo has expired.');
  }

  try {
    await s3.send(new HeadObjectCommand({
      Bucket: photoBucket,
      Key: Item.photo.objectKey
    }));
  } catch {
    throw new RequestError(404, 'Photo unavailable.');
  }
  const signingDate = new Date(clock());
  const urlExpiresIn = Math.min(photoViewSeconds, photo.expiresAt - Math.floor(signingDate.getTime() / 1000));
  if (urlExpiresIn <= 0) throw new RequestError(410, 'Photo has expired.');
  const url = await presign(s3, new GetObjectCommand({
    Bucket: photoBucket,
    Key: Item.photo.objectKey,
    ResponseContentType: 'image/jpeg',
    ResponseContentDisposition: 'inline',
    ResponseCacheControl: 'private, no-store'
  }), { expiresIn: urlExpiresIn, signingDate });
  return json(200, { photo: { ...photo, url, urlExpiresIn } });
}

export function createReportsHandler({
  env = process.env,
  dynamo,
  s3,
  presign = getSignedUrl,
  clock = Date.now
} = {}) {
  const {
    AWS_REGION: region,
    REPORTS_TABLE: tableName,
    COGNITO_USER_POOL_ID: poolId,
    COGNITO_APP_CLIENT_ID: clientId,
    REPORT_PHOTOS_BUCKET: photoBucket
  } = env;
  const configured = Boolean(region && tableName && poolId?.startsWith(region + '_') && clientId);
  const issuer = 'https://cognito-idp.' + region + '.amazonaws.com/' + poolId;
  const client = dynamo ?? DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
  const photoClient = s3 ?? (photoBucket ? new S3Client({ region }) : null);

  return async function reportsHandler(event) {
    if (event?.version !== '2.0') return json(400, { message: 'Unsupported request format.' });
    if (!configured) return json(500, { message: 'Unable to process the reports request.' });
    const userId = getUserId(event, issuer, clientId);
    if (!userId) return json(401, { message: 'Unauthorized.' }, { 'www-authenticate': 'Bearer' });

    const method = event.requestContext?.http?.method;
    try {
      if (event.routeKey === 'POST /reports' && method === 'POST') {
        return await submitReport(event, client, tableName, userId, photoClient, photoBucket, clock);
      }
      if (event.routeKey === 'GET /reports/me' && method === 'GET') {
        return await listReports(event, client, tableName, userId);
      }
      if (event.routeKey === 'GET /reports/{reportId}/photo' && method === 'GET') {
        return await retrieveReportPhoto(
          event, client, tableName, photoClient, photoBucket, presign,
          clock, issuer, clientId
        );
      }
      return json(404, { message: 'Route not found.' });
    } catch (error) {
      if (error instanceof RequestError) return json(error.status, { message: error.message });
      return json(500, { message: 'Unable to process the reports request.' });
    }
  };
}

export const handler = createReportsHandler();
