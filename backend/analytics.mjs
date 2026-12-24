import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand, BatchGetCommand } from '@aws-sdk/lib-dynamodb';
import { setTimeout as wait } from 'node:timers/promises';
import { periods, day, isoDay } from './analytics-domain.mjs';
import { aggregate } from './analytics-aggregation.mjs';

function response(statusCode, body) {
  return { statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store',
    ...(statusCode === 401 && { 'www-authenticate': 'Bearer' }) }, body: JSON.stringify(body) };
}
const fail = (status, code, message) => response(status, { code, message });

function parse(event, now) {
  if (event.body || event.isBase64Encoded || (event.rawQueryString?.length ?? 0) > 256) return null;
  const params = new URLSearchParams(event.rawQueryString ?? event.queryStringParameters ?? {});
  const query = {};
  for (const [key, value] of params) {
    if (!['from', 'to', 'interval'].includes(key) || Object.hasOwn(query, key)) return null;
    query[key] = value;
  }
  return periods(query, now);
}

const fields = ['reportId', 'createdAt', 'status', 'verified', 'category', 'severity', 'reportType'];
function projection(geo) {
  const names = geo ? [...fields, 'location', 'latitude', 'longitude', 'userId'] : fields;
  return {
    ExpressionAttributeNames: Object.fromEntries(names.map(name => ['#' + name, name])),
    ProjectionExpression: fields.map(name => '#' + name).join(', ') +
      (geo ? ', #location.#latitude, #location.#longitude, #userId' : '')
  };
}

// Read the requested range first, then only the uncovered portions of the fixed month.
function ranges({ period, fixed }) {
  const result = [{ from: period.from, to: period.to, main: true }];
  if (fixed.to < period.from || fixed.from > period.to) result.push(fixed);
  else {
    if (fixed.from < period.from) result.push({ from: fixed.from, to: isoDay(Date.parse(period.from) - day) });
    if (fixed.to > period.to) result.push({ from: isoDay(Date.parse(period.to) + day), to: fixed.to });
  }
  return result;
}

class Limit extends Error {}
async function read(client, table, windows, now, signal) {
  const seen = new Set();
  const items = [];
  let candidates = 2000;
  let pages = 40;
  let reads = 3000;
  let batches = 80;
  let mainDone = false;
  const check = () => {
    if (signal.aborted) throw new Limit('TIME_LIMIT');
  };
  const send = async command => {
    check();
    const result = await client.send(command, { abortSignal: signal });
    check();
    return result;
  };
  async function hydrate(keys, geo) {
    for (let attempt = 0; keys.size; attempt++) {
      if (attempt > 2) throw new Limit('UNPROCESSED_ITEMS');
      if (reads < keys.size || batches-- <= 0) throw new Limit('READ_LIMIT');
      if (attempt) await wait(attempt * 25, undefined, { signal });
      reads -= keys.size;
      const result = await send(new BatchGetCommand({ RequestItems: {
        [table]: { Keys: [...keys.keys()].map(reportId => ({ reportId })), ConsistentRead: true, ...projection(geo) }
      } }));
      const pending = new Map();
      for (const { reportId } of result.UnprocessedKeys?.[table]?.Keys ?? []) {
        if (!keys.has(reportId)) throw new Limit('INVALID_RECORDS');
        pending.set(reportId, keys.get(reportId));
      }
      for (const item of result.Responses?.[table] ?? []) {
        if (!keys.has(item.reportId) || pending.has(item.reportId)) throw new Limit('INVALID_RECORDS');
        const indexed = keys.get(item.reportId);
        keys.delete(item.reportId);
        if (item.status !== 'APPROVED' || item.verified !== true) continue;
        if (item.createdAt !== indexed) throw new Limit('INVALID_RECORDS');
        items.push(item);
      }
      keys = pending;
    }
  }

  let reason = null;
  try {
    for (const range of ranges(windows)) {
      const from = range.from + 'T00:00:00.000Z';
      const through = new Date(Math.min(now, Date.parse(range.to) + day - 1)).toISOString();
      let cursor;
      const positions = new Set();
      do {
        if (!candidates) throw new Limit('PROCESSING_LIMIT');
        if (pages-- <= 0) throw new Limit('READ_LIMIT');
        const limit = Math.min(100, candidates);
        const page = await send(new QueryCommand({
          TableName: table, IndexName: 'StatusCreatedAtIndex', Limit: limit,
          KeyConditionExpression: '#status = :approved AND #createdAt BETWEEN :from AND :through',
          ExpressionAttributeNames: { '#status': 'status', '#createdAt': 'createdAt', '#reportId': 'reportId' },
          ExpressionAttributeValues: { ':approved': 'APPROVED', ':from': from, ':through': through },
          Select: 'SPECIFIC_ATTRIBUTES', ProjectionExpression: '#reportId, #createdAt',
          ScanIndexForward: false, ExclusiveStartKey: cursor
        }));
        if (!Array.isArray(page.Items) || page.Items.length > limit) throw new Limit('INVALID_RECORDS');
        candidates -= page.Items.length;
        const groups = [new Map(), new Map()];
        for (const { reportId, createdAt } of page.Items) {
          if (typeof reportId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(reportId) ||
              typeof createdAt !== 'string' || createdAt < from || createdAt > through ||
              !Number.isFinite(Date.parse(createdAt)) || new Date(createdAt).toISOString() !== createdAt) {
            throw new Limit('INVALID_RECORDS');
          }
          if (seen.has(reportId)) continue;
          seen.add(reportId);
          const date = createdAt.slice(0, 10);
          const geo = date >= windows.fixed.from && date <= windows.fixed.to;
          groups[Number(geo)].set(reportId, createdAt);
        }
        await hydrate(groups[0], false);
        await hydrate(groups[1], true);
        cursor = page.LastEvaluatedKey;
        if (cursor && !Object.keys(cursor).length) cursor = undefined;
        if (cursor) {
          const key = JSON.stringify([cursor.reportId, cursor.createdAt]);
          if (cursor.status !== 'APPROVED' || positions.has(key)) throw new Limit('READ_LIMIT');
          positions.add(key);
        }
      } while (cursor);
      if (range.main) mainDone = true;
    }
    check();
  } catch (error) {
    if (signal.aborted) reason = 'TIME_LIMIT';
    else if (error instanceof Limit) reason = error.message;
    else throw error;
  }
  return aggregate(windows, items, reason, now, mainDone);
}

