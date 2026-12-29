import { select, patch, insert, rpc, json, clean, cleanBlock, UUID_RE } from './core.js';
import { cleanMilestones, milestonesOf, checkBig, bigFacts } from './work-milestones.js';
import { selectIn, selectAll } from './paging.js';
import { canUseWork, canSeeSpace, loadProject, statusesOf, dueDayOf, WORK_TZ } from './work.js';

/* MKC Core — a dashboard on a project in Work (sql/052).
 *
 * MK, Dec 27: "a feature of Core where projects can have their own specific
 * dashboard where we can come up with metrics for like big projects". Off until
 * a manager or super admin turns it on for a project. What they choose is one
 * column, core.work_projects.dashboard:
 *
 *   { on, goal, ends_on, metrics: [{ id, label, source, statuses?, target?, unit?, value?, as_of? }],
 *     milestones: [...], starts_on, big, title, dates_draft }       the last line: lib/work-milestones.js
 *
 * Everything else is counted from the project's own items when it is opened:
 * progress, what waits on MK, what is blocked, what was finished lately. The
 * numbers come from the fixed list in SOURCES, or are typed by hand with the
 * day they were true. There is no way to write a query.
 *
 * Whoever sees the project sees its dashboard (lib/work.js loadProject); an
 * item in a space they can't see is never named.
 *
 *   dashboard      GET ?view=dashboard&id=   (&setup=1: its settings, also while it is off, for whoever may change them)
 *   setDashboard   POST { op: 'dashboard', project, on?, goal?, ends_on?, metrics?, milestones?, big?, title? }  managers and super admins
 *
 * Assistants keep items on it current with core.project_report. */

const REAL = { select, patch, insert, rpc };
const bad = (msg) => json(400, { error: msg });
export const MAX_METRICS = 6;
export const LATELY_DAYS = 14;
const UNITS = ['', '$', '%', 'h'];
const DAY = 864e5;
const NY = new Intl.DateTimeFormat('en-CA', { timeZone: WORK_TZ });

/** The numbers Core can count. Each takes the facts gathered once in dashboard(). */
export const SOURCES = {
  items: { label: 'All items', count: (f) => f.top.length },
  open: { label: 'Open items', count: (f) => f.top.filter((i) => !i.closed).length },
  finished: { label: 'Finished items', count: (f) => f.top.filter((i) => i.closed).length },
  finished_week: { label: 'Finished in the last 7 days', count: (f) => f.top.filter((i) => i.closed && i.completed_at && Date.parse(i.completed_at) >= f.now - 7 * DAY).length },
  overdue: { label: 'Overdue items', count: (f) => f.overdue.length },
  status: { label: 'Items with a status you pick', count: (f, m) => f.top.filter((i) => m.statuses.includes(i.status.toLowerCase())).length },
  waiting: { label: 'Waits on MK', count: (f) => f.waits.length },
  blocked: { label: 'Blocked items', count: (f) => f.blocked.length },
  hours: { label: 'Hours tracked', unit: 'h', count: (f) => Math.round(f.minutes / 6) / 10 },
  runs_day: { label: 'Assistant runs in the last day', count: (f) => f.runs.length },
  failed_day: { label: 'Failed runs in the last day', count: (f) => f.runs.filter((r) => r.status === 'failed').length },
  typed: { label: 'A number you type', count: (f, m) => m.value }
};
/** What a new dashboard starts with. */
const STARTER = ['finished', 'open', 'overdue', 'waiting'].map((source, n) => ({ id: `m${n + 1}`, label: { finished: 'Finished', open: 'Open', overdue: 'Overdue', waiting: 'Waits on MK' }[source], source }));

/* ---------- what the owner chose ---------- */

