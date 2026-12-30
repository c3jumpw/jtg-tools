import { createHmac, timingSafeEqual } from 'node:crypto';
import { select, insert, patch, remove, json, clean, cleanBlock, rateLimited, UUID_RE } from './core.js';
import { canUseSales, salesLists, salesRecordRow, logOnRecord, KEY_OF } from './sales.js';
import { createRecord, fieldsFromCopy } from './sales-new.js';
import { logStamp } from './mirror.js';
import { askGemini } from './gemini.js';
import { e164, sendText } from './people.js';
import { audit } from './pipeline.js';
import { TOOL } from './auth.js';
import { notify } from './push.js';

/* MKC Core — Inbox (MK, Dec 15, 2026): the MKC CRM's Activity Inbox and Smart
 * Triage. Quo sends every text, call, call summary and voicemail to
 * /api/quo-webhook (signed); each becomes an item, matched to a Sales record
 * by phone. Items group into threads (one line, one outside number).
 *
 * Who sees what (MK): a person sees the lines that are theirs (the Quo line on
 * their profile) or shared with them (inbox_line_people), and anything matched
 * to a record they're assigned to. Super admins see every line.
 *
 *   connectQuo / disconnectQuo / testQuo   super admins: Core's webhook in Quo
 *   verifyQuo(raw, headers, key)           the webhook's signature (Standard Webhooks)
 *   ingest(event)                          one event → an item (or an update to one)
 *   threads(session, filter, q)            the list, newest first
 *   thread(session, key)                   one thread, its record and what can be done
 *   act(session, body)                     log | link | lead | done | archive | unarchive | reply | suggest
 *   settings / lineAccess                  super admins: lines and who else sees each */

const DB = { select, insert, patch, remove };
const QUO = 'https://api.quo.com';
const VERSION = '2026-03-30';
export const EVENTS = ['message.received', 'message.delivered', 'call.completed', 'call.missed', 'call.summary.completed', 'call.voicemail.completed'];
const bad = (error) => json(400, { error });
const isSuper = (session) => session.realRole === 'super_admin' && !session.previewing;
const digits = (s) => String(s || '').replace(/\D/g, '').slice(-10);
const CRM_KINDS = ['crm_leads', 'crm_contacts', 'crm_pipeline', 'crm_accounts'];

function requireInbox(session) {
  if (!canUseSales(session)) throw json(403, { error: 'The Inbox is open to managers and super admins for now.' });
}
function requireSuper(session) {
  if (!isSuper(session)) throw json(403, { error: 'Only super admins connect Quo and choose who sees each line.' });
}
const quoHeaders = (env) => ({ Authorization: env.QUO_API_KEY, 'Content-Type': 'application/json', 'Quo-Api-Version': VERSION });

/* ---------- lines and the webhook ---------- */

/** The Quo account's numbers, kept in core.inbox_lines. */
export async function syncLines(db = DB, env = process.env, fetchImpl = fetch) {
  if (!env.QUO_API_KEY) throw json(503, { error: 'Quo isn’t set up here (no QUO_API_KEY).' });
  const res = await fetchImpl(`${QUO}/v1/phone-numbers`, { headers: { Authorization: env.QUO_API_KEY } });
  if (!res.ok) throw json(502, { error: `Quo didn’t list its numbers (${res.status}).` });
  const data = (await res.json().catch(() => ({}))).data || [];
  const rows = data.map((n) => ({ number: e164(n.number || n.phoneNumber), quo_id: n.id || null, name: clean(n.name || '', 80), active: true, synced_at: new Date().toISOString() })).filter((r) => r.number);
  if (rows.length) await db.insert('core', 'inbox_lines', rows, { onConflict: 'number' });
  return rows;
}

async function settingsRow(db) {
  const [s] = await db.select('core', 'inbox_settings', 'select=*&id=eq.quo') || [];
  return s || null;
}

/** Creates Core's webhook in Quo (replacing an earlier one) and keeps its signing key. */
export async function connectQuo(session, db = DB, env = process.env, fetchImpl = fetch) {
  requireSuper(session);
  if (!env.SITE_URL) throw json(503, { error: 'SITE_URL isn’t set, so Quo wouldn’t know where to send events.' });
  const lines = await syncLines(db, env, fetchImpl);
  const old = await settingsRow(db);
  if (old && old.webhook_id) {
    await fetchImpl(`${QUO}/webhooks/${encodeURIComponent(old.webhook_id)}`, { method: 'DELETE', headers: quoHeaders(env) }).catch(() => null);
  }
  const res = await fetchImpl(`${QUO}/webhooks`, {
    method: 'POST', headers: quoHeaders(env),
    body: JSON.stringify({ url: `${String(env.SITE_URL).replace(/\/$/, '')}/api/quo-webhook`, events: EVENTS, resourceIds: ['*'], label: 'MKC Core Inbox', status: 'enabled' })
  });
  const data = (await res.json().catch(() => ({}))).data || {};
  if (!res.ok || !data.id || !data.key) throw json(502, { error: `Quo didn’t create the webhook (${res.status}).` });
  await db.insert('core', 'inbox_settings', { id: 'quo', webhook_id: String(data.id), signing_key: String(data.key), connected_at: new Date().toISOString(), connected_by: session.personId || null }, { onConflict: 'id' });
  await audit(session, 'inbox.connect', 'quo', { lines: lines.length, events: EVENTS }, db);
  return { connected: true, lines: lines.length };
}

