import { select, insert, patch, rpc, clean, cleanBlock, UUID_RE } from './core.js';
import { makeNext } from './work.js';

/* MKC Core — the office's desk in the Work space (sql/012_core_office_desk.sql).
 *
 * The MKC office keeps its routing map in its own database (office_routes).
 * While that map says ClickUp, the office door (api/core-office.js) answers
 * from MKC Core's copy of ClickUp, as before. Once the map says MKC Core, the
 * office sends { system: 'core' } and the door answers from the Work space
 * instead: the Digital Team projects, each assistant's home project, and the
 * items marked as waiting on MK. The assistants file into the same projects
 * with the core.office_* functions in sql/012.
 *
 * Items made in the Work space have uuid ids; ClickUp's copy has ClickUp ids.
 * A uuid always means a Work space item, whichever system the office is on,
 * so an item opened before the switch still opens after it, and back.
 *
 * Answers keep the shapes the office already reads from ClickUp
 * (id, name, status, closed, url, due_date, list, tags …).
 *
 * Since sql/025 an item's updates are its comments, each with a kind (update,
 * fyi, question, approval, answer, system), a one-line headline and up to 3
 * bullets. readItem answers them newest first as item.feed; needsYou answers
 * every open question and approval (core.office_inbox_sync); answerAsk
 * records MK's answer through core.office_answer, source 'office'. A duty
 * item (fields.office_duty) is the run's own: it shows as a missed run once
 * it is 2 hours past due and still open, and a closed one is left out of the
 * team read.
 *
 * Every function takes an optional db ({ select, insert, patch, rpc }) so tests can pass a fake.
 */

const DB = { select, insert, patch, rpc };
export const WAITING_TAG = 'waiting-on-mk';

/** The office's lists by place, under the names the office already knows. */
export const PLACE_LIST = { requests: 'Requests', 'daily-sync': 'Daily Sync', reports: 'Reports', cleanup: 'Clean-up Projects' };

const ITEM_COLS = 'id,project_id,title,body,status,status_type,closed,priority,due_at,tags,fields,created_at,updated_at,archived';
const PRIORITIES = ['urgent', 'high', 'normal', 'low'];
const REPEAT_COLS = 'id,project_id,parent_id,title,body,closed,priority,due_at,due_has_time,start_at,tags,fields,time_estimate_min,recurrence,sort';
const FEED_COLS = 'id,author_name,body,is_log,created_at,kind,bot,headline,bullets,about,deadline,state,parent_id,answer,answered_by,answered_at,answer_source,options,ask_name';
/** How late a duty item's run may be before it shows as missed (sql/025's sweep uses the same). */
export const MISSED_AFTER_MS = 2 * 3600e3;
export const ANSWER_ACTIONS = ['answer', 'approve', 'deny', 'skip', 'resolve'];

/** Whether an error is the database not having sql/025 yet (a column or relation missing). */
const notYet = (e) => Boolean(e && [400, 404].includes(e.status) && /42703|42P01|PGRST20[0-9]|does not exist|column/i.test(String(e.body || e.message || '')));

/** Whether a duty item's run is late: open, and 2 hours past due. */
export function runMissed(item, now = Date.now()) {
  return Boolean(item && item.fields && item.fields.office_duty) && !item.closed && Boolean(item.due_at) && Date.parse(item.due_at) < now - MISSED_AFTER_MS;
}

export const isItemId = (v) => UUID_RE.test(String(v || ''));
const msOf = (iso) => (iso ? String(Date.parse(iso)) : null);
const siteUrl = () => String(process.env.SITE_URL || 'https://frontrow-manager.mkcworkspace.com').replace(/\/+$/, '');
/** Where an item opens in the Manager's Work space. */
export const itemUrl = (item) => `${siteUrl()}/#/work/p/${item.project_id}/${item.id}`;

/** The office places: { key → project id }, and back. [] before sql/012. */
export async function places(db = DB) {
  let rows = [];
  try {
    rows = await db.select('core', 'office_places', 'select=key,project_id') || [];
  } catch (e) {
    if (!(e && (e.status === 404 || /PGRST205|42P01|does not exist/.test(String(e.body || e.message || ''))))) throw e;
  }
  const byKey = new Map(rows.map((r) => [r.key, r.project_id]));
  const byProject = new Map(rows.map((r) => [r.project_id, r.key]));
  return { rows, byKey, byProject, ready: rows.length > 0 };
}

