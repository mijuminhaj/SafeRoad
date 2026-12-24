import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { useAuth } from '../auth/useAuth';
import { loadAnalytics } from '../api/analytics';
import { ReportAuthError } from '../api/reports';
import { day, isoDay, periods } from '../../backend/analytics-domain.mjs';
import AnalyticsHotspotMap from '../components/AnalyticsHotspotMap';
import './AnalyticsDashboard.css';

function preset(days) {
  const now = Date.now();
  return { from: isoDay(now - (days - 1) * day), to: isoDay(now), interval: days > 30 ? 'week' : 'day' };
}

function Filters({ apply }) {
  const [draft, setDraft] = useState(() => preset(30));
  const [today, setToday] = useState(() => Date.now());
  useEffect(() => {
    const timer = setTimeout(() => setToday(Date.now()), day - today % day);
    return () => clearTimeout(timer);
  }, [today]);
  const valid = periods(draft, today);
  const change = event => setDraft({ ...draft, [event.target.name]: event.target.value });
  function select(days) {
    setToday(Date.now());
    const next = preset(days);
    setDraft(next);
    apply(next);
  }
  return <form className="analytics-panel" onSubmit={event => {
    event.preventDefault();
    if (valid) apply(draft);
  }}>
    <h2>Submission dates · UTC</h2>
    <div className="analytics-controls">
      {[7, 30, 90].map(n => <button key={n} type="button" onClick={() => select(n)}>Last {n} days</button>)}
    </div>
    <div className="analytics-controls">
      {['from', 'to'].map(key => <label key={key}>{key === 'from' ? 'From' : 'Through'}
        <input type="date" required name={key} max={isoDay(today)} value={draft[key]} onChange={change} />
      </label>)}
      <label>Group by<select name="interval" value={draft.interval} onChange={change}>
        <option value="day">Day</option><option value="week">Week</option><option value="month">Month</option>
      </select></label>
      <button className="apply" disabled={!valid}>Apply filters</button>
      <button type="button" onClick={() => select(30)}>Reset</button>
    </div>
    {!valid && <p role="alert">Choose 1–90 days in order, ending no later than today (UTC).</p>}
  </form>;
}

function Breakdown({ title, rows, total, complete }) {
  return <section className="analytics-panel"><h2>{title}</h2>
    {!total ? <p>{complete ? 'No reports in this group.' : 'No records loaded for this group.'}</p> :
      <dl>{rows.map(({ category, count }) => <div className="analytics-bar" key={category}>
        <dt>{category}</dt><dd>{count}{complete && ' · ' + (100 * count / total).toFixed(1) + '%'}</dd>
        {complete && <div aria-hidden="true"><span style={{ width: 100 * count / total + '%' }} /></div>}
      </div>)}</dl>}
  </section>;
}

