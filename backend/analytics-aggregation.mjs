import { dates, bucket, bands, cellId, bounds } from './analytics-domain.mjs';

const allowed = {
  ACCIDENT: ['Vehicle Collision', 'Vehicle-Pedestrian Accident', 'Motorcycle Accident', 'Multi-Vehicle Accident', 'Other'],
  HAZARD: ['Pothole', 'Damaged Road', 'Fallen Tree', 'Blocked Road', 'Waterlogging or Flooding', 'Broken Streetlight', 'Other']
};
const within = (date, range) => date >= range.from && date <= range.to;
const entries = map => Array.from(map, ([category, count]) => ({ category, count }));

function addCell(cells, item) {
  const id = cellId(item.location ?? {});
  if (!id || typeof item.userId !== 'string' || !/^[^\s\p{C}]{1,256}$/u.test(item.userId)) return;
  if (!cells.has(id)) cells.set(id, { count: 0, contributors: new Set() });
  const cell = cells.get(id);
  cell.count++;
  cell.contributors.add(item.userId);
}

function publish(cells) {
  const areas = [];
  for (const [id, { count, contributors }] of cells) {
    if (count < 5 || contributors.size < 3) continue;
    const band = count >= 50 ? 3 : count >= 20 ? 2 : count >= 10 ? 1 : 0;
    areas.push({ cellId: id, bounds: bounds(id), reportCountBand: bands[band] });
  }
  // No exact-count ordering within a band.
  return areas.sort((a, b) => bands.indexOf(b.reportCountBand) - bands.indexOf(a.reportCountBand)
    || a.cellId.localeCompare(b.cellId)).slice(0, 10);
}

export function aggregate({ period, fixed }, items, reason, now, mainDone) {
  const accidents = new Map();
  const hazards = new Map();
  const hazardSeverity = { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0, UNKNOWN: 0 };
  const timeline = new Map(dates(period).map(date => [date, { date, accidents: 0, hazards: 0, total: 0 }]));
  const cells = new Map();
  let accidentReports = 0;
  let hazardReports = 0;
  let mainReason = mainDone ? null : reason;
  for (const item of items) {
    const date = item.createdAt.slice(0, 10);
    const { reportType, category, severity } = item;
    if (!Object.hasOwn(allowed, reportType) || !allowed[reportType].includes(category)) {
      reason ??= 'INVALID_RECORDS';
      if (within(date, period)) mainReason ??= 'INVALID_RECORDS';
      continue;
    }
    const accident = reportType === 'ACCIDENT';
    if (accident && within(date, fixed)) addCell(cells, item);
    if (!within(date, period)) continue;
    const counts = accident ? accidents : hazards;
    counts.set(category, (counts.get(category) ?? 0) + 1);
    const row = timeline.get(bucket(date, period));
    row.total++;
    if (accident) {
      accidentReports++;
      row.accidents++;
    } else {
      hazardReports++;
      row.hazards++;
      hazardSeverity[typeof severity === 'string' && Object.hasOwn(hazardSeverity, severity) ? severity : 'UNKNOWN']++;
    }
  }
  return {
    schemaVersion: 1, generatedAt: new Date(now).toISOString(), period,
    summary: { totalReports: accidentReports + hazardReports, accidentReports, hazardReports,
      highCriticalHazards: hazardSeverity.HIGH + hazardSeverity.CRITICAL },
    categories: { accidents: entries(accidents), hazards: entries(hazards) }, hazardSeverity,
    trends: mainReason ? [] : [...timeline.values()],
    completeness: { complete: !mainReason, reason: mainReason },
    hotspots: { ...fixed, reportType: 'ACCIDENT', gridSizeKm: 2, complete: !reason, reason,
      areas: reason ? [] : publish(cells) }
  };
}
