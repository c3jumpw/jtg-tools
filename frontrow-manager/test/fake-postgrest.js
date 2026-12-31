/* An in-memory stand-in for Supabase's REST API (PostgREST), plus fakes for
 * ClickUp, Resend, Gemini and Quo, used by the route tests.
 *
 * It reads the real table definitions from the migration, so a query that
 * names a column that doesn't exist fails here exactly as it would against
 * the live database — the bug most likely to slip through otherwise.
 *
 * Supports what Frontrow uses: select with embedded relations (incl.
 * !inner), eq / neq / is / in / ilike / gte filters (also on embedded
 * columns), or=(…), order, limit, insert (with on_conflict merge), patch,
 * delete, and database functions (rpc) a test stands in for.
 *
 * Kept identical to the copy in frontrow/test/ (a test checks).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, basename, join } from 'node:path';
import { randomUUID } from 'node:crypto';

const CORE = {
  'core.people': ['id', 'auth_user_id', 'email', 'full_name', 'phone', 'active', 'created_at', 'updated_at'],
  'core.tool_access': ['person_id', 'tool', 'role', 'created_at'],
  'core.audit_log': ['id', 'at', 'actor_person_id', 'tool', 'action', 'entity', 'entity_id', 'detail'],
  'core.sessions': ['token_hash', 'email', 'person_id', 'created_at', 'expires_at', 'ip', 'user_agent'],
  'core.magic_links': ['token_hash', 'email', 'created_at', 'expires_at', 'used_at', 'ip']
};

// Views from the migration, computed from the tables on each read.
const VIEWS = {
  // sql/025: open questions and approvals, then items still marked waiting on MK, urgent first.
  'core.office_inbox_sync': {
    cols: ['id', 'kind', 'bot', 'item_id', 'item', 'project_id', 'project', 'question', 'about', 'bullets', 'created_at', 'deadline', 'age_hours', 'urgent', 'source'],
    rows: (db) => {
      const now = Date.now();
      const items = new Map((db['core.work_items'] || []).map((i) => [i.id, i]));
      const projects = new Map((db['core.work_projects'] || []).map((p) => [p.id, p]));
      const urgent = (c, d) => Date.parse(c) < now - 48 * 3600e3 || (d != null && Date.parse(d) < now + 72 * 3600e3);
      const age = (c) => Math.round((now - Date.parse(c)) / 360e3) / 10;
      const live = (i) => i && !i.archived && projects.get(i.project_id) && !projects.get(i.project_id).archived;
      const asks = (db['core.work_comments'] || []).filter((c) => ['question', 'approval'].includes(c.kind) && c.state === 'open' && !c.ask_person_id && !c.ask_name && live(items.get(c.item_id)))
        .map((c) => { const i = items.get(c.item_id); return { id: c.id, kind: c.kind, bot: c.bot ?? null, item_id: i.id, item: i.title, project_id: i.project_id, project: projects.get(i.project_id).name, question: c.headline, about: c.about ?? null, bullets: c.bullets ?? null, created_at: c.created_at, deadline: c.deadline ?? null, age_hours: age(c.created_at), urgent: urgent(c.created_at, c.deadline), source: 'comment' }; });
      const marked = (db['core.work_items'] || []).filter((i) => (i.tags || []).includes('waiting-on-mk') && !i.closed && live(i))
        .map((i) => ({ id: i.id, kind: 'waiting', bot: (i.fields || {}).office_bot ?? null, item_id: i.id, item: i.title, project_id: i.project_id, project: projects.get(i.project_id).name, question: i.title, about: null, bullets: null, created_at: i.created_at, deadline: i.due_at ?? null, age_hours: age(i.created_at), urgent: urgent(i.created_at, i.due_at), source: 'item' }));
      const when = (d) => (d ? Date.parse(d) : Infinity);
      return [...asks, ...marked].sort((a, b) => (b.urgent - a.urgent) || (when(a.deadline) - when(b.deadline)) || (Date.parse(a.created_at) - Date.parse(b.created_at)));
    }
  },
  // sql/028: each person's assigned Work items, so My Work asks once however many there are.
  'core.work_assigned': {
    cols: ['person_id', 'id', 'project_id', 'parent_id', 'title', 'status', 'status_type', 'closed', 'archived', 'priority', 'due_at', 'due_has_time', 'recurrence', 'completed_at', 'updated_at', 'someday_at'],
    rows: (db) => (db['core.work_assignees'] || []).map((a) => {
      const i = (db['core.work_items'] || []).find((x) => x.id === a.item_id);
      return i ? { person_id: a.person_id, id: i.id, project_id: i.project_id, parent_id: i.parent_id ?? null, title: i.title, status: i.status, status_type: i.status_type, closed: Boolean(i.closed), archived: Boolean(i.archived), priority: i.priority ?? null, due_at: i.due_at ?? null, due_has_time: Boolean(i.due_has_time), recurrence: i.recurrence ?? null, completed_at: i.completed_at ?? null, updated_at: i.updated_at ?? null, someday_at: i.someday_at ?? null } : null;
    }).filter(Boolean)
  },
  'frontrow.company_overview': {
    cols: ['company_id', 'contacts', 'accounts', 'drafts', 'last_published_at'],
    rows: (db) => db['frontrow.companies'].map((c) => {
      const ups = db['frontrow.updates'].filter((u) => u.company_id === c.id);
      const pub = ups.filter((u) => u.status === 'published' && u.published_at).map((u) => u.published_at).sort();
      const people = db['frontrow.contact_companies'].filter((l) => l.company_id === c.id);
      return {
        company_id: c.id,
        contacts: people.length,
        accounts: people.filter((l) => db['frontrow.accounts'].some((a) => a.contact_id === l.contact_id && a.password_hash && a.status === 'active')).length,
        drafts: ups.filter((u) => u.status === 'draft').length,
        last_published_at: pub.length ? pub[pub.length - 1] : null
      };
    })
  },
  'frontrow.request_months': {
    cols: ['company_id', 'month', 'small_used', 'live', 'undone'],
    rows: (db) => {
      const out = new Map();
      for (const r of (db['frontrow.requests'] || []).filter((x) => x.confirmed_at)) {
        const month = `${new Date(r.confirmed_at).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).slice(0, 7)}-01`, k = `${r.company_id} ${month}`;
        const m = out.get(k) || { company_id: r.company_id, month, small_used: 0, live: 0, undone: 0 };
        if (r.size === 'small' && r.status !== 'closed') m.small_used++;
        if (r.status === 'live') m.live++;
        if (r.undone_at) m.undone++;
        out.set(k, m);
      }
      return [...out.values()];
    }
  }
};

/** Table columns from the migrations: the file given and every later
 *  numbered migration beside it (create table and alter table … add column). */