export function createAnalyticsHandler({ env = process.env, dynamo, clock = Date.now } = {}) {
  const { AWS_REGION: region, REPORTS_TABLE: table, COGNITO_USER_POOL_ID: pool, COGNITO_APP_CLIENT_ID: clientId } = env;
  const client = dynamo ?? DynamoDBDocumentClient.from(new DynamoDBClient({ region, maxAttempts: 1 }));
  return async (event, context) => {
    if (!region || !table || !pool?.startsWith(region + '_') || !clientId) {
      return fail(500, 'CONFIGURATION', 'Analytics unavailable.');
    }
    const now = clock();
    const claims = event?.requestContext?.authorizer?.jwt?.claims;
    if (event?.version !== '2.0' || claims?.token_use !== 'access' || claims.client_id !== clientId ||
        claims.iss !== 'https://cognito-idp.' + region + '.amazonaws.com/' + pool ||
        typeof claims.sub !== 'string' || !/^[^\s\p{C}]{1,256}$/u.test(claims.sub) ||
        !['number', 'string'].includes(typeof claims.exp) || !/^[1-9]\d{0,15}$/.test(claims.exp) ||
        !Number.isSafeInteger(Number(claims.exp)) || Number(claims.exp) <= now / 1000) {
      return fail(401, 'UNAUTHORIZED', 'Unauthorized.');
    }
    if (event.requestContext.http?.method !== 'GET') return fail(405, 'METHOD', 'GET required.');
    if (event.routeKey !== 'GET /analytics') return fail(404, 'ROUTE', 'Route not found.');
    const windows = parse(event, now);
    if (!windows) return fail(400, 'INVALID_FILTERS', 'Check UTC dates and interval.');
    const ms = Math.min(12000, (context?.getRemainingTimeInMillis?.() ?? 15000) - 1500);
    if (ms <= 0) return fail(503, 'TIME_LIMIT', 'Analytics unavailable.');
    try {
      return response(200, await read(client, table, windows, now, AbortSignal.timeout(ms)));
    } catch (error) {
      return error?.$retryable?.throttling
        ? fail(429, 'THROTTLED', 'Retry later.')
        : fail(503, 'ANALYTICS_UNAVAILABLE', 'Analytics unavailable.');
    }
  };
}
export const handler = createAnalyticsHandler();
