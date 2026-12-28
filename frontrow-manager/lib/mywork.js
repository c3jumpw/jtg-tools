import { select, insert, patch, remove, json, UUID_RE } from './core.js';
import { selectIn, selectAll } from './paging.js';
import { myWork, loadItem, updateItem, statusesOf, canUseSales, canSeeSpace, dueDayOf } from './work.js';
import { opensKind } from './parts.js';
import { updateRecord } from './sales.js';
import { places, itemUrl } from './office-desk.js';
import { openAsks } from './asks.js';
import { schedule } from './events.js';
import { calendarNote } from './calendars.js';

/* MKC Core — My Work: one calm place to run the day (sql/014_core_my_work.sql).
 *
 *   today        everything My Work shows, in one call: the feed (lib/work.js
 *                myWork), today's lineup, and for super admins the decisions
 *                waiting on them, the digital team and today's Daily Sync
 *   lineup       the up-to-five items a person picks for a day
 *   someday      put an item away (out of My Work, the Inbox and email) or back
 *   complete     close a Work item in its project's first closed status
 *   reschedule   move many due dates at once: Work items and CRM tasks or
 *                follow-ups (through Sales, so the CRM's rules and log apply)
 *   done         Work items you closed in the last 14 days
 *   delegated    open Work items you made that someone else is doing
 *
 * The lineup and Someday need sql/014; readiness() says what is switched on,
 * and until then those answer 409 and My Work works without them. Every
 * function takes an optional db so tests can pass a fake. */

const REAL = { select, insert, patch, remove };
const bad = (msg) => json(400, { error: msg });
const NY_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const LINEUP_MAX = 5;

/** Today in New York, YYYY-MM-DD. */
export const nyToday = (now = Date.now()) => NY_DAY.format(new Date(now));

/** Which parts of sql/014 are in the database: { lineup, someday, folders }. */
export async function readiness(db = REAL) {
  const probe = async (table, query) => { try { await db.select('core', table, query); return true; } catch { return false; } };
  const [lineup, someday, folders] = await Promise.all([
    probe('work_lineup', 'select=person_id&limit=1'),
    probe('work_items', 'select=someday_at&limit=1'),
    probe('work_folders', 'select=id&limit=1')
  ]);
  return { lineup, someday, folders };
}

async function audit(db, session, action, entityId, detail) {
  try {
    await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'work', action, entity: 'work_item', entity_id: entityId ? String(entityId) : null, detail: detail || {} });
  } catch (e) {
    console.error('work audit failed', action, e && e.message);
  }
}

/** A thrown answer (a Response) or error as plain words. */
async function reason(e) {
  if (e instanceof Response) {
    try { return (await e.clone().json()).error || `Refused (${e.status}).`; } catch { return `Refused (${e.status}).`; }
  }
  return (e && e.message) || 'Something went wrong.';
}

/* ---------- today ---------- */

/** Everything My Work shows. */
export async function today(session, db = REAL, now = Date.now()) {
  const day = nyToday(now);
  const ready = await readiness(db);
  const { items } = await myWork(session, db, { someday: ready.someday });
  const out = { day, ready, items, lineup: ready.lineup && session.personId ? await lineupFor(session, day, db) : [] };
  // What needs their input (lib/asks.js): the count, and the first few to show.
  try { const { asks } = await openAsks(session, { db, now }); out.asks = { count: asks.length, first: asks.slice(0, 3).map((a) => a.question) }; }
  catch (e) { console.error('asks read failed', e && e.message); out.asks = { count: 0, first: [] }; }
  // What's on today and tomorrow, and whether Google Calendar needs them (lib/events.js, lib/calendars.js).
  try { [out.schedule, out.google] = await Promise.all([schedule(session, day), calendarNote(session)]); }
  catch (e) { console.error('schedule read failed', e && e.message); out.schedule = []; }
  if (session.role === 'super_admin') {
    const desk = await deskItems(db);
    const [team, daily] = await Promise.all([digitalTeam(db, now, desk, day), dailySync(db, day, desk)]);
    Object.assign(out, { team, daily });
  }
  return out;
}

const STAFF = /^staff\s*[·•.-]\s*(.+?)\s*\(([^)]+)\)\s*$/i;

/**
 * The office's desk in the Work space (sql/012): its places, and the items in
 * them. Empty before the desk exists. The assistants file here once the
 * office's routing map points at MKC Core, so the panel reads both places.
 */
