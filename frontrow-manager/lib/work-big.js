import { select, rpc, json } from './core.js';
import { selectIn } from './paging.js';
import { canUseWork, canSeeSpace, officeDeskProjects, spacesFor, WORK_TZ } from './work.js';
import { settingsOf, asksOn, waitsFrom } from './work-dashboard.js';
import { bigRows, bigFacts, daysBetween, MAX_BIG, MIN_MILESTONES, MAX_MILESTONES } from './work-milestones.js';

/* MKC Core — Big Projects, one page for the few that matter most (js/work-big.js).
 *
 *   bigProjects   GET ?view=big        whoever can open Work; a project shows to those who can open it
 *   bigPick       GET ?view=big_pick   what is suggested, and the lists that could become one (managers and super admins)
 *
 * Nothing is kept for this page alone. A project is on it when its dashboard
 * says so (lib/work-milestones.js), and every number is counted when it opens. */

const REAL = { select, rpc };
const NY = new Intl.DateTimeFormat('en-CA', { timeZone: WORK_TZ });
const DAY = 864e5;
/** The label on a suggestion an assistant made (sql/060). */
const IDEA = 'big-project-idea';
const CATCH_ALL = /\b(projects? (&|and) tasks?|tasks? (&|and) projects?|to[- ]?dos?)\b/i;

export async function bigProjects(session, db = REAL) {
  const visible = (await db.select('core', 'work_spaces', 'select=*&archived=eq.false') || []).filter((s) => canSeeSpace(session, s));
  const today = NY.format(new Date());
  const every = await bigRows(db);
  const rows = every.map((project) => ({ project, space: visible.find((s) => s.id === project.space_id), settings: settingsOf(project) })).filter((r) => r.space);
  const facts = rows.length ? await bigFacts(rows, db, today) : [];
  const [asks, mk] = await Promise.all([
    asksOn([...new Set(facts.flatMap((f) => f.covered.map((i) => i.id)))], db),
    db.rpc('core', 'hub_mk', {}).catch((e) => { console.error('hub_mk failed', e && e.message); return null; })
  ]);
  const projects = rows.map((r, n) => {
    const f = facts[n];
    const { waits } = waitsFrom(f.covered, asks, mk, Date.now());
    const last = f.covered.filter((i) => i.closed && i.completed_at).sort((a, b) => String(b.completed_at).localeCompare(String(a.completed_at)))[0];
    return {
      id: r.project.id, list: r.project.name, name: r.settings.title || r.project.name, space: { id: r.space.id, name: r.space.name },
      goal: r.settings.goal, starts_on: r.settings.starts_on, ends_on: r.settings.ends_on, dates_draft: r.settings.dates_draft,
      days_left: r.settings.ends_on ? daysBetween(today, r.settings.ends_on) : null,
      state: f.state, milestones: f.milestones,
      progress: { total: f.own.length, finished: f.own.filter((i) => i.closed).length },
      waits: { count: waits.length, items: waits.slice(0, 3) },
      last: last ? { id: last.id, title: last.title, completed_at: last.completed_at } : null
    };
  }).sort((a, b) => String(a.ends_on || '9').localeCompare(String(b.ends_on || '9')) || a.name.localeCompare(b.name));
  return { projects, today, may_edit: canUseWork(session), mine: Boolean(mk && mk === session.personId), max: MAX_BIG, used: every.length, least: MIN_MILESTONES, most: MAX_MILESTONES };
}

/** What Core and the assistants both go by when they ask "is this a big project?". It is written once,
 *  in the database (sql/060 core.big_test), so the two can't drift apart. Null before sql/060. */
async function theTest(db) {
  try { return await db.rpc('core', 'big_test', {}); } catch (e) { console.error('big_test failed', e && e.message); return null; }
}

/** The lists that could be a big project, and what is suggested. Core only suggests: a person decides.
 *  Core sees how long a list has gone on and how much is open in it; an assistant suggests work Core
 *  can't see (core.big_suggest). Whoever says yes writes the goal. */
export async function bigPick(session, db = REAL) {
  if (!canUseWork(session)) throw json(403, { error: 'Only managers and super admins can do that.' });
  const spaces = await spacesFor(session, db);
  const all = spaces.flatMap((s) => s.projects.map((p) => ({ ...p, space: s })));
  if (!all.length) return { lists: [], ideas: [], test: null };
  const [desk, kept, test] = await Promise.all([officeDeskProjects(db), db.select('core', 'work_projects', 'select=id,dashboard&archived=eq.false&dashboard=not.is.null'), theTest(db)]);
  const settings = new Map((kept || []).map((p) => [p.id, settingsOf(p)]));
  const is = (id, k) => Boolean(settings.get(id) && settings.get(id)[k]);
  const lists = all.filter((p) => !desk.has(p.id) && !['ideas', 'requests'].includes(p.kind) && !(is(p.id, 'big') && is(p.id, 'on')));
  const [items, notes] = await Promise.all([
    lists.length ? selectIn(db, 'core', 'work_items', 'select=id,project_id,created_at,updated_at&archived=eq.false&closed=eq.false&parent_id=is.null', 'project_id', lists.map((l) => l.id), { order: 'id.asc' }) : [],
    selectIn(db, 'core', 'work_items', `select=id,project_id,title,fields,recorded_by,created_at&archived=eq.false&closed=eq.false&tags=cs.{${IDEA}}`, 'project_id', all.map((p) => p.id), { order: 'id.asc' })
  ]);
  const now = Date.now();
  const text = (v, n) => String(v || '').slice(0, n);
  return {
    test: test && { words: test.words },
    ideas: notes.filter((i) => i.fields && i.fields.big).map((i) => {
      const b = i.fields.big;
      return { id: i.id, name: text(b.name, 60), goal: text(b.goal, 500), weeks: Number(b.weeks) || 0, tasks: Number(b.tasks) || 0, waiting: text(b.waiting, 120), by: i.recorded_by || null, space: all.find((p) => p.id === i.project_id).space.slug };
    }),
    lists: lists.map((l) => {
      const mine = items.filter((i) => i.project_id === l.id);
      const weeks = mine.length ? Math.floor((now - Math.min(...mine.map((i) => Date.parse(i.created_at)))) / (7 * DAY)) : 0;
      const quiet = mine.length ? (now - Math.max(...mine.map((i) => Date.parse(i.updated_at)))) / DAY : Infinity;
      // Never suggested: a members-only space, which is somebody's own, and a list that holds a bit of everything.
      const oneThing = l.kind === 'tasks' && !CATCH_ALL.test(l.name);
      return { id: l.id, name: l.name, space: l.space.name, tasks: mine.length, weeks, likely: Boolean(test) && oneThing && !l.space.members_only && !is(l.id, 'not_big') && weeks >= test.weeks && mine.length >= test.tasks && quiet <= test.quiet_days };
    }).sort((a, b) => b.likely - a.likely || a.space.localeCompare(b.space) || a.name.localeCompare(b.name))
  };
}
