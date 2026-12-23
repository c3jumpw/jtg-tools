import { select, insert, patch, remove, rpc, json, UUID_RE } from './core.js';
import { selectIn } from './paging.js';
import { canSeeSpace, loadWorkAccess } from './work.js';
import { googleReady, siteOf, callbackOf, startSignIn, finishSignIn, listCalendars, accessToken, revokeKey, GoogleError } from './google.js';
import { syncAccount } from './calendar-sync.js';

/* MKC Core — a person's Google calendars (sql/042): connecting, which ones take
 * part and how, where new things go, and stopping. The sync itself is
 * lib/calendar-sync.js. Super admins only for now.
 *
 * After Google says yes, every calendar gets a first guess from its name and
 * nothing moves until the person looks it over and presses Start. */

const DB = { select, insert, patch, remove, rpc };
const bad = (error, status = 400) => json(status, { error });
const mayConnect = (s) => Boolean(s && s.personId && s.realRole === 'super_admin' && !s.previewing);
const need = (s) => { if (!mayConnect(s)) throw json(403, { error: 'Google Calendar is open to super admins for now.' }); };
const notApplied = (e) => Boolean(e && (e.status === 404 || e.status === 400) && /PGRST20[0-9]|42P01|42703|does not exist/i.test(String(e.body || e.message || '')));
const canWrite = (c) => ['owner', 'writer'].includes(c.role);

async function account(personId, db) {
  return ((await db.select('core', 'google_accounts', `select=*&person_id=eq.${personId}&revoked_at=is.null&limit=1`)) || [])[0] || null;
}

/* ---------- the first guess ---------- */

/** Labels an event can carry, and the calendar each suggests. */
export const LABELS = [['birthday', 'Birthdays and anniversaries', /birthday|anniversar/i], ['accounting', 'Accounting', /account/i], ['public-event', 'Business events to go to', /business events?|public events?/i]];
const PERSONAL = /personal|family|private/i, WORK = /professional|\bwork\b/i, CRM = /\bcrm\b/i;
const off = (c) => /#(holiday|contacts|weather)@/.test(c.google_id) || c.role === 'freeBusyReader';

/** Modes, spaces and routes for a new account's calendars, from their names. places: { key: space_id } they can see. */
export function guess(cals, { home, places = {} }) {
  const named = cals.some((c) => canWrite(c) && (PERSONAL.test(c.name) || WORK.test(c.name)));
  const spaceOf = (n) => (/\bjtg\b/i.test(n) && places.jtg) || (/\bmco\b|mambay co/i.test(n) && places.mco) || (/\buny\b/i.test(n) && places.uny) || ((CRM.test(n) || /\bsa team\b/i.test(n)) && places.mkc) || home;
  const out = cals.map((c) => {
    const both = canWrite(c) && !off(c) && (PERSONAL.test(c.name) || WORK.test(c.name) || CRM.test(c.name) || LABELS.some(([, , re]) => re.test(c.name)) || (c.is_primary && !named));
    return { ...c, mode: off(c) ? 'off' : both ? 'both' : 'in', space_id: spaceOf(c.name) };
  });
  const pick = (re) => (out.find((c) => c.mode === 'both' && re.test(c.name)) || {}).google_id || null;
  // A label's calendar isn't the personal or professional one, whatever else its name says.
  const main = out.filter((c) => c.mode === 'both' && !LABELS.some(([, , re]) => re.test(c.name)));
  const other = (main.find((c) => WORK.test(c.name)) || main.find((c) => c.is_primary) || main.find((c) => !PERSONAL.test(c.name) && !CRM.test(c.name)) || main[0] || {}).google_id || null;
  const personal = (main.find((c) => PERSONAL.test(c.name)) || {}).google_id || other;
  return { calendars: out, routes: { personal, client: pick(CRM) || other, else: other, ...Object.fromEntries(LABELS.map(([k, , re]) => [`tag:${k}`, pick(re)])) } };
}

/* ---------- connecting ---------- */

const page = (note, extra = {}) => new Response(null, { status: 302, headers: { Location: `/#/profile/settings/calendars${note ? `/${note}` : ''}`, 'Cache-Control': 'no-store', ...extra } });