export function schemaFromMigration(sqlPath) {
  const dir = dirname(sqlPath);
  const first = basename(sqlPath);
  const files = readdirSync(dir).filter((f) => /^\d{3}_.*\.sql$/.test(f) && f >= first).sort();
  const sql = files.map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  const tables = { ...CORE };
  // frontrow tables, and the core tables MKC Core adds (007 onwards).
  const re = /create table (?:if not exists )?((?:frontrow|core)\.\w+) \(([\s\S]*?)\n\);/g;
  let m;
  while ((m = re.exec(sql))) {
    const cols = [];
    for (const line of m[2].split('\n')) {
      const t = line.trim();
      const w = (t.match(/^([a-z_][a-z0-9_]*)\s+/) || [])[1];
      if (!w || ['constraint', 'primary', 'unique', 'check', 'foreign'].includes(w)) continue;
      cols.push(w);
    }
    tables[m[1]] = cols;
  }
  // One statement may add several columns (sql/033).
  const alter = /alter table ((?:frontrow|core)\.\w+)\s+add column [^;]+;/g;
  while ((m = alter.exec(sql))) for (const [, col] of m[0].matchAll(/add column (?:if not exists )?([a-z_][a-z0-9_]*)/g)) if (tables[m[1]] && !tables[m[1]].includes(col)) tables[m[1]].push(col);
  for (const v of Object.keys(VIEWS)) if (sql.includes(`create view ${v} `) || sql.includes(`create or replace view ${v} `)) tables[v] = VIEWS[v].cols;
  return tables;
}

const REL = {
  'core.people': { tool_access: { table: 'core.tool_access', local: 'id', foreign: 'person_id', many: true } },
  'frontrow.contact_companies': {
    companies: { table: 'frontrow.companies', local: 'company_id', foreign: 'id', many: false },
    contacts: { table: 'frontrow.contacts', local: 'contact_id', foreign: 'id', many: false }
  }
};

const UNIQUE = {
  'core.people': [['email:lower']],
  'core.tool_access': [['person_id', 'tool']],
  'core.sessions': [['token_hash']],
  'core.magic_links': [['token_hash']],
  'frontrow.organizations': [['slug'], ['clickup_label'], ['custom_domain']],
  'frontrow.branches': [['organization_id', 'clickup_value']],
  'frontrow.contacts': [['email'], ['clickup_contact_id']],
  'frontrow.companies': [['clickup_account_id']],
  'frontrow.contact_companies': [['contact_id', 'company_id']],
  'frontrow.accounts': [['contact_id']],
  'frontrow.account_tokens': [['token_hash']],
  'frontrow.client_sessions': [['token_hash']],
  'frontrow.statement_items': [['project_id', 'portfolio_item_id']],
  'frontrow.statement_charges': [['project_id', 'month']],
  'frontrow.access_requests': [['confirm_token_hash']],
  'frontrow.staff_company_assignments': [['person_id', 'company_id']],
  'frontrow.staff_seen': [['person_id']],
  'frontrow.staff_org_assignments': [['person_id', 'organization_id']],
  'core.person_profiles': [['person_id']],
  'core.message_templates': [['id']],
  'core.inbox_lines': [['number']],
  'core.inbox_line_people': [['number', 'person_id']],
  'core.inbox_items': [['quo_id']],
  'core.push_subscriptions': [['endpoint']],
  'core.push_keys': [['id']],
  'frontrow.push_subscriptions': [['endpoint']],
  'core.email_senders': [['letter']],
  'core.brand_senders': [['slug']],
  'core.email_consents': [['email', 'brand']],
  'core.systeme_hooks': [['workspace']],
  'core.systeme_events': [['workspace', 'message_key']],
  'core.funnels': [['workspace', 'systeme_funnel_id'], ['workspace', 'sign_up_tag:lower']],
  'core.funnel_signups': [['email', 'brand']],
  'core.funnel_sales': [['workspace', 'order_ref']],
  'frontrow.sites': [['company_id', 'url']],
  'frontrow.site_pages': [['site_id', 'path']],
  'core.inbox_settings': [['id']],
  'frontrow.update_reads': [['update_id', 'contact_id']],
  'frontrow.settings': [['key']],
  'frontrow.notification_prefs': [['contact_id']],
  'core.lists': [['clickup_list_id']],
  'core.tasks': [['clickup_id']],
  'core.task_comments': [['clickup_comment_id']],
  'core.task_links': [['from_task_id', 'to_clickup_id', 'field_name']],
  'core.mirror_state': [['key']],
  'core.work_lineup': [['person_id', 'day', 'ref_id']],
  'core.work_items': [['clickup_id']],
  'core.work_projects': [['clickup_list_id']],
  'core.work_spaces': [['slug'], ['clickup_space_id']],
  'core.work_space_members': [['space_id', 'person_id']],
  'core.work_assignees': [['item_id', 'person_id']],
  'core.work_comments': [['clickup_id']],
  'core.work_checklist': [['clickup_id']],
  'core.space_imports': [['clickup_space_id']],
  'frontrow.portfolio_recaps': [['company_id', 'month']],
  'frontrow.portfolio_sources': [['company_id', 'repo', 'path']],
  'frontrow.portfolio_items': [['company_id', 'source', 'source_ref']],
  'core.space_import_items': [['item_id']],
  'core.events': [['came_from', 'came_ref']],
  'core.calendar_links': [['google_calendar', 'google_event'], ['event_id'], ['item_id']],
  'core.calendars': [['account_id', 'google_id']],
  'core.calendar_routes': [['person_id', 'kind', 'key']],
  'core.notebook_templates': [['entry_type']],
  'core.notebook_shown': [['page_id', 'entry_kind', 'entry_id']]
};

function splitTop(s) {
  const out = []; let depth = 0; let cur = '';
  for (const c of s) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += c;
  }
  if (cur) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

function parseSelect(sel) {
  return splitTop(sel || '*').map((part) => {
    const m = part.match(/^(\w+)(!inner)?\((.*)\)$/);
    if (m) return { embed: m[1], inner: Boolean(m[2]), cols: parseSelect(m[3]) };
    return { col: part };
  });
}

function likeToRegex(pattern) {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\' && i + 1 < pattern.length) { re += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); continue; }
    if (c === '%' || c === '*') re += '.*';
    else if (c === '_') re += '.';
    else re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 'is');
}

function test(value, op) {
  const [kind, ...rest] = op.split('.');
  // Inside or=(…) a value with reserved characters comes in double quotes.
  const raw = rest.join('.');
  const arg = /^".*"$/.test(raw) ? raw.slice(1, -1) : raw;
  const v = value === undefined ? null : value;
  if (kind === 'not') return !test(value, arg);
  if (kind === 'eq') return v !== null && String(v) === arg;
  if (kind === 'neq') return v === null || String(v) !== arg;
  if (kind === 'is') return arg === 'null' ? v === null : String(v) === arg;
  // PostgREST lets list values be double-quoted (needed for values holding , . : ( )).
  if (kind === 'in') return v !== null && arg.replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/^"(.*)"$/, '$1')).includes(String(v));
  if (kind === 'ilike') return v !== null && likeToRegex(arg).test(String(v));
  if (kind === 'cs') return Array.isArray(v) && arg.replace(/^\{|\}$/g, '').split(',').every((x) => v.map(String).includes(x));
  if (kind === 'gte') return v !== null && String(v) >= arg;
  if (kind === 'gt') return v !== null && String(v) > arg;
  if (kind === 'lte') return v !== null && String(v) <= arg;
  if (kind === 'lt') return v !== null && String(v) < arg;
  throw new Error(`fake postgrest: unsupported operator ${kind}`);
}

