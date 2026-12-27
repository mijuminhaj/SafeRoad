import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { SourceTextModule, SyntheticModule, createContext } from 'node:vm';
import { createRequire } from 'node:module';
import { createAdminReportsHandler } from '../backend/admin-reports.mjs';

const requireBackend = createRequire(new URL('../backend/package.json', import.meta.url));
const { QueryCommand, UpdateCommand } = requireBackend('@aws-sdk/lib-dynamodb');
const source = await readFile(new URL('../src/api/adminReports.js', import.meta.url), 'utf8');
const baseUrl = 'https://admin.example.test/stage';
const admin = { accountId: 'admin' };
const regular = { accountId: 'regular' };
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
        payload: {
          token_use: 'access', sub: accountId, 'cognito:groups': accountId === 'admin' ? ['Admins'] : ['Users']
        },
        toString: () => 'fixture-access-' + accountId
      },
      idToken: { toString: () => assert.fail('Admin requests must use the access token') }
    }
  };
}

async function loadClient(fetch, { auth = async () => sessionFor('admin'), dev = false, url = baseUrl + '/' } = {}) {
  const context = createContext({ URL, AbortController, AbortSignal, fetch });
  const amplify = new SyntheticModule(['fetchAuthSession'], function () {
    this.setExport('fetchAuthSession', auth);
  }, { context });
  const client = new SourceTextModule(source, {
    context,
    initializeImportMeta(meta) {
      meta.env = { VITE_API_BASE_URL: url, DEV: dev };
    }
  });
  await client.link((specifier) => {
    assert.equal(specifier, 'aws-amplify/auth');
    return amplify;
  });
  await client.evaluate();
  return client.namespace;
}

function fixtureReport(reportId, status = 'PENDING') {
  return {
    reportId, status, verified: status === 'APPROVED', reportType: 'HAZARD', category: 'Pothole',
    severity: 'HIGH', incidentDate: '2026-11-30', incidentTime: '13:12', createdAt: '2026-12-01T13:12:11.123Z',
    location: { label: 'Main Street', latitude: 0, longitude: 80, phone: '+12025550123' },
    description: 'Pothole blocks the lane.\nEmail fixture@example.test.',
    userId: 'private-owner',
    reviewedBy: 'private-reviewer'
  };
}

function mockAdminApi(records = []) {
  const items = new Map(records.map((report) => [report.reportId, report]));
  const requests = [];
  let queries = 0;
  const handler = createAdminReportsHandler({
    env,
    dynamo: {
      async send(command) {
        const { input } = command;
        if (command instanceof QueryCommand) {
          queries++;
          assert.equal(input.IndexName, 'StatusCreatedAtIndex');
          const status = input.ExpressionAttributeValues[':status'];
          const rows = [...items.values()].filter((report) => report.status === status);
          const start = input.ExclusiveStartKey
            ? rows.findIndex((report) => report.reportId === input.ExclusiveStartKey.reportId) + 1
            : 0;
          const page = rows.slice(start, start + input.Limit);
          const tail = page.at(-1);
          return {
            Items: page,
            LastEvaluatedKey: start + page.length < rows.length
              ? { status, reportId: tail.reportId, createdAt: tail.createdAt }
              : undefined
          };
        }
        assert.ok(command instanceof UpdateCommand);
        const item = items.get(input.Key.reportId);
        const values = input.ExpressionAttributeValues;
        if (item?.status !== values[':pending']) throw Object.assign(new Error('private fixture'), {
          name: 'ConditionalCheckFailedException'
        });
        Object.assign(item, {
          status: values[':status'], verified: values[':verified'],
          reviewedBy: values[':reviewer'], reviewedAt: values[':reviewedAt']
        });
        return {};
      }
    }
  });
  return {
    requests, items, get queries() { return queries; },
    async fetch(url, { method, headers, body, cache, credentials, redirect }) {
      assert.equal(cache, 'no-store');
      assert.equal(credentials, 'omit');
      assert.equal(redirect, 'error');
      assert.equal(headers.Accept, 'application/json');
      const path = url.href.slice(baseUrl.length).split('?')[0];
      const subject = /^Bearer fixture-access-(admin|regular)$/.exec(headers.Authorization)?.[1];
      assert.ok(subject);
      const query = Object.fromEntries(url.searchParams);
      const patch = method === 'PATCH';
      if (patch) {
        assert.equal(headers['Content-Type'], 'application/json');
        assert.match(path, /^\/admin\/reports\/[A-Za-z0-9_-]+$/);
      } else {
        assert.equal(path, '/admin/reports');
        assert.equal(body, undefined);
      }
      requests.push({ method, path, query, body: body && JSON.parse(body) });
      const result = await handler({
        version: '2.0',
        routeKey: patch ? 'PATCH /admin/reports/{reportId}' : 'GET /admin/reports',
        headers: { 'content-type': headers['Content-Type'] },
        queryStringParameters: query,
        pathParameters: patch ? { reportId: path.split('/').at(-1) } : undefined,
        body,
        requestContext: {
          http: { method },
          authorizer: { jwt: { claims: {
            token_use: 'access', sub: subject, client_id: env.COGNITO_APP_CLIENT_ID,
            iss: 'https://cognito-idp.us-east-1.amazonaws.com/' + env.COGNITO_USER_POOL_ID,
            exp: Math.floor(Date.now() / 1000) + 3600,
            'cognito:groups': subject === 'admin' ? '[Admins]' : '[Users]'
          } } }
        }
      });
      return new Response(result.body, { status: result.statusCode });
    }
  };
}

