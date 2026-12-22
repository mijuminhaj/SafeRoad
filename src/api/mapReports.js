import { categories, isIncidentCoordinatePair, severityLabels } from './reportFields.js';
import { ReportAuthError, requestReports } from './reports.js';

const limit = 50;
const maxPages = 10;

function incident(item) {
  const { reportId, reportType, category, location, incidentDate, incidentTime, severity } = item ?? {};
  if (typeof reportId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(reportId) ||
      !['ACCIDENT', 'HAZARD'].includes(reportType) || !categories[reportType].includes(category) ||
      !isIncidentCoordinatePair(location) ||
      typeof incidentDate !== 'string' || !/^(?!0000)\d{4}-\d\d-\d\d$/.test(incidentDate) ||
      typeof incidentTime !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(incidentTime)) return null;

  const date = new Date(incidentDate + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || !date.toISOString().startsWith(incidentDate)) return null;

  return {
    reportId, reportType, category, incidentDate, incidentTime,
    position: [location.longitude, location.latitude],
    severity: reportType === 'HAZARD' && typeof severity === 'string' && Object.hasOwn(severityLabels, severity)
      ? severityLabels[severity] : null,
  };
}

export async function loadMapReports({ accountId, signal }) {
  const byId = new Map();
  const seen = new Set();
  let cursor = null;
  let partial = false;
  for (let i = 0; i < maxPages; i++) {
    let page;
    try {
      page = await requestReports('GET', '/reports/map', { accountId, signal, cursor, limit });
      if (!Array.isArray(page?.reports) || page.reports.length > limit) throw new Error('Invalid page');
    } catch (error) {
      signal.throwIfAborted();
      if (!i || error instanceof ReportAuthError) throw error;
      partial = true;
      break;
    }
    for (const row of page.reports) {
      const report = incident(row);
      if (!report) partial = true;
      else if (!byId.has(report.reportId)) byId.set(report.reportId, report);
    }
    cursor = page.nextCursor;
    if (cursor === null) break;
    if (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(cursor) || seen.has(cursor)) break;
    seen.add(cursor);
  }
  return { reports: [...byId.values()], partial: partial || cursor !== null };
}