async function projectsById(ids, db) {
  if (!ids.length) return new Map();
  const rows = await db.select('core', 'work_projects', `select=id,name,kind,statuses&id=in.(${ids.join(',')})`) || [];
  return new Map(rows.map((p) => [p.id, p]));
}

/** A Work space item in the shape the office reads. */
export function slimItem(item, project, place) {
  return {
    id: item.id, name: item.title, status: item.status, closed: Boolean(item.closed), url: itemUrl(item),
    due_date: msOf(item.due_at), date_updated: msOf(item.updated_at), date_created: msOf(item.created_at),
    priority: item.priority || null,
    list: { id: item.project_id, name: (place && PLACE_LIST[place]) || (project ? project.name : '') },
    tags: (item.tags || []).map((name) => ({ name })),
    source: 'core', bot: (item.fields && item.fields.office_bot) || null,
    duty: Boolean(item.fields && item.fields.office_duty), run_missed: runMissed(item)
  };
}

/**
 * The team read, from the Work space: the Digital Team projects' items, each
 * assistant's home project, and everything open marked as waiting on MK
 * (Work space items anywhere, and copied ClickUp items still carrying the tag).
 */
export async function teamFromWork({ tag = WAITING_TAG } = {}, db = DB) {
  const pl = await places(db);
  if (!pl.ready) return null;
  const projectIds = [...pl.byProject.keys()];
  const projects = await projectsById(projectIds, db);
  const rows = await db.select('core', 'work_items', `select=${ITEM_COLS}&project_id=in.(${projectIds.join(',')})&archived=eq.false&order=updated_at.desc&limit=800`) || [];
  const tasks = [];
  const homes = new Map();
  for (const r of rows) {
    // A duty item the run closed is history, not something for MK.
    if (r.closed && r.fields && r.fields.office_duty) continue;
    const key = pl.byProject.get(r.project_id) || '';
    if (key.startsWith('home:')) {
      const code = key.slice(5);
      if (!homes.has(code)) homes.set(code, []);
      homes.get(code).push(slimItem(r, projects.get(r.project_id)));
    } else if (PLACE_LIST[key]) {
      tasks.push(slimItem(r, projects.get(r.project_id), key));
    }
  }
  const staff = [...pl.byKey.entries()].filter(([k]) => k.startsWith('home:')).map(([k, pid]) => ({
    code: k.slice(5), list: { id: pid, name: (projects.get(pid) || {}).name || '' }, tasks: (homes.get(k.slice(5)) || []).slice(0, 60)
  }));
  return { tasks, staff, waiting: await waitingFromWork(tag, db) };
}

/** Everything open marked as waiting on MK, Work space first, then ClickUp's copy. */
export async function waitingFromWork(tag = WAITING_TAG, db = DB) {
  const open = await db.select('core', 'work_items', `select=${ITEM_COLS}&closed=eq.false&archived=eq.false&order=updated_at.desc&limit=1000`) || [];
  const marked = open.filter((r) => (r.tags || []).includes(tag));
  const projects = await projectsById([...new Set(marked.map((r) => r.project_id))], db);
  const pl = await places(db);
  const out = marked.map((r) => slimItem(r, projects.get(r.project_id), pl.byProject.get(r.project_id)));
  const copied = await db.select('core', 'tasks', 'select=clickup_id,list_id,name,status,closed,url,due_at,clickup_updated_at,clickup_created_at,priority,tags&closed=eq.false&gone=eq.false&archived=eq.false&order=clickup_updated_at.desc&limit=1000') || [];
  const lists = new Map((await db.select('core', 'lists', 'select=id,clickup_list_id,name') || []).map((l) => [l.id, l]));
  // A ClickUp item carried onto the desk (core.office_carry_over, sql/016) is listed once, as the desk's.
  const tagged = copied.filter((x) => (x.tags || []).includes(tag));
  const carried = new Set(tagged.length
    ? (await db.select('core', 'work_items', `select=clickup_id&archived=eq.false&clickup_id=in.(${tagged.map((t) => encodeURIComponent(`"${t.clickup_id}"`)).join(',')})`) || []).map((w) => w.clickup_id)
    : []);
  for (const t of tagged.filter((x) => !carried.has(x.clickup_id))) {
    const l = lists.get(t.list_id);
    out.push({
      id: t.clickup_id, name: t.name, status: t.status, closed: t.closed, url: t.url, due_date: msOf(t.due_at),
      date_updated: msOf(t.clickup_updated_at), date_created: msOf(t.clickup_created_at), priority: t.priority || null,
      list: { id: l ? l.clickup_list_id : '', name: l ? l.name : '' }, tags: (t.tags || []).map((name) => ({ name })), source: 'clickup'
    });
  }
  return out.slice(0, 100);
}

