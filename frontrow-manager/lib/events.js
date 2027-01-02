import { select, insert, patch, remove, rpc, json, clean, cleanBlock, UUID_RE } from './core.js';
import { selectAll, selectIn } from './paging.js';
import { canOpenWork, canSeeSpace, loadWorkAccess } from './work.js';
import { pushOne, routeFor, nyMidnight, nyDay } from './calendar-sync.js';

/* MKC Core — events and trips (core.events, sql/033) in My Work: what's on,
 * and making, changing and cancelling one. What an assistant records and what
 * comes from Google Calendar (lib/calendar-sync.js) are the same entries.
 *
 * Whoever sees an event's space sees it and can change it, as with a Work item.
 * One marked locked is Google's to change (someone else's meeting, or a calendar
 * that only comes in): here it only takes a reminder and another space. */

const DB = { select, insert, patch, remove, rpc };
const DAY = 864e5;
const bad = (error, status = 400) => json(status, { error });
const COLS = 'id,mkc_id,space_id,kind,title,notes,starts_at,ends_at,all_day,remind_at,reminded_at,place,link,guests,tags,owner_person_id,client_company_id,parent_id,calendar_id,status,recorded_by,came_from,created_by,updated_at';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const notApplied = (e) => Boolean(e && (e.status === 404 || e.status === 400) && /PGRST20[0-9]|42P01|42703|does not exist/i.test(String(e.body || e.message || '')));

async function seenSpaces(session, db) {
  if (!canOpenWork(session)) throw json(403, { error: 'Your calendar is open to the MKC team.' });
  await loadWorkAccess(session, db);
  return new Map(((await db.select('core', 'work_spaces', 'select=*&archived=eq.false&order=sort.asc')) || []).filter((s) => canSeeSpace(session, s)).map((s) => [s.id, s]));
}

