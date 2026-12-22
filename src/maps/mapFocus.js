export function bindMapFocus(session, cancelFocus, scheduleFocus, clickTolerance, doubleGestureDelay) {
  const { map } = session;
  const canvas = map.getCanvas();
  let tapStart;
  let mouseDragged = false;
  let lastTouchEnd = -Infinity;

  function queueFocus(lngLat) {
    cancelFocus();
    if (!session.styleReady) return;

    scheduleFocus(() => {
      if (map.isMoving()) return;
      const zoom = Math.max(12, map.getZoom() + 2);
      map.easeTo({ center: lngLat, zoom: Math.min(zoom, map.getMaxZoom()), duration: 550 });
    }, doubleGestureDelay);
  }

  map.on('mousedown', () => { mouseDragged = false; });
  map.on('dragstart', () => {
    mouseDragged = true;
    tapStart = null;
    cancelFocus();
  });
  map.on('click', ({ lngLat, originalEvent }) => {
    const touchClick = originalEvent.pointerType === 'touch' ||
      originalEvent.sourceCapabilities?.firesTouchEvents ||
      (!originalEvent.pointerType && originalEvent.timeStamp - lastTouchEnd <= doubleGestureDelay);
    if (touchClick || mouseDragged || originalEvent.target !== canvas || originalEvent.detail > 1 ||
        originalEvent.shiftKey || originalEvent.ctrlKey || originalEvent.metaKey || map.isMoving()) return;
    queueFocus(lngLat);
  });

  // Track a single stationary tap for browsers that skip compatibility clicks.
  map.on('touchstart', ({ point, originalEvent }) => {
    tapStart = originalEvent.target === canvas && originalEvent.touches.length === 1
      ? { point, time: originalEvent.timeStamp }
      : null;
  });
  map.on('touchmove', ({ point }) => {
    if (tapStart && tapStart.point.dist(point) >= clickTolerance) tapStart = null;
  });
  map.on('touchend', ({ point, lngLat, originalEvent }) => {
    const start = tapStart;
    tapStart = null;
    lastTouchEnd = originalEvent.timeStamp;
    if (!start || originalEvent.touches.length ||
        point.dist(start.point) >= clickTolerance || lastTouchEnd - start.time > doubleGestureDelay) return;
    queueFocus(lngLat);
  });
  map.on('touchcancel', () => {
    tapStart = null;
    cancelFocus();
  });
  // Native zoom or panning wins if a second click or tap starts a gesture.
  map.on('dblclick', cancelFocus);
  map.on('movestart', cancelFocus);
}
