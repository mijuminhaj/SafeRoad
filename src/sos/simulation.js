import { isIncidentCoordinatePair } from '../api/reportFields.js';

export function maskContact(number) {
  return number ? '•••• ' + number.slice(-4) : null;
}

export function previewFix(position, now = Date.now()) {
  const { coords, timestamp } = position ?? {};
  if (!isIncidentCoordinatePair(coords) || !Number.isFinite(timestamp) ||
      now - timestamp > 120000 || timestamp > now + 5000) return null;
  const { latitude, longitude, accuracy } = coords;
  return {
    latitude, longitude, timestamp,
    accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? Math.ceil(accuracy) : null,
  };
}

// Local state only. The controller never receives contact or location data.
export function createSimulation(render, hidden) {
  let phase = 'ready';
  let timer;

  function transition(next, seconds = 0) {
    clearTimeout(timer);
    phase = next;
    render({ phase, seconds });
  }

  function cancel() {
    if (['holding', 'confirm', 'countdown'].includes(phase)) transition('cancelled');
  }

  function countdown() {
    if (hidden()) return cancel();
    let seconds = 5;
    function tick() {
      if (hidden()) return cancel();
      if (!seconds) return transition('complete');
      transition('countdown', seconds--);
      timer = setTimeout(tick, 1000);
    }
    tick();
  }

  function start(hold) {
    if (hidden() || !['ready', 'cancelled'].includes(phase)) return;
    transition(hold ? 'holding' : 'confirm');
    if (hold) timer = setTimeout(countdown, 2000);
  }

  return {
    hold: () => start(true),
    release() { if (phase === 'holding') transition('ready'); },
    review: () => start(false),
    confirm() { if (phase === 'confirm') countdown(); },
    cancel,
    reset() { if (phase === 'complete') transition('ready'); },
    dispose() {
      clearTimeout(timer);
      phase = 'disposed';
    },
  };
}