export async function disconnectQuo(session, db = DB, env = process.env, fetchImpl = fetch) {
  requireSuper(session);
  const s = await settingsRow(db);
  if (s && s.webhook_id && env.QUO_API_KEY) await fetchImpl(`${QUO}/webhooks/${encodeURIComponent(s.webhook_id)}`, { method: 'DELETE', headers: quoHeaders(env) }).catch(() => null);
  await db.patch('core', 'inbox_settings', 'id=eq.quo', { webhook_id: null, signing_key: null, connected_at: null });
  await audit(session, 'inbox.disconnect', 'quo', {}, db);
  return { connected: false };
}

/** Asks Quo for a signed sample delivery; it arrives at /api/quo-webhook and only marks "last event". */
export async function testQuo(session, db = DB, env = process.env, fetchImpl = fetch) {
  requireSuper(session);
  const s = await settingsRow(db);
  if (!s || !s.webhook_id) throw bad('Connect Quo first.');
  const res = await fetchImpl(`${QUO}/webhooks/${encodeURIComponent(s.webhook_id)}/events/test`, { method: 'POST', headers: quoHeaders(env), body: JSON.stringify({ eventType: 'message.received' }) });
  if (!res.ok) throw json(502, { error: `Quo didn’t send the test (${res.status}).` });
  return { sent: true };
}

/** Standard Webhooks: HMAC-SHA256 of "{id}.{timestamp}.{raw body}", key = base64 after "whsec_". */
export function verifyQuo(raw, headers, key, nowSec = Math.floor(Date.now() / 1000)) {
  const get = (n) => (typeof headers.get === 'function' ? headers.get(n) : headers[n]) || '';
  const id = get('webhook-id'), ts = get('webhook-timestamp'), sig = get('webhook-signature');
  if (!id || !ts || !sig || !key) return false;
  if (!/^\d+$/.test(ts) || Math.abs(nowSec - Number(ts)) > 300) return false;
  const secret = Buffer.from(String(key).replace(/^whsec_/, ''), 'base64');
  const want = Buffer.from(createHmac('sha256', secret).update(`${id}.${ts}.${raw}`).digest('base64'));
  return String(sig).split(' ').some((part) => {
    const [v, s] = part.split(',');
    if (v !== 'v1' || !s) return false;
    const got = Buffer.from(s);
    return got.length === want.length && timingSafeEqual(got, want);
  });
}

export async function webhookKey(db = DB) {
  const s = await settingsRow(db);
  return s && s.signing_key ? s.signing_key : '';
}

/* ---------- matching ---------- */

/** Records by the last 10 digits of their phone numbers: Map(digits → [{ id, clickup_id, name, kind }]). */
async function phoneIndex(db) {
  const lists = (await salesLists(db)).filter((l) => CRM_KINDS.includes(l.kind));
  if (!lists.length) return new Map();
  const rows = await db.select('core', 'tasks', `select=id,clickup_id,name,custom_fields,list_id,closed&list_id=in.(${lists.map((l) => l.id).join(',')})&gone=eq.false&archived=eq.false&limit=10000`) || [];
  const kindOf = new Map(lists.map((l) => [l.id, l.kind]));
  const idx = new Map();
  for (const r of rows) {
    for (const f of r.custom_fields || []) {
      if (!(f.type === 'phone' || /phone/i.test(f.name)) || typeof f.value !== 'string') continue;
      const d = digits(f.value);
      if (d.length !== 10) continue;
      if (!idx.has(d)) idx.set(d, []);
      const list = idx.get(d);
      if (!list.some((x) => x.id === r.id)) list.push({ id: r.id, clickup_id: r.clickup_id, name: r.name, kind: kindOf.get(r.list_id), closed: r.closed });
    }
  }
  // People before deals and accounts; open before closed.
  const rank = { crm_leads: 0, crm_contacts: 0, crm_pipeline: 1, crm_accounts: 2 };
  for (const l of idx.values()) l.sort((a, b) => (a.closed - b.closed) || (rank[a.kind] - rank[b.kind]));
  return idx;
}

/* ---------- receiving ---------- */

const isPhone = (s) => Boolean(e164(s));
const pick = (x) => (typeof x === 'string' ? x : x && (x.phoneNumber || x.identifier || x.number)) || '';

/** The Core line an event happened on; '' when it isn't one of ours (Quo's test samples, stray numbers). */
async function lineOf(ctx, fallback, db) {
  if (ctx.phoneNumberId) {
    const [l] = await db.select('core', 'inbox_lines', `select=number&quo_id=eq.${encodeURIComponent(ctx.phoneNumberId)}`) || [];
    if (l) return l.number;
  }
  const n = e164(fallback);
  if (!n) return '';
  const [l] = await db.select('core', 'inbox_lines', `select=number&number=eq.${encodeURIComponent(n)}`) || [];
  return l ? l.number : '';
}

