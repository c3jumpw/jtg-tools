import { notebookCount } from './notebook-count.js';
import { notify } from './push.js';
import { bootstrapEmails } from './auth.js';
import { opens, opensKind } from './parts.js';
import { select, insert, patch, remove, rpc, json, clean, cleanBlock, UUID_RE } from './core.js';
import { selectIn, selectAll } from './paging.js';

/* MKC Core — the Work space (task management), first slice.
 *
 * Tables: core.work_spaces → work_projects → work_items, with assignees,
 * comments and links (sql/009_core_work_space.sql). Served to signed-in
 * Manager staff by api/work.js.
 *
 * The CRM link: a work item can point at a CRM record's row in core.tasks
 * (the copy MKC Core keeps of Leads, Pipeline, Contacts, Accounts and CRM
 * Tasks) or at a Frontrow client. "My work" merges native items with the
 * copied CRM and office tasks assigned to the person, so nobody has to look
 * in two places.
 *
 * Who may do what:
 *   super_admin  every space, including private ones
 *   manager      every shared space, and a private one they're a member of
 *   others       the spaces they're a member of (core.work_space_members)
 * A private space is members-only (MK, Dec 17: "private spaces with only
 * specific members"): super admins plus the people a super admin adds,
 * whatever their role. The Super Admin space stays super admins only.
 * A private space can also be closed to super admins who aren't on it
 * (work_spaces.members_only, sql/028: "keep private to all team members
 * except…"): then its members alone see it, and a super admin who is a
 * member manages it. Assistants (core.agents) can be members of a private
 * space, so its items can be theirs.
 *
 * Every function takes an optional db ({ select, insert, patch, remove }) so tests
 * can pass a fake; routes use the real one.
 */

const REAL = { select, insert, patch, remove, rpc };

/** Workflow templates. type: open | active | done | closed. */
export const WORKFLOWS = {
  tasks: [
    { name: 'to do', type: 'open', color: '#87909e' },
    { name: 'in progress', type: 'active', color: '#5f55ee' },
    { name: 'waiting', type: 'active', color: '#f76808' },
    { name: 'in review', type: 'done', color: '#ee5e99' },
    { name: 'done', type: 'closed', color: '#008844' }
  ],
  // The Lightbulb lists: ideas worth keeping, some of which become work.
  ideas: [
    { name: 'idea', type: 'open', color: '#87909e' },
    { name: 'exploring', type: 'active', color: '#1090e0' },
    { name: 'made into a task', type: 'closed', color: '#008844' },
    { name: 'parked', type: 'closed', color: '#a18072' }
  ],
  // The Content Strategy workflows.
  content: [
    { name: 'idea', type: 'open', color: '#87909e' },
    { name: 'copy in progress', type: 'active', color: '#5f55ee' },
    { name: 'design', type: 'active', color: '#ab4aba' },
    { name: 'ready to post', type: 'done', color: '#ffc53d' },
    { name: 'posted', type: 'closed', color: '#008844' }
  ],
  // Process/System Creation: SOPs and how-tos.
  process: [
    { name: 'listed', type: 'open', color: '#87909e' },
    { name: 'mapping', type: 'active', color: '#1090e0' },
    { name: 'drafting', type: 'active', color: '#5f55ee' },
    { name: 'in review', type: 'done', color: '#ee5e99' },
    { name: 'published', type: 'closed', color: '#008844' }
  ],
  // Requests to the team (people or assistants).
  requests: [
    { name: 'not started', type: 'open', color: '#87909e' },
    { name: 'in progress', type: 'active', color: '#5f55ee' },
    { name: 'in review', type: 'done', color: '#ee5e99' },
    { name: 'completed', type: 'closed', color: '#008844' }
  ]
};
export const KINDS = Object.keys(WORKFLOWS);
export const PRIORITIES = ['urgent', 'high', 'normal', 'low'];
export const RELATIONS = ['about', 'blocks', 'blocked_by', 'related'];
const TYPES = ['open', 'active', 'done', 'closed'];
export const RECURRENCES = ['daily', 'weekdays', 'weekly', 'monthly', 'yearly'];
export const FIELD_TYPES = ['text', 'number', 'date', 'select', 'checkbox', 'url', 'money'];

/** A ClickUp task's own page, for items that came from ClickUp. */
export const clickUpUrl = (id) => (id && /^[a-z0-9]+$/i.test(id) ? `https://app.clickup.com/t/${id}` : null);

/** Which ClickUp lists feed which project kind when a list is imported. */
export function kindForClickUpList(name) {
  const n = String(name || '').toLowerCase();
  if (/light ?bu?l?b/.test(n)) return 'ideas'; // ClickUp spells it "Lightbub"
  if (/content strategy/.test(n)) return 'content';
  if (/process|system creation/.test(n)) return 'process';
  if (/request/.test(n)) return 'requests';
  return 'tasks';
}

/* ---------- access ---------- */

// Managers and super admins run Work: new projects, custom fields, every shared space. They run Sales too, with
// its own switch (lib/sales.js canUseSales). Both need the Tasks switch here (lib/parts.js).
const isLead = (session) => Boolean(session && (session.role === 'super_admin' || session.role === 'manager'));
export const canUseWork = (session) => isLead(session) && opens(session, 'tasks');
/** Sales: the CRM's lists, the Inbox, Message and Capture. Managers and super admins, with the CRM switch. */
export const canUseSales = (session) => isLead(session) && opens(session, 'crm');
// Account managers and supervisors work in the shared spaces a super admin added them to (core.work_space_members).
export const TEAM_ROLES = ['account_manager', 'supervisor'];
export function canOpenWork(session) {
  return isTeam(session) && opens(session, 'tasks');
}
/** Anyone with a role, whichever parts they open: for what holds both Work and Sales (search, the Trash). */
export const isTeam = (session) => isLead(session) || Boolean(session && TEAM_ROLES.includes(session.role));
export const LOCKED_SPACE = 'super-admin';
export function canSeeSpace(session, space) {
  if (!canOpenWork(session) || !space || space.archived) return false;
  const member = Boolean(session.workSpaceIds && session.workSpaceIds.has(space.id));
  // Members-only: its members alone, super admins included. Without loadWorkAccess nobody is a member.
  if (space.members_only) return space.slug !== LOCKED_SPACE && member;
  if (session.role === 'super_admin') return true;
  // Private: its members only, and never the Super Admin space (which can't have members).
  if (space.private) return space.slug !== LOCKED_SPACE && member;
  if (session.role === 'manager') return true;
  return member;
}
/** Reads which spaces this person was added to, once per request, onto the session. Every role:
 *  managers may be on a private space, and super admins on a members-only one.
 *  Before migration 013 is applied the table isn't there, and they are in no space. */
export async function loadWorkAccess(session, db = REAL) {
  if (!session || !canOpenWork(session) || session.workSpaceIds) return session;
  let rows = [];
  if (session.personId && UUID_RE.test(session.personId)) {
    try { rows = await db.select('core', 'work_space_members', `select=space_id&person_id=eq.${session.personId}`) || []; } catch { rows = []; }
  }
  session.workSpaceIds = new Set(rows.map((r) => r.space_id));
  return session;
}
function requireWork(session) {
  if (!canOpenWork(session)) throw json(403, { error: 'Work is open to the MKC team.' });
}
function requireManager(session) {
  if (!canUseWork(session)) throw json(403, { error: 'Only managers and super admins can do that.' });
}

/* ---------- small helpers ---------- */

/** A project's statuses, falling back to its template. */
export function statusesOf(project) {
  const s = Array.isArray(project && project.statuses) && project.statuses.length ? project.statuses : WORKFLOWS[project && project.kind] || WORKFLOWS.tasks;
  return s.filter((x) => x && typeof x.name === 'string' && TYPES.includes(x.type));
}
export function findStatus(project, name) {
  const want = String(name || '').trim().toLowerCase();
  return statusesOf(project).find((s) => s.name.toLowerCase() === want) || null;
}
/** The fields a status sets on an item. */
export function statusFields(status, now = new Date()) {
  const closed = status.type === 'closed';
  return { status: status.name, status_type: status.type, closed, completed_at: closed ? now.toISOString() : null };
}