/** or=(email.ilike.*x*,full_name.ilike.*x*) */
function testOr(row, expr) {
  return splitTop(expr.replace(/^\(|\)$/g, '')).some((cond) => {
    const [col, ...op] = cond.split('.');
    return test(row[col], op.join('.'));
  });
}

/** A small fake ClickUp: tasks by id, list membership, comments, created
 *  tasks, list and folder details, task edits and webhooks. */
export function fakeClickUp({ tasks = [], fields = {}, listFields = null, lists = [], fieldDefs = {}, spaces = [], replies = {} } = {}) {
  const store = new Map(tasks.map((t) => [String(t.id), { ...t }]));
  const comments = [];
  const created = [];
  const relations = [];
  const edits = [];
  const webhooks = [];
  let nextId = 900000;
  let nextComment = 7000;
  async function handle(url, init = {}) {
    const u = new URL(url);
    const path = u.pathname.replace('/api/v2', '');
    const method = init.method || 'GET';
    const send = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    let m;
    if (method === 'GET' && (m = path.match(/^\/task\/([^/]+)$/))) {
      const t = store.get(decodeURIComponent(m[1]));
      return t ? send(200, t) : send(404, { err: 'Task not found', ECODE: 'ITEM_015' });
    }
    if (method === 'GET' && (m = path.match(/^\/list\/([^/]+)\/task$/))) {
      const page = Number(u.searchParams.get('page') || 0);
      let all = [...store.values()].filter((t) => t.list && String(t.list.id) === m[1]);
      // custom_fields=[{"field_id":…,"operator":"=","value":…}] (the CRM's task links)
      const cf = u.searchParams.get('custom_fields');
      if (cf) for (const f of JSON.parse(cf)) all = all.filter((t) => (t.custom_fields || []).some((x) => x.id === f.field_id && String(x.value) === String(f.value)));
      const slice = all.slice(page * 100, page * 100 + 100);
      return send(200, { tasks: slice, last_page: (page + 1) * 100 >= all.length });
    }
    if (method === 'GET' && (m = path.match(/^\/list\/([^/]+)\/field$/))) {
      // Full definitions (name, type, choices) when a test gives them: lib/sales-new.js reads these.
      if (fieldDefs[m[1]]) return send(200, { fields: fieldDefs[m[1]] });
      const ids = (listFields || CU.listFields)[m[1]];
      return ids ? send(200, { fields: ids.map((id) => ({ id, name: id, type: fields[id] || 'short_text' })) }) : send(404, { err: 'List not found' });
    }
    if (method === 'GET' && (m = path.match(/^\/task\/([^/]+)\/comment$/))) {
      const t = store.get(decodeURIComponent(m[1]));
      if (!t) return send(404, { err: 'Task not found', ECODE: 'ITEM_015' });
      const posted = comments.filter((c) => c.taskId === t.id).map((c) => ({ id: c.id, comment_text: c.text, date: c.date, user: { username: 'Frontrow' } }));
      // Newest first, 25 a page; start_id asks for the page after that comment.
      const all = [...posted.reverse(), ...(t._comments || [])];
      const after = u.searchParams.get('start_id');
      const from = after ? all.findIndex((c) => String(c.id) === after) + 1 : 0;
      return send(200, { comments: all.slice(from, from + 25) });
    }
    if (method === 'POST' && (m = path.match(/^\/task\/([^/]+)\/comment$/))) {
      const id = String(nextComment++);
      comments.push({ id, taskId: decodeURIComponent(m[1]), text: JSON.parse(init.body).comment_text, date: String(Date.now()) });
      return send(200, { id, hist_id: `h${id}`, date: Date.now() });
    }
    if (method === 'PUT' && (m = path.match(/^\/task\/([^/]+)$/))) {
      const t = store.get(decodeURIComponent(m[1]));
      if (!t) return send(404, { err: 'Task not found', ECODE: 'ITEM_015' });
      const body = JSON.parse(init.body);
      edits.push({ id: t.id, body });
      if (body.status !== undefined) {
        const l = lists.find((x) => String(x.id) === String(t.list && t.list.id));
        const st = l && (l.statuses || []).find((s) => s.status.toLowerCase() === String(body.status).toLowerCase());
        if (l && !st) return send(400, { err: 'Status not found', ECODE: 'CRTSK_001' });
        t.status = { status: st ? st.status : body.status, type: st ? st.type : 'custom' };
      }
      if (body.due_date !== undefined) t.due_date = body.due_date === null ? null : String(body.due_date);
      if (body.priority !== undefined) t.priority = body.priority === null ? null : { priority: ['', 'urgent', 'high', 'normal', 'low'][body.priority] };
      if (body.name !== undefined) t.name = body.name;
      if (body.description !== undefined) { t.description = body.description; t.markdown_description = body.description; }
      t.date_updated = String(Date.now());
      return send(200, t);
    }
    // ClickUp v3: moving a task to another list, its fields with it, on the mapped status.
    if (method === 'PUT' && (m = path.match(/^\/api\/v3\/workspaces\/[^/]+\/tasks\/([^/]+)\/home_list\/([^/]+)$/))) {
      const t = store.get(decodeURIComponent(m[1]));
      if (!t) return send(404, { err: 'Task not found', ECODE: 'ITEM_015' });
      const body = JSON.parse(init.body || '{}');
      edits.push({ id: t.id, move: m[2], body });
      const dest = lists.find((x) => String(x.id) === m[2]);
      if (!dest) return send(404, { err: 'List not found', ECODE: 'SUBCAT_016' });
      const map = (body.status_mappings || [])[0];
      const st = map ? (dest.statuses || []).find((s) => s.id === map.destination_status) : (dest.statuses || [])[0];
      t.list = { id: m[2] };
      if (st) t.status = { status: st.status, type: st.type, id: st.id };
      return send(200, {});
    }
    // A space, its folders (each with its lists) and its lists outside folders (lib/space-import.js).
    // spaces: [{ id, name, folders: [{ id, name }] }]; a list belongs by its space.id and folder.id.
    if (method === 'GET' && (m = path.match(/^\/team\/([^/]+)\/space$/))) return send(200, { spaces: spaces.map(({ id, name }) => ({ id, name })) });
    if (method === 'GET' && (m = path.match(/^\/space\/([^/]+)$/))) {
      const sp = spaces.find((x) => String(x.id) === m[1]);
      return sp ? send(200, { id: sp.id, name: sp.name }) : send(404, { err: 'Space not found' });
    }
    if (method === 'GET' && (m = path.match(/^\/space\/([^/]+)\/folder$/))) {
      const sp = spaces.find((x) => String(x.id) === m[1]);
      if (!sp) return send(404, { err: 'Space not found' });
      return send(200, { folders: (sp.folders || []).map((f) => ({ id: f.id, name: f.name, lists: lists.filter((l) => l.space && String(l.space.id) === m[1] && l.folder && String(l.folder.id) === String(f.id)).map(({ statuses, ...rest }) => rest) })) });
    }
    if (method === 'GET' && (m = path.match(/^\/space\/([^/]+)\/list$/))) {
      return send(200, { lists: lists.filter((l) => l.space && String(l.space.id) === m[1] && !l.folder).map(({ statuses, ...rest }) => rest) });
    }
    if (method === 'GET' && (m = path.match(/^\/comment\/([^/]+)\/reply$/))) return send(200, { comments: replies[m[1]] || [] });
    if (method === 'GET' && (m = path.match(/^\/list\/([^/]+)$/))) {
      const l = lists.find((x) => String(x.id) === m[1]);
      return l ? send(200, l) : send(404, { err: 'List not found', ECODE: 'SUBCAT_016' });
    }
    if (method === 'GET' && (m = path.match(/^\/folder\/([^/]+)\/list$/))) {
      const inFolder = lists.filter((x) => x.folder && String(x.folder.id) === m[1]);
      return inFolder.length ? send(200, { lists: inFolder.map(({ statuses, ...rest }) => rest) }) : send(404, { err: 'Folder not found' });
    }
    if (method === 'GET' && (m = path.match(/^\/team\/([^/]+)\/webhook$/))) return send(200, { webhooks });
    if (method === 'POST' && (m = path.match(/^\/team\/([^/]+)\/webhook$/))) {
      const body = JSON.parse(init.body);
      const hook = { id: `wh-${webhooks.length + 1}`, secret: `secret-${webhooks.length + 1}`, health: { status: 'active', fail_count: 0 }, ...body };
      webhooks.push(hook);
      return send(200, { id: hook.id, webhook: hook });
    }
    if (method === 'DELETE' && (m = path.match(/^\/webhook\/([^/]+)$/))) {
      const i = webhooks.findIndex((w) => w.id === m[1]);
      if (i >= 0) webhooks.splice(i, 1);
      return send(200, {});
    }
    if (method === 'POST' && (m = path.match(/^\/list\/([^/]+)\/task$/))) {
      const body = JSON.parse(init.body);
      const id = String(nextId++);
      const l = lists.find((x) => String(x.id) === m[1]);
      const defs = fieldDefs[m[1]] || [];
      const asTask = (f) => {
        const d = defs.find((x) => x.id === f.id);
        if (!d) return { id: f.id, value: f.value, type: fields[f.id] || 'short_text' };
        // As ClickUp answers: a dropdown's value is its choice's orderindex; labels are choice ids.
        const value = d.type === 'drop_down' ? ((d.type_config.options || []).find((o) => o.id === f.value) || {}).orderindex : f.value;
        return { id: d.id, name: d.name, type: d.type, type_config: d.type_config || {}, value };
      };
      const prio = { 1: 'urgent', 2: 'high', 3: 'normal', 4: 'low' }[body.priority];
      const task = {
        id, name: body.name, list: { id: m[1] }, ...(l && l.folder ? { folder: { id: l.folder.id } } : {}),
        status: { status: body.status || 'to do', type: 'open' }, markdown_description: body.markdown_content || '', date_updated: String(Date.now()),
        ...(prio ? { priority: { priority: prio } } : {}), ...(body.due_date ? { due_date: String(body.due_date) } : {}),
        custom_fields: (body.custom_fields || []).map(asTask), _comments: []
      };
      store.set(id, task);
      created.push(task);
      return send(200, task);
    }
    if ((method === 'POST' || method === 'DELETE') && (m = path.match(/^\/task\/([^/]+)\/field\/([^/]+)$/))) {
      const fieldId = decodeURIComponent(m[2]);
      const value = method === 'DELETE' ? null : JSON.parse(init.body).value;
      relations.push({ taskId: m[1], fieldId: m[2], value });
      // Date fields (Sales' next action date) are kept on the task, so a re-read shows them.
      const t = store.get(decodeURIComponent(m[1]));
      // Fields a test defined for the task's list (fieldDefs) are kept on the task too, as ClickUp shows them.
      const def = t ? (fieldDefs[String(t.list && t.list.id)] || []).find((x) => x.id === fieldId) : null;
      if (t && def) {
        t.custom_fields = (t.custom_fields || []).filter((x) => x.id !== fieldId);
        const shown = ['list_relationship', 'relationship'].includes(def.type) ? ((value && value.add) || []).map((id) => ({ id })) : value;
        if (value !== null) t.custom_fields.push({ id: def.id, name: def.name, type: def.type, type_config: def.type_config || {}, value: shown });
        t.date_updated = String(Date.now());
      } else if (t && fields[fieldId] === 'date') {
        t.custom_fields = (t.custom_fields || []).filter((x) => x.id !== fieldId);
        if (value !== null) t.custom_fields.push({ id: fieldId, name: fieldId, type: 'date', value: String(value) });
        t.date_updated = String(Date.now());
      }
      return send(200, {});
    }
    return send(404, { err: `fake clickup: no route for ${method} ${path}` });
  }
  return { handle, store, comments, created, relations, edits, webhooks, lists };
}