const photoMetadata = {
  photoId: '7a4f6cc3-14f2-4f36-ae1d-5c29b60f6c3d', contentType: 'image/jpeg',
  width: 640, height: 480, sizeBytes: 12345, uploadedAt: '2026-12-01T13:12:11.123Z', expiresAt: 1798722731
};

test('preserves sanitized photo metadata from the real handler in the dashboard queue', async () => {
  const api = mockAdminApi([
    { ...fixtureReport('with-photo'), photo: { ...photoMetadata, objectKey: 'private/path.jpg' } },
    fixtureReport('without-photo')
  ]);
  const client = await loadClient(api.fetch);
  const { queues } = client.summarizeAdminReports(await client.loadAdminReports(admin));
  const [withPhoto, withoutPhoto] = queues.PENDING;
  assert.deepEqual({ ...withPhoto.photo }, photoMetadata);
  assert.equal(Object.hasOwn(withoutPhoto, 'photo'), false);
});

test('keeps only safe photo fields and tolerates malformed metadata without losing the report', async () => {
  const client = await loadClient(async url => Response.json({
    reports: url.searchParams.get('status') === 'PENDING' ? [
      { ...fixtureReport('extra'), photo: { ...photoMetadata, objectKey: 'private', url: 'untrusted' } },
      { ...fixtureReport('invalid'), photo: { ...photoMetadata, width: -1 } }
    ] : [],
    nextCursor: null
  }));
  const [extra, invalid] = await client.loadAdminReports(admin);
  assert.deepEqual({ ...extra.photo }, photoMetadata);
  assert.equal(invalid.reportId, 'invalid');
  assert.equal(Object.hasOwn(invalid, 'photo'), false);
});

test('loads each status through the real handler and counts beyond the first API page', async () => {
  const api = mockAdminApi([
    ...Array.from({ length: 21 }, (_, index) => fixtureReport('pending-' + index)),
    fixtureReport('approved', 'APPROVED'), fixtureReport('rejected', 'REJECTED')
  ]);
  const client = await loadClient(api.fetch);
  const reports = await client.loadAdminReports(admin);
  const summary = client.summarizeAdminReports(reports);
  assert.equal(summary.total, 23);
  assert.equal(summary.queues.PENDING.length, 21);
  assert.equal(summary.queues.APPROVED.length, 1);
  assert.equal(summary.queues.REJECTED.length, 1);
  assert.equal(summary.queues.PENDING[20].reportId, 'pending-20');
  const firstPending = summary.queues.PENDING[0];
  assert.deepEqual(JSON.parse(JSON.stringify(firstPending.location)), { label: 'Main Street', latitude: 0, longitude: 80 });
  assert.equal(firstPending.description, 'Pothole blocks the lane.\nEmail [email redacted].');
  assert.equal(Object.hasOwn(firstPending, 'userId'), false);
  assert.equal(Object.hasOwn(firstPending, 'reviewedBy'), false);
  assert.equal(api.queries, 4);
  assert.deepEqual(api.requests.filter(({ query }) => query.cursor).map(({ query }) => query.status), ['PENDING']);
});

