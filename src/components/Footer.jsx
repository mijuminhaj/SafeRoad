import { ShieldCheck, Mail, MapPin } from 'lucide-react';
import { Link } from 'react-router-dom';
import './Footer.css';

const currentYear = new Date().getFullYear()

function Footer() {
  return (
  <footer className="footer reveal">
      <div className="section-container">
        <div className="footer-main">

          <div className="footer-brand">
            <Link to="/" className="footer-logo">
              <ShieldCheck size={30} />
              <span>Safe<span className="gradient-text">Road</span></span>
            </Link>

            <p>
              Making every journey safer and smarter through
              technology, verified reports and road safety awareness.
            </p>

            <div className="footer-contact">
              <span><Mail size={16} /> SafeRoad Project</span>
              <span><MapPin size={16} /> AWS Cloud Platform</span>
            </div>
          </div>

          <div className="footer-links">
            <h3>Quick Links</h3>
            <a href="#home">Home</a>
            <a href="#features">Features</a>
            <a href="#how-it-works">How It Works</a>
            <a href="#about">About Us</a>
          </div>

          <div className="footer-links">
            <h3>Our Features</h3>
            <a href="#features">Accident Reporting</a>
            <a href="#features">Road Hazard Reporting</a>
            <a href="#features">Live Incident Map</a>
            <a href="#features">Nearby Safety Alerts</a>
          </div>

        </div>

        <div className="footer-bottom">
          <p>© {currentYear} SafeRoad. All rights reserved.</p>
          <span>Smart Road Safety and Accident Alert System</span>
        </div>
      </div>
    </footer>
  );
}

export default Footer;