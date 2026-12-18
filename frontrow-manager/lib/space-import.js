import { select, insert, patch, remove, json, clean, cleanBlock, UUID_RE } from './core.js';
import { selectAll } from './paging.js';
import { cu, clickupAvailable, dropdownName, labelNames } from './clickup.js';
import { mirrorConfig, listAllTasks, allComments } from './mirror.js';
import { itemFromClickUp, kindForClickUpList, WORKFLOWS, memberCandidates } from './work.js';
import { slugFor } from './work-folders.js';
import { notify } from './push.js';

/* MKC Core — bring a whole ClickUp space into Work (sql/028_core_space_import.sql).
 *
 * MK, Dec 17, 2026: bring a private ClickUp space in and "keep private". A super admin picks a
 * ClickUp space in Admin Console → MKC Core; MKC Core's server reads it and
 * makes a private Work space with the same shape:
 *
 *   ClickUp            Work
 *   space              space (private; members-only unless chosen otherwise)
 *   folder             folder
 *   list               list, with the ClickUp list's own statuses and custom fields
 *   task, sub-task     item, sub-item: title, description, status, priority,
 *                      dates, time estimate, tags, assignees (matched by email),
 *                      custom field values, checklist
 *   comment, reply     comment, with its author and time
 *
 * It only ever reads ClickUp. Files attached in ClickUp and ClickUp Docs stay
 * there; each item keeps its ClickUp id, so Open in ClickUp still works.
 *
 * How it runs. One row per ClickUp space in core.space_imports. The work is
 * done in passes (runSlice): the space's shape, then one list at a time, then
 * comments a few items at a time, so a large space never needs one long
 * request. Each pass leases the row, saves where it is up to, and picks up
 * there next time; a pass comes from the page while it is open, and from the
 * database's 5-minute timer otherwise (api/space-import.js). The row holds
 * counts only, never content.
 *
 * Running it again (Bring In Changes, or nightly with keep_fresh) adds what is
 * new and updates what changed in ClickUp. An item edited in MKC Core since it
 * was brought in is left alone: core.space_import_items keeps each item's
 * updated_at as imported, and a different one means someone changed it here.
 *
 * Who sees an import: super admins, and for a members-only space only those
 * who are its members (or who started it, before the space exists).
 *
 * Whoever started it gets a push notification (kind 'work') the first time it
 * finishes, with counts, and if it stops on an error. Nightly passes are quiet.
 *
 * Every function takes an optional db ({ select, insert, patch, remove }) so tests can pass a fake.
 */

const DB = { select, insert, patch, remove };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (v) => { const n = Number(v); return n > 0 ? new Date(n).toISOString() : null; };
const chunk = (list, size) => { const out = []; for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size)); return out; };
const inList = (ids) => `in.(${ids.map((x) => encodeURIComponent(x)).join(',')})`;
const bad = (msg) => json(400, { error: msg });
const CU_ID = /^[0-9]{4,24}$/;
const NY_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const LEASE_MS = 10 * 60_000;
const MAX_FAILS = 5;
const FRESH_AFTER_MS = 22 * 3600e3;
const JOB_COLS = 'id,clickup_space_id,name,space_id,members_only,member_ids,keep_fresh,status,phase,cursor,counts,error,runs,lease_until,started_by,started_at,finished_at,created_at';

/* ---------- ClickUp's shapes → Work's (pure) ---------- */

/** A ClickUp list's statuses as a Work list's: open → open, custom → active, done → done, closed → closed. */
export function statusesFromClickUp(statuses) {
  const TYPE = { open: 'open', custom: 'active', done: 'done', closed: 'closed' };
  const seen = new Set();
  const out = [];
  for (const s of [...(statuses || [])].sort((a, b) => (Number(a.orderindex) || 0) - (Number(b.orderindex) || 0))) {
    const name = clean(s && s.status, 40).toLowerCase();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, type: TYPE[s.type] || 'active', color: /^#[0-9a-f]{6}$/i.test(String(s.color || '')) ? s.color : '#87909e' });
  }
  // A list needs somewhere to start and somewhere to finish.
  if (!out.length) return WORKFLOWS.tasks;
  if (!out.some((s) => s.type === 'closed')) out.push({ name: out.some((s) => s.name === 'closed') ? 'complete' : 'closed', type: 'closed', color: '#008844' });
  return out;
}

const FIELD_TYPE = { short_text: 'text', text: 'text', email: 'text', phone: 'text', location: 'text', labels: 'text', number: 'number', emoji: 'number', currency: 'money', date: 'date', drop_down: 'select', checkbox: 'checkbox', url: 'url' };