async function findItem(id, db) {
  if (!isItemId(id)) return null;
  const [row] = await db.select('core', 'work_items', `select=${ITEM_COLS}&id=eq.${id}&archived=eq.false`) || [];
  return row || null;
}

/** Whether the office may change an item: in an office place, or an assistant filed it. */
async function mayChange(item, db) {
  if (item.fields && item.fields.office_bot) return true;
  const pl = await places(db);
  return pl.byProject.has(item.project_id);
}

const statusesOf = (p) => (Array.isArray(p && p.statuses) ? p.statuses : []).filter((s) => s && typeof s.name === 'string');

async function audit(db, action, id, detail) {
  try {
    await db.insert('core', 'audit_log', [{ actor_person_id: null, tool: 'office', action, entity: 'work_item', entity_id: String(id), detail: { actor_type: 'office', ...detail } }]);
  } catch (e) { console.error('office desk audit failed', action, e && e.message); }
}

/** One item in full: { item } or null. */
export async function readItem(id, db = DB) {
  const row = await findItem(id, db);
  if (!row) return null;
  const projects = await projectsById([row.project_id], db);
  const project = projects.get(row.project_id);
  const pl = await places(db);
  const item = slimItem(row, project, pl.byProject.get(row.project_id));
  item.description = String(row.body || '').slice(0, 5000);
  item.statuses = statusesOf(project).map((s) => s.name);
  item.kind = pl.byProject.get(row.project_id) || 'work';
  let rows;
  try {
    rows = await db.select('core', 'work_comments', `select=${FEED_COLS}&item_id=eq.${row.id}&order=created_at.desc&limit=60`) || [];
  } catch (e) {
    if (!notYet(e)) throw e;
    rows = await db.select('core', 'work_comments', `select=id,author_name,body,created_at,is_log&item_id=eq.${row.id}&order=created_at.desc&limit=60`) || [];
  }
  item.comments = rows.slice(0, 20).reverse().map((c) => ({ author: c.author_name, body: String(c.body || '').slice(0, 2000), at: c.created_at, log: c.is_log, ai: /\(AI assistant\)/i.test(c.author_name || '') }));
  item.feed = feedOf(rows);
  item.duty = Boolean(row.fields && row.fields.office_duty);
  item.run_missed = runMissed(row);
  item.owner = (row.fields && row.fields.office_bot) || null;
  item.due_at = row.due_at || null;
  item.created_at = row.created_at;
  const lines = await db.select('core', 'work_checklist', `select=body,done&item_id=eq.${row.id}&order=sort.asc&limit=100`) || [];
  item.checklist = lines.map((l) => ({ text: l.body, done: Boolean(l.done) }));
  item.assignees = [];
  return { item };
}

/**
 * An item's comments as its activity feed, newest first: each finding once,
 * with MK's answer folded into the question it answers.
 */
export function feedOf(rows) {
  const ids = new Set(rows.map((c) => c.id));
  return rows
    .filter((c) => !(c.kind === 'answer' && c.parent_id && ids.has(c.parent_id)))
    .map((c) => {
      const headline = c.headline ? String(c.headline).slice(0, 200) : null;
      const bullets = Array.isArray(c.bullets) ? c.bullets.map((b) => String(b).slice(0, 220)).slice(0, 3) : [];
      const body = String(c.body || '');
      const plain = headline ? [headline, ...bullets.map((b) => `• ${b}`)].join('\n') : '';
      return {
        id: c.id, kind: c.kind || null, bot: c.bot || null, author: c.author_name || '', at: c.created_at,
        headline, bullets, about: c.about || null, deadline: c.deadline || null, state: c.state || null,
        answer: c.answer || null, answered_by: c.answered_by || null, answered_at: c.answered_at || null, source: c.answer_source || null,
        options: choices(c.options), waits_on: c.ask_name || null,
        parent: c.parent_id || null,
        // The full text only where it says more than the headline and bullets.
        text: !headline || (body.trim() !== plain.trim() && body.trim() !== headline) ? body.slice(0, 6000) : '',
        log: Boolean(c.is_log), ai: /\(AI assistant\)/i.test(c.author_name || '')
      };
    });
}