export async function connect(session, request, { db = DB, env = process.env } = {}) {
  // Google only sends people back to one address, and the sign-in here belongs to it.
  if (new URL(request.url).host !== new URL(siteOf(env)).host && request.headers.get('host') !== new URL(siteOf(env)).host) return new Response(null, { status: 302, headers: { Location: `${siteOf(env)}/#/profile/settings/calendars`, 'Cache-Control': 'no-store' } });
  need(session);
  if (!googleReady(env)) return page('notready');
  const acc = await account(session.personId, db);
  return startSignIn(acc ? acc.email : '', env);
}

/** Back from Google. Always answers the settings page, with one word saying how it went. */
export async function connected(session, request, clear, { db = DB, env = process.env, fetchImpl = fetch } = {}) {
  const cookie = { 'Set-Cookie': clear.cookie };
  if (!mayConnect(session)) return page('notallowed', cookie);
  const u = new URL(request.url);
  const got = await finishSignIn({ code: u.searchParams.get('code'), state: u.searchParams.get('state'), error: u.searchParams.get('error'), cookie: clear.value }, env, fetchImpl);
  if (got.error) return page(got.error, cookie);
  let acc = await account(session.personId, db);
  if (acc && acc.email !== got.email) { await revokeKey(got.key, fetchImpl); return page('other', cookie); }
  const again = Boolean(acc);
  await db.rpc('core', 'google_key_save', { p_person: session.personId, p_email: got.email, p_key: got.key, p_scopes: got.scopes });
  acc = await account(session.personId, db);
  await db.insert('core', 'audit_log', [{ actor_person_id: session.personId, tool: 'calendar', action: again ? 'google.reconnected' : 'google.connected', entity: 'google_account', entity_id: acc.id, detail: { email: got.email } }]).catch(() => null);
  try { await readCalendars(acc, session, got.access, { db, fetchImpl }); } catch (e) { console.error('calendar list failed', e && e.message); return page('list', cookie); }
  return page(again && acc.started_at ? 'back' : 'ok', cookie);
}

/** Reads the account's calendars from Google: new ones get a first guess (a new account's all do), known ones their name and rights. */
async function readCalendars(acc, session, token, { db, fetchImpl }) {
  const list = await listCalendars(token, fetchImpl);
  const have = await db.select('core', 'calendars', `select=*&account_id=eq.${acc.id}`) || [];
  const home = await db.rpc('core', 'calendar_home', { p_person: acc.person_id });
  const { places } = await placesFor(session, db);
  const g = guess(list, { home, places });
  const known = new Map(have.map((c) => [c.google_id, c]));
  const row = (c) => { const k = known.get(c.google_id); return { account_id: acc.id, person_id: acc.person_id, google_id: c.google_id, name: c.name, color: c.color, role: c.role, is_primary: c.is_primary, mode: k ? (k.mode === 'both' && !canWrite(c) ? 'in' : k.mode) : have.length ? 'off' : c.mode, space_id: k ? k.space_id : c.space_id }; };
  const saved = g.calendars.length ? await db.insert('core', 'calendars', g.calendars.map(row), { onConflict: 'account_id,google_id' }) : [];
  // Not on the list any more: nothing to keep in step.
  for (const c of have) if (!list.some((x) => x.google_id === c.google_id)) await db.remove('core', 'calendars', `id=eq.${c.id}`);
  if (!have.length) await saveRoutes(acc.person_id, Object.fromEntries(Object.entries(g.routes).map(([k, id]) => [k, (saved.find((c) => c.google_id === id) || {}).id || null])), home, db);
}

async function placesFor(session, db) {
  await loadWorkAccess(session, db);
  const spaces = ((await db.select('core', 'work_spaces', 'select=*&archived=eq.false&order=sort.asc')) || []).filter((s) => canSeeSpace(session, s));
  const keys = await db.select('core', 'hub_places', 'select=key,space_id') || [];
  return { spaces, places: Object.fromEntries(keys.filter((k) => spaces.some((s) => s.id === k.space_id)).map((k) => [k.key, k.space_id])) };
}

