import { notebookCount } from './notebook-count.js';
import { select, insert, patch, remove, json, clean, cleanBlock } from './core.js';
import { cu, clickupAvailable } from './clickup.js';
import { mirrorTask, refreshComments, okClickUpId, logStamp, parseLog } from './mirror.js';
import { canUseWork, canSeeSpace } from './work.js';
import { nyMidnight, localPatch, statusOn } from './local-change.js';
import { outboxReady, queue, flush, localCommentId, recordQueue } from './outbox.js';
import { isCoreRecord } from './list-home.js';
import { dealProjects, dealCompanies } from './statements.js';
import { offersFor } from './status-messages.js';
import { describeEdit, changesFor, statusWords } from './edit-line.js';

export { nyMidnight };

/* MKC Core's Sales screens: the CRM's Leads, Pipeline, Contacts, Accounts
 * and CRM tasks, read from MKC Core's copy of the ClickUp lists
 * (core.tasks, kept fresh by webhooks and the nightly pass in lib/mirror.js).
 *
 * Writes are saved in MKC Core first (sql/010_core_sales_first.sql): the
 * change is made to Core's own record straight away and queued, and
 * lib/outbox.js sends it on to ClickUp, so the old CRM app keeps showing the
 * same thing and nothing is lost while ClickUp is slow or down. Until 010
 * is applied, writes go the old way: to ClickUp first, then copied back.
 * Activity lines use the CRM's own
 * formats ("#note … — Name | 12/10/2026 | 4:05 PM", "[LOG] Status Old → New — Name | …"),
 * so a note added here reads the same in the CRM.
 *
 * Who may use it (this slice): super admins and managers, as for Work.
 *
 * Every function takes an optional db ({ select, insert }) so tests can pass a fake.
 */

const REAL = { select, insert, patch, remove };

/** The Sales menu: route key → the copied list and the columns its table shows. */
export const SALES = {
  leads: { kind: 'crm_leads', label: 'Leads', one: 'lead', columns: ['Primary Contact Email', 'Phone', 'Lead Source', 'Branch', 'Next Action Date'] },
  pipeline: { kind: 'crm_pipeline', label: 'Pipeline', one: 'deal', columns: ['Company/Account Name', 'Opportunity', 'Plan', 'Next Action', 'Next Action Date'] },
  contacts: { kind: 'crm_contacts', label: 'Contacts', one: 'contact', columns: ['Primary Contact Email', 'Phone', 'Lead/Contact Type', 'Branch'] },
  companies: { kind: 'crm_accounts', label: 'Accounts', one: 'account', columns: ['Industry', 'Account Status', 'Branch', 'Main Contact'] },
  'crm-tasks': { kind: 'crm_tasks', label: 'CRM Tasks', one: 'CRM task', columns: ['Related Account', 'Related Deal', 'Related Contact'] }
};
export const KEY_OF = Object.fromEntries(Object.entries(SALES).map(([k, v]) => [v.kind, k]));

/** The activity tags the CRM's Log Activity window offers. */
export const NOTE_TAGS = ['#note', '#call', '#email', '#meeting', '#follow-up', '#task-complete'];
const PRIORITY = { urgent: 1, high: 2, normal: 3, low: 4, none: null };
export const RELATIONSHIP_TYPES = ['list_relationship', 'relationship', 'tasks'];
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const bad = (message) => json(400, { error: message });

export function canUseSales(session) {
  return canUseWork(session);
}
function requireSales(session) {
  if (!canUseSales(session)) throw json(403, { error: 'Sales is open to managers and super admins for now.' });
}

/* ---------- reading the copy ---------- */

const NY_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const NY_LONG = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' });

/** A ClickUp date (ms) as its day in New York, YYYY-MM-DD. */
export function nyDayOf(msValue) {
  const n = Number(msValue);
  return n > 0 ? NY_DAY.format(new Date(n)) : '';
}


