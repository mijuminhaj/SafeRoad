import { useEffect, useId, useRef, useState } from 'react';
import { MapPin, Navigation, RotateCcw } from 'lucide-react';
import PlaceSearch from './PlaceSearch';
import { isIncidentCoordinatePair } from '../api/reportFields';
import { amazonHybridMapStyle, keralaCenter, loadMapLibre } from '../maps/amazonMap';
import './IncidentLocationPicker.css';

const mapMessages = {
  missing: 'The map is unavailable. You can enter the location as text.',
  loading: 'Loading Hybrid map…',
  error: 'The map could not load. You can enter the location as text.',
};

const initialView = { center: keralaCenter, zoom: 8, bearing: 0, pitch: 0 };

export default function IncidentLocationPicker({ value, onChange, disabled, candidate, setCandidate }) {
  const titleId = useId();
  const instructionsId = useId();
  const container = useRef(null);
  const panel = useRef(null);
  const gpsRequest = useRef(null);
  const [mapState, setMapState] = useState({ phase: amazonHybridMapStyle ? 'loading' : 'missing' });
  const [attempt, setAttempt] = useState(0);
  const [mapWarning, setMapWarning] = useState(false);
  const [locating, setLocating] = useState(false);
  const [feedback, setFeedback] = useState('');
  const session = mapState.session;
  const pin = candidate?.point ?? value;

  useEffect(() => {
    if (!amazonHybridMapStyle) return;

    let active = true;
    let map;
    let loaded = false;

    loadMapLibre().then(({ Map, Marker, NavigationControl, FullscreenControl, ScaleControl }) => {
      if (!active) return;

      map = new Map({
        container: container.current,
        ...initialView,
        clickTolerance: 5,
        renderWorldCopies: false,
      });
      // Consume map errors without exposing authenticated resource URLs.
      map.on('error', () => {
        if (!active) return;
        if (loaded) setMapWarning(true);
        else setMapState({ phase: 'error' });
      });
      map.once('style.load', () => {
        if (!active) return;
        loaded = true;
        setMapState({ phase: 'ready', session: { map, Marker } });
      });
      map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right');
      map.addControl(new FullscreenControl({ container: panel.current, pseudo: true }), 'top-right');
      map.addControl(new ScaleControl({ unit: 'metric', maxWidth: 100 }), 'bottom-left');
      map.setStyle(amazonHybridMapStyle);
    }).catch(() => {
      if (active) setMapState({ phase: 'error' });
    });

    return () => {
      active = false;
      gpsRequest.current = null;
      map?.remove();
    };
  }, [attempt]);

  useEffect(() => {
    if (!session || disabled) return;

    let tap;
    let timer;
    const cancel = () => {
      tap = null;
      clearTimeout(timer);
    };
    function selectFromMap(lngLat) {
      const { lat: latitude, lng: longitude } = lngLat.wrap();
      const point = { latitude, longitude };
      if (!isIncidentCoordinatePair(point)) {
        setFeedback('That point is outside the supported coordinate range.');
        return;
      }
      gpsRequest.current = null;
      setLocating(false);
      setCandidate(null);
      setFeedback('');
      onChange(point);
    }

    // Wait for a possible second tap so double zoom never moves the incident.
    const canvas = session.map.getCanvas();
    // A tap can emit a synthetic mousedown after touchend. Only a new pointer
    // interaction should cancel the pending selection.
    const picker = panel.current;
    picker.addEventListener('pointerdown', cancel, true);
    picker.addEventListener('keydown', cancel, true);
    const events = {
      dragstart: cancel,
      dblclick: cancel,
      zoomstart: cancel,
      touchcancel: cancel,
      click({ originalEvent, lngLat }) {
        if (originalEvent.target !== canvas || originalEvent.detail > 1 ||
            originalEvent.pointerType === 'touch' || originalEvent.sourceCapabilities?.firesTouchEvents) return;
        cancel();
        timer = setTimeout(() => selectFromMap(lngLat), 320);
      },
      touchstart({ originalEvent, point }) {
        cancel();
        if (originalEvent.target === canvas && originalEvent.touches.length === 1) tap = point;
      },
      touchmove({ point }) {
        if (tap && point.dist(tap) >= 5) cancel();
      },
      touchend({ originalEvent, point, lngLat }) {
        if (tap && !originalEvent.touches.length && point.dist(tap) < 5) {
          timer = setTimeout(() => selectFromMap(lngLat), 320);
        }
        tap = null;
      },
    };
    for (const [name, handler] of Object.entries(events)) session.map.on(name, handler);
    return () => {
      cancel();
      picker.removeEventListener('pointerdown', cancel, true);
      picker.removeEventListener('keydown', cancel, true);
      for (const [name, handler] of Object.entries(events)) session.map.off(name, handler);
    };
  }, [session, disabled, onChange, setCandidate]);

  useEffect(() => {
    if (!session || !pin) return;

    const { map, Marker } = session;
    const marker = new Marker({ color: candidate ? '#FFC857' : '#00D5C0' })
      .setLngLat([pin.longitude, pin.latitude])
      .addTo(map);
    marker.getElement().setAttribute('aria-label', candidate ? 'Location preview pin' : 'Incident location pin');
    return () => marker.remove();
  }, [session, pin, candidate]);

  function stopGps() {
    gpsRequest.current = null;
    setLocating(false);
    setFeedback('');
  }

  function retryMap() {
    stopGps();
    setMapWarning(false);
    setMapState({ phase: 'loading' });
    setAttempt(count => count + 1);
  }

  function previewPlace({ position, title }) {
    const [longitude, latitude] = position;
    const point = { latitude, longitude };
    if (!session || disabled || !isIncidentCoordinatePair(point)) return false;
    stopGps();
    setCandidate({ point, title });
    session.map.flyTo({ center: position, zoom: 16 });
    return true;
  }

  function useCurrentLocation() {
    if (gpsRequest.current) return;
    if (!navigator.geolocation) {
      setFeedback('Location access is unavailable in this browser. You can pick a point on the map.');
      return;
    }

    const request = Symbol();
    gpsRequest.current = request;
    setLocating(true);
    setFeedback('Finding your current location…');

    function finishRequest() {
      if (gpsRequest.current !== request) return false;
      gpsRequest.current = null;
      setLocating(false);
      return true;
    }

    navigator.geolocation.getCurrentPosition(
      ({ coords: { latitude, longitude } }) => {
        if (!finishRequest()) return;
        const point = { latitude, longitude };
        if (!isIncidentCoordinatePair(point)) {
          setFeedback('Your browser returned an invalid location. You can pick a point on the map.');
          return;
        }

        setCandidate({ point });
        // Preview the point locally without moving the camera or requesting tiles for it.
        setFeedback(session.map.getBounds().contains([longitude, latitude])
          ? ''
          : 'Your current location is outside the map view. Pan to your area to preview the pin.');
      },
      ({ code }) => {
        if (!finishRequest()) return;
        setFeedback(code === 1
          ? 'Location permission was denied. You can pick a point on the map or enter the location as text.'
          : 'Your current location is unavailable. You can pick a point on the map or enter the location as text.');
      },
      { timeout: 10000 }
    );
  }

  function resolveCandidate(confirm) {
    if (confirm) onChange(candidate.point);
    setCandidate(null);
    setFeedback('');
  }

  function removeCoordinates() {
    gpsRequest.current = null;
    setLocating(false);
    setCandidate(null);
    setFeedback('');
    onChange(null);
  }

  return (
    <section ref={panel} className="incident-picker" aria-labelledby={titleId}>
      <h2 id={titleId}><MapPin size={16} aria-hidden="true" /> Incident Map <span>(optional)</span></h2>
      <p id={instructionsId}>
        Search for a place and confirm the preview, or click or tap the Hybrid map to set or move the pin.
      </p>

      <PlaceSearch mapReady={Boolean(session) && !disabled} onSelect={previewPlace}
        onClear={() => { if (candidate?.title) resolveCandidate(false); }} />
      <div className="incident-picker-map">
        <div ref={container} className="incident-picker-canvas" inert={disabled || !session}
          role="region" aria-label="Incident location map" aria-describedby={instructionsId} />
        {!session && <p className="incident-picker-map-message" role="status">{mapMessages[mapState.phase]}</p>}
      </div>

      <div className="incident-picker-actions">
        {(mapWarning || mapState.phase === 'error') && (
          <button type="button" disabled={disabled} onClick={retryMap}>Retry map</button>
        )}
        <button type="button" disabled={!session || disabled} onClick={() => {
          stopGps();
          session.map.easeTo(initialView);
        }}>
          <RotateCcw size={16} aria-hidden="true" /> Reset View
        </button>
        <button type="button" onClick={useCurrentLocation} disabled={disabled || !session || locating || Boolean(candidate)}>
          <Navigation size={16} aria-hidden="true" /> Use Current Location
        </button>
        {value && <button type="button" disabled={disabled} onClick={removeCoordinates}>Remove Pin</button>}
      </div>

      {candidate && (
        <div className="incident-picker-confirm">
          <p>{candidate.title ? 'Use ' + candidate.title + ' as the incident location?' :
            'Use your current location only if this is where the incident happened.'}</p>
          <div className="incident-picker-actions">
            <button type="button" disabled={disabled} onClick={() => resolveCandidate(true)}>Confirm Incident Location</button>
            <button type="button" disabled={disabled} onClick={() => resolveCandidate(false)}>Cancel</button>
          </div>
        </div>
      )}

      <p role="status">{feedback || (value && !candidate ? 'Incident location pinned.' : '')}</p>
      {mapWarning && <p role="status">Some map details are unavailable. You can still enter the location as text.</p>}
    </section>
  );
}
