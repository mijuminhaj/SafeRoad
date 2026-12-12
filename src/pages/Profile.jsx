
import { useState } from 'react';
import { Link } from 'react-router-dom';

import {
  ShieldCheck,
  ArrowLeft,
  User,
  Mail,
  Phone,
  Users,
  Bell,
  Save,
  CheckCircle
} from 'lucide-react';

import { useAuth } from '../auth/useAuth';
import './Profile.css';

function Profile() {
  const { user } = useAuth();

  const [profile, setProfile] = useState({
    phone: '',
    emergencyContact: '',
    alertsEnabled: false
  });

  const [saved, setSaved] = useState(false);

  const handleChange = (event) => {
    const { name, value, type, checked } = event.target;

    setProfile((currentProfile) => ({
      ...currentProfile,
      [name]: type === 'checkbox' ? checked : value
    }));

    setSaved(false);
  };

  const handleSubmit = (event) => {
    event.preventDefault();

    alert(
      'Profile updated successfully in this prototype. Database integration is not connected yet.'
    );

    setSaved(true);
  };

  return (
    <div className="profile-page">

      {/* Header */}
      <header className="profile-header">

        <Link to="/" className="profile-logo">
          <ShieldCheck size={30} />
          <span>
            Safe<span className="gradient-text">Road</span>
          </span>
        </Link>

        <Link to="/dashboard" className="profile-back">
          <ArrowLeft size={18} />
          Dashboard
        </Link>

      </header>

      <main className="profile-container">

        {/* Heading */}
        <section className="profile-heading">

          <span>ACCOUNT SETTINGS</span>

          <h1>My Profile</h1>

          <p>
            Manage your personal information and road safety preferences.
          </p>

        </section>

        {/* Profile Card */}
        <section className="profile-card">

          <div className="profile-card-heading">

            <div className="profile-avatar">
              <User size={35} />
            </div>

            <div>
              <h2>Personal Information</h2>
              <p>View your SafeRoad account details and try the prototype preferences.</p>
            </div>

          </div>

          <form onSubmit={handleSubmit}>

            <div className="profile-field">

              <label htmlFor="name">
                <User size={16} />
                Full Name
              </label>

              <input
                type="text"
                id="name"
                name="name"
                value={user.name}
                autoComplete="name"
                readOnly
              />

            </div>

            <div className="profile-field">

              <label htmlFor="email">
                <Mail size={16} />
                Email Address
              </label>

              <input
                type="email"
                id="email"
                name="email"
                value={user.email}
                autoComplete="email"
                readOnly
              />

            </div>

            <div className="profile-field">

              <label htmlFor="phone">
                <Phone size={16} />
                Phone Number
              </label>

              <input
                type="tel"
                id="phone"
                name="phone"
                value={profile.phone}
                onChange={handleChange}
                placeholder="Enter your phone number"
              />

            </div>

            <div className="profile-field">

              <label htmlFor="emergencyContact">
                <Users size={16} />
                Emergency Contact Number
              </label>

              <input
                type="tel"
                id="emergencyContact"
                name="emergencyContact"
                value={profile.emergencyContact}
                onChange={handleChange}
                placeholder="Enter emergency contact number"
              />

            </div>

            {/* Alert Preferences */}
            <div className="profile-preferences">

              <div className="profile-preference-icon">
                <Bell size={23} />
              </div>

              <div className="profile-preference-text">
                <h3>Nearby Safety Alerts</h3>
                <p>
                  Receive notifications about nearby verified
                  accidents and road hazards.
                </p>
              </div>

              <label className="profile-switch">

                <input
                  type="checkbox"
                  name="alertsEnabled"
                  checked={profile.alertsEnabled}
                  onChange={handleChange}
                />

                <span className="profile-slider"></span>

              </label>

            </div>

            {/* Save */}
            <button type="submit" className="profile-save-button">
              <Save size={19} />
              Save Changes
            </button>

            {saved && (
              <p className="profile-success">
                <CheckCircle size={17} />
                Profile changes saved in this prototype.
              </p>
            )}

          </form>

        </section>

        {/* Notice */}
        <div className="profile-notice">

          <ShieldCheck size={21} />

          <p>
            Your name and email come from Cognito. Phone, emergency contact
            and alert preferences on this screen are prototype fields.
            Changes last until you leave the page.
          </p>

        </div>

      </main>

    </div>
  );
}

export default Profile;
