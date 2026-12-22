import { useEffect, useState } from 'react';
import { Outlet, useMatch } from 'react-router-dom';
import { useAuth } from '../auth/useAuth';
import { loadMapReports } from '../api/mapReports';
import { ReportAuthError } from '../api/reports';
import { nearbyReports, watchLocation } from '../maps/nearby';
import { useNotifications } from './useNotifications';

const loading = { busy: true, reports: [] };
const interval = 5 * 60 * 1000;

function useReportFeed(accountId, needed, monitoring) {
  const [result, setResult] = useState(loading);
  const [attempt, setAttempt] = useState(0);

  // Discard the previous snapshot when the last consumer leaves.
  if (!needed && result !== loading) setResult(loading);

  useEffect(() => {
    if (!needed) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const page = await loadMapReports({ accountId, signal });
        if (!signal.aborted) setResult({ ...page, updated: new Date() });
      } catch (failure) {
        if (!signal.aborted) setResult({
          reports: [],
          error: failure instanceof ReportAuthError
            ? 'Could not verify access. Sign in again and retry.'
            : 'Could not load reports. Check your connection and retry.',
        });
      }
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [accountId, needed, attempt]);

  useEffect(() => {
    if (!monitoring || !result.updated || result.busy) return;
    const delay = Math.max(0, interval - (Date.now() - result.updated.getTime()));
    const timer = setTimeout(() => {
      setResult(previous => ({ ...previous, busy: true }));
      setAttempt(value => value + 1);
    }, delay);
    return () => clearTimeout(timer);
  }, [monitoring, result]);

  function refresh() {
    if (result.busy) return;
    setResult(loading);
    setAttempt(value => value + 1);
  }
  return { result, refresh };
}

function NearbySession({ accountId }) {
  const history = useNotifications(accountId);
  const onMap = Boolean(useMatch('/live-map'));
  const [enabled, setEnabled] = useState(false);
  const [visible, setVisible] = useState(!document.hidden);
  const [point, setPoint] = useState(null);
  const [failure, setFailure] = useState('');
  const [radius, setRadius] = useState(5);
  const [filters, setFilters] = useState({ ACCIDENT: true, HAZARD: true });

  useEffect(() => {
    function visibility() {
      setVisible(!document.hidden);
      if (document.hidden) setPoint(null);
    }
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);

  useEffect(() => {
    if (!enabled || !visible) return;
    return watchLocation(navigator.geolocation, setPoint, message => {
      setFailure(message);
      setPoint(null);
      setEnabled(false);
    });
  }, [enabled, visible]);

  function toggle() {
    setFailure('');
    setPoint(null);
    setEnabled(!enabled);
  }

  const monitoring = enabled && visible && Boolean(point);
  const { result, refresh } = useReportFeed(accountId, onMap || monitoring, monitoring);
  const matches = monitoring ? nearbyReports(result.reports, point, radius, filters) : [];
  return <Outlet context={{
    history,
    result, refresh, matches, enabled, toggle, failure, monitoring, radius, setRadius, filters, setFilters,
  }} />;
}

export default function NearbyLayout() {
  const { user } = useAuth();
  return <NearbySession key={user.id} accountId={user.id} />;
}