/* Where new things go, as the page names them: personal (their own space), client, else, and tag:<label>. */
const routeKey = (name, home) => (name === 'personal' ? { kind: 'space', key: home } : name.startsWith('tag:') ? { kind: 'tag', key: name.slice(4) } : { kind: name, key: '' });
const ROUTES = ['personal', 'client', 'else', ...LABELS.map(([k]) => `tag:${k}`)];
async function saveRoutes(person, routes, home, db) {
  const rows = [];
  for (const name of ROUTES) {
    if (!(name in routes)) continue;
    const { kind, key } = routeKey(name, home);
    if (routes[name]) rows.push({ person_id: person, kind, key, calendar_id: routes[name] });
    else await db.remove('core', 'calendar_routes', `person_id=eq.${person}&kind=eq.${kind}&key=eq.${encodeURIComponent(key)}`);
  }
  if (rows.length) await db.insert('core', 'calendar_routes', rows, { onConflict: 'person_id,kind,key' });
}

/* ---------- the page ---------- */

/** What Settings › Calendars shows. Never the key, only that there is one. */
export async function calendarStatus(session, { db = DB, env = process.env } = {}) {
  const base = { allowed: mayConnect(session), configured: googleReady(env), callback: callbackOf(env), site: siteOf(env) };
  if (!base.allowed) return base;
  let acc;
  try { acc = await account(session.personId, db); } catch (e) { if (notApplied(e)) return { ...base, applied: false }; throw e; }
  if (!acc) return { ...base, applied: true, account: null };
  const home = await db.rpc('core', 'calendar_home', { p_person: session.personId });
  const [cals, routes, { spaces }] = await Promise.all([db.select('core', 'calendars', `select=*&account_id=eq.${acc.id}&order=name.asc`), db.select('core', 'calendar_routes', `select=kind,key,calendar_id&person_id=eq.${session.personId}`), placesFor(session, db)]);
  const RANK = { both: 0, in: 1, off: 2 };
  return {
    ...base, applied: true,
    account: { email: acc.email, connected_at: acc.connected_at, started: Boolean(acc.started_at), last_sync_at: acc.last_sync_at, counts: acc.last_counts || null, error: acc.last_error || null, syncing: Boolean(acc.syncing_until && Date.parse(acc.syncing_until) > Date.now()) },
    calendars: (cals || []).sort((a, b) => RANK[a.mode] - RANK[b.mode] || a.name.localeCompare(b.name)).map((c) => ({ id: c.id, name: c.name, color: c.color, mode: c.mode, space_id: c.space_id, can_write: canWrite(c), primary: c.is_primary, last_sync_at: c.last_sync_at, error: c.last_error })),
    routes: Object.fromEntries(ROUTES.map((name) => { const { kind, key } = routeKey(name, home); return [name, ((routes || []).find((r) => r.kind === kind && r.key === key) || {}).calendar_id || null]; })),
    labels: LABELS.map(([k, label]) => ({ key: `tag:${k}`, label })),
    home, spaces: spaces.map((s) => ({ id: s.id, name: s.name }))
  };
}

/** Events that came in from a calendar: their ids, from its links. */
async function cameFrom(googleId, person, db, extra) {
  const links = await db.select('core', 'calendar_links', `select=event_id&google_calendar=eq.${encodeURIComponent(googleId)}&person_id=eq.${person}&event_id=not.is.null&limit=5000`) || [];
  return (await selectIn(db, 'core', 'events', `select=id,space_id&came_from=eq.google${extra}`, 'id', links.map((l) => l.event_id))).map((e) => e.id);
}
const inParts = async (ids, fn) => { for (let i = 0; i < ids.length; i += 100) await fn(`id=in.(${ids.slice(i, i + 100).join(',')})`); };

