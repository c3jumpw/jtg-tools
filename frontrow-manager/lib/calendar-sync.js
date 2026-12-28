import { createHash } from 'node:crypto';
import { select, insert, patch, remove, rpc } from './core.js';
import { openTo } from './notify.js';
import { selectAll, selectIn } from './paging.js';
import { accessToken, calendarApi, eventPath, googleReady, siteOf, GoogleError } from './google.js';

/* MKC Core — keeps a person's Google calendars and Core in step (sql/042).
 *
 * Each pass lists every calendar from a week back to four months ahead, as
 * single events: a weekly meeting is one entry a week, and new weeks appear as
 * they come near. Every entry is compared with what it looked like when the two
 * last agreed, side by side, never by clock: only Google changed, Core follows;
 * only Core changed, Google follows; both, Core wins and Google's version is
 * kept in the audit log. Where only Google may change something (someone else's
 * meeting, a calendar that only comes in), Google wins.
 *
 * What goes out: events and trips the person owns, and open Work items of theirs
 * with a time or a reminder (as a free half hour, so they never block a booking).
 * Guests and meeting links only come in. No guest is emailed by a pass. */

const DB = { select, insert, patch, remove, rpc };
const DAY = 864e5;
const NY = 'America/New_York';
export const WINDOW = { back: 7, ahead: 120 };
const HTTPS = /^https:\/\/\S+$/;

/* ---------- days and times ---------- */

