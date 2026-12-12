
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/useAuth';
import './Hero.css';
import {
  ShieldCheck,
  MapPin,
  AlertTriangle,
  ArrowRight,
  Activity
} from 'lucide-react';

function Hero() {
  const { user, loading } = useAuth();

  return (
 <section id="home" className="hero reveal">
      <div className="hero-container">

        <div className="hero-content">
          <div className="hero-badge">
            <ShieldCheck size={16} />
            Smart Road Safety Platform
          </div>

          <h1>
            Making Every Journey
            <br />
            <span className="gradient-text">
              Safer and Smarter
            </span>
          </h1>

          <p>
            Report road accidents, identify dangerous road conditions
            and receive nearby safety alerts. Together, we can make
            every journey safer.
          </p>

          <div className="hero-buttons">
            {!loading && (
              <Link to={user ? '/dashboard' : '/register'} className="primary-button">
                {user ? 'Dashboard' : 'Get Started'} <ArrowRight size={18} />
              </Link>
            )}

            <Link to="/live-map" className="secondary-button">
              Explore Live Map <MapPin size={18} />
            </Link>
          </div>

          <div className="hero-trust">
            <ShieldCheck size={18} />
            Verified incident reports for safer roads
          </div>
        </div>

        <div className="hero-visual">
          <div className="hero-image-placeholder">
            <Activity size={55} />
            <h3>SafeRoad Monitoring</h3>
            <p>Smart road safety at a glance</p>
          </div>

          <div className="floating-alert">
            <div className="alert-icon">
              <AlertTriangle size={22} />
            </div>

            <div>
              <strong>Sample Road Alert</strong>
              <p>Accident reported nearby</p>
              <span>Demo notification</span>
            </div>
          </div>
        </div>

      </div>

      <div className="hero-stats">
        <div>
          <h2>10+</h2>
          <p>Platform Features</p>
        </div>

        <div>
          <h2>3 KM</h2>
          <p>Sample Alert Radius</p>
        </div>

        <div>
          <h2>24/7</h2>
          <p>Safety Platform</p>
        </div>
      </div>
    </section>
  );
}

export default Hero;
