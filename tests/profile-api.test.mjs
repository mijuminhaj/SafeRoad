import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { SourceTextModule, SyntheticModule, createContext } from 'node:vm';
import { createProfileHandler } from '../backend/profile.mjs';

const source = await readFile(new URL('../src/api/profile.js', import.meta.url), 'utf8');
const baseUrl = 'https://profile.example.test';
const defaultProfile = { nearbyAlertsEnabled: false, alertRadiusKm: 3, phone: null, emergencyContact: null };

function sessionFor(accountId) {
  return {
    tokens: {
      accessToken: {
        payload: { token_use: 'access', sub: accountId },
        toString: () => 'fixture-access-' + accountId
      },
      idToken: {
        toString: () => { assert.fail('The client must use the access token'); }
      }
    }
  };
}

async function loadClient({ url = baseUrl, auth, fetch }) {
  const context = createContext({ URL, fetch });
  const amplify = new SyntheticModule(['fetchAuthSession'], function () {
    this.setExport('fetchAuthSession', auth);
  }, { context });
  const client = new SourceTextModule(source, {
    context,
    initializeImportMeta(meta) {
      meta.env = { VITE_API_BASE_URL: url };
    }
  });
  await client.link((specifier) => {
    assert.equal(specifier, 'aws-amplify/auth');
    return amplify;
  });
  await client.evaluate();
  return client.namespace;
}

function mockProfileApi() {
  const items = new Map();
  const requests = [];
  const env = {
    AWS_REGION: 'us-east-1',
    COGNITO_USER_POOL_ID: 'us-east-1_fixture',
    COGNITO_APP_CLIENT_ID: 'fixture-client',
    USER_PROFILES_TABLE: 'fixture-profiles'
  };
  const handler = createProfileHandler({
    env,
    dynamo: {
      async send({ input }) {
        const { userId } = input.Key;
        if (!input.UpdateExpression) return { Item: items.get(userId) };

        const item = { ...items.get(userId), userId };
        for (const [placeholder, field] of Object.entries(input.ExpressionAttributeNames)) {
          const value = input.ExpressionAttributeValues[':' + field];
          const onlyIfMissing = input.UpdateExpression.includes(placeholder + ' = if_not_exists(');
          if (!onlyIfMissing || !Object.hasOwn(item, field)) item[field] = value;
        }
        items.set(userId, item);
        return { Attributes: item };
      }
    }
  });

  return {
    requests,
    async fetch(url, options) {
      assert.equal(url.href, baseUrl + '/profile');
      assert.equal(options.cache, 'no-store');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Accept, 'application/json');
      const { method, headers, body } = options;
      const subject = /^Bearer fixture-access-(.+)$/.exec(headers.Authorization)?.[1];
      assert.ok(subject, 'Expected a fixture Cognito access token in the Bearer header');
      if (method === 'PUT') assert.equal(headers['Content-Type'], 'application/json');
      requests.push({ method, subject, preferences: body === undefined ? undefined : JSON.parse(body) });

      const result = await handler({
        version: '2.0',
        routeKey: method + ' /profile',
        body,
        requestContext: {
          http: { method },
          authorizer: {
            jwt: { claims: {
              token_use: 'access',
              sub: subject,
              client_id: env.COGNITO_APP_CLIENT_ID,
              iss: 'https://cognito-idp.us-east-1.amazonaws.com/' + env.COGNITO_USER_POOL_ID
            } }
          }
        }
      });

      return new Response(result.body, { status: result.statusCode });
    }
  };
}

const plain = (value) => JSON.parse(JSON.stringify(value));