/* How Quo says nobody picked up. Its events say 'unanswered', 'abandoned' or 'failed'; its call list says 'missed' or
 * 'no-answer'. A call somebody (or Quo's AI) took is 'answered', 'forwarded', 'ai-handled' or, in the older API,
 * 'completed', which it also uses for a call nobody answered: those have no length. */
const NOT_ANSWERED = ['unanswered', 'missed', 'no-answer', 'abandoned', 'failed'];
/** Whether an incoming call was missed. Only when Quo says so: a status Core doesn't know is a call, not a missed one. */
export const missedCall = (i) => NOT_ANSWERED.includes(i.call_status) || (i.call_status === 'completed' && !i.duration);
/** A call somebody answered alerts nobody (MK, Dec 30, 2026: missed calls only). It still lands in the Inbox. */
const answeredCall = (i) => i.kind === 'call' && !missedCall(i) && ['answered', 'completed'].includes(i.call_status);

const minutes = (s) => (s >= 60 ? `${Math.round(s / 60)} min` : `${s} sec`);

/** One verified Quo event → an inbox item, or an update to one. Sample (test) events only mark the time. */
export async function ingest(event, db = DB) {
  const type = String(event && event.type || '');
  const r = (event && event.data && event.data.resource) || {};
  const ctx = (event && event.data && event.data.context) || {};
  const now = new Date().toISOString();
  await db.patch('core', 'inbox_settings', 'id=eq.quo', { last_event_at: now });
  if (/sample/i.test(String(r.id || r.callId || '')) || /^EV-test/i.test(String(event.id || ''))) return { stored: false, test: true };

  const sender = pick(ctx.senderIdentifier);
  const recipient = pick((ctx.recipientIdentifiers || [])[0]);
  if (type === 'message.received' || type === 'message.delivered') {
    const out = r.direction === 'outgoing' || type === 'message.delivered';
    const contact = e164(out ? recipient : sender);
    const line = await lineOf(ctx, out ? sender : recipient, db);
    if (!contact || !line || !r.id) return { stored: false };
    const media = Array.isArray(r.media) && r.media.length ? ` [${r.media.length} picture${r.media.length > 1 ? 's' : ''}]` : '';
    return store({ quo_id: String(r.id), kind: 'text', direction: out ? 'out' : 'in', line, contact, body: `${String(r.text || '').slice(0, 3900)}${media}`.trim(), occurred_at: r.createdAt || now, state: out ? 'done' : 'new' }, db);
  }
  if (type === 'call.completed') {
    const out = r.direction === 'outgoing';
    const ext = pick(((ctx.participants || {}).external || [])[0]) || (out ? recipient : sender);
    const work = pick(((ctx.participants || {}).workspace || [])[0]) || (out ? sender : recipient);
    const contact = e164(ext);
    const line = await lineOf(ctx, work, db);
    if (!contact || !line || !r.id) return { stored: false };
    const status = clean(r.status || 'unknown', 20);
    const dur = Number.isFinite(Number(r.duration)) ? Number(r.duration) : null;
    const body = `${out ? 'Outgoing' : 'Incoming'} call · ${status}${dur ? ` · ${minutes(dur)}` : ''}${r.hasVoicemail ? ' · voicemail' : ''}`;
    return store({ quo_id: String(r.id), kind: 'call', direction: out ? 'out' : 'in', line, contact, body, call_status: status, duration: dur, occurred_at: r.completedAt || r.createdAt || now, state: out ? 'done' : 'new' }, db);
  }
  if (type === 'call.missed') {
    // Quo's own event for an incoming call nobody answered: who called which line, and when. A voicemail follows by itself.
    const contact = e164(pick(((ctx.participants || {}).external || [])[0]) || sender);
    const line = await lineOf(ctx, pick(((ctx.participants || {}).workspace || [])[0]) || recipient, db);
    if (!contact || !line || !r.id) return { stored: false };
    return store({ quo_id: String(r.id), kind: 'call', direction: 'in', line, contact, body: 'Incoming call · missed', call_status: 'missed', duration: null, occurred_at: r.createdAt || now, state: 'new' }, db);
  }
  if (type === 'call.summary.completed') {
    if (!r.callId || !Array.isArray(r.summary)) return { stored: false };
    const text = [r.summary.join(' '), Array.isArray(r.nextSteps) && r.nextSteps.length ? `Next steps: ${r.nextSteps.join('; ')}` : ''].filter(Boolean).join('\n').slice(0, 3900);
    const rows = await db.patch('core', 'inbox_items', `quo_id=eq.${encodeURIComponent(r.callId)}`, { summary: text }) || [];
    return { stored: rows.length > 0, updated: true };
  }
  if (type === 'call.voicemail.completed') {
    const transcript = clean(r.transcript || '', 3900);
    if (r.callId) {
      const rows = await db.patch('core', 'inbox_items', `quo_id=eq.${encodeURIComponent(r.callId)}`, { kind: 'voicemail', summary: transcript ? `Voicemail: ${transcript}` : 'Voicemail (no transcript yet)', state: 'new' }) || [];
      if (rows.length) { await tellPeople(rows[0], db); return { stored: true, updated: true }; }
    }
    const contact = e164(pick(r.from) || sender);
    const line = await lineOf(ctx, pick(r.to) || recipient, db);
    if (!contact || !line || !r.id) return { stored: false };
    return store({ quo_id: String(r.id), kind: 'voicemail', direction: 'in', line, contact, body: `Voicemail${r.duration ? ` · ${minutes(Number(r.duration))}` : ''}`, summary: transcript ? `Voicemail: ${transcript}` : null, occurred_at: r.createdAt || now, state: 'new' }, db);
  }
  return { stored: false, ignored: type };
}

