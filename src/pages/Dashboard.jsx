
import { Link } from 'react-router-dom';

import {
  ShieldCheck,
  MapPin,
  AlertTriangle,
  FileText,
  Bell,
  PlusCircle,
  Clock,
  CheckCircle,
  BarChart3,
  User
} from 'lucide-react';

import { useAuth } from '../auth/useAuth';
import { useAuthAction } from '../auth/useAuthAction';
import './Dashboard.css';

function Dashboard() {
  const { user, logout } = useAuth();
  const { busy, error, run } = useAuthAction();
  const initial = (user.name || user.email || '?').charAt(0).toUpperCase();

  return (
    <div className="dashboard-page">

      {/* Sidebar */}
      <aside className="dashboard-sidebar">
        <Link to="/" className="dashboard-logo">
          <ShieldCheck size={32} />
          <span>Safe<span className="gradient-text">Road</span></span>
        </Link>

        <p className="sidebar-heading">MAIN MENU</p>

        <nav className="dashboard-nav">
          <a href="#overview" className="active">
            <FileText size={19} /> Overview
          </a>
          <a href="#reports">
            <AlertTriangle size={19} /> My Reports
          </a>
          <a href="#alerts">
            <Bell size={19} /> Safety Alerts
          </a>
          <Link to="/live-map">
            <MapPin size={19} /> Live Accident Map
          </Link>
        </nav>

        <Link to="/" className="dashboard-back">
          ← Back to Website
        </Link>
      </aside>

      {/* Main Content */}
      <main className="dashboard-main" id="overview">

        <header className="dashboard-header">
          <div>
            <h1>My Dashboard</h1>
            <p>Welcome to your SafeRoad safety dashboard.</p>
          </div>

          <div className="dashboard-user">
            <Link to="/profile" className="dashboard-identity">
              <div className="user-avatar" aria-hidden="true">{initial}</div>
              <div>
                <strong>{user.name || 'My Account'}</strong>
                <p>{user.email}</p>
              </div>
            </Link>
            <button className="dashboard-logout" type="button" disabled={busy}
              onClick={() => void run(() => logout())}>
              {busy ? 'Signing out…' : 'Log out'}
            </button>
          </div>
        </header>
        {error && <p className="auth-error" role="alert">{error}</p>}

        {/* Welcome Section */}
        <section className="dashboard-welcome">
          <div>
            <span className="welcome-label">SAFER JOURNEYS START HERE</span>
            <h2>Welcome to SafeRoad!</h2>
            <p>
              Stay informed, report road incidents and help make
              every journey safer.
            </p>
          </div>

          <ShieldCheck size={75} />
        </section>

        {/* Quick Actions */}




        <section className="dashboard-section">
          <h2>Quick Actions</h2>

          <div className="quick-actions">
            
           <Link to="/report-accident" className="quick-action-link">
  <PlusCircle size={24} />
  <span>Report Accident</span>
</Link>

    <Link to="/report-hazard" className="quick-action-link">
  <AlertTriangle size={24} />
  <span>Report Road Hazard</span>
</Link>
           <Link to="/live-map" className="quick-action-link">
  <MapPin size={24} />
  <span>View Live Map</span>
</Link>

<Link to="/emergency-sos" className="quick-action-link">
  <AlertTriangle size={24} />
  <span>Emergency SOS</span>
</Link>
            {user.isAdmin && (
              <Link to="/admin" className="quick-action-link">
                <ShieldCheck size={24} />
                <span>Admin Dashboard</span>
              </Link>
            )}

 
<Link to="/analytics" className="quick-action-link">
  <BarChart3 size={24} />
  <span>Safety Analytics</span>
</Link>

<Link to="/profile" className="quick-action-link">
  <User size={24} />
  <span>My Profile</span>
</Link>

<Link to="/notifications" className="quick-action-link">
  <Bell size={24} />
  <h3>Safety Notifications</h3>
  <p>View nearby accident alerts and road safety updates.</p>
</Link>






          </div>
        </section>

        {/* Statistics */}
        <section className="dashboard-section">
          <h2>My Activity</h2>

          <div className="dashboard-stats">
            <div className="dashboard-stat-card">
              <FileText size={25} />
              <h3>0</h3>
              <p>Total Reports</p>
            </div>

            <div className="dashboard-stat-card">
              <Clock size={25} />
              <h3>0</h3>
              <p>Pending Reports</p>
            </div>

            <div className="dashboard-stat-card">
              <CheckCircle size={25} />
              <h3>0</h3>
              <p>Approved Reports</p>
            </div>
          </div>
        </section>

        {/* Recent Reports */}
        <section className="dashboard-section" id="reports">
          <h2>Recent Reports</h2>

          <div className="recent-reports">
            <FileText size={35} />
            <h3>No Reports Yet</h3>
            <p>
              Your accident and road hazard reports will appear here.
            </p>
          </div>
        </section>

        {/* Safety Alerts */}
        <section className="dashboard-section" id="alerts">
          <h2>Safety Alerts</h2>

          <div className="safety-alert">
            <AlertTriangle size={25} />
            <div>
              <h3>Stay Safe on the Road</h3>
              <p>
                Nearby verified accident and hazard alerts will
                appear here.
              </p>
            </div>
          </div>
        </section>

      </main>
    </div>
  );
}

export default Dashboard;
