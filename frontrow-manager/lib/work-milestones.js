import { json, clean, UUID_RE } from './core.js';
import { selectIn } from './paging.js';
import { statusesOf, WORK_TZ } from './work.js';

/* MKC Core — milestones on a project's dashboard, and what makes it a big project.
 *
 * MK, Dec 28: "is Core set up for us to really manage big projects correctly?
 * Be ambitious but don't create more complexity and friction." So there is no
 * new kind of thing. A big project is a list with a dashboard and one switch,
 * and it lives in the column the dashboard already has (sql/052):
 *
 *   { ..., big, not_big, title, starts_on, dates_draft,
 *     milestones: [{ id, title, due_on, done_on?, counts?: { list, status? } | { label } }] }
 *
 * A milestone points at work that already exists, and moves nothing: every
 * item of a list, or the items with a label, in the project's own space. When
 * all of them are finished the milestone is done, so whoever closes the items
 * (an assistant or a person) keeps it current. One that counts nothing is
 * ticked by hand. It stays inside one space so that everyone who can open the
 * project may see everything it counts. */

const DAY = 864e5;
const NY = new Intl.DateTimeFormat('en-CA', { timeZone: WORK_TZ });
const bad = (msg) => json(400, { error: msg });
export const MAX_BIG = 5;
export const MIN_MILESTONES = 3;
export const MAX_MILESTONES = 5;
const LABEL = /^[\p{L}\p{N}][\p{L}\p{N} _.&/-]{0,39}$/u;
const at = (day) => Date.parse(`${day}T12:00:00Z`);
export const daysBetween = (a, b) => Math.round((at(b) - at(a)) / DAY);