async function store(item, db) {
  // Quo retries deliveries: an item already here stays as people left it.
  const [have] = await db.select('core', 'inbox_items', `select=id&quo_id=eq.${encodeURIComponent(item.quo_id)}`) || [];
  if (have) return { stored: false, duplicate: true };
  // The same thread may already be linked to a record by a person; keep that link.
  const [prev] = await db.select('core', 'inbox_items', `select=task_id,clickup_id,matched_by&line=eq.${encodeURIComponent(item.line)}&contact=eq.${encodeURIComponent(item.contact)}&clickup_id=not.is.null&order=occurred_at.desc&limit=1`) || [];
  let match = prev ? { task_id: prev.task_id, clickup_id: prev.clickup_id, matched_by: prev.matched_by } : null;
  if (!match) {
    const hit = ((await phoneIndex(db)).get(digits(item.contact)) || [])[0];
    if (hit) match = { task_id: hit.id, clickup_id: hit.clickup_id, matched_by: 'phone' };
  }
  // A text sent with Message (lib/messages.js) is already in the record's history: don't offer to log it twice.
  if (item.kind === 'text' && item.direction === 'out') {
    const since = new Date(Date.parse(item.occurred_at) - 3600_000).toISOString();
    const sent = await db.select('core', 'messages', `select=id,body&channel=eq.text&to_addr=eq.${encodeURIComponent(item.contact)}&status=eq.sent&sent_at=gte.${encodeURIComponent(since)}`) || [];
    if (sent.some((m) => item.body.startsWith(String(m.body).trim().slice(0, 200)))) item.logged_at = new Date().toISOString();
  }
  try { await db.insert('core', 'inbox_items', { ...item, ...(match || {}) }); } catch (e) { if (!/duplicate|23505|409/i.test(String(e && (e.message || e.status)))) throw e; return { stored: false, duplicate: true }; }
  if (item.direction === 'in' && !answeredCall(item)) await tellPeople({ ...item, ...(match || {}) }, db);
  return { stored: true, matched: Boolean(match) };
}

/** A push to whoever this lands with (lib/push.js): the line's owner, people it's shared with, the record's assignees. */
async function tellPeople(item, db) {
  try {
    const ids = new Set();
    for (const p of await db.select('core', 'person_profiles', `select=person_id&quo_line=eq.${encodeURIComponent(item.line)}`) || []) ids.add(p.person_id);
    for (const p of await db.select('core', 'inbox_line_people', `select=person_id&number=eq.${encodeURIComponent(item.line)}`) || []) ids.add(p.person_id);
    let name = '';
    if (item.clickup_id) {
      const [t] = await db.select('core', 'tasks', `select=name,assignees&clickup_id=eq.${encodeURIComponent(item.clickup_id)}`) || [];
      if (t) {
        name = t.name;
        const emails = (t.assignees || []).map((a) => String(a.email || '').toLowerCase()).filter(Boolean);
        if (emails.length) for (const p of await db.select('core', 'people', `select=id,email&email=in.(${emails.map((e) => `"${e.replace(/"/g, '')}"`).join(',')})`) || []) ids.add(p.id);
      }
    }
    if (!ids.size) return;
    // Only people the Inbox is open to (managers and super admins, for now).
    const access = await db.select('core', 'tool_access', `select=person_id,role&tool=eq.frontrow&person_id=in.(${[...ids].join(',')})`) || [];
    const allowed = access.filter((a) => ['manager', 'super_admin'].includes(a.role)).map((a) => a.person_id);
    if (!allowed.length) return;
    const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(item.contact);
    const who = name || (m ? `(${m[1]}) ${m[2]}-${m[3]}` : item.contact);
    const title = item.kind === 'text' ? `Text from ${who}` : item.kind === 'voicemail' ? `Voicemail from ${who}` : `${missedCall(item) ? 'Missed call' : 'Call'} from ${who}`;
    const body = String((item.kind === 'text' ? item.body : item.summary || item.body) || '').replace(/^Voicemail: /, '').slice(0, 200);
    await notify(allowed, { kind: 'inbox', title, body, url: `/#/inbox/new/${threadKey(item.line, item.contact)}` }, { db });
  } catch (e) { console.error('inbox push failed', e && e.message); }
}

