import { requestReports, ReportAuthError } from './reports.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const validId = id => typeof id === 'string' && id.startsWith('sim_') && uuid.test(id.slice(4));
const retention = 7 * 86400000;

function record(raw) {
  const { sosId, requestId, createdAt, expiresAt, recipientMasked, deliveryStatus, deliveryMode } = raw ?? {};
  const ms = typeof createdAt === 'string' ? Date.parse(createdAt) : NaN;
  if (!validId(sosId) || requestId !== sosId.slice(4) || deliveryMode !== 'SIMULATION' ||
      deliveryStatus !== 'SIMULATED' || typeof recipientMasked !== 'string' ||
      !/^•••• \d{4}$/.test(recipientMasked) || !Number.isFinite(ms) ||
      new Date(ms).toISOString() !== createdAt || expiresAt !== Math.floor((ms + retention) / 1000)) {
    throw new Error('Invalid simulation record.');
  }
  return { sosId, requestId, createdAt, expiresAt, recipientMasked, deliveryStatus };
}

export function simulationError(error, saving = false) {
  if (error instanceof ReportAuthError) return { message: 'Session unavailable. Sign in again to access private history.', auth: true };
  if (error.status === 429) {
    const seconds = Number(error.retryAfter);
    const wait = Number.isInteger(seconds) && seconds > 0 && seconds <= 86400 ? seconds : 60;
    const retryAt = Date.now() + wait * 1000;
    return { message: 'Rate limit reached.', retryAt };
  }
  if (error.status === 409) return { message: 'Check your emergency contact in Profile before saving.' };
  if (error.status === 404) return { message: 'This simulation is unavailable or has expired.' };
  if (error.status === 400) return { message: 'Request rejected. Refresh your history and try again.' };
  return { message: saving
    ? 'Save unconfirmed. Retry here with the same request ID or refresh history to check.'
    : 'Could not load simulation data. Check your connection and retry.' };
}

// One instance per completed practice. Only an explicit save generates an ID.
export function createSimulationSave(accountId) {
  let requestId;
  let started;
  let pending;
  let confirmed;
  async function submit(signal) {
    signal.throwIfAborted();
    if (!requestId) {
      requestId = crypto.randomUUID();
      started = Date.now();
    }
    if (!uuid.test(requestId) || Date.now() >= started + retention - 1000) throw new Error('Invalid request ID.');
    const data = await requestReports('POST', '/sos', { accountId, signal, acceptedStatuses: [200, 201] },
      JSON.stringify({ requestId }));
    signal.throwIfAborted();
    const item = record(data?.sos);
    if (typeof data.created !== 'boolean' || item.requestId !== requestId || item.expiresAt * 1000 <= Date.now()) {
      throw new Error('Invalid save confirmation.');
    }
    confirmed = item;
    return item;
  }
  return async signal => {
    signal.throwIfAborted();
    if (confirmed) return confirmed;
    pending ??= submit(signal).finally(() => { pending = null; });
    return pending;
  };
}

export async function simulationDetails(sosId, { accountId, signal }) {
  if (!validId(sosId)) throw new Error('Invalid simulation ID.');
  const data = await requestReports('GET', '/sos/' + sosId, { accountId, signal });
  const item = record(data?.sos);
  if (item.sosId !== sosId || item.expiresAt * 1000 <= Date.now()) throw new Error('Invalid simulation details.');
  return item;
}

export async function simulationPage({ accountId, signal }, previous) {
  const seen = new Set(previous?.seen);
  let cursor = previous?.cursor ?? null;
  const rows = new Map(previous?.items.map(item => [item.sosId, item]));
  // Filtering expired rows can leave an empty page with a continuation key.
  for (let i = 0; i < 5; i++) {
    const page = await requestReports('GET', '/sos', { accountId, signal, cursor, limit: 20 });
    if (!Array.isArray(page?.items) || page.items.length > 20) throw new Error('Invalid history.');
    for (const raw of page.items) {
      const item = record(raw);
      rows.set(item.sosId, item);
    }
    cursor = page.nextCursor;
    if (cursor === null) break;
    if (typeof cursor !== 'string' || !/^[A-Za-z0-9_.-]{1,84}$/.test(cursor) || seen.has(cursor)) {
      throw new Error('Invalid history cursor.');
    }
    seen.add(cursor);
    if (page.items.length) break;
  }
  const items = [...rows.values()].filter(item => item.expiresAt * 1000 > Date.now());
  return { items, cursor, seen };
}
