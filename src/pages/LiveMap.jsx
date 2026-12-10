
import { Link } from 'react-router-dom';
import {
  ShieldCheck,
  ArrowLeft,
  MapPin,
  AlertTriangle,
  Navigation,
  Filter,
  Clock
} from 'lucide-react';

import './LiveMap.css';

function LiveMap() {
  return (
    <div className="live-map-page">

      <header className="live-map-header">
        <Link to="/" className="live-map-logo">
          <ShieldCheck size={30} />
          <span>Safe<span className="gradient-text">Road</span></span>
        </Link>

        <Link to="/dashboard" className="map-back-link">
          <ArrowLeft size={18} /> Dashboard
        </Link>
      </header>

      <main className="live-map-content">

        <div className="live-map-title">
          <div>
            <span>ROAD SAFETY MONITORING</span>
            <h1>Live Accident Map</h1>
            <p>View reported road accidents and hazards in your area.</p>
          </div>

          <button
            className="map-location-button"
            onClick={() => alert('Location services will be connected later.')}
          >
            <Navigation size={18} />
            My Location
          </button>
        </div>

        <div className="map-layout">

          {/* Map Area */}
          <section className="map-display">
            <div className="map-placeholder">

              <div className="map-placeholder-icon">
                <MapPin size={48} />
              </div>

              <h2>SafeRoad Live Map</h2>

              <p>
                Interactive accident and road hazard map
                will appear here.
              </p>

              <span className="map-coming-soon">
                MAP INTEGRATION COMING SOON
              </span>

            </div>

            <div className="map-legend">
              <span><i className="legend-accident"></i> Accident</span>
              <span><i className="legend-hazard"></i> Road Hazard</span>
              <span><i className="legend-verified"></i> Verified Report</span>
            </div>
          </section>

          {/* Map Sidebar */}
          <aside className="map-sidebar">

            <div className="map-sidebar-heading">
              <div>
                <h2>Nearby Reports</h2>
                <p>Recent road safety reports</p>
              </div>

              <Filter size={20} />
            </div>

            <div className="map-empty-state">
              <AlertTriangle size={35} />
              <h3>No Reports Available</h3>
              <p>
                Approved accident and hazard reports
                will appear here.
              </p>
            </div>

            <div className="map-info-card">
              <Clock size={20} />
              <p>
                Reports are displayed after administrator
                verification.
              </p>
            </div>

          </aside>

        </div>

      </main>
    </div>
  );
}

export default LiveMap;
