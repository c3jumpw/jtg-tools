import { generateKeyPairSync, createPrivateKey, sign } from 'node:crypto';
import { select, insert, patch, remove, json, clean, UUID_RE } from './core.js';

/* Push notifications, for the team (MKC Core, lib/push.js) and for clients
 * (their portal, lib/client-push.js). Shared by both apps (copied; a test
 * keeps the copies identical).
 *
 * When something happens, the app:
 *   1. writes it down for each person (core or frontrow .notifications);
 *   2. sends each of their devices an EMPTY push, signed with MKC's own VAPID key;
 *   3. the device's service worker (sw.js) wakes and asks the app what to show,
 *      with the person's own sign-in.
 * So nothing readable passes through Apple's, Google's or Mozilla's push
 * services, and a device that is signed out shows no details.
 *
 * In someone's quiet hours the push waits (ready_at); the 5-minute timer
 * sends it when they end (release). Each device keeps its own place
 * (last_shown_at), so a phone and a computer both show the same thing.
 *
 *   publicKey(db)      the key browsers subscribe with, made on first use
 *   pushFor(config)    subscribe, unsubscribe, devices, save, notify, nextFor, release */

const DB = { select, insert, patch, remove };
// Only the browsers' own push services: no other address can be made to receive our requests.
const PUSH_HOST = /^https:\/\/(fcm\.googleapis\.com|android\.googleapis\.com|[a-z0-9-]+\.push\.apple\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)\//i;
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const inList = (ids) => `in.(${ids.join(',')})`;

