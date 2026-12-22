import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { changeNotification, loadNotifications } from '../api/notifications';
import { ReportAuthError } from '../api/reports';

const empty = { items: [] };

// NearbySession is keyed by account. Only one history operation can own its snapshot.
export function useNotifications(accountId) {
  const [data, setData] = useState(empty);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  // A saved ID can be beyond the first bounded batch, or the follow-up GET can fail.
  const [confirmed, setConfirmed] = useState([]);
  const pending = useRef(null);

  const run = useCallback(async (method = 'GET', id, previous) => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const options = { accountId, signal: controller.signal };
    setBusy(true);
    setError('');
    setFeedback('');
    let saved = false;
    try {
      if (method !== 'GET') {
        const response = await changeNotification(method, id, options);
        if (controller.signal.aborted) return;
        if (method === 'POST') {
          saved = true;
          setConfirmed(ids => [...ids, id]);
          setFeedback(response.created ? 'Notification saved.' : 'Already saved. Read status unchanged.');
        } else {
          if (method === 'DELETE') setConfirmed(ids => ids.filter(savedId => savedId !== id));
          setData(current => ({
            ...current,
            items: method === 'DELETE' ? current.items.filter(item => item.reportId !== id) :
              current.items.map(item => item.reportId === id ? { ...item, isRead: true } : item),
          }));
          setFeedback(method === 'DELETE' ? 'Notification deleted.' : 'Marked as read.');
          return;
        }
      }
      const page = await loadNotifications(options, previous);
      if (!controller.signal.aborted) {
        setData(page);
        if (!page.partial) setConfirmed([]);
        else setConfirmed(ids => ids.filter(savedId => !page.items.some(item => item.reportId === savedId)));
      }
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof ReportAuthError) {
        setConfirmed([]);
        setData(empty);
        setFeedback('');
        setError('Could not verify your account. Sign in again and retry.');
      } else if (method === 'GET' || saved) {
        setError('Could not load notification history. Check your connection and retry.');
      } else {
        setError('Change unconfirmed. The report may have expired. Refresh history before retrying.');
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }, [accountId]);

  useEffect(() => {
    const timer = setTimeout(() => run(), 0);
    return () => {
      clearTimeout(timer);
      pending.current?.abort();
      pending.current = null;
    };
  }, [run]);

  useEffect(() => {
    if (!data.items.length) return;
    const next = Math.min(...data.items.map(item => item.expiresAt * 1000));
    const timer = setTimeout(() => setData(current => ({
      ...current, items: current.items.filter(item => item.expiresAt * 1000 > Date.now()),
    })), Math.min(604800000, Math.max(0, next - Date.now())));
    return () => clearTimeout(timer);
  }, [data.items]);

  const savedIds = useMemo(() => new Set([...confirmed, ...data.items.map(item => item.reportId)]),
    [confirmed, data.items]);
  const unread = data.items.filter(item => !item.isRead).length;
  const count = error ? 'Count unavailable' : busy ? 'Checking…' :
    unread + ' unread' + (data.partial ? ' (partial)' : '');
  return {
    ...data, count, savedIds, busy, error, feedback, refresh: () => run(),
    more: () => run('GET', undefined, data),
    save: id => { if (!savedIds.has(id)) return run('POST', id); },
    markRead: id => run('PATCH', id),
    remove: id => run('DELETE', id),
  };
}
