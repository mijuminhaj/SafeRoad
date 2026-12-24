import { useEffect, useRef, useState } from 'react';
import { amazonMapStyle, loadMapLibre } from '../maps/amazonMap';

export default function AnalyticsHotspotMap({ areas }) {
  const container = useRef(null);
  const [failed, setFailed] = useState(!amazonMapStyle);
  useEffect(() => {
    if (!amazonMapStyle) return;
    let map;
    let disposed = false;
    function fail() {
      if (!disposed) setFailed(true);
    }
    const timer = setTimeout(fail, 15000);
    loadMapLibre().then(({ Map, LngLatBounds }) => {
      if (disposed || !container.current) return;
      const extent = new LngLatBounds();
      const features = areas.map(({ bounds, cellId }) => {
        const { west, south, east, north } = bounds;
        extent.extend([west, south]).extend([east, north]);
        return {
          type: 'Feature', properties: { cellId },
          geometry: { type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north],
            [west, north], [west, south]]] }
        };
      });
      map = new Map({ container: container.current, style: amazonMapStyle, bounds: extent,
        fitBoundsOptions: { padding: 36, maxZoom: 13 }, scrollZoom: false, maxZoom: 14 });
      map.on('error', fail);
      map.once('load', () => {
        if (disposed) return;
        clearTimeout(timer);
        try {
          map.addSource('areas', { type: 'geojson', data: { type: 'FeatureCollection', features } });
          map.addLayer({ id: 'cells', type: 'fill', source: 'areas',
            paint: { 'fill-color': '#c64b03', 'fill-opacity': 0.55 } });
          map.addLayer({ id: 'labels', type: 'symbol', source: 'areas',
            layout: { 'text-field': ['get', 'cellId'], 'text-size': 13 },
            paint: { 'text-halo-color': '#fff', 'text-halo-width': 2 } });
        } catch { fail(); }
      });
    }).catch(fail);
    return () => {
      disposed = true;
      clearTimeout(timer);
      map?.remove();
    };
  }, [areas]);
  return <>
    {failed && <p role="status">Map unavailable. Use the area list below.</p>}
    <div hidden={failed} ref={container} className="analytics-map" role="region" aria-label="Approximate accident report areas" />
  </>;
}
