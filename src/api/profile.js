import { fetchAuthSession } from 'aws-amplify/auth';

export const minAlertRadiusKm = 1;
export const maxAlertRadiusKm = 50;

const phonePattern = /^\+[1-9][0-9]{6,14}$/;
const isOptionalPhone = (value) => value === null || (typeof value === 'string' && phonePattern.test(value));
const validators = {
  nearbyAlertsEnabled: (value) => typeof value === 'boolean',
  alertRadiusKm: (value) => Number.isInteger(value) && value >= minAlertRadiusKm && value <= maxAlertRadiusKm,
  phone: isOptionalPhone,
  emergencyContact: isOptionalPhone
};
const validationMessages = {
  nearbyAlertsEnabled: 'Choose whether to enable nearby safety alerts.',
  alertRadiusKm: 'Enter a whole-number alert radius from 1 to 50 km.',
  phone: 'Enter your phone number in international format, such as +12025550123, or leave it blank.',
  emergencyContact: 'Enter the emergency contact number in international format, such as +12025550123, or leave it blank.'
};
const responseErrors = {
  400: 'SafeRoad rejected the profile preferences. Check the entries and try again.',
  401: 'Your session was rejected. Sign out of SafeRoad, sign back in, and try again.',
  403: 'SafeRoad denied access to this profile.',
  404: 'The SafeRoad Profile API could not be found.',
  429: 'Too many profile requests. Wait a moment and try again.'
};

function getProfileUrl() {
  try {
    const url = new URL(import.meta.env.VITE_API_BASE_URL?.trim());
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
      url.pathname = url.pathname.replace(/\/+$/, '') + '/profile';
      return url;
    }
  } catch {
    // Keep invalid configuration values out of the error message.
  }

  throw new Error('The SafeRoad Profile API is unavailable. Check the VITE_API_BASE_URL setting.');
}

async function requestProfile(method, { accountId, signal }, preferences) {
  const url = getProfileUrl();
  signal?.throwIfAborted();

  let accessToken;
  try {
    const session = await fetchAuthSession();
    accessToken = session.tokens?.accessToken;
  } catch {
    throw new Error('Could not verify your SafeRoad session. Sign in again and retry.');
  }

  signal?.throwIfAborted();
  if (accessToken?.payload?.token_use !== 'access') {
    throw new Error('Your SafeRoad session has expired. Sign in again and retry.');
  }
  if (!accountId || accessToken.payload.sub !== accountId) {
    throw new Error('Your SafeRoad account changed. Reopen Profile to load the current account.');
  }

  const headers = {
    Accept: 'application/json',
    Authorization: 'Bearer ' + accessToken.toString()
  };
  if (preferences) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: preferences ? JSON.stringify(preferences) : undefined,
      signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error'
    });
  } catch {
    signal?.throwIfAborted();
    throw new Error('Could not reach the SafeRoad Profile API. Check your connection and try again.');
  }

  if (response.status !== 200) {
    throw new Error(responseErrors[response.status] ?? 'The SafeRoad Profile API is unavailable. Try again in a moment.');
  }

  let profile;
  try {
    profile = (await response.json())?.profile;
  } catch {
    signal?.throwIfAborted();
    throw new Error('SafeRoad returned an unreadable profile. Try again.');
  }

  signal?.throwIfAborted();
  const fields = Object.keys(validators);
  if (!profile || typeof profile !== 'object' || Array.isArray(profile) ||
    !fields.every((field) => validators[field](profile[field]))) {
    throw new Error('SafeRoad returned invalid profile preferences. Try again.');
  }

  return Object.fromEntries(fields.map((field) => [field, profile[field]]));
}

export function getProfile(options) {
  return requestProfile('GET', options);
}

export async function updateProfile(preferences, options) {
  if (!preferences || typeof preferences !== 'object' || Array.isArray(preferences)) {
    throw new Error('Enter at least one profile preference to save.');
  }

  const entries = Object.entries(preferences);
  if (entries.length === 0) throw new Error('Enter at least one profile preference to save.');

  for (const [field, value] of entries) {
    if (!Object.hasOwn(validators, field)) throw new Error('Only profile preferences can be saved.');
    if (!validators[field](value)) throw new Error(validationMessages[field]);
  }

  return requestProfile('PUT', options, Object.fromEntries(entries));
}
