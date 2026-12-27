import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ShieldCheck, LayoutDashboard, FileText, AlertTriangle, CheckCircle, XCircle, Clock, ArrowLeft
} from 'lucide-react';

import { useAuth } from '../auth/useAuth';
import { adminReportStatuses, loadAdminReports, moderateAdminReport, summarizeAdminReports } from '../api/adminReports';
import { severityLabels } from '../api/reportFields';
import ReportPhoto from '../components/ReportPhoto';
import './AdminDashboard.css';

const pageSize = 20;
const reportGroups = [
  { id: 'accidents', type: 'ACCIDENT', title: 'Accident Reports', Icon: FileText },
  { id: 'hazards', type: 'HAZARD', title: 'Road Hazard Reports', Icon: AlertTriangle }
];
const statistics = [
  { label: 'Total Reports', Icon: FileText },
  { label: 'Pending Review', status: 'PENDING', Icon: Clock },
  { label: 'Approved Reports', status: 'APPROVED', Icon: CheckCircle },
  { label: 'Rejected Reports', status: 'REJECTED', Icon: XCircle }
];

function IncidentDetails({ location, description }) {
  const hasCoordinates = Number.isFinite(location?.latitude) && Number.isFinite(location?.longitude);
  if (!location?.label && !hasCoordinates && !description) {
    return <p>Incident details unavailable.</p>;
  }
  return (
    <dl className="admin-incident-details">
      {(location?.label || hasCoordinates) && (
        <>
          <dt>Incident location</dt>
          {location.label && <dd dir="auto">{location.label}</dd>}
          {hasCoordinates && <dd>Latitude {location.latitude}, longitude {location.longitude}</dd>}
        </>
      )}
      {description && (
        <>
          <dt>Incident description</dt>
          <dd dir="auto">{description}</dd>
        </>
      )}
    </dl>
  );
}

function ReportCard({ report, Icon, blocked, submitting, onModerate, accountId }) {
  const { reportId, category, status, incidentDate, incidentTime, severity, createdAt, reviewedAt, verified } = report;
  return (
    <article className="admin-report-card">
      <div className="admin-report-details">
        <div className="admin-report-icon"><Icon size={23} /></div>
        <div className="admin-report-info">
          <h3>{category || reportId}</h3>
          {category && <p>Report ID {reportId}</p>}
          {(incidentDate || incidentTime) && (
            <p className="admin-report-date">
              <Clock size={14} /> Incident {incidentDate}{incidentDate && incidentTime && ' at '}{incidentTime}
            </p>
          )}
          {severity && <p>{Object.hasOwn(severityLabels, severity) ? severityLabels[severity] : severity} severity</p>}
          {createdAt && <p>Submitted <time dateTime={createdAt}>{createdAt}</time></p>}
          {reviewedAt && <p>Reviewed <time dateTime={reviewedAt}>{reviewedAt}</time></p>}
          <IncidentDetails location={report.location} description={report.description} />
          <ReportPhoto reportId={report.reportId} accountId={accountId} metadata={report.photo} />
        </div>
      </div>
      <div className="admin-report-actions">
        <span className={`admin-status ${status.toLowerCase()}`}>{adminReportStatuses[status]}</span>
        {status === 'APPROVED' && verified === true && <span className="admin-report-date">Verified</span>}
        {status === 'PENDING' && (
          blocked ? <p className="admin-report-date">Decision already attempted</p> : (
            <div className="admin-action-buttons">
              <button type="button" className="admin-approve-button" disabled={submitting}
                onClick={() => onModerate(report, 'APPROVED')}>
                <CheckCircle size={16} /> Approve
              </button>
              <button type="button" className="admin-reject-button" disabled={submitting}
                onClick={() => onModerate(report, 'REJECTED')}>
                <XCircle size={16} /> Reject
              </button>
            </div>
          )
        )}
      </div>
    </article>
  );
}

