import 'maplibre-gl/dist/maplibre-gl.css';
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

const region = import.meta.env.VITE_LOCATION_REGION?.trim();
const apiKey = import.meta.env.VITE_LOCATION_API_KEY?.trim();

export function getAmazonLocationUrl(service, path) {
  if (!region || !/^[a-z0-9-]+$/.test(region) || !apiKey) return null;

  const url = new URL(path, `https://${service}.geo.${region}.amazonaws.com`);
  url.searchParams.set('key', apiKey);
  return url.href;
}

export const amazonMapStyle = getAmazonLocationUrl('maps', '/v2/styles/Standard/descriptor');
export const amazonHybridMapStyle = getAmazonLocationUrl('maps', '/v2/styles/Hybrid/descriptor');

export const keralaCenter = [76.27, 10.53];

export async function loadMapLibre() {
  const mapLibre = await import('maplibre-gl');
  mapLibre.setWorkerUrl(mapWorkerUrl);
  return mapLibre;
}