/** MKC's VAPID keys, made on first use. The private half never leaves the server. */
async function vapid(db) {
  const [row] = await db.select('core', 'push_keys', 'select=public_key,private_jwk&id=eq.vapid') || [];
  if (row) return row;
  const { publicKey: pubKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = pubKey.export({ format: 'jwk' });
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

/* ---- quiet hours ---- */

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

/** Quiet hours as kept: { on, from, to, tz }, or null when they aren't usable. */
export function readQuiet(q) {
  if (!q || typeof q !== 'object' || !HHMM.test(q.from || '') || !HHMM.test(q.to || '')) return null;
  let tz = clean(q.tz || '', 60) || 'America/New_York';
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { tz = 'America/New_York'; }
  return { on: q.on !== false, from: q.from, to: q.to, tz };
}

/** When the quiet hours that cover this moment end, as an ISO time; null outside them. */
export function quietUntil(q, now = Date.now()) {
  const quiet = readQuiet(q);
  if (!quiet || !quiet.on || quiet.from === quiet.to) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: quiet.tz, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  const at = (Number(p.hour) % 24) * 60 + Number(p.minute);
  const from = minutes(quiet.from), to = minutes(quiet.to);
  const inside = from < to ? at >= from && at < to : at >= from || at < to;
  if (!inside) return null;
  const left = (to - at + 1440) % 1440 || 1440;
  return new Date(Math.floor(now / 60000) * 60000 + left * 60000).toISOString();
}

/* ---- devices and notifications ---- */

/** config: { schema, owner, kinds: { kind: label }, hidden: what a private preview says,
 *            prefs: { schema, table, col }, extra: more columns kept with each notification,
 *            devicesOnly: write nothing down for someone with no device on } */
export function pushFor({ schema, owner, kinds, hidden, prefs, extra = [], devicesOnly = false }) {
  const SUBS = 'push_subscriptions', NOTES = 'notifications';
  const choosable = Object.keys(kinds).filter((k) => k !== 'test');

  async function prefsOf(ids, db) {
    const rows = ids.length ? await db.select(prefs.schema, prefs.table, `select=${owner},${prefs.col}&${owner}=${inList(ids)}`) || [] : [];
    return new Map(rows.map((r) => [r[owner], r[prefs.col] || {}]));
  }

  async function subscribe(id, b, db = DB) {
    const s = b && b.subscription;
    const endpoint = String((s && s.endpoint) || '');
    const p256dh = String((s && s.keys && s.keys.p256dh) || '');
    const auth = String((s && s.keys && s.keys.auth) || '');
    if (!PUSH_HOST.test(endpoint) || endpoint.length > 1000) throw json(400, { error: 'This browser’s push service isn’t one we can send to.' });
    if (!/^[A-Za-z0-9_-]{40,200}$/.test(p256dh) || !/^[A-Za-z0-9_-]{8,100}$/.test(auth)) throw json(400, { error: 'The browser didn’t give a usable subscription. Try again.' });
    // One endpoint belongs to whoever turned it on last on that device.
    await db.remove(schema, SUBS, `endpoint=eq.${encodeURIComponent(endpoint)}`);
    // The address it had before the browser renewed it.
    const old = String((b && b.replaces) || '');
    if (old && old !== endpoint) await db.remove(schema, SUBS, `endpoint=eq.${encodeURIComponent(old)}&${owner}=eq.${id}`);
    await db.insert(schema, SUBS, [{ [owner]: id, endpoint, p256dh, auth, label: clean(b.label || '', 120), failures: 0, created_at: new Date().toISOString() }]);
    return { done: true };
  }

  async function unsubscribe(id, b, db = DB) {
    const endpoint = String((b && b.endpoint) || '');
    if (endpoint) await db.remove(schema, SUBS, `endpoint=eq.${encodeURIComponent(endpoint)}&${owner}=eq.${id}`);
    else if (UUID_RE.test(String((b && b.id) || ''))) await db.remove(schema, SUBS, `id=eq.${b.id}&${owner}=eq.${id}`);
    else throw json(400, { error: 'Choose a device.' });
    return { done: true };
  }

  /** Every device but one (or all of them), when someone signs their other devices out. */
  async function keepOnly(id, endpoint, db = DB) {
    await db.remove(schema, SUBS, `${owner}=eq.${id}${endpoint ? `&endpoint=neq.${encodeURIComponent(endpoint)}` : ''}`);
  }

  async function devices(id, db = DB) {
    const rows = await db.select(schema, SUBS, `select=id,label,created_at,last_sent_at,endpoint&${owner}=eq.${id}&order=created_at.asc`) || [];
    const p = (await prefsOf([id], db)).get(id) || {};
    return {
      devices: rows.map((r) => ({ id: r.id, label: r.label || 'A device', created_at: r.created_at, last_sent_at: r.last_sent_at, endpoint: r.endpoint })),
      kinds: choosable.map((k) => ({ kind: k, label: kinds[k], on: p[k] !== false })),
      quiet: readQuiet(p.quiet) || { on: false, from: '21:00', to: '07:00', tz: '' },
      details: p.details !== false,
      badge: p.badge !== false
    };
  }

  /** Saves only what was sent: { notify: { kind: bool }, quiet: { on, from, to, tz }, details, badge }. */
  async function save(id, b, db = DB) {
    const next = { ...((await prefsOf([id], db)).get(id) || {}) };
    const n = (b && b.notify) || {};
    for (const k of choosable) if (k in n) next[k] = n[k] !== false;
    if (b && 'quiet' in b) {
      const q = readQuiet(b.quiet);
      if (!q) throw json(400, { error: 'Choose when quiet hours start and end.' });
      if (q.on && q.from === q.to) throw json(400, { error: 'Quiet hours need different start and end times.' });
      next.quiet = q;
    }
    if (b && 'details' in b) next.details = b.details !== false;
    if (b && 'badge' in b) next.badge = b.badge !== false;
    await db.insert(prefs.schema, prefs.table, [{ [owner]: id, [prefs.col]: next, updated_at: new Date().toISOString() }], { onConflict: owner });
    return devices(id, db);
  }

  /** An empty push to each device of these people. */
  async function wake(ids, { db, env, fetchImpl }) {
    const out = { pushed: 0, failed: 0 };
    const subs = ids.length ? await db.select(schema, SUBS, `select=id,endpoint,failures&${owner}=${inList(ids)}`) || [] : [];
    if (!subs.length) return out;
    const keys = await vapid(db);
    await Promise.all(subs.map(async (s) => {
      try {
        const res = await fetchImpl(s.endpoint, { method: 'POST', headers: { TTL: '86400', Urgency: 'high', 'Content-Length': '0', Authorization: vapidHeader(s.endpoint, keys, contactOf(env)) } });
        if (res.status === 404 || res.status === 410) { await db.remove(schema, SUBS, `id=eq.${s.id}`); out.failed++; return; }
        if (!res.ok) throw new Error(`push service answered ${res.status}`);
        await db.patch(schema, SUBS, `id=eq.${s.id}`, { last_sent_at: new Date().toISOString(), failures: 0 });
        out.pushed++;
      } catch (e) {
        out.failed++;
        // A device that keeps failing is let go after five tries.
        if ((s.failures || 0) >= 4) await db.remove(schema, SUBS, `id=eq.${s.id}`).catch(() => null);
        else await db.patch(schema, SUBS, `id=eq.${s.id}`, { failures: (s.failures || 0) + 1 }).catch(() => null);
        console.error('push failed', e && e.message);
      }
    }));
    return out;
  }

  /** Tells people something happened: written down for each, and an empty push to their devices. Never throws. */
  async function notify(idsIn, note, { db = DB, env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
    const out = { told: 0, pushed: 0, failed: 0, held: 0 };
    try {
      const { kind, title, body = '', url = '' } = note;
      const ids = [...new Set((idsIn || []).filter((id) => UUID_RE.test(String(id))))];
      if (!ids.length || !kinds[kind]) return out;
      const want = await prefsOf(ids, db);
      let who = ids.filter((id) => kind === 'test' || (want.get(id) || {})[kind] !== false);
      if (devicesOnly && who.length) {
        const on = new Set((await db.select(schema, SUBS, `select=${owner}&${owner}=${inList(who)}`) || []).map((r) => r[owner]));
        who = who.filter((id) => on.has(id));
      }
      if (!who.length) return out;
      const at = new Date(now).toISOString();
      const held = new Map(who.map((id) => [id, kind === 'test' ? null : quietUntil((want.get(id) || {}).quiet, now)]));
      await db.insert(schema, NOTES, who.map((id) => ({
        [owner]: id, kind, title: clean(title, 120), body: clean(body, 300), url: clean(url, 300), created_at: at,
        ready_at: held.get(id) || at, sent_at: held.get(id) ? null : at,
        ...Object.fromEntries(extra.map((k) => [k, note[k] ?? null]))
      })));
      out.told = who.length;
      out.held = who.filter((id) => held.get(id)).length;
      Object.assign(out, await wake(who.filter((id) => !held.get(id)), { db, env, fetchImpl }));
    } catch (e) {
      console.error('notify failed', e && e.message);
    }
    return out;
  }

  /** What a woken device shows: what became ready since it last asked (within a day), oldest first.
   *  With nothing new (two pushes close together), the latest one again: a push has to show something,
   *  and the same one replaces itself quietly. */
  async function nextFor(id, endpoint = '', db = DB, now = Date.now()) {
    const day = new Date(now - 86400000).toISOString();
    const at = new Date(now).toISOString();
    const [sub] = endpoint ? await db.select(schema, SUBS, `select=id,last_shown_at&endpoint=eq.${encodeURIComponent(endpoint)}&${owner}=eq.${id}`) || [] : [];
    const rows = await db.select(schema, NOTES, `select=${['id', 'kind', 'title', 'body', 'url', 'ready_at', 'shown_at', ...extra].join(',')}&${owner}=eq.${id}&ready_at=gte.${encodeURIComponent(day)}&ready_at=lte.${encodeURIComponent(at)}&order=ready_at.asc&limit=100`) || [];
    const fresh = rows.filter((r) => (sub ? Date.parse(r.ready_at) > Date.parse(sub.last_shown_at || 0) : !r.shown_at));
    // Up to the newest it was given, not to now: one being written as the device asks is still new next time.
    if (sub && fresh.length) await db.patch(schema, SUBS, `id=eq.${sub.id}`, { last_shown_at: fresh[fresh.length - 1].ready_at });
    const first = fresh.filter((r) => !r.shown_at).map((r) => r.id);
    if (first.length) await db.patch(schema, NOTES, `id=${inList(first)}`, { shown_at: at });
    const p = (await prefsOf([id], db)).get(id) || {};
    const plain = (r) => (p.details === false && r.kind !== 'test' ? { ...r, title: hidden[r.kind] || 'Something new', body: '' } : r);
    const show = (fresh.length ? fresh : rows.slice(-1)).map(plain);
    if (show.length <= 5) return { notifications: show };
    return { notifications: [{ ...show[0], id: 'more', kind: 'more', title: `${show.length - 4} more while you were away`, body: '', url: '' }, ...show.slice(-4)] };
  }

  /** The last notifications, for the list in Settings. */
  async function recent(id, db = DB, limit = 12) {
    return await db.select(schema, NOTES, `select=${['id', 'kind', 'title', 'body', 'url', 'created_at', ...extra].join(',')}&${owner}=eq.${id}&kind=neq.test&order=created_at.desc&limit=${limit}`) || [];
  }

  /** The timer's part: what waited for quiet hours to end, and what the database itself wrote down (sql/038 ask_tell). */
  async function release({ db = DB, env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
    const at = new Date(now).toISOString();
    const due = await db.select(schema, NOTES, `select=id,kind,${owner}&sent_at=is.null&ready_at=lte.${encodeURIComponent(at)}&order=ready_at.asc&limit=500`) || [];
    if (!due.length) return { released: 0 };
    const want = await prefsOf([...new Set(due.map((r) => r[owner]))], db);
    const go = [], drop = [], later = new Map();
    for (const r of due) {
      const p = want.get(r[owner]) || {};
      const until = quietUntil(p.quiet, now);
      if (p[r.kind] === false) drop.push(r.id);
      else if (until) later.set(until, [...(later.get(until) || []), r.id]);
      else go.push(r);
    }
    // A kind they switched off is kept in their list but never shown as a push.
    if (drop.length) await db.patch(schema, NOTES, `id=${inList(drop)}`, { sent_at: at, shown_at: at });
    for (const [until, ids] of later) await db.patch(schema, NOTES, `id=${inList(ids)}`, { ready_at: until });
    if (!go.length) return { released: 0, held: due.length - drop.length };
    // Claimed first, so two timers never send the same one; ready now, so each device sees it as new.
    const mine = await db.patch(schema, NOTES, `id=${inList(go.map((r) => r.id))}&sent_at=is.null`, { sent_at: at, ready_at: at }) || [];
    return { released: mine.length, ...(await wake([...new Set(mine.map((r) => r[owner]))], { db, env, fetchImpl })) };
  }

  return { subscribe, unsubscribe, keepOnly, devices, save, notify, nextFor, recent, release };
}