/** 'YYYY-MM-DD' (a day, no time) or an ISO time; '' or null clears. */
export function parseDue(v) {
  if (v === null || v === '') return { due_at: null, due_has_time: false };
  const s = String(v || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T12:00:00Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s) return { due_at: d.toISOString(), due_has_time: false };
    return null;
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return { due_at: d.toISOString(), due_has_time: true };
  }
  return null;
}

/** A project's custom field definitions, cleaned. */
export function fieldsOf(project) {
  const f = Array.isArray(project && project.fields) ? project.fields : [];
  return f.filter((x) => x && /^[a-z][a-z0-9_]{0,39}$/.test(x.key) && FIELD_TYPES.includes(x.type));
}

/** Checks one custom field value against its definition. undefined = not valid. */
export function fieldValue(def, v) {
  if (v === null || v === '') return null;
  if (def.type === 'text') return clean(v, 500);
  if (def.type === 'url') { const u = String(v).trim(); return /^https:\/\/[^\s]+$/i.test(u) && u.length <= 500 ? u : undefined; }
  if (def.type === 'number' || def.type === 'money') { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : undefined; }
  if (def.type === 'checkbox') return v === true || v === 'true';
  if (def.type === 'date') { const d = parseDue(v); return d && d.due_at ? String(v).slice(0, 10) : undefined; }
  if (def.type === 'select') return (def.options || []).includes(v) ? v : undefined;
  return undefined;
}

/** Repeats keep the clock time of New York: a 7:40 am item stays at 7:40 am when the clocks change. */
export const WORK_TZ = 'America/New_York';
const TZ_PARTS = new Intl.DateTimeFormat('en-US', { timeZone: WORK_TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
/** How far New York's clock is ahead of UTC at a moment, in ms (negative: behind). */
function tzOffset(ms) {
  const p = {};
  for (const x of TZ_PARTS.formatToParts(new Date(ms))) if (x.type !== 'literal') p[x.type] = Number(x.value);
  const whole = ms - (((ms % 1000) + 1000) % 1000);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - whole;
}
/** A month or a year on, kept to the month's last day (Jan 31 → Feb 28). */
function addMonths(d, n) {
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
}

/** The next date in a repeat: a day, the next weekday, a week, a month or a year on.
 *  An item with a time of day (hasTime) moves on New York's clock; a day-only item moves on UTC's,
 *  as it is stored at noon UTC. */
export function nextDate(iso, every, hasTime = false) {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const off = hasTime ? tzOffset(ms) : 0;
  const d = new Date(ms + off);
  if (every === 'daily') d.setUTCDate(d.getUTCDate() + 1);
  else if (every === 'weekdays') { do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() === 0 || d.getUTCDay() === 6); }
  else if (every === 'weekly') d.setUTCDate(d.getUTCDate() + 7);
  else if (every === 'monthly') addMonths(d, 1);
  else if (every === 'yearly') addMonths(d, 12);
  else return new Date(ms).toISOString();
  if (!hasTime) return d.toISOString();
  let back = d.getTime() - off;
  const off2 = tzOffset(back);
  if (off2 !== off) back = d.getTime() - off2;
  return new Date(back).toISOString();
}

/** The next one's fields: the same, minus a missed run's marks (sql/025), naming the one it follows. */
function nextFields(fields, id) {
  const { run_missed, archived_missed, ...rest } = fields || {}; // eslint-disable-line no-unused-vars
  return { ...rest, repeat_of: id };
}

/** The dates of the next one of a repeating item. An office duty (fields.office_duty) skips the
 *  dates already gone by, so a missed run doesn't leave the next one in the past. */
export function nextDates(item, now = Date.now()) {
  const has = Boolean(item.due_has_time);
  let due = nextDate(item.due_at, item.recurrence, has);
  let start = nextDate(item.start_at, item.recurrence, has);
  if (item.fields && item.fields.office_duty) {
    for (let k = 0; due && Date.parse(due) <= now && k < 400; k++) {
      due = nextDate(due, item.recurrence, has);
      start = nextDate(start, item.recurrence, has);
    }
  }
  return { due_at: due, start_at: start };
}

const bad = (msg) => json(400, { error: msg });

async function audit(db, session, action, entityId, detail) {
  try {
    await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'work', action, entity: 'work_item', entity_id: entityId ? String(entityId) : null, detail: detail || {} });
  } catch (e) {
    console.error('work audit failed', action, e && e.message);
  }
}

/* ---------- reads ---------- */

// Colors for spaces, folders and lists arrive with sql/020 (lib/work-colors.js); remembered once they're there.
let COLORS_IN = false;
async function colorCol(db) {
  if (COLORS_IN) return ',color';
  try { await db.select('core', 'work_projects', 'select=color&limit=1'); COLORS_IN = true; return ',color'; } catch { return ''; }
}

/** Spaces the session may see, each with its projects. */
export async function spacesFor(session, db = REAL) {
  requireWork(session);
  const spaces = (await db.select('core', 'work_spaces', 'select=*&archived=eq.false&order=sort.asc') || []).filter((s) => canSeeSpace(session, s));
  if (!spaces.length) return [];
  // Folders arrive with sql/014; before it, every project is loose in its space.
  let folders = null;
  const color = await colorCol(db);
  try { folders = await db.select('core', 'work_folders', `select=id,space_id,name,sort${color}&archived=eq.false&space_id=in.(${spaces.map((s) => s.id).join(',')})&order=sort.asc,name.asc`) || []; } catch { folders = null; }
  const projects = await db.select('core', 'work_projects', `select=id,space_id,name,kind,statuses,sort,archived${folders ? ',folder_id' : ''}${color}&archived=eq.false&space_id=in.(${spaces.map((s) => s.id).join(',')})&order=sort.asc`) || [];
  // How many open top-level items each project has, by status, for the Work sidebar and a space's page.
  const open = [];
  for (let i = 0; i < projects.length; i += 60) open.push(...await selectAll(db, 'core', 'work_items', `select=project_id,status&closed=eq.false&archived=eq.false&parent_id=is.null&project_id=in.(${projects.slice(i, i + 60).map((p) => p.id).join(',')})&order=id.asc`, { max: 20000 }));
  const counts = new Map();
  for (const i of open) {
    const c = counts.get(i.project_id) || counts.set(i.project_id, {}).get(i.project_id);
    c[i.status] = (c[i.status] || 0) + 1;
  }
  // A super admin sees how many team members each shared space has.
  let members = [];
  if (session.role === 'super_admin') { try { members = await db.select('core', 'work_space_members', 'select=space_id') || []; } catch { members = null; } }
  // Managers and super admins see how many projects each space has archived, to restore them.
  const archived = canUseWork(session) ? await db.select('core', 'work_projects', `select=space_id&archived=eq.true&space_id=in.(${spaces.map((s) => s.id).join(',')})`) || [] : [];
  const desk = await officeDeskProjects(db);
  return spaces.map((s) => ({
    id: s.id, slug: s.slug, name: s.name, private: s.private, members_only: Boolean(s.members_only), color: s.color || null,
    ...(session.role === 'super_admin' ? { members: members === null ? null : members.filter((m) => m.space_id === s.id).length } : {}),
    ...(canUseWork(session) ? { archived_projects: archived.filter((a) => a.space_id === s.id).length } : {}),
    folders: folders === null ? null : folders.filter((f) => f.space_id === s.id).map(({ id, name, sort, color: c }) => ({ id, name, sort, color: c || null })),
    projects: projects.filter((p) => p.space_id === s.id).map((p) => {
      const by = counts.get(p.id) || {};
      return { ...p, statuses: statusesOf(p), open: Object.values(by).reduce((n, v) => n + v, 0), by_status: by, ...(desk.has(p.id) ? { desk: desk.get(p.id) } : {}) };
    })
  }));
}

