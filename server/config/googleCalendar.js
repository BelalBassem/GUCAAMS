import crypto from 'node:crypto';

// #116 - Google Calendar through OAuth 2.0. The student signs in on Google's own page; the platform only receives
// an authorization code and tokens, never the calendar password.
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const EVENTS_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const SCOPES = ['openid', 'email', CALENDAR_SCOPE];
const TIMEOUT_MS = 15000;

export const calendarError = (status, code, message) => Object.assign(new Error(message), { status, code });

// GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI (the frontend /calendar/callback address)
// and CALENDAR_TOKEN_KEY (64 hex characters) come from the server's .env
function settings() {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, GOOGLE_REDIRECT_URI: redirectUri,
    CALENDAR_TOKEN_KEY: tokenKey } = process.env;
  return { clientId, clientSecret, redirectUri, tokenKey };
}
export function isConfigured() {
  const { clientId, clientSecret, redirectUri, tokenKey } = settings();
  return Boolean(clientId && clientSecret && redirectUri && /^[0-9a-f]{64}$/i.test(tokenKey ?? ''));
}
function requireConfigured() {
  if (!isConfigured()) throw calendarError(503, 'CALENDAR_NOT_CONFIGURED', 'Calendar sync is not configured on the server');
  return settings();
}

// Refresh tokens are encrypted at rest (AES-256-GCM)
export function encryptToken(token) {
  const key = Buffer.from(requireConfigured().tokenKey, 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), encrypted.toString('base64')].join(':');
}
export function decryptToken(stored) {
  const key = Buffer.from(requireConfigured().tokenKey, 'hex');
  const [version, iv, tag, encrypted] = String(stored).split(':');
  if (version !== 'v1') throw calendarError(409, 'NOT_CONNECTED', 'Reconnect your Google Calendar');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()]).toString('utf8');
}

export function authorizationUrl(state) {
  const { clientId, redirectUri } = requireConfigured();
  const params = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code',
    scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state });
  return `${AUTH_URL}?${params}`;
}

async function request(url, init) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw calendarError(502, 'CALENDAR_UNAVAILABLE', 'Google Calendar could not be reached; try again');
  }
}
const tokenRequest = (body) => request(TOKEN_URL, { method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });

// The email in the ID token Google returned directly to the server over TLS
function emailOf(idToken) {
  try {
    return JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8')).email ?? null;
  } catch {
    return null;
  }
}

export async function exchangeCode(code) {
  const { clientId, clientSecret, redirectUri } = requireConfigured();
  const response = await tokenRequest({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri,
    grant_type: 'authorization_code' });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw calendarError(400, 'INVALID_CODE', 'Google did not accept this sign-in; start connecting again');
  if (!String(body.scope ?? '').split(' ').includes(CALENDAR_SCOPE)) {
    throw calendarError(400, 'ACCESS_DENIED', 'Calendar access was not granted; allow it on Google\'s consent page');
  }
  if (!body.refresh_token) throw calendarError(400, 'INVALID_CODE', 'Google did not return a lasting connection; start connecting again');
  return { refreshToken: body.refresh_token, accountEmail: emailOf(body.id_token) };
}

export async function accessToken(refreshToken) {
  const { clientId, clientSecret } = requireConfigured();
  const response = await tokenRequest({ refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret,
    grant_type: 'refresh_token' });
  const body = await response.json().catch(() => ({}));
  // Revoked in the Google account, or expired: the student has to connect again
  if (response.status === 400 || response.status === 401) {
    throw calendarError(409, 'NOT_CONNECTED', 'Google Calendar access was revoked; connect it again');
  }
  if (!response.ok || !body.access_token) throw calendarError(502, 'CALENDAR_UNAVAILABLE', 'Google Calendar could not be reached; try again');
  return body.access_token;
}

export async function insertEvent(token, event) {
  const response = await request(EVENTS_URL, { method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(event) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.id) throw calendarError(502, 'CALENDAR_UNAVAILABLE', 'Google Calendar refused an event; try again');
  return body.id;
}

// An event the student already deleted is fine
export async function deleteEvent(token, eventId) {
  const response = await request(`${EVENTS_URL}/${encodeURIComponent(eventId)}`, { method: 'DELETE',
    headers: { authorization: `Bearer ${token}` } });
  if (!response.ok && ![404, 410].includes(response.status)) {
    throw calendarError(502, 'CALENDAR_UNAVAILABLE', 'Google Calendar could not remove the previous events; try again');
  }
}

export async function revokeToken(token) {
  await request(REVOKE_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }) });
}