const parts = new Intl.DateTimeFormat('en-US', { timeZone: NY, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const offset = (t) => { const p = Object.fromEntries(parts.formatToParts(new Date(t)).map((x) => [x.type, x.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000; };
/** Midnight in New York at the start of a day (YYYY-MM-DD), as an instant. */
export function nyMidnight(day) { const u = Date.parse(`${day}T00:00:00Z`); let t = u - offset(u); t = u - offset(t); return new Date(t).toISOString(); }
export const nyDay = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: NY }).format(new Date(iso));
const iso = (v) => new Date(v).toISOString();

/* ---------- one entry, the same way from both sides ---------- */

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ' };
/** Google keeps a description as light HTML once someone formats it; Core keeps plain text. */
export function plain(html) {
  let s = String(html || '').replace(/\r\n?/g, '\n');
  if (/<\/?[a-z][^>]*>/i.test(s)) {
    s = s.replace(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (m, href, text) => { const t = text.replace(/<[^>]+>/g, '').trim(); return !t || t === href || href.includes(t) ? href : `${t} (${href})`; })
      .replace(/<li\b[^>]*>/gi, '\n• ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h[1-6]|ul|ol|li)>/gi, '\n').replace(/<[^>]+>/g, '');
  }
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => { if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; } return ENT[e.toLowerCase()] ?? m; })
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 20000);
}

/** The meeting link Google has for an event: its own, or a Zoom or Teams one in the invitation. */
export function meetingOf(g) {
  const video = (((g.conferenceData || {}).entryPoints) || []).find((p) => p.entryPointType === 'video');
  const own = g.hangoutLink || (video && video.uri);
  if (own && HTTPS.test(own)) return own;
  const m = /https:\/\/[^\s"'<>)]*\b(?:zoom\.us\/(?:j|my|w)\/|teams\.microsoft\.com\/l\/meetup-join\/|teams\.live\.com\/meet\/|meet\.google\.com\/|webex\.com\/)[^\s"'<>)]*/i.exec(`${g.location || ''} ${plain(g.description)}`);
  return m ? m[0].slice(0, 2000) : null;
}

/** A Google event as Core keeps one. */
export function fromGoogle(g) {
  const allDay = Boolean(g.start && g.start.date), meet = meetingOf(g);
  const starts = allDay ? nyMidnight(g.start.date) : iso(g.start.dateTime);
  let ends = allDay ? nyMidnight(g.end.date) : iso((g.end && g.end.dateTime) || g.start.dateTime);
  if (ends < starts) ends = starts;
  const loc = String(g.location || '').trim();
  const bare = HTTPS.test(loc);
  return {
    title: (String(g.summary || '').trim() || '(No title)').slice(0, 300), notes: plain(g.description), starts_at: starts, ends_at: ends, all_day: allDay,
    place: bare || !loc ? null : loc.slice(0, 300), link: meet || (bare ? loc : null),
    guests: (g.attendees || []).filter((a) => !a.self && !a.resource && a.email).slice(0, 60).map((a) => ({ email: String(a.email).toLowerCase(), ...(a.displayName ? { name: String(a.displayName).slice(0, 120) } : {}), answer: { accepted: 'yes', declined: 'no', tentative: 'maybe' }[a.responseStatus] || 'none' })),
    status: g.status === 'cancelled' ? 'cancelled' : 'on'
  };
}

const digest = (v) => createHash('sha1').update(JSON.stringify(v)).digest('hex');
/** Where it is, as one line: the place, else a link that isn't Google's own meeting link. */
const where = (e, meet) => String(e.place || (e.link && e.link !== meet ? e.link : '') || '').trim();
/** What counts as a change. Guests and the meeting link don't: they always come from Google. */
export const viewOf = (e, meet) => (e.status === 'cancelled' ? 'cancelled' : [String(e.title).trim(), plain(e.notes), iso(e.starts_at), iso(e.ends_at), Boolean(e.all_day), where(e, meet)]);
const coreHash = (e, meet) => digest(viewOf(e, meet));
const googleHash = (g) => { if (g.status === 'cancelled') return digest('cancelled'); const e = fromGoogle(g); return digest([e.title, e.notes, e.starts_at, e.ends_at, e.all_day, String(g.location || '').trim()]); };

const when = (at, allDay) => (allDay ? { date: nyDay(at), dateTime: null, timeZone: null } : { dateTime: iso(at), date: null, timeZone: NY });
/** A Core event as Google wants it; only what differs when Google has it already. */
export function toGoogle(e, g) {
  const meet = g && g.start ? meetingOf(g) : null;
  const want = { summary: e.title, description: e.notes || '', location: where(e, meet), start: when(e.starts_at, e.all_day), end: when(e.ends_at, e.all_day) };
  if (!g) {
    for (const k of ['start', 'end']) want[k] = Object.fromEntries(Object.entries(want[k]).filter(([, v]) => v !== null));
    return want;
  }
  const have = g.status === 'cancelled' && !g.start ? null : fromGoogle(g), out = {};
  if (!have || have.title !== String(e.title).trim()) out.summary = want.summary;
  if (!have || have.notes !== plain(e.notes)) out.description = want.description;
  if (!have || where(have, meet) !== want.location) out.location = want.location;
  if (!have || have.starts_at !== iso(e.starts_at) || have.ends_at !== iso(e.ends_at) || have.all_day !== Boolean(e.all_day)) { out.start = want.start; out.end = want.end; }
  if (g.status === 'cancelled') out.status = 'confirmed';
  return out;
}

/* A Work item on a calendar: its title at its time, half an hour, shown as free. */
const itemAt = (i) => (i.due_has_time && i.due_at ? iso(i.due_at) : i.remind_at ? iso(i.remind_at) : null);
const itemHash = (i) => digest([String(i.title).trim(), itemAt(i)]);
const itemGoogleHash = (g) => (g.status === 'cancelled' ? digest('cancelled') : digest([String(g.summary || '').trim(), g.start && g.start.dateTime ? iso(g.start.dateTime) : null]));
const itemBody = (i, env) => { const at = Date.parse(itemAt(i)); return { summary: i.title, description: `A task in MKC Core: ${siteOf(env)}/#/work/i/${i.id}`, start: { dateTime: iso(at), timeZone: NY }, end: { dateTime: iso(at + 18e5), timeZone: NY }, transparency: 'transparent' }; };

/** The id Core gives an event it makes in Google. The same entry always gets the same one, so a run cut short never makes two. */
export const madeId = (id, item) => `mkc${item ? 't' : 'e'}${String(id).replace(/-/g, '')}`;

/* ---------- where something new goes ---------- */

export function routeFor(routes, { chosen = null, tags = [], projectId = null, spaceId = null, clientId = null }) {
  if (chosen) return chosen;
  const at = (kind, key = '') => (routes.find((r) => r.kind === kind && r.key === key) || {}).calendar_id;
  for (const t of tags) if (at('tag', t)) return at('tag', t);
  return (projectId && at('list', projectId)) || (spaceId && at('space', spaceId)) || (clientId && at('client')) || at('else') || null;
}
const writable = (c) => c.mode === 'both' && ['owner', 'writer'].includes(c.role);
/** Only Google may change it: a calendar that only comes in, someone else's meeting, or one Google makes itself. */
const lockedOn = (g, c) => !writable(c) || ['fromGmail', 'birthday'].includes(g.eventType) || Boolean(g.organizer && !g.organizer.self && !g.guestsCanModify);

/* ---------- a pass ---------- */

const inList = (ids) => encodeURIComponent(`in.(${ids.map((v) => `"${String(v).replace(/["\\]/g, '')}"`).join(',')})`);
const COLS = 'id,space_id,kind,title,notes,starts_at,ends_at,all_day,remind_at,place,link,guests,tags,owner_person_id,client_company_id,calendar_id,status,came_from,came_ref,updated_at';

async function audit(db, person, action, entity, id, detail) {
  try { await db.insert('core', 'audit_log', [{ actor_person_id: person, tool: 'calendar', action, entity, entity_id: String(id), detail }]); } catch (e) { console.error('calendar audit failed', e && e.message); }
}

/** The account's key turned into an hour's access; a dead connection is noted for the person to see. */
async function tokenFor(acc, { db, env, fetchImpl }) {
  try { return await accessToken(await db.rpc('core', 'google_key', { p_account: acc.id }), env, fetchImpl); }
  catch (e) { await db.patch('core', 'google_accounts', `id=eq.${acc.id}`, { last_error: e.message }); throw e; }
}

