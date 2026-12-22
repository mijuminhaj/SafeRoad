import { useOutletContext } from 'react-router-dom';
import { Radar } from 'lucide-react';
import { incidentDetails, types } from '../maps/incidents';
import { radii } from '../maps/nearby';
import './NearbyAlerts.css';

export default function NearbyAlerts({ onMap = false }) {
  const { enabled, toggle, monitoring, failure, radius, setRadius, filters, setFilters,
    matches, result, refresh, history } = useOutletContext();
  const accidents = matches.filter(report => report.reportType === 'ACCIDENT').length;
  const ready = monitoring && result.updated;
  const summary = !filters.ACCIDENT && !filters.HAZARD ? 'Choose at least one incident type.' :
    matches.length ? matches.length + ' within ' + radius + ' km · Accidents: ' + accidents +
      ' · Road hazards: ' + (matches.length - accidents) :
      'No matching reports within ' + radius + ' km' + (result.partial ? ' in the loaded results.' : '.');

  return (
    <section className="nearby" id="alerts" aria-label="Nearby alerts">
      <h2><Radar size={20} aria-hidden="true" /> Nearby Alerts</h2>
      <p>In-app only. Approved reports submitted in the last seven days may be out of date.
        No guaranteed real-time traffic information or background emergency monitoring.</p>
      <p>Enable to allow browser location on Dashboard, Live Map and Notifications.
        GPS stays in memory on this device. Monitoring pauses when the tab is hidden.</p>
      <div className="nearby-options">
        <label>Radius
          <select value={radius} onChange={event => setRadius(Number(event.target.value))}>
            {radii.map(km => <option key={km} value={km}>{km} km</option>)}
          </select>
        </label>
        {Object.keys(types).map(type => (
          <label key={type}>
            <input type="checkbox" checked={filters[type]} onChange={() =>
              setFilters(previous => ({ ...previous, [type]: !previous[type] }))} />
            {type === 'ACCIDENT' ? 'Accidents' : 'Road hazards'}
          </label>
        ))}
      </div>
      <div className="nearby-options">
        <button type="button" onClick={toggle}>
          {enabled ? 'Disable Nearby Alerts' : failure ? 'Retry location' : 'Enable Nearby Alerts'}
        </button>
        {monitoring && !onMap && (
          <button type="button" disabled={result.busy} onClick={refresh}>
            {result.error || result.partial ? 'Retry reports' : 'Refresh reports'}
          </button>
        )}
      </div>
      <div role="status" aria-atomic="true">
        {failure}
        {enabled && !monitoring && 'Waiting for browser location…'}
        {monitoring && result.busy && 'Checking reports… '}
        {monitoring && result.error}
        {ready && result.partial && 'Incomplete results. Nearby incidents may be missing. '}
        {ready && summary}
        {ready && matches.length > 0 && ' Closest report: ' + matches[0].category + '.'}
      </div>
      {ready && <p>Updated {result.updated.toLocaleTimeString()} · Straight-line distances · Checks every 5 minutes</p>}
      {ready && matches.length > 0 && (
        <>
        <p className="save-disclosure">Saving links the report to your account and may indirectly reveal
          your approximate location. Only the report ID is sent. GPS coordinates and distances stay on this device.</p>
        {(history.feedback || history.error) && <div role="status">{history.feedback} {history.error}</div>}
        {history.error && <button type="button" disabled={history.busy} onClick={history.refresh}>Retry history</button>}
        <ul>
          {matches.map(report => (
            <li key={report.reportId} style={{ borderLeftColor: types[report.reportType].color }}>
              <strong>{report.category} · {report.km < 0.1 ? 'Under 100 m' : report.km.toFixed(1) + ' km'} away</strong>
              {incidentDetails(report)}
              <button type="button" className="save-notification"
                disabled={history.busy || history.savedIds.has(report.reportId)}
                onClick={() => history.save(report.reportId)}>
                {history.savedIds.has(report.reportId) ? 'Saved' : 'Save Notification'}
              </button>
            </li>
          ))}
        </ul>
        </>
      )}
    </section>
  );
}
