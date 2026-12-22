export const categories = {
  ACCIDENT: [
    'Vehicle Collision', 'Vehicle-Pedestrian Accident', 'Motorcycle Accident', 'Multi-Vehicle Accident', 'Other'
  ],
  HAZARD: [
    'Pothole', 'Damaged Road', 'Fallen Tree', 'Blocked Road', 'Waterlogging or Flooding', 'Broken Streetlight', 'Other'
  ]
};

export const severityLabels = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', CRITICAL: 'Critical' };
const unsafeText = /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u;

function reportText(value, field, maxLength, multiline = false) {
  const normalized = value.normalize('NFC');
  const lines = multiline ? normalized.replace(/\r\n?/g, '\n') : normalized;
  const controls = multiline ? lines.replace(/[\n\t]/g, '') : lines;
  if (unsafeText.test(controls) || (!multiline && /[\p{Zl}\p{Zp}]/u.test(lines))) {
    throw new Error(field + ' contains unsupported characters.');
  }
  const cleaned = lines.trim();
  if (!cleaned || [...cleaned].length > maxLength) {
    throw new Error(field + ' must contain 1 to ' + maxLength + ' characters.');
  }
  return cleaned;
}

export function isIncidentCoordinatePair(point) {
  return Number.isFinite(point?.latitude) && Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point?.longitude) && Math.abs(point.longitude) <= 180;
}

function makeLocation(rawLabel, coordinates) {
  const location = {};
  if (rawLabel !== '' || coordinates === null) {
    location.label = reportText(rawLabel, 'Location label', 200);
  }
  if (coordinates !== null) {
    if (!isIncidentCoordinatePair(coordinates)) {
      throw new Error('Supply both numeric coordinates within latitude and longitude bounds.');
    }
    const { latitude, longitude } = coordinates;
    Object.assign(location, { latitude, longitude });
  }
  return location;
}

export function makeReport(reportType, fields, coordinates = null) {
  const category = fields.get('category');
  const incidentDate = fields.get('incidentDate');
  const incidentTime = fields.get('incidentTime');
  if (!categories[reportType].includes(category)) throw new Error('Select a report category.');

  const date = new Date(incidentDate + 'T00:00:00.000Z');
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(incidentDate) || incidentDate.startsWith('0000') ||
    !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== incidentDate) {
    throw new Error('Incident date must be a real date in YYYY-MM-DD format.');
  }
  if (!/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(incidentTime)) {
    throw new Error('Incident time must be in 24-hour HH:mm format.');
  }

  const report = {
    reportType,
    category,
    location: makeLocation(fields.get('location') ?? '', coordinates),
    incidentDate,
    incidentTime,
    description: reportText(fields.get('description') ?? '', 'Description', 2000, true)
  };
  if (reportType === 'HAZARD') {
    const severity = fields.get('severity');
    if (!Object.hasOwn(severityLabels, severity)) throw new Error('Select a hazard severity.');
    report.severity = severity;
  }
  return report;
}