/** The choices to tap on a question (sql/037): up to 6 short texts, or none. */
function choices(v) { return Array.isArray(v) ? v.map((o) => clean(o, 80)).filter(Boolean).slice(0, 6) : []; }

/**
 * Everything that needs MK: open questions and approvals, then the older items
 * still marked waiting on him, urgent first (older than 48 hours, or due
 * within 72). { ready: false } before sql/025, with the marked items only.
 */
export async function needsYou(db = DB) {
  let rows = null;
  try {
    rows = await db.select('core', 'office_inbox_sync', 'select=*&limit=300') || [];
  } catch (e) {
    if (!notYet(e)) throw e;
  }
  if (rows === null) {
    const marked = (await waitingFromWork(WAITING_TAG, db)).filter((t) => t.source === 'core');
    return {
      ready: false,
      items: marked.map((t) => ({
        id: t.id, kind: 'waiting', bot: t.bot, item_id: t.id, item: t.name, project: t.list.name, question: t.name, about: null, bullets: [],
        created_at: t.date_created ? new Date(Number(t.date_created)).toISOString() : null, deadline: t.due_date ? new Date(Number(t.due_date)).toISOString() : null,
        source: 'item', url: t.url
      }))
    };
  }
  // The inbox view has no choices in it; they are read from the questions themselves.
  const offered = new Map();
  try {
    const own = await db.select('core', 'work_comments', 'select=id,options&state=eq.open&options=not.is.null&limit=300') || [];
    for (const c of own) offered.set(c.id, choices(c.options));
  } catch (e) { console.error('office needs: the choices could not be read', String((e && e.message) || e).slice(0, 200)); }
  return {
    ready: true,
    items: rows.map((r) => ({
      id: r.id, kind: r.kind, bot: r.bot || null, item_id: r.item_id, item: r.item, project: r.project,
      question: r.question, about: r.about || null, bullets: Array.isArray(r.bullets) ? r.bullets.slice(0, 3) : [], options: offered.get(r.id) || [],
      created_at: r.created_at, deadline: r.deadline || null, age_hours: Number(r.age_hours) || 0, urgent: Boolean(r.urgent),
      source: r.source, url: r.project_id ? itemUrl({ project_id: r.project_id, id: r.item_id }) : null
    }))
  };
}

