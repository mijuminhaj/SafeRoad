import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import {
  ShieldCheck,
  ArrowLeft,
  User,
  Mail,
  Phone,
  Users,
  Bell,
  MapPin,
  Save,
  CheckCircle
} from 'lucide-react';

import { getProfile, maxAlertRadiusKm, minAlertRadiusKm, updateProfile } from '../api/profile';
import { useAuth } from '../auth/useAuth';
import './Profile.css';

function toForm(preferences) {
  return {
    nearbyAlertsEnabled: preferences.nearbyAlertsEnabled,
    alertRadiusKm: String(preferences.alertRadiusKm),
    phone: preferences.phone ?? '',
    emergencyContact: preferences.emergencyContact ?? ''
  };
}

function ProfileForm({ user }) {
  const [form, setForm] = useState(null);
  const [savedPreferences, setSavedPreferences] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saveState, setSaveState] = useState(null);
  const saveRequest = useRef(null);
  const accountId = user.id;
  const saving = saveState?.status === 'saving';

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function load() {
      try {
        const preferences = await getProfile({ accountId, signal });
        if (signal.aborted) return;
        setSavedPreferences(preferences);
        setForm(toForm(preferences));
      } catch (error) {
        if (!signal.aborted) setLoadError(error.message);
      }
    }

    void load();
    return () => {
      controller.abort();
      saveRequest.current?.abort();
    };
  }, [accountId, loadAttempt]);

  function retryLoad() {
    setLoadError('');
    setLoadAttempt((attempt) => attempt + 1);
  }

  function handleChange(event) {
    const { name, value, type, checked } = event.target;
    setForm((current) => ({ ...current, [name]: type === 'checkbox' ? checked : value }));
    setSaveState(null);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!form || saveRequest.current) return;

    const preferences = {
      nearbyAlertsEnabled: form.nearbyAlertsEnabled,
      alertRadiusKm: Number(form.alertRadiusKm),
      phone: form.phone.trim() || null,
      emergencyContact: form.emergencyContact.trim() || null
    };
    const changes = Object.fromEntries(
      Object.entries(preferences).filter(([field, value]) => value !== savedPreferences[field])
    );

    if (Object.keys(changes).length === 0) {
      setForm(toForm(savedPreferences));
      setSaveState({ status: 'success', message: 'Your preferences are up to date.' });
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    saveRequest.current = controller;
    setSaveState({ status: 'saving' });

    try {
      const saved = await updateProfile(changes, { accountId, signal });
      if (signal.aborted) return;
      setSavedPreferences(saved);
      setForm(toForm(saved));
      setSaveState({ status: 'success', message: 'Profile preferences saved.' });
    } catch (error) {
      if (!signal.aborted) setSaveState({ status: 'error', message: error.message });
    } finally {
      saveRequest.current = null;
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div className="profile-field">
        <label htmlFor="name">
          <User size={16} />
          Full Name
        </label>
        <input type="text" id="name" name="name" value={user.name} autoComplete="name" readOnly />
      </div>

      <div className="profile-field">
        <label htmlFor="email">
          <Mail size={16} />
          Email Address
        </label>
        <input type="email" id="email" name="email" value={user.email} autoComplete="email" readOnly />
      </div>

      {!form && !loadError && <p className="profile-feedback" role="status">Loading profile preferences…</p>}
      {loadError && (
        <>
          <p className="profile-error" role="alert">{loadError}</p>
          <button type="button" className="profile-back profile-retry" onClick={retryLoad}>Retry loading</button>
        </>
      )}

      <fieldset className="profile-settings" aria-label="Profile preferences" disabled={!form || saving}>
        <div className="profile-field">
          <label htmlFor="phone">
            <Phone size={16} />
            Phone Number
          </label>
          <input
            type="tel"
            id="phone"
            name="phone"
            value={form?.phone ?? ''}
            onChange={handleChange}
            autoComplete="tel"
            aria-describedby="profile-phone-format"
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
            value={form?.emergencyContact ?? ''}
            onChange={handleChange}
            aria-describedby="profile-phone-format"
          />
          <p className="profile-help" id="profile-phone-format">
            Start with + and the country code, for example +12025550123. Leave blank to clear a number.
          </p>
        </div>

        <div className="profile-preferences">
          <div className="profile-preference-icon">
            <Bell size={23} />
          </div>
          <div className="profile-preference-text">
            <h3 id="profile-nearby-alerts-label">Nearby Safety Alerts</h3>
            <p id="profile-nearby-alerts-help">These saved preferences are for future delivery. Enable in-app alerts and choose a separate radius on the Dashboard, Live Map or Notifications page.</p>
          </div>
          <label className="profile-switch">
            <input
              type="checkbox"
              name="nearbyAlertsEnabled"
              checked={form?.nearbyAlertsEnabled ?? false}
              onChange={handleChange}
              aria-labelledby="profile-nearby-alerts-label"
              aria-describedby="profile-nearby-alerts-help"
            />
            <span className="profile-slider"></span>
          </label>
        </div>

        <div className="profile-field">
          <label htmlFor="alertRadiusKm">
            <MapPin size={16} />
            Alert Radius (km)
          </label>
          <input
            type="number"
            id="alertRadiusKm"
            name="alertRadiusKm"
            min={minAlertRadiusKm}
            max={maxAlertRadiusKm}
            step="1"
            required
            value={form?.alertRadiusKm ?? ''}
            onChange={handleChange}
          />
        </div>

        <button type="submit" className="profile-save-button">
          <Save size={19} />
          {saving ? 'Saving…' : 'Save Changes'}
        </button>
      </fieldset>

      <div role="status">
        {saving && <p className="profile-feedback">Saving profile preferences…</p>}
        {saveState?.status === 'success' && (
          <p className="profile-success"><CheckCircle size={17} />{saveState.message}</p>
        )}
      </div>
      {saveState?.status === 'error' && <p className="profile-error" role="alert">{saveState.message}</p>}
    </form>
  );
}

export default function Profile() {
  const { user } = useAuth();

  return (
    <div className="profile-page">
      <header className="profile-header">
        <Link to="/" className="profile-logo">
          <ShieldCheck size={30} />
          <span>Safe<span className="gradient-text">Road</span></span>
        </Link>

        <Link to="/dashboard" className="profile-back">
          <ArrowLeft size={18} />
          Dashboard
        </Link>
      </header>

      <main className="profile-container">
        <section className="profile-heading">
          <span>ACCOUNT SETTINGS</span>
          <h1>My Profile</h1>
          <p>Manage your personal information and road safety preferences.</p>
        </section>

        <section className="profile-card">
          <div className="profile-card-heading">
            <div className="profile-avatar">
              <User size={35} />
            </div>
            <div>
              <h2>Personal Information</h2>
              <p>View your SafeRoad account details and edit your preferences.</p>
            </div>
          </div>
          <ProfileForm key={user.id} user={user} />
        </section>

        <div className="profile-notice">
          <ShieldCheck size={21} />
          <p>Your name and email come from Cognito. Your profile preferences are saved to your SafeRoad account.</p>
        </div>
      </main>
    </div>
  );
}
