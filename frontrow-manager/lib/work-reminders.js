import { select } from './core.js';
import { selectIn, selectAll } from './paging.js';
import { sendEmail, staffEmail, undeliverable } from './mail.js';
import { managerUrl, openTo } from './notify.js';

/* The morning Work email (part of the daily job, lib/daily.js). Each person
 * with open Work items that are overdue or due today gets one email listing
 * them, overdue first. Switched off until a super admin ticks it in
 * Settings → Notifications (setting work_reminders). At most one email per
 * person per day: Resend drops a repeat with the same key. */

const DB = { select };
const MAX_LINES = 25;
const nyDay = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));

/** The New York day an item is due: a date-only due date is kept as midnight UTC of that day. */
export function dueDay(item) {
  if (!item.due_at) return null;
  return item.due_has_time ? nyDay(item.due_at) : String(item.due_at).slice(0, 10);
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/** One line per item: "Title (Project): overdue by 2 days" or "…: due today at 3:00 PM". */
export function itemLine(item, projectName, today) {
  const day = dueDay(item);
  const late = daysBetween(day, today);
  const at = item.due_has_time ? ` at ${new Date(item.due_at).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })}` : '';
  const when = late > 0 ? `overdue by ${plural(late, 'day')}` : `due today${at}`;
  return `${item.title}${projectName ? ` (${projectName})` : ''}: ${when}`;
}

/**
 * Who would get the morning Work email, and what it would say, without
 * sending anything. The daily job sends exactly this (sendWorkReminders);
 * Settings → Notifications shows it as a preview.
 *
 *   { today, emails: [{ person: { id, name, email }, overdue, dueToday,
 *     items, subject, intro, lines, url, mail }], unassigned, skipped }
 *
 * unassigned counts items due now that nobody is assigned to, so nobody is
 * told about them; skipped lists people with no address that takes mail.
 *
 * Items in a members-only space (sql/028) go only to assignees who are on
 * that space, and the preview (preview: true) leaves them out altogether,
 * since any super admin can open it: it says how many as `hidden`.
 */
export async function planWorkReminders({ db = DB, env = process.env, now = Date.now(), preview = false } = {}) {
  const today = nyDay(now);
  const plan = { today, emails: [], unassigned: 0, skipped: [] };
  // Anything due by the end of tomorrow UTC covers every item due today in New York.
  const until = new Date(Date.parse(`${today}T00:00:00Z`) + 2 * 86400000).toISOString();
  const items = (await selectAll(db, 'core', 'work_items', `select=id,project_id,title,due_at,due_has_time&closed=eq.false&archived=eq.false&due_at=lt.${until}&order=due_at.asc,id.asc`, { max: 10000 }))
    .filter((i) => { const d = dueDay(i); return d && d <= today; });
  if (!items.length) return plan;
  const projects = await selectIn(db, 'core', 'work_projects', 'select=id,space_id,name,kind,archived', 'id', [...new Set(items.map((i) => i.project_id))]);
  // Lightbulb lists (kind 'ideas') stay out, as in My Work: ideas aren't due.
  const project = new Map(projects.filter((p) => !p.archived && p.kind !== 'ideas').map((p) => [p.id, p]));
  // Members-only spaces: who is on each. Before sql/028 there are none.
  let closed = [];
  try { closed = await db.select('core', 'work_spaces', 'select=id&members_only=eq.true') || []; } catch { closed = []; }
  const onSpace = new Map(closed.map((s) => [s.id, new Set()]));
  if (closed.length) for (const m of await db.select('core', 'work_space_members', `select=space_id,person_id&space_id=in.(${closed.map((s) => s.id).join(',')})`) || []) onSpace.get(m.space_id).add(m.person_id);
  const closedSpaceOf = (i) => { const sid = project.get(i.project_id).space_id; return onSpace.has(sid) ? sid : null; };
  const all = items.filter((i) => project.has(i.project_id));
  const live = preview ? all.filter((i) => !closedSpaceOf(i)) : all;
  if (preview && all.length !== live.length) plan.hidden = all.length - live.length;
  if (!live.length) return plan;
  const assignees = await selectIn(db, 'core', 'work_assignees', 'select=item_id,person_id', 'item_id', live.map((i) => i.id), { order: 'item_id.asc,person_id.asc' });
  const byPerson = new Map();
  const liveById = new Map(live.map((i) => [i.id, i]));
  for (const a of assignees) {
    const sid = closedSpaceOf(liveById.get(a.item_id));
    if (sid && !onSpace.get(sid).has(a.person_id)) continue;
    if (!byPerson.has(a.person_id)) byPerson.set(a.person_id, []);
    byPerson.get(a.person_id).push(a.item_id);
  }
  const assigned = new Set(assignees.map((a) => a.item_id));
  plan.unassigned = live.filter((i) => !assigned.has(i.id)).length;
  if (!byPerson.size) return plan;
  // Nobody whose Tasks switch is off hears about tasks (sql/058).
  const open = await openTo([...byPerson.keys()], 'tasks', db);
  if (!open.length) return plan;
  const people = await db.select('core', 'people', `select=id,full_name,email,active&id=in.(${open.join(',')})&active=eq.true`) || [];
  const itemById = new Map(live.map((i) => [i.id, i]));
  for (const person of people) {
    const mine = byPerson.get(person.id).map((id) => itemById.get(id)).filter(Boolean)
      .sort((a, b) => (dueDay(a) < dueDay(b) ? -1 : dueDay(a) > dueDay(b) ? 1 : String(a.due_at).localeCompare(String(b.due_at))));
    if (!mine.length) continue;
    const name = person.full_name || person.email || 'Someone';
    if (!person.email || undeliverable(person.email)) { plan.skipped.push({ name, items: mine.length, reason: 'No email address that takes mail.' }); continue; }
    const late = mine.filter((i) => dueDay(i) < today).length;
    const lines = mine.slice(0, MAX_LINES).map((i) => itemLine(i, project.get(i.project_id).name, today));
    if (mine.length > MAX_LINES) lines.push(`and ${mine.length - MAX_LINES} more in My work`);
    const parts = [late ? `${late} overdue` : '', mine.length - late ? `${mine.length - late} due today` : ''].filter(Boolean).join(', ');
    const message = { title: `Your Work today: ${parts}`, intro: 'These Work items assigned to you are overdue or due today:', lines, url: `${managerUrl(env)}/#/work`, label: 'Open My work' };
    plan.emails.push({
      person: { id: person.id, name, email: person.email },
      overdue: late, dueToday: mine.length - late, items: mine.length,
      subject: message.title, intro: message.intro, lines, url: message.url,
      mail: staffEmail(message, env)
    });
  }
  return plan;
}

export async function sendWorkReminders({ db = DB, env = process.env, now = Date.now() } = {}) {
  const out = { people: 0, items: 0, emails: 0 };
  const plan = await planWorkReminders({ db, env, now });
  for (const e of plan.emails) {
    out.people++;
    out.items += e.items;
    const err = await sendEmail({ to: e.person.email, ...e.mail, from: env.STAFF_FROM_EMAIL || env.FROM_EMAIL, key: `work-due-${e.person.id}-${plan.today}` }, env);
    if (err) { console.error('work reminder failed', e.person.id, err); continue; }
    out.emails++;
  }
  return out;
}