function AdminWorkspace({ user }) {
  const accountId = user.id;
  const [status, setStatus] = useState('PENDING');
  const [page, setPage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [notice, setNotice] = useState(null);
  const [savingReportId, setSavingReportId] = useState(null);
  const [savedDecisions, setSavedDecisions] = useState(new Map());
  const [conflicts, setConflicts] = useState(new Set());
  const reviewRequest = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    loadAdminReports({ accountId, signal }).then(
      (reports) => { if (!signal.aborted) setResult({ reports }); },
      (error) => { if (!signal.aborted) setResult({ error }); }
    );
    return () => controller.abort();
  }, [accountId, attempt]);

  useEffect(() => () => reviewRequest.current?.abort(), []);

  const summary = result?.reports ? summarizeAdminReports(result.reports, savedDecisions) : null;
  const queue = summary?.queues[status] ?? [];
  const lastPage = Math.max(0, Math.ceil(queue.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const start = currentPage * pageSize;
  const visible = queue.slice(start, start + pageSize);
  const unknownType = visible.filter((report) => !reportGroups.some(({ type }) => type === report.reportType));
  const submitting = savingReportId !== null;
  const loading = result === null;

  function reload() {
    setPage(0);
    setResult(null);
    setAttempt((value) => value + 1);
  }

  async function handleModeration(report, decision) {
    if (reviewRequest.current || report.status !== 'PENDING' ||
      savedDecisions.has(report.reportId) || conflicts.has(report.reportId)) return;
    const action = decision === 'APPROVED' ? 'Approve' : 'Reject';
    if (!window.confirm(`${action} report ${report.reportId}? This updates its stored status.`)) return;

    const controller = new AbortController();
    reviewRequest.current = controller;
    setSavingReportId(report.reportId);
    setNotice(null);
    try {
      const saved = await moderateAdminReport(report.reportId, decision, { accountId, signal: controller.signal });
      if (controller.signal.aborted) return;
      setSavedDecisions((previous) => new Map(previous).set(report.reportId, { ...report, ...saved }));
      setNotice({ message: `Report ${report.reportId} was ${adminReportStatuses[saved.status].toLowerCase()}.` });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 401 || error.status === 403) {
        setResult({ error });
      } else {
        setNotice({ error: true, message: error.message });
        if (error.status === 409) {
          setConflicts((previous) => new Set(previous).add(report.reportId));
          reload();
        }
      }
    } finally {
      if (!controller.signal.aborted) {
        reviewRequest.current = null;
        setSavingReportId(null);
      }
    }
  }

  function renderReport(report, Icon) {
    return <ReportCard key={report.reportId} report={report} Icon={Icon} blocked={conflicts.has(report.reportId)}
      submitting={submitting} onModerate={handleModeration} accountId={accountId} />;
  }

  return (
    <div className="admin-page">
      <aside className="admin-sidebar">
        <Link to="/" className="admin-logo">
          <ShieldCheck size={32} />
          <span>Safe<span className="gradient-text">Road</span></span>
        </Link>
        <p className="admin-menu-title">ADMIN MENU</p>
        <nav className="admin-nav">
          <a href="#overview" className="active"><LayoutDashboard size={19} /> Overview</a>
          <a href="#accidents"><FileText size={19} /> Accident Reports</a>
          <a href="#hazards"><AlertTriangle size={19} /> Hazard Reports</a>
        </nav>
        <Link to="/" className="admin-back"><ArrowLeft size={18} /> Back to Website</Link>
      </aside>

      <main className="admin-main" id="overview">
        <header className="admin-header">
          <div>
            <h1>Admin Dashboard</h1>
            <p>Manage road safety reports.</p>
          </div>
          <div className="admin-profile">
            <ShieldCheck size={22} />
            <span>{user.name || user.email || 'Administrator'}</span>
          </div>
        </header>

        <section className="admin-welcome">
          <div>
            <span>ADMINISTRATION PANEL</span>
            <h2>Welcome{user.name ? ', ' + user.name : ''}!</h2>
            <p>Review the current status of accident and road hazard reports.</p>
          </div>
          <ShieldCheck size={65} />
        </section>

        <div className="admin-notice admin-review-notice">
          <ShieldCheck size={20} />
          <p>Review the incident location and description before deciding. Keep these details within the review workflow.</p>
        </div>

        <section className="admin-section" aria-busy={loading}>
          <h2>Report Overview</h2>
          <div className="admin-stats">
            {statistics.map(({ label, status, Icon }) => (
              <div className="admin-stat-card" key={label}>
                <Icon size={25} />
                <h3>{summary ? (status ? summary.queues[status].length : summary.total) : '—'}</h3>
                <p>{label}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="admin-section" aria-labelledby="admin-queue-heading">
          <h2 id="admin-queue-heading">Report Queue</h2>
          <div className="admin-queue-controls">
            <label htmlFor="admin-report-status">Status
              <select id="admin-report-status" value={status} disabled={submitting}
                onChange={(event) => { setStatus(event.target.value); setPage(0); }}>
                {Object.entries(adminReportStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            {summary && <button type="button" disabled={submitting} onClick={reload}>Refresh</button>}
          </div>
          {submitting && <p className="admin-feedback" role="status">Saving decision for report {savingReportId}…</p>}
          {notice && (
            <p className={`admin-feedback ${notice.error ? 'admin-feedback-error' : ''}`}
              role={notice.error ? 'alert' : 'status'}>{notice.message}</p>
          )}
          {loading && <p className="admin-empty" role="status">Loading moderation queues…</p>}
          {result?.error && (
            <div className="admin-empty">
              <p role="alert">{result.error.message}</p>
              {result.error.status !== 401 && result.error.status !== 403 && (
                <button type="button" onClick={reload}>Retry</button>
              )}
            </div>
          )}
          {summary && (
            <>
              {visible.length > 0 && (
                <p className="admin-feedback" role="status">
                  Showing {start + 1}–{start + visible.length} of {queue.length} {adminReportStatuses[status].toLowerCase()} reports
                </p>
              )}
              {reportGroups.map(({ id, type, title, Icon }) => {
                const reports = visible.filter((report) => report.reportType === type);
                return (
                  <section className="admin-queue-group" key={id} id={id}>
                    <h3>{title}</h3>
                    {reports.length ? (
                      <div className="admin-report-list">{reports.map((report) => renderReport(report, Icon))}</div>
                    ) : (
                      <div className="admin-empty">
                        <Icon size={32} />
                        <p>{queue.length ? 'No reports of this type on this page.' : 'No reports of this type match this status.'}</p>
                      </div>
                    )}
                  </section>
                );
              })}
              {unknownType.length > 0 && (
                <section className="admin-queue-group">
                  <h3>Other Reports</h3>
                  <div className="admin-report-list">{unknownType.map((report) => renderReport(report, FileText))}</div>
                </section>
              )}
              {lastPage > 0 && (
                <nav className="admin-queue-controls admin-pagination" aria-label="Report pages">
                  <button type="button" disabled={currentPage === 0 || submitting}
                    onClick={() => setPage(currentPage - 1)}>Previous</button>
                  <span>Page {currentPage + 1} of {lastPage + 1}</span>
                  <button type="button" disabled={currentPage === lastPage || submitting}
                    onClick={() => setPage(currentPage + 1)}>Next</button>
                </nav>
              )}
            </>
          )}
        </section>
      </main>
    </div>
  );
}

export default function AdminDashboard() {
  const { user } = useAuth();
  return <AdminWorkspace key={user.id} user={user} />;
}