test('authenticated GET and partial PUT round-trip through the profile handler and isolate accounts', async () => {
  const api = mockProfileApi();
  let activeAccount = 'alice';
  const client = await loadClient({ url: baseUrl + '/', auth: async () => sessionFor(activeAccount), fetch: api.fetch });
  const alice = { accountId: 'alice' };
  assert.deepEqual(plain(await client.getProfile(alice)), defaultProfile);

  const firstChanges = {
    nearbyAlertsEnabled: true,
    alertRadiusKm: 50,
    phone: '+12025550123',
    emergencyContact: '+919876543210'
  };
  assert.deepEqual(plain(await client.updateProfile(firstChanges, alice)), firstChanges);

  const partialChanges = { phone: null, nearbyAlertsEnabled: false, alertRadiusKm: 1 };
  const expected = { ...firstChanges, ...partialChanges };
  assert.deepEqual(plain(await client.updateProfile(partialChanges, alice)), expected);
  assert.deepEqual(plain(await client.getProfile(alice)), expected);
  assert.deepEqual(api.requests[2].preferences, partialChanges);

  activeAccount = 'bob';
  assert.deepEqual(plain(await client.getProfile({ accountId: 'bob' })), defaultProfile);
  await assert.rejects(client.updateProfile({ alertRadiusKm: 20 }, alice), /account changed/);
  assert.deepEqual(api.requests.map(({ method, subject }) => [method, subject]), [
    ['GET', 'alice'], ['PUT', 'alice'], ['PUT', 'alice'], ['GET', 'alice'], ['GET', 'bob']
  ]);
});

test('rejects invalid preferences before requesting a session or contacting the API', async () => {
  const client = await loadClient({
    auth: () => assert.fail('Invalid preferences must not request a session'),
    fetch: () => assert.fail('Invalid preferences must not reach the API')
  });

  for (const [preferences, error] of [
    [{ alertRadiusKm: 0 }, /whole-number/],
    [{ alertRadiusKm: 51 }, /whole-number/],
    [{ alertRadiusKm: 3.5 }, /whole-number/],
    [{ alertRadiusKm: '5' }, /whole-number/],
    [{ nearbyAlertsEnabled: 'false' }, /nearby safety alerts/],
    [{ phone: '+01234567' }, /international format/],
    [{ phone: '' }, /international format/],
    [{ emergencyContact: '+123456' }, /international format/],
    [{ emergencyContact: '+1234567890123456' }, /international format/],
    [{ userId: 'bob' }, /Only profile preferences/],
    [{}, /at least one/]
  ]) {
    await assert.rejects(client.updateProfile(preferences, { accountId: 'alice' }), error);
  }
});

test('requires an access token and cancels a stale request while Amplify loads a session', async () => {
  const client = await loadClient({
    auth: async () => ({ tokens: { idToken: sessionFor('alice').tokens.idToken } }),
    fetch: () => assert.fail('Missing access token must prevent the request')
  });
  await assert.rejects(client.getProfile({ accountId: 'alice' }), /session has expired/);

  const controller = new AbortController();
  const staleClient = await loadClient({
    auth: async () => {
      controller.abort();
      return sessionFor('alice');
    },
    fetch: () => assert.fail('An aborted profile request must not be sent')
  });
  await assert.rejects(staleClient.getProfile({ accountId: 'alice', signal: controller.signal }), { name: 'AbortError' });
});

test('handles API errors and malformed responses without surfacing raw error bodies', async () => {
  const options = { accountId: 'alice' };
  const auth = async () => sessionFor('alice');
  const unauthorized = await loadClient({ auth, fetch: async () => new Response('fixture-private-body', { status: 401 }) });
  await assert.rejects(unauthorized.getProfile(options), { message: 'Your session was rejected. Sign out of SafeRoad, sign back in, and try again.' });

  const offline = await loadClient({ auth, fetch: async () => { throw new Error('fixture-private-network-detail'); } });
  await assert.rejects(offline.getProfile(options), /Could not reach/);

  const malformed = await loadClient({ auth, fetch: async () => Response.json({ profile: { alertRadiusKm: '5' } }) });
  await assert.rejects(malformed.getProfile(options), /invalid profile preferences/);

  const badConfig = await loadClient({
    url: 'http://profile.example.test',
    auth: () => assert.fail('Invalid configuration must not request a session'),
    fetch: () => assert.fail('Invalid configuration must not send a request')
  });
  await assert.rejects(badConfig.getProfile(options), /VITE_API_BASE_URL/);
});
