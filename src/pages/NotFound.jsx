import { Link } from 'react-router-dom';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import './NotFound.css';

export default function NotFound() {
  return (
    <main className="not-found-page">
      <section className="not-found-card" aria-labelledby="not-found-title">
        <Link to="/" className="not-found-logo" aria-label="SafeRoad home">
          <ShieldCheck size={32} aria-hidden="true" />
          <span>Safe<span className="gradient-text">Road</span></span>
        </Link>

        <p className="not-found-code" aria-hidden="true">404</p>
        <h1 id="not-found-title">Page Not Found</h1>
        <p className="not-found-message">
          The page you are looking for does not exist or may have moved.
        </p>
        <Link to="/" className="primary-button not-found-home">
          <ArrowLeft size={18} aria-hidden="true" />
          Return to Home
        </Link>
      </section>
    </main>
  );
}
