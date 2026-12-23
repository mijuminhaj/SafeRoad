import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CheckCircle, MapPin, ShieldCheck, Siren, UserRound } from 'lucide-react';
import { getProfile } from '../api/profile';
import SOSHistory, { SaveSimulation } from '../components/SOSHistory';
import { useAuth } from '../auth/useAuth';
import { createSimulation, maskContact, previewFix } from '../sos/simulation';
import './EmergencySOS.css';

function Simulation({ accountId }) {
  const [saved, setSaved] = useState([]);
  const remember = useCallback(item => setSaved(previous => [item, ...previous]), []);
  const [attempt, setAttempt] = useState(0);
  const [profile, setProfile] = useState({ loading: true });
  const [fix, setFix] = useState(null);
  const [locating, setLocating] = useState(false);
  const [notice, setNotice] = useState('');
  const [{ phase, seconds }, setActivation] = useState({ phase: 'ready' });
  const gps = useRef(null);
  const simulation = useRef(null);
  const action = useRef(null);
  const cancel = useRef(null);
  const restart = useRef(null);
  const holding = phase === 'holding';
  const counting = phase === 'countdown';
  const confirming = phase === 'confirm';
  const complete = phase === 'complete';
  const locked = holding || counting || confirming || complete;
  const blocked = !profile.contact || locating;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const { emergencyContact } = await getProfile({ accountId, signal });
        if (!signal.aborted) setProfile({ contact: maskContact(emergencyContact) });
      } catch {
        if (!signal.aborted) setProfile({ error: true });
      }
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [accountId, attempt]);

  useLayoutEffect(() => {
    const session = createSimulation(next => {
      setActivation(next);
      if (next.phase === 'complete') setFix(null);
    }, () => document.hidden);
    simulation.current = session;
    function suspend() {
      session.cancel();
      gps.current = null;
      setLocating(false);
      setFix(null);
      setNotice('');
    }
    function visibility() {
      if (document.hidden) suspend();
    }
    function escape(event) {
      if (event.key === 'Escape') session.cancel();
    }
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', suspend);
    window.addEventListener('keydown', escape);
    return () => {
      session.dispose();
      gps.current = null;
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('keydown', escape);
    };
  }, []);

  useLayoutEffect(() => {
    if (confirming || counting) cancel.current?.focus();
    if (complete) restart.current?.focus();
    if (phase === 'cancelled') action.current?.focus();
  }, [phase, confirming, counting, complete]);

  function withoutLocation() {
    gps.current = null;
    setLocating(false);
    setFix(null);
    setNotice('The preview will omit your location.');
  }

  function locate() {
    if (locked || gps.current || document.hidden) return;
    const request = Symbol();
    gps.current = request;
    setFix(null);
    setLocating(true);
    setNotice('Waiting for your location…');
    function finish(point, message) {
      if (gps.current !== request || document.hidden) return;
      gps.current = null;
      setLocating(false);
      setFix(point);
      setNotice(message);
    }
    try {
      navigator.geolocation.getCurrentPosition(
        position => {
          const point = previewFix(position);
          finish(point, point ? '' : 'Invalid or stale location. Retry or continue without location.');
        },
        error => finish(null, error.code === 1
          ? 'Location permission denied. You can continue without location.'
          : 'Location unavailable. Retry or continue without location.'),
        { maximumAge: 0, timeout: 12000, enableHighAccuracy: true }
      );
    } catch {
      finish(null, 'Location unavailable in this browser. You can continue without location.');
    }
  }

  function activate(method) {
    if (blocked) return;
    if (fix && !previewFix({ coords: fix, timestamp: fix.timestamp })) {
      simulation.current.cancel();
      setFix(null);
      setNotice('Location expired. Refresh it or start again without location.');
      return;
    }
    simulation.current[method]();
  }

  return (
    <main className="sos-container">
      <div className="sos-heading">
        <span>SIMULATION ONLY</span>
        <h1>Emergency SOS</h1>
        <p>Practice asking a trusted contact for help. No message or call will be made.</p>
      </div>
      <div className="sos-warning">
        <AlertTriangle size={22} aria-hidden="true" />
        <p><strong>SafeRoad does not dispatch emergency services or guarantee assistance.</strong>{' '}
          In a real emergency, contact local emergency services directly.</p>
      </div>

      <div className="sos-grid">
        <div className="sos-settings">
          <section className="sos-panel">
            <h2><UserRound aria-hidden="true" /> Emergency contact</h2>
            <p role="status">
              {profile.loading ? 'Loading contact…' : profile.error ? 'Could not load your contact.' :
                profile.contact ? <>Number ending in <strong>{profile.contact}</strong></> :
                  'Add an emergency contact to your profile before practicing.'}
            </p>
            {profile.error && <button type="button" onClick={() => {
              setProfile({ loading: true });
              setAttempt(value => value + 1);
            }}>Retry contact</button>}
            <Link to="/profile">{profile.contact ? 'Edit in Profile' : 'Open Profile'}</Link>
          </section>

          <section className="sos-panel">
            <h2><MapPin aria-hidden="true" /> Optional location</h2>
            <p id="sos-privacy">Use a one-time GPS reading in this preview only. It stays in browser memory
              and clears when you leave, hide the page or finish.</p>
            <div role="status">
              {fix ? <dl>
                <dt>Latitude</dt><dd>{fix.latitude.toFixed(5)}</dd>
                <dt>Longitude</dt><dd>{fix.longitude.toFixed(5)}</dd>
                <dt>Accuracy</dt><dd>{fix.accuracy === null ? 'Unavailable' : '±' + fix.accuracy + ' m'}</dd>
                <dt>Captured</dt><dd>{new Date(fix.timestamp).toLocaleString()}</dd>
              </dl> : notice || 'Location is off.'}
            </div>
            <div className="sos-actions">
              <button type="button" aria-describedby="sos-privacy" disabled={locked || locating}
                onClick={locate}>{fix ? 'Refresh location' : 'Use my location in preview'}</button>
              {(fix || locating || notice) && <button type="button" disabled={locked} onClick={withoutLocation}>
                {fix ? 'Remove location' : 'Continue without location'}
              </button>}
            </div>
          </section>
        </div>

        <section className="sos-panel sos-practice">
          <h2><Siren aria-hidden="true" /> Message preview</h2>
          <blockquote>
            <strong>SafeRoad SOS · Simulation</strong>
            I need assistance. Please contact me as soon as possible.
            <span>{fix ? 'My location: ' + fix.latitude.toFixed(5) + ', ' + fix.longitude.toFixed(5) :
              'No location included.'}</span>
          </blockquote>
          <div role="status" aria-atomic="true" className="sos-feedback">
            {holding && 'Keep holding for two seconds. Release early to stop.'}
            {confirming && 'Start the five-second practice countdown? Nothing will be sent.'}
            {counting && 'Simulation completes in ' + seconds + (seconds === 1 ? ' second.' : ' seconds.')}
            {phase === 'cancelled' && 'Simulation cancelled. Nothing was sent.'}
            {complete && <><CheckCircle aria-hidden="true" /> Simulation complete. No emergency message was sent.
              No calls were made.</>}
          </div>
          {complete ? (
            <SaveSimulation accountId={accountId} restartRef={restart}
              onSaved={remember}
              onRestart={() => simulation.current.reset()} />
          ) : confirming || counting ? (
            <div className="sos-actions">
              <button ref={cancel} type="button" className="sos-cancel" onClick={() => simulation.current.cancel()}>
                Cancel simulation
              </button>
              {confirming && <button type="button" className="sos-danger"
                onClick={() => activate('confirm')}>Start 5-second countdown</button>}
            </div>
          ) : (
            <>
              <p id="sos-instructions">Hold for two seconds or choose the confirmation option.
                You have five seconds to cancel. Press Escape or use Cancel simulation.</p>
              <button className="sos-danger sos-hold" type="button" disabled={blocked}
                aria-describedby="sos-instructions" onPointerDown={event => {
                  if (!event.isPrimary || event.button !== 0) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  activate('hold');
                }}
                onPointerUp={() => simulation.current.release()}
                onPointerCancel={() => simulation.current.release()}
                onLostPointerCapture={() => simulation.current.release()}
                onContextMenu={event => event.preventDefault()}
                onClick={event => { if (event.detail === 0) activate('review'); }}>
                <Siren aria-hidden="true" /> Hold to simulate SOS
              </button>
              <button ref={action} type="button" disabled={blocked || holding}
                onClick={() => activate('review')}>Use confirmation instead</button>
            </>
          )}
        </section>
      </div>
      <SOSHistory accountId={accountId} saved={saved} />
    </main>
  );
}

export default function EmergencySOS() {
  const { user } = useAuth();
  const { key } = useLocation();
  return (
    <div className="sos-page">
      <header className="sos-header">
        <Link to="/" className="sos-logo">
          <ShieldCheck size={30} aria-hidden="true" />
          <span>Safe<span className="gradient-text">Road</span></span>
        </Link>
        <Link to="/dashboard" className="sos-back">
          <ArrowLeft size={18} aria-hidden="true" /> Dashboard
        </Link>
      </header>
      <Simulation key={JSON.stringify([user.id, key])} accountId={user.id} />
    </div>
  );
}
