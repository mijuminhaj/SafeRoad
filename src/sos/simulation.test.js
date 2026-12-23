import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, maskContact, previewFix } from './simulation.js';

test('contact preview reveals only the final four digits', () => {
  assert.equal(maskContact('+12025550123'), '•••• 0123');
  assert.equal(maskContact(null), null);
});

test('GPS preview keeps only coordinates, precision and capture time', () => {
  const coords = { latitude: 10, longitude: 76, accuracy: 12.3, altitude: 8, speed: 1 };
  assert.deepEqual(previewFix({ coords, timestamp: 100 }, 120), {
    latitude: 10, longitude: 76, accuracy: 13, timestamp: 100,
  });
  assert.equal(previewFix({ coords: { ...coords, accuracy: -1 }, timestamp: 100 }, 120).accuracy, null);
});

test('GPS preview rejects stale, future, missing and invalid fixes', () => {
  const now = 300000;
  const coords = { latitude: 10, longitude: 76 };
  for (const timestamp of [null, undefined, '123', NaN, now + 6000, now - 120001]) {
    assert.equal(previewFix({ coords, timestamp }, now), null);
  }
  for (const invalid of [null, { latitude: 91, longitude: 0 }, { latitude: 0, longitude: Infinity },
    { latitude: 0, longitude: 181 }, { latitude: '0', longitude: 0 }]) {
    assert.equal(previewFix({ coords: invalid, timestamp: now }, now), null);
  }
});

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const events = [];
  let hidden = false;
  const session = createSimulation(state => events.push(state), () => hidden);
  const tick = (ms = 1000) => t.mock.timers.tick(ms);
  return { session, events, tick, hide: () => { hidden = true; } };
}

test('short press never activates and a full hold starts exactly one countdown', t => {
  const { session, events, tick } = setup(t);
  session.hold();
  tick(1999);
  session.release();
  tick(6000);
  assert.equal(events.at(-1).phase, 'ready');
  session.hold();
  session.hold();
  tick(2000);
  session.release();
  assert.deepEqual(events.at(-1), { phase: 'countdown', seconds: 5 });
  session.cancel();
  tick(6000);
  assert.equal(events.at(-1).phase, 'cancelled');
});

test('confirmation requires a second action, counts down five seconds and blocks duplicates', t => {
  const { session, events, tick } = setup(t);
  session.confirm();
  assert.equal(events.length, 0);
  session.review();
  tick(10000);
  assert.equal(events.at(-1).phase, 'confirm');
  session.confirm();
  for (let i = 5; i > 0; i--) {
    session.confirm();
    session.hold();
    session.review();
    assert.deepEqual(events.at(-1), { phase: 'countdown', seconds: i });
    tick();
  }
  session.hold();
  session.confirm();
  tick(5000);
  assert.deepEqual(events.map(event => event.phase),
    ['confirm', 'countdown', 'countdown', 'countdown', 'countdown', 'countdown', 'complete']);
  session.reset();
  assert.equal(events.at(-1).phase, 'ready');
});

test('hidden page cancels both holding and countdown even before visibility handler runs', t => {
  const { session, events, tick, hide } = setup(t);
  session.hold();
  hide();
  tick(2000);
  assert.equal(events.at(-1).phase, 'cancelled');
  session.review();
  assert.equal(events.at(-1).phase, 'cancelled');
});

test('hidden page during final second never completes', t => {
  const { session, events, tick, hide } = setup(t);
  session.review();
  session.confirm();
  for (let i = 0; i < 4; i++) tick();
  hide();
  tick();
  assert.equal(events.at(-1).phase, 'cancelled');
});

test('cancel and session disposal invalidate pending work on navigation or account change', t => {
  const { session, events, tick } = setup(t);
  session.review();
  session.cancel();
  session.confirm();
  assert.equal(events.at(-1).phase, 'cancelled');
  session.hold();
  tick(2000);
  session.dispose();
  const count = events.length;
  tick(10000);
  session.review();
  assert.equal(events.length, count);
});
