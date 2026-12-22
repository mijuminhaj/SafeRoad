import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Clock } from 'lucide-react';
import NearbyAlerts from './NearbyAlerts';
import { filterReports, incidentDetails, showIncidents, types } from '../maps/incidents';

const filters = { ALL: 'All', ACCIDENT: 'Accidents', HAZARD: 'Road Hazards' };

export default function RecentReports({ mapReady, mapSession, onSelect }) {
  const { result, refresh } = useOutletContext();
  const [filter, setFilter] = useState('ALL');
  const pins = useRef(null);
  const { reports, busy, updated, error, partial } = result;
  const visible = useMemo(() => filterReports(reports, filter), [reports, filter]);

  useLayoutEffect(() => {
    if (!mapReady || !mapSession.current) return;
    pins.current = showIncidents(mapSession.current, visible);
    return () => {
      pins.current.remove();
      pins.current = null;
    };
  }, [mapSession, mapReady, visible]);

  return (
    <aside className="map-sidebar" aria-label="Recent Reports">
      <div className="map-sidebar-heading">
        <div>
          <h2>Recent Reports</h2>
          {updated && <p>Last updated {updated.toLocaleTimeString()}</p>}
        </div>
        <button type="button" className="map-retry-button" disabled={busy} onClick={refresh}>
          {error || partial ? 'Retry' : 'Refresh'}
        </button>
      </div>
      <div className="incident-filters" role="group" aria-label="Report filters and marker legend">
        {Object.entries(filters).map(([type, label]) => (
          <button key={type} type="button" aria-pressed={filter === type} onClick={() => setFilter(type)}>
            {types[type] && <i style={{ background: types[type].color }} />}
            {label} ({filterReports(reports, type).length})
          </button>
        ))}
      </div>
      <div className="map-info-card">
        <Clock size={18} aria-hidden="true" />
        <p>These reports were submitted within the last seven days and approved by administrators.
          They may not reflect current road conditions.</p>
      </div>
      <div role="status" className="incident-status">
        {busy && 'Loading reports…'}
        {error}
        {partial && 'Incomplete results. Counts include only the reports shown. Some reports may be missing.'}
        {updated && !partial && !visible.length && (reports.length
          ? 'No reports match this filter.' : 'No recent approved reports with map locations.')}
      </div>
      <div className="incident-list">
        {visible.map(report => (
          <button key={report.reportId} type="button" disabled={!mapReady} onClick={() => {
            onSelect();
            pins.current?.select(report);
          }}>
            <strong><i style={{ background: types[report.reportType].color }} />{report.category}</strong>
            {incidentDetails(report)}
          </button>
        ))}
      </div>
      <NearbyAlerts onMap />
    </aside>
  );
}