/** frontrow.request_guard() of sql/062, in short: the same order of steps, for tests. The real one is checked on Postgres. */
function requestGuard(next, old, db) {
  const no = (m) => { throw Object.assign(new Error(`request: ${m}`), { guard: true }); };
  const site = next.site_id && db['frontrow.sites'].find((s) => s.id === next.site_id), page = next.page_id && db['frontrow.site_pages'].find((p) => p.id === next.page_id);
  if (next.site_id && (!site || site.company_id !== next.company_id)) no('that site belongs to another company');
  if (next.page_id && (!page || page.site_id !== next.site_id)) no('that page is not on that site');
  if (!old) {
    if (next.status !== 'received' || ['readback_at', 'confirmed_at', 'start_ok_at', 'preview_ref', 'checked_ref', 'approved_ref', 'release_ok_ref', 'live_ref'].some((k) => next[k] != null)) no('a new request starts as received, with nothing approved');
    if (!db['frontrow.companies'].some((c) => c.id === next.company_id && c.requests_on)) no('requests are not switched on for this company');
    next.number = 1 + Math.max(0, ...db['frontrow.requests'].filter((r) => r.company_id === next.company_id).map((r) => r.number || 0));
    return next;
  }
  if (['live', 'closed'].includes(old.status) && next.status !== old.status) no('it is finished; open a new one');
  if ((next.readback !== old.readback || next.question !== old.question) && old.confirmed_at) {
    if (old.status !== 'confirmed') no('work has started on the confirmed words');
    Object.assign(next, { confirmed_at: null, confirmed_by: null, start_ok_at: null, start_ok_by: null, status: 'received' });
  }
  if (old.start_ok_at && old.status === 'confirmed' && next.status === 'confirmed' && (next.ask_first.some((k) => !old.ask_first.includes(k)) || (next.size === 'new_work' && old.size !== 'new_work'))) Object.assign(next, { start_ok_at: null, start_ok_by: null });
  if (next.preview_ref !== old.preview_ref && next.status === 'ready') Object.assign(next, { status: 'in_progress', waiting_on: 'team' });
  if (next.preview_ref !== old.preview_ref || (old.status === 'ready' && next.status === 'in_progress')) for (const k of ['checked', 'approved', 'release_ok']) Object.assign(next, { [`${k}_ref`]: null, [`${k}_at`]: null, [`${k}_by`]: null });
  if (next.checked_ref && next.checked_ref !== next.preview_ref) no('only the version that is there can be checked');
  if (next.approved_ref && next.approved_ref !== old.approved_ref && (!['ready', 'live'].includes(next.status) || next.approved_ref !== next.checked_ref)) no('the client approves the version we checked');
  if (next.release_ok_ref && next.release_ok_ref !== old.release_ok_ref && next.release_ok_ref !== next.approved_ref) no('the client approves first, then MK');
  if (next.undone_at && next.status !== 'live') no('only a live change can be undone');
  if (next.status === 'closed' && old.status !== 'closed' && !String(next.closed_why || '').trim()) no('say why it is closed');
  if (next.status !== old.status && next.status !== 'closed') {
    if (!['received confirmed', 'confirmed received', 'confirmed in_progress', 'in_progress ready', 'ready in_progress', 'ready live'].includes(`${old.status} ${next.status}`)) no(`${old.status} cannot go to ${next.status}`);
    if (next.status === 'confirmed' && !(next.readback_at && next.confirmed_at)) no('the client has to say yes to the read-back first');
    if (next.status === 'in_progress' && old.status === 'confirmed') {
      if (next.size === 'unsorted') no('say if it is small or new work first');
      if ((next.size === 'new_work' || next.ask_first.length || (page && page.always_ask)) && !next.start_ok_at) no('this one needs MK\'s yes before work starts');
    }
    if (next.status === 'ready' && (!next.preview_ref || next.checked_ref !== next.preview_ref)) no('this version has not been checked');
    if (next.status === 'live' && (!next.live_ref || next.live_ref !== next.preview_ref || next.approved_ref !== next.live_ref || next.release_ok_ref !== next.live_ref)) no('the client and MK both have to approve this exact version');
  }
  return next;
}