/** Loads a project and its space, or throws 404 when it doesn't exist or isn't visible. */
export async function loadProject(session, projectId, db = REAL) {
  requireWork(session);
  if (!UUID_RE.test(String(projectId || ''))) throw bad('A valid project is required.');
  const [project] = await db.select('core', 'work_projects', `select=*&id=eq.${projectId}`) || [];
  const [space] = project ? await db.select('core', 'work_spaces', `select=*&id=eq.${project.space_id}`) || [] : [];
  if (!project || project.archived || !canSeeSpace(session, space)) throw json(404, { error: 'Project not found.' });
  return { project, space };
}

export async function loadItem(session, itemId, db = REAL) {
  requireWork(session);
  if (!UUID_RE.test(String(itemId || ''))) throw bad('A valid item is required.');
  const [item] = await db.select('core', 'work_items', `select=*&id=eq.${itemId}`) || [];
  if (!item || item.archived) throw json(404, { error: 'Item not found.' });
  const { project, space } = await loadProject(session, item.project_id, db).catch((e) => { throw e.status === 404 ? json(404, { error: 'Item not found.' }) : e; });
  return { item, project, space };
}

async function assigneesOf(itemIds, db) {
  if (!itemIds.length) return new Map();
  const rows = await selectIn(db, 'core', 'work_assignees', 'select=item_id,person_id', 'item_id', itemIds, { order: 'item_id.asc,person_id.asc' });
  const m = new Map();
  for (const r of rows) (m.get(r.item_id) || m.set(r.item_id, []).get(r.item_id)).push(r.person_id);
  return m;
}

/** A project's open items (and the last 30 days' closed ones). */
export async function projectItems(session, projectId, db = REAL) {
  const { project, space } = await loadProject(session, projectId, db);
  // Open items first and in full, then the last 30 days' closed ones: a list brought in from ClickUp
  // can hold years of closed items, which must not crowd the open ones out.
  const cols = 'id,parent_id,title,status,status_type,closed,priority,due_at,due_has_time,start_at,tags,fields,time_estimate_min,recurrence,sort,completed_at,created_at,updated_at,clickup_id';
  const recent = new Date(Date.now() - 30 * 864e5).toISOString();
  const open = await selectAll(db, 'core', 'work_items', `select=${cols}&project_id=eq.${project.id}&archived=eq.false&closed=eq.false&order=id.asc`, { max: 5000 });
  const done = await db.select('core', 'work_items', `select=${cols}&project_id=eq.${project.id}&archived=eq.false&closed=eq.true&completed_at=gte.${recent}&order=completed_at.desc&limit=500`) || [];
  const shown = [...open, ...done].sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0));
  const who = await assigneesOf(shown.map((i) => i.id), db);
  const desk = canUseWork(session) ? (await officeDeskProjects(db)).get(project.id) : null;
  return { project: { ...project, statuses: statusesOf(project), fields: fieldsOf(project), ...(desk ? { desk } : {}) }, space: { id: space.id, slug: space.slug, name: space.name }, items: shown.map((i) => ({ ...i, clickup_url: clickUpUrl(i.clickup_id), assignee_ids: who.get(i.id) || [] })) };
}

const COMMENT_COLS = 'id,author_person_id,author_name,body,is_log,created_at';
// sql/025: a comment's kind (update, fyi, question, approval, answer, system), headline, bullets and MK's answer.
const FEED_COLS = `${COMMENT_COLS},kind,bot,headline,bullets,about,deadline,state,parent_id,answer,answered_by,answered_at,answer_source`;
async function commentsOf(itemId, db) {
  try {
    return await db.select('core', 'work_comments', `select=${FEED_COLS}&item_id=eq.${itemId}&order=created_at.asc&limit=200`) || [];
  } catch (e) {
    if (!(e && e.status === 400 && /column/i.test(String(e.body || e.message || '')))) throw e;
    return await db.select('core', 'work_comments', `select=${COMMENT_COLS}&item_id=eq.${itemId}&order=created_at.asc&limit=200`) || [];
  }
}

/** One item with its comments, links and assignees. */
export async function itemDetail(session, itemId, db = REAL) {
  const { item, project, space } = await loadItem(session, itemId, db);
  const comments = await commentsOf(item.id, db);
  const links = await db.select('core', 'work_links', `select=id,core_task_id,company_id,other_item_id,relation,created_at&item_id=eq.${item.id}`) || [];
  const taskIds = links.map((l) => l.core_task_id).filter(Boolean);
  const found = taskIds.length ? await db.select('core', 'tasks', `select=id,clickup_id,name,status,url,list_id&id=in.(${taskIds.join(',')})`) || [] : [];
  const listIds = [...new Set(found.map((r) => r.list_id))];
  const lists = listIds.length ? await db.select('core', 'lists', `select=id,name,kind&id=in.(${listIds.join(',')})`) || [] : [];
  // A record or client of a part that's off isn't mentioned at all, not even as a link with no name.
  const shows = (r) => { const l = lists.find((x) => x.id === r.list_id); return !l || !String(l.kind).startsWith('crm_') || opensKind(session, l.kind); };
  const records = found.filter(shows);
  const hidden = new Set(found.filter((r) => !shows(r)).map((r) => r.id));
  const children = await db.select('core', 'work_items', `select=id,title,status,closed&parent_id=eq.${item.id}&archived=eq.false&order=sort.asc`) || [];
  const who = await assigneesOf([item.id], db);
  const checklist = await db.select('core', 'work_checklist', `select=id,body,done,done_at,sort&item_id=eq.${item.id}&order=sort.asc`) || [];
  const time = await db.select('core', 'work_time_entries', `select=id,person_id,minutes,note,worked_on,created_at&item_id=eq.${item.id}&order=worked_on.desc&limit=200`) || [];
  const watchers = await db.select('core', 'work_watchers', `select=person_id&item_id=eq.${item.id}`) || [];
  // Whoever sees every client gets their names, and the one the title talks about when none is linked.
  const allClients = isLead(session) && opens(session, 'clients');
  const linked = links.map((l) => l.company_id).filter(Boolean);
  let clients = [];
  if (allClients && (linked.length || !links.length)) {
    try { clients = await db.select('frontrow', 'companies', linked.length ? `select=id,name&id=in.(${linked.join(',')})` : 'select=id,name&demo=is.false&limit=500') || []; }
    catch (e) { console.error('client names failed', e && e.message); }
  }
  const notebook = await notebookCount(session, 'item', item.id, db);
  const named = links.length ? null : clients.filter((c) => c.name && c.name.length > 3 && ` ${item.title.toLowerCase().replace(/[^\p{L}\p{N}&']+/gu, ' ')} `.includes(` ${c.name.toLowerCase().replace(/[^\p{L}\p{N}&']+/gu, ' ').trim()} `)).sort((a, b) => b.name.length - a.name.length)[0];
  return {
    suggest_client: named ? { id: named.id, name: named.name } : null,
    item: { ...item, clickup_url: clickUpUrl(item.clickup_id), assignee_ids: who.get(item.id) || [], watcher_ids: watchers.map((w) => w.person_id) },
    project: { id: project.id, name: project.name, kind: project.kind, statuses: statusesOf(project), fields: fieldsOf(project) },
    notebook,
    checklist,
    time: { entries: time, total_min: time.reduce((n, t) => n + (t.minutes || 0), 0) },
    space: { id: space.id, slug: space.slug, name: space.name },
    children,
    comments,
    links: links.filter((l) => !hidden.has(l.core_task_id) && (!l.company_id || opens(session, 'clients'))).map((l) => {
      const r = records.find((x) => x.id === l.core_task_id);
      const list = r && lists.find((x) => x.id === r.list_id);
      return { ...l, record: r ? { clickup_id: r.clickup_id, name: r.name, status: r.status, url: r.url, list: list ? list.name : '', kind: list ? list.kind : '' } : null, company: clients.find((c) => c.id === l.company_id) || null };
    })
  };
}