/** Events as the page shows them: their space, whose, and where they stand with Google. */
async function dress(session, rows, spaces, db) {
  if (!rows.length) return [];
  let links = [], cals = [];
  // Before sql/042 these columns and tables aren't there: events still show.
  try {
    links = await selectIn(db, 'core', 'calendar_links', 'select=event_id,google_calendar,html_link,meet_link,locked,state', 'event_id', rows.map((e) => e.id));
    cals = links.length && session.personId ? await db.select('core', 'calendars', `select=id,google_id,name,color&person_id=eq.${session.personId}`) || [] : [];
  } catch (e) { if (!notApplied(e)) throw e; }
  const link = new Map(links.map((l) => [l.event_id, l])), cal = new Map(cals.map((c) => [c.google_id, c]));
  const owners = [...new Set(rows.map((e) => e.owner_person_id).filter((id) => id && id !== session.personId))];
  const people = new Map((await selectIn(db, 'core', 'people', 'select=id,full_name', 'id', owners)).map((p) => [p.id, p.full_name]));
  return rows.map((e) => {
    const l = link.get(e.id), c = l && cal.get(l.google_calendar);
    return {
      id: e.id, mkc_id: e.mkc_id, kind: e.kind, title: e.title, notes: e.notes || '', starts_at: e.starts_at, ends_at: e.ends_at, all_day: Boolean(e.all_day),
      day: nyDay(e.starts_at), last_day: nyDay(Math.max(Date.parse(e.starts_at), Date.parse(e.ends_at) - 1000)),
      remind_at: e.remind_at && !e.reminded_at ? e.remind_at : null, place: e.place || null, link: e.link || null, guests: e.guests || [], tags: e.tags || [], status: e.status,
      space_id: e.space_id, space: (spaces.get(e.space_id) || {}).name || '', mine: Boolean(e.owner_person_id && e.owner_person_id === session.personId), owner: people.get(e.owner_person_id) || null,
      google: l ? { url: l.html_link && /^https:\/\/(www|calendar)\.google\.com\//.test(l.html_link) ? l.html_link : null, locked: Boolean(l.locked), meet: Boolean(l.meet_link && l.meet_link === e.link), calendar: c ? c.name : null, calendar_id: c ? c.id : null, color: c ? c.color : null } : null
    };
  });
}

/** What's on between two days (YYYY-MM-DD, New York's, both counted), theirs and what else their spaces show. */
export async function eventsBetween(session, from, to, db = DB) {
  const spaces = await seenSpaces(session, db);
  if (!DAY_RE.test(String(from)) || !DAY_RE.test(String(to)) || from > to) throw bad('Which days?');
  if ((Date.parse(to) - Date.parse(from)) / DAY > 400) throw bad('That’s more than a year. Ask for fewer days.');
  if (!spaces.size) return [];
  const a = nyMidnight(from), b = new Date(Date.parse(nyMidnight(to)) + DAY).toISOString();
  const rows = await selectAll(db, 'core', 'events', `select=${COLS}&status=eq.on&starts_at=lt.${encodeURIComponent(b)}&ends_at=gte.${encodeURIComponent(a)}&space_id=in.(${[...spaces.keys()].join(',')})&order=starts_at.asc,id.asc`, { max: 5000 });
  // One that ends at midnight isn't on the next day.
  return (await dress(session, rows, spaces, db)).filter((e) => e.last_day >= from && e.day <= to);
}

/** Today and tomorrow, for My Work's Today: theirs only. */
export async function schedule(session, day, db = DB) {
  try { return (await eventsBetween(session, day, new Date(Date.parse(`${day}T12:00:00Z`) + DAY).toISOString().slice(0, 10), db)).filter((e) => e.mine && e.kind !== 'note'); }
  catch (e) { if (e instanceof Response || notApplied(e)) return []; throw e; }
}

async function one(session, id, spaces, db) {
  if (!UUID_RE.test(String(id || ''))) throw bad('Which event?');
  const [e] = await db.select('core', 'events', `select=${COLS}&id=eq.${id}`) || [];
  if (!e || !spaces.has(e.space_id)) throw json(404, { error: 'That event isn’t there any more.' });
  return e;
}

/** One event as the page shows it, in a space they see. Not a cancelled one. */
export async function oneEvent(session, id, db = DB) {
  const spaces = await seenSpaces(session, db);
  const e = await one(session, id, spaces, db);
  if (e.status !== 'on') throw json(404, { error: 'That event isn’t there any more.' });
  return (await dress(session, [e], spaces, db))[0];
}

/** What the event window needs: the spaces to choose from, their calendars, and where new ones go. */
export async function eventChoices(session, db = DB) {
  const spaces = await seenSpaces(session, db);
  let home = null, calendars = [], routes = [];
  if (session.personId) {
    try {
      home = await db.rpc('core', 'calendar_home', { p_person: session.personId });
      const [acc] = await db.select('core', 'google_accounts', `select=id&person_id=eq.${session.personId}&revoked_at=is.null&started_at=not.is.null`) || [];
      if (acc) calendars = (await db.select('core', 'calendars', `select=id,name,color,role&account_id=eq.${acc.id}&mode=eq.both&order=name.asc`) || []).filter((c) => ['owner', 'writer'].includes(c.role)).map(({ role, ...c }) => c);
      if (calendars.length) routes = await db.select('core', 'calendar_routes', `select=kind,key,calendar_id&person_id=eq.${session.personId}`) || [];
    } catch (e) { if (!notApplied(e)) throw e; }
  }
  // Their own space may have been made just now.
  if (home && !spaces.has(home)) { const [s] = await db.select('core', 'work_spaces', `select=*&id=eq.${home}`) || []; if (s) spaces.set(s.id, s); }
  return { spaces: [...spaces.values()].map((s) => ({ id: s.id, name: s.name, members_only: Boolean(s.members_only), private: Boolean(s.private) })), home, calendars, usual: Object.fromEntries([...spaces.keys()].map((id) => [id, routeFor(routes, { spaceId: id })])) };
}

const instant = (v) => { const t = Date.parse(String(v || '')); return Number.isFinite(t) && /T.*(Z|[+-]\d\d:?\d\d)$/.test(String(v)) ? new Date(t).toISOString() : null; };

/** The times of an event from the form: days for an all-day one (the last one counted), else instants. */
function times(b) {
  if (b.all_day) {
    const from = String(b.first_day || ''), to = String(b.last_day || from);
    if (!DAY_RE.test(from) || !DAY_RE.test(to)) throw bad('Choose the day.');
    if (to < from) throw bad('It ends before it starts.');
    const next = new Date(Date.parse(`${to}T12:00:00Z`) + DAY).toISOString().slice(0, 10);
    return { all_day: true, starts_at: nyMidnight(from), ends_at: nyMidnight(next) };
  }
  const starts = instant(b.starts_at), ends = instant(b.ends_at);
  if (!starts) throw bad('Choose when it starts.');
  if (!ends) throw bad('Choose when it ends.');
  if (ends < starts) throw bad('It ends before it starts.');
  return { all_day: false, starts_at: starts, ends_at: ends };
}

async function audit(db, session, action, id, detail) {
  try { await db.insert('core', 'audit_log', [{ actor_person_id: session.personId, tool: 'work', action, entity: 'event', entity_id: id, detail: detail || {} }]); } catch (e) { console.error('event audit failed', e && e.message); }
}

/** Saved in Core; now in Google, for whoever's event it is. { calendar } it is on, or { later: why } when it follows with the next run. */
async function send(e, how, db) {
  if (!e.owner_person_id || e.kind === 'note') return {};
  try { return (await pushOne(e.owner_person_id, e.id, { ...how, db })) || {}; }
  catch (x) { console.error('calendar push failed', x && x.message); return { later: 'Saved here. Google Calendar follows in a few minutes.' }; }
}

/** Makes an event, or changes one (body.id). Answers { event, google }. */
export async function saveEvent(session, body, db = DB) {
  const spaces = await seenSpaces(session, db), b = body || {};
  if (!session.personId) throw bad('Your account isn’t set up for events yet.', 409);
  const was = b.id ? await one(session, b.id, spaces, db) : null;
  if (was && was.status !== 'on') throw bad('That event was cancelled.', 409);
  let link = null;
  if (was) [link] = await db.select('core', 'calendar_links', `select=id,locked&event_id=eq.${was.id}`).catch(() => []) || [];
  const f = {};
  if (!was || !(link && link.locked)) {
    if (!was || 'title' in b) { f.title = clean(b.title, 300); if (!f.title) throw bad('Give it a title.'); }
    if (!was) f.kind = b.kind === 'trip' ? 'trip' : 'event'; else if (['event', 'trip'].includes(b.kind)) f.kind = b.kind;
    if (!was || 'starts_at' in b || 'first_day' in b) Object.assign(f, times(b));
    if ('notes' in b) f.notes = cleanBlock(b.notes, 20000) || '';
    if ('place' in b) f.place = clean(b.place, 300) || null;
    if ('link' in b) { const l = clean(b.link, 2000) || null; if (l && !/^https:\/\/\S+$/.test(l)) throw bad('A link starts with https://'); f.link = l; }
    if ('calendar_id' in b) {
      if (b.calendar_id && !(UUID_RE.test(String(b.calendar_id)) && ((await db.select('core', 'calendars', `select=id&id=eq.${b.calendar_id}&person_id=eq.${was ? was.owner_person_id : session.personId}&mode=eq.both`)) || []).length)) throw bad('That calendar isn’t there any more. Choose another.');
      f.calendar_id = b.calendar_id || null;
    }
  }
  if ('remind_at' in b) { const at = b.remind_at ? instant(b.remind_at) : null; if (b.remind_at && !at) throw bad('Choose when to be reminded.'); if (!was || at !== was.remind_at) Object.assign(f, { remind_at: at, reminded_at: null }); }
  if (!was || (b.space_id && b.space_id !== was.space_id)) {
    const home = b.space_id || await db.rpc('core', 'calendar_home', { p_person: session.personId });
    if (b.space_id && !spaces.has(b.space_id)) throw bad('You can’t put it in that space.', 403);
    f.space_id = home;
  }
  let e;
  if (was) {
    if (Object.keys(f).length) [e] = await db.patch('core', 'events', `id=eq.${was.id}`, f);
    e = e || was;
    await audit(db, session, 'event.changed', was.id, { fields: Object.keys(f) });
  } else {
    [e] = await db.insert('core', 'events', [{ ...f, status: 'on', owner_person_id: session.personId, created_by: session.personId, came_from: 'core' }]);
    await audit(db, session, 'event.made', e.id, {});
  }
  const google = await send(e, { tell: b.tell === true, meet: b.meet === true }, db);
  // Google may have added the meeting link.
  const after = await seenSpaces(session, db), [now] = await db.select('core', 'events', `select=${COLS}&id=eq.${e.id}`);
  if (!after.has(now.space_id)) after.set(now.space_id, { name: '' });
  return { event: (await dress(session, [now], after, db))[0], google };
}

/** Cancels an event: it leaves the calendars, here and in Google, and can be put back for as long as Google keeps it. */
export async function cancelEvent(session, body, db = DB) {
  const spaces = await seenSpaces(session, db), e = await one(session, body && body.id, spaces, db);
  const back = body.op === 'restore';
  const [link] = await db.select('core', 'calendar_links', `select=id,locked&event_id=eq.${e.id}`).catch(() => []) || [];
  if (link && link.locked) throw bad('Someone else runs this one in Google Calendar. Open it there to say no or remove it.', 409);
  const [now] = await db.patch('core', 'events', `id=eq.${e.id}`, { status: back ? 'on' : 'cancelled' });
  await audit(db, session, back ? 'event.restored' : 'event.cancelled', e.id, {});
  return { ok: true, google: await send(now, { tell: body.tell === true }, db) };
}
