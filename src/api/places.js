import { getAmazonLocationUrl, keralaCenter } from '../maps/amazonMap';

const maxResults = 5;
const unavailable = 'Place search is unavailable. Try again in a moment.';

function asPlace(item) {
  const position = item?.Position;
  if (!Array.isArray(position) || position.length !== 2) return null;

  const [longitude, latitude] = position;
  if (!Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      !Number.isFinite(latitude) || Math.abs(latitude) > 90) return null;

  const address = typeof item.Address?.Label === 'string' ? item.Address.Label : '';
  const title = typeof item.Title === 'string' && item.Title ? item.Title : address;
  return title ? { title, address, position } : null;
}

export async function searchPlaces(query, signal) {
  const endpoint = getAmazonLocationUrl('places', '/v2/search-text');
  if (!endpoint) throw new Error('Place search requires an Amazon Location region and API key.');

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        QueryText: query,
        BiasPosition: keralaCenter,
        Filter: { IncludeCountries: ['IND'] },
        MaxResults: maxResults,
        IntendedUse: 'SingleUse',
      }),
      signal,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
    });
  } catch {
    signal?.throwIfAborted();
    throw new Error(unavailable);
  }

  if (response.status === 401 || response.status === 403) {
    throw new Error('Amazon Location denied place search. The configured API key needs SearchText access.');
  }
  if (response.status === 429) {
    throw new Error('Place search is temporarily rate limited. Wait a moment and try again.');
  }
  if (!response.ok) throw new Error(unavailable);

  let data;
  try {
    data = await response.json();
  } catch {
    signal?.throwIfAborted();
    throw new Error(unavailable);
  }
  if (!Array.isArray(data?.ResultItems)) throw new Error(unavailable);

  return data.ResultItems.map(asPlace).filter(Boolean).slice(0, maxResults);
}
