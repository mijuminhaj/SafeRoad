import { useCallback, useEffect, useRef, useState } from 'react';
import { History } from 'lucide-react';
import { createSimulationSave, simulationDetails, simulationError, simulationPage } from '../api/sos';

function useRequest(load, saving = false) {
  const pending = useRef(null);
  const [state, setState] = useState({ busy: !saving });
  const run = useCallback(async (previous) => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setState(current => ({ ...current, busy: true, error: null }));
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
      const data = await load(signal, previous);
      if (!controller.signal.aborted) setState({ data });
    } catch (failure) {
      if (controller.signal.aborted) return;
      const error = simulationError(failure, saving);
      setState(current => ({ data: error.auth ? null : current.data, error }));
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, [load, saving]);

  useEffect(() => {
    // POST is never driven by mounting, refreshing or changing accounts.
    const timer = saving ? null : setTimeout(run, 0);
    return () => {
      clearTimeout(timer);
      pending.current?.abort();
      pending.current = null;
    };
  }, [run, saving]);

  const retryAt = state.error?.retryAt;
  useEffect(() => {
    if (!retryAt) return;
    const timer = setTimeout(() => setState(current => ({
      ...current, error: { message: 'You can retry now.' },
    })), Math.max(0, retryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [retryAt]);

  const message = retryAt ? 'Rate limit reached. Retry after ' + new Date(retryAt).toLocaleString() + '.' :
    state.error?.message;
  return { ...state, blocked: Boolean(state.busy || retryAt), run, message };
}

export function SaveSimulation({ accountId, onSaved, onRestart, restartRef }) {
  const [submit] = useState(() => createSimulationSave(accountId));
  const save = useCallback(async signal => {
    const item = await submit(signal);
    if (!signal.aborted) onSaved(item);
    return item;
  }, [submit, onSaved]);
  const { data, run, busy, blocked, message } = useRequest(save, true);

  return (
    <>
      <p id="save-privacy">Optional private history keeps the save time, a masked contact and simulation
        identifiers for seven days. GPS and message text stay out of history.</p>
      <div role="status">
        {busy ? 'Saving simulation…' : data ? 'Simulation saved to private history.' : message}
      </div>
      <div className="sos-actions">
        {!data && <button className="sos-save" type="button" aria-describedby="save-privacy"
          disabled={blocked} onClick={() => run()}>{message ? 'Retry save' : 'Save to private history'}</button>}
        <button ref={restartRef} type="button" disabled={busy} onClick={onRestart}>Practice again</button>
      </div>
    </>
  );
}

function Details({ accountId, sosId }) {
  const load = useCallback(signal => simulationDetails(sosId, { accountId, signal }), [accountId, sosId]);
  const { data, busy, blocked, message, run } = useRequest(load);
  return (
    <div role="status" className="sos-detail">
      {busy && 'Loading details…'}
      {message && <>{message} <button type="button" disabled={blocked} onClick={() => run()}>Retry details</button></>}
      {data && <dl>
        <dt>Simulation ID</dt><dd>{data.sosId}</dd>
        <dt>Expires</dt><dd>{new Date(data.expiresAt * 1000).toLocaleString()}</dd>
        <dt>Delivery</dt><dd>Practice only. No message or call.</dd>
      </dl>}
    </div>
  );
}

export default function SOSHistory({ accountId, saved }) {
  const load = useCallback((signal, previous) => simulationPage({ accountId, signal }, previous), [accountId]);
  const { data, busy, blocked, run, message, error } = useRequest(load);
  const [expanded, setExpanded] = useState(null);
  const [now, setNow] = useState(Date.now);
  const rows = new Map(data?.items.map(item => [item.sosId, item]));
  for (const item of saved) rows.set(item.sosId, item);
  const items = [...rows.values()].filter(item => item.expiresAt * 1000 > now)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const nextExpiry = items.at(-1)?.expiresAt;
  useEffect(() => {
    if (!nextExpiry) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, nextExpiry * 1000 - Date.now()));
    return () => clearTimeout(timer);
  }, [nextExpiry]);

  return (
    <section className="sos-panel sos-history" aria-label="Private simulation history">
      <div className="sos-actions">
        <h2><History aria-hidden="true" /> Private simulation history</h2>
        <button type="button" disabled={blocked} onClick={() => {
          setExpanded(null);
          run();
        }}>{message ? 'Retry history' : 'Refresh history'}</button>
      </div>
      <p>Only practices you choose to save appear here. Entries expire after seven days.
        No contacts or emergency services were notified.</p>
      <div role="status">
        {busy ? 'Loading history…' : message}
        {!busy && !message && !items.length && !data?.cursor && 'No saved simulations yet.'}
        {data?.cursor && !busy && <p>More history may be available. Showing loaded entries only.</p>}
      </div>
      {!error?.auth && items.length > 0 && <ul>
        {items.map(item => (
          <li key={item.sosId}>
            <div>
              <strong>{item.deliveryStatus}</strong>
              <p>Contact {item.recipientMasked}</p>
              <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
            </div>
            <button type="button" aria-expanded={expanded === item.sosId}
              onClick={() => setExpanded(expanded === item.sosId ? null : item.sosId)}>
              {expanded === item.sosId ? 'Hide details' : 'View details'}
            </button>
            {expanded === item.sosId && <Details accountId={accountId} sosId={item.sosId} />}
          </li>
        ))}
      </ul>}
      {data?.cursor && <button type="button" disabled={blocked} onClick={() => run(data)}>Load more</button>}
    </section>
  );
}
