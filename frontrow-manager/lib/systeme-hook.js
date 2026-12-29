/* MKC Core — what Systeme.io tells us (sql/061_core_systeme_back.sql).
 *
 * MKC Core sends people to Systeme.io (lib/systeme.js). This is the way back:
 *
 *   openDoor / shutDoor       Admin Console → Set Up: Connect and Disconnect
 *   accept(request)           api/systeme-webhook.js: check it, keep it once
 *   work(id)                  what one delivery means, by the rules below
 *   workLeft()                the timer: whatever was left undone
 *
 * What Systeme.io sends, checked Dec 29, 2026 against an open-source connector
 * that was tried on live accounts (activepieces, pull request 15979), because
 * its own developer pages can't be read from here:
 *   - POST /webhooks { name, url, secret, subscriptions: [{ event, schemaVersion }] },
 *     GET /webhooks, DELETE /webhooks/<id>, with the account's own API key;
 *   - X-Webhook-Event says what happened. A sale and its cancellation look the
 *     same otherwise. X-Webhook-Message-Id is the same on every retry;
 *   - X-Webhook-Signature: HMAC-SHA256 of the body with our secret, in hex. The
 *     headers aren't covered by it;
 *   - an opt-in names no funnel, only the page it came from (contact.sourceURL).
 *     A sale names its funnel (funnelStep.funnel).
 *
 * The rules (MK, Dec 29, 2026):
 *   - whose event it is comes from the address, never from the body;
 *   - the brand comes from core.funnels. An unknown funnel waits for a super
 *     admin to say; nothing is guessed;
 *   - only an opt-in is a sign-up. A tag counts when it is a funnel's own
 *     sign-up tag and the person isn't there yet. MKC Core's own tags and
 *     UnyBase's (unybase-) are never read as news;
 *   - an older event never undoes a newer one; a cancellation waits for its sale;
 *   - an opt-in records a yes for that brand only, and never replaces a no;
 *   - what looks like a form robot is kept aside, not counted, with no consent;
 *   - the main account shows UnyBase's sales and acts on none of them;
 *   - no lead, contact or deal is made, ClickUp isn't written to, and no
 *     customer gets anything.
 *
 * What a delivery says is data: it is cleaned, cut to size and shown as text. */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { select, insert, patch, remove, rpc, json, clean, UUID_RE } from './core.js';
import { SYSTEME_ACCOUNTS, systemeKey } from './systeme.js';
import { consentSlug, isBrand, ownTag } from './forms-catalog.js';
import { consentFor } from './brand-mail.js';
import { selectAll } from './paging.js';
import { blockedBy, countHit, looksLikeSpam, nameless, CROWD } from './spam.js';

const DB = { select, insert, patch, remove, rpc };
const DAY = 864e5;
const bad = (error, status = 400) => json(status, { error });
const enc = encodeURIComponent;
const iso = (t) => new Date(t).toISOString();
const sha = (s) => createHash('sha256').update(s).digest('hex');
export const MAX_BODY = 256 * 1024;

/** The accounts that may be connected: ours, and only these. MAIN sells UnyBase; nothing is ever sent to it. */
export const OURS = Object.assign(Object.create(null), SYSTEME_ACCOUNTS, { MAIN: { name: 'Unywebs, the main account', vars: ['SYSTEME_API_KEY_MAIN'] } });
/** What we ask to hear about, each with the version of its shape. */
export const SUBSCRIPTIONS = [['CONTACT_CREATED', 1], ['CONTACT_TAG_ADDED', 1], ['CONTACT_TAG_REMOVED', 1], ['CONTACT_OPT_IN', 1], ['SALE_NEW', 2], ['SALE_CANCELED', 2]].map(([event, schemaVersion]) => ({ event, schemaVersion }));
const API = 'https://api.systeme.io/api';

/* ---------- connecting ---------- */

export async function hooks(db = DB) {
  return await db.select('core', 'systeme_hooks', 'select=workspace,webhook_id,door,how,signed,connected_at,disconnected_at,last_event_at,checked_at,check_note,funnels') || [];
}

