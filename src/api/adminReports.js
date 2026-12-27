import { fetchAuthSession } from 'aws-amplify/auth';

export const adminReportStatuses = { PENDING: 'Pending', APPROVED: 'Approved', REJECTED: 'Rejected' };

const reportIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const cursorPattern = /^[A-Za-z0-9_-]{1,256}$/;
const listFields = [
  'reportType', 'category', 'incidentDate', 'incidentTime', 'severity', 'createdAt', 'reviewedAt', 'description'
];
const invalidList = 'SafeRoad returned invalid moderation data. Refresh the queue and try again.';
const uncertainDecision = 'SafeRoad could not confirm the decision. Refresh the queues before trying again.';
const responseErrors = {
  400: 'SafeRoad rejected the moderation request. Refresh the queues and try again.',
  401: 'Your session was rejected. Sign out of SafeRoad and sign back in.',
  403: 'The Admin API requires membership in the Admins group.',
  404: 'The SafeRoad Admin Reports API route could not be found.',
  409: 'This report is no longer available for moderation. It may already have been reviewed.',
  429: 'Too many moderation requests. Wait a moment and try again.'
};

function apiError(status, message) {
  return Object.assign(new Error(message), { status });
}

function adminUrl(path, query) {
  try {
    const url = new URL(import.meta.env.VITE_API_BASE_URL?.trim());
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
      url.pathname = url.pathname.replace(/\/+$/, '') + '/admin/reports' + path;
      for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
      return url;
    }
  } catch {
    // Keep configuration details out of the displayed error.
  }
  throw new Error('The SafeRoad Admin Reports API is unavailable. Check VITE_API_BASE_URL.');
}

async function requestAdminReports({
  accountId, signal, path = '', query, method = 'GET', body, regularUserOnly = false
}) {
  const url = adminUrl(path, query);
  signal?.throwIfAborted();
  let token;
  try {
    token = (await fetchAuthSession()).tokens?.accessToken;
  } catch {
    signal?.throwIfAborted();
    throw apiError(401, 'Could not verify your SafeRoad session. Sign in again.');
  }
  signal?.throwIfAborted();
  if (token?.payload?.token_use !== 'access') {
    throw apiError(401, 'Your SafeRoad session has expired. Sign in again.');
  }
  if (!accountId || token.payload.sub !== accountId) {
    throw apiError(401, 'Your SafeRoad account changed. Reopen the page and try again.');
  }

  if (regularUserOnly) {
    const groups = token.payload['cognito:groups'];
    if (Array.isArray(groups) && groups.includes('Admins')) {
      throw new Error('Sign in with a regular account to perform this check.');
    }
  }

  const headers = { Accept: 'application/json', Authorization: 'Bearer ' + token.toString() };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  try {
    const response = await fetch(url, {
      method, headers, body, signal, cache: 'no-store', credentials: 'omit', redirect: 'error'
    });
    signal?.throwIfAborted();
    return response;
  } catch {
    signal?.throwIfAborted();
    throw apiError(0, method === 'PATCH'
      ? uncertainDecision : 'Could not reach the SafeRoad Admin Reports API. Check your connection and retry.');
  }
}

async function requestJson(options) {
  const response = await requestAdminReports(options);
  if (response.status !== 200) {
    throw apiError(response.status, responseErrors[response.status] ?? (options.method === 'PATCH'
      ? uncertainDecision : 'The SafeRoad Admin Reports API is unavailable. Try again in a moment.'));
  }
  try {
    const data = await response.json();
    options.signal?.throwIfAborted();
    return data;
  } catch {
    options.signal?.throwIfAborted();
    throw apiError(0, options.method === 'PATCH' ? uncertainDecision : invalidList);
  }
}

function readPhotoMetadata(photo) {
  if (!photo || typeof photo !== 'object' || Array.isArray(photo)) return;
  const { photoId, contentType, width, height, sizeBytes, uploadedAt, expiresAt } = photo;
  if (typeof photoId !== 'string' || !photoId || contentType !== 'image/jpeg' ||
    !Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0 ||
    !Number.isInteger(sizeBytes) || sizeBytes <= 0 || typeof uploadedAt !== 'string' ||
    !Number.isFinite(Date.parse(uploadedAt)) || !Number.isSafeInteger(expiresAt) || expiresAt <= 0) return;
  return { photoId, contentType, width, height, sizeBytes, uploadedAt, expiresAt };
}