/* ---------- who sees what ---------- */

async function myEmails(session, db) {
  const out = new Set([String(session.email || '').toLowerCase()]);
  if (session.personId) {
    const [p] = await db.select('core', 'person_profiles', 'select=personal_email&person_id=eq.' + session.personId) || [];
    if (p && p.personal_email) out.add(String(p.personal_email).toLowerCase());
  }
  return out;
}

/** CRM records assigned to this person (by the assignee's email or name). */
export async function myRecordIds(session, db = DB) {
  const lists = (await salesLists(db)).filter((l) => CRM_KINDS.includes(l.kind) || l.kind === 'crm_tasks');
  if (!lists.length) return new Set();
  const rows = await db.select('core', 'tasks', `select=clickup_id,assignees&list_id=in.(${lists.map((l) => l.id).join(',')})&gone=eq.false&limit=10000`) || [];
  const emails = await myEmails(session, db);
  const name = String(session.fullName || '').toLowerCase();
  return new Set(rows.filter((r) => (r.assignees || []).some((a) => emails.has(String(a.email || '').toLowerCase()) || (name && String(a.name || '').toLowerCase() === name))).map((r) => r.clickup_id));
}

/** null = everything (super admins); else { lines: Set, records: Set }. */
export async function scopeOf(session, db = DB) {
  if (isSuper(session)) return null;
  const lines = new Set();
  if (session.personId) {
    const [p] = await db.select('core', 'person_profiles', `select=quo_line&person_id=eq.${session.personId}`) || [];
    if (p && p.quo_line) lines.add(p.quo_line);
    for (const r of await db.select('core', 'inbox_line_people', `select=number&person_id=eq.${session.personId}`) || []) lines.add(r.number);
  }
  return { lines, records: await myRecordIds(session, db) };
}

const ITEM_COLS = 'id,quo_id,kind,direction,line,contact,body,call_status,duration,summary,occurred_at,task_id,clickup_id,matched_by,state,logged_at';

async function visibleItems(session, db, filter = '') {
  const scope = await scopeOf(session, db);
  const base = `select=${ITEM_COLS}${filter}&order=occurred_at.desc&limit=2000`;
  if (!scope) return await db.select('core', 'inbox_items', base) || [];
  const parts = [];
  if (scope.lines.size) parts.push(...await db.select('core', 'inbox_items', `${base}&line=in.(${[...scope.lines].map(encodeURIComponent).join(',')})`) || []);
  if (scope.records.size) parts.push(...await db.select('core', 'inbox_items', `${base}&clickup_id=in.(${[...scope.records].map(encodeURIComponent).join(',')})`) || []);
  const seen = new Set();
  return parts.filter((i) => (seen.has(i.id) ? false : seen.add(i.id))).sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at)));
}

export const threadKey = (line, contact) => `${digits(line)}-${digits(contact)}`;
const parseKey = (key) => { const m = /^(\d{7,15})-(\d{7,15})$/.exec(String(key || '')); return m ? { line: m[1], contact: m[2] } : null; };

async function recordInfo(ids, db) {
  const want = [...new Set(ids.filter(Boolean))];
  if (!want.length) return new Map();
  const rows = await db.select('core', 'tasks', `select=id,clickup_id,name,list_id&clickup_id=in.(${want.map(encodeURIComponent).join(',')})`) || [];
  const lists = await salesLists(db);
  const kind = new Map(lists.map((l) => [l.id, l.kind]));
  return new Map(rows.map((r) => [r.clickup_id, { id: r.clickup_id, name: r.name, key: KEY_OF[kind.get(r.list_id)] || null }]));
}

/** The Inbox's list: one row per thread. filter: 'new' (needs you), 'all' (not archived), 'archived'. */
export async function threads(session, filter = 'new', q = '', db = DB) {
  requireInbox(session);
  const items = await visibleItems(session, db);
  const lines = new Map((await db.select('core', 'inbox_lines', 'select=number,name') || []).map((l) => [l.number, l.name]));
  const byKey = new Map();
  for (const i of items) {
    const k = threadKey(i.line, i.contact);
    if (!byKey.has(k)) byKey.set(k, { key: k, line: i.line, line_name: lines.get(i.line) || '', contact: i.contact, last: i, items: [], clickup_id: null });
    const t = byKey.get(k);
    t.items.push(i);
    if (!t.clickup_id && i.clickup_id) t.clickup_id = i.clickup_id;
  }
  const recs = await recordInfo([...byKey.values()].map((t) => t.clickup_id), db);
  const needle = clean(q, 80).toLowerCase();
  const out = [];
  for (const t of byKey.values()) {
    const fresh = t.items.filter((i) => i.state === 'new').length;
    const archived = t.items.every((i) => i.state === 'archived');
    if (filter === 'new' && !fresh) continue;
    if (filter === 'archived' ? !archived : archived) continue;
    const record = t.clickup_id ? recs.get(t.clickup_id) || null : null;
    if (needle && ![t.contact, record && record.name, t.last.body].join(' ').toLowerCase().includes(needle)) continue;
    out.push({
      key: t.key, line: t.line, line_name: t.line_name, contact: t.contact, record,
      new_count: fresh, count: t.items.length, unlogged: t.items.filter((i) => !i.logged_at && i.state !== 'archived').length,
      // A voicemail reads better by what was said than by its length.
      last: { kind: t.last.kind, direction: t.last.direction, body: String((t.last.kind === 'voicemail' && t.last.summary) || t.last.body || '').slice(0, 140), at: t.last.occurred_at }
    });
  }
  return { threads: out, filter };
}