const FEED_KINDS = ['crm_tasks', 'office_requests', 'office_cleanup', 'office_daily_sync', 'staff_home'];
// Leads and deals show in My work by their next action date, as follow-ups, and open in Core's Sales pages.
const FOLLOW_KINDS = { crm_leads: 'leads', crm_pipeline: 'pipeline' };
const NY_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
/** A ClickUp date field (ms) as a day-only due date, the way Work keeps one (noon UTC of the New York day). */
function followDue(ms) {
  const n = Number(ms);
  return n > 0 ? `${NY_DAY.format(new Date(n))}T12:00:00.000Z` : null;
}

/** The New York day an item is due: a day-only date is kept as noon UTC of that day. */
export function dueDayOf(i) {
  if (!i || !i.due_at) return null;
  return i.due_has_time === false ? String(i.due_at).slice(0, 10) : NY_DAY.format(new Date(i.due_at));
}

/** Everything open that the person owes: native items assigned to them, plus
 *  the copied CRM and office tasks with them as an assignee. Soonest due first. */
export async function myWork(session, db = REAL, { someday = false } = {}) {
  requireWork(session);
  const me = session.personId;
  if (!me) return { items: [] };
  // someday_at arrives with sql/014; the caller says whether it is there.
  const cols = `id,project_id,parent_id,title,status,status_type,closed,priority,due_at,due_has_time,recurrence,updated_at${someday ? ',someday_at' : ''}`;
  let native;
  try {
    // One read however many items are theirs (sql/028): a space brought in from ClickUp can mean thousands.
    native = await selectAll(db, 'core', 'work_assigned', `select=${cols}&person_id=eq.${me}&closed=eq.false&archived=eq.false&order=id.asc`);
  } catch (e) {
    if (!(e && (e.status === 404 || e.status === 400 || /PGRST20[0-9]|42P01|does not exist/.test(String(e.body || e.message || ''))))) throw e;
    const ids = (await selectAll(db, 'core', 'work_assignees', `select=item_id&person_id=eq.${me}&order=item_id.asc`)).map((r) => r.item_id);
    native = await selectIn(db, 'core', 'work_items', `select=${cols}&closed=eq.false&archived=eq.false`, 'id', ids);
  }
  const projIds = [...new Set(native.map((i) => i.project_id))];
  // In parts: a space brought in from ClickUp can put a person's items in a hundred lists or more.
  const projects = await selectIn(db, 'core', 'work_projects', `select=id,name,space_id,kind,archived,statuses${await colorCol(db)}`, 'id', projIds);
  const spaceIds = [...new Set(projects.map((p) => p.space_id))];
  const spaces = await selectIn(db, 'core', 'work_spaces', 'select=*', 'id', spaceIds);
  const projectOf = new Map(projects.map((p) => [p.id, p]));
  const spaceOf = new Map(spaces.map((x) => [x.id, x]));
  const out = [];
  for (const i of native) {
    const p = projectOf.get(i.project_id);
    const s = p && spaceOf.get(p.space_id);
    if (!canSeeSpace(session, s) || p.archived) continue;
    out.push({
      source: 'work', id: i.id, title: i.title, status: i.status, status_type: i.status_type, priority: i.priority, due_at: i.due_at, due_day: dueDayOf(i), where: `${s.name} › ${p.name}`, url: null,
      // The list's color (else its space's), and the status's, to tell them apart at a glance.
      color: p.color || s.color || null, status_color: (findStatus(p, i.status) || {}).color || null,
      project_id: p.id, kind: p.kind, parent_id: i.parent_id || null, recurrence: i.recurrence || null, someday: Boolean(i.someday_at)
    });
  }
  // CRM and office tasks open on Sales pages, which are for managers and super admins. The CRM's need its switch.
  const kinds = FEED_KINDS.filter((k) => k !== 'crm_tasks' || canUseSales(session));
  const lists = canUseWork(session) ? await db.select('core', 'lists', `select=id,name,kind,statuses&active=eq.true&kind=in.(${kinds.join(',')})`) || [] : [];
  const listStatusColor = (l, name) => ((l.statuses || []).find((x) => String(x.name || x.status || '').toLowerCase() === String(name || '').toLowerCase()) || {}).color || null;
  if (lists.length) {
    const copied = await db.select('core', 'tasks', `select=id,clickup_id,list_id,name,status,status_type,priority,due_at,url,assignee_ids&list_id=in.(${lists.map((l) => l.id).join(',')})&closed=eq.false&gone=eq.false&archived=eq.false&limit=2000`) || [];
    for (const t of copied) {
      if (!(t.assignee_ids || []).includes(me)) continue;
      const l = lists.find((x) => x.id === t.list_id);
      const crm = l.kind === 'crm_tasks';
      out.push({
        source: crm ? 'crm' : 'office', id: t.id, title: t.name, status: t.status, status_type: t.status_type === 'custom' ? 'active' : t.status_type, priority: t.priority, due_at: t.due_at, due_day: dueDayOf(t), where: l.name, url: t.url || null,
        status_color: listStatusColor(l, t.status),
        // A CRM task opens on its Core Sales page, so it can be changed and logged there.
        record: crm && t.clickup_id ? { key: 'crm-tasks', id: t.clickup_id } : null,
        // How My Work moves its date: a CRM task by its due date (Sales, change 'due').
        ...(crm && t.clickup_id ? { clickup_id: t.clickup_id, change: 'due' } : {}),
        list_kind: l.kind
      });
    }
  }
  const follow = opens(session, 'crm') ? await db.select('core', 'lists', `select=id,name,kind,statuses&active=eq.true&kind=in.(${Object.keys(FOLLOW_KINDS).join(',')})`) || [] : [];
  if (follow.length) {
    const recs = await db.select('core', 'tasks', `select=id,clickup_id,list_id,name,status,status_type,priority,url,assignee_ids,custom_fields&list_id=in.(${follow.map((l) => l.id).join(',')})&closed=eq.false&gone=eq.false&archived=eq.false&limit=5000`) || [];
    for (const t of recs) {
      if (!(t.assignee_ids || []).includes(me)) continue;
      const next = (t.custom_fields || []).find((f) => f && f.name === 'Next Action Date');
      const due = next ? followDue(next.value) : null;
      if (!due) continue;
      const l = follow.find((x) => x.id === t.list_id);
      out.push({
        source: 'crm', id: t.id, title: t.name, status: t.status, status_type: t.status_type === 'custom' ? 'active' : t.status_type, priority: t.priority, due_at: due, due_day: due.slice(0, 10),
        where: `${l.name} · next action`, url: t.url || null, record: t.clickup_id ? { key: FOLLOW_KINDS[l.kind], id: t.clickup_id } : null,
        status_color: listStatusColor(l, t.status),
        // A lead or deal moves by its Next Action Date (Sales, change 'next_action').
        ...(t.clickup_id ? { clickup_id: t.clickup_id, change: 'next_action' } : {}),
        list_kind: l.kind
      });
    }
  }
  out.sort((a, b) => (a.due_at ? 0 : 1) - (b.due_at ? 0 : 1) || String(a.due_at || '').localeCompare(String(b.due_at || '')) || a.title.localeCompare(b.title));
  return { items: out };
}

/* ---------- writes ---------- */

async function checkPeople(ids, db) {
  if (!Array.isArray(ids)) return null;
  const want = [...new Set(ids.map(String))].slice(0, 10);
  if (want.some((id) => !UUID_RE.test(id))) return null;
  if (!want.length) return [];
  const rows = await db.select('core', 'people', `select=id,active&id=in.(${want.join(',')})`) || [];
  return rows.length === want.length && rows.every((r) => r.active !== false) ? want : null;
}

/** Who could be a member of a space: [{ id, name, role }]. A shared space takes account managers and
 *  supervisors (managers see it anyway); a private one takes managers and assistants too; a
 *  members-only one also takes super admins, since they no longer see it by right. */
