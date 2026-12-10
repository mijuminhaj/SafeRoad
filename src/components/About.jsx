
import {
  ShieldCheck,
  MapPinned,
  Users,
  Cloud
} from 'lucide-react';

import './About.css';

function About() {
  return (
   <section id="about" className="about-section reveal">
      <div className="section-container about-container">

        <div className="about-content">
          <span className="section-label">ABOUT SAFEROAD</span>

          <h2 className="section-title">
            Building a <span className="gradient-text">Safer Road</span>
            <br />
            Community
          </h2>

          <p>
            SafeRoad is a cloud-based road safety platform designed
            to help people report road accidents and dangerous
            road conditions.
          </p>

          <p>
            By combining incident reporting, administrator
            verification, interactive mapping and nearby alerts,
            SafeRoad aims to make important road safety information
            more accessible to road users.
          </p>

          <div className="about-highlights">
            <div>
              <ShieldCheck />
              <span>Verified Reports</span>
            </div>

            <div>
              <MapPinned />
              <span>Location-Based Safety</span>
            </div>

            <div>
              <Users />
              <span>Community Awareness</span>
            </div>

            <div>
              <Cloud />
              <span>AWS Cloud Platform</span>
            </div>
          </div>
        </div>

        <div className="about-visual">
          <div className="about-visual-card">
            <ShieldCheck size={65} />
            <h3>SafeRoad</h3>
            <p>Smart Road Safety and Accident Alert System</p>
            <span>Powered by AWS Cloud Technology</span>
          </div>
        </div>

      </div>
    </section>
  );
}

export default About;
