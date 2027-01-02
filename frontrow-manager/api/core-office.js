import { timingSafeEqual } from 'node:crypto';
import { select, insert, json, route, rateLimited, clientIp, readJson, clean, cleanBlock } from '../lib/core.js';
import { cu, clickupAvailable, clickupConfig } from '../lib/clickup.js';
import { mirrorTask, refreshComments, mirrorConfig, okClickUpId, logStamp } from '../lib/mirror.js';
import { madeHere } from '../lib/list-home.js';
import { isItemId, teamFromWork, readItem, updateItem, commentItem, createRequest, needsYou, answerAsk } from '../lib/office-desk.js';

/* The MKC office's one door to MKC Core (office = mkp-office.mkcworkspace.com,
 * repo c3jumpw/mkp-tools, folder office). Server to server: the office's
 * api/core.js calls it with  Authorization: Bearer $OFFICE_CORE_KEY  (the
 * same value set in both Vercel projects). No browser ever calls it.
 *
 * Same ops and answers as the office's api/clickup.js today, so the office
 * can switch by swapping that one file:
 *
 *   POST { op: 'team', homes?: [{ code, id }] }
 *        -> { linked, tasks[], todos[], staff[] }  the office lists, MK's
 *           tasks due within 7 days (in the copied lists), each home list
 *   POST { op: 'task', id }         -> { item } with description, assignees,
 *                                      the list's statuses, latest comments
 *   POST { op: 'update', id, change: status|due_date|priority, value }
 *   POST { op: 'comment', id, text }
 *   POST { op: 'log', id, what, who }  "[LOG] what — who (AI assistant) | when"
 *                                      on a CRM record
 *   POST { op: 'create', name, description? }        a new request
 *   POST { op: 'account', name, branch?, description? }  a new CRM account
 *   POST { op: 'needs' }  -> { ready, items[] }  every open question and
 *                            approval, urgent first (sql/025's
 *                            core.office_inbox_sync)
 *   POST { op: 'answer', id, action: answer|approve|deny|skip|resolve, text? }
 *                         -> { done, already, state }  MK's answer through
 *                            core.office_answer, source 'office'
 *   Every write takes { actor } (who approved it: "MK", an assistant's code)
 *   for the audit log.
 *
 * Which system: the office's routing map (office_routes) says ClickUp or
 * MKC Core. While it says ClickUp, all of the above works as described. When
 * it says MKC Core, the office adds { system: 'core' }: 'team' then answers
 * from the Work space (lib/office-desk.js: the Digital Team projects, each
 * assistant's home and waiting[], everything marked waiting-on-mk) and
 * 'create' files the request in Digital Team · Requests. A uuid id always
 * means a Work space item, whatever the system, and 'task', 'update' and
 * 'comment' on it change MKC Core only (no ClickUp call).
 *
 * Phase 1: reads come from MKC Core; writes go to ClickUp (still the source
 * of truth), the task is copied straight back into Core, and the answer is
 * read back from Core: { done, verified, now }. In phase 2 writes land in
 * Core first and a queue carries them to ClickUp; the answers stay the same.
 *
 * The office's rules hold here too: only MK-approved changes, only these
 * kinds, new tasks only in the Requests list (and accounts only in Accounts),
 * nothing deleted, nothing sent as anyone.
 */

const PRIORITY = { urgent: 1, high: 2, normal: 3, low: 4, none: null };
const TEAM_KINDS = ['office_daily_sync', 'office_requests', 'office_run_log', 'office_reports', 'office_cleanup'];
const TASK_COLS = 'id,clickup_id,list_id,name,status,status_type,closed,url,due_at,clickup_updated_at,clickup_created_at,priority,tags,assignees';