/** A record's conversations, newest first: what its page shows (within the person's Inbox access). */
export async function recordConversations(session, clickupId, db = DB) {
  requireInbox(session);
  const id = clean(clickupId, 80);
  if (!id) throw bad('Choose a record.');
  const items = await visibleItems(session, db, `&clickup_id=eq.${encodeURIComponent(id)}`);
  const lines = new Map((await db.select('core', 'inbox_lines', 'select=number,name') || []).map((l) => [l.number, l.name]));
  const byKey = new Map();
  for (const i of items) {
    const k = threadKey(i.line, i.contact);
    if (!byKey.has(k)) byKey.set(k, { key: k, line: i.line, line_name: lines.get(i.line) || '', contact: i.contact, count: 0, new_count: 0, unlogged: 0, last: i });
    const t = byKey.get(k);
    t.count++;
    if (i.state === 'new') t.new_count++;
    if (!i.logged_at && i.state !== 'archived') t.unlogged++;
  }
  return {
    conversations: [...byKey.values()].slice(0, 10).map((t) => ({
      key: t.key, line: t.line, line_name: t.line_name, contact: t.contact, count: t.count, new_count: t.new_count, unlogged: t.unlogged,
      last: { kind: t.last.kind, direction: t.last.direction, body: String((t.last.kind === 'voicemail' && t.last.summary) || t.last.body || '').slice(0, 160), at: t.last.occurred_at }
    }))
  };
}

export async function newCount(session, db = DB) {
  if (!canUseSales(session)) return 0;
  return (await visibleItems(session, db, '&state=eq.new')).length;
}

async function threadItems(session, key, db) {
  const k = parseKey(key);
  if (!k) throw bad('Choose a conversation.');
  const all = await visibleItems(session, db);
  const items = all.filter((i) => threadKey(i.line, i.contact) === key).sort((a, b) => String(a.occurred_at).localeCompare(String(b.occurred_at)));
  if (!items.length) throw json(404, { error: 'That conversation isn’t in your Inbox.' });
  return items;
}

/** One thread: its items oldest first, its record, records with the same number, and what can be done. */
export async function thread(session, key, db = DB, env = process.env) {
  requireInbox(session);
  const items = await threadItems(session, key, db);
  const { line, contact } = items[0];
  const linked = items.map((i) => i.clickup_id).find(Boolean) || null;
  const same = ((await phoneIndex(db)).get(digits(contact)) || []).map((r) => r.clickup_id);
  const recs = await recordInfo([linked, ...same], db);
  const [ln] = await db.select('core', 'inbox_lines', `select=name&number=eq.${encodeURIComponent(line)}`) || [];
  const scope = await scopeOf(session, db);
  return {
    key, line, line_name: (ln && ln.name) || '', contact,
    record: linked ? recs.get(linked) || null : null,
    candidates: same.filter((id) => id !== linked).map((id) => recs.get(id)).filter(Boolean),
    can_reply: Boolean(env.QUO_API_KEY && (!scope || scope.lines.has(line))),
    items: items.map((i) => ({ id: i.id, kind: i.kind, direction: i.direction, body: i.body, summary: i.summary, at: i.occurred_at, state: i.state, logged: Boolean(i.logged_at), call_status: i.call_status }))
  };
}

/* ---------- acting on a thread ---------- */

const who = (session) => ({ personId: session.personId || null, fullName: session.fullName, email: session.email });
const signerName = (session) => clean(String(session.fullName || 'MKC Core').replace(/[|—\n]/g, ' '), 60);
const timeOf = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function transcript(items) {
  return items.map((i) => {
    const arrow = i.direction === 'in' ? '←' : '→';
    const extra = i.summary ? `\n   ${i.summary.replace(/\n/g, '\n   ')}` : '';
    return `${arrow} ${timeOf(i.occurred_at)} · ${i.body || i.kind}${extra}`;
  }).join('\n');
}

const counts = (items) => {
  const n = (k) => items.filter((i) => i.kind === k).length;
  return [[n('text'), 'text'], [n('call'), 'call'], [n('voicemail'), 'voicemail']].filter(([c]) => c).map(([c, w]) => `${c} ${w}${c > 1 ? 's' : ''}`).join(', ');
};

