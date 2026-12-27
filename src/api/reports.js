import { fetchAuthSession } from 'aws-amplify/auth';

const responseErrors = {
  400: 'SafeRoad rejected the request. Check the report details or reload your history.',
  401: 'Your session was rejected. Sign out, sign back in, and try again.',
  403: 'SafeRoad denied access to the Reports API.',
  404: 'The SafeRoad Reports API could not be found.',
  413: 'The report or photo exceeds the size limit.',
  415: 'SafeRoad rejected the report format.',
  429: 'Too many report requests. Wait a moment and try again.'
};
const invalidResponse = 'SafeRoad returned invalid report data. Try again.';

function getReportsUrl(path, cursor) {
  try {
    const url = new URL(import.meta.env.VITE_API_BASE_URL?.trim());
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
      url.pathname = url.pathname.replace(/\/+$/, '') + path;
      if (cursor !== null && cursor !== undefined) url.searchParams.set('cursor', cursor);
      return url;
    }
  } catch {
    // Keep invalid configuration values out of the error message.
  }
  throw new Error('The SafeRoad Reports API is unavailable. Check the VITE_API_BASE_URL setting.');
}

export class ReportAuthError extends Error {}

export async function requestReports(method, path, { accountId, signal, cursor, limit, query, acceptedStatuses }, body) {
  const url = getReportsUrl(path, cursor);
  if (query) for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  if (limit !== undefined) url.searchParams.set('limit', limit);
  signal?.throwIfAborted();

  let accessToken;
  try {
    const session = await fetchAuthSession();
    accessToken = session.tokens?.accessToken;
  } catch {
    throw new ReportAuthError('Could not verify your SafeRoad session. Sign in again and retry.');
  }

  signal?.throwIfAborted();
  if (accessToken?.payload?.token_use !== 'access') {
    throw new ReportAuthError('Your SafeRoad session has expired. Sign in again and retry.');
  }
  if (!accountId || accessToken.payload.sub !== accountId) {
    throw new ReportAuthError('Your SafeRoad account changed. Reopen the page and try again.');
  }

  const headers = {
    Accept: 'application/json',
    Authorization: 'Bearer ' + accessToken.toString()
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(url, { method, headers, body, signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
  } catch {
    signal?.throwIfAborted();
    throw new Error(method === 'POST'
      ? 'Could not confirm submission. Check My Reports before trying again.'
      : 'Could not reach the SafeRoad Reports API. Check your connection and try again.');
  }

  if (!(acceptedStatuses ?? [method === 'POST' ? 201 : 200]).includes(response.status)) {
    if ([401, 403].includes(response.status)) throw new ReportAuthError(responseErrors[response.status]);
    const failure = new Error(responseErrors[response.status] ?? (method === 'POST'
      ? 'Could not confirm submission. Check My Reports before trying again.'
      : 'The SafeRoad Reports API is unavailable. Try again in a moment.'));
    failure.status = response.status;
    if (response.status === 429) failure.retryAfter = response.headers?.get?.('Retry-After');
    throw failure;
  }

  try {
    const data = await response.json();
    signal?.throwIfAborted();
    return data;
  } catch {
    signal?.throwIfAborted();
    throw new Error(method === 'POST'
      ? 'Could not read the submission confirmation. Check My Reports before trying again.'
      : invalidResponse);
  }
}

function isReport(report) {
  if (!(typeof report?.reportId === 'string' && report.reportId.length > 0 &&
    ['ACCIDENT', 'HAZARD'].includes(report.reportType) && typeof report.category === 'string' &&
    typeof report.incidentDate === 'string' && typeof report.incidentTime === 'string' &&
    typeof report.description === 'string' && typeof report.status === 'string' &&
    (typeof report.location?.label === 'string' ||
      (Number.isFinite(report.location?.latitude) && Number.isFinite(report.location?.longitude))))) {
    return false;
  }
  if (!Object.hasOwn(report, 'photo')) return true;
  const photo = report.photo;
  return photo && !Object.hasOwn(photo, 'objectKey') &&
    typeof photo.photoId === 'string' && photo.contentType === 'image/jpeg' &&
    Number.isInteger(photo.width) && photo.width > 0 &&
    Number.isInteger(photo.height) && photo.height > 0 &&
    Number.isInteger(photo.sizeBytes) && photo.sizeBytes > 0 &&
    typeof photo.uploadedAt === 'string' && Number.isInteger(photo.expiresAt);
}

export async function submitReport(report, options) {
  const data = await requestReports('POST', '/reports', options, JSON.stringify(report));
  if (!isReport(data?.report)) {
    throw new Error('Could not read the submission confirmation. Check My Reports before trying again.');
  }
  return data.report;
}

export async function loadReportPhoto(reportId, { accountId, signal } = {}) {
  if (typeof reportId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(reportId)) {
    throw new Error('Invalid report photo request.');
  }
  const data = await requestReports(
    'GET',
    '/reports/' + encodeURIComponent(reportId) + '/photo',
    { accountId, signal }
  );
  const photo = data?.photo;
  let url;
  try {
    url = new URL(photo?.url);
  } catch {
    throw new Error('SafeRoad returned an invalid photo URL.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash ||
    !url.hostname.toLowerCase().endsWith('.amazonaws.com') || url.searchParams.size === 0 ||
    photo?.contentType !== 'image/jpeg' ||
    !Number.isInteger(photo.width) || !Number.isInteger(photo.height) ||
    !Number.isInteger(photo.sizeBytes) ||
    typeof photo.uploadedAt !== 'string' || !Number.isInteger(photo.expiresAt)) {
    throw new Error('SafeRoad returned invalid photo data.');
  }
  return { ...photo, url: url.href };
}

export async function loadReportHistory(options) {
  const reportsById = new Map();
  const cursors = new Set();
  let cursor = null;
  do {
    const page = await requestReports('GET', '/reports/me', { ...options, cursor });
    if (!Array.isArray(page?.reports) || !page.reports.every(isReport) ||
      (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || !page.nextCursor)) ||
      cursors.has(page.nextCursor)) {
      throw new Error(invalidResponse);
    }

    for (const report of page.reports) {
      if (!reportsById.has(report.reportId)) reportsById.set(report.reportId, report);
    }
    cursor = page.nextCursor;
    cursors.add(cursor);
  } while (cursor !== null);

  const reports = [...reportsById.values()];

  return {
    reports,
    total: reports.length,
    pending: reports.filter((report) => report.status === 'PENDING').length,
    approved: reports.filter((report) => report.status === 'APPROVED').length
  };
}
