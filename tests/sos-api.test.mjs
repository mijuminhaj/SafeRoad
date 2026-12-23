import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';
import { createSosHandler } from '../backend/sos.mjs';

async function loadClient(fetch, getSession) {
  const context = createContext({ URL, fetch, crypto: globalThis.crypto });
  const modules = new Map();
  modules.set('aws-amplify/auth', new SyntheticModule(['fetchAuthSession'], function () {
    this.setExport('fetchAuthSession', getSession);
  }, { context }));
  for (const file of ['reports.js', 'sos.js']) {
    const source = await readFile(new URL('../src/api/' + file, import.meta.url), 'utf8');
    modules.set('./' + file, new SourceTextModule(source, {
      context,
      initializeImportMeta(meta) { meta.env = { VITE_API_BASE_URL: 'https://fixture.invalid' }; },
    }));
  }
  const client = modules.get('./sos.js');
  await client.link(name => modules.get(name));
  await client.evaluate();
  return client.namespace;
}


test('private SOS client recovers a lost response without a second write or another account seeing it', async () => {
  const rows = new Map();
  const requests = [];
  let writes = 0;
  let user = 'alice';
  const handler = createSosHandler({
    env: {
      AWS_REGION: 'us-east-1', COGNITO_USER_POOL_ID: 'us-east-1_fixture', COGNITO_APP_CLIENT_ID: 'fixture',
      USER_PROFILES_TABLE: 'profiles', SOS_TABLE: 'sos', SOS_CURSOR_KEY: Buffer.alloc(32, 5).toString('base64url'),
    },
    dynamo: { async send({ input }) {
      if (input.TableName === 'profiles') return { Item: { emergencyContact: '+12025550123' } };
      if (input.TransactItems) {
        writes++;
        for (const { Put: { Item } } of input.TransactItems) rows.set(Item.userId + '/' + Item.sosId, Item);
        return {};
      }
      if (input.Key) return { Item: rows.get(input.Key.userId + '/' + input.Key.sosId) };
      const values = input.ExpressionAttributeValues;
      return { Items: [...rows.values()].filter(row =>
        row.userId === values[':user'] && row.sosId.startsWith(values[':prefix'])) };
    } },
  });
  const client = await loadClient(async (url, { method, body, headers }) => {
    const sosId = url.pathname.split('/')[2];
    requests.push({ method, body, authorization: headers.Authorization, user });
    const response = await handler({
      version: '2.0', routeKey: method + ' ' + (sosId ? '/sos/{sosId}' : url.pathname),
      headers: { 'content-type': headers['Content-Type'] }, body,
      pathParameters: { sosId }, queryStringParameters: Object.fromEntries(url.searchParams),
      requestContext: { http: { method }, authorizer: { jwt: { claims: {
        sub: user, token_use: 'access', client_id: 'fixture', exp: Math.floor(Date.now() / 1000) + 300,
        iss: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_fixture',
      } } } },
    });
    if (response.statusCode === 201) throw new Error('Simulated lost response');
    return { status: response.statusCode, json: async () => JSON.parse(response.body) };
  }, async () => ({ tokens: { accessToken: {
    payload: { sub: user, token_use: 'access' }, toString: () => 'fixture-' + user,
  } } }));
  const options = () => ({ accountId: user, signal: new AbortController().signal });
  const save = client.createSimulationSave(user);
  assert.equal((await client.simulationPage(options())).items.length, 0);
  assert.equal(writes, 0);
  await assert.rejects(save(options().signal));
  const saved = await save(options().signal);
  assert.equal(writes, 1);
  assert.equal(saved.deliveryStatus, 'SIMULATED');
  assert.equal(saved.recipientMasked, '•••• 0123');
  assert.deepEqual((await client.simulationPage(options())).items[0], saved);
  assert.deepEqual(await client.simulationDetails(saved.sosId, options()), saved);
  user = 'bob';
  assert.equal((await client.simulationPage(options())).items.length, 0);
  await assert.rejects(client.simulationDetails(saved.sosId, options()), { status: 404 });
  assert.equal(requests.filter(r => r.method === 'POST').length, 2);
  for (const request of requests) {
    assert.equal(request.authorization, 'Bearer fixture-' + request.user);
    assert.equal(request.body, request.method === 'POST' ? JSON.stringify({ requestId: saved.requestId }) : undefined);
  }
});
