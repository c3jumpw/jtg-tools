import { select } from './core.js';
import { sendEmail, staffEmail, undeliverable } from './mail.js';
import { managerUrl } from './notify.js';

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

export async function sendWorkReminders({ db = DB, env = process.env, now = Date.now() } = {}) {
  const out = { people: 0, items: 0, emails: 0 };
  const today = nyDay(now);
  // Anything due by the end of tomorrow UTC covers every item due today in New York.
  const until = new Date(Date.parse(`${today}T00:00:00Z`) + 2 * 86400000).toISOString();
  const items = (await db.select('core', 'work_items', `select=id,project_id,title,due_at,due_has_time&closed=eq.false&archived=eq.false&due_at=lt.${until}&order=due_at.asc&limit=5000`) || [])
    .filter((i) => { const d = dueDay(i); return d && d <= today; });
  if (!items.length) return out;
  const projects = await db.select('core', 'work_projects', `select=id,name,archived&id=in.(${[...new Set(items.map((i) => i.project_id))].join(',')})`) || [];
  const project = new Map(projects.filter((p) => !p.archived).map((p) => [p.id, p]));
  const live = items.filter((i) => project.has(i.project_id));
  if (!live.length) return out;
  const assignees = await db.select('core', 'work_assignees', `select=item_id,person_id&item_id=in.(${live.map((i) => i.id).join(',')})`) || [];
  const byPerson = new Map();
  for (const a of assignees) {
    if (!byPerson.has(a.person_id)) byPerson.set(a.person_id, []);
    byPerson.get(a.person_id).push(a.item_id);
  }
  if (!byPerson.size) return out;
  const people = await db.select('core', 'people', `select=id,full_name,email,active&id=in.(${[...byPerson.keys()].join(',')})&active=eq.true`) || [];
  const itemById = new Map(live.map((i) => [i.id, i]));
  for (const person of people) {
    if (!person.email || undeliverable(person.email)) continue;
    const mine = byPerson.get(person.id).map((id) => itemById.get(id)).filter(Boolean)
      .sort((a, b) => (dueDay(a) < dueDay(b) ? -1 : dueDay(a) > dueDay(b) ? 1 : String(a.due_at).localeCompare(String(b.due_at))));
    if (!mine.length) continue;
    out.people++;
    out.items += mine.length;
    const late = mine.filter((i) => dueDay(i) < today).length;
    const lines = mine.slice(0, MAX_LINES).map((i) => itemLine(i, project.get(i.project_id).name, today));
    if (mine.length > MAX_LINES) lines.push(`and ${mine.length - MAX_LINES} more in My work`);
    const parts = [late ? `${late} overdue` : '', mine.length - late ? `${mine.length - late} due today` : ''].filter(Boolean).join(', ');
    const mail = staffEmail({
      title: `Your Work today: ${parts}`,
      intro: 'These Work items assigned to you are overdue or due today:',
      lines, url: `${managerUrl(env)}/#/work`, label: 'Open My work'
    }, env);
    const err = await sendEmail({ to: person.email, ...mail, from: env.STAFF_FROM_EMAIL || env.FROM_EMAIL, key: `work-due-${person.id}-${today}` }, env);
    if (err) { console.error('work reminder failed', person.id, err); continue; }
    out.emails++;
  }
  return out;
}