export function fakeBackend({ sqlPath, seed = {}, gemini, resend, clickup, quo, other, rpc = {}, maxRows = 1000, maxUrl = 8000 } = {}) {
  const schema = schemaFromMigration(sqlPath);
  const db = {};
  for (const t of Object.keys(schema)) if (!VIEWS[t]) db[t] = [];
  for (const [t, rows] of Object.entries(seed)) db[t] = rows.map((r) => ({ ...r }));
  const sent = { emails: [], gemini: [], texts: [] };
  let auditId = 0;

  const fail = (status, message) => new Response(JSON.stringify({ message }), { status, headers: { 'Content-Type': 'application/json' } });
  const ok = (rows, status = 200) => new Response(JSON.stringify(rows), { status, headers: { 'Content-Type': 'application/json' } });

  function checkCols(table, cols) {
    const known = schema[table];
    if (!known) return `relation "${table}" does not exist`;
    const bad = cols.filter((c) => c !== '*' && !known.includes(c));
    return bad.length ? `column ${table}.${bad[0]} does not exist` : null;
  }

  function project(table, row, sel) {
    const out = {};
    for (const s of sel) {
      if (s.col === '*') Object.assign(out, row);
      else if (s.col) out[s.col] = row[s.col] === undefined ? null : row[s.col];
      else {
        const rel = REL[table] && REL[table][s.embed];
        const kids = db[rel.table].filter((k) => k[rel.foreign] === row[rel.local]);
        out[s.embed] = rel.many ? kids.map((k) => project(rel.table, k, s.cols)) : (kids[0] ? project(rel.table, kids[0], s.cols) : null);
      }
    }
    return out;
  }

  function filterRows(table, params, sel) {
    let rows = VIEWS[table] ? VIEWS[table].rows(db) : db[table];
    const embedFilters = {};
    for (const [k, v] of params) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) continue;
      if (k === 'or') { rows = rows.filter((r) => testOr(r, v)); continue; }
      if (k.includes('.')) { const [rel, col] = k.split('.'); (embedFilters[rel] ||= []).push([col, v]); continue; }
      if (k.includes('->>')) { const [col, key] = k.split('->>'); const ce = checkCols(table, [col]); if (ce) throw fail(400, ce); rows = rows.filter((r) => test(r[col] && r[col][key] != null ? String(r[col][key]) : null, v)); continue; }
      const err = checkCols(table, [k]);
      if (err) throw fail(400, err);
      rows = rows.filter((r) => test(r[k], v));
    }
    for (const e of (sel || []).filter((s) => s.embed)) {
      const rel = REL[table] && REL[table][e.embed];
      if (!rel) throw fail(400, `no relationship between ${table} and ${e.embed}`);
      const err = checkCols(rel.table, e.cols.filter((c) => c.col).map((c) => c.col));
      if (err) throw fail(400, err);
      const f = embedFilters[e.embed] || [];
      for (const [col] of f) { const ce = checkCols(rel.table, [col]); if (ce) throw fail(400, ce); }
      if (e.inner) rows = rows.filter((r) => db[rel.table].some((k) => k[rel.foreign] === r[rel.local] && f.every(([col, v]) => test(k[col], v))));
    }
    return { rows, embedFilters };
  }

  function uniqueClash(table, row, ignore) {
    for (const key of UNIQUE[table] || []) {
      const val = (r, k) => { const [c, mod] = k.split(':'); const x = r[c]; return mod === 'lower' && typeof x === 'string' ? x.toLowerCase() : x; };
      if (key.some((k) => val(row, k) == null)) continue;
      const hit = db[table].find((r) => r !== ignore && key.every((k) => val(r, k) === val(row, k)));
      if (hit) return { hit, key };
    }
    return null;
  }

  function defaults(table, row) {
    const cols = schema[table];
    const now = new Date().toISOString();
    const d = {};
    if (cols.includes('id') && table !== 'core.audit_log') d.id = randomUUID();
    if (table === 'core.audit_log') { d.id = ++auditId; d.at = now; d.detail = {}; }
    for (const c of ['created_at', 'updated_at']) if (cols.includes(c)) d[c] = now;
    if (cols.includes('active')) d.active = true;
    if (table === 'core.magic_links') { d.expires_at = new Date(Date.now() + 15 * 60_000).toISOString(); d.used_at = null; }
    if (table === 'frontrow.updates') Object.assign(d, { status: 'draft', summary: '', notes: '', body_html: '', published_at: null, published_by: null, review_note: '', client_message: '', notified_at: null, notified_count: 0, task_done_at: null, task_done_by: null, submitted_at: null, submitted_by: null, reviewed_at: null, reviewed_by: null, auto_created: '' });
    if (table === 'frontrow.companies') Object.assign(d, { branding: {}, clickup_account_id: null, primary_owner_person_id: null, branch_id: null, source: 'manual', clickup_status: null, demo: false, cadence: 'none', requires_review: false, monthly_report: false, reminded_at: null });
    if (table === 'frontrow.statement_projects') Object.assign(d, { deal_id: null, intro: null, started_on: null, closed_on: null, published_at: null, published_by: null });
    if (table === 'frontrow.statement_items') Object.assign(d, { section: '', detail: null, billing: 'unpriced', amount_cents: null, agreed_on: null, billed_on: null, paid_on: null, invoice_ref: null, invoice_url: null, status: 'draft', portfolio_item_id: null, sort: 0, published_at: null });
    if (table === 'frontrow.statement_charges') Object.assign(d, { note: null, month: null, agreed_on: null, due_on: null, state: 'agreed', billed_on: null, paid_on: null, invoice_ref: null, invoice_url: null, status: 'draft', sort: 0, published_at: null });
    if (table === 'frontrow.update_reads') Object.assign(d, { first_viewed_at: now, last_viewed_at: now, views: 1 });
    if (table === 'frontrow.update_replies') Object.assign(d, { read_at: null, contact_id: null, person_id: null });
    if (table === 'frontrow.notification_prefs') Object.assign(d, { push_enabled: true, email_enabled: true, email_mode: 'each', last_digest_at: null });
    if (table === 'frontrow.settings') Object.assign(d, { updated_by: null });
    if (table === 'frontrow.staff_seen') Object.assign(d, { tour: '', changes: '' });
    if (table === 'frontrow.contacts') Object.assign(d, { full_name: '', clickup_contact_id: null });
    if (table === 'frontrow.contact_companies') Object.assign(d, { role: 'member', source: 'manual' });
    if (table === 'frontrow.accounts') Object.assign(d, { status: 'active', failed_attempts: 0, locked_until: null, activated_at: null, last_sign_in_at: null, password_hash: null });
    if (table === 'frontrow.account_tokens') Object.assign(d, { used_at: null });
    if (table === 'frontrow.access_requests') Object.assign(d, { status: 'unconfirmed', full_name: '', company_name: '', message: '', clickup_task_id: null });
    if (table === 'frontrow.sync_runs') Object.assign(d, { started_at: now, status: 'running', counts: {} });
    if (table === 'core.lists') Object.assign(d, { name: '', kind: 'other', staff_code: null, folder_id: null, folder_name: '', space_id: null, space_name: '', statuses: [], synced_at: null, home: 'clickup', left_clickup_at: null, left_clickup_by: null });
    if (table === 'core.tasks') Object.assign(d, { parent_clickup_id: null, name: '', description: '', status: '', status_type: '', closed: false, priority: null, due_at: null, due_has_time: false, start_at: null, assignees: [], assignee_ids: [], tags: [], custom_fields: [], url: '', creator: null, clickup_created_at: null, clickup_updated_at: null, clickup_closed_at: null, archived: false, gone: false, comments_stale: true, comments_synced_at: null, synced_at: now });
    if (table === 'core.task_comments') Object.assign(d, { author_clickup_id: null, author_name: '', author_email: null, body: '', is_log: false, log_what: null, log_who: null, log_ai: false, log_when: null, synced_at: now });
    if (table === 'core.mirror_runs') Object.assign(d, { kind: 'full', started_at: now, finished_at: null, status: 'running', counts: {}, error: null });
    if (table === 'core.mirror_state') Object.assign(d, { value: {} });
    if (table === 'core.work_folders') Object.assign(d, { sort: 0, archived: false, created_by: null });
    if (table === 'core.work_lineup') Object.assign(d, { sort: 0, added_at: now });
    if (table === 'core.api_keys') Object.assign(d, { label: '', key_hint: '', created_by: null, last_used_at: null, revoked_at: null, revoked_by: null });
    if (table === 'frontrow.companies') Object.assign(d, { requests_on: false, billed: false, small_per_month: null, max_open: 3, request_bot: null, trust_step: 1 });
    if (table === 'frontrow.sites') Object.assign(d, { repo: null, folder: null, active: true, sort: 0 });
    if (table === 'frontrow.site_pages') Object.assign(d, { safe: '', ask_first: '', always_ask: false, shot_path: null, shot_at: null, active: true, sort: 0 });
    if (table === 'frontrow.requests') Object.assign(d, { ...Object.fromEntries(schema[table].map((c) => [c, null])), id: d.id, created_at: now, updated_at: now, title: '', instead: '', urgent: false, status: 'received', waiting_on: 'team', size: 'unsorted', ask_first: [], readback: '', question: '', choices: [], answer: '', closed_why: '' });
    if (table === 'frontrow.request_events') Object.assign(d, { id: db[table].length + 1, from_status: null, to_status: null, body: '', contact_id: null, person_id: null, bot: null, client_sees: false, at: now });
    if (table === 'frontrow.files') Object.assign(d, { ...Object.fromEntries(schema[table].map((c) => [c, null])), id: d.id, created_at: now, category: 'general', state: 'ready' });
    if (table === 'core.systeme_hooks') Object.assign(d, { webhook_id: null, door: null, how: 'api', signed: false, connected_at: now, connected_by: null, disconnected_at: null, last_event_at: null, checked_at: null, check_note: '', funnels: [] });
    if (table === 'core.systeme_events') Object.assign(d, { received_at: now, happened_at: now, status: 'new', reason: '', place: null, place_name: null, order_ref: null, tries: 0, lease_until: null, done_at: null, body: null });
    if (table === 'core.funnels') Object.assign(d, { brand: null, systeme_funnel_id: null, systeme_name: null, sign_up_tag: null, page_address: null, pages: [], state: 'writing', live_at: null, owner_person_id: null, work_item_id: null, created_by: null });
    if (table === 'core.funnel_signups') Object.assign(d, { funnel_id: null, funnels: {}, times: 1, counted: [], via: 'opt-in', status: 'active', why: '', nameless: false, asked_again_at: null, person_task_id: null, version: 1 });
    if (table === 'core.funnel_sales') Object.assign(d, { email: null, product: '', amount_minor: null, currency: null, status: 'paid', sold_at: null, changed_at: null, items: {}, funnel_id: null, systeme_funnel_id: null, person_task_id: null, version: 1 });
    if (table === 'core.clickup_strays') Object.assign(d, { task_id: null, event: '', times: 1, first_seen_at: now, last_seen_at: now, resolved_at: null, resolved_by: null, resolution: null });
    return { ...d, ...row };
  }

  async function rest(url, init) {
    const u = new URL(url);
    // Database functions (POST /rest/v1/rpc/<fn>): a test passes stand-ins as rpc: { 'schema.fn': (args, db) => answer }.
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = `${init.headers['Content-Profile'] || init.headers['Accept-Profile'] || 'public'}.${u.pathname.slice('/rest/v1/rpc/'.length)}`;
      if (!rpc[fn]) return fail(404, `function ${fn} does not exist`);
      try { return ok(await rpc[fn](JSON.parse(init.body || '{}'), db)); } catch (e) { return fail((e && e.status) || 400, String((e && e.message) || e)); }
    }
    const table = `${(init.headers['Content-Profile'] || init.headers['Accept-Profile'])}.${u.pathname.replace('/rest/v1/', '')}`;
    if (!schema[table]) return fail(404, `relation "${table}" does not exist`);
    const method = init.method || 'GET';
    const params = [...u.searchParams.entries()];
    const sel = parseSelect(u.searchParams.get('select'));
    try {
      if (VIEWS[table] && method !== 'GET') return fail(405, `cannot write to view ${table}`);
      if (method === 'GET') {
        const err = checkCols(table, sel.filter((s) => s.col).map((s) => s.col));
        if (err) return fail(400, err);
        let { rows, embedFilters } = filterRows(table, params, sel);
        const order = u.searchParams.get('order');
        if (order) {
          // order=col.asc,other.desc. Numbers compare as numbers (like Postgres ints); everything else as text.
          const keys = order.split(',').map((o) => o.split('.'));
          const cmp = (x, y) => (typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '') < String(y ?? '') ? -1 : String(x ?? '') > String(y ?? '') ? 1 : 0);
          rows = [...rows].sort((a, b) => { for (const [col, dir] of keys) { const c = cmp(a[col], b[col]) * (dir === 'desc' ? -1 : 1); if (c) return c; } return 0; });
        }
        // Like Supabase's API: never more than maxRows a call, whatever limit asks for.
        const limit = Math.min(Number(u.searchParams.get('limit')) || rows.length, maxRows);
        const offset = Number(u.searchParams.get('offset')) || 0;
        return ok(rows.slice(offset, offset + limit).map((r) => {
          const p = project(table, r, sel);
          for (const [rel, f] of Object.entries(embedFilters)) {
            if (Array.isArray(p[rel])) p[rel] = p[rel].filter((k) => f.every(([col, v]) => test(k[col], v)));
          }
          return p;
        }));
      }
      if (method === 'POST') {
        const body = JSON.parse(init.body);
        const list = Array.isArray(body) ? body : [body];
        const merge = (init.headers.Prefer || '').includes('merge-duplicates');
        const onConflict = u.searchParams.get('on_conflict');
        const out = [];
        for (const row of list) {
          const err = checkCols(table, Object.keys(row));
          if (err) return fail(400, err);
          let full = defaults(table, row);
          if (table === 'frontrow.requests') full = requestGuard(full, null, db);
          let clash = uniqueClash(table, full);
          // PostgREST merges only on the on_conflict columns; any other
          // unique clash is still an error.
          if (clash && merge && onConflict && clash.key.map((k) => k.split(':')[0]).join(',') !== onConflict) {
            return fail(409, `duplicate key value violates unique constraint (${clash.key.join(',')})`);
          }
          if (clash) {
            if (!merge) return fail(409, `duplicate key value violates unique constraint (${clash.key.join(',')})`);
            const next = { ...clash.hit, ...row };
            const other = uniqueClash(table, next, clash.hit);
            if (other) return fail(409, `duplicate key value violates unique constraint (${other.key.join(',')})`);
            Object.assign(clash.hit, row);
            out.push(clash.hit);
          } else { db[table].push(full); out.push(full); }
        }
        return ok(out.map((r) => ({ ...r })), 201);
      }
      if (method === 'PATCH') {
        const changes = JSON.parse(init.body);
        const err = checkCols(table, Object.keys(changes));
        if (err) return fail(400, err);
        if (['core.audit_log', 'frontrow.request_events'].includes(table)) return fail(403, `${table} is append-only`);
        const { rows } = filterRows(table, params, []);
        if (table === 'frontrow.requests') {
          for (const r of rows) Object.assign(r, requestGuard({ ...r, ...changes }, { ...r }, db), { updated_at: new Date(Date.now() + 1).toISOString() });
          return ok(rows.map((r) => ({ ...r })));
        }
        for (const r of rows) {
          const next = { ...r, ...changes };
          const clash = uniqueClash(table, next, r);
          if (clash) return fail(409, 'duplicate key value violates unique constraint');
        }
        for (const r of rows) Object.assign(r, changes, schema[table].includes('updated_at') ? { updated_at: new Date(Date.now() + 1).toISOString() } : {});
        return ok(rows.map((r) => ({ ...r })));
      }
      if (method === 'DELETE') {
        if (['core.audit_log', 'frontrow.request_events'].includes(table)) return fail(403, `${table} is append-only`);
        const { rows } = filterRows(table, params, []);
        db[table] = db[table].filter((r) => !rows.includes(r));
        return ok(rows);
      }
    } catch (e) {
      if (e instanceof Response) return e;
      if (e && e.guard) return fail(400, e.message);
      throw e;
    }
    return fail(405, 'method');
  }

  async function fetchImpl(url, init = {}) {
    const href = String(url);
    // Like the real API behind its proxy: an address past about 8 KB is refused, so a read of
    // hundreds of ids at once fails here as it would live (read those in parts: lib/paging.js).
    if (href.startsWith('https://fake.supabase.test/rest/v1/') && href.length > maxUrl) return new Response('{"message":"URI Too Long"}', { status: 414 });
    if (href.startsWith('https://fake.supabase.test/rest/v1/')) return rest(href, { ...init, headers: init.headers || {} });
    if (href.startsWith('https://api.resend.com/')) {
      // Listing an account's domains (lib/senders.js): the test's resend() answers, else none.
      if ((init.method || 'GET') === 'GET') return resend ? resend(init, href) : new Response('{"data":[]}', { status: 200 });
      // Adding or checking a domain (lib/setup.js) isn't an email.
      if (href.startsWith('https://api.resend.com/domains')) return resend ? resend(init, href) : new Response('{}', { status: 404 });
      sent.emails.push(JSON.parse(init.body));
      (sent.emailKeys = sent.emailKeys || []).push(String((init.headers || {}).Authorization || '').replace(/^Bearer /, ''));
      return resend ? resend(init, href) : new Response('{"id":"x"}', { status: 200 });
    }
    if (href.startsWith('https://generativelanguage.googleapis.com/')) {
      sent.gemini.push({ url: href, init });
      return gemini ? gemini(href, init) : new Response('{}', { status: 500 });
    }
    if (href.startsWith('https://api.quo.com/')) {
      if (init.method === 'POST') sent.texts.push({ url: href, auth: (init.headers || {}).Authorization, body: JSON.parse(init.body) });
      if (quo) return quo(href, init);
      if (href.includes('/v1/phone-numbers')) return new Response(JSON.stringify({ data: [{ id: 'PN1', number: '+14045550100', name: 'Main line' }] }), { status: 200 });
      return new Response('{"data":{"id":"AC1"}}', { status: 202 });
    }
    if (href.startsWith('https://api.clickup.com/')) {
      if (!clickup) throw new Error('unexpected ClickUp call in test');
      return clickup.handle(href, init);
    }
    // Any other outside service a test fakes (e.g. Systeme.io): other(href, init) answers, or passes with undefined.
    if (other) { const r = await other(href, init); if (r) return r; }
    throw new Error(`unexpected network call in test: ${href}`);
  }

  return { db, sent, fetch: fetchImpl, schema, clickup };
}