const saveLink = (ctx, link, fields) => { const f = { state: 'linked', error: null, person_id: ctx.person, ...fields }; Object.assign(link, f); return ctx.db.patch('core', 'calendar_links', `id=eq.${link.id}`, f); };
const linkFields = (g, c) => ({ google_updated: g.updated || null, ical_uid: g.iCalUID || null, html_link: g.htmlLink || null, meet_link: g.start ? meetingOf(g) : null, locked: lockedOn(g, c), google_hash: googleHash(g) });

/** Google's version into Core. */
async function pull(ctx, g, link, e, c) {
  const { db } = ctx;
  const f = linkFields(g, c);
  if (g.status === 'cancelled') {
    if (e.status !== 'cancelled') { await db.patch('core', 'events', `id=eq.${e.id}`, { status: 'cancelled' }); e.status = 'cancelled'; ctx.n.cancelled++; }
    await saveLink(ctx, link, { google_hash: f.google_hash, google_updated: f.google_updated, core_hash: digest('cancelled') });
    return;
  }
  const row = fromGoogle(g);
  // Google shows one line for where: a link Core has beside a place stays.
  if (!row.link && row.place && e.link && e.link !== link.meet_link) row.link = e.link;
  // Someone saved it here since this run read it: theirs stands, and the next run compares again.
  const [kept] = await db.patch('core', 'events', `id=eq.${e.id}${e.updated_at ? `&updated_at=eq.${encodeURIComponent(e.updated_at)}` : ''}`, row) || [];
  if (!kept) return;
  Object.assign(e, row, { updated_at: kept.updated_at });
  await saveLink(ctx, link, { ...f, core_hash: coreHash(row, f.meet_link) });
  ctx.n.changed_in++;
}

/** Core's version to Google. g: the event as Google has it (null: it isn't there any more). */
async function push(ctx, g, link, e, c, { tell = false, meet = false } = {}) {
  const { db, token, fetchImpl } = ctx;
  const sendUpdates = tell ? 'all' : 'none';
  const call = (method, id, body, query) => calendarApi(token, method, eventPath(c.google_id, id), { body, query: { sendUpdates, ...query } }, fetchImpl);
  if (e.status === 'cancelled') {
    if (g && g.status !== 'cancelled') await call('DELETE', link.google_event);
    await saveLink(ctx, link, { core_hash: digest('cancelled'), google_hash: digest('cancelled') });
    ctx.n.cancelled++;
    return;
  }
  let body = toGoogle(e, g), query = {};
  if (meet && !(link && link.meet_link)) { body.conferenceData = { createRequest: { requestId: madeId(e.id), conferenceSolutionKey: { type: 'hangoutsMeet' } } }; query = { conferenceDataVersion: 1 }; }
  let now;
  if (link && g) now = Object.keys(body).length ? await call('PATCH', link.google_event, body, query) : g;
  else {
    const id = link ? link.google_event : madeId(e.id);
    body = { ...body, extendedProperties: { private: { mkcCore: e.id } }, source: { title: 'MKC Core', url: `${siteOf(ctx.env)}/#/work/t/calendar` } };
    if (!link) {
      try { now = await call('POST', '', { id, ...body }, query); }
      catch (x) { if (x.status !== 409) throw x; now = await call('PATCH', id, { ...body, status: 'confirmed' }, query); }
    }
  }
  // Gone from Google for good (its trash emptied): made again as a new one.
  if (!now) { if (link) await db.remove('core', 'calendar_links', `id=eq.${link.id}`); now = await call('POST', '', toGoogle(e, null), query); link = null; }
  const f = linkFields(now, c);
  if (f.meet_link && e.link !== f.meet_link && !e.link) { await db.patch('core', 'events', `id=eq.${e.id}`, { link: f.meet_link }); e.link = f.meet_link; }
  const fields = { ...f, core_hash: coreHash(e, f.meet_link) };
  if (link) { await saveLink(ctx, link, fields); ctx.n.changed_out++; }
  else { await db.insert('core', 'calendar_links', [{ google_calendar: c.google_id, google_event: now.id, event_id: e.id, person_id: ctx.person, state: 'linked', ...fields }]); ctx.n.out++; }
  return now;
}