export async function memberCandidates(space, db = REAL) {
  const roles = space.members_only ? ['super_admin', 'manager', ...TEAM_ROLES] : space.private ? ['manager', ...TEAM_ROLES] : TEAM_ROLES;
  const access = await db.select('core', 'tool_access', `select=person_id,role&tool=eq.frontrow&role=in.(${roles.join(',')})`) || [];
  const role = new Map(access.filter((a) => UUID_RE.test(String(a.person_id))).map((a) => [a.person_id, a.role]));
  // The built-in super admins (auth.js bootstrapEmails) are super admins whatever their row says.
  const builtIn = bootstrapEmails();
  if (builtIn.length) {
    const rows = (await db.select('core', 'people', 'select=id,email&active=eq.true&limit=1000') || []).filter((p) => builtIn.includes(String(p.email || '').toLowerCase()));
    for (const p of rows) { if (space.members_only) role.set(p.id, 'super_admin'); else role.delete(p.id); }
  }
  if (space.private) {
    let agents = [];
    try { agents = await db.select('core', 'agents', 'select=person_id,status&person_id=not.is.null') || []; } catch { agents = []; }
    for (const a of agents) if (a.status !== 'retired' && UUID_RE.test(String(a.person_id)) && !role.has(a.person_id)) role.set(a.person_id, 'assistant');
  }
  const ids = [...role.keys()];
  const people = ids.length ? await db.select('core', 'people', `select=id,full_name,email,active&id=in.(${ids.join(',')})&active=eq.true&order=full_name.asc`) || [] : [];
  return people.map((p) => ({ id: p.id, name: p.full_name || p.email, role: role.get(p.id) }));
}

/** A space's members, for a super admin: who could be added, and who is.
 *  ready is false until migration 013 is applied. */
export async function spaceMembers(session, spaceId, db = REAL) {
  const space = await sharedSpace(session, spaceId, db);
  const people = await memberCandidates(space, db);
  let chosen = []; let ready = true;
  try { chosen = (await db.select('core', 'work_space_members', `select=person_id&space_id=eq.${space.id}`) || []).map((r) => r.person_id); } catch { ready = false; }
  // The super admins who could go on it if it became members-only.
  const supers = space.private && !space.members_only ? (await memberCandidates({ ...space, members_only: true }, db)).filter((p) => p.role === 'super_admin') : [];
  return {
    space: { id: space.id, name: space.name, private: Boolean(space.private), membersOnly: Boolean(space.members_only) }, ready, me: session.personId || null,
    people: [...people, ...supers].map((p) => ({ ...p, member: chosen.includes(p.id) }))
  };
}

/** Sets who works in a space ({ space, people }), and for a private one whether it is members-only
 *  ({ membersOnly }). Super admins only; a members-only space keeps a super admin on it. */
export async function setSpaceMembers(session, body, db = REAL) {
  const space = await sharedSpace(session, body.space, db);
  if (!Array.isArray(body.people) || body.people.length > 200) throw bad('Give the list of people.');
  const membersOnly = body.membersOnly === undefined ? Boolean(space.members_only) : body.membersOnly === true;
  if (membersOnly && !space.private) throw bad('Only a private space can be members-only.');
  const allowed = await memberCandidates({ ...space, members_only: membersOnly }, db);
  // Super admins see a private space anyway: their ticks only count once it is members-only.
  const supers = membersOnly ? [] : (await memberCandidates({ ...space, private: true, members_only: true }, db)).filter((p) => p.role === 'super_admin').map((p) => p.id);
  const want = [...new Set(body.people.map(String))].filter((id) => !supers.includes(id));
  if (want.some((id) => !allowed.some((p) => p.id === id))) throw bad(space.private ? 'Add people who are on the team, or assistants.' : 'Add account managers and supervisors who are on the team.');
  if (membersOnly && !want.some((id) => (allowed.find((p) => p.id === id) || {}).role === 'super_admin')) throw bad('Keep at least one super admin on a members-only space, so someone can manage it.');
  let have;
  try { have = (await db.select('core', 'work_space_members', `select=person_id&space_id=eq.${space.id}`) || []).map((r) => r.person_id); }
  catch { throw json(409, { error: 'Space members aren’t switched on yet (migration 013).' }); }
  for (const pid of want) if (!have.includes(pid)) await db.insert('core', 'work_space_members', { space_id: space.id, person_id: pid, added_by: session.personId || null });
  for (const pid of have) if (!want.includes(pid)) await db.remove('core', 'work_space_members', `space_id=eq.${space.id}&person_id=eq.${pid}`);
  if (membersOnly !== Boolean(space.members_only)) await db.patch('core', 'work_spaces', `id=eq.${space.id}`, { members_only: membersOnly });
  await audit(db, session, 'space_members', space.id, { from: have.length, to: want.length, membersOnly });
  // Their own tick may just have changed what they see.
  if (session.workSpaceIds) { if (want.includes(session.personId)) session.workSpaceIds.add(space.id); else session.workSpaceIds.delete(space.id); }
  if (membersOnly && !want.includes(session.personId)) return { space: { id: space.id, name: space.name, private: true, membersOnly: true }, left: true, people: [] };
  return spaceMembers(session, space.id, db);
}

async function sharedSpace(session, spaceId, db) {
  if (!session || session.role !== 'super_admin') throw json(403, { error: 'Only super admins choose who works in a space.' });
  if (!UUID_RE.test(String(spaceId || ''))) throw bad('A valid space is required.');
  const [space] = await db.select('core', 'work_spaces', `select=*&id=eq.${spaceId}`) || [];
  // A members-only space is managed by the super admins who are on it.
  if (!space || space.archived || (space.members_only && !canSeeSpace(session, space))) throw json(404, { error: 'Space not found.' });
  if (space.slug === LOCKED_SPACE) throw bad('The Super Admin space stays with super admins.');
  return space;
}

/** The office desk's places (sql/012): project id → place key ("requests",
 *  "home:cos" …). The MKC office's assistants file there once they leave
 *  ClickUp, so those projects stay even while they are empty. Empty before sql/012. */
export async function officeDeskProjects(db = REAL) {
  try {
    return new Map((await db.select('core', 'office_places', 'select=key,project_id') || []).map((r) => [r.project_id, r.key]));
  } catch (e) {
    if (e && (e.status === 404 || /PGRST205|42P01|does not exist/.test(String(e.body || e.message || '')))) return new Map();
    throw e;
  }
}

/** A project by id with its space, archived or not, for managers and super admins. */
async function projectForArchive(session, projectId, db) {
  requireManager(session);
  if (!UUID_RE.test(String(projectId || ''))) throw bad('A valid project is required.');
  const [project] = await db.select('core', 'work_projects', `select=*&id=eq.${projectId}`) || [];
  const [space] = project ? await db.select('core', 'work_spaces', `select=*&id=eq.${project.space_id}`) || [] : [];
  if (!project || !canSeeSpace(session, space)) throw json(404, { error: 'Project not found.' });
  return { project, space };
}

/**
 * Archives a project, or restores one (body.archived false). Managers and
 * super admins. Archiving only takes a project with no open items, and never
 * an office desk place. Its items aren't touched: they leave the lists with
 * it and come back when it is restored.
 */
export async function archiveProject(session, body, db = REAL) {
  const { project, space } = await projectForArchive(session, body.project, db);
  const archive = body.archived !== false;
  if (Boolean(project.archived) === archive) return { project };
  if (archive) {
    if ((await officeDeskProjects(db)).has(project.id)) {
      throw json(409, { error: `“${project.name}” is part of the office desk: the assistants file their work there once they leave ClickUp, so it stays even while it is empty.`, code: 'office_desk' });
    }
    const open = await db.select('core', 'work_items', `select=id&project_id=eq.${project.id}&closed=eq.false&archived=eq.false&limit=1`) || [];
    if (open.length) throw json(409, { error: `“${project.name}” still has open items. Close or move them first.`, code: 'open_items' });
  }
  const [row] = await db.patch('core', 'work_projects', `id=eq.${project.id}`, { archived: archive }) || [];
  await audit(db, session, archive ? 'project_archive' : 'project_restore', project.id, { name: project.name, space: space.slug });
  return { project: row || { ...project, archived: archive } };
}