async function deskItems(db) {
  let pl;
  try { pl = await places(db); } catch (e) { console.error('office desk read failed', e && e.message); return { pl: null, items: [] }; }
  if (!pl.ready) return { pl, items: [] };
  const items = await db.select('core', 'work_items', `select=id,project_id,title,status,closed,due_at,due_has_time,created_at,fields,archived,clickup_id&project_id=in.(${[...pl.byProject.keys()].join(',')})&archived=eq.false&order=created_at.desc&limit=2000`) || [];
  return { pl, items };
}

/**
 * The digital team: each assistant's home (the ClickUp copy's home list and
 * the Work desk's home project, added together), what's open and overdue
 * there, and when it last reported (the Run Log copy, or its latest filing
 * on the desk, whichever is newer).
 */
async function digitalTeam(db, now, desk, day) {
  const lists = await db.select('core', 'lists', 'select=id,name,kind,staff_code&active=eq.true&kind=in.(staff_home,office_run_log)') || [];
  const homes = lists.filter((l) => l.kind === 'staff_home');
  // ClickUp copies of items carried onto the desk (sql/016) count once, as the desk's.
  const carried = new Set(desk.items.map((i) => i.clickup_id).filter(Boolean));
  const open = (homes.length ? await db.select('core', 'tasks', `select=list_id,due_at,clickup_id&list_id=in.(${homes.map((l) => l.id).join(',')})&closed=eq.false&gone=eq.false&archived=eq.false&limit=5000`) || [] : [])
    .filter((t) => !carried.has(t.clickup_id));
  const runLists = lists.filter((l) => l.kind === 'office_run_log');
  const runs = runLists.length ? await db.select('core', 'tasks', `select=name,clickup_created_at&list_id=in.(${runLists.map((l) => l.id).join(',')})&gone=eq.false&order=clickup_created_at.desc&limit=500`) || [] : [];
  const iso = new Date(now).toISOString();
  const team = new Map();
  const member = (code, name) => {
    const key = String(code || '').toUpperCase();
    if (!team.has(key)) team.set(key, { name: name || key, code: key, open: 0, overdue: 0, last_run: null });
    const m = team.get(key);
    if (name && m.name === key) m.name = name;
    return m;
  };
  const later = (a, b) => (!a ? b || null : !b ? a : a > b ? a : b);
  for (const l of homes) {
    const m = STAFF.exec(l.name || '');
    const who = member(m ? m[2] : l.staff_code || l.name, m ? m[1] : l.name);
    const mine = open.filter((t) => t.list_id === l.id);
    who.open += mine.length;
    who.overdue += mine.filter((t) => t.due_at && t.due_at < iso).length;
  }
  for (const r of runs) {
    const code = String(r.name || '').split(' · ')[0].trim().toUpperCase();
    if (code && team.has(code)) team.get(code).last_run = later(team.get(code).last_run, r.clickup_created_at);
  }
  if (desk.pl && desk.pl.ready) {
    const projects = await db.select('core', 'work_projects', `select=id,name&id=in.(${[...desk.pl.byProject.keys()].join(',')})`) || [];
    for (const [key, pid] of desk.pl.byKey.entries()) {
      if (!key.startsWith('home:')) continue;
      const p = projects.find((x) => x.id === pid);
      const m = STAFF.exec((p && p.name) || '');
      const who = member(key.slice(5), m ? m[1] : null);
      const mine = desk.items.filter((i) => i.project_id === pid && !i.closed);
      who.open += mine.length;
      who.overdue += mine.filter((i) => i.due_at && dueDayOf(i) < day).length;
    }
    for (const i of desk.items) {
      const bot = i.fields && i.fields.office_bot ? String(i.fields.office_bot).toUpperCase() : '';
      if (bot && team.has(bot)) team.get(bot).last_run = later(team.get(bot).last_run, i.created_at);
    }
  }
  return [...team.values()].sort((a, b) => b.open - a.open || a.name.localeCompare(b.name));
}