/** body: { op: 'save', calendars: [{ id, mode, space_id }], routes } · 'start' · 'sync' · 'reread' · 'disconnect' */
export async function calendarAction(session, body, { db = DB, env = process.env, fetchImpl = fetch } = {}) {
  need(session);
  const acc = await account(session.personId, db);
  if (!acc) throw bad('Connect Google Calendar first.', 409);
  const op = body && body.op;
  if (op === 'save') {
    const cals = await db.select('core', 'calendars', `select=*&account_id=eq.${acc.id}`) || [];
    const { spaces } = await placesFor(session, db);
    for (const want of Array.isArray(body.calendars) ? body.calendars.slice(0, 200) : []) {
      const c = cals.find((x) => x.id === want.id);
      if (!c) throw bad('That calendar isn’t there any more. Reload the page.');
      const f = {};
      if (want.mode !== undefined && want.mode !== c.mode) {
        if (!['both', 'in', 'off'].includes(want.mode)) throw bad('Choose both ways, into Core only, or off.');
        if (want.mode === 'both' && !canWrite(c)) throw bad(`Google doesn’t let you change ${c.name}, so it can only come in.`);
        f.mode = want.mode;
      }
      if (want.space_id !== undefined && want.space_id !== c.space_id) {
        if (!spaces.some((s) => s.id === want.space_id)) throw bad('Choose a space you can open.');
        f.space_id = want.space_id;
      }
      if (!Object.keys(f).length) continue;
      await db.patch('core', 'calendars', `id=eq.${c.id}`, f);
      // Its events follow it to the new space, unless someone put one elsewhere by hand.
      if (f.space_id) await inParts(await cameFrom(c.google_id, session.personId, db, `&space_id=eq.${c.space_id}`), (q) => db.patch('core', 'events', q, { space_id: f.space_id }));
      // Switched off: what's still ahead that came from it leaves Core, or it would go stale here. Google keeps it all, and switching it on brings it back.
      if (f.mode === 'off') await inParts(await cameFrom(c.google_id, session.personId, db, `&starts_at=gte.${encodeURIComponent(new Date().toISOString())}`), (q) => db.remove('core', 'events', q));
      Object.assign(c, f);
    }
    if (body.routes && typeof body.routes === 'object') {
      for (const [k, id] of Object.entries(body.routes)) if (!ROUTES.includes(k) || (id && !cals.some((c) => c.id === id && c.mode === 'both'))) throw bad('New things can only go to a calendar that works both ways.');
      await saveRoutes(session.personId, body.routes, await db.rpc('core', 'calendar_home', { p_person: session.personId }), db);
    }
  } else if (op === 'start' || op === 'sync') {
    if (op === 'start' && !acc.started_at) { [acc.started_at] = [new Date().toISOString()]; await db.patch('core', 'google_accounts', `id=eq.${acc.id}`, { started_at: acc.started_at }); }
    if (!acc.started_at) throw bad('Look over your calendars and start it first.', 409);
    const r = await syncAccount(acc, { db, env, fetchImpl, until: Date.now() + 45_000 });
    return { ...(await calendarStatus(session, { db, env })), ran: r };
  } else if (op === 'reread') {
    try { await readCalendars(acc, session, await accessToken(await db.rpc('core', 'google_key', { p_account: acc.id }), env, fetchImpl), { db, fetchImpl }); }
    catch (e) { if (e instanceof GoogleError) throw bad(e.message, 502); throw e; }
  } else if (op === 'disconnect') {
    const key = await db.rpc('core', 'google_key', { p_account: acc.id });
    await db.rpc('core', 'google_key_drop', { p_account: acc.id });
    if (key) await revokeKey(key, fetchImpl);
    await db.insert('core', 'audit_log', [{ actor_person_id: session.personId, tool: 'calendar', action: 'google.disconnected', entity: 'google_account', entity_id: acc.id, detail: {} }]).catch(() => null);
  } else throw bad('Unknown action.');
  return calendarStatus(session, { db, env });
}

/** Whether something needs the person: shown on Today and Calendar. */
export async function calendarNote(session, { db = DB, env = process.env } = {}) {
  if (!mayConnect(session)) return null;
  try {
    const acc = await account(session.personId, db);
    if (!acc) return { state: googleReady(env) ? 'connect' : 'setup' };
    if (!acc.started_at) return { state: 'start' };
    // One missed run is nothing; an hour without one is.
    const late = acc.last_error && (!acc.last_sync_at || Date.now() - Date.parse(acc.last_sync_at) > 36e5);
    return { state: late ? 'stuck' : 'on', ...(late ? { error: acc.last_error } : {}), last_sync_at: acc.last_sync_at };
  } catch (e) { if (notApplied(e)) return null; throw e; }
}