/** A ClickUp list's custom fields as a Work list's (up to 20; people, relationship, formula and file fields stay in ClickUp). */
export function fieldDefsFromClickUp(fields) {
  const out = [];
  let skipped = 0;
  for (const f of fields || []) {
    let type = FIELD_TYPE[f && f.type];
    const name = clean(f && f.name, 60);
    if (!type || !name || out.length >= 20) { skipped++; continue; }
    const def = { name, type, clickup_id: String(f.id) };
    if (type === 'select') {
      def.options = [...new Set((((f.type_config || {}).options) || []).map((o) => clean(o && (o.name || o.label), 60)).filter(Boolean))];
      // More choices than a Work field holds: keep the value as text.
      if (!def.options.length || def.options.length > 30) { type = 'text'; def.type = 'text'; delete def.options; }
    }
    let key = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'f_$1').slice(0, 36) || 'field';
    for (let n = 2; out.some((x) => x.key === key); n++) key = `${key.replace(/_\d+$/, '')}_${n}`;
    out.push({ key, ...def });
  }
  return { fields: out, skipped };
}

/** One custom field's value on a task, as Work keeps it; undefined when empty or not readable. */
export function fieldValueFromClickUp(def, f) {
  const v = f && f.value;
  if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return undefined;
  if (def.type === 'select') { const n = clean(dropdownName(f), 60); return def.options.includes(n) ? n : undefined; }
  if (def.type === 'checkbox') return v === true || v === 'true';
  if (def.type === 'number' || def.type === 'money') { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : undefined; }
  if (def.type === 'date') { const n = Number(v); return n > 0 ? NY_DAY.format(new Date(n)) : undefined; }
  if (def.type === 'url') { const u = String(v).trim(); return /^https?:\/\/[^\s]+$/i.test(u) && u.length <= 500 ? u : undefined; }
  if (f.type === 'labels') return clean(labelNames(f).join(', '), 500) || undefined;
  if (f.type === 'drop_down') return clean(dropdownName(f), 500) || undefined;
  if (f.type === 'location') return clean(v && (v.formatted_address || ''), 500) || undefined;
  return ['string', 'number', 'boolean'].includes(typeof v) ? clean(String(v), 500) || undefined : undefined;
}

/** A task's checklists as one flat list: [{ clickup_id, body, done, sort }]. Several checklists keep their names. */
export function checklistFromClickUp(task) {
  const lists = (task.checklists || []).filter((c) => c && Array.isArray(c.items));
  const out = [];
  const walk = (items, prefix) => {
    for (const it of [...items].sort((a, b) => (Number(a.orderindex) || 0) - (Number(b.orderindex) || 0))) {
      const body = clean(`${prefix}${it.name || ''}`, 500);
      if (body && it.id && out.length < 200) out.push({ clickup_id: String(it.id), body, done: it.resolved === true, sort: out.length });
      if (Array.isArray(it.children) && it.children.length) walk(it.children, prefix);
    }
  };
  for (const c of lists) walk(c.items, lists.length > 1 && c.name ? `${clean(c.name, 60)}: ` : '');
  return out;
}

/** A ClickUp task as a Work item row (every column given, so a batch saves in one go). */
export function itemRowFromClickUp(project, task, { people = new Map(), parentId = null, createdBy = null } = {}) {
  const base = itemFromClickUp(project, task);
  const closed = base.closed ? iso(task.date_closed) || iso(task.date_done) || iso(task.date_updated) || new Date().toISOString() : null;
  // A date with no time is kept as noon UTC of its New York day, as Work keeps its own.
  const due = iso(task.due_date);
  const hasTime = task.due_date_time === true;
  const fields = {};
  for (const def of Array.isArray(project.fields) ? project.fields : []) {
    const f = (task.custom_fields || []).find((x) => String(x.id) === def.clickup_id);
    const v = f ? fieldValueFromClickUp(def, f) : undefined;
    if (v !== undefined) fields[def.key] = v;
  }
  const creator = task.creator && task.creator.email ? people.get(String(task.creator.email).toLowerCase()) : null;
  const est = Number(task.time_estimate);
  return {
    project_id: project.id,
    parent_id: parentId,
    title: base.title,
    body: cleanBlock(task.markdown_description || task.text_content || task.description || '', 20000),
    status: base.status, status_type: base.status_type, closed: base.closed, completed_at: closed,
    priority: base.priority,
    due_at: due && !hasTime ? `${NY_DAY.format(new Date(due))}T12:00:00.000Z` : due,
    due_has_time: Boolean(due) && hasTime,
    start_at: iso(task.start_date),
    tags: base.tags,
    fields,
    time_estimate_min: est > 0 ? Math.min(Math.round(est / 60000), 100000) : null,
    recurrence: null,
    sort: Number(task.orderindex) || 0,
    created_by: creator || createdBy,
    source: 'clickup',
    clickup_id: String(task.id),
    archived: false,
    created_at: iso(task.date_created) || new Date().toISOString()
  };
}

/** A ClickUp comment as a Work comment row. */
export function commentRowFromClickUp(c, itemId, people = new Map(), reply = false) {
  const user = c.user || {};
  const text = cleanBlock(c.comment_text || '', 9900) || '(Attachment or empty comment in ClickUp)';
  return {
    item_id: itemId,
    author_person_id: (user.email && people.get(String(user.email).toLowerCase())) || null,
    author_name: clean(user.username || user.email || 'ClickUp', 120),
    body: reply ? `↳ ${text}` : text,
    is_log: false,
    created_at: iso(c.date) || new Date().toISOString(),
    clickup_id: String(c.id)
  };
}