/** A space's archived projects, newest first, with how many items each holds. */
export async function archivedProjects(session, spaceId, db = REAL) {
  requireManager(session);
  if (!UUID_RE.test(String(spaceId || ''))) throw bad('A valid space is required.');
  const [space] = await db.select('core', 'work_spaces', `select=*&id=eq.${spaceId}`) || [];
  if (!canSeeSpace(session, space)) throw json(404, { error: 'Space not found.' });
  const projects = await db.select('core', 'work_projects', `select=id,name,kind,updated_at&space_id=eq.${space.id}&archived=eq.true&order=updated_at.desc`) || [];
  const items = projects.length ? await db.select('core', 'work_items', `select=project_id&project_id=in.(${projects.map((p) => p.id).join(',')})&limit=20000`) || [] : [];
  return { space: { id: space.id, name: space.name }, projects: projects.map((p) => ({ ...p, items: items.filter((i) => i.project_id === p.id).length })) };
}

/** A new project from a workflow template. */
export async function createProject(session, body, db = REAL) {
  requireManager(session);
  const name = clean(body.name, 120);
  const kind = KINDS.includes(body.kind) ? body.kind : 'tasks';
  if (!name) throw bad('Give the project a name.');
  const slug = clean(body.space, 40);
  const [space] = await db.select('core', 'work_spaces', `select=*&slug=eq.${encodeURIComponent(slug)}`) || [];
  if (!canSeeSpace(session, space)) throw json(404, { error: 'Space not found.' });
  const [row] = await db.insert('core', 'work_projects', { space_id: space.id, name, kind, statuses: WORKFLOWS[kind], description: cleanBlock(body.description, 4000), fields: [], clickup_list_id: null, sort: 0, archived: false, created_by: session.personId || null });
  await audit(db, session, 'project_create', row.id, { name, kind, space: space.slug });
  return row;
}

/** A new item. The first status of the project's workflow unless one is given. */
/** A push to people newly assigned an item by someone else (lib/push.js); never stops the change. */
async function tellAssigned(session, item, people, project, db) {
  const others = people.filter((pid) => pid !== session.personId);
  if (!others.length) return;
  const by = session.fullName && !String(session.fullName).includes('@') ? session.fullName : 'Someone';
  await notify(others, { kind: 'work', title: `Assigned to you: ${item.title}`, body: `${by} assigned you this in ${project.name || 'Work'}.`, url: `/#/work/i/${item.id}` }, { db });
}

export async function createItem(session, body, db = REAL) {
  const { project } = await loadProject(session, body.project, db);
  const title = clean(body.title, 300);
  if (!title) throw bad('Give the item a title.');
  const status = body.status ? findStatus(project, body.status) : statusesOf(project)[0];
  if (!status) throw bad('That status isn’t one of this project’s.');
  const row = { project_id: project.id, parent_id: null, title, body: cleanBlock(body.body, 20000), ...statusFields(status), priority: null, due_at: null, due_has_time: false, start_at: null, tags: [], fields: {}, time_estimate_min: null, recurrence: null, sort: Date.now(), source: 'native', clickup_id: null, archived: false, created_by: session.personId || null };
  if (body.priority !== undefined && body.priority !== null) {
    if (!PRIORITIES.includes(body.priority)) throw bad('Priority is urgent, high, normal or low.');
    row.priority = body.priority;
  }
  if (body.due !== undefined) {
    const due = parseDue(body.due);
    if (!due) throw bad('Give the due date as YYYY-MM-DD.');
    Object.assign(row, due);
  }
  if (body.parent) {
    const { item: parent } = await loadItem(session, body.parent, db);
    if (parent.project_id !== project.id) throw bad('A sub-item belongs in the same project as its parent.');
    row.parent_id = parent.id;
  }
  if (body.recurrence) {
    if (!RECURRENCES.includes(body.recurrence)) throw bad('Repeat daily, on weekdays, weekly, monthly or yearly.');
    row.recurrence = body.recurrence;
  }
  if (Array.isArray(body.tags)) row.tags = body.tags.map((t) => clean(t, 40).toLowerCase()).filter(Boolean).slice(0, 12);
  const people = body.assignees === undefined ? [] : await checkPeople(body.assignees, db);
  if (people === null) throw bad('Assign people who are on the team.');
  const [item] = await db.insert('core', 'work_items', row);
  for (const pid of people) await db.insert('core', 'work_assignees', { item_id: item.id, person_id: pid });
  await audit(db, session, 'create', item.id, { title, project: project.id });
  await tellAssigned(session, item, people, project, db);
  return { ...item, assignee_ids: people };
}

const EDITABLE = ['status', 'title', 'body', 'priority', 'due', 'start', 'estimate', 'recurrence', 'field', 'assignees', 'tags', 'archived', 'project', 'remind'];

/** One change to one item: { change, value }. */
export async function updateItem(session, body, db = REAL) {
  const { item, project } = await loadItem(session, body.id, db);
  const change = String(body.change || '');
  if (!EDITABLE.includes(change)) throw bad(`Change one of: ${EDITABLE.join(', ')}.`);
  const v = body.value;
  let fields = null;
  if (change === 'status') {
    const s = findStatus(project, v);
    if (!s) throw bad('That status isn’t one of this project’s.');
    fields = statusFields(s);
  } else if (change === 'title') {
    const t = clean(v, 300);
    if (!t) throw bad('A title can’t be empty.');
    fields = { title: t };
  } else if (change === 'body') {
    fields = { body: cleanBlock(v, 20000) };
  } else if (change === 'priority') {
    if (v !== null && !PRIORITIES.includes(v)) throw bad('Priority is urgent, high, normal, low or none.');
    fields = { priority: v };
  } else if (change === 'due') {
    const d = parseDue(v);
    if (!d) throw bad('Give the due date as YYYY-MM-DD, or empty to clear it.');
    fields = d;
  } else if (change === 'tags') {
    if (!Array.isArray(v)) throw bad('Tags are a list.');
    fields = { tags: v.map((t) => clean(t, 40).toLowerCase()).filter(Boolean).slice(0, 12) };
  } else if (change === 'archived') {
    fields = { archived: v === true };
  } else if (change === 'start') {
    const d = parseDue(v);
    if (!d) throw bad('Give the start date as YYYY-MM-DD, or empty to clear it.');
    fields = { start_at: d.due_at };
  } else if (change === 'remind') {
    // A moment, or empty for none: whoever it's assigned to gets a push then (core.remind_due, sql/040).
    const t = v ? Date.parse(v) : null;
    if (v && (Number.isNaN(t) || t < Date.now() - 60_000)) throw bad('Choose a time that’s still ahead.');
    fields = { remind_at: t ? new Date(t).toISOString() : null, reminded_at: null };
  } else if (change === 'estimate') {
    const n = v === null || v === '' ? null : Number(v);
    if (n !== null && !(Number.isInteger(n) && n >= 0 && n <= 100000)) throw bad('The estimate is a whole number of minutes.');
    fields = { time_estimate_min: n };
  } else if (change === 'recurrence') {
    if (v !== null && v !== '' && !RECURRENCES.includes(v)) throw bad('Repeat daily, on weekdays, weekly, monthly, yearly or not at all.');
    fields = { recurrence: v || null };
  } else if (change === 'field') {
    const def = fieldsOf(project).find((f) => f.key === (v && v.key));
    if (!def) throw bad('That field isn’t one of this project’s.');
    const val = fieldValue(def, v.value);
    if (val === undefined) throw bad(`That isn’t a valid ${def.type} for ${def.name}.`);
    const next = { ...(item.fields || {}) };
    if (val === null) delete next[def.key]; else next[def.key] = val;
    fields = { fields: next };
  }
  if (change === 'assignees') {
    const people = await checkPeople(v, db);
    if (people === null) throw bad('Assign people who are on the team.');
    const now = await db.select('core', 'work_assignees', `select=person_id&item_id=eq.${item.id}`) || [];
    const have = now.map((r) => r.person_id);
    for (const pid of people) if (!have.includes(pid)) await db.insert('core', 'work_assignees', { item_id: item.id, person_id: pid });
    for (const pid of have) if (!people.includes(pid)) await db.remove('core', 'work_assignees', `item_id=eq.${item.id}&person_id=eq.${pid}`);
    await audit(db, session, 'assign', item.id, { from: have, to: people });
    await tellAssigned(session, item, people.filter((pid) => !have.includes(pid)), project, db);
    return { ...item, assignee_ids: people };
  }
  if (change === 'project') return moveItem(session, item, project, v, db);
  const [row] = await db.patch('core', 'work_items', `id=eq.${item.id}`, fields);
  await audit(db, session, change === 'status' ? 'status' : 'update', item.id, { change, from: change === 'status' ? item.status : undefined, to: change === 'body' ? '(text)' : v });
  if (change === 'status' && fields.closed && !item.closed && item.recurrence) {
    const next = await repeatItem(session, item, project, db);
    return { ...row, next_id: next.id };
  }
  return row;
}

