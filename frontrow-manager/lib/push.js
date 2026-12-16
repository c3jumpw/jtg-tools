import { generateKeyPairSync, createPrivateKey, sign } from 'node:crypto';
import { select, insert, patch, remove, json, clean, UUID_RE } from './core.js';

/* MKC Core — push notifications (MK, Dec 15, 2026: "enable push notifications").
 *
 * Each person turns push on for each browser or phone from My Profile →
 * Notifications. When something happens (a text in their Inbox, a profile
 * change to review, Work assigned to them), MKC Core:
 *   1. writes what happened in core.notifications, for that person;
 *   2. sends each of their devices an EMPTY push (no text at all), signed
 *      with MKC Core's own VAPID key;
 *   3. the device's service worker (sw.js) wakes, asks GET /api/push?op=next
 *      with the person's sign-in, and shows what it gets back.
 * So nothing readable passes through Apple's, Google's or Mozilla's push
 * services, and a device that's been signed out shows nothing.
 *
 * MKC Core makes its VAPID key pair itself the first time push is used and
 * keeps it in core.push_keys; the private half never leaves the server.
 *
 *   publicKey(db)                         the key browsers subscribe with
 *   subscribe / unsubscribe / devices     a person's devices
 *   notify(personIds, { kind, … })        tell people, best effort: never throws
 *   nextFor(session)                      what a woken device should show
 *   setKinds(session, notify)             which kinds a person wants */

const DB = { select, insert, patch, remove };
export const KINDS = { inbox: 'Inbox', requests: 'Change requests', work: 'Work assigned to you', test: 'Tests' };
// Only the browsers' own push services: no other address can be made to receive MKC Core's requests.
const PUSH_HOST = /^https:\/\/(fcm\.googleapis\.com|android\.googleapis\.com|[a-z0-9-]+\.push\.apple\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)\//i;
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** MKC Core's VAPID keys, made on first use. */
async function vapid(db) {
  const [row] = await db.select('core', 'push_keys', 'select=public_key,private_jwk&id=eq.vapid') || [];
  if (row) return row;
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'jwk' });
  const made = { id: 'vapid', public_key: b64url(Buffer.concat([Buffer.from([4]), fromB64url(pub.x), fromB64url(pub.y)])), private_jwk: privateKey.export({ format: 'jwk' }) };
  // Two first uses at once: whichever saved first wins, and both use that one.
  try { await db.insert('core', 'push_keys', [made]); } catch { /* already made */ }
  const [kept] = await db.select('core', 'push_keys', 'select=public_key,private_jwk&id=eq.vapid') || [];
  return kept || made;
}

export async function publicKey(db = DB) {
  return (await vapid(db)).public_key;
}