test('approves and rejects through the real handler, handles 409, and reconciles stale index reads', async () => {
  const api = mockAdminApi([fixtureReport('approve-me'), fixtureReport('reject-me')]);
  const client = await loadClient(api.fetch);
  const stale = await client.loadAdminReports(admin);
  const approval = await client.moderateAdminReport('approve-me', 'APPROVED', admin);
  const rejection = await client.moderateAdminReport('reject-me', 'REJECTED', admin);
  assert.equal(approval.verified, true);
  assert.equal(rejection.verified, false);
  assert.equal(api.items.get('approve-me').reviewedBy, 'admin');
  assert.equal(api.items.get('reject-me').reviewedAt, rejection.reviewedAt);
  assert.deepEqual(api.requests.filter(({ method }) => method === 'PATCH'), [
    { method: 'PATCH', path: '/admin/reports/approve-me', query: {}, body: { status: 'APPROVED' } },
    { method: 'PATCH', path: '/admin/reports/reject-me', query: {}, body: { status: 'REJECTED' } }
  ]);
  await assert.rejects(client.moderateAdminReport('approve-me', 'REJECTED', admin), { status: 409 });
  const fresh = await client.loadAdminReports(admin);
  const saved = new Map([['approve-me', { ...stale[0], ...approval }]]);
  const { queues, total } = client.summarizeAdminReports([...stale, ...fresh], saved);
  assert.equal(total, 2);
  assert.equal(queues.PENDING.length, 0);
  assert.equal(queues.APPROVED.length, 1);
  assert.equal(queues.REJECTED.length, 1);
  assert.equal(queues.APPROVED[0].category, 'Pothole');
  assert.equal(queues.APPROVED[0].location.label, 'Main Street');
  assert.equal(queues.APPROVED[0].description, 'Pothole blocks the lane.\nEmail [email redacted].');
});

test('development uses a real GET with a regular token and exposes only the backend status', async () => {
  const api = mockAdminApi();
  const auth = async () => sessionFor('regular');
  const dev = await loadClient(api.fetch, { dev: true, auth });
  assert.equal(await dev.checkRegularUserAdminAccess(regular), 403);
  assert.deepEqual(api.requests, [{
    method: 'GET', path: '/admin/reports', query: { status: 'PENDING', limit: '1' }, body: undefined
  }]);
  assert.equal(api.queries, 0);
  await assert.rejects(dev.loadAdminReports(regular), { status: 403 });

  const onlyStatus = await loadClient(async () => ({
    status: 200, json() { assert.fail('The check must not read response data'); }
  }), { dev: true, auth });
  assert.equal(await onlyStatus.checkRegularUserAdminAccess(regular), 200);

  const unexpected = async () => assert.fail('No request should be sent');
  const production = await loadClient(unexpected, { auth });
  await assert.rejects(production.checkRegularUserAdminAccess(regular), /development only/);
  const adminInDev = await loadClient(unexpected, { dev: true });
  await assert.rejects(adminInDev.checkRegularUserAdminAccess(admin), /regular account/);
});

test('requires the matching access-token subject, rejects unsafe inputs and cancels stale sessions', async () => {
  let requests = 0;
  const fetch = async () => { requests++; };
  const changed = await loadClient(fetch);
  await assert.rejects(changed.loadAdminReports(regular), { status: 401 });
  await assert.rejects(changed.moderateAdminReport('bad/id', 'REJECTED', admin), /valid moderation decision/);
  await assert.rejects(changed.moderateAdminReport('fixture', 'PENDING', admin), /valid moderation decision/);
  const idOnly = await loadClient(fetch, {
    auth: async () => ({ tokens: { idToken: sessionFor('admin').tokens.idToken } })
  });
  await assert.rejects(idOnly.loadAdminReports(admin), { status: 401 });
  const controller = new AbortController();
  const canceled = await loadClient(fetch, { auth: async () => {
    controller.abort();
    return sessionFor('admin');
  } });
  await assert.rejects(canceled.loadAdminReports({ ...admin, signal: controller.signal }), { name: 'AbortError' });
  const insecure = await loadClient(fetch, { url: 'http://admin.example.test' });
  await assert.rejects(insecure.loadAdminReports(admin), /VITE_API_BASE_URL/);
  assert.equal(requests, 0);
});

test('handles HTTP failures, unreadable decisions and repeating cursors without exposing raw data', async () => {
  const unauthorized = await loadClient(async () => new Response('private fixture', { status: 401 }));
  await assert.rejects(unauthorized.loadAdminReports(admin), { status: 401 });
  const offline = await loadClient(async () => { throw new Error('private fixture'); });
  await assert.rejects(offline.moderateAdminReport('test', 'REJECTED', admin), /could not confirm the decision/);
  const inconsistent = await loadClient(async () => Response.json({
    report: { reportId: 'test', status: 'REJECTED', verified: true, reviewedAt: '2026-12-01T13:12:11.123Z' }
  }));
  await assert.rejects(inconsistent.moderateAdminReport('test', 'REJECTED', admin), /could not confirm the decision/);
  const cursors = [];
  const looping = await loadClient(async (url) => {
    if (url.searchParams.get('status') !== 'PENDING') return Response.json({ reports: [], nextCursor: null });
    cursors.push(url.searchParams.get('cursor'));
    return Response.json({ reports: [], nextCursor: 'fixture-cursor' });
  });
  await assert.rejects(looping.loadAdminReports(admin), /invalid moderation data/);
  assert.deepEqual(cursors, [null, 'fixture-cursor']);
});