/** One linked event: which side moved since they agreed, and what follows. */
async function settle(ctx, g, link, e, c) {
  const { db } = ctx;
  const gh = googleHash(g), ch = coreHash(e, link.meet_link);
  const locked = lockedOn(g, c);
  // Linked by hand, never compared (core.hub_link_google): what's in Google is what the person has been looking at.
  if (!link.google_hash) return pull(ctx, g, link, e, c);
  const gMoved = gh !== link.google_hash, cMoved = ch !== link.core_hash;
  if (cMoved && !locked) {
    if (gMoved) await audit(db, ctx.person, 'calendar.core_won', 'event', e.id, { google: g.status === 'cancelled' ? 'cancelled' : fromGoogle(g) });
    return push(ctx, g, link, e, c);
  }
  if (cMoved && locked) await audit(db, ctx.person, 'calendar.google_kept', 'event', e.id, { core: { title: e.title, starts_at: e.starts_at, ends_at: e.ends_at, place: e.place } });
  if (gMoved || cMoved) return pull(ctx, g, link, e, c);
  // Nothing to move, but a guest answered or the meeting link changed.
  if (g.status !== 'cancelled' && (g.updated || null) !== link.google_updated) {
    const row = fromGoogle(g), meet = meetingOf(g);
    if (JSON.stringify(row.guests) !== JSON.stringify(e.guests || []) || (meet && meet !== link.meet_link)) await db.patch('core', 'events', `id=eq.${e.id}`, { guests: row.guests, ...(meet && (!e.link || e.link === link.meet_link) ? { link: meet } : {}) });
    await saveLink(ctx, link, { google_updated: g.updated || null, html_link: g.htmlLink || null, meet_link: meet, locked });
  }
  return null;
}

/** One linked Work item. */
async function settleItem(ctx, g, link, i, c) {
  const { db, token, fetchImpl, now } = ctx;
  const there = Boolean(g && g.status !== 'cancelled'), at = i ? itemAt(i) : null;
  if (!i || !i.mine || i.closed || i.archived || !at) {
    // Linked by hand for someone else's task: theirs to look after.
    if (i && !i.mine && !link.person_id) return;
    // Done, put away or no longer theirs: one still ahead leaves the calendar, one that has passed stays as it was.
    const start = there && g.start && g.start.dateTime ? Date.parse(g.start.dateTime) : 0;
    if (there && start <= now) return;
    if (there) { await calendarApi(token, 'DELETE', eventPath(c.google_id, link.google_event), { query: { sendUpdates: 'none' } }, fetchImpl); ctx.n.cancelled++; }
    await db.remove('core', 'calendar_links', `id=eq.${link.id}`);
    return;
  }
  const ch = itemHash(i);
  if (!there) {
    // Deleted in Google: it leaves the calendar and stays a task, until someone gives it another time.
    if (link.core_hash && link.core_hash !== ch) { await db.remove('core', 'calendar_links', `id=eq.${link.id}`); i.link = null; }
    else if (link.state !== 'gone') await saveLink(ctx, link, { state: 'gone', core_hash: ch });
    return;
  }
  const gh = itemGoogleHash(g);
  if (!link.google_hash) return void await saveLink(ctx, link, { core_hash: ch, google_hash: gh, google_updated: g.updated || null, html_link: g.htmlLink || null });
  if (ch !== link.core_hash && writable(c)) {
    const b = itemBody(i, ctx.env);
    const n = await calendarApi(token, 'PATCH', eventPath(c.google_id, link.google_event), { body: { summary: b.summary, start: b.start, end: b.end }, query: { sendUpdates: 'none' } }, fetchImpl);
    await saveLink(ctx, link, { core_hash: ch, google_hash: itemGoogleHash(n || g), google_updated: (n || g).updated || null });
    ctx.n.changed_out++;
  } else if (gh !== link.google_hash) {
    const f = {}, title = String(g.summary || '').trim(), start = g.start && g.start.dateTime ? iso(g.start.dateTime) : null;
    if (title && title !== i.title.trim()) f.title = title.slice(0, 300);
    if (start && start !== at) Object.assign(f, i.due_has_time && i.due_at ? { due_at: start } : { remind_at: start, reminded_at: null });
    if (Object.keys(f).length) { await db.patch('core', 'work_items', `id=eq.${i.id}`, f); Object.assign(i, f); await audit(db, ctx.person, 'calendar.item_moved', 'work_item', i.id, f); ctx.n.changed_in++; }
    await saveLink(ctx, link, { core_hash: itemHash(i), google_hash: gh, google_updated: g.updated || null });
  }
}

const FIELDS = 'nextPageToken,items(id,status,updated,htmlLink,iCalUID,summary,description,location,start,end,attendees(email,displayName,self,resource,responseStatus),organizer(email,self),guestsCanModify,hangoutLink,conferenceData(entryPoints(entryPointType,uri)),eventType,visibility,recurringEventId)';
async function listEvents(token, calId, from, to, fetchImpl) {
  const items = [];
  let pageToken;
  do {
    const d = await calendarApi(token, 'GET', eventPath(calId), { query: { singleEvents: true, showDeleted: true, maxResults: 2500, timeMin: from, timeMax: to, fields: FIELDS, pageToken } }, fetchImpl);
    if (!d) throw new GoogleError('Google doesn’t have this calendar any more, or it isn’t shared with you.', { status: 404 });
    items.push(...(d.items || []));
    pageToken = d.nextPageToken;
  } while (pageToken);
  return items.filter((g) => g.eventType !== 'workingLocation');
}

