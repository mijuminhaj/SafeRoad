import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CheckCircle, MapPin, ShieldCheck, Siren, UserRound } from 'lucide-react';
import { getProfile } from '../api/profile';
import SOSHistory, { SaveSimulation } from '../components/SOSHistory';
import { useAuth } from '../auth/useAuth';
import { createSimulation, maskContact, previewFix } from '../sos/simulation';
import './EmergencySOS.css';

import { draftText, openDraft } from '../sos/composer';

function SOSSession({ accountId }) {
  const [channel, setChannel] = useState(null);
  const [result, setResult] = useState('');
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
        if (!signal.aborted) setProfile({ contact: emergencyContact });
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
      if (next.phase === 'complete' && !channel) setFix(null);
    }, () => document.hidden);
    simulation.current = session;
    function dismiss() {
      session.cancel();
      if (channel) {
        session.reset();
        setActivation({ phase: 'ready' });
        setChannel(null);
      }
    }
    function suspend() {
      dismiss();
      gps.current = null;
      setLocating(false);
      setFix(null);
      setNotice('');
    }
    function visibility() {
      if (document.hidden) suspend();
    }
    function escape(event) {
      if (event.key === 'Escape') suspend();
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
  }, [channel]);

  useLayoutEffect(() => {
    if (confirming || counting) cancel.current?.focus();
    if (complete) (channel ? cancel : restart).current?.focus();
    if (phase === 'cancelled') action.current?.focus();
  }, [phase, confirming, counting, complete, channel]);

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

  function selectMode(next) {
    simulation.current.cancel();
    simulation.current.reset();
    withoutLocation();
    setNotice('');
    setResult('');
    setActivation({ phase: 'ready' });
    setChannel(next);
  }

  function confirmDraft() {
    if (!complete || blocked || document.hidden || !channel) return;
    const feedback = openDraft(channel, profile.contact, fix, window, navigator);
    selectMode(null);
    setResult(feedback);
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
        <span>{channel ? 'REAL MESSAGE · ' + channel : 'SIMULATION ONLY'}</span>
        <h1>Emergency SOS</h1>
        <p>{channel ? 'Review the draft here. You must send it yourself in ' + channel + '.' : 'Practice safely or choose a messaging app below. Practice never opens an app.'}</p>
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
                profile.contact ? <>Number ending in <strong>{maskContact(profile.contact)}</strong></> :
                  'Add an emergency contact to your profile to continue.'}
            </p>
            {profile.error && <button type="button" onClick={() => {
              setProfile({ loading: true });
              setAttempt(value => value + 1);
            }}>Retry contact</button>}
            <Link to="/profile">{profile.contact ? 'Edit in Profile' : 'Open Profile'}</Link>
          </section>

          <section className="sos-panel">
            <h2>Contact by message</h2>
            <p>Opening a draft shares the number and text with the chosen app or website.
              Links may remain in browser history. SafeRoad cannot verify delivery.</p>
            <div className="sos-actions">
              {channel ? <button type="button" onClick={() => selectMode(null)}>Cancel and return to practice</button> :
                ['SMS', 'WhatsApp'].map(name => (
                  <button type="button" key={name} disabled={locked || !profile.contact}
                    onClick={() => selectMode(name)}>Send via {name}</button>
                ))}
            </div>
            {result && <p role="status">{result}</p>}
          </section>

          <section className="sos-panel">
            <h2><MapPin aria-hidden="true" /> Optional location</h2>
            <p id="sos-privacy">{channel
              ? 'Optional. Include a one-time GPS reading as a Google Maps link in the draft shared with ' + channel + '.'
              : 'Use a one-time GPS reading in this practice preview only. It clears on exit, hiding, completion or mode change.'}</p>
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
                onClick={locate}>{fix ? 'Refresh location' : channel ? 'Include my GPS location in draft' : 'Use my location in preview'}</button>
              {(fix || locating || notice) && <button type="button" disabled={locked} onClick={withoutLocation}>
                {fix ? 'Remove location' : 'Continue without location'}
              </button>}
            </div>
          </section>
        </div>

        <section className="sos-panel sos-practice">
          <h2><Siren aria-hidden="true" /> {channel ? channel + ' draft · ' + maskContact(profile.contact) : 'Message preview'}</h2>
          {channel ? <blockquote style={{ whiteSpace: 'pre-wrap' }}>{draftText(fix)}</blockquote> : <blockquote>
            <strong>SafeRoad SOS · Simulation</strong>
            I need assistance. Please contact me as soon as possible.
            <span>{fix ? 'My location: ' + fix.latitude.toFixed(5) + ', ' + fix.longitude.toFixed(5) :
              'No location included.'}</span>
          </blockquote>}
          <div role="status" aria-atomic="true" className="sos-feedback">
            {holding && 'Keep holding for two seconds. Release early to stop.'}
            {channel && <p>If the app is unavailable or the text is missing, use another channel or enter the preview manually.</p>}
            {confirming && channel && 'Start the countdown? You must still confirm before opening the app.'}
            {confirming && !channel && 'Start the five-second practice countdown? Nothing will be sent.'}
            {counting && (channel ? 'Review available in ' : 'Simulation completes in ') + seconds + (seconds === 1 ? ' second.' : ' seconds.')}
            {phase === 'cancelled' && (channel ? 'Draft preparation cancelled.' : 'Simulation cancelled. Nothing was sent.')}
            {complete && channel && 'Check the recipient and message above. Open this draft?'}
            {complete && !channel && <><CheckCircle aria-hidden="true" /> Simulation complete. No emergency message was sent.
              No calls were made.</>}
          </div>
          {complete && channel ? (
            <div className="sos-actions">
              <button ref={cancel} type="button" onClick={() => selectMode(null)}>Cancel draft</button>
              <button type="button" className="sos-danger" onClick={confirmDraft}>Confirm and open {channel}</button>
            </div>
          ) : complete ? (
            <SaveSimulation accountId={accountId} restartRef={restart}
              onSaved={remember}
              onRestart={() => simulation.current.reset()} />
          ) : confirming || counting ? (
            <div className="sos-actions">
              <button ref={cancel} type="button" className="sos-cancel" onClick={() => channel ? selectMode(null) : simulation.current.cancel()}>
                {channel ? 'Cancel draft' : 'Cancel simulation'}
              </button>
              {confirming && <button type="button" className="sos-danger"
                onClick={() => activate('confirm')}>Start 5-second countdown</button>}
            </div>
          ) : (
            <>
              <p id="sos-instructions">Hold for two seconds or choose the confirmation option.
                You have five seconds to cancel. Press Escape to cancel.</p>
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
                <Siren aria-hidden="true" /> {channel ? 'Hold to prepare ' + channel + ' draft' : 'Hold to simulate SOS'}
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
      <SOSSession key={JSON.stringify([user.id, key])} accountId={user.id} />
    </div>
  );
}