/** Today's Daily Sync entries (the morning brief, sweeps, the evening wrap), done or not: the ClickUp copy's and the Work desk's. */
async function dailySync(db, day, desk) {
  const lists = await db.select('core', 'lists', 'select=id&active=eq.true&kind=eq.office_daily_sync') || [];
  const from = new Date(Date.parse(`${day}T00:00:00Z`) - 864e5).toISOString();
  const to = new Date(Date.parse(`${day}T00:00:00Z`) + 2 * 864e5).toISOString();
  const rows = lists.length ? await db.select('core', 'tasks', `select=id,clickup_id,name,status,closed,url,due_at&list_id=in.(${lists.map((l) => l.id).join(',')})&gone=eq.false&due_at=gte.${from}&due_at=lt.${to}&order=due_at.asc&limit=50`) || [] : [];
  const carried = new Set(desk.items.map((i) => i.clickup_id).filter(Boolean));
  const out = rows.filter((t) => dueDayOf(t) === day && !carried.has(t.clickup_id)).map((t) => ({ id: t.id, name: t.name, status: t.status, closed: Boolean(t.closed), url: t.url || null }));
  const syncProject = desk.pl && desk.pl.ready ? desk.pl.byKey.get('daily-sync') : null;
  if (syncProject) {
    for (const i of desk.items.filter((x) => x.project_id === syncProject && x.due_at && dueDayOf(x) === day).sort((a, b) => String(a.due_at).localeCompare(String(b.due_at)))) {
      out.push({ id: i.id, name: i.title, status: i.status, closed: Boolean(i.closed), url: itemUrl(i) });
    }
  }
  return out;
}

/* ---------- the lineup ---------- */

/** A person's lineup for a day, each entry with its title and whether it's done. */
export async function lineupFor(session, day, db = REAL) {
  const rows = await db.select('core', 'work_lineup', `select=ref_id,source,sort&person_id=eq.${session.personId}&day=eq.${day}&order=sort.asc`) || [];
  if (!rows.length) return [];
  const workIds = rows.filter((r) => r.source === 'work').map((r) => r.ref_id);
  const crmIds = rows.filter((r) => r.source === 'crm').map((r) => r.ref_id);
  const items = workIds.length ? await db.select('core', 'work_items', `select=id,title,closed,archived,project_id,priority,due_at,due_has_time&id=in.(${workIds.join(',')})`) || [] : [];
  const projects = items.length ? await db.select('core', 'work_projects', `select=id,name,space_id&id=in.(${[...new Set(items.map((i) => i.project_id))].join(',')})`) || [] : [];
  const spaces = projects.length ? await db.select('core', 'work_spaces', `select=*&id=in.(${[...new Set(projects.map((p) => p.space_id))].join(',')})`) || [] : [];
  const tasks = crmIds.length ? await db.select('core', 'tasks', `select=id,name,closed,gone,clickup_id,list_id,priority,due_at&id=in.(${crmIds.join(',')})`) || [] : [];
  const lists = tasks.length ? await db.select('core', 'lists', `select=id,name,kind&id=in.(${[...new Set(tasks.map((t) => t.list_id))].join(',')})`) || [] : [];
  const KEY = { crm_tasks: 'crm-tasks', crm_leads: 'leads', crm_pipeline: 'pipeline', crm_contacts: 'contacts', crm_accounts: 'companies' };
  const out = [];
  for (const r of rows) {
    if (r.source === 'work') {
      const i = items.find((x) => x.id === r.ref_id);
      const p = i && projects.find((x) => x.id === i.project_id);
      const s = p && spaces.find((x) => x.id === p.space_id);
      if (!i || i.archived || !canSeeSpace(session, s)) continue;
      out.push({ ref_id: r.ref_id, source: 'work', title: i.title, closed: Boolean(i.closed), where: `${s.name} › ${p.name}`, priority: i.priority, due_day: dueDayOf(i) });
    } else {
      const t = tasks.find((x) => x.id === r.ref_id);
      const l = t && lists.find((x) => x.id === t.list_id);
      if (!t || t.gone || !l || !canUseSales(session) || (String(l.kind).startsWith('crm_') && !opensKind(session, l.kind))) continue;
      out.push({ ref_id: r.ref_id, source: 'crm', title: t.name, closed: Boolean(t.closed), where: l.name, priority: t.priority, due_day: dueDayOf(t), record: KEY[l.kind] && t.clickup_id ? { key: KEY[l.kind], id: t.clickup_id } : null });
    }
  }
  return out;
}