/** The fields an item keeps when it moves to another project: the status of the same name there (or that
 *  project's first status) and only the custom fields that project also has. */
export function movedFields(item, to) {
  const s = findStatus(to, item.status) || statusesOf(to)[0];
  const keys = new Set(fieldsOf(to).map((f) => f.key));
  const kept = Object.fromEntries(Object.entries(item.fields || {}).filter(([k]) => keys.has(k)));
  const out = { project_id: to.id, fields: kept, status: s.name, status_type: s.type, closed: s.type === 'closed' };
  if (out.closed !== Boolean(item.closed)) out.completed_at = out.closed ? new Date().toISOString() : null;
  return out;
}

/** Moves a top-level item, with its sub-items, to another project the person can see. */
async function moveItem(session, item, from, toId, db) {
  if (item.parent_id) throw bad('Move the parent item; its sub-items go with it.');
  const { project: to } = await loadProject(session, toId, db);
  if (to.id === from.id) return item;
  const [row] = await db.patch('core', 'work_items', `id=eq.${item.id}`, movedFields(item, to));
  const kids = await db.select('core', 'work_items', `select=id,status,closed,fields&parent_id=eq.${item.id}`) || [];
  for (const k of kids) await db.patch('core', 'work_items', `id=eq.${k.id}`, movedFields(k, to));
  await audit(db, session, 'move', item.id, { from: from.id, to: to.id, sub_items: kids.length });
  return row;
}

/** A copy of an item in the same project and status: its notes, priority, dates, tags, custom fields, estimate,
 *  repeat, assignees and checklist (unticked). Comments, time, links and sub-items stay with the original. */
export async function duplicateItem(session, body, db = REAL) {
  const { item } = await loadItem(session, body.id, db);
  const title = `${item.title} (copy)`.slice(0, 300);
  const [copy] = await db.insert('core', 'work_items', {
    project_id: item.project_id, parent_id: item.parent_id || null, title, body: item.body || '',
    status: item.status, status_type: item.status_type, closed: Boolean(item.closed), completed_at: item.closed ? new Date().toISOString() : null,
    priority: item.priority || null, due_at: item.due_at || null, due_has_time: Boolean(item.due_has_time), start_at: item.start_at || null,
    tags: item.tags || [], fields: item.fields || {}, time_estimate_min: item.time_estimate_min ?? null, recurrence: item.recurrence || null,
    sort: (Number(item.sort) || 0) + 0.5, source: 'native', clickup_id: null, archived: false, created_by: session.personId || null
  });
  const who = await db.select('core', 'work_assignees', `select=person_id&item_id=eq.${item.id}`) || [];
  for (const r of who) await db.insert('core', 'work_assignees', { item_id: copy.id, person_id: r.person_id });
  const list = await db.select('core', 'work_checklist', `select=body,sort&item_id=eq.${item.id}&order=sort.asc`) || [];
  for (const c of list) await db.insert('core', 'work_checklist', { item_id: copy.id, body: c.body, done: false, done_by: null, done_at: null, sort: c.sort });
  await audit(db, session, 'duplicate', copy.id, { from: item.id });
  return { ...copy, assignee_ids: who.map((r) => r.person_id) };
}

/** Makes the next one of a repeating item, with its dates moved on and its
 *  checklist unticked. Called when the item is closed, here and by the office's
 *  desk (lib/office-desk.js). fields.repeat_of names the one it follows, so a
 *  second close of the same item doesn't make a second next one. */
export async function makeNext(item, project, db = REAL, { personId = null } = {}) {
  const [made] = await db.select('core', 'work_items', `select=id&fields->>repeat_of=eq.${item.id}&limit=1`) || [];
  if (made) return { ...made, already: true };
  const first = statusesOf(project)[0];
  const [next] = await db.insert('core', 'work_items', {
    project_id: item.project_id, parent_id: item.parent_id || null, title: item.title, body: item.body || '', ...statusFields(first),
    priority: item.priority || null, ...nextDates(item), due_has_time: Boolean(item.due_has_time),
    tags: (item.tags || []).filter((t) => t !== 'waiting-on-mk'), fields: nextFields(item.fields, item.id), time_estimate_min: item.time_estimate_min ?? null, recurrence: item.recurrence,
    sort: item.sort || 0, source: 'native', clickup_id: null, archived: false, created_by: personId || null
  });
  const who = await db.select('core', 'work_assignees', `select=person_id&item_id=eq.${item.id}`) || [];
  for (const r of who) await db.insert('core', 'work_assignees', { item_id: next.id, person_id: r.person_id });
  const list = await db.select('core', 'work_checklist', `select=body,sort&item_id=eq.${item.id}&order=sort.asc`) || [];
  for (const c of list) await db.insert('core', 'work_checklist', { item_id: next.id, body: c.body, done: false, done_by: null, done_at: null, sort: c.sort });
  return next;
}

async function repeatItem(session, item, project, db) {
  const next = await makeNext(item, project, db, { personId: session.personId });
  if (!next.already) await audit(db, session, 'repeat', next.id, { from: item.id, every: item.recurrence });
  return next;
}

/** The team, for assignee pickers: active people with a name. */
export async function teamPeople(session, db = REAL) {
  requireWork(session);
  const rows = await db.select('core', 'people', 'select=id,full_name,email,active&active=eq.true&order=full_name.asc&limit=500') || [];
  return rows.map((r) => ({ id: r.id, name: r.full_name || r.email, ...(/@assistants\.mkc\.invalid$/i.test(r.email || '') ? { ai: true } : {}) }));
}

/** Checklist inside an item: { id, action: add | toggle | remove, text?, entry? }. */
export async function checklist(session, body, db = REAL) {
  const { item } = await loadItem(session, body.id, db);
  const action = String(body.action || '');
  if (action === 'add') {
    const text = clean(body.text, 500);
    if (!text) throw bad('Write the checklist line first.');
    const have = await db.select('core', 'work_checklist', `select=id&item_id=eq.${item.id}`) || [];
    if (have.length >= 100) throw bad('A checklist holds up to 100 lines.');
    const [row] = await db.insert('core', 'work_checklist', { item_id: item.id, body: text, done: false, done_by: null, done_at: null, sort: Date.now() });
    await audit(db, session, 'checklist_add', item.id, {});
    return row;
  }
  if (!UUID_RE.test(String(body.entry || ''))) throw bad('A valid checklist line is required.');
  const [line] = await db.select('core', 'work_checklist', `select=*&id=eq.${body.entry}&item_id=eq.${item.id}`) || [];
  if (!line) throw json(404, { error: 'Checklist line not found.' });
  if (action === 'toggle') {
    const done = !line.done;
    const [row] = await db.patch('core', 'work_checklist', `id=eq.${line.id}`, { done, done_by: done ? session.personId || null : null, done_at: done ? new Date().toISOString() : null });
    await audit(db, session, 'checklist_tick', item.id, { done });
    return row;
  }
  if (action === 'remove') {
    await db.remove('core', 'work_checklist', `id=eq.${line.id}`);
    await audit(db, session, 'checklist_remove', item.id, {});
    return { removed: line.id };
  }
  throw bad('Checklist action is add, toggle or remove.');
}

