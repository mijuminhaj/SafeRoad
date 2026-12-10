
import { Link } from 'react-router-dom';

import {
  ShieldCheck,
  ArrowLeft,
  Bell,
  AlertTriangle,
  MapPin,
  Clock,
  CheckCircle,
  CloudRain
} from 'lucide-react';

import './Notifications.css';

function Notifications() {

  const notifications = [
    {
      id: 1,
      type: 'accident',
      title: 'Accident Reported Nearby',
      message: 'A vehicle collision has been reported in Kozhikode.',
      location: 'Kozhikode, Kerala',
      time: '10 minutes ago',
      status: 'Verified'
    },
    {
      id: 2,
      type: 'hazard',
      title: 'Road Hazard Alert',
      message: 'A pothole has been reported on the road ahead.',
      location: 'Malappuram, Kerala',
      time: '35 minutes ago',
      status: 'Verified'
    },
    {
      id: 3,
      type: 'weather',
      title: 'Weather Safety Notice',
      message: 'Heavy rainfall may affect road visibility and driving conditions.',
      location: 'Kerala',
      time: '1 hour ago',
      status: 'Weather Notice'
    }
  ];

  return (
    <div className="notifications-page">

      {/* Header */}
      <header className="notifications-header">

        <Link to="/" className="notifications-logo">
          <ShieldCheck size={30} />
          <span>
            Safe<span className="gradient-text">Road</span>
          </span>
        </Link>

        <Link to="/dashboard" className="notifications-back">
          <ArrowLeft size={18} />
          Dashboard
        </Link>

      </header>

      <main className="notifications-container">

        {/* Heading */}
        <section className="notifications-heading">

          <span>ROAD SAFETY UPDATES</span>

          <h1>Safety Notifications</h1>

          <p>
            Stay informed about nearby accidents,
            road hazards and important safety updates.
          </p>

        </section>

        {/* Summary */}
        <section className="notification-summary">

          <div className="notification-summary-icon">
            <Bell size={27} />
          </div>

          <div>
            <h2>{notifications.length} Notifications</h2>
            <p>Recent safety updates in your area</p>
          </div>

        </section>

        {/* Notification List */}
        <section className="notification-list-section">

          <h2>Recent Notifications</h2>

          <div className="notification-list">

            {notifications.map((notification) => (

              <article
                className="notification-card"
                key={notification.id}
              >

                <div className={`notification-icon ${notification.type}`}>

                  {notification.type === 'accident' && (
                    <AlertTriangle size={25} />
                  )}

                  {notification.type === 'hazard' && (
                    <MapPin size={25} />
                  )}

                  {notification.type === 'weather' && (
                    <CloudRain size={25} />
                  )}

                </div>

                <div className="notification-content">

                  <div className="notification-title-row">

                    <h3>{notification.title}</h3>

                    <span className="notification-status">
                      {notification.status}
                    </span>

                  </div>

                  <p>{notification.message}</p>

                  <div className="notification-meta">

                    <span>
                      <MapPin size={14} />
                      {notification.location}
                    </span>

                    <span>
                      <Clock size={14} />
                      {notification.time}
                    </span>

                  </div>

                </div>

                <CheckCircle
                  className="notification-check"
                  size={20}
                />

              </article>

            ))}

          </div>

        </section>

        {/* Information */}
        <div className="notifications-notice">

          <ShieldCheck size={22} />

          <p>
            These are sample notifications for demonstration.
            In the final system, nearby alerts will be generated
            from verified reports and configured weather updates.
          </p>

        </div>

      </main>

    </div>
  );
}

export default Notifications;
