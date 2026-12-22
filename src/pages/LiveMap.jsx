import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ShieldCheck,
  ArrowLeft,
  Navigation,
  RotateCcw,
} from 'lucide-react';
import { useAuth } from '../auth/useAuth';
import RecentReports from '../components/RecentReports';
import { bindMapFocus } from '../maps/mapFocus';
import PlaceSearch from '../components/PlaceSearch';
import { amazonHybridMapStyle, keralaCenter, loadMapLibre } from '../maps/amazonMap';

import './LiveMap.css';

const keralaView = { center: keralaCenter, zoom: 8, bearing: 0, pitch: 0 };
const clickTolerance = 5;
const doubleGestureDelay = 500;
const hybridStyleOptions = {
  transformStyle: (_previous, style) => ({
    ...style,
    layers: style.layers.map((layer) => layer.type === 'background'
      ? { ...layer, paint: { ...layer.paint, 'background-color': '#0B2038' } }
      : layer),
  }),
};
const mapWarnings = {
  access: 'Amazon Location denied access to map tiles. Check the tile permissions for the configured key.',
  tiles: 'Some map tiles could not load.',
  details: 'Some map details may be unavailable.',
};
const mapMessages = {
  unconfigured: 'The map requires an Amazon Location region and API key.',
  loading: 'Loading Hybrid map…',
  error: 'The Hybrid map could not load. Try again.',
  unavailable: 'The map could not start. Reload the page to try again.',
};

