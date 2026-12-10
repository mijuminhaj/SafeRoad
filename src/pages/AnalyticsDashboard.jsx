
import { Link } from 'react-router-dom';

import {
  ShieldCheck,
  ArrowLeft,
  BarChart3,
  TrendingUp,
  FileText,
  AlertTriangle,
  CheckCircle,
  Clock,
  XCircle,
  MapPin
} from 'lucide-react';

import './AnalyticsDashboard.css';

function AnalyticsDashboard() {

  // Temporary sample analytics data
  const analytics = {
    totalReports: 120,
    accidentReports: 72,
    hazardReports: 48,
    approvedReports: 85,
    pendingReports: 25,
    rejectedReports: 10
  };

  const approvalRate = Math.round(
    (analytics.approvedReports / analytics.totalReports) * 100
  );

  return (
    <div className="analytics-page">

      {/* Header */}
      <header className="analytics-header">

        <Link to="/" className="analytics-logo">
          <ShieldCheck size={30} />
          <span>
            Safe<span className="gradient-text">Road</span>
          </span>
        </Link>

        <Link to="/dashboard" className="analytics-back">
          <ArrowLeft size={18} />
          Dashboard
        </Link>

      </header>

      <main className="analytics-container">

        {/* Page Heading */}
        <section className="analytics-heading">

          <span>ROAD SAFETY INSIGHTS</span>

          <h1>Safety Analytics Dashboard</h1>

          <p>
            Explore road accident and hazard reporting statistics.
          </p>

        </section>

        {/* Summary Cards */}
        <section className="analytics-section">

          <h2>Report Summary</h2>

          <div className="analytics-stats">

            <div className="analytics-stat-card">
              <FileText size={27} />
              <h3>{analytics.totalReports}</h3>
              <p>Total Reports</p>
            </div>

            <div className="analytics-stat-card">
              <AlertTriangle size={27} />
              <h3>{analytics.accidentReports}</h3>
              <p>Accident Reports</p>
            </div>

            <div className="analytics-stat-card">
              <MapPin size={27} />
              <h3>{analytics.hazardReports}</h3>
              <p>Road Hazard Reports</p>
            </div>

            <div className="analytics-stat-card">
              <TrendingUp size={27} />
              <h3>{approvalRate}%</h3>
              <p>Approval Rate</p>
            </div>

          </div>

        </section>

        {/* Report Status */}
        <section className="analytics-section">

          <h2>Report Status</h2>

          <div className="analytics-status-grid">

            <div className="analytics-status-card">
              <CheckCircle size={25} />
              <div>
                <h3>{analytics.approvedReports}</h3>
                <p>Approved Reports</p>
              </div>
            </div>

            <div className="analytics-status-card">
              <Clock size={25} />
              <div>
                <h3>{analytics.pendingReports}</h3>
                <p>Pending Reports</p>
              </div>
            </div>

            <div className="analytics-status-card">
              <XCircle size={25} />
              <div>
                <h3>{analytics.rejectedReports}</h3>
                <p>Rejected Reports</p>
              </div>
            </div>

          </div>

        </section>

        {/* Distribution */}
        <section className="analytics-section">

          <h2>Report Distribution</h2>

          <div className="analytics-distribution">

            <div className="distribution-item">

              <div className="distribution-heading">
                <span>Accident Reports</span>
                <strong>{analytics.accidentReports}</strong>
              </div>

              <div className="distribution-track">
                <div
                  className="distribution-fill accident-fill"
                  style={{
                    width: `${(analytics.accidentReports / analytics.totalReports) * 100}%`
                  }}
                ></div>
              </div>

            </div>

            <div className="distribution-item">

              <div className="distribution-heading">
                <span>Road Hazard Reports</span>
                <strong>{analytics.hazardReports}</strong>
              </div>

              <div className="distribution-track">
                <div
                  className="distribution-fill hazard-fill"
                  style={{
                    width: `${(analytics.hazardReports / analytics.totalReports) * 100}%`
                  }}
                ></div>
              </div>

            </div>

          </div>

        </section>

        {/* Information */}
        <section className="analytics-info">

          <BarChart3 size={25} />

          <div>
            <h3>About These Analytics</h3>
            <p>
              These figures are sample demonstration data.
              The final dashboard will display statistics
              generated from verified SafeRoad reports.
              Hotspot summaries will be based on reported
              incidents, not accident predictions.
            </p>
          </div>

        </section>

      </main>

    </div>
  );
}

export default AnalyticsDashboard;