const money = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: n % 1 ? 2 : 0 }) : String(v);
};
const safeUrl = (v) => (/^https?:\/\/[^\s<>"]+$/i.test(String(v || '')) ? String(v) : null);
const safeEmail = (v) => (/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(String(v || '')) ? String(v) : null);
const safeTel = (v) => { const d = String(v || '').replace(/[^\d+]/g, ''); return d.length >= 7 && d.length <= 16 ? d : null; };

/**
 * One copied custom field, ready to show: { name, type, text, href?, day?, refs? }.
 * refs are the records a relationship field points at: [{ id, name, key }],
 * resolved through `byClickUp` (clickup id → { name, kind }).
 */
export function showField(f, byClickUp = new Map()) {
  const out = { name: String(f.name || ''), type: String(f.type || ''), text: '' };
  const v = f.value;
  if (RELATIONSHIP_TYPES.includes(f.type)) {
    out.refs = (Array.isArray(v) ? v : []).map((id) => {
      const r = byClickUp.get(String(id));
      return { id: String(id), name: r ? r.name : 'A record MKC Core doesn’t copy', key: r ? KEY_OF[r.kind] || null : null };
    });
    out.text = out.refs.map((r) => r.name).join(', ');
  } else if (f.type === 'date') {
    out.day = nyDayOf(v);
    out.text = out.day ? NY_LONG.format(new Date(Number(v))) : '';
  } else if (f.type === 'currency') {
    out.text = money(v);
  } else if (f.type === 'labels') {
    out.text = (Array.isArray(v) ? v : []).join(', ');
  } else if (f.type === 'users') {
    out.text = (Array.isArray(v) ? v : []).map((u) => u && u.name).filter(Boolean).join(', ');
  } else if (f.type === 'checkbox') {
    out.text = v === true || v === 'true' ? 'Yes' : 'No';
  } else {
    out.text = typeof v === 'string' ? v : (typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');
    if (f.type === 'url' && safeUrl(v)) out.href = safeUrl(v);
    if (f.type === 'email' && safeEmail(v)) out.href = `mailto:${safeEmail(v)}`;
    if (f.type === 'phone' && safeTel(v)) out.href = `tel:${safeTel(v)}`;
  }
  out.text = String(out.text).slice(0, 2000);
  return out;
}

export async function salesLists(db) {
  return await db.select('core', 'lists', `select=*&active=eq.true&kind=in.(${Object.values(SALES).map((s) => s.kind).join(',')})`) || [];
}

/** Names and kinds for the records some relationship fields point at. */
export async function lookup(ids, lists, db) {
  const want = [...new Set(ids.map(String))].filter((id) => okClickUpId(id) || isCoreRecord(id));
  const out = new Map();
  if (!want.length) return out;
  const kindOf = new Map(lists.map((l) => [l.id, l.kind]));
  for (let i = 0; i < want.length; i += 150) {
    const part = want.slice(i, i + 150);
    // Quoted: a record made in MKC Core has a ":" in its id, which PostgREST reserves in lists.
    const rows = await db.select('core', 'tasks', `select=clickup_id,name,list_id&gone=eq.false&clickup_id=in.(${part.map((id) => encodeURIComponent(`"${id}"`)).join(',')})`) || [];
    for (const r of rows) out.set(r.clickup_id, { name: r.name, kind: kindOf.get(r.list_id) || '' });
  }
  return out;
}

const relIds = (rows) => rows.flatMap((r) => (r.custom_fields || []).filter((f) => RELATIONSHIP_TYPES.includes(f.type)).flatMap((f) => (Array.isArray(f.value) ? f.value : [])));

/** How many records each Sales list holds, and how many are open. */
export async function salesSummary(session, db = REAL) {
  requireSales(session);
  const lists = await salesLists(db);
  const out = [];
  for (const [key, s] of Object.entries(SALES)) {
    const l = lists.find((x) => x.kind === s.kind);
    if (!l) { out.push({ key, label: s.label, copied: false, total: 0, open: 0 }); continue; }
    const rows = await db.select('core', 'tasks', `select=closed&list_id=eq.${l.id}&gone=eq.false&archived=eq.false&limit=5000`) || [];
    out.push({ key, label: s.label, copied: true, total: rows.length, open: rows.filter((r) => !r.closed).length });
  }
  return { lists: out };
}

/** One Sales list: its statuses, the table's columns and every record in it. */
export async function salesList(session, key, db = REAL) {
  requireSales(session);
  const s = SALES[key];
  if (!s) throw bad('Unknown list.');
  const lists = await salesLists(db);
  const l = lists.find((x) => x.kind === s.kind);
  if (!l) return { key, label: s.label, one: s.one, copied: false, statuses: [], columns: s.columns, records: [] };
  const rows = await db.select('core', 'tasks', `select=id,clickup_id,name,status,status_type,closed,priority,due_at,assignees,custom_fields,clickup_updated_at,url&list_id=eq.${l.id}&gone=eq.false&archived=eq.false&order=clickup_updated_at.desc&limit=5000`) || [];
  const refs = await lookup(relIds(rows), lists, db);
  const records = rows.map((r) => {
    const fields = (r.custom_fields || []).map((f) => showField(f, refs));
    const cells = {};
    for (const c of s.columns) { const f = fields.find((x) => x.name === c); if (f) cells[c] = f; }
    const amount = (r.custom_fields || []).find((f) => f.type === 'currency');
    return {
      id: r.id, clickup_id: r.clickup_id, name: r.name, status: r.status, status_type: r.status_type, closed: r.closed,
      priority: r.priority || null, due_at: r.due_at || null, updated_at: r.clickup_updated_at,
      assignees: (r.assignees || []).map((a) => a.name).filter(Boolean),
      amount: amount && Number.isFinite(Number(amount.value)) ? Number(amount.value) : null,
      cells,
      // Everything a search box should match, lower case.
      find: [r.name, r.status, ...(r.assignees || []).map((a) => a.name), ...fields.map((f) => f.text)].join(' ').toLowerCase().slice(0, 4000)
    };
  });
  const coreFirst = await outboxReady(db);
  // Rows can be changed right in the list when a change can be saved (as on a record).
  // A list that lives in MKC Core (sql/015) keeps its changes here; ClickUp isn't needed to make them.
  const home = l.home === 'core' ? 'core' : 'clickup';
  return { key, label: s.label, one: s.one, copied: true, core_first: coreFirst, home, can_write: coreFirst || clickupAvailable(), list: l.name, statuses: l.statuses || [], columns: s.columns, offers: await offersFor(key, db), records };
}

async function findRecord(clickupId, db) {
  // A ClickUp id, or a record made in MKC Core ("core:…", lib/sales-new.js).
  if (!okClickUpId(clickupId) && !isCoreRecord(clickupId)) return {};
  const [row] = await db.select('core', 'tasks', `select=*&clickup_id=eq.${encodeURIComponent(clickupId)}&gone=eq.false`) || [];
  if (!row) return {};
  const [list] = await db.select('core', 'lists', `select=*&id=eq.${row.list_id}`) || [];
  if (!list || !KEY_OF[list.kind]) return {};
  return { row, list };
}

/** One record: every field, its activity, what it's related to and the work about it. */
export async function salesRecord(session, clickupId, db = REAL) {
  requireSales(session);
  const { row, list } = await findRecord(clickupId, db);
  if (!row) throw json(404, { error: 'That record isn’t in MKC Core.' });
  const lists = await salesLists(db);

  // Related records, both ways: the fields on this one, and records whose fields point here.
  const outgoing = await db.select('core', 'task_links', `select=to_clickup_id,field_name&from_task_id=eq.${row.id}`) || [];
  const incoming = await db.select('core', 'task_links', `select=from_task_id,field_name&to_clickup_id=eq.${encodeURIComponent(row.clickup_id)}`) || [];
  const fromRows = incoming.length ? await db.select('core', 'tasks', `select=id,clickup_id&gone=eq.false&id=in.(${[...new Set(incoming.map((x) => x.from_task_id))].join(',')})`) || [] : [];
  const ids = [...outgoing.map((x) => x.to_clickup_id), ...fromRows.map((x) => x.clickup_id), ...relIds([row])];
  const refs = await lookup(ids, lists, db);
  const related = new Map();
  const add = (cid) => {
    const r = refs.get(String(cid));
    if (!r || !KEY_OF[r.kind] || String(cid) === row.clickup_id) return;
    related.set(String(cid), { id: String(cid), name: r.name, key: KEY_OF[r.kind], label: SALES[KEY_OF[r.kind]].one });
  };
  outgoing.forEach((x) => add(x.to_clickup_id));
  fromRows.forEach((x) => add(x.clickup_id));

  const comments = await db.select('core', 'task_comments', `select=clickup_comment_id,author_name,body,posted_at,is_log,log_what,log_who,log_ai&task_id=eq.${row.id}&order=posted_at.desc&limit=100`) || [];

  // What each save changed, old to new, for the lines that say so (lib/edit-line.js).
  let changed = new Map();
  if (comments.length) {
    try {
      const since = new Date(Date.parse(comments[comments.length - 1].posted_at) - 864e5).toISOString();
      changed = changesFor(comments, await db.select('core', 'audit_log', `select=at,detail&tool=eq.sales&action=in.(sales.edit,sales.status,sales.next_action)&entity_id=eq.${encodeURIComponent(row.clickup_id)}&at=gte.${encodeURIComponent(since)}&order=at.desc&limit=200`));
    } catch (e) { console.error('sales: what changed not read', e && e.message); }
  }

  // Work items in MKC Core that point at this record, in spaces this person can see.
  const links = await db.select('core', 'work_links', `select=item_id,relation&core_task_id=eq.${row.id}`) || [];
  let work = [];
  if (links.length) {
    const items = await db.select('core', 'work_items', `select=id,project_id,title,status,closed,due_at,archived&id=in.(${[...new Set(links.map((x) => x.item_id))].join(',')})`) || [];
    const projects = items.length ? await db.select('core', 'work_projects', `select=id,name,space_id&id=in.(${[...new Set(items.map((i) => i.project_id))].join(',')})`) || [] : [];
    const spaces = projects.length ? await db.select('core', 'work_spaces', `select=*&id=in.(${[...new Set(projects.map((p) => p.space_id))].join(',')})`) || [] : [];
    work = items.filter((i) => !i.archived).map((i) => {
      const p = projects.find((x) => x.id === i.project_id);
      const sp = p && spaces.find((x) => x.id === p.space_id);
      return canSeeSpace(session, sp) ? { id: i.id, title: i.title, status: i.status, closed: i.closed, due_at: i.due_at, where: `${sp.name} › ${p.name}` } : null;
    }).filter(Boolean);
  }

  const key = KEY_OF[list.kind];
  // A deal's project statements (lib/statements.js), and the accounts it could start one for.
  let statements = null;
  if (key === 'pipeline') {
    const found = await dealProjects(row.id, db);
    statements = { ...found, can: true, companies: found.ready ? await dealCompanies([...related.values()].filter((r) => r.key === 'companies').map((r) => r.id), db) : [] };
  }
  const outbox = await recordQueue(row.id, db);
  return {
    key, label: SALES[key].label, one: SALES[key].one,
    record: {
      id: row.id, clickup_id: row.clickup_id, name: row.name, status: row.status, status_type: row.status_type, closed: row.closed,
      priority: row.priority || null, due_at: row.due_at || null, updated_at: row.clickup_updated_at, created_at: row.clickup_created_at,
      description: String(row.description || '').slice(0, 20000), tags: row.tags || [],
      assignees: (row.assignees || []).map((a) => a.name).filter(Boolean),
      url: safeUrl(row.url),
      fields: (row.custom_fields || []).map((f) => showField(f, refs)).filter((f) => f.text || (f.refs && f.refs.length))
    },
    statuses: list.statuses || [],
    // The statuses that offer a message to the client (lib/status-messages.js).
    offers: await offersFor(key, db),
    related: [...related.values()].sort((a, b) => a.label.localeCompare(b.label) || a.name.localeCompare(b.name)),
    activity: comments.map((c) => ({
      at: c.posted_at, author: c.author_name || '', log: c.is_log === true, ai: c.log_ai === true,
      // Saved in MKC Core, not in ClickUp yet.
      waiting: String(c.clickup_comment_id || '').startsWith('core:'),
      what: c.is_log ? c.log_what : null, who: c.is_log ? c.log_who : null,
      text: String(c.body || '').slice(0, 4000),
      changes: changed.get(c)
    })),
    work,
    statements,
    notebook: await notebookCount(session, 'record', row.id, db),
    tags: NOTE_TAGS,
    // Saved in Core first once sql/010 is applied, so ClickUp being down doesn't stop a change.
    core_first: outbox.core_first,
    // Where the record's list lives (sql/015): 'core' keeps changes here instead of sending them to ClickUp.
    home: list.home === 'core' ? 'core' : 'clickup',
    outbox: { waiting: outbox.waiting, kept: outbox.kept || 0, failed: outbox.failed },
    can_write: outbox.core_first || clickupAvailable()
  };
}

/* ---------- writes (saved in Core first, then sent to ClickUp) ---------- */

async function audit(db, session, action, entityId, detail) {
  try {
    await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'sales', action, entity: 'task', entity_id: entityId ? String(entityId) : null, detail: detail || {} });
  } catch (e) {
    console.error('sales audit failed', action, e && e.message);
  }
}

/** Runs a ClickUp write; ClickUp's refusal becomes a plain answer. */
async function write(path, init, refused) {
  try {
    return await cu(path, init);
  } catch (e) {
    if (e.status === 429) throw json(503, { error: 'ClickUp is busy. Try again in a minute.' });
    if (e.status === 401) throw json(502, { error: 'ClickUp rejected MKC Core’s token. A super admin can check it in the Admin Console.' });
    throw json(502, { error: refused });
  }
}

/** Who the activity line names: the person's name, without the characters the CRM's format uses. */
const signer = (session) => clean(String(session.fullName || session.email || 'MKC Core').replace(/[|—\n]/g, ' '), 60).trim() || 'MKC Core';

async function postComment(row, textOut, db) {
  const posted = await write(`/task/${encodeURIComponent(row.clickup_id)}/comment`, { method: 'POST', body: { comment_text: textOut, notify_all: false } }, 'ClickUp did not save the note.');
  const commentId = String((posted && (posted.id || posted.hist_id)) || '');
  await refreshComments(row, { latestOnly: true });
  const [back] = commentId ? await db.select('core', 'task_comments', `select=clickup_comment_id&clickup_comment_id=eq.${encodeURIComponent(commentId)}`) || [] : [];
  return Boolean(back);
}

/** Checks a change and returns the value to save, as ClickUp names it. */
function checkChange(list, change, value) {
  if (change === 'status') {
    const s = statusOn(list, value);
    if (!s) throw bad(`“${value}” isn’t a status on ${list.name}.`);
    return s.name;
  }
  if (change === 'priority') {
    if (!Object.hasOwn(PRIORITY, value)) throw bad('Priority must be urgent, high, normal, low or none.');
    return value;
  }
  if (change === 'due') {
    if (value && (!DAY_RE.test(value) || Number.isNaN(Date.parse(value)))) throw bad('Give the due date as YYYY-MM-DD, or leave it empty to clear it.');
    return value;
  }
  if (change === 'next_action') {
    if (value && !nyMidnight(value)) throw bad('Give the date as YYYY-MM-DD.');
    return value;
  }
  throw bad('That change can’t be made here.');
}

/** A note or activity line saved in Core before ClickUp has it. Returns its placeholder id. */
async function localComment(row, body, session, db) {
  const id = localCommentId();
  const log = parseLog(body);
  const at = new Date().toISOString();
  await db.insert('core', 'task_comments', [{
    clickup_comment_id: id, task_id: row.id, author_clickup_id: null, author_name: signer(session),
    author_email: session.email ? String(session.email).toLowerCase() : null, body, posted_at: at,
    is_log: Boolean(log), log_what: log ? log.what : null, log_who: log ? log.who : null, log_ai: log ? log.ai : false, log_when: log ? log.when : null,
    synced_at: at
  }]);
  return id;
}

/** Sends what this record has waiting, then a few older changes from other records. Never throws. */
async function sendOn(row, db) {
  try { await flush({ db, taskId: row.id, limit: 10, deadline: Date.now() + 15_000 }); } catch (e) { console.error('sales: send to ClickUp failed', e && e.message); }
  try { await flush({ db, limit: 5, deadline: Date.now() + 8_000 }); } catch (e) { console.error('sales: older changes failed', e && e.message); }
}

/** Where one queued change stands: sent, pending or failed (with ClickUp's reason). */
async function stateOf(entry, db) {
  if (!entry || !entry.id) return { state: 'pending' };
  const [e] = await db.select('core', 'outbox', `select=state,last_error&id=eq.${entry.id}`) || [];
  return e ? { state: e.state, error: e.state === 'failed' ? e.last_error || '' : undefined } : { state: 'pending' };
}

/**
 * A change to a record: { id, change: status | priority | due | next_action, value }.
 * A status or a next action date also posts a "[LOG] …" line that says what it was and what it is now.
 * with_note: the date was set while logging activity, so it's shown with that note instead of on a line of its own.
 * Saved in MKC Core first, then sent to ClickUp (or, before sql/010, the old way).
 */
export async function updateRecord(session, body, db = REAL) {
  requireSales(session);
  if (!(await outboxReady(db))) return updateViaClickUp(session, body, db);
  const { row, list } = await findRecord(String(body.id || ''), db);
  if (!row) throw json(404, { error: 'That record isn’t in MKC Core.' });
  const change = String(body.change || '');
  const value = checkChange(list, change, clean(body.value, 120));

  const cols = localPatch(row, list, change, value);
  if (cols) await db.patch('core', 'tasks', `id=eq.${row.id}`, { ...cols, updated_at: new Date().toISOString() });
  const entry = await queue({ task: row, change, payload: { value }, personId: session.personId || null }, db);
  let logged = null, kept = {};
  const before = (row.custom_fields || []).find((f) => /^next action date$/i.test(String(f.name || '').trim()));
  const say = change === 'status' ? { name: 'Status', type: 'status', from: statusWords(row.status), to: statusWords(value) }
    : change === 'next_action' ? { name: 'Next Action Date', type: 'date', from: before ? nyDayOf(before.value) : '', to: value } : null;
  const said = say && describeEdit(SALES[KEY_OF[list.kind]].one, [say]);
  const note = said && said.what && body.with_note === true ? await ownNote(row, session, db) : null;
  if (note) kept = { line: String(note.body).split('\n')[0], changes: said.changes };
  else if (said && said.what) {
    const line = `[LOG] ${said.what} — ${signer(session)} | ${logStamp()}`;
    const commentId = await localComment(row, line, session, db);
    await queue({ task: row, change: 'note', payload: { text: line, comment_id: commentId }, personId: session.personId || null }, db);
    logged = true;
    kept = { line, changes: said.changes };
  }
  await audit(db, session, `sales.${change}`, row.clickup_id, { value, list: list.kind, saved: 'core', ...kept });
  await sendOn(row, db);

  const { state, error } = await stateOf(entry, db);
  const [now] = await db.select('core', 'tasks', `select=status&id=eq.${row.id}`) || [];
  return { done: true, saved: 'core', state, error, verified: state === 'sent', logged, status: now ? now.status : null };
}

/** The note this person logged on the record a moment ago. */
async function ownNote(row, session, db) {
  if (!session.email) return null;
  const since = new Date(Date.now() - 3 * 60_000).toISOString();
  const [n] = await db.select('core', 'task_comments', `select=body&task_id=eq.${row.id}&is_log=eq.false&author_email=eq.${encodeURIComponent(String(session.email).toLowerCase())}&posted_at=gte.${encodeURIComponent(since)}&order=posted_at.desc&limit=1`) || [];
  return n || null;
}

/** The old way, before sql/010: the change is made in ClickUp, then copied back. */
async function updateViaClickUp(session, body, db) {
  if (!clickupAvailable()) throw json(503, { error: 'MKC Core can’t reach ClickUp yet, so changes can’t be saved.' });
  const { row, list } = await findRecord(String(body.id || ''), db);
  if (!row) throw json(404, { error: 'That record isn’t in MKC Core.' });
  const change = String(body.change || '');
  const value = clean(body.value, 120);
  let stamp = null;

  if (change === 'status') {
    const names = (list.statuses || []).map((s) => s.name);
    const hit = names.find((n) => n.toLowerCase() === value.toLowerCase());
    if (!hit) throw bad(`“${value}” isn’t a status on ${list.name}.`);
    await write(`/task/${encodeURIComponent(row.clickup_id)}`, { method: 'PUT', body: { status: hit } }, 'ClickUp refused the status change.');
    stamp = `[LOG] Status ${statusWords(row.status)} → ${statusWords(hit)} — ${signer(session)} | ${logStamp()}`;
  } else if (change === 'priority') {
    if (!Object.hasOwn(PRIORITY, value)) throw bad('Priority must be urgent, high, normal, low or none.');
    await write(`/task/${encodeURIComponent(row.clickup_id)}`, { method: 'PUT', body: { priority: PRIORITY[value] } }, 'ClickUp refused the change.');
  } else if (change === 'due') {
    if (value && (!DAY_RE.test(value) || Number.isNaN(Date.parse(value)))) throw bad('Give the due date as YYYY-MM-DD, or leave it empty to clear it.');
    await write(`/task/${encodeURIComponent(row.clickup_id)}`, { method: 'PUT', body: value ? { due_date: Date.parse(`${value}T17:00:00Z`), due_date_time: false } : { due_date: null } }, 'ClickUp refused the change.');
  } else if (change === 'next_action') {
    const ms = value ? nyMidnight(value) : null;
    if (value && !ms) throw bad('Give the date as YYYY-MM-DD.');
    // The field's id comes from the list, since an empty field isn't in the copy.
    const fields = ((await write(`/list/${encodeURIComponent(list.clickup_list_id)}/field`, {}, 'ClickUp did not list the fields.')) || {}).fields || [];
    const f = fields.find((x) => /^next action date$/i.test(String(x.name || '').trim()) && x.type === 'date');
    if (!f) throw bad(`${list.name} has no Next Action Date field.`);
    await write(`/task/${encodeURIComponent(row.clickup_id)}/field/${encodeURIComponent(f.id)}`, value ? { method: 'POST', body: { value: ms, value_options: { time: false } } } : { method: 'DELETE' }, 'ClickUp refused the date.');
  } else {
    throw bad('That change can’t be made here.');
  }

  const fresh = await mirrorTask(row.clickup_id);
  const now = fresh.row || null;
  let logged = null;
  if (stamp) {
    try { logged = await postComment(row, stamp, db); } catch { logged = false; }
  }
  await audit(db, session, `sales.${change}`, row.clickup_id, { value, list: list.kind });
  let verified = false;
  if (now) {
    if (change === 'status') verified = String(now.status).toLowerCase() === value.toLowerCase();
    else if (change === 'priority') verified = String(now.priority || 'none') === value;
    else if (change === 'due') verified = (now.due_at ? String(now.due_at).slice(0, 10) : '') === value;
    else {
      const f = (now.custom_fields || []).find((x) => /^next action date$/i.test(String(x.name || '').trim()));
      verified = (f ? nyDayOf(f.value) : '') === value;
    }
  }
  return { done: true, verified, logged, status: now ? now.status : null };
}

/** A note in the CRM's own format: "#call [2026-12-10] Left a message — Name | stamp". */
export function noteText({ tag, day, text, response }, who, stamp = logStamp()) {
  const t = NOTE_TAGS.includes(tag) ? tag : '#note';
  const d = DAY_RE.test(String(day || '')) ? ` [${day}]` : '';
  const body = cleanBlock(String(text || ''), 3000).trim().replace(/\s*\n\s*/g, ' ');
  const reply = cleanBlock(String(response || ''), 1000).trim();
  return `${t}${d} ${body} — ${who} | ${stamp}${reply ? `\n\nResponse: ${reply}` : ''}`;
}

/** Finds a Sales record by its id (a ClickUp id or "core:…"): { row, list }, or {} when it isn't one. */
export const salesRecordRow = (clickupId, db = REAL) => findRecord(String(clickupId || ''), db);

/** Posts a whole activity line (already worded, "[LOG] …") on a record, as addNote does: saved in Core
 *  first, then sent to ClickUp. Used by Message (lib/messages.js), which has no session at send time when
 *  the timer sends a scheduled message: `who` stands in for it ({ personId, fullName, email }). */
export async function logOnRecord(who, clickupId, line, db = REAL) {
  const { row } = await findRecord(String(clickupId || ''), db);
  if (!row) return false;
  if (await outboxReady(db)) {
    const commentId = await localComment(row, line, who, db);
    await queue({ task: row, change: 'note', payload: { text: line, comment_id: commentId }, personId: who.personId || null }, db);
    await sendOn(row, db);
    return true;
  }
  if (!clickupAvailable()) return false;
  return postComment(row, line, db);
}

/** Logs activity on a record: { id, tag?, day?, text, response? }. Saved in Core first, then sent to ClickUp. */
export async function addNote(session, body, db = REAL) {
  requireSales(session);
  const coreFirst = await outboxReady(db);
  if (!coreFirst && !clickupAvailable()) throw json(503, { error: 'MKC Core can’t reach ClickUp yet, so notes can’t be saved.' });
  const { row, list } = await findRecord(String(body.id || ''), db);
  if (!row) throw json(404, { error: 'That record isn’t in MKC Core.' });
  if (!String(body.text || '').trim()) throw bad('Write what happened.');
  const textOut = noteText(body, signer(session));
  if (coreFirst) {
    const commentId = await localComment(row, textOut, session, db);
    const entry = await queue({ task: row, change: 'note', payload: { text: textOut, comment_id: commentId }, personId: session.personId || null }, db);
    await audit(db, session, 'sales.note', row.clickup_id, { tag: NOTE_TAGS.includes(body.tag) ? body.tag : '#note', list: list.kind, saved: 'core' });
    await sendOn(row, db);
    const { state, error } = await stateOf(entry, db);
    return { done: true, saved: 'core', state, error, verified: state === 'sent', text: textOut };
  }
  const verified = await postComment(row, textOut, db);
  await audit(db, session, 'sales.note', row.clickup_id, { tag: NOTE_TAGS.includes(body.tag) ? body.tag : '#note', list: list.kind });
  return { done: true, verified, text: textOut };
}