/** MK's answer from the office: answer | approve | deny | skip | resolve, by question or item id. */
export async function answerAsk({ id, action, text, actor }, db = DB) {
  if (!isItemId(id)) return { status: 400, body: { message: 'That isn’t a question in MKC Core.' } };
  const a = String(action || 'answer').toLowerCase();
  if (!ANSWER_ACTIONS.includes(a)) return { status: 400, body: { message: `An answer is ${ANSWER_ACTIONS.join(', ')}.` } };
  const t = cleanBlock(String(text || ''), 4000).trim();
  if (a === 'answer' && !t) return { status: 400, body: { message: 'Write the answer first.' } };
  let out;
  try {
    out = await db.rpc('core', 'office_answer', { p_id: id, p_answer: t || null, p_source: 'office', p_action: a });
  } catch (e) {
    const said = String((e && (e.body || e.message)) || '').match(/office: ([^"\\]+)/);
    if (notYet(e) && !said) return { status: 503, body: { message: 'MKC Core can’t take answers yet (sql/025).' } };
    return { status: 400, body: { message: said ? said[1].trim() : 'MKC Core did not take the answer.' } };
  }
  if (!out || typeof out !== 'object') return { status: 502, body: { message: 'MKC Core did not take the answer.' } };
  console.log('office answer', JSON.stringify({ actor: clean(actor, 60), action: a, id, ok: out.ok, already: Boolean(out.already) }));
  return { status: 200, body: { linked: true, done: Boolean(out.ok), already: Boolean(out.already), state: out.state || null, answered_at: out.answered_at || null, source: out.source || null, item_id: out.item_id || null, bot: out.bot || null } };
}

/** A change MK approved: status | due_date | priority. Returns { status, body }. */
export async function updateItem({ id, change, value, actor }, db = DB) {
  const row = await findItem(id, db);
  if (!row) return { status: 404, body: { message: 'That item isn’t in MKC Core.' } };
  if (!(await mayChange(row, db))) return { status: 403, body: { message: 'That item isn’t the office’s to change.' } };
  const v = clean(value, 120);
  let changes = null;
  let project = null;
  if (change === 'status') {
    [project] = await db.select('core', 'work_projects', `select=statuses&id=eq.${row.project_id}`) || [];
    const all = statusesOf(project);
    const hit = all.find((s) => s.name.toLowerCase() === v.toLowerCase());
    if (!hit) return { status: 400, body: { message: `“${v}” isn’t a status on that list. Its statuses are: ${all.map((s) => s.name).join(', ')}.` } };
    const closed = hit.type === 'closed';
    changes = { status: hit.name, status_type: hit.type, closed, completed_at: closed ? new Date().toISOString() : null };
  } else if (change === 'due_date' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))) {
    changes = { due_at: `${v}T12:00:00.000Z`, due_has_time: false };
  } else if (change === 'priority' && (PRIORITIES.includes(v) || v === 'none')) {
    changes = { priority: v === 'none' ? null : v };
  }
  if (!changes) return { status: 400, body: { message: 'That change is not one the office can make.' } };
  await db.patch('core', 'work_items', `id=eq.${row.id}`, changes);
  // A repeating item MK closes from the office makes its next one, as it does in the Work space.
  let nextId = null;
  if (changes.closed && !row.closed) {
    const [full] = await db.select('core', 'work_items', `select=${REPEAT_COLS}&id=eq.${row.id}`) || [];
    if (full && full.recurrence) nextId = (await makeNext(full, project, db)).id;
  }
  const back = await findItem(row.id, db);
  await audit(db, 'office.update', row.id, { actor, change, value: v, ...(nextId ? { next_id: nextId } : {}) });
  const now = back ? { status: back.status, due: back.due_at ? String(back.due_at).slice(0, 10) : '', priority: back.priority || 'none' } : null;
  const verified = Boolean(now) && (change === 'status' ? now.status.toLowerCase() === v.toLowerCase() : change === 'due_date' ? now.due === v : now.priority === v);
  return { status: 200, body: { linked: true, done: true, verified, now, ...(nextId ? { next_id: nextId } : {}) } };
}

/** A comment MK approved. */
export async function commentItem({ id, text, actor }, db = DB) {
  const row = await findItem(id, db);
  if (!row) return { status: 404, body: { message: 'That item isn’t in MKC Core.' } };
  if (!(await mayChange(row, db))) return { status: 403, body: { message: 'That item isn’t the office’s to change.' } };
  const body = cleanBlock(String(text || ''), 4000).trim();
  if (!body) return { status: 400, body: { message: 'A comment needs some text.' } };
  const [saved] = await db.insert('core', 'work_comments', [{ item_id: row.id, author_name: clean(actor, 60) || 'office', body, is_log: false }]) || [];
  await audit(db, 'office.comment', row.id, { actor, text: body.slice(0, 300) });
  return { status: 200, body: { linked: true, done: true, verified: Boolean(saved), text: body } };
}

/** A new request from the office, in the Digital Team · Requests project. */
export async function createRequest({ name, description, actor }, db = DB) {
  const title = clean(name, 300);
  if (!title) return { status: 400, body: { message: 'A request needs a title.' } };
  const pl = await places(db);
  const pid = pl.byKey.get('requests');
  if (!pid) return { status: 503, body: { message: 'MKC Core’s Requests project isn’t set up yet (sql/012).' } };
  const [project] = await db.select('core', 'work_projects', `select=statuses&id=eq.${pid}`) || [];
  const first = statusesOf(project)[0] || { name: 'not started', type: 'open' };
  const [row] = await db.insert('core', 'work_items', [{
    project_id: pid, title, body: cleanBlock(String(description || ''), 8000), status: first.name, status_type: first.type, closed: false,
    priority: null, due_at: null, tags: [], fields: { office_route: 'request', office_actor: clean(actor, 60) || 'office' }, source: 'native', archived: false
  }]) || [];
  if (!row) return { status: 502, body: { message: 'MKC Core did not save the request.' } };
  await audit(db, 'office.create', row.id, { actor, name: title });
  return { status: 200, body: { linked: true, done: true, id: row.id, verified: true, now: null } };
}
