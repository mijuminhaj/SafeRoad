
import { Link } from 'react-router-dom';
import {
  ShieldCheck,
  ArrowLeft,
  Siren,
  MapPin,
  Phone,
  Users,
  AlertTriangle
} from 'lucide-react';

import './EmergencySOS.css';

function EmergencySOS() {
  const handleSOS = () => {
    alert(
      'SOS prototype activated. No emergency contacts or emergency services have been notified. AWS integration is not connected yet.'
    );
  };

  return (
    <div className="sos-page">

      <header className="sos-header">
        <Link to="/" className="sos-logo">
          <ShieldCheck size={30} />
          <span>Safe<span className="gradient-text">Road</span></span>
        </Link>

        <Link to="/dashboard" className="sos-back">
          <ArrowLeft size={18} /> Dashboard
        </Link>
      </header>

      <main className="sos-container">

        <div className="sos-heading">
          <span>EMERGENCY ASSISTANCE</span>
          <h1>Emergency SOS</h1>
          <p>
            Request help from your selected emergency contacts
            when you need assistance.
          </p>
        </div>

        <section className="sos-main-card">

          <div className="sos-icon">
            <Siren size={42} />
          </div>

          <h2>Need Emergency Assistance?</h2>

          <p>
            Press the SOS button to activate the emergency
            alert prototype.
          </p>

          <button className="sos-button" onClick={handleSOS}>
            <Siren size={27} />
            ACTIVATE SOS
          </button>

          <span className="sos-status">
            <span className="status-dot"></span>
            SOS system is in prototype mode
          </span>

        </section>

        <div className="sos-info-grid">

          <div className="sos-info-card">
            <MapPin size={27} />
            <h3>Location Sharing</h3>
            <p>
              Your location can be shared with selected contacts
              after location integration is implemented.
            </p>
          </div>

          <div className="sos-info-card">
            <Users size={27} />
            <h3>Emergency Contacts</h3>
            <p>
              Add trusted contacts who can be notified when
              the SOS feature is connected.
            </p>
          </div>

          <div className="sos-info-card">
            <Phone size={27} />
            <h3>Contact Assistance</h3>
            <p>
              The planned system will notify your chosen contacts.
              It does not replace official emergency services.
            </p>
          </div>

        </div>

        <div className="sos-warning">
          <AlertTriangle size={22} />
          <p>
            <strong>Important:</strong> This is currently a frontend
            demonstration. It does not contact police, ambulance,
            emergency services or your contacts. For real emergencies,
            contact the appropriate local emergency service directly.
          </p>
        </div>

      </main>
    </div>
  );
}

export default EmergencySOS;
