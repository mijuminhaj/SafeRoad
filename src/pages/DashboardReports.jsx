import { useEffect, useState } from 'react';
import { CheckCircle, Clock, FileText } from 'lucide-react';
import { loadReportHistory } from '../api/reports';
import { severityLabels } from '../api/reportFields';
import ReportPhoto from '../components/ReportPhoto';

const pageSize = 20;
const statusLabels = { PENDING: 'Pending', APPROVED: 'Approved', REJECTED: 'Rejected' };

export default function DashboardReports({ accountId }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const { history, error } = result ?? {};
  const loading = result === null;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    loadReportHistory({ accountId, signal }).then(
      (history) => { if (!signal.aborted) setResult({ history }); },
      (error) => { if (!signal.aborted) setResult({ error: error.message }); }
    );
    return () => controller.abort();
  }, [accountId, attempt]);

  function refreshHistory() {
    setResult(null);
    setVisibleCount(pageSize);
    setAttempt((value) => value + 1);
  }

  const reports = history?.reports ?? [];

  return (
    <>
      <section className="dashboard-section" aria-busy={loading}>
        <h2>My Activity</h2>
        <div className="dashboard-stats">
          <div className="dashboard-stat-card">
            <FileText size={25} />
            <h3>{history?.total ?? '—'}</h3>
            <p>Total Reports</p>
          </div>
          <div className="dashboard-stat-card">
            <Clock size={25} />
            <h3>{history?.pending ?? '—'}</h3>
            <p>Pending Reports</p>
          </div>
          <div className="dashboard-stat-card">
            <CheckCircle size={25} />
            <h3>{history?.approved ?? '—'}</h3>
            <p>Approved Reports</p>
          </div>
        </div>
      </section>

      <section className="dashboard-section" id="reports">
        <div className="dashboard-reports-heading">
          <h2>My Reports</h2>
          {history && (
            <button className="dashboard-logout" type="button" onClick={refreshHistory}>Refresh</button>
          )}
        </div>
        {loading && <div className="recent-reports"><p role="status">Loading report history…</p></div>}
        {error && (
          <div className="recent-reports">
            <p role="alert">{error}</p>
            <button className="dashboard-logout" type="button" onClick={refreshHistory}>Retry</button>
          </div>
        )}
        {history && reports.length === 0 && (
          <div className="recent-reports">
            <FileText size={35} />
            <h3>No Reports Yet</h3>
            <p>Your accident and road hazard reports will appear here.</p>
          </div>
        )}
        {reports.length > 0 && (
          <>
            <ul className="dashboard-report-list">
              {reports.slice(0, visibleCount).map((report) => (
                <li key={report.reportId} className="dashboard-report">
                  <div className="dashboard-report-top">
                    <h3>{report.category}</h3>
                    <span className="dashboard-report-status" data-status={report.status}>
                      {Object.hasOwn(statusLabels, report.status) ? statusLabels[report.status] : report.status}
                    </span>
                  </div>
                  <p>{report.reportType === 'ACCIDENT' ? 'Accident' : 'Road hazard'}
                    {Object.hasOwn(severityLabels, report.severity) && ` · ${severityLabels[report.severity]} severity`}
                    {' · '}{report.incidentDate} at {report.incidentTime}
                  </p>
                  <p>{report.location.label ?? `${report.location.latitude}, ${report.location.longitude}`}</p>
                  <p className="dashboard-report-description">{report.description}</p>
                  <ReportPhoto reportId={report.reportId} accountId={accountId} metadata={report.photo} />
                </li>
              ))}
            </ul>
            {reports.length > pageSize && (
              <div className="dashboard-report-pagination">
                <p role="status">Showing {Math.min(visibleCount, reports.length)} of {reports.length} reports</p>
                {visibleCount < reports.length && (
                  <button className="dashboard-logout" type="button"
                    onClick={() => setVisibleCount((count) => count + pageSize)}>Show More</button>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </>
  );
}
