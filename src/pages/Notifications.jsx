
import { Link, useOutletContext } from 'react-router-dom';
import { types } from '../maps/incidents';
import { ShieldCheck, ArrowLeft } from 'lucide-react';
import NearbyAlerts from '../components/NearbyAlerts';
import './Notifications.css';

function Notifications() {
  const { history } = useOutletContext();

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

          <p>Saved reports expire seven days after the original submission. History does not confirm current road conditions.</p>
        </section>
        <section className="saved-history" aria-label="Saved notification history">
          <div className="history-heading">
            <h2>Saved notifications</h2>
            <span>{history.count}</span>
            <button type="button" disabled={history.busy} onClick={history.refresh}>
              {history.error || history.failed ? 'Retry history' : 'Refresh history'}
            </button>
          </div>
          <div role="status">
            {history.busy && 'Updating notifications…'}
            {history.feedback}
            {history.error && <p>{history.error}</p>}
            {history.partial && <p>Incomplete history. Only loaded notifications are counted.
              {history.failed && ' A page could not be loaded.'}
              {history.skipped && ' Some data could not be verified.'}</p>}
            {!history.busy && !history.error && !history.partial && !history.items.length &&
              <p>No saved notifications. You can save a nearby report below.</p>}
          </div>
          <ul>
            {history.items.map(item => (
              <li key={item.notificationId} className={item.isRead ? 'history-read' : 'history-unread'}>
                <div>
                  <strong>{item.category}</strong>
                  <p>{types[item.reportType].label} · {item.isRead ? 'Read' : 'Unread'}</p>
                  <p>Saved <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time></p>
                </div>
                <div className="history-actions">
                  {!item.isRead && <button type="button" disabled={history.busy}
                    onClick={() => history.markRead(item.notificationId)}>Mark as read</button>}
                  <button type="button" disabled={history.busy} className="history-delete" onClick={() => {
                    if (window.confirm('Delete the saved notification for ' + item.category + ' from your account?')) {
                      history.remove(item.notificationId);
                    }
                  }}>Delete</button>
                </div>
              </li>
            ))}
          </ul>
          {history.cursor && <button type="button" disabled={history.busy} onClick={history.more}>
            {history.failed ? 'Retry next page' : 'Load more notifications'}
          </button>}
        </section>
        <NearbyAlerts />

      </main>

    </div>
  );
}

export default Notifications;
