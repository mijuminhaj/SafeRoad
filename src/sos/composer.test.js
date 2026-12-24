import test from 'node:test';
import assert from 'node:assert/strict';
import { openDraft, draftText } from './composer.js';

const phone = '+12025550123';
function mockBrowser() {
  const calls = [];
  return {
    calls,
    location: { assign: url => calls.push(url) },
    open: (...args) => { calls.push(args); return null; },
  };
}

test('SMS uses one international recipient and omits GPS by default', () => {
  for (const [device, delimiter] of [[{}, '?'], [{ userAgent: 'iPhone' }, '&'],
    [{ platform: 'MacIntel', maxTouchPoints: 5 }, '&']]) {
    const browser = mockBrowser();
    openDraft('SMS', phone, null, browser, device);
    assert.deepEqual(browser.calls, ['sms:' + phone + delimiter + 'body=' + encodeURIComponent(draftText(null))]);
    assert.doesNotMatch(draftText(null), /http|location|simulation/i);
  }
});

test('both channels preserve the exact preview and nested Maps query', () => {
  const browser = mockBrowser();
  const fix = { latitude: -12.345678, longitude: 0, timestamp: Date.now() };
  openDraft('SMS', phone, fix, browser, {});
  const result = openDraft('WhatsApp', phone, fix, browser, {});
  const [sms, [url, target, features]] = browser.calls;
  assert.equal(new URL(sms).searchParams.get('body'), draftText(fix));
  assert.equal(new URL(url).pathname, '/12025550123');
  assert.equal(new URL(url).origin, 'https://wa.me');
  assert.equal(new URL(url).searchParams.get('text'), draftText(fix));
  assert.match(draftText(fix), /google\.com\/maps\/search\/\?api=1&query=-12\.34568,0\.00000$/);
  assert.deepEqual([target, features], ['_blank', 'noopener,noreferrer']);
  assert.match(result, /If nothing opens/);
});

test('invalid contact, channel or expired GPS cannot open a composer', () => {
  const browser = mockBrowser();
  for (const number of [null, '', '123', phone + '?body=x', phone + ',123']) {
    openDraft('SMS', number, null, browser, {});
  }
  openDraft('other', phone, null, browser, {});
  for (const fix of [{}, { latitude: 1, longitude: 2, timestamp: Date.now() - 121000 }]) {
    openDraft('WhatsApp', phone, fix, browser, {});
  }
  assert.deepEqual(browser.calls, []);
});

test('unsupported handlers and exceptions give fallback instructions', () => {
  for (const channel of ['SMS', 'WhatsApp']) {
    for (const browser of [{}, { open() { throw new Error(); }, location: { assign() { throw new Error(); } } }]) {
      assert.match(openDraft(channel, phone, null, browser, {}), /Could not open/);
    }
  }
});
