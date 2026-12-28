import { select } from './core.js';
import { canUseSales, salesLists, nyDayOf, KEY_OF, showField } from './sales.js';
import { myRecordIds } from './inbox.js';

/* MKC Core — Sales in My Work (MK, Dec 15, 2026): the MKC CRM's Today and
 * Action Hub, folded into My Work so there's one place to start the day.
 *
 *   salesFollowUps(session)  { tasks, followups }:
 *     tasks      open CRM Tasks assigned to you, due within 7 days or overdue
 *     followups  leads, contacts and deals assigned to you whose Next Action Date has come
 *   Super admins also see the ones nobody is assigned to, so nothing falls through. */

const DB = { select };
const PEOPLE_KINDS = ['crm_leads', 'crm_contacts', 'crm_pipeline', 'crm_accounts'];
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

export async function salesFollowUps(session, db = DB, now = Date.now()) {
  if (!canUseSales(session)) return null;
  const lists = (await salesLists(db, session)).filter((l) => l.kind === 'crm_tasks' || PEOPLE_KINDS.includes(l.kind));
  if (!lists.length) return { tasks: [], followups: [] };
  const today = nyDayOf(now);
  const soon = addDays(today, 7);
  const rows = await db.select('core', 'tasks', `select=id,clickup_id,name,list_id,due_at,assignees,custom_fields,status&list_id=in.(${lists.map((l) => l.id).join(',')})&closed=eq.false&archived=eq.false&gone=eq.false&limit=10000`) || [];
  const kind = new Map(lists.map((l) => [l.id, l.kind]));
  const mine = await myRecordIds(session, db);
  const everyone = session.realRole === 'super_admin' && !session.previewing;
  const forMe = (r) => mine.has(r.clickup_id) || (everyone && !(r.assignees || []).length);
  const tasks = [], followups = [];
  for (const r of rows) {
    if (!forMe(r)) continue;
    const k = kind.get(r.list_id);
    if (k === 'crm_tasks') {
      if (!r.due_at) continue;
      const day = nyDayOf(Date.parse(r.due_at));
      if (day > soon) continue;
      tasks.push({ id: r.clickup_id, name: r.name, key: 'crm-tasks', day, overdue: day < today, status: r.status, unassigned: !(r.assignees || []).length });
      continue;
    }
    const f = (r.custom_fields || []).find((x) => /^next action date$/i.test(x.name) && x.value);
    if (!f) continue;
    const ms = Number(f.value);
    if (!Number.isFinite(ms)) continue;
    const day = nyDayOf(ms);
    if (day > today) continue;
    const next = (r.custom_fields || []).find((x) => /^next action$/i.test(x.name) && x.value);
    followups.push({ id: r.clickup_id, name: r.name, key: KEY_OF[k] || null, day, overdue: day < today, next_action: next ? showField(next).text : '', status: r.status, unassigned: !(r.assignees || []).length });
  }
  const order = (a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name);
  return { today, tasks: tasks.sort(order).slice(0, 40), followups: followups.sort(order).slice(0, 40) };
}
