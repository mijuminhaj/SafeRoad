import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

const hour = 3600000;
const day = 24 * hour;
const retention = 7 * day;
const rateId = 'rate';
const prefix = 'sim_';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const validId = id => typeof id === 'string' && id.startsWith(prefix) && uuid.test(id.slice(prefix.length));
const historyFields = ['userId', 'sosId', 'requestId', 'createdAt', 'expiresAt', 'recipientMasked', 'deliveryStatus', 'deliveryMode'];

function projection(fields) {
  const names = Object.fromEntries(fields.map(field => ['#' + field, field]));
  return { ProjectionExpression: Object.keys(names).join(', '), ExpressionAttributeNames: names };
}

class Problem extends Error {
  constructor(status, message, headers = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

function json(statusCode, body, headers = {}) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
    body: JSON.stringify(body),
  };
}

function subject(event, issuer, app, now) {
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  const exp = claims?.exp;
  const expiry = typeof exp === 'string' && /^[1-9]\d{0,15}$/.test(exp) ? Number(exp) : exp;
  if (claims?.token_use !== 'access' || claims.iss !== issuer || claims.client_id !== app ||
      typeof claims.sub !== 'string' || !/^[^\s\p{C}]{1,256}$/u.test(claims.sub) ||
      !Number.isSafeInteger(expiry) || expiry <= Math.floor(now / 1000)) {
    throw new Problem(401, 'Unauthorized.', { 'www-authenticate': 'Bearer' });
  }
  return claims.sub;
}

