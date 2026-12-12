
import { useState } from 'react';
import { Link } from 'react-router-dom';

import {
  ShieldCheck,
  LayoutDashboard,
  FileText,
  AlertTriangle,
  CheckCircle,
  XCircle,
  Clock,
  Users,
  ArrowLeft,
  MapPin
} from 'lucide-react';

import { useAuth } from '../auth/useAuth';
import './AdminDashboard.css';

function AdminDashboard() {
  const { user } = useAuth();

  // Sample reports for frontend testing
  const [reports, setReports] = useState([
    {
      id: 1,
      type: 'Accident',
      title: 'Vehicle Collision',
      location: 'Kozhikode, Kerala',
      date: '2026-12-08',
      status: 'Pending'
    },
    {
      id: 2,
      type: 'Hazard',
      title: 'Road Pothole',
      location: 'Malappuram, Kerala',
      date: '2026-12-09',
      status: 'Pending'
    },
    {
      id: 3,
      type: 'Accident',
      title: 'Motorcycle Accident',
      location: 'Kochi, Kerala',
      date: '2026-12-07',
      status: 'Pending'
    }
  ]);

  // Approve or reject a report
  const handleReportAction = (id, newStatus) => {
    setReports((currentReports) =>
      currentReports.map((report) =>
        report.id === id
          ? { ...report, status: newStatus }
          : report
      )
    );
  };

  // Dynamic statistics
  const totalReports = reports.length;

  const pendingReports = reports.filter(
    (report) => report.status === 'Pending'
  ).length;

  const approvedReports = reports.filter(
    (report) => report.status === 'Approved'
  ).length;

  const rejectedReports = reports.filter(
    (report) => report.status === 'Rejected'
  ).length;

  // Separate report categories
  const accidentReports = reports.filter(
    (report) => report.type === 'Accident'
  );

  const hazardReports = reports.filter(
    (report) => report.type === 'Hazard'
  );

  // Report card
  const ReportCard = ({ report }) => (
    <div className="admin-report-card">

      <div className="admin-report-details">

        <div className="admin-report-icon">
          {report.type === 'Accident' ? (
            <AlertTriangle size={23} />
          ) : (
            <MapPin size={23} />
          )}
        </div>

        <div className="admin-report-info">
          <h3>{report.title}</h3>

          <p>
            <MapPin size={14} />
            {report.location}
          </p>

          <span className="admin-report-date">
            <Clock size={14} />
            {report.date}
          </span>
        </div>

      </div>

      <div className="admin-report-actions">

        <span
          className={`admin-status ${report.status.toLowerCase()}`}
        >
          {report.status}
        </span>

        {report.status === 'Pending' && (
          <div className="admin-action-buttons">

            <button
              className="admin-approve-button"
              onClick={() =>
                handleReportAction(report.id, 'Approved')
              }
            >
              <CheckCircle size={16} />
              Approve
            </button>

            <button
              className="admin-reject-button"
              onClick={() =>
                handleReportAction(report.id, 'Rejected')
              }
            >
              <XCircle size={16} />
              Reject
            </button>

          </div>
        )}

      </div>

    </div>
  );

  return (
    <div className="admin-page">

      {/* Sidebar */}
      <aside className="admin-sidebar">

        <Link to="/" className="admin-logo">
          <ShieldCheck size={32} />
          <span>
            Safe<span className="gradient-text">Road</span>
          </span>
        </Link>

        <p className="admin-menu-title">ADMIN MENU</p>

        <nav className="admin-nav">

          <a href="#overview" className="active">
            <LayoutDashboard size={19} />
            Overview
          </a>

          <a href="#accidents">
            <FileText size={19} />
            Accident Reports
          </a>

          <a href="#hazards">
            <AlertTriangle size={19} />
            Hazard Reports
          </a>

        </nav>

        <Link to="/" className="admin-back">
          <ArrowLeft size={18} />
          Back to Website
        </Link>

      </aside>

      {/* Main Content */}
      <main className="admin-main" id="overview">

        {/* Header */}
        <header className="admin-header">

          <div>
            <h1>Admin Dashboard</h1>
            <p>Manage and verify road safety reports.</p>
          </div>

          <div className="admin-profile">
            <ShieldCheck size={22} />
            <span>{user.name || user.email || 'Administrator'}</span>
          </div>

        </header>

        {/* Welcome Banner */}
        <section className="admin-welcome">

          <div>
            <span>ADMINISTRATION PANEL</span>

            <h2>Welcome{user.name ? ', ' + user.name : ''}!</h2>

            <p>
              Review accident and road hazard reports
              before they become publicly visible.
            </p>
          </div>

          <ShieldCheck size={65} />

        </section>

        {/* Statistics */}
        <section className="admin-section">

          <h2>Report Overview</h2>

          <div className="admin-stats">

            <div className="admin-stat-card">
              <FileText size={25} />
              <h3>{totalReports}</h3>
              <p>Total Reports</p>
            </div>

            <div className="admin-stat-card">
              <Clock size={25} />
              <h3>{pendingReports}</h3>
              <p>Pending Review</p>
            </div>

            <div className="admin-stat-card">
              <CheckCircle size={25} />
              <h3>{approvedReports}</h3>
              <p>Approved Reports</p>
            </div>

            <div className="admin-stat-card">
              <XCircle size={25} />
              <h3>{rejectedReports}</h3>
              <p>Rejected Reports</p>
            </div>

          </div>

        </section>

        {/* Accident Reports */}
        <section className="admin-section" id="accidents">

          <h2>Accident Reports</h2>

          {accidentReports.length > 0 ? (
            <div className="admin-report-list">

              {accidentReports.map((report) => (
                <ReportCard
                  key={report.id}
                  report={report}
                />
              ))}

            </div>
          ) : (
            <div className="admin-empty">
              <FileText size={38} />
              <h3>No Accident Reports</h3>
              <p>
                Accident reports will appear here
                for administrator review.
              </p>
            </div>
          )}

        </section>

        {/* Hazard Reports */}
        <section className="admin-section" id="hazards">

          <h2>Road Hazard Reports</h2>

          {hazardReports.length > 0 ? (
            <div className="admin-report-list">

              {hazardReports.map((report) => (
                <ReportCard
                  key={report.id}
                  report={report}
                />
              ))}

            </div>
          ) : (
            <div className="admin-empty">
              <AlertTriangle size={38} />
              <h3>No Hazard Reports</h3>
              <p>
                Road hazard reports will appear here
                for administrator review.
              </p>
            </div>
          )}

        </section>

        {/* Notice */}
        <div className="admin-notice">

          <Users size={20} />

          <p>
            This prototype uses sample reports. Changes to report
            status last until you leave the page.
          </p>

        </div>

      </main>

    </div>
  );
}

export default AdminDashboard;