/** The signed VAPID header for one push service: a JWT good for 12 hours. */
export function vapidHeader(endpoint, keys, contact, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const head = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64url(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact }));
  const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key: createPrivateKey({ key: keys.private_jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64url(sig)}, k=${keys.public_key}`;
}

const contactOf = (env) => `mailto:${String(env.PUSH_CONTACT || env.FROM_EMAIL || 'admin@mkcworkspace.com').replace(/^.*<([^>]+)>.*$/, '$1')}`;

export async function subscribe(session, b, db = DB) {
  if (!session.personId) throw json(400, { error: 'Your profile isn’t set up yet. Sign out and back in.' });
  const s = b && b.subscription;
  const endpoint = String((s && s.endpoint) || '');
  const p256dh = String((s && s.keys && s.keys.p256dh) || '');
  const auth = String((s && s.keys && s.keys.auth) || '');
  if (!PUSH_HOST.test(endpoint) || endpoint.length > 1000) throw json(400, { error: 'That browser’s push service isn’t one MKC Core sends to.' });
  if (!/^[A-Za-z0-9_-]{40,200}$/.test(p256dh) || !/^[A-Za-z0-9_-]{8,100}$/.test(auth)) throw json(400, { error: 'The browser didn’t give a usable subscription.' });
  const label = clean(b.label || '', 120);
  // One endpoint belongs to whoever turned it on last on that device.
  await db.remove('core', 'push_subscriptions', `endpoint=eq.${encodeURIComponent(endpoint)}`);
  await db.insert('core', 'push_subscriptions', [{ person_id: session.personId, endpoint, p256dh, auth, label, failures: 0, created_at: new Date().toISOString() }]);
  return { done: true };
}

export async function unsubscribe(session, b, db = DB) {
  const endpoint = String((b && b.endpoint) || '');
  if (endpoint) await db.remove('core', 'push_subscriptions', `endpoint=eq.${encodeURIComponent(endpoint)}&person_id=eq.${session.personId}`);
  else if (UUID_RE.test(String((b && b.id) || ''))) await db.remove('core', 'push_subscriptions', `id=eq.${b.id}&person_id=eq.${session.personId}`);
  else throw json(400, { error: 'Choose a device.' });
  return { done: true };
}

export async function devices(session, db = DB) {
  const rows = await db.select('core', 'push_subscriptions', `select=id,label,created_at,last_sent_at,endpoint&person_id=eq.${session.personId}&order=created_at.asc`) || [];
  const [p] = await db.select('core', 'person_profiles', `select=notify&person_id=eq.${session.personId}`) || [];
  const want = (p && p.notify) || {};
  return {
    devices: rows.map((r) => ({ id: r.id, label: r.label || 'A device', created_at: r.created_at, last_sent_at: r.last_sent_at, endpoint: r.endpoint })),
    kinds: Object.entries(KINDS).filter(([k]) => k !== 'test').map(([k, label]) => ({ kind: k, label, on: want[k] !== false }))
  };
}

export async function setKinds(session, b, db = DB) {
  const n = (b && b.notify) || {};
  const notify = {};
  for (const k of Object.keys(KINDS)) if (k in n) notify[k] = n[k] !== false;
  await db.insert('core', 'person_profiles', [{ person_id: session.personId, notify, updated_at: new Date().toISOString() }], { onConflict: 'person_id' });
  return devices(session, db);
}

/** Tells people something happened: in their notifications, and an empty push to each device. Never throws. */
export async function notify(personIds, { kind, title, body = '', url = '' }, { db = DB, env = process.env, fetchImpl = fetch } = {}) {
  const out = { told: 0, pushed: 0, failed: 0 };
  try {
    const ids = [...new Set((personIds || []).filter((id) => UUID_RE.test(String(id))))];
    if (!ids.length || !KINDS[kind]) return out;
    const prefs = await db.select('core', 'person_profiles', `select=person_id,notify&person_id=in.(${ids.join(',')})`) || [];
    const off = new Set(prefs.filter((p) => p.notify && p.notify[kind] === false).map((p) => p.person_id));
    const who = ids.filter((id) => !off.has(id));
    if (!who.length) return out;
    const at = new Date().toISOString();
    await db.insert('core', 'notifications', who.map((person_id) => ({ person_id, kind, title: clean(title, 120), body: clean(body, 300), url: clean(url, 300), created_at: at })));
    out.told = who.length;
    const subs = await db.select('core', 'push_subscriptions', `select=id,endpoint,failures&person_id=in.(${who.join(',')})`) || [];
    if (!subs.length) return out;
    const keys = await vapid(db);
    await Promise.all(subs.map(async (s) => {
      try {
        const res = await fetchImpl(s.endpoint, { method: 'POST', headers: { TTL: '86400', Urgency: 'normal', 'Content-Length': '0', Authorization: vapidHeader(s.endpoint, keys, contactOf(env)) } });
        if (res.status === 404 || res.status === 410) { await db.remove('core', 'push_subscriptions', `id=eq.${s.id}`); out.failed++; return; }
        if (!res.ok) throw new Error(`push service answered ${res.status}`);
        await db.patch('core', 'push_subscriptions', `id=eq.${s.id}`, { last_sent_at: new Date().toISOString(), failures: 0 });
        out.pushed++;
      } catch (e) {
        out.failed++;
        // A device that keeps failing is let go after five tries.
        if ((s.failures || 0) >= 4) await db.remove('core', 'push_subscriptions', `id=eq.${s.id}`).catch(() => null);
        else await db.patch('core', 'push_subscriptions', `id=eq.${s.id}`, { failures: (s.failures || 0) + 1 }).catch(() => null);
        console.error('push failed', e && e.message);
      }
    }));
  } catch (e) {
    console.error('notify failed', e && e.message);
  }
  return out;
}

/** What a woken device shows: this person's last day of notifications not shown yet, oldest first. */
export async function nextFor(session, db = DB, now = Date.now()) {
  const since = new Date(now - 86400000).toISOString();
  const rows = await db.select('core', 'notifications', `select=id,kind,title,body,url,created_at&person_id=eq.${session.personId}&shown_at=is.null&created_at=gte.${encodeURIComponent(since)}&order=created_at.asc&limit=5`) || [];
  if (rows.length) await db.patch('core', 'notifications', `id=in.(${rows.map((r) => r.id).join(',')})`, { shown_at: new Date(now).toISOString() });
  return { notifications: rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, url: r.url || '/' })) };
}

/** Super admins, for change requests: by their access, and the built-in ones by email. */
export async function superAdminIds(db = DB, env = process.env) {
  const rows = await db.select('core', 'tool_access', 'select=person_id&tool=eq.frontrow&role=eq.super_admin') || [];
  const ids = new Set(rows.map((r) => r.person_id));
  const boot = String(env.PORTAL_ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (boot.length) {
    const people = await db.select('core', 'people', 'select=id,email,active') || [];
    for (const p of people) if (p.active !== false && boot.includes(String(p.email).toLowerCase())) ids.add(p.id);
  }
  return [...ids];
}
