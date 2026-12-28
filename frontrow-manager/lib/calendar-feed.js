import { createHash, randomBytes } from 'node:crypto';
import { select, insert, patch, json } from './core.js';
import { getAccessRole } from './auth.js';
import { opens, partsFor } from './parts.js';
import { myWork, loadWorkAccess } from './work.js';
import { readiness } from './mywork.js';
import { managerUrl } from './notify.js';

/* MKC Core — My Work in Google, Apple or Outlook Calendar (sql/019).
 *
 * Each person can make one private link. MKC Core shows it once and keeps
 * only its SHA-256 hash; making a new one stops the old one. A calendar app
 * fetches the link (GET /api/calendar?t=…) and gets the person's open My Work
 * items that have a due date (Work items, CRM tasks, leads' and deals' next
 * actions; not Someday), as all-day events on their New York day, each
 * linking back to MKC Core. The person's access is checked on every fetch, so
 * someone removed from MKC Core gets nothing.
 *
 * Anyone with the link can read those titles, so the page says so. Audited
 * (core.calendar_make, core.calendar_stop). */

const DB = { select, insert, patch };
const hashOf = (t) => createHash('sha256').update(String(t)).digest('hex');
const TOKEN_RE = /^cal_[0-9a-f]{40}$/;

/** The address links use: the one the request came to when it's one of MKC's (core. or frontrow-manager.), else MANAGER_URL's. */
export function baseFor(origin, env = process.env) {
  return /^https:\/\/[a-z0-9-]+\.mkcworkspace\.com$/i.test(String(origin || '')) ? String(origin).toLowerCase() : managerUrl(env);
}

async function ready(db) {
  try { await db.select('core', 'calendar_feeds', 'select=id&limit=1'); return true; } catch { return false; }
}
const notReady = () => json(409, { error: 'Calendar links need MKC Core’s sql/019.', code: 'not_ready' });
const live = async (personId, db) => (await db.select('core', 'calendar_feeds', `select=id,token_hint,created_at,last_used_at&person_id=eq.${personId}&revoked_at=is.null&limit=1`) || [])[0] || null;
async function audit(db, session, action, id) {
  try { await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'core', action, entity: 'calendar_feed', entity_id: id, detail: {} }); }
  catch (e) { console.error('calendar audit failed', e && e.message); }
}

/** Whether this person has a live link: { ready, live: { hint, created_at, last_used_at } | null }. */
export async function feedStatus(session, db = DB) {
  if (!session.personId) throw json(403, { error: 'Your MKC Core account isn’t set up yet.' });
  if (!(await ready(db))) return { ready: false, live: null };
  const f = await live(session.personId, db);
  return { ready: true, live: f ? { hint: f.token_hint, created_at: f.created_at, last_used_at: f.last_used_at } : null };
}

/** Makes a new link (stopping the old one). The secret is in this answer only: { url, webcal }. */
export async function makeFeed(session, db = DB, env = process.env, origin = '') {
  if (!session.personId) throw json(403, { error: 'Your MKC Core account isn’t set up yet.' });
  if (!(await ready(db))) throw notReady();
  const now = new Date().toISOString();
  await db.patch('core', 'calendar_feeds', `person_id=eq.${session.personId}&revoked_at=is.null`, { revoked_at: now });
  const token = `cal_${randomBytes(20).toString('hex')}`;
  const [row] = await db.insert('core', 'calendar_feeds', [{ person_id: session.personId, token_hash: hashOf(token), token_hint: token.slice(-4), created_at: now }]) || [];
  await audit(db, session, 'core.calendar_make', row ? row.id : null);
  const url = `${baseFor(origin, env)}/api/calendar?t=${token}`;
  return { url, webcal: url.replace(/^https?:/, 'webcal:'), hint: token.slice(-4) };
}

/** Stops this person's link. */
export async function stopFeed(session, db = DB) {
  if (!session.personId) throw json(403, { error: 'Your MKC Core account isn’t set up yet.' });
  if (!(await ready(db))) throw notReady();
  const f = await live(session.personId, db);
  if (f) {
    await db.patch('core', 'calendar_feeds', `id=eq.${f.id}`, { revoked_at: new Date().toISOString() });
    await audit(db, session, 'core.calendar_stop', f.id);
  }
  return { done: true };
}

/* ---------- the feed ---------- */

/** RFC 5545 text: backslash, semicolon, comma and line breaks escaped. */
export const icsText = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** RFC 5545 folding: lines of at most 75 bytes, continued with a space. */
export function fold(line) {
  const out = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}
const ymd = (day) => day.replace(/-/g, '');
const nextDay = (day) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Where an item opens in MKC Core. */
function linkOf(item, base) {
  if (item.source === 'work') return `${base}/#/work/i/${encodeURIComponent(item.id)}`;
  if (item.record && item.record.key) return `${base}/#/${item.record.key}/${encodeURIComponent(item.record.id)}`;
  return `${base}/#/work`;
}

/** The calendar for some My Work items. */
export function icsFor(items, { base, name = 'MKC Core · My Work', now = new Date() } = {}) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MKC//MKC Core My Work//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(name)}`, 'X-WR-TIMEZONE:America/New_York', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  for (const i of items) {
    if (!i.due_day || !/^\d{4}-\d{2}-\d{2}$/.test(i.due_day) || i.someday) continue;
    const link = linkOf(i, base);
    lines.push('BEGIN:VEVENT', `UID:${i.source}-${i.id}@mkc-core`, `DTSTAMP:${stamp(now)}`,
      `DTSTART;VALUE=DATE:${ymd(i.due_day)}`, `DTEND;VALUE=DATE:${ymd(nextDay(i.due_day))}`,
      `SUMMARY:${icsText(i.title)}`, `DESCRIPTION:${icsText(`${i.where}${i.status ? ` · ${i.status}` : ''}\n${link}`)}`,
      `URL:${link}`, 'TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

/** GET /api/calendar?t=…: the calendar text, or null when the link doesn't work (any reason: no difference shown). */
export async function feedFor(token, db = DB, env = process.env, origin = '') {
  if (!TOKEN_RE.test(String(token || '')) || !(await ready(db))) return null;
  const [f] = await db.select('core', 'calendar_feeds', `select=id,person_id,last_used_at&token_hash=eq.${hashOf(token)}&revoked_at=is.null`) || [];
  if (!f) return null;
  const [p] = await db.select('core', 'people', `select=id,email,full_name,active&id=eq.${f.person_id}`) || [];
  if (!p || p.active === false) return null;
  const role = await getAccessRole(p.email);
  if (!role) return null;
  // The person's own view of My Work: their role, their switches and their Work spaces, as when they sign in.
  const parts = await partsFor(p.id, role, db);
  if (!opens({ parts }, 'tasks')) return null;
  const session = await loadWorkAccess({ parts, email: p.email, personId: p.id, role, fullName: p.full_name || p.email, realRole: role, previewing: false }, db);
  const r = await readiness(db);
  const { items } = await myWork(session, db, { someday: r.someday });
  // At most once an hour, so a calendar's polling doesn't write all day.
  if (!f.last_used_at || Date.now() - Date.parse(f.last_used_at) > 3600_000) {
    try { await db.patch('core', 'calendar_feeds', `id=eq.${f.id}`, { last_used_at: new Date().toISOString() }); } catch { /* not worth failing the feed */ }
  }
  return icsFor(items, { base: baseFor(origin, env) });
}