/** One person's calendars, once. Answers the counts. */
export async function syncAccount(acc, { db = DB, env = process.env, fetchImpl = fetch, now = Date.now(), until = Infinity } = {}) {
  const n = { in: 0, out: 0, changed_in: 0, changed_out: 0, cancelled: 0, skipped: 0, failed: 0 };
  // One run at a time: the timer and the Sync Now button can meet.
  const t = iso(now);
  const held = await db.patch('core', 'google_accounts', `id=eq.${acc.id}&revoked_at=is.null&or=(syncing_until.is.null,syncing_until.lt."${t}")`, { syncing_until: iso(now + 4 * 60_000) });
  if (!held || !held.length) return { busy: true };
  const ctx = { db, env, fetchImpl, now, person: acc.person_id, n };
  let error = null;
  try {
    ctx.token = await tokenFor(acc, ctx);
    await run(ctx, acc, until);
  } catch (e) {
    if (!(e instanceof GoogleError)) console.error('calendar sync failed', e && e.message);
    error = e instanceof GoogleError ? e.message : 'The last sync stopped early. It tries again in a few minutes.';
  }
  await db.patch('core', 'google_accounts', `id=eq.${acc.id}`, { syncing_until: null, last_error: error, ...(error ? {} : { last_sync_at: iso(Date.now()), last_counts: n }) });
  return { ...n, ...(error ? { error } : {}) };
}