async function linkTo(items, clickupId, by, db) {
  const { row } = await salesRecordRow(clickupId, db);
  if (!row) throw json(404, { error: 'That record isn’t in MKC Core.' });
  await db.patch('core', 'inbox_items', `id=in.(${items.map((i) => i.id).join(',')})`, { task_id: row.id, clickup_id: row.clickup_id, matched_by: by });
  return row;
}

export async function act(session, b, db = DB, env = process.env, fetchImpl = fetch) {
  requireInbox(session);
  const op = String(b.op || '');
  const items = await threadItems(session, b.key, db);
  const ids = items.map((i) => i.id);
  const now = new Date().toISOString();
  const handled = { handled_by: session.personId || null, handled_at: now };
  const linked = items.map((i) => i.clickup_id).find(Boolean) || null;

  if (op === 'archive' || op === 'unarchive' || op === 'done') {
    const state = op === 'archive' ? 'archived' : op === 'done' ? 'done' : 'done';
    await db.patch('core', 'inbox_items', `id=in.(${ids.join(',')})${op === 'done' ? '&state=eq.new' : ''}`, { state, ...handled });
    await audit(session, `inbox.${op}`, b.key, { items: ids.length }, db);
    return { done: true, state };
  }

  if (op === 'link') {
    const row = await linkTo(items, String(b.record || ''), 'person', db);
    await audit(session, 'inbox.link', b.key, { record: row.clickup_id }, db);
    return { done: true, record: row.clickup_id };
  }

  if (op === 'log') {
    const target = String(b.record || linked || '');
    if (!target) throw bad('Link this conversation to a record first, or make a new lead from it.');
    const row = await linkTo(items, target, linked === target ? (items.find((i) => i.clickup_id)?.matched_by || 'phone') : 'person', db);
    const todo = items.filter((i) => !i.logged_at && i.state !== 'archived');
    if (!todo.length) throw bad('Everything here is already logged.');
    const summary = cleanBlock(b.summary || '', 2000).trim();
    const head = `[LOG] Inbox: ${counts(todo)} with ${todo[0].contact} — ${signerName(session)} | ${logStamp()}`;
    const text = summary ? `${head}\n\n${summary}\n\n${transcript(todo)}` : `${head}\n\n${transcript(todo)}`;
    const ok = await logOnRecord(who(session), row.clickup_id, text.slice(0, 9000), db);
    if (!ok) throw json(503, { error: 'The record couldn’t be written just now. Try again in a minute.' });
    await db.patch('core', 'inbox_items', `id=in.(${todo.map((i) => i.id).join(',')})`, { logged_at: now, ...handled });
    await db.patch('core', 'inbox_items', `id=in.(${ids.join(',')})&state=eq.new`, { state: 'done', ...handled });
    await audit(session, 'inbox.log', b.key, { record: row.clickup_id, items: todo.length, summary: Boolean(summary) }, db);
    return { done: true, record: row.clickup_id, logged: todo.length };
  }

  if (op === 'lead') {
    const name = clean(b.name, 120);
    if (!name) throw bad('Give the lead a name.');
    const lists = await salesLists(db);
    const leads = lists.find((l) => l.kind === 'crm_leads');
    if (!leads) throw json(409, { error: 'There’s no Leads list in MKC Core.' });
    const fields = await fieldsFromCopy(leads, db);
    const phone = fields.find((f) => f.type === 'phone' && /^phone$/i.test(f.name)) || fields.find((f) => f.type === 'phone');
    const made = await createRecord(session, { key: 'leads', name, description: `From the Inbox: ${items[0].contact}`, fields: phone ? { [phone.id]: items[0].contact } : {} }, db, env);
    const row = await linkTo(items, String(made.id), 'person', db);
    await audit(session, 'inbox.lead', b.key, { record: row.clickup_id }, db);
    return { done: true, record: row.clickup_id, key: 'leads' };
  }

  if (op === 'reply') {
    const text = cleanBlock(b.text || '', 1600).trim();
    if (!text) throw bad('Write the reply first.');
    if (/\[[^\]\n]{2,80}\]/.test(text)) throw bad('Fill in the [bracketed] parts first.');
    const scope = await scopeOf(session, db);
    const { line, contact } = items[0];
    if (scope && !scope.lines.has(line)) throw json(403, { error: 'You can only reply from your own line or one shared with you.' });
    if (rateLimited(`message:${session.email}`, 40, 3600_000)) throw json(429, { error: 'That’s 40 messages in an hour. Try again later.' });
    const failed = await sendText({ from: line, to: contact, content: text }, env, fetchImpl);
    if (failed) throw json(502, { error: `It didn’t go: ${failed}` });
    await db.patch('core', 'inbox_items', `id=in.(${ids.join(',')})&state=eq.new`, { state: 'done', ...handled });
    await audit(session, 'inbox.reply', b.key, { to: contact, from: line }, db);
    return { done: true, sent: true };
  }

  if (op === 'suggest') return suggest(session, items, db, env, fetchImpl);
  throw bad('Unknown action.');
}

/* ---------- AI: Smart Triage, one thread at a time ---------- */