/* ---------- the job ---------- */

function requireSuper(session) {
  if (!session || session.realRole !== 'super_admin' || session.previewing) throw json(403, { error: 'Only super admins bring ClickUp spaces in.' });
}
const notYet = (e) => Boolean(e && (e.status === 404 || /PGRST20[0-9]|42P01|42703|does not exist/.test(String(e.body || e.message || ''))));
const NOT_READY = () => json(409, { error: 'Bringing a space in switches on once the database change (sql/028) is applied.', code: 'not_ready' });

async function peopleByEmail(db) {
  const people = await db.select('core', 'people', 'select=id,email,active') || [];
  return new Map(people.filter((p) => p.email && p.active !== false).map((p) => [String(p.email).toLowerCase(), p.id]));
}

/** Whether this super admin may see an import: a members-only one is for its space's members
 *  (or, before the space exists, for whoever started it and the people named on it). */
export function maySeeImport(session, job, space) {
  if (space) return space.members_only ? Boolean(session.workSpaceIds && session.workSpaceIds.has(space.id)) : true;
  if (job.members_only === false) return true;
  return Boolean(session.personId) && (job.started_by === session.personId || (job.member_ids || []).includes(session.personId));
}

const publicJob = (job, space, left) => ({
  id: job.id, clickupSpaceId: job.clickup_space_id, name: (space && space.name) || job.name,
  space: space ? { id: space.id, name: space.name, archived: Boolean(space.archived) } : null,
  membersOnly: space ? Boolean(space.members_only) : job.members_only !== false,
  keepFresh: Boolean(job.keep_fresh), status: job.status, phase: job.phase,
  counts: job.counts || {}, listsTotal: ((job.cursor || {}).lists || []).length, listsDone: Number((job.cursor || {}).li) || 0,
  commentsLeft: left, error: job.error || null, runs: job.runs || 0,
  startedAt: job.started_at || null, finishedAt: job.finished_at || null, createdAt: job.created_at || null
});

/** Every import, the ones this person may see, and their spaces. null before sql/028. */
async function loadJobs(session, db) {
  let all;
  try { all = await db.select('core', 'space_imports', `select=${JOB_COLS}&order=created_at.desc&limit=50`) || []; }
  catch (e) { if (notYet(e)) return null; throw e; }
  const ids = [...new Set(all.map((j) => j.space_id).filter(Boolean))];
  const spaces = new Map((ids.length ? await db.select('core', 'work_spaces', `select=id,name,members_only,archived&id=${inList(ids)}`) || [] : []).map((s) => [s.id, s]));
  return { all, spaces, seen: all.filter((j) => maySeeImport(session, j, spaces.get(j.space_id))) };
}

async function describe(job, space, db) {
  let left = 0;
  if (['queued', 'running'].includes(job.status)) {
    try { left = (await db.select('core', 'space_import_items', `select=item_id&import_id=eq.${job.id}&comments_done=eq.false&limit=1000`) || []).length; } catch { left = 0; }
  }
  return publicJob(job, space, left);
}

/** Admin Console → MKC Core → Bring a ClickUp space in: the imports this person may see, the ClickUp
 *  spaces not brought in yet (names only), and who can be a member. */
export async function importsPage(session, { db = DB, env = process.env } = {}) {
  requireSuper(session);
  const loaded = await loadJobs(session, db);
  if (!loaded) return { ready: false, connected: clickupAvailable(env), jobs: [], spaces: [], people: [] };
  const jobs = [];
  for (const j of loaded.seen) jobs.push(await describe(j, loaded.spaces.get(j.space_id), db));
  let spaces = [];
  let spacesError = null;
  if (clickupAvailable(env)) {
    try {
      const taken = new Set(loaded.all.map((j) => j.clickup_space_id));
      const data = await cu(`/team/${encodeURIComponent(mirrorConfig(env).workspace)}/space?archived=false`, { env });
      spaces = ((data && data.spaces) || []).filter((s) => !taken.has(String(s.id))).map((s) => ({ id: String(s.id), name: clean(s.name, 120) }));
    } catch (e) { spacesError = 'ClickUp didn’t list its spaces just now. Try again in a minute.'; }
  }
  const people = (await memberCandidates({ private: true, members_only: true }, db)).map((p) => ({ id: p.id, name: p.name, role: p.role }));
  return { ready: true, connected: clickupAvailable(env), jobs, spaces, spacesError, people, me: session.personId || null };
}