/** Adds to, takes from or reorders today's lineup. body: { action: add | remove | order, ref_id, source, ids }. */
export async function setLineup(session, body, db = REAL, now = Date.now()) {
  if (!session.personId) throw json(403, { error: 'Sign in as a team member to keep a lineup.' });
  if (!(await readiness(db)).lineup) throw json(409, { error: 'Today’s lineup switches on once the database change (migration 014) is applied.', code: 'not_ready' });
  const day = nyToday(now);
  const mine = `person_id=eq.${session.personId}&day=eq.${day}`;
  const have = await db.select('core', 'work_lineup', `select=ref_id,sort&${mine}&order=sort.asc`) || [];
  const action = String(body.action || '');
  if (action === 'order') {
    const ids = Array.isArray(body.ids) ? body.ids.map(String).filter((id) => have.some((r) => r.ref_id === id)) : [];
    for (let n = 0; n < ids.length; n++) await db.patch('core', 'work_lineup', `${mine}&ref_id=eq.${ids[n]}`, { sort: n });
    return { lineup: await lineupFor(session, day, db) };
  }
  const ref = String(body.ref_id || '');
  if (!UUID_RE.test(ref)) throw bad('Choose an item.');
  if (action === 'remove') {
    await db.remove('core', 'work_lineup', `${mine}&ref_id=eq.${ref}`);
    return { lineup: await lineupFor(session, day, db) };
  }
  if (action !== 'add') throw bad('Add, remove or order.');
  if (have.some((r) => r.ref_id === ref)) return { lineup: await lineupFor(session, day, db) };
  if (have.length >= LINEUP_MAX) throw json(409, { error: `Your lineup already has ${LINEUP_MAX}. Take one off first.`, code: 'full' });
  const source = body.source === 'crm' ? 'crm' : 'work';
  if (source === 'work') await loadItem(session, ref, db);
  else {
    if (!canUseSales(session)) throw json(403, { error: 'CRM tasks are for managers and super admins.' });
    const [t] = await db.select('core', 'tasks', `select=id,list_id,gone&id=eq.${ref}`) || [];
    const [l] = t ? await db.select('core', 'lists', `select=kind&id=eq.${t.list_id}`) || [] : [];
    if (!t || t.gone || !l || !String(l.kind).startsWith('crm_') || !opensKind(session, l.kind)) throw json(404, { error: 'That CRM record isn’t in MKC Core.' });
  }
  await db.insert('core', 'work_lineup', { person_id: session.personId, day, ref_id: ref, source, sort: have.length });
  return { lineup: await lineupFor(session, day, db) };
}

/* ---------- items ---------- */

/** Puts a Work item away for Someday ({ id, on: true }) or brings it back ({ on: false }). */
export async function setSomeday(session, body, db = REAL) {
  if (!(await readiness(db)).someday) throw json(409, { error: 'Someday switches on once the database change (migration 014) is applied.', code: 'not_ready' });
  const { item } = await loadItem(session, body.id, db);
  const on = body.on !== false;
  const [row] = await db.patch('core', 'work_items', `id=eq.${item.id}`, { someday_at: on ? new Date().toISOString() : null }) || [];
  await audit(db, session, on ? 'someday' : 'someday_back', item.id, { title: item.title });
  return { item: row || { ...item, someday_at: on ? new Date().toISOString() : null } };
}

/** Closes a Work item in its project's first closed status (a repeating one makes its next). */
export async function completeItem(session, body, db = REAL) {
  const { project } = await loadItem(session, body.id, db);
  const closed = statusesOf(project).find((s) => s.type === 'closed');
  if (!closed) throw bad('That project has no closed status.');
  return { item: await updateItem(session, { id: body.id, change: 'status', value: closed.name }, db) };
}

/**
 * Moves many due dates at once. body.moves: [{ source: work | crm, id, due, change? }]
 *   work  id = the Work item's id; due = YYYY-MM-DD or '' to clear
 *   crm   id = the record's ClickUp id; change = 'due' (a CRM task) or
 *         'next_action' (a lead or deal); saved through Sales
 * Each move is tried on its own; the answer says which went through.
 */