function Trends({ data }) {
  const max = Math.max(1, ...data.trends.map(row => row.total));
  return <section className="analytics-panel"><h2>Reports over time</h2>
    <p>Grouped by {data.period.interval} of submission. Weeks start Monday. First and last periods may be shorter.</p>
    <div className="analytics-scroll" role="region" aria-label="Scroll historical counts" tabIndex={0}>
      <table><caption>Approved submissions by period start (UTC)</caption>
        <thead><tr>{['Start', 'Accidents', 'Hazards', 'Total'].map(label =>
          <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{data.trends.map(row => <tr key={row.date}><th scope="row">{row.date}</th>
          {['accidents', 'hazards', 'total'].map(key => <td key={key}>{row[key]}
            <span aria-hidden="true" style={{ width: 100 * row[key] / max + '%' }} />
          </td>)}</tr>)}</tbody>
      </table>
    </div>
  </section>;
}

function Hotspots({ info }) {
  return <section className="analytics-panel"><h2>Historical accident hotspots</h2>
    <p>{info.from} through {info.to} UTC · Previous completed month, independent of filters.</p>
    <p>Up to 10 approximate 2 km cells with at least five reports from three accounts.
      Reporting coverage varies. These areas do not predict accidents or establish road safety.</p>
    {!info.complete ? <p role="status">Hotspots withheld because retrieval was incomplete.</p>
      : !info.areas.length ? <p>No areas meet the reporting and privacy thresholds.</p>
      : <><AnalyticsHotspotMap areas={info.areas} />
        <ul>{info.areas.map(({ cellId, bounds, reportCountBand }) => <li key={cellId}>
          <strong>Cell {cellId} · {reportCountBand} accident reports</strong>
          <p>Latitude {bounds.south} to {bounds.north} · Longitude {bounds.west} to {bounds.east}</p>
        </li>)}</ul></>}
  </section>;
}

export function Overview({ data }) {
  const { summary: s, period, completeness: { complete } } = data;
  const types = [{ category: 'Accidents', count: s.accidentReports }, { category: 'Hazards', count: s.hazardReports }];
  const severity = Object.entries(data.hazardSeverity).map(([category, count]) => ({ category, count }));
  return <>
    <p>{period.from} through {period.to} UTC · Updated {new Date(data.generatedAt).toUTCString()}</p>
    {!complete && <p role="alert">Partial counts only. Some reports could not be processed.
      Trends, percentages and hotspots are withheld. Refresh or try a shorter range.</p>}
    {complete && !s.totalReports ? <p role="status">No approved reports were found for this period.</p> :
      <>
        <div className="analytics-stats">
          {[['Approved reports', s.totalReports], ['Accidents', s.accidentReports], ['Hazards', s.hazardReports],
            ['High or critical hazards', s.highCriticalHazards]].map(([label, n]) =>
            <div className="analytics-panel" key={label}>{label}<strong>{n}</strong></div>)}
        </div>
        {complete && <Trends data={data} />}
        <div className="analytics-grid">
          <Breakdown title="Report types" rows={types} total={s.totalReports} complete={complete} />
          <Breakdown title="Hazard severity" rows={severity} total={s.hazardReports} complete={complete} />
          <Breakdown title="Accident categories" rows={data.categories.accidents} total={s.accidentReports} complete={complete} />
          <Breakdown title="Hazard categories" rows={data.categories.hazards} total={s.hazardReports} complete={complete} />
        </div>
        <p>SafeRoad does not collect accident severity. Unknown hazard severity includes missing values.</p>
      </>}
    <Hotspots info={data.hotspots} />
  </>;
}

function Results({ accountId, query, retry }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    loadAnalytics({ accountId, signal, query }).then(value => {
      if (!signal.aborted) setData(value);
    }).catch(err => {
      if (!signal.aborted) setError(err instanceof ReportAuthError ? err.message :
        err.status === 429 ? 'Too many requests. Wait before retrying.' : 'Could not load analytics. Check your connection or filters.');
    });
    return () => controller.abort();
  }, [accountId, query]);
  if (error) return <div role="alert">{error} <button onClick={retry}>Retry</button></div>;
  if (!data) return <p role="status">Loading approved reports…</p>;
  return <><button onClick={retry}>Refresh analytics</button><Overview data={data} /></>;
}

export default function AnalyticsDashboard() {
  const { user } = useAuth();
  const [request, setRequest] = useState(() => ({ query: preset(30), id: 0 }));
  const apply = query => setRequest(old => ({ query, id: old.id + 1 }));
  return <div className="analytics-page">
    <header className="analytics-header">
      <Link to="/" className="analytics-logo"><ShieldCheck aria-hidden="true" />SafeRoad</Link>
      <Link to="/dashboard" className="analytics-back"><ArrowLeft size={16} aria-hidden="true" /> Dashboard</Link>
    </header>
    <main className="analytics-container">
      <div className="analytics-heading"><span>ROAD SAFETY</span><h1>Report analytics</h1>
        <p>Approved, verified submissions across SafeRoad. Multiple reports may describe one incident.
          Recent approvals may take time to appear.</p></div>
      <Filters apply={apply} />
      <Results key={JSON.stringify([user.id, request.id])} accountId={user.id} query={request.query}
        retry={() => apply(request.query)} />
    </main>
  </div>;
}