/** The key check. null when the door isn't set up, else true or false. */
function keyOk(request) {
  const key = process.env.OFFICE_CORE_KEY || '';
  if (key.length < 32) return null;
  const got = Buffer.from(request.headers.get('authorization') || '');
  const want = Buffer.from(`Bearer ${key}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

const msOf = (iso) => (iso ? String(Date.parse(iso)) : null);

/** A task in the shape the office already reads from ClickUp. */
function slim(row, list) {
  return {
    id: row.clickup_id, name: row.name, status: row.status, closed: row.closed, url: row.url,
    due_date: msOf(row.due_at), date_updated: msOf(row.clickup_updated_at), date_created: msOf(row.clickup_created_at),
    priority: row.priority || null,
    list: { id: list ? list.clickup_list_id : '', name: list ? list.name : '' },
    tags: (row.tags || []).map((name) => ({ name }))
  };
}

/** The day of a timestamp in New York, YYYY-MM-DD. */
const nyDay = (iso) => (iso ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)) : '');

async function activeLists() {
  return await select('core', 'lists', 'select=id,clickup_list_id,name,kind,staff_code,statuses&active=eq.true') || [];
}

async function findTask(id) {
  if (!okClickUpId(id)) return null;
  const [row] = await select('core', 'tasks', `select=*&clickup_id=eq.${encodeURIComponent(id)}&gone=eq.false`) || [];
  // This door writes straight to ClickUp, so a record made in MKC Core isn't reached through it.
  return row && !madeHere(row) ? row : null;
}

/** MK's open tasks due within 7 days, in the copied lists. */
async function myTodos() {
  const week = new Date(Date.now() + 7 * 864e5).toISOString();
  const owner = mirrorConfig().owner;
  const dated = await select('core', 'tasks', `select=${TASK_COLS}&gone=eq.false&closed=eq.false&due_at=lt.${week}&order=due_at.asc&limit=500`) || [];
  return dated.filter((t) => (t.assignees || []).some((a) => String(a.clickup_id) === owner));
}

async function record(action, entityId, detail) {
  try {
    await insert('core', 'audit_log', { actor_person_id: null, tool: 'office', action, entity: 'task', entity_id: entityId ? String(entityId) : null, detail: { actor_type: 'office', ...detail } });
  } catch (e) {
    console.error('office audit failed', action, e && e.message);
  }
}

/** Runs a ClickUp write; ClickUp's refusal becomes a plain answer. */
async function write(path, init, refused) {
  try {
    return { data: await cu(path, init) };
  } catch (e) {
    if (e.status === 429) return { error: json(503, { message: 'ClickUp is busy. It will be tried again.' }) };
    if (e.status === 401) return { error: json(502, { message: 'ClickUp rejected MKC Core’s token.' }) };
    return { error: json(502, { message: refused }) };
  }
}

export default route(async (request) => {
  if (request.method !== 'POST') return json(405, { message: 'Use POST.' });
  const ok = keyOk(request);
  if (ok === null) return json(503, { message: 'The office door isn’t set up (OFFICE_CORE_KEY).' });
  if (!ok) return json(401, { message: 'Not allowed.' });
  if (rateLimited(`office:${clientIp(request)}`, 240, 60_000)) return json(429, { message: 'Too many requests. Try again in a minute.' });
  const { body, error } = await readJson(request, 30_000);
  if (error) return error;
  const op = String(body.op || '');
  const actor = clean(body.actor, 60) || 'office';
  const id = String(body.id || '');

  const system = body.system === 'core' ? 'core' : 'clickup';

  if (op === 'team' && system === 'core') {
    const desk = await teamFromWork({});
    if (!desk) return json(503, { message: 'MKC Core’s office projects aren’t set up yet (sql/012).' });
    const lists = await activeLists();
    const byId = new Map(lists.map((l) => [l.id, l]));
    return json(200, {
      linked: true, source: 'mkc-core', system,
      tasks: desk.tasks, staff: desk.staff, waiting: desk.waiting,
      todos: (await myTodos()).map((t) => slim(t, byId.get(t.list_id))),
      todos_scope: 'Only lists MKC Core copies so far (the CRM and the office).',
      more: false
    });
  }

  // Needs you (sql/025): every open question and approval, and MK's answers to them.
  if (op === 'needs') {
    return json(200, { linked: true, source: 'mkc-core', ...(await needsYou()) });
  }
  if (op === 'answer') {
    const out = await answerAsk({ id, action: String(body.action || 'answer'), text: body.text, actor });
    return json(out.status, out.body);
  }

  if (isItemId(id) && ['task', 'update', 'comment'].includes(op)) {
    if (op === 'task') {
      const got = await readItem(id);
      return got ? json(200, { linked: true, ...got }) : json(404, { message: 'That item isn’t in MKC Core.' });
    }
    const out = op === 'update'
      ? await updateItem({ id, change: String(body.change || ''), value: body.value, actor })
      : await commentItem({ id, text: body.text, actor });
    return json(out.status, out.body);
  }

  if (op === 'create' && system === 'core') {
    const out = await createRequest({ name: body.name, description: body.description, actor });
    return json(out.status, out.body);
  }

  if (op === 'team') {
    const lists = await activeLists();
    const byId = new Map(lists.map((l) => [l.id, l]));
    const team = lists.filter((l) => TEAM_KINDS.includes(l.kind)).map((l) => l.id);
    const tasks = team.length
      ? await select('core', 'tasks', `select=${TASK_COLS}&list_id=in.(${team.join(',')})&gone=eq.false&order=clickup_updated_at.desc&limit=500`) || []
      : [];
    const todos = await myTodos();
    // Home lists: the ids the office's registry names, then every "Staff · Name (CODE)" list.
    const homes = new Map();
    for (const h of (Array.isArray(body.homes) ? body.homes : []).slice(0, 12)) {
      const code = String((h && h.code) || '').toLowerCase();
      const l = lists.find((x) => x.clickup_list_id === String((h && h.id) || ''));
      if (/^[a-z0-9_]{2,24}$/.test(code) && l) homes.set(code, l);
    }
    for (const l of lists.filter((x) => x.kind === 'staff_home' && x.staff_code)) if (!homes.has(l.staff_code)) homes.set(l.staff_code, l);
    const staff = [];
    for (const [code, l] of [...homes.entries()].slice(0, 12)) {
      const rows = await select('core', 'tasks', `select=${TASK_COLS}&list_id=eq.${l.id}&gone=eq.false&order=clickup_updated_at.desc&limit=60`) || [];
      staff.push({ code, list: { id: l.clickup_list_id, name: l.name }, tasks: rows.map((r) => slim(r, l)) });
    }
    return json(200, {
      linked: true, source: 'mkc-core',
      tasks: tasks.map((t) => slim(t, byId.get(t.list_id))),
      todos: todos.map((t) => slim(t, byId.get(t.list_id))),
      todos_scope: 'Only lists MKC Core copies so far (the CRM and the office). Tasks elsewhere in ClickUp arrive with the Work module.',
      staff, more: false
    });
  }

  if (op === 'task') {
    const row = await findTask(id);
    if (!row) return json(404, { message: 'That item isn’t in MKC Core.' });
    const [list] = await select('core', 'lists', `select=id,clickup_list_id,name,kind,statuses&id=eq.${row.list_id}`) || [];
    const comments = await select('core', 'task_comments', `select=author_name,body,posted_at,is_log,log_who,log_ai&task_id=eq.${row.id}&order=posted_at.desc&limit=20`) || [];
    const item = slim(row, list);
    item.description = String(row.description || '').slice(0, 5000);
    item.assignees = (row.assignees || []).map((a) => a.name).filter(Boolean);
    item.statuses = ((list && list.statuses) || []).map((s) => s.name).filter(Boolean);
    item.kind = list ? list.kind : '';
    item.comments = comments.reverse().map((c) => ({ author: c.author_name, body: String(c.body || '').slice(0, 2000), at: c.posted_at, log: c.is_log, ai: c.log_ai }));
    return json(200, { linked: true, item });
  }

  // Everything below writes, so it needs ClickUp (still the source of truth).
  if (!['update', 'comment', 'log', 'create', 'account'].includes(op)) return json(400, { message: 'Unknown request.' });
  if (!clickupAvailable()) return json(200, { linked: false });

  if (op === 'update') {
    const row = await findTask(id);
    if (!row) return json(404, { message: 'That item isn’t in MKC Core.' });
    const change = String(body.change || '');
    const value = clean(body.value, 120);
    let payload = null;
    if (change === 'status') {
      const [list] = await select('core', 'lists', `select=statuses&id=eq.${row.list_id}`) || [];
      const names = ((list && list.statuses) || []).map((s) => s.name);
      const hit = names.find((n) => n.toLowerCase() === value.toLowerCase());
      if (!hit) return json(400, { message: `“${value}” isn’t a status on that list. Its statuses are: ${names.join(', ')}.` });
      payload = { status: hit };
    } else if (change === 'due_date' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))) {
      payload = { due_date: Date.parse(value + 'T17:00:00Z'), due_date_time: false };
    } else if (change === 'priority' && Object.hasOwn(PRIORITY, value)) {
      payload = { priority: PRIORITY[value] };
    }
    if (!payload) return json(400, { message: 'That change is not one the office can make.' });
    const w = await write(`/task/${encodeURIComponent(id)}`, { method: 'PUT', body: payload }, change === 'status' ? 'ClickUp refused it. That status may not exist on the item’s list.' : 'ClickUp refused the change.');
    if (w.error) return w.error;
    // Read it back from MKC Core: confirmed only when the copy shows it.
    const fresh = await mirrorTask(id);
    await record('office.update', id, { actor, change, value });
    if (!fresh.row) return json(200, { linked: true, done: true, verified: false, now: null });
    const r = fresh.row;
    const now = { status: r.status, due: nyDay(r.due_at), priority: r.priority || 'none' };
    const verified = change === 'status' ? now.status.toLowerCase() === value.toLowerCase()
      : change === 'due_date' ? now.due === value : String(now.priority).toLowerCase() === value.toLowerCase();
    return json(200, { linked: true, done: true, verified, now });
  }

  if (op === 'comment' || op === 'log') {
    const row = await findTask(id);
    if (!row) return json(404, { message: 'That item isn’t in MKC Core.' });
    let textOut;
    if (op === 'log') {
      const [list] = await select('core', 'lists', `select=kind&id=eq.${row.list_id}`) || [];
      if (!list || !String(list.kind).startsWith('crm_')) return json(400, { message: 'Activity lines go on CRM records only.' });
      const what = clean(String(body.what || '').replace(/\s+/g, ' '), 300);
      const who = clean(String(body.who || '').replace(/\(\s*ai assistant\s*\)/i, '').replace(/[|—]/g, ' '), 60).trim();
      if (!what || !who) return json(400, { message: 'An activity line needs what happened and who did it.' });
      textOut = `[LOG] ${what} — ${who} (AI assistant) | ${logStamp()}`;
    } else {
      textOut = cleanBlock(String(body.text || ''), 4000).trim();
      if (!textOut) return json(400, { message: 'A comment needs some text.' });
    }
    const w = await write(`/task/${encodeURIComponent(id)}/comment`, { method: 'POST', body: { comment_text: textOut, notify_all: false } }, 'ClickUp did not save the comment.');
    if (w.error) return w.error;
    const commentId = String((w.data && (w.data.id || w.data.hist_id)) || '');
    await refreshComments(row, { latestOnly: true });
    const [back] = commentId ? await select('core', 'task_comments', `select=clickup_comment_id,body&clickup_comment_id=eq.${encodeURIComponent(commentId)}`) || [] : [];
    await record(`office.${op}`, id, { actor, text: textOut.slice(0, 300) });
    return json(200, { linked: true, done: true, verified: Boolean(back), text: textOut });
  }

  if (op === 'create') {
    const name = clean(body.name, 200);
    if (!name) return json(400, { message: 'A request needs a title.' });
    const lists = await activeLists();
    const req = lists.find((l) => l.kind === 'office_requests');
    if (!req) return json(503, { message: 'MKC Core hasn’t copied the Requests list yet.' });
    const description = cleanBlock(String(body.description || ''), 8000);
    const w = await write(`/list/${encodeURIComponent(req.clickup_list_id)}/task`, { method: 'POST', body: { name, markdown_content: description || undefined } }, 'ClickUp did not create the request.');
    if (w.error) return w.error;
    const newId = String((w.data && w.data.id) || '');
    const fresh = okClickUpId(newId) ? await mirrorTask(newId) : {};
    const there = Boolean(fresh.row && fresh.list && fresh.list.kind === 'office_requests');
    await record('office.create', newId, { actor, name });
    return json(200, { linked: true, done: true, id: newId, verified: there, now: there ? null : { list: fresh.list ? fresh.list.name : '' } });
  }

  // op === 'account'
  const name = clean(body.name, 200);
  if (!name) return json(400, { message: 'A new account needs a name.' });
  const cfg = clickupConfig();
  const branch = clean(body.branch, 20);
  if (branch && !cfg.branchLabelIds[branch]) return json(400, { message: `Branch must be one of: ${Object.keys(cfg.branchLabelIds).join(', ')}.` });
  const lists = await activeLists();
  const acc = lists.find((l) => l.kind === 'crm_accounts');
  if (!acc) return json(503, { message: 'MKC Core hasn’t copied the Accounts list yet.' });
  const same = await select('core', 'tasks', `select=clickup_id,name&list_id=eq.${acc.id}&gone=eq.false&name=ilike.${encodeURIComponent(name.replace(/[\\%_*]/g, (c) => '\\' + c))}`) || [];
  if (same.length) return json(409, { message: `There is already an account called “${same[0].name}”.`, existing: { id: same[0].clickup_id, name: same[0].name } });
  const custom = [];
  if (branch) {
    // Only send the Branch field if the list has it: ClickUp refuses a whole task over one unknown field.
    try {
      const fields = ((await cu(`/list/${encodeURIComponent(acc.clickup_list_id)}/field`)) || {}).fields || [];
      if (fields.some((f) => String(f.id) === cfg.fields.branch)) custom.push({ id: cfg.fields.branch, value: [cfg.branchLabelIds[branch]] });
    } catch { /* create it without the branch */ }
  }
  const description = cleanBlock(String(body.description || ''), 8000);
  const w = await write(`/list/${encodeURIComponent(acc.clickup_list_id)}/task`, { method: 'POST', body: { name, markdown_content: description || undefined, custom_fields: custom } }, 'ClickUp did not create the account.');
  if (w.error) return w.error;
  const newId = String((w.data && w.data.id) || '');
  const fresh = okClickUpId(newId) ? await mirrorTask(newId) : {};
  const there = Boolean(fresh.row && fresh.list && fresh.list.kind === 'crm_accounts');
  await record('office.account', newId, { actor, name, branch: branch || null });
  return json(200, { linked: true, done: true, id: newId, verified: there, branch: custom.length ? branch : null, now: there ? null : { list: fresh.list ? fresh.list.name : '' } });
});