export function parseJson(text) {
  const s = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const a = s.indexOf('{'), z = s.lastIndexOf('}');
  if (a < 0 || z <= a) return null;
  try { return JSON.parse(s.slice(a, z + 1)); } catch { return null; }
}

async function suggest(session, items, db, env, fetchImpl) {
  if (rateLimited(`inbox-ai:${session.email}`, 60, 3600_000)) throw json(429, { error: 'That’s 60 suggestions in an hour. Try again later.' });
  const linked = items.map((i) => i.clickup_id).find(Boolean) || null;
  const same = ((await phoneIndex(db)).get(digits(items[0].contact)) || []).slice(0, 4);
  const recs = await recordInfo([linked, ...same.map((r) => r.clickup_id)], db);
  const options = [...recs.values()];
  const prompt = [
    'You sort a business phone inbox for MKC, a business services agency. Read the conversation and decide what to do with it.',
    'Reply with JSON only: {"business": true|false, "action": "log"|"lead"|"archive", "record": "<one of the record ids below, or null>", "lead_name": "<a name for a new lead, or null>", "summary": "<one or two plain sentences for the record\'s history: who, what they want, any next step>"}.',
    '"log" when it is business and belongs to a record below. "lead" when it is business from someone new. "archive" when it is personal, spam or a one-word reply with nothing to act on.',
    'Never invent names, prices or dates.',
    '',
    `Records with this phone number: ${options.length ? options.map((o) => `${o.id} = ${o.name} (${o.key})`).join('; ') : 'none'}`,
    linked ? `Already linked to: ${linked}` : '',
    '',
    'Conversation, oldest first (← from them, → from us):',
    transcript(items.slice(-25))
  ].join('\n');
  const r = await askGemini(prompt, { env, fetchImpl, maxOutputTokens: 500 });
  if (!r.ok) throw json(r.paused ? 503 : 502, { error: r.message });
  const j = parseJson(r.text) || {};
  const record = options.some((o) => o.id === j.record) ? j.record : (linked || null);
  return {
    business: j.business !== false,
    action: ['log', 'lead', 'archive'].includes(j.action) ? j.action : (record ? 'log' : 'lead'),
    record, record_name: record && recs.get(record) ? recs.get(record).name : null,
    lead_name: clean(j.lead_name || '', 120) || null,
    summary: clean(j.summary || '', 600)
  };
}

/* ---------- settings (super admins) ---------- */

export async function settings(session, db = DB, env = process.env) {
  requireSuper(session);
  const s = await settingsRow(db);
  const lines = await db.select('core', 'inbox_lines', 'select=number,name,quo_id,active&order=number.asc') || [];
  const shared = await db.select('core', 'inbox_line_people', 'select=number,person_id') || [];
  const owners = await db.select('core', 'person_profiles', 'select=person_id,quo_line&quo_line=not.is.null') || [];
  const ids = [...new Set([...owners.map((o) => o.person_id), ...shared.map((x) => x.person_id)])];
  const named = ids.length ? await db.select('core', 'people', `select=id,full_name,email&id=in.(${ids.join(',')})`) || [] : [];
  // The people a line can be shared with: managers and super admins (the Inbox is theirs for now).
  const staff = await db.select('core', 'people', `select=id,full_name,email,active,tool_access!inner(role,tool)&tool_access.tool=eq.${TOOL}&order=full_name.asc`) || [];
  const people = staff.filter((p) => p.active !== false && ['manager', 'super_admin'].includes(((p.tool_access || [])[0] || {}).role)).map((p) => ({ id: p.id, name: p.full_name || p.email }));
  return {
    people,
    names: Object.fromEntries(named.map((p) => [p.id, p.full_name || p.email])),
    quo_key: Boolean(env.QUO_API_KEY),
    connected: Boolean(s && s.webhook_id),
    connected_at: s && s.connected_at, last_event_at: s && s.last_event_at,
    lines: lines.map((l) => ({ ...l, owners: owners.filter((o) => o.quo_line === l.number).map((o) => o.person_id), people: shared.filter((x) => x.number === l.number).map((x) => x.person_id) }))
  };
}

/** Who else sees a line (besides the people whose own line it is). */
export async function lineAccess(session, b, db = DB) {
  requireSuper(session);
  const number = e164(b.number);
  if (!number) throw bad('Choose a line.');
  const [l] = await db.select('core', 'inbox_lines', `select=number&number=eq.${encodeURIComponent(number)}`) || [];
  if (!l) throw json(404, { error: 'That line isn’t in MKC Core. Connect Quo to bring its numbers in.' });
  const want = [...new Set((Array.isArray(b.people) ? b.people : []).filter((x) => UUID_RE.test(String(x))))];
  await db.remove('core', 'inbox_line_people', `number=eq.${encodeURIComponent(number)}`);
  if (want.length) await db.insert('core', 'inbox_line_people', want.map((person_id) => ({ number, person_id })));
  await audit(session, 'inbox.line_people', number, { people: want.length }, db);
  return { done: true };
}