/** Starts an import: { space (ClickUp's id), name?, membersOnly?, members?: [person ids], keepFresh? }. */
export async function startImport(session, body, { db = DB, env = process.env } = {}) {
  requireSuper(session);
  if (!clickupAvailable(env)) throw json(503, { error: 'ClickUp isn’t connected (CLICKUP_API_TOKEN).' });
  const sid = String(body.space || '').trim();
  if (!CU_ID.test(sid)) throw bad('Choose a ClickUp space.');
  const membersOnly = body.membersOnly !== false;
  const allowed = await memberCandidates({ private: true, members_only: membersOnly }, db);
  let members = [...new Set((Array.isArray(body.members) ? body.members : []).map(String))];
  if (members.length > 200 || members.some((id) => !UUID_RE.test(id) || !allowed.some((p) => p.id === id))) throw bad('Choose members from the team and the assistants.');
  // A members-only space needs someone who can manage it: whoever starts it is on it.
  if (membersOnly && session.personId && !members.includes(session.personId)) members = [session.personId, ...members];
  let existing;
  try { existing = await db.select('core', 'space_imports', `select=id&clickup_space_id=eq.${sid}`) || []; }
  catch (e) { if (notYet(e)) throw NOT_READY(); throw e; }
  if (existing.length) throw json(409, { error: 'That ClickUp space has already been brought in. Use Bring In Changes on it, if you can see it here.' });
  const [job] = await db.insert('core', 'space_imports', {
    clickup_space_id: sid, name: clean(body.name, 120), space_id: null, members_only: membersOnly, member_ids: members, keep_fresh: body.keepFresh === true,
    status: 'queued', phase: 'structure', cursor: {}, counts: {}, error: null, runs: 0, lease_until: null, started_by: session.personId || null, started_at: null, finished_at: null
  }) || [];
  await audit(db, session, 'space_import.start', job.id, { membersOnly, members: members.length, keepFresh: body.keepFresh === true });
  return { job: await describe(job, null, db) };
}

async function audit(db, session, action, id, detail) {
  try { await db.insert('core', 'audit_log', { actor_person_id: (session && session.personId) || null, tool: 'core', action, entity: 'space_import', entity_id: id ? String(id) : null, detail: detail || {} }); }
  catch (e) { console.error('audit failed', action, e && e.message); }
}

async function jobFor(session, id, db) {
  requireSuper(session);
  if (!UUID_RE.test(String(id || ''))) throw bad('Choose an import.');
  let job;
  try { [job] = await db.select('core', 'space_imports', `select=${JOB_COLS}&id=eq.${id}`) || []; }
  catch (e) { if (notYet(e)) throw NOT_READY(); throw e; }
  const [space] = job && job.space_id ? await db.select('core', 'work_spaces', `select=id,name,members_only,archived&id=eq.${job.space_id}`) || [] : [];
  if (!job || !maySeeImport(session, job, space)) throw json(404, { error: 'Import not found.' });
  return { job, space: space || null };
}

/** { id, op }: 'again' brings in what changed since, 'cancel' stops it, 'fresh' ({ on }) switches the nightly pass, 'run' gives it a pass now. */
export async function importAction(session, body, { db = DB, env = process.env, deadline = Date.now() + 40_000 } = {}) {
  const { job, space } = await jobFor(session, body.id, db);
  if (body.op === 'cancel') {
    if (!['queued', 'running'].includes(job.status)) throw bad('That import isn’t running.');
    await db.patch('core', 'space_imports', `id=eq.${job.id}`, { status: 'cancelled', lease_until: null, finished_at: new Date().toISOString() });
    await audit(db, session, 'space_import.cancel', job.id, {});
  } else if (body.op === 'again') {
    if (['queued', 'running'].includes(job.status)) throw bad('It’s already running.');
    await db.patch('core', 'space_imports', `id=eq.${job.id}`, { status: 'queued', phase: 'structure', cursor: {}, counts: {}, error: null, lease_until: null, finished_at: null });
    await audit(db, session, 'space_import.again', job.id, {});
  } else if (body.op === 'fresh') {
    await db.patch('core', 'space_imports', `id=eq.${job.id}`, { keep_fresh: body.on === true });
    await audit(db, session, 'space_import.fresh', job.id, { on: body.on === true });
  } else if (body.op === 'run') {
    if (['queued', 'running'].includes(job.status)) await runSlice(job.id, { db, env, deadline });
  } else throw bad('Unknown action.');
  const [now] = await db.select('core', 'space_imports', `select=${JOB_COLS}&id=eq.${job.id}`) || [];
  const [sp] = now && now.space_id ? await db.select('core', 'work_spaces', `select=id,name,members_only,archived&id=eq.${now.space_id}`) || [] : [space];
  return { job: await describe(now || job, sp || null, db) };
}

/* ---------- the passes ---------- */

/** The timer's pass: queue the nightly ones that are due, then work on whatever is waiting until the deadline. */
export async function runImports({ db = DB, env = process.env, deadline = Date.now() + 240_000, now = Date.now() } = {}) {
  const out = { ran: 0, requeued: 0 };
  if (!clickupAvailable(env)) return { ...out, skipped: 'ClickUp is not connected.' };
  let jobs;
  try { jobs = await db.select('core', 'space_imports', 'select=id,status,keep_fresh,finished_at&status=in.(queued,running,done)&order=created_at.asc&limit=50') || []; }
  catch (e) { if (notYet(e)) return { ...out, skipped: 'sql/028 is not applied.' }; throw e; }
  for (const j of jobs.filter((x) => x.status === 'done' && x.keep_fresh && x.finished_at && Date.parse(x.finished_at) < now - FRESH_AFTER_MS)) {
    await db.patch('core', 'space_imports', `id=eq.${j.id}&status=eq.done`, { status: 'queued', phase: 'structure', cursor: {}, counts: {}, error: null, lease_until: null, finished_at: null });
    j.status = 'queued';
    out.requeued++;
  }
  for (const j of jobs.filter((x) => ['queued', 'running'].includes(x.status))) {
    if (Date.now() > deadline - 20_000) break;
    const r = await runSlice(j.id, { db, env, deadline });
    if (r.ran) out.ran++;
  }
  return out;
}

