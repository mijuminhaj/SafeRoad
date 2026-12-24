import { previewFix } from './simulation.js';

export function draftText(fix) {
  const body = 'SafeRoad SOS: I need assistance. Please contact me as soon as possible.';
  if (!fix) return body;
  return body + '\nMy location: https://www.google.com/maps/search/?api=1&query=' +
    fix.latitude.toFixed(5) + ',' + fix.longitude.toFixed(5);
}

export function openDraft(channel, phone, fix, browser, device) {
  if (!/^\+[1-9]\d{6,14}$/.test(phone) || !['SMS', 'WhatsApp'].includes(channel)) {
    return 'Check your emergency contact in Profile and select a messaging app.';
  }
  if (fix && !previewFix({ coords: fix, timestamp: fix.timestamp })) {
    return 'Location expired or invalid. Choose a channel again and refresh GPS or omit location.';
  }
  const text = encodeURIComponent(draftText(fix));
  const fallback = 'If nothing opens, try another channel or contact the person directly. SafeRoad cannot check delivery.';
  try {
    if (channel === 'SMS') {
      const apple = /iPhone|iPad|iPod/.test(device.userAgent) ||
        (device.platform === 'MacIntel' && device.maxTouchPoints > 1);
      browser.location.assign('sms:' + phone + (apple ? '&' : '?') + 'body=' + text);
    } else {
      browser.open('https://wa.me/' + phone.slice(1) + '?text=' + text, '_blank', 'noopener,noreferrer');
    }
    return 'Review and send in ' + channel + ' yourself. ' + fallback;
  } catch {
    return 'Could not open ' + channel + ' on this device. Try another channel or contact the person directly.';
  }
}