function readListReport(report, status) {
  if (typeof report?.reportId !== 'string' || !reportIdPattern.test(report.reportId) || report.status !== status) {
    throw new Error(invalidList);
  }
  const photo = readPhotoMetadata(report.photo);
  const details = listFields.filter((field) => typeof report[field] === 'string');
  const { label, latitude, longitude } = report.location ?? {};
  const coordinates = Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
    Number.isFinite(longitude) && Math.abs(longitude) <= 180;
  const location = {
    ...(typeof label === 'string' && label && { label }),
    ...(coordinates && { latitude, longitude })
  };
  return {
    reportId: report.reportId,
    status: report.status,
    ...(photo && { photo }),
    ...Object.fromEntries(details.map((field) => [field, report[field]])),
    ...(Object.keys(location).length > 0 && { location }),
    ...(typeof report.verified === 'boolean' && { verified: report.verified })
  };
}

async function loadStatusQueue(status, session) {
  const reports = new Map();
  const cursors = new Set();
  let cursor = null;
  do {
    const data = await requestJson({
      ...session, query: cursor === null ? { status } : { status, cursor }
    });
    if (!Array.isArray(data?.reports) ||
      (data.nextCursor !== null && (typeof data.nextCursor !== 'string' || !cursorPattern.test(data.nextCursor))) ||
      cursors.has(data.nextCursor)) {
      throw new Error(invalidList);
    }
    for (const row of data.reports) {
      const report = readListReport(row, status);
      if (!reports.has(report.reportId)) reports.set(report.reportId, report);
    }
    cursor = data.nextCursor;
    cursors.add(cursor);
  } while (cursor !== null);
  return [...reports.values()];
}

export async function loadAdminReports({ accountId, signal }) {
  const controller = new AbortController();
  const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  try {
    const queues = await Promise.all(
      Object.keys(adminReportStatuses).map((status) => loadStatusQueue(status, { accountId, signal: requestSignal }))
    );
    return queues.flat();
  } catch (error) {
    controller.abort();
    throw error;
  }
}

export function summarizeAdminReports(reports, savedDecisions = new Map()) {
  const byId = new Map();
  for (const report of reports) {
    const existing = byId.get(report.reportId);
    // While the status index catches up, a terminal decision takes precedence over a pending entry.
    if (!existing || existing.status === 'PENDING') byId.set(report.reportId, report);
  }
  for (const [reportId, report] of savedDecisions) byId.set(reportId, report);

  const queues = { PENDING: [], APPROVED: [], REJECTED: [] };
  for (const report of byId.values()) queues[report.status].push(report);
  for (const queue of Object.values(queues)) {
    queue.sort((first, second) => (second.createdAt ?? '').localeCompare(first.createdAt ?? ''));
  }
  return { queues, total: byId.size };
}

export async function moderateAdminReport(reportId, status, { accountId, signal }) {
  if (typeof reportId !== 'string' || !reportIdPattern.test(reportId) ||
    (status !== 'APPROVED' && status !== 'REJECTED')) {
    throw new Error('Choose a valid moderation decision.');
  }
  const data = await requestJson({
    accountId, signal, method: 'PATCH', path: '/' + encodeURIComponent(reportId), body: JSON.stringify({ status })
  });
  const report = data?.report;
  if (report?.reportId !== reportId || report.status !== status ||
    report.verified !== (status === 'APPROVED') || typeof report.reviewedAt !== 'string') {
    throw apiError(0, uncertainDecision);
  }
  return { reportId, status, verified: report.verified, reviewedAt: report.reviewedAt };
}

export async function checkRegularUserAdminAccess({ accountId, signal }) {
  if (!import.meta.env.DEV) throw new Error('The Admin API access check is available in development only.');
  const response = await requestAdminReports({
    accountId, signal, query: { status: 'PENDING', limit: '1' }, regularUserOnly: true
  });
  return response.status;
}