/** One pass over one import, until the deadline or the end. Leases the row so two passes never overlap. */
export async function runSlice(id, { db = DB, env = process.env, deadline = Date.now() + 240_000 } = {}) {
  const nowIso = new Date().toISOString();
  const [job] = await db.patch('core', 'space_imports', `id=eq.${id}&status=in.(queued,running)&or=(lease_until.is.null,lease_until.lt."${nowIso}")`,
    { status: 'running', lease_until: new Date(Date.now() + LEASE_MS).toISOString() }) || [];
  if (!job) return { ran: false };
  const cfg = mirrorConfig(env);
  const ctx = {
    db, env, job, deadline,
    people: await peopleByEmail(db),
    // Paced like the nightly copy: ClickUp allows about 100 calls a minute.
    opts: { env, wait: 60 },
    call: async (path) => { const r = await cu(path, { env, wait: 60 }); if (cfg.paceMs) await sleep(cfg.paceMs); return r; },
    pace: () => (cfg.paceMs ? sleep(cfg.paceMs) : null)
  };
  if (!job.started_at) job.started_at = nowIso;
  job.runs = (Number(job.runs) || 0) + 1;
  job.cursor = job.cursor || {};
  job.counts = job.counts || {};
  try {
    // Always one step; then more while there is time. A list is one step and can take a minute or
    // two, so none is started close to the deadline (the server stops a request at 5 minutes).
    const margin = Math.min(45_000, Math.max(0, (deadline - Date.now()) / 2));
    let more = true;
    while (more) {
      more = await step(ctx);
      if (!(await save(ctx, more))) return { ran: true, stopped: true };
      if (Date.now() > deadline - (job.phase === 'lists' ? margin : 0)) break;
    }
    return { ran: true, done: !more };
  } catch (e) {
    const fails = (Number(job.cursor.fails) || 0) + 1;
    job.cursor = { ...job.cursor, fails };
    job.error = safeError(e);
    console.error('space import failed', job.id, job.phase, job.error);
    await db.patch('core', 'space_imports', `id=eq.${job.id}&status=eq.running`, {
      cursor: job.cursor, counts: job.counts, error: job.error, runs: job.runs, lease_until: null, started_at: job.started_at,
      ...(fails >= MAX_FAILS ? { status: 'failed', finished_at: new Date().toISOString() } : {})
    });
    if (fails >= MAX_FAILS) await tell(ctx, 'failed');
    return { ran: true, error: job.error };
  }
}

/** An error in words that are safe to keep and show: never a row's content. ClickUp's errors name ids
 *  and codes; the database's can quote the failing row in `details`, so only its code and message are kept. */
export function safeError(e) {
  const msg = String((e && e.message) || e || 'Something went wrong.');
  if (/^Supabase \d+/.test(msg)) {
    let code = ''; let text = '';
    try { const b = JSON.parse(String(e.body || '')); code = String(b.code || ''); text = String(b.message || ''); } catch { /* the body was cut short */ }
    return clean(`The database refused a save (${(e && e.status) || '?'}${code ? ` ${code}` : ''})${text ? `: ${text}` : '.'}`, 300);
  }
  return clean(msg, 300);
}

/** Saves where the pass is up to. false when the import was cancelled meanwhile. */
async function save(ctx, more) {
  const { db, job } = ctx;
  const rows = await db.patch('core', 'space_imports', `id=eq.${job.id}&status=eq.running`, {
    space_id: job.space_id || null, name: clean(job.name, 120), phase: job.phase, cursor: job.cursor, counts: job.counts, error: job.error || null, runs: job.runs, started_at: job.started_at,
    ...(more
      ? { lease_until: Date.now() > ctx.deadline ? null : new Date(Date.now() + LEASE_MS).toISOString() }
      : { status: 'done', finished_at: new Date().toISOString(), lease_until: null })
  }) || [];
  if (rows.length && !more) await tell(ctx, 'done');
  return rows.length > 0;
}

