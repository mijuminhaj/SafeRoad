
import {
  AlertTriangle,
  Construction,
  MapPin,
  Bell,
  ShieldCheck,
  Siren,
  CloudRain,
  Activity
} from 'lucide-react';

import FeatureCard from './FeatureCard';
import './Features.css';

const features = [
  {
    icon: AlertTriangle,
    title: 'Accident Reporting',
    description:
      'Report road accidents with descriptions, GPS location and optional photos.',
    color: '#ff6b81',
    link: '/report-accident'
  },
  {
    icon: Construction,
    title: 'Road Hazard Reporting',
    description:
      'Report potholes, damaged roads and other dangerous road conditions.',
    color: '#ffc857',
    link: '/report-hazard'
  },
  {
    icon: MapPin,
    title: 'Live Incident Map',
    description:
      'Explore verified accident and road hazard locations on an interactive map.',
    color: '#00D5C0',
    link: '/live-map'
  },
  {
    icon: Bell,
    title: 'Nearby Safety Alerts',
    description:
      'Receive notifications about verified incidents near your selected area.',
    color: '#8B7CFF',
    link: '/notifications'
  },
  {
    icon: ShieldCheck,
    title: 'Admin Verification',
    description:
      'Administrators review reports before they become visible to the public.',
    color: '#00D5C0',
    link: '/admin'
  },
  {
    icon: Siren,
    title: 'Emergency SOS',
    description:
      'Share your location with selected emergency contacts when you need help.',
    color: '#ff6b81',
    link: '/emergency-sos'
  },
  {
    icon: CloudRain,
    title: 'Weather Road Alerts',
    description:
      'View weather-related road safety warnings when weather data is available.',
    color: '#8B7CFF',
    link: '/notifications'
  },
  {
    icon: Activity,
    title: 'Road Hotspot Analytics',
    description:
      'Explore areas with repeated reports to help identify potential road safety concerns.',
    color: '#ffc857',
    link: '/analytics'
  }
];

function Features() {
  return (
    <section id="features" className="features-section reveal">
      <div className="section-container">

        <div className="features-heading">
          <span className="section-label">OUR FEATURES</span>

          <h2 className="section-title">
            Everything for <span className="gradient-text">Safer Roads</span>
          </h2>

          <p className="section-description">
            Smart tools that help communities report road incidents,
            stay informed and make safer travel decisions.
          </p>
        </div>

        <div className="features-grid">
          {features.map((feature, index) => (
            <FeatureCard
              key={index}
              icon={feature.icon}
              title={feature.title}
              description={feature.description}
              color={feature.color}
              link={feature.link}
            />
          ))}
        </div>

      </div>
    </section>
  );
}

export default Features;