function day(v, what) {
  const s = String(v ?? '').trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00Z`) : null;
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw bad(`${what} needs a day, like 2027-01-31.`);
  return s;
}

/** The milestones as they are kept, soonest first, or a 400 that says what is wrong. */
export async function cleanMilestones(list, space, db) {
  if (!Array.isArray(list)) throw bad('Give the list of milestones.');
  if (list.length > MAX_MILESTONES) throw bad(`A project has up to ${MAX_MILESTONES} milestones.`);
  const lists = list.some((m) => m && m.counts && m.counts.list) ? await db.select('core', 'work_projects', `select=id,kind,statuses&space_id=eq.${space.id}&archived=eq.false`) || [] : [];
  return list.map((m) => {
    const title = clean(m && m.title, 90);
    if (!title) throw bad('Give each milestone a name.');
    const out = { title, due_on: day(m.due_on, `“${title}”`) };
    const c = m.counts || null;
    if (c && c.list) {
      const l = UUID_RE.test(String(c.list)) ? lists.find((p) => p.id === c.list) : null;
      if (!l) throw bad(`Pick a list from the same space for “${title}”.`);
      out.counts = { list: l.id };
      if (c.status) {
        const s = statusesOf(l).find((x) => x.name.toLowerCase() === String(c.status).trim().toLowerCase());
        if (!s) throw bad(`Pick a status that list has for “${title}”.`);
        out.counts.status = s.name;
      }
    } else if (c) {
      const label = String(c.label || '').trim().toLowerCase();
      if (!LABEL.test(label)) throw bad(`Type the label for “${title}”: letters, digits, spaces and dashes.`);
      out.counts = { label };
    } else if (m.done_on) {
      out.done_on = day(m.done_on, `“${title}”`);
      if (out.done_on > NY.format(new Date())) throw bad(`“${title}” can’t be done on a day that hasn’t come yet.`);
    }
    return out;
  }).sort((a, b) => a.due_on.localeCompare(b.due_on)).map((m, n) => ({ id: `s${n + 1}`, ...m }));
}

/** The part of a dashboard's settings this file owns, safe to use whatever is kept. */
export function milestonesOf(d) {
  const ok = (m) => m && typeof m === 'object' && m.title && /^\d{4}-\d{2}-\d{2}$/.test(String(m.due_on));
  return {
    big: Boolean(d && d.big === true), title: String((d && d.title) || ''), starts_on: (d && d.starts_on) || null, dates_draft: Boolean(d && d.dates_draft === true), not_big: Boolean(d && d.not_big === true),
    milestones: (d && Array.isArray(d.milestones) ? d.milestones : []).filter(ok).slice(0, MAX_MILESTONES).sort((a, b) => a.due_on.localeCompare(b.due_on))
  };
}

/** Refuses a big project that isn't ready to be one, and a sixth. */
export async function checkBig(project, next, db) {
  const last = next.milestones[next.milestones.length - 1];
  if (last && next.ends_on && last.due_on > next.ends_on) throw bad(`“${last.title}” is after the end date. Move one of them.`);
  if (!next.big || !next.on) return;
  if (!next.goal) throw bad('A big project needs its goal in a sentence.');
  if (!next.ends_on) throw bad('A big project needs an end date.');
  if (next.milestones.length < MIN_MILESTONES) throw bad(`A big project has ${MIN_MILESTONES} to ${MAX_MILESTONES} milestones.`);
  const others = (await bigRows(db)).filter((p) => p.id !== project.id);
  if (others.length >= MAX_BIG) throw json(409, { error: `Big Projects holds ${MAX_BIG}. Take one off first.`, code: 'full' });
}

/** Every list that is a big project now, whoever may see it. */
export async function bigRows(db) {
  const rows = await db.select('core', 'work_projects', 'select=*&archived=eq.false&dashboard=not.is.null&order=name.asc') || [];
  return rows.filter((p) => p.dashboard && p.dashboard.on === true && p.dashboard.big === true);
}

/** Where each milestone stands on a day: done, late, pace or next.
 *  Late: its day has passed, or it counts items and is clearly behind an even pace.
 *  Pace: it is the one being worked on, and it keeps up. It runs from the milestone before it (or the start) to its own day.
 *  Next: its turn hasn't come, or it counts nothing, so there is no pace to measure. */
export function standing(milestones, starts_on, today) {
  let from = starts_on || today;
  return milestones.map((m) => {
    const out = { ...m, days_left: daysBetween(today, m.due_on), state: 'next' };
    if (m.done) out.state = 'done';
    else if (m.due_on < today) out.state = 'late';
    else if (m.total && today >= from) {
      const expected = Math.floor((daysBetween(from, today) / (Math.max(0, daysBetween(from, m.due_on)) + 1)) * m.total + 1e-9);
      out.state = m.finished < expected ? 'late' : 'pace';
      if (out.state === 'late') out.expected = expected;
    }
    if (m.due_on > from) from = m.due_on;
    return out;
  });
}
export function overall(milestones, ends_on, today) {
  if (!milestones.length) return null;
  if (milestones.every((m) => m.state === 'done')) return 'done';
  if (milestones.some((m) => m.state === 'late') || (ends_on && ends_on < today)) return 'late';
  return milestones.some((m) => m.state === 'pace') ? 'pace' : 'next';
}

const COLS = 'select=id,project_id,parent_id,title,status,closed,tags,due_at,due_has_time,completed_at&archived=eq.false';

/** What each project's milestones count, and the items it covers (its own list's, and those its milestones count).
 *  rows: [{ project, space, settings }] → [{ milestones, state, own, covered }] in the same order. */
export async function bigFacts(rows, db, today = NY.format(new Date())) {
  const spaceIds = [...new Set(rows.map((r) => r.space.id))];
  const all = spaceIds.length ? await db.select('core', 'work_projects', `select=id,space_id&space_id=in.(${spaceIds.join(',')})&archived=eq.false`) || [] : [];
  const inSpace = (space, pid) => all.some((p) => p.id === pid && p.space_id === space.id);
  const counted = (r) => r.settings.milestones.map((m) => m.counts && m.counts.list).filter((id) => id && inSpace(r.space, id));
  const listIds = [...new Set(rows.flatMap((r) => [r.project.id, ...counted(r)]))];
  const items = listIds.length ? await selectIn(db, 'core', 'work_items', COLS, 'project_id', listIds, { order: 'id.asc' }) : [];
  const labels = new Map();
  for (const r of rows) {
    for (const m of r.settings.milestones) {
      const label = m.counts && m.counts.label;
      const key = `${r.space.id}:${label}`;
      if (!label || labels.has(key) || !LABEL.test(label)) continue;
      labels.set(key, await selectIn(db, 'core', 'work_items', `${COLS}&tags=cs.{${encodeURIComponent(label)}}`, 'project_id', all.filter((p) => p.space_id === r.space.id).map((p) => p.id), { size: 60, order: 'id.asc' }));
    }
  }
  const topOf = (pid) => { const mine = items.filter((i) => i.project_id === pid); const ids = new Set(mine.map((i) => i.id)); return mine.filter((i) => !i.parent_id || !ids.has(i.parent_id)); };
  return rows.map((r) => {
    const covered = new Map(topOf(r.project.id).map((i) => [i.id, i]));
    const own = [...covered.values()];
    const milestones = r.settings.milestones.map((m) => {
      const c = m.counts || null;
      if (!c) return { id: m.id, title: m.title, due_on: m.due_on, done: Boolean(m.done_on), done_on: m.done_on || null, total: 0, finished: 0, counts: null };
      const set = c.list ? (inSpace(r.space, c.list) ? topOf(c.list) : []) : labels.get(`${r.space.id}:${c.label}`) || [];
      set.forEach((i) => covered.set(i.id, i));
      const ready = set.filter((i) => (c.status ? i.status.toLowerCase() === c.status.toLowerCase() : i.closed));
      const done = set.length > 0 && ready.length === set.length;
      const last = done ? set.map((i) => i.completed_at).filter(Boolean).sort().pop() : null;
      return { id: m.id, title: m.title, due_on: m.due_on, done, done_on: last ? NY.format(new Date(last)) : null, total: set.length, finished: ready.length, counts: { ...c } };
    });
    const stood = standing(milestones, r.settings.starts_on, today);
    return { milestones: stood, state: overall(stood, r.settings.ends_on, today), own, covered: [...covered.values()] };
  });
}