/** Time tracked on an item: { id, action: add | remove, minutes?, note?, day?, entry? }.
 *  People remove only their own entries; super admins remove any. */
export async function trackTime(session, body, db = REAL) {
  const { item } = await loadItem(session, body.id, db);
  const action = String(body.action || 'add');
  if (action === 'add') {
    const minutes = Number(body.minutes);
    if (!(Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440)) throw bad('Log between 1 minute and 24 hours.');
    const day = body.day ? parseDue(body.day) : null;
    if (body.day && (!day || day.due_has_time)) throw bad('Give the day as YYYY-MM-DD.');
    const [row] = await db.insert('core', 'work_time_entries', { item_id: item.id, person_id: session.personId || null, minutes, note: clean(body.note, 300), worked_on: body.day || new Date().toISOString().slice(0, 10) });
    await audit(db, session, 'time_add', item.id, { minutes });
    return row;
  }
  if (action === 'remove') {
    if (!UUID_RE.test(String(body.entry || ''))) throw bad('A valid time entry is required.');
    const [e] = await db.select('core', 'work_time_entries', `select=*&id=eq.${body.entry}&item_id=eq.${item.id}`) || [];
    if (!e) throw json(404, { error: 'Time entry not found.' });
    if (e.person_id !== session.personId && session.role !== 'super_admin') throw json(403, { error: 'You can remove only your own time.' });
    await db.remove('core', 'work_time_entries', `id=eq.${e.id}`);
    await audit(db, session, 'time_remove', item.id, { minutes: e.minutes });
    return { removed: e.id };
  }
  throw bad('Time action is add or remove.');
}

/** Watch or stop watching an item yourself: { id, on }. */
export async function watch(session, body, db = REAL) {
  const { item } = await loadItem(session, body.id, db);
  const me = session.personId;
  if (!me) throw bad('Your account isn’t linked to a person in MKC Core yet.');
  const [have] = await db.select('core', 'work_watchers', `select=person_id&item_id=eq.${item.id}&person_id=eq.${me}`) || [];
  if (body.on !== false && !have) await db.insert('core', 'work_watchers', { item_id: item.id, person_id: me });
  if (body.on === false && have) await db.remove('core', 'work_watchers', `item_id=eq.${item.id}&person_id=eq.${me}`);
  return { watching: body.on !== false };
}

/** Sets a project's custom fields: { project, fields: [{ key?, name, type, options? }] }. */
export async function setProjectFields(session, body, db = REAL) {
  requireManager(session);
  const { project } = await loadProject(session, body.project, db);
  if (!Array.isArray(body.fields) || body.fields.length > 20) throw bad('Give up to 20 fields.');
  const out = [];
  for (const f of body.fields) {
    const name = clean(f && f.name, 60);
    if (!name || !FIELD_TYPES.includes(f.type)) throw bad(`Each field needs a name and a type: ${FIELD_TYPES.join(', ')}.`);
    const key = (f.key && /^[a-z][a-z0-9_]{0,39}$/.test(f.key) ? f.key : name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'f_$1').slice(0, 40)) || `field_${out.length + 1}`;
    if (out.some((x) => x.key === key)) throw bad(`Two fields share the name ${name}.`);
    const def = { key, name, type: f.type };
    if (f.type === 'select') {
      def.options = [...new Set((f.options || []).map((o) => clean(o, 60)).filter(Boolean))].slice(0, 30);
      if (!def.options.length) throw bad(`${name} needs at least one choice.`);
    }
    out.push(def);
  }
  const [row] = await db.patch('core', 'work_projects', `id=eq.${project.id}`, { fields: out });
  await audit(db, session, 'project_fields', project.id, { count: out.length });
  return { ...row, fields: out };
}

export async function addComment(session, body, db = REAL) {
  const { item } = await loadItem(session, body.id, db);
  const text = cleanBlock(body.text, 10000).trim();
  if (!text) throw bad('Write something first.');
  const [row] = await db.insert('core', 'work_comments', { item_id: item.id, author_person_id: session.personId || null, author_name: clean(session.fullName || session.email, 120), body: text, is_log: /^\[LOG\]/.test(text) });
  await audit(db, session, 'comment', item.id, {});
  return row;
}

/** Links an item to a CRM record (core.tasks id), a Frontrow client or another item. */
export async function addLink(session, body, db = REAL) {
  const { item } = await loadItem(session, body.id, db);
  const relation = RELATIONS.includes(body.relation) ? body.relation : 'about';
  const row = { item_id: item.id, core_task_id: null, company_id: null, other_item_id: null, relation, created_by: session.personId || null };
  if (body.record) {
    if (!UUID_RE.test(String(body.record))) throw bad('A valid CRM record is required.');
    const [t] = await db.select('core', 'tasks', `select=id,list_id,gone&id=eq.${body.record}`) || [];
    const [l] = t ? await db.select('core', 'lists', `select=id,kind&id=eq.${t.list_id}`) || [] : [];
    if (!t || t.gone || !l || !String(l.kind).startsWith('crm_') || !opensKind(session, l.kind)) throw json(404, { error: 'CRM record not found.' });
    row.core_task_id = t.id;
  } else if (body.company) {
    if (!UUID_RE.test(String(body.company))) throw bad('A valid client is required.');
    const [c] = await db.select('frontrow', 'companies', `select=id&id=eq.${body.company}`) || [];
    if (!c || !opens(session, 'clients')) throw json(404, { error: 'Client not found.' });
    row.company_id = c.id;
  } else if (body.item) {
    const { item: other } = await loadItem(session, body.item, db);
    if (other.id === item.id) throw bad('An item can’t link to itself.');
    row.other_item_id = other.id;
  } else {
    throw bad('Link to a CRM record, a client or another item.');
  }
  const [saved] = await db.insert('core', 'work_links', row);
  await audit(db, session, 'link', item.id, { relation, record: row.core_task_id, company: row.company_id, item: row.other_item_id });
  return saved;
}

/* ---------- ClickUp import (the plan's next step; pure mapping here) ---------- */

/** Maps a ClickUp status onto a project's workflow: same name if it exists,
 *  else the first status of the same type (ClickUp's "custom" = active). */
export function mapClickUpStatus(project, cuStatus) {
  const name = String((cuStatus && (cuStatus.status || cuStatus.name)) || '').toLowerCase();
  const exact = findStatus(project, name);
  if (exact) return exact;
  const t = { open: 'open', custom: 'active', done: 'done', closed: 'closed' }[cuStatus && cuStatus.type] || 'open';
  const list = statusesOf(project);
  return list.find((s) => s.type === t) || list[0];
}

/** A ClickUp task (API shape) as a work_items row for the given project. */
export function itemFromClickUp(project, task) {
  const status = mapClickUpStatus(project, task.status);
  const due = task.due_date ? new Date(Number(task.due_date)).toISOString() : null;
  const prio = task.priority && String(task.priority.priority || task.priority).toLowerCase();
  return {
    project_id: project.id,
    title: clean(task.name, 300) || '(untitled)',
    body: cleanBlock(task.text_content || task.description || '', 20000),
    ...statusFields(status, task.date_closed ? new Date(Number(task.date_closed)) : new Date()),
    priority: PRIORITIES.includes(prio) ? prio : null,
    due_at: due,
    due_has_time: Boolean(task.due_date_time),
    tags: (task.tags || []).map((t) => clean(t.name || t, 40).toLowerCase()).filter(Boolean).slice(0, 12),
    source: 'clickup',
    clickup_id: String(task.id)
  };
}