/** Tells whoever started it, once it first finishes (not on nightly passes) or when it stops. Never throws. */
async function tell(ctx, how) {
  const { db, job } = ctx;
  try {
    if (!job.started_by) return;
    if (how === 'done') {
      const before = await db.select('core', 'audit_log', `select=id&action=eq.space_import.done&entity_id=eq.${job.id}&limit=1`) || [];
      await db.insert('core', 'audit_log', { actor_person_id: null, tool: 'core', action: 'space_import.done', entity: 'space_import', entity_id: String(job.id), detail: { counts: job.counts } });
      if (before.length) return;
      const c = job.counts || {};
      const items = (Number(c.items) || 0) + (Number(c.subitems) || 0);
      const parts = [`${items.toLocaleString('en-US')} item${items === 1 ? '' : 's'}`, c.lists ? `${c.lists} list${c.lists === 1 ? '' : 's'}` : null, c.comments ? `${Number(c.comments).toLocaleString('en-US')} comments` : null].filter(Boolean);
      await notify([job.started_by], { kind: 'work', title: `${job.name || 'The ClickUp space'} is in Work`, body: `${parts.join(', ')}. It stays private to its members.`, url: job.space_id ? `/#/work/s/${job.space_id}` : '/#/admin/core' }, { db });
    } else {
      await notify([job.started_by], { kind: 'work', title: `Bringing ${job.name || 'a ClickUp space'} in stopped`, body: 'ClickUp kept refusing. Admin Console → MKC Core shows why, with Try Again.', url: '/#/admin/core' }, { db });
    }
  } catch (e) { console.error('space import notice failed', e && e.message); }
}

const add = (job, key, n = 1) => { job.counts = { ...job.counts, [key]: (Number(job.counts[key]) || 0) + n }; };

/** One unit of work. Returns whether there is more to do. */
async function step(ctx) {
  const { job } = ctx;
  if (job.phase === 'structure') { await structure(ctx); job.phase = 'lists'; job.error = null; return true; }
  if (job.phase === 'lists') {
    const lists = job.cursor.lists || [];
    const li = Number(job.cursor.li) || 0;
    if (li >= lists.length) { job.phase = 'comments'; return true; }
    await oneList(ctx, lists[li]);
    job.cursor = { ...job.cursor, li: li + 1, fails: 0 };
    job.error = null;
    return true;
  }
  return comments(ctx);
}