function LiveMap() {
  const { user } = useAuth();
  const fullscreenContainer = useRef(null);
  const mapContainer = useRef(null);
  const mapSession = useRef(null);
  const locationMarker = useRef(null);
  const searchMarker = useRef(null);
  const locationRequest = useRef(null);
  const [mapStatus, setMapStatus] = useState(amazonHybridMapStyle ? 'loading' : 'unconfigured');
  const [mapWarning, setMapWarning] = useState(null);
  const [retryingTiles, setRetryingTiles] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState('');
  const mapReady = mapStatus === 'ready';

  useEffect(() => {
    if (!amazonHybridMapStyle) return;

    const panel = fullscreenContainer.current;
    let active = true;
    let map;
    let focusTimer;
    const cancelFocus = () => window.clearTimeout(focusTimer);

    panel.addEventListener('pointerdown', cancelFocus, true);
    panel.addEventListener('keydown', cancelFocus, true);
    panel.addEventListener('wheel', cancelFocus, { capture: true, passive: true });

    loadMapLibre().then(({ Map, Marker, Popup, NavigationControl, FullscreenControl, ScaleControl }) => {
      if (!active) return;

      map = new Map({
        container: mapContainer.current,
        ...keralaView,
        maxZoom: 22,
        clickTolerance,
        locale: { 'Map.Title': 'SafeRoad Hybrid map' },
      });

      const session = { map, Marker, Popup, styleReady: false, failedTileSources: new Set() };
      // Consume resource errors without exposing authenticated request details.
      map.on('error', ({ tile, sourceId, error }) => {
        if (!active) return;
        if (!session.styleReady) {
          setMapStatus('error');
        } else if (tile && sourceId) {
          session.failedTileSources.add(sourceId);
          setRetryingTiles(false);
          const accessDenied = error?.status === 403 || error?.status === 401;
          setMapWarning((current) => accessDenied || current === 'access' ? 'access' : 'tiles');
        } else {
          setMapWarning((current) => current ?? 'details');
        }
      });
      map.on('idle', () => {
        if (active) setRetryingTiles(false);
      });
      map.on('style.load', () => {
        if (!active) return;
        session.styleReady = true;
        setMapStatus('ready');
      });

      bindMapFocus(session, cancelFocus, (callback, delay) => {
        focusTimer = window.setTimeout(callback, delay);
      }, clickTolerance, doubleGestureDelay);

      map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right');
      map.addControl(new FullscreenControl({ container: fullscreenContainer.current, pseudo: true }), 'top-right');
      map.addControl(new ScaleControl({ maxWidth: 100, unit: 'metric' }), 'bottom-left');
      mapSession.current = session;
      map.setStyle(amazonHybridMapStyle, hybridStyleOptions);
    }).catch(() => {
      if (active) setMapStatus('unavailable');
    });

    return () => {
      active = false;
      cancelFocus();
      panel.removeEventListener('pointerdown', cancelFocus, true);
      panel.removeEventListener('keydown', cancelFocus, true);
      panel.removeEventListener('wheel', cancelFocus, true);
      mapSession.current = null;
      locationRequest.current = null;
      locationMarker.current?.remove();
      locationMarker.current = null;
      searchMarker.current?.remove();
      searchMarker.current = null;
      map?.remove();
    };
  }, []);

  function retryMap() {
    const session = mapSession.current;
    if (!session) return;

    setMapWarning(null);
    setMapStatus('loading');
    session.styleReady = false;
    session.failedTileSources.clear();

    try {
      // Discard a failed style before loading a new descriptor.
      session.map.setStyle(null);
      session.map.setStyle(amazonHybridMapStyle, hybridStyleOptions);
    } catch {
      setMapStatus('error');
    }
  }

  function retryTiles() {
    const session = mapSession.current;
    if (!session?.failedTileSources.size || retryingTiles) return;

    const failedSources = [...session.failedTileSources];
    session.failedTileSources.clear();
    setMapWarning(null);
    setRetryingTiles(true);

    try {
      for (const sourceId of failedSources) {
        session.map.refreshTiles(sourceId);
      }
      session.map.triggerRepaint();
    } catch {
      for (const sourceId of failedSources) session.failedTileSources.add(sourceId);
      setMapWarning('tiles');
      setRetryingTiles(false);
    }
  }

  function showMyLocation() {
    const session = mapSession.current;
    if (!session || locationRequest.current) return;
    const { map, Marker } = session;

    if (!navigator.geolocation) {
      setLocationMessage('Location is unavailable in this browser.');
      return;
    }

    const request = Symbol();
    locationRequest.current = request;
    setLocating(true);
    setLocationMessage('Finding your location…');

    function finishRequest() {
      if (locationRequest.current !== request) return false;
      locationRequest.current = null;
      setLocating(false);
      return true;
    }

    navigator.geolocation.getCurrentPosition(
      ({ coords: { latitude, longitude } }) => {
        if (!finishRequest()) return;

        if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
            !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
          setLocationMessage('Your browser returned an invalid location. Try again.');
          return;
        }

        const position = [longitude, latitude];
        locationMarker.current?.remove();
        locationMarker.current = new Marker({ color: '#00D5C0' })
          .setLngLat(position)
          .addTo(map);
        locationMarker.current.getElement().setAttribute('aria-label', 'Your location');
        map.easeTo({ center: position, zoom: Math.max(map.getZoom(), 17) });
        setLocationMessage('Map centered on your location.');
      },
      ({ code }) => {
        if (!finishRequest()) return;
        setLocationMessage(code === 1
          ? 'Location permission was denied. You can allow access in your browser settings.'
          : 'Your location could not be determined. Try again.');
      },
      { timeout: 10000 }
    );
  }

  function clearSearchPin() {
    searchMarker.current?.remove();
    searchMarker.current = null;
  }

  function showSearchPlace(place) {
    const session = mapSession.current;
    if (!session?.styleReady) return false;

    locationRequest.current = null;
    setLocating(false);

    const { map, Marker } = session;
    clearSearchPin();
    searchMarker.current = new Marker({ color: '#8B7CFF' })
      .setLngLat(place.position)
      .addTo(map);
    searchMarker.current.getElement().setAttribute('aria-label', `Search result: ${place.title}`);
    map.flyTo({ center: place.position, zoom: 16 });
    return true;
  }

  function resetView() {
    const session = mapSession.current;
    if (!session) return;

    locationRequest.current = null;
    setLocating(false);
    locationMarker.current?.remove();
    locationMarker.current = null;
    clearSearchPin();
    session.map.easeTo(keralaView);
    setLocationMessage('Map view reset to Kerala.');
  }

  return (
    <div className="live-map-page">
      <header className="live-map-header">
        <Link to="/" className="live-map-logo">
          <ShieldCheck size={30} />
          <span>Safe<span className="gradient-text">Road</span></span>
        </Link>

        <Link to="/dashboard" className="map-back-link">
          <ArrowLeft size={18} /> Dashboard
        </Link>
      </header>

      <main className="live-map-content">
        <div className="live-map-title">
          <span>ROAD SAFETY MONITORING</span>
          <h1>Live Accident Map</h1>
          <p>Click or tap the Hybrid map to zoom in. Reset view returns to Kerala, India.</p>
        </div>

        <div className="map-layout">
          <section className="map-display" ref={fullscreenContainer} aria-label="Interactive road map">
            <PlaceSearch mapReady={mapReady} onSelect={showSearchPlace} onClear={clearSearchPin} />

            <div className="map-toolbar">

              <div className="map-toolbar-actions">
                <button type="button" aria-describedby="map-location-privacy"
                  onClick={showMyLocation} disabled={!mapReady || locating}>
                  <Navigation size={17} aria-hidden="true" />
                  My Location
                </button>
                <button type="button" aria-label="Reset view to Kerala"
                  onClick={resetView} disabled={!mapReady}>
                  <RotateCcw size={17} aria-hidden="true" />
                  Reset view
                </button>
              </div>
            </div>

            <div className="map-viewport">
              <div className="map-canvas" ref={mapContainer} />

              {!mapReady && (
                <div className="map-state">
                  <p role={mapStatus === 'error' || mapStatus === 'unavailable' ? 'alert' : 'status'}>
                    {mapMessages[mapStatus]}
                  </p>
                  {mapStatus === 'error' && (
                    <button className="map-retry-button" type="button" onClick={retryMap}>
                      Retry map
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="map-footer">
              <p id="map-location-privacy">
                My Location asks for browser permission. Recentering requests map tiles around your location
                from Amazon Location Service.
              </p>
              <p className="map-location-status" role="status">{locationMessage}</p>
              {(mapWarning || retryingTiles) && (
                <div className="map-warning">
                  <p role="status">{mapWarnings[mapWarning] ?? 'Retrying map tiles…'}</p>
                  {(mapWarning === 'tiles' || mapWarning === 'access') && (
                    <button className="map-retry-button" type="button" onClick={retryTiles} disabled={retryingTiles}>
                      Retry tiles
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>

          <RecentReports key={user?.id} accountId={user?.id} mapReady={mapReady}
            mapSession={mapSession} onSelect={() => {
              locationRequest.current = null;
              setLocating(false);
              setLocationMessage('');
              fullscreenContainer.current?.scrollIntoView({ block: 'nearest' });
            }} />
        </div>
      </main>
    </div>
  );
}

export default LiveMap;