export function dayOf(v, what) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00Z`) : null;
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw bad(`${what} is a day, like 2027-01-31.`);
  return s;
}
function numberOf(v, what) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || Math.abs(n) > 1e12) throw bad(`${what} has to be a number.`);
  return Math.round(n * 100) / 100;
}

/** The numbers as they are kept, or a 400 that says what is wrong with them. */
export function cleanMetrics(list, statuses) {
  if (!Array.isArray(list)) throw bad('Give the list of numbers.');
  if (list.length > MAX_METRICS) throw bad(`A dashboard shows up to ${MAX_METRICS} numbers.`);
  const names = new Map(statuses.map((s) => [s.name.toLowerCase(), s.name]));
  return list.map((m, n) => {
    const source = String((m && m.source) || '');
    if (!Object.hasOwn(SOURCES, source)) throw bad('Pick where each number comes from.');
    const label = clean(m.label, 40) || SOURCES[source].label;
    const out = { id: `m${n + 1}`, label, source };
    if (source === 'status') {
      out.statuses = [...new Set((Array.isArray(m.statuses) ? m.statuses : []).map((s) => String(s).trim().toLowerCase()))].filter((s) => names.has(s));
      if (!out.statuses.length) throw bad(`Pick at least one status for “${label}”.`);
    }
    if (source === 'typed') {
      out.value = numberOf(m.value, `“${label}”`);
      if (out.value === null) throw bad(`Type the number for “${label}”.`);
      out.as_of = dayOf(m.as_of, `The date of “${label}”`);
      if (!out.as_of) throw bad(`Say what day “${label}” was true.`);
      const unit = String(m.unit || '');
      if (!UNITS.includes(unit)) throw bad('Pick a unit from the list.');
      if (unit) out.unit = unit;
    }
    const target = numberOf(m.target, `The target of “${label}”`);
    if (target !== null) out.target = target;
    return out;
  });
}

/** What is kept, made safe to use: a status renamed since then, or anything unknown, drops out. */
export function settingsOf(project) {
  const d = project && project.dashboard && typeof project.dashboard === 'object' && !Array.isArray(project.dashboard) ? project.dashboard : null;
  if (!d) return { on: false, goal: '', ends_on: null, metrics: [], ...milestonesOf(null) };
  const metrics = (Array.isArray(d.metrics) ? d.metrics : []).filter((m) => m && Object.hasOwn(SOURCES, String(m.source))).slice(0, MAX_METRICS)
    .map((m) => (m.source === 'status' ? { ...m, statuses: Array.isArray(m.statuses) ? m.statuses : [] } : m));
  return { on: d.on === true, goal: String(d.goal || ''), ends_on: d.ends_on || null, metrics, ...milestonesOf(d) };
}

export async function setDashboard(session, body, db = REAL) {
  if (!canUseWork(session)) throw json(403, { error: 'Only managers and super admins can do that.' });
  const { project, space } = await loadProject(session, body.project, db);
  if (project.dashboard === undefined) throw json(409, { error: 'Dashboards switch on once the database change (migration 052) is applied.', code: 'not_ready' });
  const was = settingsOf(project);
  const next = { ...was };
  if (body.on !== undefined) next.on = body.on === true;
  if (body.goal !== undefined) next.goal = cleanBlock(body.goal, 500);
  if (body.ends_on !== undefined) next.ends_on = dayOf(body.ends_on, 'The end date');
  if (body.metrics !== undefined) next.metrics = cleanMetrics(body.metrics, statusesOf(project));
  else if (next.on && !was.on && !was.metrics.length) next.metrics = STARTER;
  if (body.title !== undefined) next.title = clean(body.title, 60);
  if (body.big !== undefined) next.big = body.big === true;
  // “Not a big project”: Core stops suggesting it.
  if (body.not_big !== undefined) next.not_big = body.not_big === true;
  if (next.big) next.not_big = false;
  if (body.milestones !== undefined) {
    next.milestones = await cleanMilestones(body.milestones, space, db);
    next.dates_draft = false; // a person has looked at the dates
  }
  // The timeline starts the day it is first given milestones.
  if (next.milestones.length && !next.starts_on) next.starts_on = NY.format(new Date());
  await checkBig(project, next, db);
  await db.patch('core', 'work_projects', `id=eq.${project.id}`, { dashboard: next });
  try {
    await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'work', action: 'dashboard', entity: 'work_project', entity_id: project.id, detail: { name: project.name, from: was, to: next } });
  } catch (e) { console.error('work audit failed', 'dashboard', e && e.message); }
  return { settings: next };
}

/* ---------- the dashboard itself ---------- */

const TAG = 'waiting-on-mk';
const waitsOnMk = (i) => (i.tags || []).includes(TAG) || /^wait(s|ing)? (on|for) (mk|mambay)$/i.test(i.status);
const isStuck = (i) => /^(blocked|stuck|on hold|waiting)$/i.test(i.status) || (i.tags || []).includes('blocked');

const line = (i, extra = {}) => ({ id: i.id, title: i.title, status: i.status, due_at: i.due_at, due_has_time: Boolean(i.due_has_time), ...extra });
const soonest = (a, b) => (a.due_at ? 0 : 1) - (b.due_at ? 0 : 1) || String(a.due_at || '').localeCompare(String(b.due_at || '')) || a.title.localeCompare(b.title);

/** The open questions and approvals on these items. */
export async function asksOn(ids, db) {
  return ids.length ? selectIn(db, 'core', 'work_comments', 'select=id,item_id,headline,body,deadline,ask_person_id,ask_name,snoozed_until,created_at&kind=in.(question,approval)&state=eq.open', 'item_id', ids, { order: 'id.asc' }) : [];
}

/** What waits on MK: open questions with nobody else named, then items marked as waiting on them. One line an item. */
export function waitsFrom(items, asks, mk, now) {
  const live = asks.filter((a) => !(a.snoozed_until && Date.parse(a.snoozed_until) > now));
  const forMk = live.filter((a) => !a.ask_name && (!a.ask_person_id || a.ask_person_id === mk));
  const waits = [];
  for (const i of items) {
    const mine = forMk.filter((a) => a.item_id === i.id);
    if (mine.length) waits.push(line(i, { due_at: mine.map((a) => a.deadline).filter(Boolean).sort()[0] || i.due_at, why: clean(mine[0].headline || mine[0].body, 200), questions: mine.length }));
    else if (!i.closed && waitsOnMk(i)) waits.push(line(i));
  }
  return { waits: waits.sort(soonest), live, forMk };
}

/** Open items that hold others up: Map(item id → [what holds it up]). An item this person can't see is not named. */
async function blockers(session, items, db) {
  const ids = items.filter((i) => !i.closed).map((i) => i.id);
  if (!ids.length) return new Map();
  const [by, from] = await Promise.all([
    selectIn(db, 'core', 'work_links', 'select=id,item_id,other_item_id&relation=eq.blocked_by&other_item_id=not.is.null', 'item_id', ids, { order: 'id.asc' }),
    selectIn(db, 'core', 'work_links', 'select=id,item_id,other_item_id&relation=eq.blocks', 'other_item_id', ids, { order: 'id.asc' })
  ]);
  const pairs = [...by.map((l) => [l.item_id, l.other_item_id]), ...from.map((l) => [l.other_item_id, l.item_id])];
  const here = new Map(items.map((i) => [i.id, i]));
  const far = [...new Set(pairs.map(([, o]) => o))].filter((id) => !here.has(id));
  const others = far.length ? await selectIn(db, 'core', 'work_items', 'select=id,title,closed,archived,project_id', 'id', far) : [];
  const projects = others.length ? await selectIn(db, 'core', 'work_projects', 'select=id,space_id,archived', 'id', [...new Set(others.map((o) => o.project_id))]) : [];
  const spaces = projects.length ? await selectIn(db, 'core', 'work_spaces', 'select=*', 'id', [...new Set(projects.map((p) => p.space_id))]) : [];
  for (const o of others) {
    const p = projects.find((x) => x.id === o.project_id);
    const s = p && !p.archived && spaces.find((x) => x.id === p.space_id);
    here.set(o.id, { ...o, title: s && canSeeSpace(session, s) ? o.title : null });
  }
  const out = new Map();
  for (const [id, other] of pairs) {
    const o = here.get(other);
    if (!o || o.closed || o.archived || id === other) continue;
    const list = out.get(id) || out.set(id, []).get(id);
    if (!list.some((x) => x.id === o.id)) list.push({ id: o.id, title: o.title || 'something outside this project' });
  }
  return out;
}

export async function dashboard(session, projectId, db = REAL, { setup = false } = {}) {
  const { project, space } = await loadProject(session, projectId, db);
  const settings = settingsOf(project);
  const mayEdit = canUseWork(session);
  if (setup && !settings.on && !settings.metrics.length) settings.metrics = STARTER;
  if (!settings.on && !(setup && mayEdit)) throw json(404, { error: 'This project has no dashboard.', code: 'off' });
  const statuses = statusesOf(project);
  const now = Date.now();
  const today = NY.format(new Date(now));
  const uses = (source) => settings.metrics.some((m) => m.source === source);

  const items = await selectAll(db, 'core', 'work_items', `select=id,parent_id,title,status,status_type,closed,tags,due_at,due_has_time,completed_at,updated_at&project_id=eq.${project.id}&archived=eq.false&order=id.asc`, { max: 20000 });
  const ids = items.map((i) => i.id);
  const byId = new Map(items.map((i) => [i.id, i]));
  const [asks, held, mk, runs, time] = await Promise.all([
    asksOn(ids, db),
    blockers(session, items, db),
    db.rpc('core', 'hub_mk', {}).catch((e) => { console.error('hub_mk failed', e && e.message); return null; }),
    uses('runs_day') || uses('failed_day') ? selectAll(db, 'core', 'agent_activity', `select=id,status&kind=eq.run&at=gte.${new Date(now - DAY).toISOString()}&detail->>project=eq.${project.id}&order=id.asc`) : [],
    uses('hours') && ids.length ? selectIn(db, 'core', 'work_time_entries', 'select=id,minutes', 'item_id', ids, { order: 'id.asc' }) : []
  ]);

  const { waits, live, forMk } = waitsFrom(items, asks, mk, now);

  // Blocked: held up by another item, waiting on somebody else's answer, or marked so.
  const people = [...new Set(live.filter((a) => !forMk.includes(a)).map((a) => a.ask_person_id).filter((id) => id && UUID_RE.test(id)))];
  const names = new Map((people.length ? await db.select('core', 'people', `select=id,full_name&id=in.(${people.join(',')})`) || [] : []).map((p) => [p.id, p.full_name]));
  const blocked = [];
  for (const i of items) {
    if (i.closed || waits.some((w) => w.id === i.id)) continue;
    const by = held.get(i.id);
    const other = live.find((a) => a.item_id === i.id && !forMk.includes(a));
    if (by) blocked.push(line(i, { why: `Needs ${by.map((b) => b.title).slice(0, 3).join(', ')}${by.length > 3 ? ` and ${by.length - 3} more` : ''} first` }));
    else if (other) blocked.push(line(i, { why: `Waits on ${other.ask_name || names.get(other.ask_person_id) || 'someone on the team'}` }));
    else if (isStuck(i)) blocked.push(line(i));
  }
  blocked.sort(soonest);

  const top = items.filter((i) => !i.parent_id || !byId.has(i.parent_id));
  const overdue = top.filter((i) => !i.closed && i.due_at && dueDayOf(i) < today);
  const lately = items.filter((i) => i.closed && i.completed_at && Date.parse(i.completed_at) >= now - LATELY_DAYS * DAY).sort((a, b) => String(b.completed_at).localeCompare(String(a.completed_at)));
  const [big] = settings.milestones.length ? await bigFacts([{ project, space, settings }], db, today) : [null];
  const lists = mayEdit ? await db.select('core', 'work_projects', `select=id,name,kind,statuses&space_id=eq.${space.id}&archived=eq.false&order=name.asc`) || [] : [];
  const facts = { now, top, overdue, waits, blocked, runs, minutes: time.reduce((n, t) => n + (t.minutes || 0), 0) };

  return {
    project: { id: project.id, name: project.name, statuses }, space: { id: space.id, name: space.name },
    settings, may_edit: mayEdit, mine: Boolean(mk && mk === session.personId), at: new Date(now).toISOString(),
    // Days from today to the end date: 0 is the last day, negative is past it.
    days_left: settings.ends_on ? Math.round((Date.parse(`${settings.ends_on}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / DAY) : null,
    progress: { total: top.length, finished: top.filter((i) => i.closed).length, overdue: overdue.length, by_status: statuses.map((s) => ({ name: s.name, type: s.type, color: s.color || null, count: top.filter((i) => i.status === s.name).length })) },
    metrics: settings.metrics.map((m) => ({ id: m.id, label: m.label, source: m.source, value: SOURCES[m.source].count(facts, m), unit: m.unit || SOURCES[m.source].unit || '', target: m.target ?? null, as_of: m.as_of || null })),
    waits: { count: waits.length, items: waits.slice(0, 20) },
    blocked: { count: blocked.length, items: blocked.slice(0, 20) },
    lately: { count: lately.length, days: LATELY_DAYS, items: lately.slice(0, 10).map((i) => ({ id: i.id, title: i.title, status: i.status, completed_at: i.completed_at })) },
    timeline: big && { starts_on: settings.starts_on, ends_on: settings.ends_on, today, state: big.state, milestones: big.milestones },
    ...(mayEdit ? { lists: lists.map((l) => ({ id: l.id, name: l.name, statuses: statusesOf(l).map((s) => s.name) })) } : {}),
    ...(mayEdit ? { sources: Object.entries(SOURCES).map(([id, s]) => ({ id, label: s.label })) } : {})
  };
}