async function run(ctx, acc, until) {
  const { db, now, n, person } = ctx;
  // Out of time for this run: the rest follows in the next.
  const late = () => (Date.now() > until ? (n.more = true) : false);
  // Whole days, so the same window all day.
  const from = nyMidnight(nyDay(now - WINDOW.back * DAY)), to = nyMidnight(nyDay(now + WINDOW.ahead * DAY));
  const cals = (await db.select('core', 'calendars', `select=*&account_id=eq.${acc.id}&mode=neq.off&order=name.asc`) || []).sort((a, b) => Number(writable(b)) - Number(writable(a)) || Number(b.is_primary) - Number(a.is_primary));
  if (!cals.length) return;
  const byCal = new Map(cals.map((c) => [c.id, c]));
  const [routes, home, links] = await Promise.all([
    db.select('core', 'calendar_routes', `select=kind,key,calendar_id&person_id=eq.${person}`),
    db.rpc('core', 'calendar_home', { p_person: person }),
    selectAll(db, 'core', 'calendar_links', `select=*&google_calendar=${inList(cals.map((c) => c.google_id))}&order=id.asc`)]);
  // Another person's sync looks after theirs, on a calendar they share.
  const ours = (l) => !l.person_id || l.person_id === person;
  const evs = new Map((await selectIn(db, 'core', 'events', `select=${COLS}`, 'id', links.filter((l) => l.event_id).map((l) => l.event_id))).map((e) => [e.id, e]));
  // Theirs in Core and on no calendar yet.
  const mine = await selectAll(db, 'core', 'events', `select=${COLS}&owner_person_id=eq.${person}&status=eq.on&kind=in.(event,trip)&ends_at=gte.${encodeURIComponent(from)}&order=starts_at.asc,id.asc`);
  const linked = new Set((await selectIn(db, 'core', 'calendar_links', 'select=id,event_id', 'event_id', mine.map((e) => e.id))).map((l) => l.event_id));
  const loose = mine.filter((e) => !linked.has(e.id));
  const items = await itemsFor(db, person, links.filter(ours), from);

  // Everything Google has, before anything moves: an event can be on two calendars, or have gone from one to another.
  const lists = new Map();
  await Promise.all(cals.map(async (c) => {
    try { lists.set(c.id, await listEvents(ctx.token, c.google_id, from, to, ctx.fetchImpl)); }
    catch (e) { if (e.gone) throw e; n.failed++; await db.patch('core', 'calendars', `id=eq.${c.id}`, { last_error: String(e.message).slice(0, 300) }); }
  }));
  const at = new Map(links.map((l) => [`${l.google_calendar} ${l.google_event}`, l]));
  const live = new Map();
  for (const c of cals) for (const g of lists.get(c.id) || []) if (g.status !== 'cancelled') (live.get(g.id) || live.set(g.id, []).get(g.id)).push(c);
  // Moved to another calendar in Google: the same event, there.
  for (const c of cals) {
    if (!lists.has(c.id)) continue;
    for (const l of links) {
      if (l.google_calendar !== c.google_id || !ours(l)) continue;
      const there = live.get(l.google_event) || [];
      if (!there.length || there.includes(c)) continue;
      const to2 = there.find((x) => !at.has(`${x.google_id} ${l.google_event}`));
      if (!to2) continue;
      at.delete(`${c.google_id} ${l.google_event}`);
      await saveLink(ctx, l, { google_calendar: to2.google_id });
      at.set(`${to2.google_id} ${l.google_event}`, l);
      const e = evs.get(l.event_id);
      // Who sees it follows, when it was where that calendar's events are kept.
      if (e && e.space_id === c.space_id && c.space_id !== to2.space_id) { const [m] = await db.patch('core', 'events', `id=eq.${e.id}`, { space_id: to2.space_id }) || []; Object.assign(e, { space_id: to2.space_id, ...(m ? { updated_at: m.updated_at } : {}) }); }
    }
  }
  // One meeting, two invitations (or copies on two calendars) is one event here: by its lasting id and its start.
  const same = (g) => (g.iCalUID && g.start ? `${g.iCalUID} ${g.start.dateTime ? iso(g.start.dateTime) : g.start.date}` : null);
  const known = new Set();
  for (const c of cals) for (const g of lists.get(c.id) || []) if (at.has(`${c.google_id} ${g.id}`) && g.status !== 'cancelled') known.add(same(g));
  // Of the copies, the one to keep: where it was made (it can be changed there), then the first that wasn't declined.
  const worth = (g, c) => (((g.attendees || []).find((a) => a.self) || {}).responseStatus === 'declined' ? 0 : lockedOn(g, c) ? 1 : 2), best = new Map();
  for (const c of cals) for (const g of lists.get(c.id) || []) { const k = g.status !== 'cancelled' && same(g); if (k && (!best.has(k) || worth(g, c) > best.get(k).w)) best.set(k, { c, w: worth(g, c) }); }

  for (const c of cals) {
    const list = lists.get(c.id);
    if (!list) continue;
    const seen = new Set(), fresh = [];
    for (const g of list) {
      seen.add(g.id);
      const link = at.get(`${c.google_id} ${g.id}`);
      if (link && !ours(link)) continue;
      try {
        if (link && link.item_id) await settleItem(ctx, g, link, items.get(link.item_id), c);
        else if (link) { const e = evs.get(link.event_id); if (e) await settle(ctx, g, link, e, c); }
        else {
          const row = await adopt(ctx, g, c, { loose, items, home, taken: Boolean(same(g)) && (known.has(same(g)) || best.get(same(g)).c !== c) });
          if (row) { fresh.push([g, row]); if (same(g)) known.add(same(g)); }
        }
      } catch (e) { await failed(ctx, e, link); }
      if (late()) break;
    }
    await record(ctx, c, fresh);
    if (n.more) return;
    // Linked and not in the list: moved out of these months, changed here, or gone from Google.
    let looked = 0;
    for (const l of links) {
      if (l.google_calendar !== c.google_id || seen.has(l.google_event) || !ours(l) || looked >= 40) continue;
      const e = l.event_id && evs.get(l.event_id), i = l.item_id && items.get(l.item_id);
      try {
        if (l.state === 'gone') { if (i) await settleItem(ctx, null, l, i, c); continue; }
        const moved = Boolean(e && l.core_hash && coreHash(e, l.meet_link) !== l.core_hash);
        const inside = e ? e.status === 'on' && iso(e.ends_at) > from && iso(e.starts_at) < to : Boolean(l.item_id);
        if (!inside && !moved) continue;
        looked++;
        const g = await calendarApi(ctx.token, 'GET', eventPath(c.google_id, l.google_event), {}, ctx.fetchImpl);
        if (l.item_id) await settleItem(ctx, g, l, i, c);
        else if (g) await settle(ctx, g, l, e, c);
        else if (moved && e.status === 'on' && writable(c)) await push(ctx, null, l, e, c);
        else await pull(ctx, { status: 'cancelled' }, l, e, c);
      } catch (x) { await failed(ctx, x, l); }
      if (late()) return;
    }
    await db.patch('core', 'calendars', `id=eq.${c.id}`, { last_sync_at: iso(Date.now()), last_error: null });
  }

  for (const e of loose) {
    if (e.linked) continue;
    const c = byCal.get(routeFor(routes || [], { chosen: e.calendar_id, tags: e.tags || [], spaceId: e.space_id, clientId: e.client_company_id }));
    if (!c || !writable(c)) { n.skipped++; continue; }
    try { await push(ctx, null, null, e, c); } catch (x) { await failed(ctx, x); }
    if (late()) return;
  }
  for (const i of items.values()) {
    if (i.link || !i.mine || i.closed || i.archived || !itemAt(i) || itemAt(i) < from) continue;
    const c = byCal.get(routeFor(routes || [], { tags: i.tags || [], projectId: i.project_id, spaceId: i.space_id }));
    if (!c || !writable(c)) { n.skipped++; continue; }
    try {
      const body = { ...itemBody(i, ctx.env), extendedProperties: { private: { mkcCore: i.id } } }, id = madeId(i.id, true), query = { sendUpdates: 'none' };
      let g;
      try { g = await calendarApi(ctx.token, 'POST', eventPath(c.google_id), { body: { id, ...body }, query }, ctx.fetchImpl); }
      catch (x) { if (x.status !== 409) throw x; g = await calendarApi(ctx.token, 'PATCH', eventPath(c.google_id, id), { body: { ...body, status: 'confirmed' }, query }, ctx.fetchImpl); }
      await db.insert('core', 'calendar_links', [{ google_calendar: c.google_id, google_event: g.id, item_id: i.id, person_id: person, state: 'linked', core_hash: itemHash(i), google_hash: itemGoogleHash(g), google_updated: g.updated || null, html_link: g.htmlLink || null }]);
      n.out++;
    } catch (x) { await failed(ctx, x); }
    if (late()) return;
  }
}