function parseRequest({ body, headers, isBase64Encoded }) {
  if (headers?.['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new Problem(415, 'Send application/json.');
  }
  if (typeof body !== 'string') throw new Problem(400, 'Missing request ID.');
  if (body.length > 1368) throw new Problem(413, 'Maximum body size is 1 KiB.');
  const bytes = Buffer.from(body, isBase64Encoded ? 'base64' : 'utf8');
  if (bytes.length > 1024) throw new Problem(413, 'Maximum body size is 1 KiB.');
  try {
    if (isBase64Encoded && bytes.toString('base64') !== body) throw new Error();
    const text = new TextDecoder('utf8', { fatal: true }).decode(bytes);
    const data = JSON.parse(text);
    // A single UUID field cannot contain a comma. Reject duplicate JSON keys too.
    if (typeof data?.requestId === 'string' && uuid.test(data.requestId) &&
        Object.keys(data).length === 1 && !text.includes(',')) return data.requestId;
  } catch {
    // Discard parser details, which may contain sensitive input.
  }
  throw new Problem(400, 'Supply only requestId as a lowercase UUID v4.');
}

function view(item, userId, now) {
  if (item?.userId !== userId) return null;
  const { sosId, requestId, recipientMasked, createdAt, expiresAt, deliveryMode, deliveryStatus } = item;
  const ms = typeof createdAt === 'string' ? Date.parse(createdAt) : NaN;
  if (!validId(sosId) || requestId !== sosId.slice(prefix.length) ||
      typeof recipientMasked !== 'string' || !/^•••• \d{4}$/.test(recipientMasked) ||
      deliveryMode !== 'SIMULATION' || deliveryStatus !== 'SIMULATED' ||
      !Number.isFinite(ms) || new Date(ms).toISOString() !== createdAt ||
      expiresAt !== Math.floor((ms + retention) / 1000) || expiresAt * 1000 <= now) return null;
  return { sosId, requestId, createdAt, expiresAt, recipientMasked, deliveryMode, deliveryStatus };
}

async function read(client, table, key, fields) {
  const { Item } = await client.send(new GetCommand({
    TableName: table, Key: key, ConsistentRead: true, ...projection(fields),
  }));
  return Item;
}

async function maskedContact(ctx) {
  const profile = await read(ctx.client, ctx.profiles, { userId: ctx.userId }, ['emergencyContact']);
  const phone = profile?.emergencyContact;
  if (typeof phone !== 'string' || !/^\+[1-9]\d{6,14}$/.test(phone)) {
    throw new Problem(409, 'Configure an emergency contact in Profile before simulating.');
  }
  return '•••• ' + phone.slice(-4);
}

function nextRate(previous, userId, limits, now) {
  if (previous && (previous.userId !== userId || previous.sosId !== rateId ||
      typeof previous.revision !== 'string' || !uuid.test(previous.revision) ||
      !Array.isArray(previous.attemptTimes) || !previous.attemptTimes.every(Number.isSafeInteger))) {
    throw new Error('Invalid quota state');
  }
  const times = (previous?.attemptTimes ?? []).filter(time => time > now - day).sort((a, b) => b - a);
  const until = Math.max(
    (times[0] ?? -Infinity) + limits.cooldown * 1000,
    (times[limits.hourly - 1] ?? -Infinity) + hour,
    (times[limits.daily - 1] ?? -Infinity) + day
  );
  if (until > now) {
    throw new Problem(429, 'Simulation limit reached. Try later.', {
      'retry-after': String(Math.ceil((until - now) / 1000)),
    });
  }
  return {
    userId, sosId: rateId, revision: randomUUID(), attemptTimes: [now, ...times],
    expiresAt: Math.ceil((now + day) / 1000),
  };
}

async function current(ctx, sosId) {
  const item = await read(ctx.client, ctx.table, { userId: ctx.userId, sosId }, historyFields);
  return item?.sosId === sosId ? view(item, ctx.userId, ctx.clock()) : null;
}

async function simulate(ctx, requestId) {
  const { userId, client, table, limits, clock } = ctx;
  const sosId = prefix + requestId;
  // Rate snapshot first: a winner already reflected in this snapshot will also
  // be visible in the following consistent replay lookup.
  for (let attempt = 0; attempt < 3; attempt++) {
    const previous = await read(client, table, { userId, sosId: rateId },
      ['userId', 'sosId', 'revision', 'attemptTimes']);
    const existing = await current(ctx, sosId);
    if (existing) return json(200, { sos: existing, created: false });
    const now = clock();
    const rate = nextRate(previous, userId, limits, now);
    const item = {
      userId, sosId, requestId, recipientMasked: await maskedContact(ctx),
      createdAt: new Date(now).toISOString(), expiresAt: Math.floor((now + retention) / 1000),
      deliveryMode: 'SIMULATION', deliveryStatus: 'SIMULATED',
    };
    try {
      await client.send(new TransactWriteCommand({
        TransactItems: [
          { Put: {
            TableName: table, Item: item,
            ConditionExpression: 'attribute_not_exists(sosId) OR expiresAt <= :now',
            ExpressionAttributeValues: { ':now': Math.floor(now / 1000) },
          } },
          { Put: {
            TableName: table, Item: rate,
            ...(previous ? {
              ConditionExpression: '#rev = :revision',
              ExpressionAttributeNames: { '#rev': 'revision' },
              ExpressionAttributeValues: { ':revision': previous.revision },
            } : { ConditionExpression: 'attribute_not_exists(sosId)' }),
          } },
        ],
      }));
      return json(201, { sos: view(item, userId, now), created: true });
    } catch (error) {
      if (error.name !== 'TransactionCanceledException' && error.name !== 'TransactionConflictException') throw error;
      if (attempt < 2) await delay(20 * (attempt + 1));
    }
  }
  const winner = await current(ctx, sosId);
  if (winner) return json(200, { sos: winner, created: false });
  throw new Problem(503, 'Simulation unconfirmed. Retry with the same request ID.');
}

function sign(ctx, id) {
  return createHmac('sha256', ctx.key).update(JSON.stringify(['sos-v1', ctx.userId, id])).digest('base64url');
}

function startKey(ctx, cursor) {
  if (cursor === undefined) return undefined;
  if (typeof cursor === 'string' && cursor.length === 84) {
    const [sosId, mac] = cursor.split('.');
    if (validId(sosId) && /^[A-Za-z0-9_-]{43}$/.test(mac) &&
        timingSafeEqual(Buffer.from(mac), Buffer.from(sign(ctx, sosId)))) {
      return { userId: ctx.userId, sosId };
    }
  }
  throw new Problem(400, 'Invalid history cursor.');
}

async function history(ctx, query) {
  const { limit = '20', cursor } = query;
  if (Object.keys(query).some(k => !['limit', 'cursor'].includes(k)) ||
      typeof limit !== 'string' || !/^[1-9]\d?$/.test(limit) || Number(limit) > 50) {
    throw new Problem(400, 'Use only cursor and a limit from 1 to 50.');
  }
  const { Items = [], LastEvaluatedKey: last } = await ctx.client.send(new QueryCommand({
    TableName: ctx.table, ConsistentRead: true, Limit: Number(limit),
    ExclusiveStartKey: startKey(ctx, cursor),
    KeyConditionExpression: 'userId = :user AND begins_with(sosId, :prefix)',
    FilterExpression: 'expiresAt > :now',
    ExpressionAttributeValues: { ':user': ctx.userId, ':prefix': prefix, ':now': Math.floor(ctx.clock() / 1000) },
    Select: 'SPECIFIC_ATTRIBUTES', ...projection(historyFields),
  }));
  const now = ctx.clock();
  const items = Items.map(item => view(item, ctx.userId, now)).filter(Boolean);
  let nextCursor = null;
  if (last && Object.keys(last).length) {
    if (last.userId !== ctx.userId || !validId(last.sosId)) throw new Error('Invalid position');
    nextCursor = last.sosId + '.' + sign(ctx, last.sosId);
  }
  return json(200, { items, nextCursor });
}

function setting(value, fallback, maximum) {
  if (value === undefined) return fallback;
  return typeof value === 'string' && /^[1-9]\d{0,4}$/.test(value) && Number(value) <= maximum ? Number(value) : null;
}

export function createSosHandler({ env = process.env, dynamo, clock = Date.now } = {}) {
  const { AWS_REGION: region, COGNITO_USER_POOL_ID: pool, COGNITO_APP_CLIENT_ID: app,
    USER_PROFILES_TABLE: profiles, SOS_TABLE: table, SOS_CURSOR_KEY: secret } = env;
  const limits = {
    cooldown: setting(env.SOS_COOLDOWN_SECONDS, 60, 86400),
    hourly: setting(env.SOS_HOURLY_LIMIT, 3, 100),
    daily: setting(env.SOS_DAILY_LIMIT, 10, 1000),
  };
  const key = typeof secret === 'string' && /^[A-Za-z0-9_-]{43}$/.test(secret) ? Buffer.from(secret, 'base64url') : null;
  const configured = region && pool?.startsWith(region + '_') && app && profiles && table && profiles !== table &&
    key?.length === 32 && key.toString('base64url') === secret && Object.values(limits).every(Boolean);
  const client = dynamo ?? DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
  const issuer = 'https://cognito-idp.' + region + '.amazonaws.com/' + pool;

  return async function sosHandler(event) {
    try {
      if (event?.version !== '2.0') throw new Problem(400, 'Unsupported request format.');
      if (!configured) throw new Problem(500, 'SOS simulation unavailable.');
      const userId = subject(event, issuer, app, clock());
      const ctx = { userId, table, profiles, key, limits, client, clock };
      const method = event.requestContext.http?.method;
      const route = event.routeKey;
      const query = event.queryStringParameters ?? {};
      if (method === 'GET' && route === 'GET /sos' && !event.body) return await history(ctx, query);
      if (Object.keys(query).length) throw new Problem(400, 'Unexpected query parameters.');
      if (method === 'POST' && route === 'POST /sos') return await simulate(ctx, parseRequest(event));
      if (method === 'GET' && route === 'GET /sos/{sosId}' && !event.body) {
        const id = event.pathParameters?.sosId;
        if (!validId(id)) throw new Problem(400, 'Invalid simulation ID.');
        const sos = await current(ctx, id);
        if (!sos) throw new Problem(404, 'Simulation unavailable.');
        return json(200, { sos });
      }
      if (method === 'GET' && event.body) throw new Problem(400, 'Unexpected request body.');
      throw new Problem(404, 'Route not found.');
    } catch (error) {
      if (error instanceof Problem) return json(error.status, { message: error.message }, error.headers);
      console.error('SOS_SIMULATION_OPERATION_FAILED');
      return json(503, { message: 'Simulation unavailable. Retry any submission with the same request ID.' });
    }
  };
}

export const handler = createSosHandler();
