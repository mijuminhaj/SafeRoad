import { createAnalyticsHandler } from './analytics.mjs';

export const now = Date.parse('2024-03-15T12:34:56.000Z');
export const env = {
  AWS_REGION: 'us-east-1', REPORTS_TABLE: 'SafeRoad-Reports',
  COGNITO_USER_POOL_ID: 'us-east-1_fixture', COGNITO_APP_CLIENT_ID: 'fixture'
};
export const event = (rawQueryString = '') => ({
  version: '2.0', routeKey: 'GET /analytics', rawQueryString,
  requestContext: { http: { method: 'GET' }, authorizer: { jwt: { claims: {
    sub: 'account', client_id: 'fixture', token_use: 'access', exp: String(now / 1000 + 3600),
    iss: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_fixture'
  } } } }
});
export function rows(n) {
  return Array.from({ length: n }, (_, i) => ({
    reportId: 'private-report-' + i, userId: 'private-person-' + (i % 3),
    status: 'APPROVED', verified: true, reportType: 'ACCIDENT', category: 'Vehicle Collision',
    createdAt: '2024-02-29T00:00:00.000Z', incidentDate: '2020-01-01',
    location: { latitude: 10.12567891, longitude: 76.123456789, label: 'private-place' },
    description: 'private-description'
  }));
}
export function harness(items = [], override = () => {}) {
  const calls = [];
  const handler = createAnalyticsHandler({ env, clock: () => now, dynamo: {
    async send({ input }, { abortSignal }) {
      calls.push(input);
      const replacement = override(input, calls, abortSignal);
      if (replacement) return replacement;
      if (input.IndexName) {
        const { ':from': from, ':through': to } = input.ExpressionAttributeValues;
        const subset = items.filter(r => r.createdAt >= from && r.createdAt <= to);
        const start = input.ExclusiveStartKey ? subset.findIndex(r => r.reportId === input.ExclusiveStartKey.reportId) + 1 : 0;
        const page = subset.slice(start, start + input.Limit).map(({ reportId, createdAt }) => ({ reportId, createdAt }));
        return { Items: page, LastEvaluatedKey: start + page.length < subset.length ? { ...page.at(-1), status: 'APPROVED' } : undefined };
      }
      const keys = new Set(input.RequestItems[env.REPORTS_TABLE].Keys.map(k => k.reportId));
      return { Responses: { [env.REPORTS_TABLE]: items.filter(row => keys.has(row.reportId)).reverse() } };
    }
  } });
  return { handler, calls, async get(query) { return JSON.parse((await handler(event(query))).body); } };
}
