// Pure UTC and grid functions shared by the Lambda and browser validators.
export const day = 86400000;
export const isoDay = ms => new Date(ms).toISOString().slice(0, 10);
export function validDay(value) {
  return typeof value === 'string' && /^(?!0000)\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) && isoDay(Date.parse(value)) === value;
}

export function periods({ from, to, interval }, now) {
  const today = isoDay(now);
  if (from === undefined && to === undefined) {
    from = isoDay(now - 29 * day);
    to = today;
  }
  if (!validDay(from) || !validDay(to) || to < from || to > today) return null;
  const span = (Date.parse(to) - Date.parse(from)) / day + 1;
  if (span > 90) return null;
  if (interval === undefined) interval = span > 30 ? 'week' : 'day';
  if (!['day', 'week', 'month'].includes(interval)) return null;
  const end = isoDay(Date.parse(today.slice(0, 8) + '01') - day);
  return {
    period: { from, to, interval, dateBasis: 'createdAt', timezone: 'UTC' },
    fixed: { from: end.slice(0, 8) + '01', to: end }
  };
}

export function bucket(date, { from, interval }) {
  if (interval === 'day') return date;
  const start = interval === 'month' ? date.slice(0, 8) + '01'
    : isoDay(Date.parse(date) - ((new Date(date).getUTCDay() + 6) % 7) * day);
  return start < from ? from : start;
}

export function dates(period) {
  const starts = new Set();
  for (let t = Date.parse(period.from); t <= Date.parse(period.to); t += day) {
    starts.add(bucket(isoDay(t), period));
  }
  return [...starts];
}

// 10,000 equal latitude strips. Longitude divisions follow each strip's circumference.
function columns(row) {
  return Math.max(1, Math.round(20000 * Math.cos(((row + 0.5) / 10000 - 0.5) * Math.PI)));
}
export function cellId({ latitude: lat, longitude: lon } = {}) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const row = Math.min(9999, Math.floor((lat + 90) / 180 * 10000));
  const size = columns(row);
  const col = Math.abs(lat) === 90 || lon === 180 ? 0 : Math.min(size - 1, Math.floor((lon + 180) / 360 * size));
  return row + '-' + col;
}
export function bounds(id) {
  if (typeof id !== 'string' || !/^(0|[1-9]\d{0,3})-(0|[1-9]\d{0,4})$/.test(id)) return null;
  const [row, col] = id.split('-').map(Number);
  const size = columns(row);
  if (col >= size) return null;
  const round = n => Number(n.toFixed(6));
  return {
    south: round(row * 0.018 - 90), north: round((row + 1) * 0.018 - 90),
    west: round(col / size * 360 - 180), east: round((col + 1) / size * 360 - 180)
  };
}
export const bands = ['5-9', '10-19', '20-49', '50+'];