/** How each account stands, for Set Up. Never the address or the secret. */
export async function hookRows(env = process.env, db = DB) {
  let rows = null;
  try { rows = await hooks(db); } catch (e) { if (!notThere(e)) throw e; }
  return Object.entries(OURS).map(([id, a]) => {
    const h = rows && rows.find((x) => x.workspace === id);
    const on = Boolean(h && !h.disconnected_at);
    return { id, name: a.name, ready: Boolean(rows), key: Boolean(systemeKey(id, env, OURS)), variable: a.vars[0], on, how: on ? h.how : null, signed: on ? h.signed : null, connectedAt: on ? h.connected_at : null, disconnectedAt: h ? h.disconnected_at : null, lastEventAt: h ? h.last_event_at : null, checkedAt: on ? h.checked_at : null, checkNote: on ? h.check_note : '' };
  });
}
export const notThere = (e) => e && (e.status === 404 || /PGRST20[2345]|42P01|42883|does not exist/.test(String(e.body || e.message || '')));

const addressOf = (id, knock, env) => `${(env.SITE_URL || 'https://core.mkcworkspace.com').replace(/\/$/, '')}/api/systeme-webhook?w=${id}&k=${knock}`;

async function talk(method, path, key, body, fetchImpl) {
  try {
    const res = await fetchImpl(API + path, { method, headers: { 'X-API-Key': key, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { ok: res.ok, status: res.status, data };
  } catch { return { ok: false, status: 0, data: null }; }
}
const saidOf = (r) => clean(String((r.data && ((r.data.violations || []).map((v) => v && v.message).filter(Boolean).join('; ') || r.data.detail || r.data.message)) || ''), 160);

/**
 * Connects one of our accounts. By its API key, Core makes the webhook itself. By hand (byHand), the answer
 * carries the address and the secret, this once, to paste in Systeme.io.
 */
export async function openDoor(session, id, { byHand = false, env = process.env, db = DB, fetchImpl = fetch } = {}) {
  const a = OURS[id];
  if (!a) throw bad('Only MKC’s own Systeme.io accounts can be connected.', 403);
  const key = systemeKey(id, env, OURS);
  if (!byHand && !key) throw bad(`${a.vars[0]} isn’t set on MKC Core. Set it in Vercel, or connect by hand.`, 409);
  let made;
  try { made = await db.rpc('core', 'systeme_hook_open', { p_workspace: id, p_by: session.personId || null, p_how: byHand ? 'hand' : 'api' }); } catch (e) {
    if (/connected already/.test(String((e && (e.body || e.message)) || ''))) throw bad(`${a.name} is connected already. Disconnect it first.`, 409);
    if (notThere(e)) throw bad('This switches on once the database change (sql/061) is applied.', 409);
    throw e;
  }
  const url = addressOf(id, made.knock, env);
  if (byHand) { await audit(db, session, 'systeme.connect', id, { how: 'hand' }); return { byHand: { url, secret: made.secret } }; }
  const shut = () => db.rpc('core', 'systeme_hook_close', { p_workspace: id }).catch((e) => console.error('systeme door not shut', id, e && e.message));
  const r = await talk('POST', '/webhooks', key, { name: 'MKC Core', url, secret: made.secret, subscriptions: SUBSCRIPTIONS }, fetchImpl);
  const hookId = r.ok && r.data && r.data.id != null ? clean(String(r.data.id), 80) : '';
  if (!hookId) {
    await shut();
    const said = saidOf(r);
    throw bad(r.status === 0 ? 'Systeme.io isn’t answering. Try again in a minute.'
      : [401, 403].includes(r.status) ? `Systeme.io doesn’t accept that key for this. Check that it was made inside ${a.name}, or connect by hand.`
        : /already used/i.test(said) ? 'Systeme.io already has a webhook named MKC Core. Remove it there (Settings, Webhooks), then connect again.'
          : `Systeme.io answered ${r.status}${said ? `: ${said}` : ''}. You can connect by hand instead.`, 409);
  }
  try { await db.patch('core', 'systeme_hooks', `workspace=eq.${id}`, { webhook_id: hookId }); } catch (e) {
    // Without its number it could never be removed from here: undo both sides.
    await talk('DELETE', `/webhooks/${enc(hookId)}`, key, null, fetchImpl);
    await shut();
    throw e;
  }
  await audit(db, session, 'systeme.connect', id, { how: 'api' });
  return { connected: true };
}

/** Shuts the door first, then takes the webhook away in Systeme.io. What came in before stays. */
export async function shutDoor(session, id, { env = process.env, db = DB, fetchImpl = fetch } = {}) {
  if (!OURS[id]) throw bad('Choose an account.');
  const h = (await hooks(db)).find((x) => x.workspace === id && !x.disconnected_at);
  if (!h) return { disconnected: true, left: false };
  await db.rpc('core', 'systeme_hook_close', { p_workspace: id });
  await audit(db, session, 'systeme.disconnect', id, {});
  const key = systemeKey(id, env, OURS);
  const r = h.webhook_id && key ? await talk('DELETE', `/webhooks/${enc(h.webhook_id)}`, key, null, fetchImpl) : null;
  // left: the webhook is still listed in Systeme.io, and is refused here from now on.
  return { disconnected: true, left: !(r && (r.ok || r.status === 404)) };
}

async function audit(db, session, action, id, detail) {
  try { await db.insert('core', 'audit_log', [{ actor_person_id: (session && session.personId) || null, tool: 'core', action, entity: 'systeme', entity_id: String(id), detail }]); } catch (e) { console.error('audit failed', e && e.message); }
}

/* ---------- the door ---------- */

const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

/** JSON as PHP writes it: Systeme.io may sign the body in that spelling. The words are the same either way. */
const phpJson = (v) => JSON.stringify(v).replace(/\//g, '\\/').replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
export function signedBy(raw, signature, secret) {
  const given = String(signature || '').trim().toLowerCase().replace(/^sha256=/, '');
  if (!secret || !/^[0-9a-f]{64}$/.test(given)) return false;
  const mac = (s) => createHmac('sha256', secret).update(s, 'utf8').digest('hex');
  if (same(mac(raw), given)) return true;
  try { return same(mac(phpJson(JSON.parse(raw))), given); } catch { return false; }
}

const get = (o, ...path) => path.reduce((x, k) => (x && typeof x === 'object' && !Array.isArray(x) ? x[k] ?? x[k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)] : undefined), o);
// Cut to size without leaving half a character behind: the database refuses those.
const whole = (s) => s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
const text = (v, max = 200) => whole(clean(v == null || typeof v === 'object' ? '' : String(v), max)).replace(/\s+/g, ' ');
const NAMES = { 'contact.created': 'created', 'contact.tag.added': 'tag', 'contact.tag.removed': 'tag-removed', 'contact.opt.in': 'opt-in', 'contact.optin': 'opt-in', 'contact.optin.completed': 'opt-in', 'sale.new': 'sale', 'new.sale': 'sale', 'customer.sale.completed': 'sale', 'sale.canceled': 'canceled', 'sale.cancelled': 'canceled', 'customer.sale.canceled': 'canceled' };
/** What happened, from the header, or the body's own type. Never from its shape: a sale and its cancellation look alike. */
export function kindOf(header, body) {
  const said = header || (body && typeof body.type === 'string' ? body.type : '');
  return NAMES[String(said).trim().toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '')] || 'other';
}

/** A page's address as it's compared: no https://, no www., nothing after ? or #, no / at the end. */
export function pageKey(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return '';
    return `${u.hostname.toLowerCase().replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}`.slice(0, 300);
  } catch { return ''; }
}

const EMAIL = /^[^\s@<>"(),\\]+@[^\s@<>"(),\\]+\.[a-z]{2,}$/;
/** An address as it's kept: lower case, or '' when it isn't one. */
export const emailOf = (v) => { const e = text(v, 200).toLowerCase(); return EMAIL.test(e) ? e : ''; };
/** A delivery's facts, from any of the shapes seen. */
export function factsOf(body) {
  const b = body && typeof body === 'object' ? body : {};
  const outer = b.data && typeof b.data === 'object' ? b.data : b;
  const c = get(outer, 'contact', 'contact') || get(outer, 'contact') || {};
  const s = get(outer, 'sale') || outer;
  const raw = c.fields;
  const field = (slug) => text(Array.isArray(raw) ? (raw.find((f) => f && f.slug === slug) || {}).value : raw && typeof raw === 'object' ? raw[slug] : '');
  const plan = get(s, 'pricePlan') || get(s, 'offerPricePlan') || {};
  const goods = (get(s, 'orderItem', 'resources') || []);
  const made = (Array.isArray(goods) ? goods : []).flatMap((g) => ['course', 'courseBundle', 'physicalProduct', 'digitalProduct', 'community'].map((k) => text(get(g, k, 'name')))).filter(Boolean);
  const money = Number(plan.amount), whole = get(s, 'order', 'totalPrice');
  const at = Date.parse(get(s, 'order', 'createdAt') || '');
  return {
    email: emailOf(c.email || get(s, 'customer', 'email')), first: field('first_name'), last: field('surname') || field('last_name'), phone: field('phone_number'),
    page: pageKey(c.sourceURL || c.source_url), tag: text(get(outer, 'tag', 'name'), 120), tags: (Array.isArray(c.tags) ? c.tags : []).map((t) => text(t && t.name, 120)).filter(Boolean),
    registeredAt: Date.parse(c.registeredAt || '') || 0,
    order: text(get(s, 'order', 'id'), 60), item: text(get(s, 'orderItem', 'id'), 60) || '1',
    funnelId: /^[0-9]{1,18}$/.test(text(get(s, 'funnelStep', 'funnel', 'id'))) ? text(get(s, 'funnelStep', 'funnel', 'id')) : '', funnelName: text(get(s, 'funnelStep', 'funnel', 'name')),
    product: text([...new Set([plan.name || plan.innerName, ...made].map((x) => text(x)).filter(Boolean))].join(', '), 300), once: !/^(subscription|installment|recurring)/i.test(String(plan.type || 'one_shot')) && !plan.recurringOptions,
    amount: Number.isSafeInteger(money) && money >= 0 ? money : null, total: Number.isSafeInteger(whole) && whole >= 0 ? whole : null, currency: /^[a-z]{3}$/i.test(String(plan.currency || '')) ? String(plan.currency).toUpperCase() : null,
    orderedAt: at || 0
  };
}

async function readCapped(request) {
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return null;
  const raw = await request.text();
  return Buffer.byteLength(raw) > MAX_BODY ? null : raw;
}

/** One call from Systeme.io → { status, body, id? }. It is kept before anything else is done with it. */
export async function accept(request, { db = DB, now = Date.now() } = {}) {
  const q = new URL(request.url).searchParams;
  const id = String(q.get('w') || ''), knock = String(q.get('k') || '');
  const no = { status: 401, body: { error: 'Unauthorized.' } };
  if (!OURS[id] || !/^[0-9a-f]{64}$/.test(knock)) return no;
  const [h] = await db.select('core', 'systeme_hooks', `select=workspace,door,signed,disconnected_at&workspace=eq.${id}`) || [];
  if (!h || h.disconnected_at || !h.door || !same(sha(knock), h.door)) return no;
  const raw = await readCapped(request);
  if (raw === null) return { status: 413, body: { error: 'Too large.' } };
  const signature = request.headers.get('x-webhook-signature');
  // Systeme.io signs what it sends. Until the first signed one is seen the address alone vouches for it; after that, no signature is a no.
  if (signature || h.signed) {
    if (!signedBy(raw, signature, await db.rpc('core', 'systeme_hook_secret', { p_workspace: id }))) return no;
  }
  let body = null, readable = true;
  try { body = JSON.parse(raw); } catch { readable = false; }
  const own = text(request.headers.get('x-webhook-message-id'), 120).replace(/[^\w.:-]/g, '');
  const said = Date.parse(request.headers.get('x-webhook-event-timestamp') || '');
  const f = readable ? factsOf(body) : null;
  const kind = readable ? kindOf(request.headers.get('x-webhook-event'), body) : 'other';
  const row = {
    workspace: id, kind, message_key: own ? `id:${own}` : `sha:${sha(`${id}\n${raw}`)}`, received_at: iso(now),
    // When it happened: what Systeme.io says, unless that's in the future. A retry can come days later.
    happened_at: iso(said && said <= now + 5 * 60000 ? said : f && f.orderedAt && kind === 'sale' && f.orderedAt <= now ? f.orderedAt : now),
    status: 'new', reason: '', order_ref: f && f.order ? f.order : null, tries: 0, body: raw.replaceAll('\0', '')
  };
  let kept;
  try { [kept] = await db.insert('core', 'systeme_events', [row]); } catch (e) {
    if (e && (e.status === 409 || /23505|duplicate key/.test(String(e.body || e.message || '')))) return { status: 200, body: { ok: true, again: true } };
    throw e; // not kept: the route answers 500 and Systeme.io tries again
  }
  try { await db.patch('core', 'systeme_hooks', `workspace=eq.${id}`, { last_event_at: iso(now), ...(signature && !h.signed ? { signed: true } : {}) }); } catch (e) { console.error('systeme hook not marked', e && e.message); }
  return { status: 200, body: { ok: true }, id: kept.id };
}

/* ---------- what it means ---------- */

const COLS = 'id,workspace,kind,happened_at,received_at,status,place,order_ref,tries,body';
const settle = (db, id, status, extra = {}) => db.patch('core', 'systeme_events', `id=eq.${id}`, { status, lease_until: null, done_at: ['done', 'noted', 'aside'].includes(status) ? iso(Date.now()) : null, reason: '', ...extra });

/** Works on one delivery. as: the funnel a super admin named for a sign-up whose page Systeme.io left out. Safe to run twice: nothing is counted again. Never throws; what fails is tried again by the timer. */
export async function work(id, { db = DB, now = Date.now(), as = null } = {}) {
  if (!UUID_RE.test(String(id))) return null;
  const [ev] = await db.select('core', 'systeme_events', `select=${COLS}&id=eq.${id}`) || [];
  if (!ev || ['done', 'noted', 'aside'].includes(ev.status)) return ev ? ev.status : null;
  try {
    const out = await meaning(ev, { db, now, as });
    await settle(db, ev.id, out.status, { reason: clean(out.reason || '', 300), place: out.place || null, place_name: out.placeName || null });
    return out.status;
  } catch (e) {
    console.error('systeme event failed', ev.id, e && e.message);
    const tries = (ev.tries || 0) + 1;
    try { await settle(db, ev.id, 'failed', { tries, lease_until: iso(now + Math.min(2 ** tries, 240) * 60000), reason: 'MKC Core couldn’t work on it. It tries again by itself.' }); } catch (x) { console.error('systeme event not marked', x && x.message); }
    return 'failed';
  }
}

async function meaning(ev, { db, now, as }) {
  if (ev.body == null) return { status: 'aside', reason: 'Its details were cleared after 90 days.' };
  let body;
  try { body = JSON.parse(ev.body); } catch { return { status: 'aside', reason: 'It isn’t in a form MKC Core can read.' }; }
  const f = factsOf(body), at = Date.parse(ev.happened_at), w = ev.workspace;
  if (ev.kind === 'created') return { status: 'noted', reason: 'A new contact. Only a sign-up counts.' };
  if (ev.kind === 'tag-removed') return { status: 'noted' };
  if (ev.kind === 'other') return { status: 'aside', reason: 'Systeme.io didn’t say what kind of event this is.' };
  if (ev.kind === 'sale' || ev.kind === 'canceled') return saleEvent(ev, f, at, { db });
  if (w === 'MAIN') return { status: 'noted', reason: 'The main account: only UnyBase’s sales are shown.' };
  if (!f.email) return { status: 'aside', reason: 'There’s no email address in it.' };
  const list = await funnelsOf(w, db);
  if (ev.kind === 'tag') {
    if (ownTag(f.tag) || /^unybase-/i.test(f.tag)) return { status: 'noted', reason: 'A tag our own apps write.' };
    const hit = list.find((x) => x.sign_up_tag && x.sign_up_tag.toLowerCase() === f.tag.toLowerCase());
    if (!hit) return { status: 'noted', reason: 'Not a funnel’s sign-up tag.' };
    if (!isBrand(hit.brand)) return { status: 'question', place: `funnel:${hit.id}`, placeName: hit.name };
    return signUp({ f, at, funnel: hit, via: 'tag', eventId: ev.id }, { db, now });
  }
  const hit = f.page ? list.find((x) => [x.page_address, ...(x.pages || [])].some((p) => p && pageKey(p) === f.page)) : as ? list.find((x) => x.id === as) : null;
  if (!hit) return { status: 'question', place: f.page ? `page:${f.page}` : 'page:', placeName: f.page || 'A page Systeme.io didn’t name' };
  if (!isBrand(hit.brand)) return { status: 'question', place: `funnel:${hit.id}`, placeName: hit.name };
  return signUp({ f, at, funnel: hit, via: 'opt-in', eventId: ev.id }, { db, now });
}

export const funnelsOf = async (workspace, db = DB) => await db.select('core', 'funnels', `select=id,name,brand,workspace,systeme_funnel_id,sign_up_tag,page_address,pages,state&workspace=eq.${workspace}&order=created_at.asc`) || [];

/** Reads a row, changes it and writes it back only if nobody else did meanwhile. make(row or null) → the changes, or null for none. */
async function change(table, key, make, db) {
  const filter = Object.entries(key).map(([k, v]) => `${k}=eq.${enc(v)}`).join('&');
  for (let n = 0; n < 6; n++) {
    const [row] = await db.select('core', table, `select=*&${filter}`) || [];
    const next = await make(row || null);
    if (!next) return row || null;
    if (!row) {
      try { const [made] = await db.insert('core', table, [{ ...key, version: 1, ...next }]); return made; } catch (e) {
        if (e && (e.status === 409 || /23505|duplicate key/.test(String(e.body || e.message || '')))) continue;
        throw e;
      }
    }
    const [done] = await db.patch('core', table, `id=eq.${row.id}&version=eq.${row.version}`, { ...next, version: row.version + 1, updated_at: iso(Date.now()) }) || [];
    if (done) return done;
  }
  throw new Error(`core.${table} kept changing`);
}

/** Why a sign-up looks like a form robot's, or ''. When a crowd shows itself, the ones before it are set aside too. */
async function suspicion(f, funnel, at, db) {
  const b = await blockedBy([f.email], f.phone ? [f.phone] : [], db);
  if (b) { await countHit(b, db); return { why: 'From an address marked as spam before', bare: false }; }
  const facts = { name: [f.first, f.last].filter(Boolean).join(' '), first: f.first, last: f.last, emails: [f.email], phones: f.phone ? [f.phone] : [] };
  const bare = nameless(facts);
  let crowd = 0;
  if (bare) {
    const rows = await db.select('core', 'funnel_signups', `select=id,email,brand,status,nameless&funnel_id=eq.${funnel.id}&latest_at=gte.${enc(iso(at - DAY))}&latest_at=lte.${enc(iso(at + 36e5))}&limit=1000`) || [];
    const day = rows.filter((r) => r.email !== f.email), others = day.filter((r) => r.nameless);
    // On a good day many real people leave only a first name too. A crowd of robots is most of who came.
    crowd = (others.length + 1) * 2 >= day.length + 1 ? others.length + 1 : 0;
    if (crowd >= CROWD) for (const r of others.filter((x) => x.status === 'active')) await setAside(r, `One of ${crowd} sign-ups from the same form that day, with a name that isn’t in its address`, db);
  }
  return { why: looksLikeSpam(facts, crowd), bare };
}
/** A yes this door recorded, told apart from one a person did. */
const HOW = 'Signed up on ';
async function setAside(row, why, db) {
  await change('funnel_signups', { email: row.email, brand: row.brand }, (r) => (r && r.status === 'active' ? { status: 'suspect', why } : null), db);
  await db.remove('core', 'email_consents', `email=eq.${enc(row.email)}&brand=eq.${consentSlug(row.brand)}&state=eq.yes&recorded_by=is.null&how=ilike.${enc(`${HOW}%`)}`);
}

const nyDay = (t) => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' });
/** Records the yes an opt-in gives, for this brand only. A no, or a yes from before, stays as it is, whoever gets there first. */
async function sayYes(email, funnel, at, db) {
  try {
    await db.insert('core', 'email_consents', [{ email, brand: consentSlug(funnel.brand), state: 'yes', how: clean(`${HOW}${funnel.name}, ${nyDay(at)}`, 200), recorded_by: null, recorded_at: iso(at) }]);
  } catch (e) { if (!(e && (e.status === 409 || /23505|duplicate key/.test(String(e.body || e.message || ''))))) throw e; }
  return consentFor(email, consentSlug(funnel.brand), db);
}

/**
 * One sign-up: via an opt-in, a funnel's own tag, or the nightly check. One row per email and brand;
 * the same delivery is counted once however often it is worked on.
 */
export async function signUp({ f, at, funnel, via, eventId, person: known }, { db = DB } = {}) {
  const key = { email: f.email, brand: funnel.brand };
  const [was] = await db.select('core', 'funnel_signups', `select=id,status,funnels,via&email=eq.${enc(f.email)}&brand=eq.${funnel.brand}`) || [];
  if (via !== 'opt-in' && was && (was.funnels || {})[funnel.id]) return { status: 'done', reason: 'They were signed up already.' };
  const odd = was && was.status !== 'suspect' ? { why: '', bare: false } : await suspicion(f, funnel, at, db);
  const slug = consentSlug(funnel.brand);
  let consent = { state: 'none', at: null };
  if (!odd.why) {
    consent = await consentFor(f.email, slug, db);
    if (via === 'opt-in' && consent.state === 'none' && !(was && was.status === 'suspect')) consent = await sayYes(f.email, funnel, at, db);
  }
  const person = was ? undefined : known !== undefined ? known : await personFor(f.email, db);
  const row = await change('funnel_signups', key, (r) => {
    const counted = (r && r.counted) || [];
    if (eventId && counted.includes(eventId)) return null;
    const through = { ...((r && r.funnels) || {}) }, t = through[funnel.id];
    const lo = (a, b) => (a && Date.parse(a) < b ? a : iso(b)), hi = (a, b) => (a && Date.parse(a) > b ? a : iso(b));
    through[funnel.id] = { first: lo(t && t.first, at), latest: hi(t && t.latest, at) };
    const status = r && r.status === 'suspect' ? 'suspect' : odd.why ? 'suspect' : consent.state === 'no' ? 'unsubscribed' : 'active';
    // They said no, and signed up again after it: a super admin decides. An older sign-up arriving late asks nothing.
    const back = via === 'opt-in' && status === 'unsubscribed' && consent.at && at > Date.parse(consent.at);
    const optIns = via === 'opt-in' ? [...counted, ...(eventId ? [eventId] : [])] : counted;
    return {
      funnel_id: (r && r.funnel_id) || funnel.id, funnels: through, first_at: lo(r && r.first_at, at), latest_at: hi(r && r.latest_at, at),
      counted: optIns.slice(-200), times: Math.max(optIns.length, 1), via: via === 'opt-in' ? 'opt-in' : (r && r.via) || via,
      status, why: status === 'suspect' ? (r && r.why) || odd.why : '', nameless: Boolean((r && r.nameless) || odd.bare),
      ...(back ? { asked_again_at: iso(at) } : {}), ...(person === undefined ? {} : { person_task_id: person })
    };
  }, db);
  if (row.status === 'suspect') return { status: 'done', reason: `Kept aside: ${row.why}` };
  if (!was) await afterSignUp({ signup: row, funnel });
  return { status: 'done', reason: row.status === 'unsubscribed' ? 'They said no to this brand’s email. That stays.' : '' };
}

/**
 * Where a new sign-up enters nurturing, once the CRM lists live in MKC Core. Until then it does nothing,
 * on purpose: no lead, contact or deal is made here, and nothing is written to ClickUp.
 */
export async function afterSignUp({ signup, funnel }) { void signup; void funnel; }

const ORDER = ['crm_leads', 'crm_contacts'];
/** Everyone in MKC Core's own copy of the CRM, by email: a contact before a lead. Read only. */
export async function people(db = DB) {
  const lists = await db.select('core', 'lists', 'select=id,kind&kind=in.(crm_leads,crm_contacts)') || [];
  const out = new Map();
  for (const kind of ORDER) {
    const ids = lists.filter((l) => l.kind === kind).map((l) => l.id);
    if (!ids.length) continue;
    for (const r of await selectAll(db, 'core', 'tasks', `select=id,custom_fields&gone=eq.false&archived=eq.false&trashed_at=is.null&list_id=in.(${ids.join(',')})&order=id.asc`)) {
      for (const x of r.custom_fields || []) if (x && /email/i.test(String(x.name)) && typeof x.value === 'string' && x.value.includes('@')) out.set(x.value.trim().toLowerCase(), r.id);
    }
  }
  return out;
}
/** One person's record, or null. Never stops a sign-up from being kept. */
export async function personFor(email, db = DB) {
  if (!email) return null;
  try { return (await people(db)).get(email) || null; } catch (e) { console.error('person not looked up', e && e.message); return null; }
}

/* ---------- sales ---------- */

/** An order's state from its items. One that was canceled stays canceled, however late its sale is told again. */
export function orderState(items) {
  const all = Object.values(items || {}).filter((i) => i.sold);
  const off = all.filter((i) => i.canceled);
  const status = !off.length ? 'paid' : off.length < all.length ? 'part refunded' : off.every((i) => i.once === false) ? 'canceled' : 'refunded';
  const same1 = new Set(all.map((i) => i.currency).filter(Boolean)).size <= 1;
  return {
    status, product: clean([...new Set(all.map((i) => i.product).filter(Boolean))].join(' + '), 300),
    amount_minor: same1 && all.length && all.every((i) => i.amount != null) ? all.reduce((n, i) => n + i.amount, 0) : null, currency: (all.find((i) => i.currency) || {}).currency || null
  };
}

async function saleEvent(ev, f, at, { db }) {
  const w = ev.workspace;
  if (!f.order) return { status: 'aside', reason: 'There’s no order number in it.' };
  // The main account sells other things too. Only UnyBase's sales are shown, and UnyBase itself acts on them.
  if (w === 'MAIN' && !/unybase/i.test(`${f.product} ${f.funnelName}`)) return { status: 'noted', reason: 'The main account: only UnyBase’s sales are shown.' };
  const key = { workspace: w, order_ref: f.order };
  if (ev.kind === 'canceled') {
    const [sale] = await db.select('core', 'funnel_sales', `select=id&workspace=eq.${w}&order_ref=eq.${enc(f.order)}`) || [];
    if (!sale) return { status: 'waiting', reason: 'Its sale hasn’t arrived yet.' };
    await change('funnel_sales', key, (r) => {
      const items = { ...r.items }, i = items[f.item] || (Object.keys(items).length === 1 ? null : { product: f.product, amount: f.amount, currency: f.currency, once: f.once });
      const name = i ? f.item : Object.keys(items)[0], it = i || items[name];
      if (it.canceled && Date.parse(it.canceled) >= at) return null;
      items[name] = { ...it, canceled: iso(at) };
      return { items, ...orderStatusOnly(items), changed_at: iso(at) };
    }, db);
    return { status: 'done' };
  }
  const list = await funnelsOf(w, db);
  const hit = f.funnelId ? list.find((x) => x.systeme_funnel_id === f.funnelId) : null;
  const person = await personFor(f.email, db);
  await change('funnel_sales', key, (r) => {
    const items = { ...((r && r.items) || {}) }, i = items[f.item];
    if (!(i && i.sold && Date.parse(i.sold) >= at)) items[f.item] = { ...(i || {}), product: f.product, amount: f.amount, currency: f.currency, once: f.once, sold: iso(at) };
    const o = orderState(items), sold = Object.values(items).map((x) => x.sold).filter(Boolean).sort()[0];
    return { ...(r ? {} : { person_task_id: person }), email: f.email || (r && r.email) || null, items, ...o, amount_minor: f.total ?? o.amount_minor, sold_at: sold, systeme_funnel_id: f.funnelId || (r && r.systeme_funnel_id) || null, funnel_id: hit ? hit.id : (r && r.funnel_id) || null };
  }, db);
  // A cancellation that got here first has been waiting for this.
  for (const x of await db.select('core', 'systeme_events', `select=id&workspace=eq.${w}&kind=eq.canceled&status=eq.waiting&order_ref=eq.${enc(f.order)}&order=happened_at.asc`) || []) await work(x.id, { db });
  if (w === 'MAIN' || !f.funnelId || (hit && isBrand(hit.brand))) return { status: 'done' };
  return hit ? { status: 'question', place: `funnel:${hit.id}`, placeName: hit.name } : { status: 'question', place: `sale:${f.funnelId}`, placeName: f.funnelName || `Funnel ${f.funnelId}` };
}
const orderStatusOnly = (items) => ({ status: orderState(items).status });

/* ---------- the timer ---------- */

/** What was left undone: new for over a minute, or failed and due again. Then bodies past 90 days are cleared. */
export async function workLeft({ db = DB, now = Date.now(), max = 200 } = {}) {
  const old = iso(now - 60000);
  const rows = [
    ...await db.select('core', 'systeme_events', `select=id&status=eq.new&received_at=lt.${enc(old)}&order=received_at.asc&limit=${max}`) || [],
    ...await db.select('core', 'systeme_events', `select=id&status=eq.failed&tries=lt.8&lease_until=lt.${enc(iso(now))}&order=received_at.asc&limit=${max}`) || []
  ];
  for (const r of rows) await work(r.id, { db, now });
  return { worked: rows.length, cleared: await clearOld({ db, now }) };
}

/** Raw bodies go after 90 days. A question nobody answered by then can't be worked on any more, and says so. */
export async function clearOld({ db = DB, now = Date.now() } = {}) {
  const cut = enc(iso(now - 90 * DAY));
  const gone = await db.patch('core', 'systeme_events', `body=not.is.null&received_at=lt.${cut}`, { body: null }) || [];
  if (gone.length) await db.patch('core', 'systeme_events', `status=in.(new,question,waiting,failed)&received_at=lt.${cut}`, { status: 'aside', reason: 'Its details were cleared after 90 days.', lease_until: null });
  return gone.length;
}
