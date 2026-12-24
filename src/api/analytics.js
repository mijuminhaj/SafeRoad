import { requestReports } from './reports.js';
import { categories } from './reportFields.js';
import { bands, bounds, dates, periods } from '../../backend/analytics-domain.mjs';

function check(condition) {
  if (!condition) throw new Error('Invalid analytics response. Try again.');
}
function shape(value, keys) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.split(' ').length && keys.split(' ').every(key => Object.hasOwn(value, key)));
}
function match(value, expected) {
  check(expected);
  shape(value, Object.keys(expected).join(' '));
  for (const key of Object.keys(expected)) check(value[key] === expected[key]);
}
function count(n) {
  check(Number.isInteger(n) && n >= 0 && n <= 2000);
  return n;
}
function breakdown(rows, allowed, expected) {
  check(Array.isArray(rows) && rows.length <= allowed.length);
  const remaining = new Set(allowed);
  let total = 0;
  for (const row of rows) {
    shape(row, 'category count');
    check(remaining.delete(row.category));
    total += count(row.count);
  }
  check(total === expected);
}
function completeness(value) {
  check(typeof value.complete === 'boolean' && (value.complete ? value.reason === null :
    ['PROCESSING_LIMIT', 'READ_LIMIT', 'UNPROCESSED_ITEMS', 'TIME_LIMIT', 'INVALID_RECORDS'].includes(value.reason)));
}

export function validateAnalytics(data, query) {
  shape(data, 'schemaVersion generatedAt period summary categories hazardSeverity trends completeness hotspots');
  const now = Date.parse(data.generatedAt);
  check(data.schemaVersion === 1 && Number.isFinite(now) && new Date(now).toISOString() === data.generatedAt);
  const expected = periods(query, now);
  check(expected);
  match(data.period, expected.period);
  shape(data.completeness, 'complete reason');
  completeness(data.completeness);
  const { summary: s, hazardSeverity: severity, hotspots: h } = data;
  shape(s, 'totalReports accidentReports hazardReports highCriticalHazards');
  check(count(s.totalReports) === count(s.accidentReports) + count(s.hazardReports));
  shape(data.categories, 'accidents hazards');
  breakdown(data.categories.accidents, categories.ACCIDENT, s.accidentReports);
  breakdown(data.categories.hazards, categories.HAZARD, s.hazardReports);
  shape(severity, 'LOW MEDIUM HIGH CRITICAL UNKNOWN');
  check(Object.values(severity).reduce((sum, n) => sum + count(n), 0) === s.hazardReports);
  check(s.highCriticalHazards === severity.HIGH + severity.CRITICAL);
  const starts = data.completeness.complete ? dates(data.period) : [];
  check(Array.isArray(data.trends) && data.trends.length === starts.length);
  let accidents = 0;
  let hazards = 0;
  for (const [i, row] of data.trends.entries()) {
    shape(row, 'date accidents hazards total');
    check(row.date === starts[i] && row.total === count(row.accidents) + count(row.hazards));
    accidents += row.accidents;
    hazards += row.hazards;
  }
  if (data.completeness.complete) check(accidents === s.accidentReports && hazards === s.hazardReports);
  shape(h, 'from to reportType gridSizeKm complete reason areas');
  completeness(h);
  check(h.from === expected.fixed.from && h.to === expected.fixed.to && h.reportType === 'ACCIDENT' &&
    h.gridSizeKm === 2 && Array.isArray(h.areas) && h.areas.length <= 10 &&
    (h.complete ? data.completeness.complete : !h.areas.length));
  const ids = new Set();
  for (const area of h.areas) {
    shape(area, 'cellId bounds reportCountBand');
    check(!ids.has(area.cellId) && bands.includes(area.reportCountBand));
    ids.add(area.cellId);
    match(area.bounds, bounds(area.cellId));
  }
  return data;
}

export async function loadAnalytics({ accountId, signal, query }) {
  const data = await requestReports('GET', '/analytics', { accountId, signal, query });
  return validateAnalytics(data, query);
}