export async function reschedule(session, body, db = REAL) {
  const moves = Array.isArray(body.moves) ? body.moves : [];
  if (!moves.length) throw bad('Nothing to move.');
  if (moves.length > 60) throw bad('Move at most 60 at a time.');
  const results = [];
  for (const m of moves) {
    const due = String((m && m.due) || '');
    const id = String((m && m.id) || '');
    if (due && (!DAY_RE.test(due) || Number.isNaN(Date.parse(due)))) { results.push({ id, ok: false, error: 'Give the date as YYYY-MM-DD.' }); continue; }
    try {
      if (m.source === 'crm') {
        if (!canUseSales(session)) throw json(403, { error: 'CRM records are for managers and super admins.' });
        await updateRecord(session, { id, change: m.change === 'next_action' ? 'next_action' : 'due', value: due }, db);
      } else {
        await updateItem(session, { id, change: 'due', value: due }, db);
      }
      results.push({ id, ok: true });
    } catch (e) {
      results.push({ id, ok: false, error: await reason(e) });
    }
  }
  return { moved: results.filter((r) => r.ok).length, results };
}

/** Work items assigned to you that were closed in the last 14 days, newest first. */
export async function myDone(session, db = REAL, now = Date.now()) {
  if (!session.personId) return { items: [] };
  const since = new Date(now - 14 * 864e5).toISOString();
  let rows;
  try {
    // One read (sql/028), however many items were ever theirs.
    rows = await db.select('core', 'work_assigned', `select=id,project_id,title,status,completed_at&person_id=eq.${session.personId}&closed=eq.true&archived=eq.false&completed_at=gte.${since}&order=completed_at.desc&limit=500`) || [];
  } catch (e) {
    if (!(e && (e.status === 404 || e.status === 400 || /PGRST20[0-9]|42P01|does not exist/.test(String(e.body || e.message || ''))))) throw e;
    const mine = await selectAll(db, 'core', 'work_assignees', `select=item_id&person_id=eq.${session.personId}&order=item_id.asc`);
    rows = (await selectIn(db, 'core', 'work_items', 'select=id,project_id,title,status,completed_at&closed=eq.true&archived=eq.false', 'id', mine.map((r) => r.item_id)))
      .filter((i) => i.completed_at && i.completed_at >= since).sort((a, b) => String(b.completed_at).localeCompare(String(a.completed_at))).slice(0, 500);
  }
  return { items: await withPlaces(session, rows, db, (i) => ({ id: i.id, title: i.title, status: i.status, completed_at: i.completed_at })) };
}

/** Open Work items you made that are assigned to other people (and not to you). */
export async function delegated(session, db = REAL) {
  if (!session.personId) return { items: [] };
  const rows = await db.select('core', 'work_items', `select=id,project_id,title,status,priority,due_at,due_has_time,updated_at&created_by=eq.${session.personId}&closed=eq.false&archived=eq.false&order=updated_at.desc&limit=500`) || [];
  if (!rows.length) return { items: [] };
  const who = await selectIn(db, 'core', 'work_assignees', 'select=item_id,person_id', 'item_id', rows.map((r) => r.id), { order: 'item_id.asc,person_id.asc' });
  const people = await selectIn(db, 'core', 'people', 'select=id,full_name,email', 'id', [...new Set(who.map((w) => w.person_id))]);
  const name = (id) => { const p = people.find((x) => x.id === id); return p ? p.full_name || p.email : 'Someone'; };
  const theirs = rows.filter((r) => {
    const ids = who.filter((w) => w.item_id === r.id).map((w) => w.person_id);
    return ids.length && !ids.includes(session.personId);
  });
  return {
    items: await withPlaces(session, theirs, db, (i) => ({
      id: i.id, title: i.title, status: i.status, priority: i.priority, due_day: dueDayOf(i), updated_at: i.updated_at,
      assignees: who.filter((w) => w.item_id === i.id).map((w) => name(w.person_id))
    }))
  };
}

/** Keeps the items in spaces this person can see, with "Space › Project". */
async function withPlaces(session, rows, db, shape) {
  if (!rows.length) return [];
  const projects = await selectIn(db, 'core', 'work_projects', 'select=id,name,space_id,archived', 'id', [...new Set(rows.map((r) => r.project_id))]);
  const spaces = await selectIn(db, 'core', 'work_spaces', 'select=*', 'id', [...new Set(projects.map((p) => p.space_id))]);
  const projectOf = new Map(projects.map((p) => [p.id, p]));
  const spaceOf = new Map(spaces.map((x) => [x.id, x]));
  const out = [];
  for (const r of rows) {
    const p = projectOf.get(r.project_id);
    const s = p && spaceOf.get(p.space_id);
    if (!p || p.archived || !canSeeSpace(session, s)) continue;
    out.push({ ...shape(r), where: `${s.name} › ${p.name}`, project_id: p.id });
  }
  return out;
}
