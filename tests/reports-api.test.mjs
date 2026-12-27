import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { SourceTextModule, SyntheticModule, createContext } from 'node:vm';
import { makeReport } from '../src/api/reportFields.js';
import { createReportsHandler } from '../backend/reports.mjs';

const source = await readFile(new URL('../src/api/reports.js', import.meta.url), 'utf8');
const baseUrl = 'https://reports.example.test/stage';
const alice = { accountId: 'alice' };
const env = {
  AWS_REGION: 'us-east-1',
  COGNITO_USER_POOL_ID: 'us-east-1_fixture',
  COGNITO_APP_CLIENT_ID: 'fixture-client',
  REPORTS_TABLE: 'fixture-reports'
};

function sessionFor(accountId) {
  return {
    tokens: {
      accessToken: {
        payload: { token_use: 'access', sub: accountId },
        toString: () => 'fixture-access-' + accountId
      },
      idToken: { toString: () => assert.fail('The client must use the access token') }
    }
  };
}

async function loadClient(fetch, auth = async () => sessionFor('alice')) {
  const context = createContext({ URL, fetch });
  const amplify = new SyntheticModule(['fetchAuthSession'], function () {
    this.setExport('fetchAuthSession', auth);
  }, { context });
  const client = new SourceTextModule(source, {
    context,
    initializeImportMeta(meta) {
      meta.env = { VITE_API_BASE_URL: baseUrl + '/' };
    }
  });
  await client.link((specifier) => {
    assert.equal(specifier, 'aws-amplify/auth');
    return amplify;
  });
  await client.evaluate();
  return client.namespace;
}

function fields(overrides = {}) {
  return new Map(Object.entries({
    category: 'Vehicle Collision',
    location: '  Main Street  ',
    incidentDate: '2024-02-29',
    incidentTime: '23:59',
    description: '  Cafe\u0301\r\n\tSecond line  ',
    ...overrides
  }));
}

function mockReportsApi() {
  const items = [];
  const requests = [];
  const handler = createReportsHandler({
    env,
    dynamo: {
      async send({ input }) {
        if (input.Item) {
          items.unshift(input.Item);
          return {};
        }
        const owner = input.ExpressionAttributeValues[':userId'];
        const reports = items.filter((item) => item.userId === owner);
        const start = input.ExclusiveStartKey
          ? reports.findIndex((item) => item.reportId === input.ExclusiveStartKey.reportId) + 1
          : 0;
        const page = reports.slice(start, start + input.Limit);
        const last = page.at(-1);
        return {
          Items: page,
          LastEvaluatedKey: start + page.length < reports.length
            ? { userId: owner, reportId: last.reportId, createdAt: last.createdAt }
            : undefined
        };
      }
    }
  });

  return {
    items,
    requests,
    async fetch(url, { method, headers, body, cache, credentials, redirect }) {
      const path = method === 'POST' ? '/reports' : '/reports/me';
      assert.equal(url.origin + url.pathname, baseUrl + path);
      assert.equal(headers.Accept, 'application/json');
      assert.equal(cache, 'no-store');
      assert.equal(credentials, 'omit');
      assert.equal(redirect, 'error');
      const subject = /^Bearer fixture-access-(.+)$/.exec(headers.Authorization)?.[1];
      assert.ok(subject);
      const query = Object.fromEntries(url.searchParams);
      requests.push({ method, query, body: body && JSON.parse(body) });
      const result = await handler({
        version: '2.0',
        routeKey: method + ' ' + path,
        headers: { 'content-type': headers['Content-Type'] },
        queryStringParameters: query,
        body,
        requestContext: {
          http: { method },
          authorizer: {
            jwt: { claims: {
              token_use: 'access',
              sub: subject,
              client_id: env.COGNITO_APP_CLIENT_ID,
              iss: 'https://cognito-idp.us-east-1.amazonaws.com/' + env.COGNITO_USER_POOL_ID,
              exp: Math.floor(Date.now() / 1000) + 3600
            } }
          }
        }
      });
      return new Response(result.body, { status: result.statusCode });
    }
  };
}