/** New ones from a calendar, written fifty at a time: a first sync can bring in hundreds. */
async function record(ctx, c, fresh) {
  const { db, person, n } = ctx;
  const write = async (part) => {
    const made = await db.insert('core', 'events', part.map(([, r]) => r));
    const byRef = new Map(made.map((e) => [e.came_ref, e]));
    // Linked by someone's save while this run was on: the entry just made would be a double, so it goes.
    try { await db.insert('core', 'calendar_links', part.map(([g, r]) => { const f = linkFields(g, c); return { google_calendar: c.google_id, google_event: g.id, event_id: byRef.get(r.came_ref).id, person_id: person, state: 'linked', ...f, core_hash: coreHash(r, f.meet_link) }; })); }
    catch (e) { await db.remove('core', 'events', `id=in.(${made.map((m) => m.id).join(',')})`); throw e; }
    n.in += part.length;
  };
  for (let i = 0; i < fresh.length; i += 50) {
    const part = fresh.slice(i, i + 50);
    // One the database won't take doesn't hold up the other forty-nine.
    try { await write(part); } catch { for (const one of part) { try { await write([one]); } catch (e) { await failed(ctx, e); } } }
  }
}

/** One entry failing never stops the rest; a dead connection or Google asking to slow down does. */
async function failed(ctx, e, link) {
  if (e instanceof GoogleError && (e.gone || /rateLimit|quota/i.test(e.reason))) throw e;
  ctx.n.failed++;
  console.error('calendar entry failed', e && e.message);
  if (link) await ctx.db.patch('core', 'calendar_links', `id=eq.${link.id}`, { state: 'error', error: String((e && e.message) || e).slice(0, 300) }).catch(() => null);
}

/** Work items with a time or a reminder that are this person's, and every item already on one of these calendars. */
async function itemsFor(db, person, links, from) {
  const cols = 'select=id,project_id,title,tags,due_at,due_has_time,remind_at,closed,archived';
  const timed = [...await selectAll(db, 'core', 'work_items', `${cols}&closed=eq.false&archived=eq.false&due_has_time=eq.true&due_at=gte.${encodeURIComponent(from)}&order=id.asc`),
    ...await selectAll(db, 'core', 'work_items', `${cols}&closed=eq.false&archived=eq.false&remind_at=gte.${encodeURIComponent(from)}&order=id.asc`),
    ...await selectIn(db, 'core', 'work_items', cols, 'id', links.filter((l) => l.item_id).map((l) => l.item_id))];
  const out = new Map(timed.map((i) => [i.id, { ...i, mine: false }]));
  if (!out.size) return out;
  const ids = [...out.keys()];
  for (const a of await selectIn(db, 'core', 'work_assignees', `select=item_id,person_id&person_id=eq.${person}`, 'item_id', ids)) if (out.has(a.item_id)) out.get(a.item_id).mine = true;
  for (const l of await selectIn(db, 'core', 'calendar_links', 'select=id,item_id', 'item_id', ids)) if (out.has(l.item_id)) out.get(l.item_id).link = l.id;
  const lists = new Map((await selectIn(db, 'core', 'work_projects', 'select=id,space_id,kind', 'id', [...new Set([...out.values()].map((i) => i.project_id))])).map((p) => [p.id, p]));
  for (const i of out.values()) i.space_id = (lists.get(i.project_id) || {}).space_id || null;
  return out;
}