/** Sets the env, installs the fake as global fetch. */
export function install(backend, env = {}) {
  Object.assign(process.env, {
    SUPABASE_URL: 'https://fake.supabase.test',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-key',
    RESEND_API_KEY: 'test-resend',
    FROM_EMAIL: 'Test <test@example.com>',
    FRONTROW_URL: 'https://frontrow.test',
    ...env
  });
  globalThis.fetch = backend.fetch;
}

export function call(handler, path, { method = 'GET', body, cookie, origin, host = 'app.test', ip = '203.0.113.9', headers = {} } = {}) {
  const h = { host, 'user-agent': 'node-test', 'x-forwarded-for': ip, ...headers };
  if (cookie) h.cookie = cookie;
  if (origin) h.origin = origin;
  if (body !== undefined) h['content-type'] = 'application/json';
  return handler.fetch(new Request(`https://${host}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }));
}

/* ---------- ClickUp task builders for tests ---------- */

// Shaped like the MKC workspace as read on 2026-11-09: an account links its
// contacts through "Main Contact" (pointing at the Contacts list) and also
// links deals and tasks; on a contact the same relationship shows up after
// "Deals"; the Contacts list has no Branch field.
export const CU = {
  contactsList: '901710477009',
  accountsList: '901710481777',
  pipelineList: '901710326878',
  tasksList: '901714539764',
  mainContact: 'de19f67e-main-contact',
  f: {
    email: '7e3e1cac-80c3-4424-988c-e66c89b44fe5', first: 'e9a9e94c-88c0-423b-a6db-05669ff5f967', last: '55530338-993f-4187-b1fe-e66254971d14',
    branch: '6623fa17-7220-4e17-8011-ee6a4a8fe2c7', subJtg: '20b50b13-180c-4d35-9b6d-e54d055d1393', status: 'c5315bbe-aada-489b-8efd-d48f75cda9d5'
  },
  account(id, name, { status = 'active', branch = 'JTG', sub = null, contacts = [] } = {}) {
    const statuses = ['active', 'inactive', 'under review', 'pre-deal', 'onboarding cue'];
    return {
      id, name, list: { id: CU.accountsList },
      custom_fields: [
        { id: CU.f.status, type: 'drop_down', value: statuses.indexOf(status), type_config: { options: statuses.map((n, i) => ({ id: `st-${i}`, name: n, orderindex: i })) } },
        { id: CU.f.branch, type: 'labels', value: [`br-${branch}`], type_config: { options: ['JTG', 'UNY', 'MCO', 'MKC SA'].map((l) => ({ id: `br-${l}`, label: l })) } },
        ...(sub ? [{ id: CU.f.subJtg, type: 'drop_down', value: 0, type_config: { options: [{ id: 'sb-0', name: sub, orderindex: 0 }] } }] : []),
        { id: 'rel-acc-deals', name: 'Deals', type: 'list_relationship', type_config: { subcategory_id: CU.pipelineList }, value: [{ id: `deal-${id}` }] },
        { id: CU.mainContact, name: 'Main Contact', type: 'list_relationship', type_config: { subcategory_id: CU.contactsList }, value: contacts.map((c) => ({ id: c })) },
        { id: 'rel-acc-tasks', name: 'Master CRM Tasks', type: 'list_relationship', type_config: { subcategory_id: CU.tasksList }, value: [{ id: `task-${id}` }] }
      ]
    };
  },
  contact(id, name, email, { accounts = [] } = {}) {
    const [first, ...rest] = name.split(' ');
    return {
      id, name, list: { id: CU.contactsList },
      custom_fields: [
        { id: CU.f.email, type: 'email', value: email },
        { id: CU.f.first, type: 'short_text', value: first },
        { id: CU.f.last, type: 'short_text', value: rest.join(' ') },
        { id: 'rel-con-deals', name: 'Deals', type: 'list_relationship', type_config: { subcategory_id: CU.pipelineList }, value: [] },
        { id: CU.mainContact, name: 'Main Contact', type: 'list_relationship', type_config: { subcategory_id: CU.accountsList }, value: accounts.map((a) => ({ id: a })) }
      ]
    };
  }
};
CU.listFields = {
  [CU.contactsList]: [CU.f.email, '23f99b05-2a6d-4fa6-b40d-d3be89b892ce', CU.f.first, CU.f.last, 'rel-con-deals'],
  [CU.accountsList]: [CU.f.status, CU.f.branch, CU.f.subJtg, CU.mainContact, 'rel-acc-deals', 'rel-acc-tasks']
};

/* ---------- organizations and branches as the migration seeds them ---------- */

export const ORG_IDS = {
  jtg: '0a000000-0000-4000-8000-000000000001',
  mco: '0a000000-0000-4000-8000-000000000002',
  uny: '0a000000-0000-4000-8000-000000000003',
  mkc: '0a000000-0000-4000-8000-000000000004'
};
export const BRANCH_IDS = { f5: '0b000000-0000-4000-8000-000000000001', bms: '0b000000-0000-4000-8000-000000000002', anvil: '0b000000-0000-4000-8000-000000000003' };

export function seedOrganizations() {
  return {
    'frontrow.organizations': [
      { id: ORG_IDS.jtg, slug: 'jtg', name: 'Jump Tech Group', clickup_label: 'JTG', custom_domain: null, active: true,
        branding: { accent: '#2E3192', ink: '#16185A', highlight: '#00AEEF', font: 'jtg', logo: '/assets/orgs/jtg/logo.png', logo_on_dark: '/assets/orgs/jtg/logo-light.png', icon: '/assets/orgs/jtg', home_url: 'https://j-tgroup.com/', tagline: 'One group. Twelve specialist teams.' } },
      { id: ORG_IDS.mco, slug: 'mco', name: 'MCO', clickup_label: 'MCO', custom_domain: null, active: true, branding: { accent: '#1F3A5F', ink: '#14243A', icon: '/assets/orgs/mco' } },
      { id: ORG_IDS.uny, slug: 'uny', name: 'UNY', clickup_label: 'UNY', custom_domain: null, active: true, branding: {} },
      { id: ORG_IDS.mkc, slug: 'mkc', name: 'MKC', clickup_label: 'MKC SA', custom_domain: null, active: true, branding: {} }
    ],
    'frontrow.branches': [
      { id: BRANCH_IDS.f5, organization_id: ORG_IDS.jtg, name: 'Fortune 5 Agency', clickup_value: 'F5', logo: '/assets/brands/f5.png', tile: 'light', sort: 10, active: true },
      { id: BRANCH_IDS.bms, organization_id: ORG_IDS.jtg, name: 'Build My Start-Up', clickup_value: 'BMS', logo: '/assets/brands/bms.png', tile: 'light', sort: 20, active: true },
      { id: BRANCH_IDS.anvil, organization_id: ORG_IDS.mco, name: 'Anvil', clickup_value: 'Anvil', logo: null, tile: 'light', sort: 20, active: true }
    ]
  };
}
