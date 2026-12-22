import { categories } from './reportFields.js';
import { ReportAuthError, requestReports } from './reports.js';

const validId = id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id);
const limit = 50;
const maxPages = 10;

function parseItem(row) {
  const { notificationId, reportId, category, reportType, createdAt, expiresAt, isRead } = row ?? {};
  if (!validId(notificationId) || notificationId !== reportId ||
      !['ACCIDENT', 'HAZARD'].includes(reportType) || !categories[reportType].includes(category) ||
      typeof isRead !== 'boolean' || !Number.isSafeInteger(expiresAt) ||
      typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt)) ||
      new Date(createdAt).toISOString() !== createdAt) return null;
  return { notificationId, reportId, category, reportType, createdAt, expiresAt, isRead };
}

export async function loadNotifications({ accountId, signal }, previous) {
  const byId = new Map(previous?.items.map(item => [item.reportId, item]));
  const seen = new Set(previous?.seen);
  let cursor = previous?.cursor ?? null;
  let skipped = previous?.skipped ?? false;
  let failed = false;
  for (let i = 0; i < maxPages; i++) {
    let page;
    try {
      page = await requestReports('GET', '/notifications', { accountId, signal, cursor, limit });
      if (page?.historical !== true || !Array.isArray(page.notifications) || page.notifications.length > limit) {
        throw new Error('Invalid history page.');
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof ReportAuthError || (!i && !previous)) throw error;
      failed = true;
      break;
    }
    for (const raw of page.notifications) {
      const item = parseItem(raw);
      if (!item) skipped = true;
      else byId.set(item.reportId, item);
    }
    cursor = page.nextCursor;
    if (cursor === null) break;
    if (typeof cursor !== 'string' || !/^[A-Za-z0-9_.-]{1,172}$/.test(cursor) || seen.has(cursor)) {
      cursor = null;
      skipped = true;
      break;
    }
    seen.add(cursor);
  }
  const items = [...byId.values()].filter(item => item.expiresAt * 1000 > Date.now())
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { items, seen, cursor, skipped, failed, partial: skipped || failed || Boolean(cursor) };
}

export async function changeNotification(method, id, { accountId, signal }) {
  if (!validId(id) || !['POST', 'PATCH', 'DELETE'].includes(method)) throw new Error('Invalid action.');
  const save = method === 'POST';
  const data = await requestReports(method, save ? '/notifications' : '/notifications/' + id,
    { accountId, signal, acceptedStatuses: save ? [200, 201] : [200] },
    save ? JSON.stringify({ reportId: id }) : undefined);
  if (data?.notificationId !== id || (save && typeof data.created !== 'boolean') ||
      (method === 'PATCH' && data.isRead !== true) || (method === 'DELETE' && data.deleted !== true)) {
    throw new Error('Notification change unconfirmed.');
  }
  return data;
}