/** Something in Google that Core doesn't have. Answers the row to record, or null: one of theirs already here, or one to leave out. */
async function adopt(ctx, g, c, { loose, items, home, taken }) {
  const { db, n, person } = ctx;
  if (g.status === 'cancelled' || !g.start) return null;
  // One Core made whose link was lost.
  if (/^mkct[0-9a-f]{32}$/.test(g.id)) {
    const i = [...items.values()].find((x) => madeId(x.id, true) === g.id);
    if (i && !i.link) { const [l] = await db.insert('core', 'calendar_links', [{ google_calendar: c.google_id, google_event: g.id, item_id: i.id, person_id: person, state: 'linked' }]); i.link = l.id; await settleItem(ctx, g, l, i, c); }
    return null;
  }
  // ClickUp's old copies of its tasks: the task itself is in Core.
  const self = (g.attendees || []).find((a) => a.self);
  if (taken || /app\.clickup\.com\/t\//.test(g.description || '') || (self && self.responseStatus === 'declined')) { n.skipped++; return null; }
  const row = fromGoogle(g), ref = `${c.google_id}/${g.id}`;
  const twin = loose.find((e) => !e.linked && (madeId(e.id) === g.id || (e.came_from === 'google' && e.came_ref === ref) || (e.title.trim().toLowerCase() === row.title.toLowerCase() && iso(e.starts_at) === row.starts_at)));
  if (twin) {
    // Recorded in both places by hand: Google's words, and Core keeps what it alone has, which goes out in the next run.
    twin.linked = true;
    const f = linkFields(g, c);
    await db.patch('core', 'events', `id=eq.${twin.id}`, { ...row, notes: row.notes || twin.notes, place: row.place || twin.place, link: row.link || twin.link });
    await db.insert('core', 'calendar_links', [{ google_calendar: c.google_id, google_event: g.id, event_id: twin.id, person_id: person, state: 'linked', ...f, core_hash: coreHash(row, f.meet_link) }]);
    n.changed_in++;
    return null;
  }
  // Made here a moment ago, while this run was on: its own save links it.
  if (/^mkce[0-9a-f]{32}$/.test(g.id)) return null;
  // Marked private in Google: kept in their own space, whatever the calendar's.
  const space = ['private', 'confidential'].includes(g.visibility) ? home : c.space_id;
  return { ...row, space_id: space, kind: 'event', owner_person_id: person, came_from: 'google', came_ref: ref, created_by: person };
}

/* ---------- one event, right after someone saves it ---------- */

/** Sends one event to Google now, so nobody waits for the next run. Quiet when it isn't on a calendar; the next run catches anything this misses. */
export async function pushOne(person, eventId, { tell = false, meet = false, db = DB, env = process.env, fetchImpl = fetch } = {}) {
  if (!googleReady(env)) return null;
  const [acc] = await db.select('core', 'google_accounts', `select=*&person_id=eq.${person}&revoked_at=is.null&started_at=not.is.null&limit=1`) || [];
  if (!acc) return null;
  const [[e], [link], cals, routes] = await Promise.all([
    db.select('core', 'events', `select=${COLS}&id=eq.${eventId}`), db.select('core', 'calendar_links', `select=*&event_id=eq.${eventId}`),
    db.select('core', 'calendars', `select=*&account_id=eq.${acc.id}`), db.select('core', 'calendar_routes', `select=kind,key,calendar_id&person_id=eq.${person}`)]);
  if (!e || (!link && e.status === 'cancelled') || (link && (link.locked || (link.person_id && link.person_id !== person)))) return null;
  const on = link && cals.find((x) => x.google_id === link.google_calendar);
  const want = cals.find((x) => x.id === routeFor(routes, { chosen: e.calendar_id, tags: e.tags || [], spaceId: e.space_id, clientId: e.client_company_id }));
  let c = link ? on : want;
  if (!c || !writable(c)) return null;
  const ctx = { db, env, fetchImpl, now: Date.now(), person, n: { in: 0, out: 0, changed_in: 0, changed_out: 0, cancelled: 0, skipped: 0, failed: 0 } };
  ctx.token = await tokenFor(acc, ctx);
  // Another calendar was picked: it moves there first.
  if (link && e.status === 'on' && e.calendar_id && want && want.id !== on.id && writable(want)) {
    const moved = await calendarApi(ctx.token, 'POST', `${eventPath(on.google_id, link.google_event)}/move`, { query: { destination: want.google_id, sendUpdates: 'none' } }, fetchImpl);
    if (moved) { await saveLink(ctx, link, { google_calendar: want.google_id }); c = want; }
  }
  const g = link ? await calendarApi(ctx.token, 'GET', eventPath(c.google_id, link.google_event), {}, fetchImpl) : null;
  await push(ctx, g, link || null, e, c, { tell, meet });
  return { calendar: c.name };
}

/** The timer: every started account, one after the other, within the time a run has. */
export async function tickCalendars({ db = DB, env = process.env, fetchImpl = fetch, now = Date.now(), budget = 50_000 } = {}) {
  if (!googleReady(env)) return { accounts: 0 };
  const until = Date.now() + budget;
  const list = await db.select('core', 'google_accounts', 'select=*&revoked_at=is.null&started_at=not.is.null&order=last_sync_at.asc.nullsfirst') || [];
  const done = [];
  // The calendar is part of Tasks: with that switch off, nothing goes to or comes from their Google Calendar.
  const open = new Set(await openTo(list.map((a) => a.person_id), 'tasks', db));
  for (const acc of list.filter((a) => open.has(a.person_id))) { if (Date.now() > until) break; done.push(await syncAccount(acc, { db, env, fetchImpl, now, until })); }
  return { accounts: list.length, runs: done };
}