/** The space, its folders, and the queue of lists. */
async function structure(ctx) {
  const { db, job, call } = ctx;
  const sid = job.clickup_space_id;
  const cuSpace = await call(`/space/${sid}`) || {};
  const folders = ((await call(`/space/${sid}/folder?archived=false`)) || {}).folders || [];
  const loose = ((await call(`/space/${sid}/list?archived=false`)) || {}).lists || [];

  let [space] = job.space_id ? await db.select('core', 'work_spaces', `select=*&id=eq.${job.space_id}`) || [] : [];
  if (!space) [space] = await db.select('core', 'work_spaces', `select=*&clickup_space_id=eq.${sid}`) || [];
  if (!space) {
    const name = clean(job.name || cuSpace.name, 80) || 'ClickUp space';
    const all = await db.select('core', 'work_spaces', 'select=slug,sort') || [];
    const taken = new Set(all.map((r) => r.slug));
    const base = slugFor(name) || 'clickup-space';
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base.slice(0, 36)}-${n}`;
    const sort = all.reduce((m, r) => Math.max(m, Number(r.sort) || 0), -1) + 1;
    [space] = await db.insert('core', 'work_spaces', { slug, name, private: true, members_only: job.members_only !== false, clickup_space_id: sid, sort, archived: false, team_id: null }) || [];
    // The people named when it was started; later changes are made with Team Members in Work.
    const want = (job.member_ids || []).filter((id) => UUID_RE.test(String(id)));
    const live = want.length ? new Set((await db.select('core', 'people', `select=id&id=${inList(want)}&active=eq.true`) || []).map((p) => p.id)) : new Set();
    for (const pid of want.filter((id) => live.has(id))) await db.insert('core', 'work_space_members', { space_id: space.id, person_id: pid, added_by: job.started_by || null });
    add(job, 'members', want.filter((id) => live.has(id)).length);
  }
  job.space_id = space.id;
  if (!job.name) job.name = space.name;

  const have = folders.length ? await db.select('core', 'work_folders', `select=id,clickup_folder_id&clickup_folder_id=${inList(folders.map((f) => String(f.id)))}`) || [] : [];
  const folderIds = new Map(have.map((f) => [String(f.clickup_folder_id), f.id]));
  let made = 0;
  for (const [i, f] of folders.entries()) {
    if (folderIds.has(String(f.id))) continue;
    const [row] = await db.insert('core', 'work_folders', { space_id: space.id, name: clean(f.name, 120) || 'Folder', sort: i, archived: false, created_by: job.started_by || null, clickup_folder_id: String(f.id) }) || [];
    folderIds.set(String(f.id), row.id);
    made++;
  }
  if (made) add(job, 'folders', made);
  const lists = [];
  for (const f of folders) for (const l of f.lists || []) if (!l.archived) lists.push({ id: String(l.id), folder: folderIds.get(String(f.id)) || null });
  for (const l of loose) if (!l.archived) lists.push({ id: String(l.id), folder: null });
  job.cursor = { lists, li: 0, fails: 0 };
}

/** One ClickUp list: its Work list (made if new), then every task in it. */
async function oneList(ctx, entry) {
  const { db, job, call, people } = ctx;
  let info;
  try { info = await call(`/list/${entry.id}`); }
  catch (e) { if (e && e.status === 404) { add(job, 'lists_gone'); return; } throw e; }
  let [project] = await db.select('core', 'work_projects', `select=*&clickup_list_id=eq.${entry.id}`) || [];
  if (project && project.space_id !== job.space_id) { add(job, 'lists_elsewhere'); return; }
  if (!project) {
    const { fields, skipped } = fieldDefsFromClickUp(((await call(`/list/${entry.id}/field`)) || {}).fields);
    const name = clean(info && info.name, 120) || 'List';
    [project] = await db.insert('core', 'work_projects', {
      space_id: job.space_id, folder_id: entry.folder, name, kind: kindForClickUpList(name), statuses: statusesFromClickUp(info && info.statuses),
      description: cleanBlock((info && info.content) || '', 4000), fields, clickup_list_id: entry.id, sort: Number(job.cursor.li) || 0, archived: false, created_by: job.started_by || null
    }) || [];
    add(job, 'lists');
    if (skipped) add(job, 'fields_skipped', skipped);
  }
  // A task that also shows in other lists is brought in once, under its home list.
  const tasks = (await listAllTasks(entry.id, ctx.opts)).filter((t) => !t.archived && (!t.list || String(t.list.id) === entry.id));
  await ctx.pace();
  if (!tasks.length) return;
  const byId = new Map(tasks.map((t) => [String(t.id), t]));

  // What MKC Core already has of these, and how each was when it was brought in.
  const existing = new Map();
  for (const ids of chunk([...byId.keys()], 100)) for (const r of await db.select('core', 'work_items', `select=id,clickup_id,project_id,source,updated_at&clickup_id=${inList(ids)}`) || []) existing.set(String(r.clickup_id), r);
  const sync = new Map();
  for (const ids of chunk([...existing.values()].map((r) => r.id), 100)) for (const r of await db.select('core', 'space_import_items', `select=item_id,clickup_updated_at,item_stamp&item_id=${inList(ids)}`) || []) sync.set(r.item_id, r);
  // Parents kept in another list: already here if that list came first.
  const idOf = new Map([...existing].map(([cid, r]) => [cid, r.id]));
  const outside = [...new Set(tasks.map((t) => t.parent && String(t.parent)).filter((p) => p && !byId.has(p)))];
  for (const ids of chunk(outside, 100)) for (const r of await db.select('core', 'work_items', `select=id,clickup_id&clickup_id=${inList(ids)}`) || []) idOf.set(String(r.clickup_id), r.id);

  // Parents before their sub-tasks, a level at a time, so each batch knows its parents' ids.
  const depth = (t, seen = 0) => (t.parent && byId.has(String(t.parent)) && seen < 8 ? 1 + depth(byId.get(String(t.parent)), seen + 1) : 0);
  const levels = [];
  for (const t of tasks) { const d = depth(t); (levels[d] = levels[d] || []).push(t); }
  for (const level of levels.filter(Boolean)) {
    const fresh = [];
    for (const t of level) {
      const cid = String(t.id);
      const row = itemRowFromClickUp(project, t, { people, parentId: (t.parent && idOf.get(String(t.parent))) || null, createdBy: job.started_by || null });
      const ex = existing.get(cid);
      if (!ex) { fresh.push({ t, row }); continue; }
      const s = sync.get(ex.id);
      const cuAt = iso(t.date_updated);
      if (!s) {
        // Here but not remembered: a pass that was cut off after saving the item. Finish what it left.
        if (ex.source !== 'clickup' || ex.project_id !== project.id) { add(job, 'kept'); continue; }
        await db.insert('core', 'space_import_items', { item_id: ex.id, import_id: job.id, clickup_updated_at: cuAt, item_stamp: ex.updated_at || null, comments_done: false });
        await db.remove('core', 'work_assignees', `item_id=eq.${ex.id}`);
        await people_(ctx, [{ t, id: ex.id }]);
        await checklists(ctx, [{ t, id: ex.id }], true);
        add(job, t.parent ? 'subitems' : 'items');
        continue;
      }
      if (s.clickup_updated_at && cuAt && Date.parse(s.clickup_updated_at) === Date.parse(cuAt)) { add(job, 'same'); continue; }
      // Changed here since it was brought in: MKC Core's version stays.
      if ((ex.updated_at || null) !== (s.item_stamp || null)) { add(job, 'kept'); continue; }
      const { created_at: _c, project_id: _p, created_by: _b, ...changes } = row;
      const [saved] = await db.patch('core', 'work_items', `id=eq.${ex.id}`, changes) || [];
      await db.patch('core', 'space_import_items', `item_id=eq.${ex.id}`, { clickup_updated_at: cuAt, item_stamp: (saved && saved.updated_at) || ex.updated_at || null, comments_done: false });
      await db.remove('core', 'work_assignees', `item_id=eq.${ex.id}`);
      await people_(ctx, [{ t, id: ex.id }]);
      await checklists(ctx, [{ t, id: ex.id }], true);
      add(job, 'updated');
    }
    for (const part of chunk(fresh, 50)) {
      const saved = await db.insert('core', 'work_items', part.map((x) => x.row)) || [];
      const made = saved.map((r) => ({ id: r.id, updated_at: r.updated_at || null, t: byId.get(String(r.clickup_id)) })).filter((x) => x.t);
      for (const m of made) idOf.set(String(m.t.id), m.id);
      if (made.length) {
        await db.insert('core', 'space_import_items', made.map((m) => ({ item_id: m.id, import_id: job.id, clickup_updated_at: iso(m.t.date_updated), item_stamp: m.updated_at, comments_done: false })));
        await people_(ctx, made);
        await checklists(ctx, made, false);
      }
      add(job, 'items', made.filter((m) => !m.t.parent).length);
      add(job, 'subitems', made.filter((m) => m.t.parent).length);
    }
  }
}

/** Assignees matched to MKC Core's people by email; the rest are counted, not guessed. */
async function people_(ctx, made) {
  const { db, job, people } = ctx;
  const rows = [];
  let missed = 0;
  for (const m of made) {
    const ids = new Set();
    for (const a of m.t.assignees || []) {
      const pid = a && a.email ? people.get(String(a.email).toLowerCase()) : null;
      if (pid) ids.add(pid); else missed++;
    }
    for (const pid of [...ids].slice(0, 10)) rows.push({ item_id: m.id, person_id: pid });
  }
  for (const part of chunk(rows, 200)) await db.insert('core', 'work_assignees', part);
  if (missed) add(job, 'assignees_unmatched', missed);
}

/** Checklist lines. For an item already here: new lines are added, changed ones follow ClickUp. */
async function checklists(ctx, made, update) {
  const { db, job } = ctx;
  let n = 0;
  const line = (m, l) => ({ item_id: m.id, body: l.body, done: l.done, done_by: null, done_at: l.done ? iso(m.t.date_updated) || new Date().toISOString() : null, sort: l.sort, clickup_id: l.clickup_id });
  if (!update) {
    // New items: every line of the batch in one go.
    const rows = made.flatMap((m) => checklistFromClickUp(m.t).map((l) => line(m, l)));
    for (const part of chunk(rows, 200)) await db.insert('core', 'work_checklist', part);
    if (rows.length) add(job, 'checklist', rows.length);
    return;
  }
  for (const m of made) {
    const lines = checklistFromClickUp(m.t);
    if (!lines.length) continue;
    const have = update ? new Map((await db.select('core', 'work_checklist', `select=id,clickup_id,body,done&item_id=eq.${m.id}&clickup_id=not.is.null`) || []).map((r) => [String(r.clickup_id), r])) : new Map();
    const rows = [];
    for (const l of lines) {
      const ex = have.get(l.clickup_id);
      if (!ex) rows.push(line(m, l));
      else if (ex.body !== l.body || Boolean(ex.done) !== l.done) await db.patch('core', 'work_checklist', `id=eq.${ex.id}`, { body: l.body, done: l.done, done_at: l.done ? new Date().toISOString() : null });
    }
    for (const part of chunk(rows, 200)) await db.insert('core', 'work_checklist', part);
    n += rows.length;
  }
  if (n) add(job, 'checklist', n);
}

/** Comments for a few items. Returns whether any items still wait. */
async function comments(ctx) {
  const { db, job, people } = ctx;
  const todo = await db.select('core', 'space_import_items', `select=item_id&import_id=eq.${job.id}&comments_done=eq.false&limit=20`) || [];
  if (!todo.length) return false;
  const items = await db.select('core', 'work_items', `select=id,clickup_id&id=${inList(todo.map((r) => r.item_id))}`) || [];
  const cid = new Map(items.map((i) => [i.id, i.clickup_id]));
  for (const r of todo) {
    const taskId = cid.get(r.item_id);
    let rows = [];
    if (taskId) {
      let got;
      try { got = await allComments(taskId, ctx.opts); }
      catch (e) { if (!(e && [401, 404].includes(e.status))) throw e; got = { comments: [] }; }
      await ctx.pace();
      rows = got.comments.map((c) => commentRowFromClickUp(c, r.item_id, people));
      for (const c of got.comments.filter((x) => Number(x.reply_count) > 0).slice(0, 40)) {
        try {
          const rep = await cu(`/comment/${encodeURIComponent(c.id)}/reply`, ctx.opts);
          await ctx.pace();
          rows.push(...((rep && rep.comments) || []).map((x) => commentRowFromClickUp(x, r.item_id, people, true)));
        } catch (e) { if (e && e.status === 429) throw e; }
      }
    }
    if (rows.length) {
      const have = new Set((await selectAll(db, 'core', 'work_comments', `select=clickup_id&item_id=eq.${r.item_id}&clickup_id=not.is.null&order=id.asc`)).map((x) => String(x.clickup_id)));
      const fresh = rows.filter((x, i) => !have.has(x.clickup_id) && rows.findIndex((y) => y.clickup_id === x.clickup_id) === i);
      for (const part of chunk(fresh, 100)) await db.insert('core', 'work_comments', part);
      if (fresh.length) add(job, 'comments', fresh.length);
    }
    await db.patch('core', 'space_import_items', `item_id=eq.${r.item_id}`, { comments_done: true });
    if (Date.now() > ctx.deadline) break;
  }
  job.cursor = { ...job.cursor, fails: 0 };
  job.error = null;
  return true;
}
