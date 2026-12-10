
import {
  UserPlus,
  FileText,
  ShieldCheck,
  MapPin,
  Bell
} from 'lucide-react';

import './HowItWorks.css';

const steps = [
  {
    icon: UserPlus,
    number: '01',
    title: 'Create Your Account',
    description:
      'Register or sign in to access the SafeRoad platform and its safety features.'
  },
  {
    icon: FileText,
    number: '02',
    title: 'Report an Incident',
    description:
      'Submit an accident or road hazard report with details and GPS location.'
  },
  {
    icon: ShieldCheck,
    number: '03',
    title: 'Admin Verification',
    description:
      'Administrators review reports before approving or rejecting them.'
  },
  {
    icon: MapPin,
    number: '04',
    title: 'View Verified Incidents',
    description:
      'Approved incidents become available on the public incident map.'
  },
  {
    icon: Bell,
    number: '05',
    title: 'Receive Nearby Alerts',
    description:
      'Opted-in users can receive alerts about verified incidents nearby.'
  }
];

function HowItWorks() {
  return (
  <section id="how-it-works" className="how-it-works-section reveal">
      <div className="section-container">
        <div className="how-heading">
          <span className="section-label">HOW IT WORKS</span>

          <h2 className="section-title">
            Your Journey to <span className="gradient-text">Safer Roads</span>
          </h2>

          <p className="section-description">
            A simple process that connects road users with verified
            road-safety information.
          </p>
        </div>

        <div className="how-grid">
          {steps.map((step) => {
            const Icon = step.icon;

            return (
              <article className="how-card" key={step.number}>
                <span className="step-number">{step.number}</span>

                <div className="how-icon">
                  <Icon size={28} />
                </div>

                <h3>{step.title}</h3>
                <p>{step.description}</p>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export default HowItWorks;