test('both form payloads round-trip through the Reports handler and history is private and paginated', async () => {
  const api = mockReportsApi();
  let activeAccount = 'alice';
  const client = await loadClient(api.fetch, async () => sessionFor(activeAccount));

  const accident = makeReport('ACCIDENT', fields({ severity: 'LOW', photo: 'ignored' }));
  const hazard = makeReport('HAZARD', fields({ category: 'Pothole', severity: 'CRITICAL' }));
  const first = await client.submitReport(accident, alice);
  const second = await client.submitReport(hazard, alice);
  assert.deepEqual(api.requests[0].body, {
    reportType: 'ACCIDENT',
    category: 'Vehicle Collision',
    location: { label: 'Main Street' },
    incidentDate: '2024-02-29',
    incidentTime: '23:59',
    description: 'Café\n\tSecond line'
  });
  assert.deepEqual(api.requests[1].body, hazard);
  assert.equal(second.severity, 'CRITICAL');
  assert.equal(first.status, 'PENDING');
  assert.equal(second.verified, false);
  assert.equal(Object.hasOwn(first, 'userId'), false);

  for (let index = 0; index < 20; index++) await client.submitReport(accident, alice);
  api.items.find((item) => item.reportId === first.reportId).status = 'APPROVED';

  activeAccount = 'bob';
  const bob = { accountId: 'bob' };
  assert.equal((await client.loadReportHistory(bob)).total, 0);
  await client.submitReport(hazard, bob);
  await assert.rejects(client.loadReportHistory(alice), /account changed/);

  activeAccount = 'alice';
  const history = await client.loadReportHistory(alice);
  assert.equal(history.total, 22);
  assert.equal(history.pending, 21);
  assert.equal(history.approved, 1);
  assert.equal(history.reports.at(-1).reportId, first.reportId);
  assert.equal(history.reports.at(-2).reportId, second.reportId);
  assert.deepEqual(api.requests.at(-2).query, {});
  assert.deepEqual(Object.keys(api.requests.at(-1).query), ['cursor']);
});

test('validates the form contract before submission', () => {
  for (const [input, message] of [
    [{ category: 'Pothole' }, /category/],
    [{ incidentDate: '2023-02-29' }, /real date/],
    [{ incidentDate: '0000-01-01' }, /real date/],
    [{ incidentTime: '24:00' }, /24-hour/],
    [{ location: '  ' }, /1 to 200/],
    [{ location: 'x'.repeat(201) }, /1 to 200/],
    [{ location: 'a\u2028b' }, /unsupported characters/],
    [{ description: 'x'.repeat(2001) }, /1 to 2000/],
    [{ description: 'a\u202eb' }, /unsupported characters/]
  ]) {
    assert.throws(() => makeReport('ACCIDENT', fields(input)), message);
  }
  assert.throws(() => makeReport('HAZARD', fields({ category: 'Pothole', severity: 'Low' })), /severity/);
  assert.equal(makeReport('ACCIDENT', fields({ description: '😀'.repeat(2000) })).description.length, 4000);
});

test('continues through empty pages and guards against repeated cursors', async () => {
  const cursor = 'fixture-opaque_cursor';
  let calls = 0;
  const client = await loadClient(async (url) => {
    assert.equal(url.searchParams.get('cursor'), calls === 0 ? null : cursor);
    calls++;
    return Response.json({ reports: [], nextCursor: calls === 1 ? cursor : null });
  });
  assert.equal((await client.loadReportHistory(alice)).total, 0);
  assert.equal(calls, 2);

  const looping = await loadClient(async () => Response.json({ reports: [], nextCursor: cursor }));
  await assert.rejects(looping.loadReportHistory(alice), /invalid report data/);
});

test('requires the active access token and aborts before sending a stale request', async () => {
  let requested = false;
  const fetch = async () => { requested = true; };
  const expired = await loadClient(fetch, async () => ({ tokens: { idToken: sessionFor('alice').tokens.idToken } }));
  await assert.rejects(expired.loadReportHistory(alice), /session has expired/);
  const controller = new AbortController();
  const stale = await loadClient(fetch, async () => {
    controller.abort();
    return sessionFor('alice');
  });
  await assert.rejects(stale.loadReportHistory({ ...alice, signal: controller.signal }), { name: 'AbortError' });
  assert.equal(requested, false);
});

test('handles failed and unreadable responses without exposing raw details or retrying a submission', async () => {
  const unauthorized = await loadClient(async () => new Response('fixture-private-body', { status: 401 }));
  await assert.rejects(unauthorized.loadReportHistory(alice), /Your session was rejected/);
  const oversized = await loadClient(async () => new Response('', { status: 413 }));
  await assert.rejects(oversized.loadReportHistory(alice), /report or photo exceeds the size limit/);

  const malformed = await loadClient(async () => Response.json({ reports: [{}], nextCursor: null }));
  await assert.rejects(malformed.loadReportHistory(alice), /invalid report data/);

  let attempts = 0;
  const offline = await loadClient(async () => {
    attempts++;
    throw new Error('fixture-private-network-detail');
  });
  await assert.rejects(offline.submitReport(makeReport('ACCIDENT', fields()), alice), {
    message: 'Could not confirm submission. Check My Reports before trying again.'
  });
  assert.equal(attempts, 1);
});
