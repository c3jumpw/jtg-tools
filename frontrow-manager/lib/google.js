import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/* MKC Core — talking to Google: the one-time sign-in that connects a person's
 * calendars, and the Calendar API (sql/042, lib/calendar-sync.js).
 *
 * GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are Vercel settings. A person's own
 * key (the refresh token) goes from Google to Supabase's vault; it is never
 * answered, logged or shown. Access is asked for events and the list of
 * calendars only: not mail, not files, not who a calendar is shared with. */

const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const REVOKE = 'https://oauth2.googleapis.com/revoke';
const API = 'https://www.googleapis.com/calendar/v3';
const EVENTS = 'https://www.googleapis.com/auth/calendar.events';
const LIST = 'https://www.googleapis.com/auth/calendar.calendarlist.readonly';
const COOKIE = 'core_google';

const set = (env, k) => String(env[k] || '').trim();
export const googleReady = (env = process.env) => Boolean(set(env, 'GOOGLE_CLIENT_ID') && set(env, 'GOOGLE_CLIENT_SECRET'));
/** MKC Core's one address for Google. Not SITE_URL, which may still be the older address: Google only sends people back to the exact one on its list. */
export const siteOf = (env = process.env) => (set(env, 'GOOGLE_SITE') || 'https://core.mkcworkspace.com').replace(/\/+$/, '');
/** Where Google sends people back to: this exact address is on the Google client. */
export const callbackOf = (env = process.env) => `${siteOf(env)}/api/google`;

const b64 = (buf) => buf.toString('base64url');

/** Sends the person to Google, remembering in a short-lived cookie that they asked (state, and PKCE's secret half). */
export function startSignIn(email, env = process.env) {
  const state = b64(randomBytes(24)), verifier = b64(randomBytes(48));
  const q = new URLSearchParams({
    client_id: set(env, 'GOOGLE_CLIENT_ID'), redirect_uri: callbackOf(env), response_type: 'code', scope: `openid email ${EVENTS} ${LIST}`,
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false', state,
    code_challenge: b64(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', ...(email ? { login_hint: email } : {})
  });
  return new Response(null, { status: 302, headers: { Location: `${AUTH}?${q}`, 'Cache-Control': 'no-store', 'Set-Cookie': `${COOKIE}=${state}.${verifier}; Path=/api/google; HttpOnly; Secure; SameSite=Lax; Max-Age=600` } });
}
export const clearSignIn = `${COOKIE}=; Path=/api/google; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

/** What Google sent back → { email, key, scopes }, or { error }: 'state', 'denied', 'scopes', 'nokey' or 'google'. */
export async function finishSignIn({ code, state, error, cookie }, env = process.env, fetchImpl = fetch) {
  const [want, verifier] = String(cookie || '').split('.');
  const a = Buffer.from(String(state || '')), b = Buffer.from(String(want || ''));
  if (!want || !verifier || a.length !== b.length || !timingSafeEqual(a, b)) return { error: 'state' };
  if (error || !code) return { error: 'denied' };
  const res = await fetchImpl(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({
    grant_type: 'authorization_code', code, redirect_uri: callbackOf(env), client_id: set(env, 'GOOGLE_CLIENT_ID'), client_secret: set(env, 'GOOGLE_CLIENT_SECRET'), code_verifier: verifier
  }).toString() }).catch(() => null);
  const t = res && res.ok ? await res.json().catch(() => null) : null;
  if (!t || !t.access_token) return { error: 'google' };
  // On Google's page each permission is its own tick box.
  const scopes = String(t.scope || '').split(' ');
  if (!scopes.includes(EVENTS) || !scopes.includes(LIST)) return { error: 'scopes' };
  if (!t.refresh_token) return { error: 'nokey' };
  let email = '';
  // Straight from Google over TLS, so its signature needs no second check.
  try { const p = JSON.parse(Buffer.from(String(t.id_token).split('.')[1], 'base64url').toString()); if (p.email_verified !== false) email = String(p.email || '').toLowerCase(); } catch { email = ''; }
  if (!email) return { error: 'google' };
  return { email, key: t.refresh_token, scopes: scopes.join(' '), access: t.access_token };
}

/** Google refused or can't be reached. gone: the connection itself no longer works, so the person has to connect again. */
export class GoogleError extends Error {
  constructor(message, { status = 0, gone = false, reason = '' } = {}) { super(message); this.status = status; this.gone = gone; this.reason = reason; }
}

/** An hour's access from a person's key. */
export async function accessToken(key, env = process.env, fetchImpl = fetch) {
  if (!key) throw new GoogleError('Connect Google again.', { gone: true });
  const res = await fetchImpl(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({
    grant_type: 'refresh_token', refresh_token: key, client_id: set(env, 'GOOGLE_CLIENT_ID'), client_secret: set(env, 'GOOGLE_CLIENT_SECRET')
  }).toString() }).catch(() => null);
  if (!res) throw new GoogleError('Google can’t be reached.');
  const t = await res.json().catch(() => ({}));
  if (res.ok && t.access_token) return t.access_token;
  if (t.error === 'invalid_grant') throw new GoogleError('Google ended this connection. Connect it again.', { status: res.status, gone: true });
  throw new GoogleError(t.error === 'invalid_client' ? 'Google doesn’t accept GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. Check both in Vercel.' : 'Google didn’t answer as expected.', { status: res.status });
}

/** One Calendar API call. A missing event answers null; anything else that isn't a success throws GoogleError. */
export async function calendarApi(token, method, path, { query = {}, body } = {}, fetchImpl = fetch) {
  const q = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)])).toString();
  const res = await fetchImpl(`${API}${path}${q ? `?${q}` : ''}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }).catch(() => null);
  if (!res) throw new GoogleError('Google can’t be reached.');
  if (res.status === 204) return {};
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (res.status === 404 || res.status === 410) return null;
  const e = data.error || {}, reason = ((e.errors || [])[0] || {}).reason || '';
  throw new GoogleError(e.message || `Google answered ${res.status}.`, { status: res.status, reason, gone: res.status === 401 });
}

export const eventPath = (cal, id) => `/calendars/${encodeURIComponent(cal)}/events${id ? `/${encodeURIComponent(id)}` : ''}`;

/** Every calendar on the account's list. */
export async function listCalendars(token, fetchImpl = fetch) {
  const out = [];
  let pageToken;
  do {
    const d = await calendarApi(token, 'GET', '/users/me/calendarList', { query: { maxResults: 250, showHidden: true, pageToken } }, fetchImpl);
    out.push(...((d && d.items) || []));
    pageToken = d && d.nextPageToken;
  } while (pageToken);
  return out.filter((c) => !c.deleted).map((c) => ({ google_id: c.id, name: String(c.summaryOverride || c.summary || c.id).slice(0, 200), color: /^#[0-9a-f]{6}$/i.test(c.backgroundColor || '') ? c.backgroundColor : null, role: c.accessRole || 'reader', is_primary: Boolean(c.primary) }));
}

/** Tells Google to forget a key. Best effort: the key leaves the vault either way. */
export async function revokeKey(key, fetchImpl = fetch) {
  try { await fetchImpl(REVOKE, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: key }).toString() }); } catch { /* gone from the vault anyway */ }
}

export const readState = (request) => { const m = /(?:^|;\s*)core_google=([^;]+)/.exec(request.headers.get('cookie') || ''); return m ? m[1] : ''; };
