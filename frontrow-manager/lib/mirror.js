import { createHmac, timingSafeEqual } from 'node:crypto';
import { select, insert, patch, remove } from './core.js';
import { cu, dropdownName, labelNames } from './clickup.js';
import { overlayPending } from './local-change.js';
import { coreHomeLists, coreKeeps, recordStray, madeHere, notApplied } from './list-home.js';
import { erasedRefs, decided, trashRecord } from './trash-put.js';
import { leadFacts, screenLead } from './spam.js';

/* MKC Core, phase 1: the copy of ClickUp work (sql/007_core_work_mirror.sql).
 *
 * What is copied
 *   - the CRM lists: Leads, Pipeline, Contacts, Accounts, Master CRM Tasks;
 *   - every list in the MKC office's folder, Super Admin › SA - Digital Team:
 *     Daily Sync, Requests, Run Log, Reports, Clean-up Projects and each
 *     assistant's "Staff · Name (CODE)" home list (new ones are picked up).
 *   Each task with its status, due date, priority, assignees, description,
 *   tags, custom fields, links and every comment. CRM activity lines
 *   ("[LOG] what — who | when") are also split into their parts.
 *
 * How it stays fresh
 *   - runMirror(): a full pass, every night after the Frontrow sync and on
 *     demand. Tasks no longer in a copied list are marked gone, never
 *     deleted. Comments are fetched for tasks that changed (and at least
 *     weekly), within a time budget; the rest wait for the next pass.
 *   - mirrorTask(): one task, straight away. The ClickUp webhook receiver
 *     (api/core-hook.js) and the office door (api/core-office.js) use it.
 *
 * Webhooks are scoped to the copied lists and the office folder only, so
 * events from other spaces (personal ones included) never reach MKC Core.
 *
 * This file only reads ClickUp. Changes made in MKC Core's Sales screens
 * are saved in Core first and sent on by lib/outbox.js; until they arrive,
 * each copy puts them back on top (overlayPending), so ClickUp's older
 * value never undoes them. The office door writes through ClickUp, and only
 * on MK's approval.
 *
 * A list that has moved to MKC Core (sql/015, lib/leave-clickup.js) is left
 * alone: the pass skips it, and a webhook for one of its tasks is logged as a
 * stray (lib/list-home.js) instead of copied, unless a super admin brings
 * that task in (mirrorTask with force).
 *
 * The Trash (sql/044): a record deleted in MKC Core stays deleted here though
 * ClickUp still has it, and one deleted forever isn't made again. A lead that
 * has just come in and is spam goes to the Trash by itself (lib/spam.js).
 */

const DB = { select, insert, patch, remove };

export function mirrorConfig(env = process.env) {
  return {
    workspace: env.CLICKUP_WORKSPACE_ID || '25724879',
    crmLists: {
      crm_leads: env.CLICKUP_LIST_LEADS || '901710477809',
      crm_pipeline: env.CLICKUP_LIST_PIPELINE || '901710326878',
      crm_contacts: env.CLICKUP_LIST_CONTACTS || '901710477009',
      crm_accounts: env.CLICKUP_LIST_ACCOUNTS || '901710481777',
      crm_tasks: env.CLICKUP_LIST_TASKS || '901714539764'
    },
    // Super Admin › SA - Digital Team, where the office keeps its lists.
    officeFolder: env.CLICKUP_FOLDER_DIGITAL_TEAM || '1600400000005101',
    // MK, whose tasks due this week the office shows.
    owner: env.CLICKUP_OWNER_USER_ID || '63106208',
    // How many tasks' comments one full pass fetches at most, and the pause
    // between those fetches: ClickUp allows about 100 calls a minute per token.
    commentBudget: Number(env.CORE_COMMENT_BUDGET) || 150,
    paceMs: env.CORE_CLICKUP_PACE_MS === undefined || env.CORE_CLICKUP_PACE_MS === '' ? 650 : Number(env.CORE_CLICKUP_PACE_MS) || 0
  };
}

const ID_RE = /^[a-z0-9_-]{4,24}$/i;
export const okClickUpId = (v) => ID_RE.test(String(v || ''));
const chunk = (list, size) => { const out = []; for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size)); return out; };
const inList = (ids) => `in.(${ids.map((x) => encodeURIComponent(x)).join(',')})`;
const ms = (v) => { const n = Number(v); return n > 0 ? new Date(n).toISOString() : null; };
const text = (v, max) => String(v == null ? '' : v).slice(0, max);
const WEEK = 7 * 864e5;

/** "12/10/2026 | 4:05 PM" in New York, as the CRM stamps its activity lines. */
export function logStamp(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', minute: '2-digit', hour12: true })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.month}/${p.day}/${p.year} | ${p.hour}:${p.minute} ${String(p.dayPeriod || '').toUpperCase()}`;
}

/* ---------- reading ClickUp's shapes ---------- */

const OFFICE_NAMES = [
  [/\bdaily sync\b/i, 'office_daily_sync'],
  [/\brequests?\b/i, 'office_requests'],
  [/\brun log\b/i, 'office_run_log'],
  [/\breports?\b/i, 'office_reports'],
  [/\bclean-?\s?up\b/i, 'office_cleanup']
];

/** What an office list is, from its name. "Staff · Pia (PA)" is a home list. */
export function classifyOfficeList(name) {
  const n = String(name || '').trim();
  const staff = /^staff\s*[·•.-]\s*(.+?)\s*\(([A-Za-z0-9_]{2,24})\)\s*$/i.exec(n);
  if (staff) return { kind: 'staff_home', staffCode: staff[2].toLowerCase() };
  for (const [re, kind] of OFFICE_NAMES) if (re.test(n)) return { kind, staffCode: null };
  return { kind: 'office_other', staffCode: null };
}

/**
 * A CRM activity line: "[LOG] what — who | when". The what may itself hold
 * " — " ("Deal created — $500 — Avery"), so who is the part after the last
 * one. An assistant signs as "Name (AI assistant)". Null when it isn't one.
 */
export function parseLog(body) {
  const first = String(body || '').split('\n')[0].trim();
  const m = /^\[LOG\]\s*(.+)$/.exec(first);
  if (!m) return null;
  const [main, ...rest] = m[1].split(' | ');
  const cut = main.lastIndexOf(' — ');
  const what = (cut > 0 ? main.slice(0, cut) : main).trim();
  let who = cut > 0 ? main.slice(cut + 3).trim() : '';
  const ai = /\(\s*ai assistant\s*\)\s*$/i.test(who);
  if (ai) who = who.replace(/\(\s*ai assistant\s*\)\s*$/i, '').trim();
  return { what: what.slice(0, 500), who: who.slice(0, 120) || null, ai, when: rest.join(' | ').trim().slice(0, 60) || null };
}

const RELATIONSHIP_TYPES = ['list_relationship', 'relationship', 'tasks'];

/** Custom fields with a value, made readable. */
export function readableFields(task) {
  const out = [];
  for (const f of task.custom_fields || []) {
    const v = f.value;
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue;
    let value;
    if (f.type === 'drop_down') value = dropdownName(f);
    else if (f.type === 'labels') value = labelNames(f);
    else if (RELATIONSHIP_TYPES.includes(f.type)) value = Array.isArray(v) ? v.map((x) => String((x && x.id) || '')).filter(Boolean) : [];
    else if (f.type === 'users') value = Array.isArray(v) ? v.map((u) => ({ id: String((u && u.id) || ''), name: text(u && u.username, 120), email: text(u && u.email, 200).toLowerCase() })) : [];
    else if (['string', 'number', 'boolean'].includes(typeof v)) value = typeof v === 'string' ? v.slice(0, 4000) : v;
    else value = JSON.stringify(v).slice(0, 4000);
    out.push({ id: String(f.id || ''), name: text(f.name, 120), type: String(f.type || ''), value });
  }
  return out;
}

/** The task's links: relationship fields and plain task links. */
export function linksOf(task) {
  const out = new Map();
  for (const f of task.custom_fields || []) {
    if (!RELATIONSHIP_TYPES.includes(f.type) || !Array.isArray(f.value)) continue;
    for (const v of f.value) if (v && v.id) out.set(`${v.id}|${f.name || ''}`, { to_clickup_id: String(v.id), field_name: text(f.name, 120) });
  }
  for (const l of task.linked_tasks || []) {
    const other = String(l.task_id) === String(task.id) ? l.link_id : l.task_id;
    if (other) out.set(`${other}|`, { to_clickup_id: String(other), field_name: '' });
  }
  return [...out.values()];
}

const PRIORITIES = ['urgent', 'high', 'normal', 'low'];

/** A core.tasks row from a ClickUp task. */
export function taskRow(t, listRowId, peopleByEmail = new Map(), now = new Date().toISOString()) {
  const assignees = (t.assignees || []).map((a) => ({ clickup_id: String((a && a.id) || ''), name: text(a && a.username, 120), email: text(a && a.email, 200).toLowerCase() }));
  const status = t.status || {};
  const priority = t.priority && t.priority.priority;
  return {
    clickup_id: String(t.id),
    list_id: listRowId,
    parent_clickup_id: t.parent ? String(t.parent) : null,
    name: text(t.name, 500),
    description: text(t.markdown_description || t.text_content || t.description || '', 20000),
    status: text(status.status, 120),
    status_type: text(status.type, 20),
    closed: status.type === 'closed' || status.type === 'done',
    priority: PRIORITIES.includes(priority) ? priority : null,
    due_at: ms(t.due_date),
    due_has_time: t.due_date_time === true,
    start_at: ms(t.start_date),
    assignees,
    assignee_ids: [...new Set(assignees.map((a) => peopleByEmail.get(a.email)).filter(Boolean))],
    tags: (t.tags || []).map((x) => text(x && x.name, 80)).filter(Boolean),
    custom_fields: readableFields(t),
    url: text(t.url, 300),
    creator: t.creator ? { clickup_id: String(t.creator.id || ''), name: text(t.creator.username, 120), email: text(t.creator.email, 200).toLowerCase() } : null,
    clickup_created_at: ms(t.date_created),
    clickup_updated_at: ms(t.date_updated),
    clickup_closed_at: ms(t.date_closed),
    archived: t.archived === true,
    gone: false,
    synced_at: now
  };
}

/** A core.task_comments row from a ClickUp comment. */
export function commentRow(c, taskRowId, now = new Date().toISOString()) {
  const body = text(c.comment_text, 20000);
  const log = parseLog(body);
  const user = c.user || {};
  return {
    clickup_comment_id: String(c.id),
    task_id: taskRowId,
    author_clickup_id: user.id ? String(user.id) : null,
    author_name: text(user.username, 120),
    author_email: user.email ? text(user.email, 200).toLowerCase() : null,
    body,
    posted_at: ms(c.date) || now,
    is_log: Boolean(log),
    log_what: log ? log.what : null,
    log_who: log ? log.who : null,
    log_ai: log ? log.ai : false,
    log_when: log ? log.when : null,
    synced_at: now
  };
}

/* ---------- talking to ClickUp (read only) ---------- */

/** Every task in a list, subtasks included, with markdown descriptions. */
export async function listAllTasks(listId, opts) {
  const all = [];
  for (let page = 0; page < 60; page++) {
    const data = await cu(`/list/${encodeURIComponent(listId)}/task?page=${page}&include_closed=true&subtasks=true&archived=false&include_markdown_description=true`, opts);
    const tasks = (data && data.tasks) || [];
    all.push(...tasks);
    if (data && data.last_page === false) continue;
    if (tasks.length < 100 || (data && data.last_page)) break;
  }
  return all;
}

/** A list's details: name, folder, space and statuses. */
function listMeta(l, kind, staffCode) {
  return {
    clickup_list_id: String(l.id),
    name: text(l.name, 200),
    kind,
    staff_code: staffCode || null,
    folder_id: l.folder && l.folder.id ? String(l.folder.id) : null,
    folder_name: text(l.folder && l.folder.name, 200),
    space_id: l.space && l.space.id ? String(l.space.id) : null,
    space_name: text(l.space && l.space.name, 200),
    statuses: (l.statuses || []).map((s) => ({ name: text(s.status, 120), type: text(s.type, 20), color: text(s.color, 20) })),
    active: true
  };
}

/** The lists to copy, as core.lists rows (without ids). Missing ones are reported, not fatal. */
export async function discoverLists(cfg, opts) {
  const rows = [];
  const missing = [];
  for (const [kind, id] of Object.entries(cfg.crmLists)) {
    try { rows.push(listMeta(await cu(`/list/${encodeURIComponent(id)}`, opts), kind, null)); } catch (e) {
      if (e.status === 429) throw e;
      missing.push(id);
    }
  }
  let office = [];
  try { office = ((await cu(`/folder/${encodeURIComponent(cfg.officeFolder)}/list?archived=false`, opts)) || {}).lists || []; } catch (e) {
    if (e.status === 429) throw e;
    missing.push(cfg.officeFolder);
  }
  for (const l of office) {
    const { kind, staffCode } = classifyOfficeList(l.name);
    let full = l;
    // The folder's list of lists may leave out statuses; the list itself has them.
    if (!Array.isArray(l.statuses) || !l.statuses.length) {
      try { full = { ...l, ...(await cu(`/list/${encodeURIComponent(l.id)}`, opts)) }; } catch (e) { if (e.status === 429) throw e; }
    }
    rows.push(listMeta(full, kind, staffCode));
  }
  return { rows, missing };
}

/** Every comment on a task, oldest first. ClickUp pages them newest first, 25 at a time. */
export async function allComments(taskClickUpId, opts, maxPages = 40) {
  const out = [];
  let start = '';
  for (let page = 0; page < maxPages; page++) {
    const q = start ? `?start=${encodeURIComponent(start.date)}&start_id=${encodeURIComponent(start.id)}` : '';
    const data = await cu(`/task/${encodeURIComponent(taskClickUpId)}/comment${q}`, opts);
    const list = (data && data.comments) || [];
    const fresh = list.filter((c) => !out.some((o) => String(o.id) === String(c.id)));
    out.push(...fresh);
    if (list.length < 25 || !fresh.length) return { comments: out.reverse(), complete: true };
    const oldest = list[list.length - 1];
    start = { date: String(oldest.date), id: String(oldest.id) };
  }
  return { comments: out.reverse(), complete: false };
}

/* ---------- writing MKC Core ---------- */

async function peopleByEmail(db) {
  const people = await db.select('core', 'people', 'select=id,email') || [];
  return new Map(people.filter((p) => p.email).map((p) => [String(p.email).toLowerCase(), p.id]));
}

async function upsertListRows(rows, db) {
  if (!rows.length) return new Map();
  const now = new Date().toISOString();
  const saved = await db.insert('core', 'lists', rows.map((r) => ({ ...r, synced_at: now })), { onConflict: 'clickup_list_id' }) || [];
  return new Map(saved.map((r) => [String(r.clickup_list_id), r]));
}

/** A list's own fields with their choices, from ClickUp's answer: [{ id, name, type, options: [{ id, name }], links_to }]. */
export function readFieldDefs(data) {
  return ((data && data.fields) || []).filter((f) => f && f.id).map((f) => {
    const cfg = f.type_config || {};
    const options = (cfg.options || []).map((o) => ({ id: String(o.id), name: text(String(o.name || o.label || '').trim(), 120) })).filter((o) => o.name);
    return { id: String(f.id), name: text(String(f.name || '').trim(), 120), type: String(f.type || ''), options, links_to: cfg.subcategory_id ? String(cfg.subcategory_id) : null };
  });
}

/**
 * Saves a list's fields and choices in core.lists (sql/044), so the forms keep
 * them all once the list lives in MKC Core. An empty answer never replaces what
 * is saved. Returns how many fields.
 */
export async function saveListFields(listRow, { db = DB, env = process.env, wait } = {}) {
  const defs = readFieldDefs(await cu(`/list/${encodeURIComponent(listRow.clickup_list_id)}/field`, { env, ...(wait ? { wait } : {}) }));
  if (defs.length) {
    try { await db.patch('core', 'lists', `id=eq.${listRow.id}`, { fields: defs }); } catch (e) { if (!notApplied(e)) throw e; return 0; }
  }
  return defs.length;
}

const HOUR = 3600e3;
/** Leads that have just come in and are spam go to the Trash. One a person has brought back is left alone. */
async function screenNew(rows, existing, listRow, db) {
  if (listRow.kind !== 'crm_leads') return rows;
  const fresh = rows.filter((r) => !r.trashed_at && !r.parent_clickup_id && Date.now() - Date.parse(r.clickup_created_at || 0) < (existing.has(r.clickup_id) ? HOUR : 48 * HOUR));
  if (!fresh.length) return rows;
  const seen = await decided(fresh.map((r) => r.id), db);
  const out = new Set();
  for (const r of fresh.filter((x) => !seen.has(x.id))) {
    const spam = await screenLead(leadFacts(r), listRow.id, db);
    if (!spam) continue;
    await trashRecord(null, r, listRow, { reason: 'spam', caught: true, why: spam.why }, db);
    out.add(r.id);
  }
  return rows.map((r) => (out.has(r.id) ? { ...r, gone: true } : r));
}

/** Upserts tasks of one list. Returns the saved rows. */
async function upsertTasks(allTasks, listRow, people, db) {
  if (!allTasks.length) return [];
  const erased = await erasedRefs(allTasks.map((t) => String(t.id)), db);
  const tasks = allTasks.filter((t) => !erased.has(String(t.id)));
  const ids = tasks.map((t) => String(t.id));
  const existing = new Map();
  const cols = 'select=id,clickup_id,made_in,clickup_updated_at,comments_stale';
  for (const part of chunk(ids, 100)) {
    let have;
    try { have = await db.select('core', 'tasks', `${cols},trashed_at&clickup_id=${inList(part)}`); } catch (e) {
      if (!notApplied(e)) throw e;
      have = await db.select('core', 'tasks', `${cols}&clickup_id=${inList(part)}`);
    }
    for (const r of have || []) existing.set(r.clickup_id, r);
  }
  const now = new Date().toISOString();
  // (A record made here is never written over, whatever id ClickUp sends.)
  const rows = tasks.filter((t) => !madeHere(existing.get(String(t.id)))).map((t) => {
    const row = taskRow(t, listRow.id, people, now);
    const old = existing.get(row.clickup_id);
    row.comments_stale = !old || old.comments_stale === true || old.clickup_updated_at !== row.clickup_updated_at;
    // In the Trash here: it stays there, whatever ClickUp shows.
    if (old && old.trashed_at) row.gone = true;
    return row;
  });
  const saved = [];
  for (const part of chunk(rows, 100)) saved.push(...(await db.insert('core', 'tasks', part, { onConflict: 'clickup_id' }) || []));
  // Changes made in MKC Core that ClickUp doesn't have yet stay on top (sql/010).
  return await screenNew(await overlayPending(saved, db), existing, listRow, db);
}

/** Replaces the links of the given tasks. */
async function replaceLinks(pairs, db) {
  const ids = pairs.map((p) => p.row.id);
  for (const part of chunk(ids, 100)) await db.remove('core', 'task_links', `from_task_id=${inList(part)}`);
  const rows = pairs.flatMap((p) => linksOf(p.task).map((l) => ({ from_task_id: p.row.id, ...l })));
  for (const part of chunk(rows, 200)) await db.insert('core', 'task_links', part, { onConflict: 'from_task_id,to_clickup_id,field_name' });
  return rows.length;
}

/** Fetches and saves every comment on one task. Returns how many, and how many were activity lines. */
export async function refreshComments(taskRow, { db = DB, env = process.env, latestOnly = false } = {}) {
  if (madeHere(taskRow)) return { comments: 0, logs: 0, complete: true };
  const opts = { env };
  const { comments, complete } = latestOnly
    ? await allComments(taskRow.clickup_id, opts, 1)
    : await allComments(taskRow.clickup_id, opts);
  const now = new Date().toISOString();
  const rows = comments.filter((c) => c && c.id).map((c) => commentRow(c, taskRow.id, now));
  for (const part of chunk(rows, 100)) await db.insert('core', 'task_comments', part, { onConflict: 'clickup_comment_id' });
  if (complete && !latestOnly) {
    // A comment deleted in ClickUp goes here too.
    const keep = new Set(rows.map((r) => r.clickup_comment_id));
    const have = await db.select('core', 'task_comments', `select=clickup_comment_id&task_id=eq.${taskRow.id}`) || [];
    // Notes saved in MKC Core that ClickUp hasn't had yet ("core:…") stay.
    const drop = have.map((r) => r.clickup_comment_id).filter((id) => !keep.has(id) && !String(id).startsWith('core:'));
    for (const part of chunk(drop, 100)) await db.remove('core', 'task_comments', `clickup_comment_id=${inList(part)}`);
  }
  if (!latestOnly) await db.patch('core', 'tasks', `id=eq.${taskRow.id}`, { comments_stale: !complete, comments_synced_at: now });
  return { comments: rows.length, logs: rows.filter((r) => r.is_log).length, complete };
}

/**
 * Copies comments for tasks whose comments changed (or were never copied, or
 * not checked for a week), most recently changed first, until `budget` tasks
 * or `deadline`. `lists` keeps it to those lists; `skipLists` leaves lists out
 * (ones that live in MKC Core). Used by the nightly pass, the daily catch-up
 * (lib/daily.js) and before a list leaves ClickUp (lib/leave-clickup.js).
 * Returns { commentTasks, commentTasksLeft, comments, logs, rateLimited }.
 */
export async function commentPass({ db = DB, env = process.env, deadline = Date.now() + 120_000, budget = null, lists = null, skipLists = [] } = {}) {
  const cfg = mirrorConfig(env);
  const max = budget === null ? cfg.commentBudget : budget;
  // A timestamp holds reserved characters (: and .), so PostgREST wants it quoted inside or=().
  const weekAgo = new Date(Date.now() - WEEK).toISOString();
  const where = lists ? `&list_id=in.(${lists.join(',')})` : skipLists.length ? `&list_id=not.in.(${skipLists.join(',')})` : '';
  // (A record made in MKC Core has no comments in ClickUp to fetch.)
  const due = lists && !lists.length ? [] : await db.select('core', 'tasks',
    `select=id,clickup_id,made_in&gone=eq.false&made_in=eq.clickup${where}&or=(comments_stale.eq.true,comments_synced_at.is.null,comments_synced_at.lt."${weekAgo}")&order=clickup_updated_at.desc&limit=1000`) || [];
  const out = { commentTasks: 0, commentTasksLeft: 0, comments: 0, logs: 0, rateLimited: false };
  for (const t of due) {
    if (out.commentTasks >= max || Date.now() > deadline) break;
    if (out.commentTasks && cfg.paceMs) await new Promise((res) => setTimeout(res, cfg.paceMs));
    try {
      const r = await refreshComments(t, { db, env });
      out.comments += r.comments;
      out.logs += r.logs;
    } catch (e) {
      // ClickUp busy: stop here; the rest wait for the next pass.
      if (e.status === 429) { out.rateLimited = true; break; }
      throw e;
    }
    out.commentTasks++;
  }
  out.commentTasksLeft = due.length - out.commentTasks;
  return out;
}

/* ---------- the full pass ---------- */

/**
 * Copies every list in. `deadline` (ms since epoch) bounds the comment
 * fetching, so a nightly run never outlives its function.
 */
export async function runMirror({ db = DB, env = process.env, kind = 'full', deadline = Date.now() + 240_000 } = {}) {
  const cfg = mirrorConfig(env);
  // Patient with ClickUp's rate limit: a busy minute just before (the client sync, queued changes) waits it out.
  const opts = { env, wait: 65 };
  const [run] = await db.insert('core', 'mirror_runs', [{ kind, status: 'running' }]) || [{}];
  const counts = { lists: 0, tasks: 0, gone: 0, links: 0, commentTasks: 0, comments: 0, logs: 0, commentTasksLeft: 0, missingLists: [] };
  try {
    const { rows: found, missing } = await discoverLists(cfg, opts);
    counts.missingLists = missing;
    // Lists that live in MKC Core now: not copied again, not renamed, never switched off.
    const kept = await coreHomeLists(db);
    const keptIds = new Set(kept.map((l) => String(l.clickup_list_id)));
    counts.keptLists = kept.length;
    const lists = await upsertListRows(found.filter((r) => !keptIds.has(String(r.clickup_list_id))), db);
    counts.lists = lists.size;
    // Lists we copied before that ClickUp no longer has (or no longer holds in the folder).
    const known = await db.select('core', 'lists', 'select=id,clickup_list_id&active=eq.true') || [];
    for (const l of known.filter((k) => !lists.has(String(k.clickup_list_id)) && !missing.includes(String(k.clickup_list_id)) && !keptIds.has(String(k.clickup_list_id)))) {
      await db.patch('core', 'lists', `id=eq.${l.id}`, { active: false });
    }
    const people = await peopleByEmail(db);
    for (const listRow of lists.values()) {
      if (/^crm_/.test(listRow.kind)) {
        try { await saveListFields(listRow, { db, env, wait: 65 }); } catch (e) { if (e.status === 429) throw e; console.error('MKC Core: list fields not saved', listRow.kind, e && e.message); }
      }
      const tasks = await listAllTasks(listRow.clickup_list_id, opts);
      const saved = await upsertTasks(tasks, listRow, people, db);
      counts.tasks += saved.length;
      const byCu = new Map(tasks.map((t) => [String(t.id), t]));
      counts.links += await replaceLinks(saved.map((row) => ({ row, task: byCu.get(row.clickup_id) })).filter((p) => p.task), db);
      // Tasks this list used to hold that ClickUp no longer shows here.
      const seen = new Set(saved.map((r) => r.clickup_id));
      const before = await db.select('core', 'tasks', `select=id,clickup_id,made_in&list_id=eq.${listRow.id}&gone=eq.false`) || [];
      // Records made in MKC Core (lib/sales-new.js) were never in ClickUp: never gone for that.
      for (const t of before.filter((b) => !seen.has(b.clickup_id) && !madeHere(b))) {
        await db.patch('core', 'tasks', `id=eq.${t.id}`, { gone: true });
        counts.gone++;
      }
    }
    // Comments: tasks that changed, then any not checked for a week.
    const c = await commentPass({ db, env, deadline, skipLists: kept.map((l) => l.id) });
    counts.comments += c.comments;
    counts.logs += c.logs;
    if (c.rateLimited) counts.rateLimited = true;
    counts.commentTasks = c.commentTasks;
    counts.commentTasksLeft = c.commentTasksLeft;
    const status = missing.length || counts.commentTasksLeft ? 'partial' : 'ok';
    if (run.id) await db.patch('core', 'mirror_runs', `id=eq.${run.id}`, { status, counts, finished_at: new Date().toISOString() });
    return { runId: run.id || null, status, counts };
  } catch (e) {
    if (run.id) await db.patch('core', 'mirror_runs', `id=eq.${run.id}`, { status: 'failed', counts, error: String(e.message || e).slice(0, 500), finished_at: new Date().toISOString() });
    throw e;
  }
}

/* ---------- one task, now ---------- */

/** Marks a task gone (deleted in ClickUp or moved out of the copied lists). Never one made in MKC Core. */
export async function markGone(clickupId, db = DB) {
  if (!okClickUpId(clickupId)) return 0;
  const rows = await db.patch('core', 'tasks', `clickup_id=eq.${encodeURIComponent(clickupId)}&made_in=eq.clickup`, { gone: true }) || [];
  return rows.length;
}

/** A lead that came in from ClickUp minutes ago, though Leads lives here: a form fills its fields in after making it.
 *  Not once someone has changed it here. */
async function stillArriving(clickupId, db) {
  const [row] = await db.select('core', 'tasks', `select=id,list_id,clickup_created_at&clickup_id=eq.${encodeURIComponent(clickupId)}`) || [];
  if (!row || Date.now() - Date.parse(row.clickup_created_at || 0) > 15 * 60000) return false;
  const [l] = await db.select('core', 'lists', `select=*&id=eq.${row.list_id}`) || [];
  if (!l || l.kind !== 'crm_leads' || l.home !== 'core') return false;
  return !(await db.select('core', 'outbox', `select=id&task_id=eq.${row.id}&limit=1`) || []).length;
}

/**
 * Copies one task from ClickUp now (and, with withComments, its comments).
 * A task in a new list of the office folder brings that list in too.
 * Returns { row } when it is copied, { gone: true } when ClickUp no longer
 * has it or it sits outside the copied lists, and { kept: true } when its
 * list lives in MKC Core (the edit is logged as a stray instead). `force`
 * copies it anyway: a super admin bringing in a stray.
 */
export async function mirrorTask(clickupId, { db = DB, env = process.env, withComments = false, force = false, event = '' } = {}) {
  if (!okClickUpId(clickupId)) return { gone: true };
  // Made in MKC Core: ClickUp is never asked about it, even when a super admin forces a copy.
  const [here] = await db.select('core', 'tasks', `select=made_in&clickup_id=eq.${encodeURIComponent(clickupId)}`) || [];
  if (madeHere(here)) return { kept: true };
  const arriving = !force && await stillArriving(clickupId, db);
  if (!force && !arriving && await coreKeeps(clickupId, event || 'taskUpdated', db)) return { kept: true };
  const cfg = mirrorConfig(env);
  const opts = { env };
  let t;
  try {
    t = await cu(`/task/${encodeURIComponent(clickupId)}?include_markdown_description=true`, opts);
  } catch (e) {
    if (e.status === 404 || e.status === 401 || (e.status === 400 && /ITEM_0\d\d|OAUTH_0\d\d/.test(String(e.body || '')))) {
      await markGone(clickupId, db);
      return { gone: true };
    }
    throw e;
  }
  const listId = String((t && t.list && t.list.id) || '');
  // select=* so the list's home comes along once sql/015 is applied.
  let [listRow] = listId ? await db.select('core', 'lists', `select=*&clickup_list_id=eq.${encodeURIComponent(listId)}&active=eq.true`) || [] : [];
  // A lead a form still makes in ClickUp comes in like any other, so none is lost while the last forms are moved over.
  if (listRow && listRow.home === 'core' && !force && !(listRow.kind === 'crm_leads' && (arriving || !(await db.select('core', 'tasks', `select=id&clickup_id=eq.${encodeURIComponent(clickupId)}`) || []).length))) {
    // Made or moved into a list that lives in MKC Core: logged, not copied.
    await recordStray({ listId: listRow.id, clickupId, event: event || 'taskCreated' }, db);
    return { kept: true };
  }
  if (!listRow && t.folder && String(t.folder.id) === cfg.officeFolder) {
    const l = await cu(`/list/${encodeURIComponent(listId)}`, opts);
    const { kind, staffCode } = classifyOfficeList(l.name);
    listRow = (await upsertListRows([listMeta(l, kind, staffCode)], db)).get(listId);
  }
  if (!listRow) {
    await markGone(clickupId, db);
    return { gone: true };
  }
  const [saved] = await upsertTasks([t], listRow, await peopleByEmail(db), db);
  if (!saved) return { gone: true }; // deleted forever in MKC Core
  await replaceLinks([{ row: saved, task: t }], db);
  if (withComments) await refreshComments(saved, { db, env });
  return { row: saved, list: listRow };
}

/* ---------- webhooks ---------- */

/** Where ClickUp sends changes: this project's own address + /api/core-hook. */
export const hookEndpoint = (env = process.env) => (env.SITE_URL ? `${String(env.SITE_URL).replace(/\/+$/, '')}/api/core-hook` : '');

export const WEBHOOK_EVENTS = [
  'taskCreated', 'taskUpdated', 'taskDeleted', 'taskPriorityUpdated', 'taskStatusUpdated',
  'taskAssigneeUpdated', 'taskDueDateUpdated', 'taskTagUpdated', 'taskMoved',
  'taskCommentPosted', 'taskCommentUpdated'
];

export async function getState(key, db = DB) {
  const [row] = await db.select('core', 'mirror_state', `select=key,value&key=eq.${encodeURIComponent(key)}`) || [];
  return (row && row.value) || {};
}

export async function setState(key, value, db = DB) {
  await db.insert('core', 'mirror_state', [{ key, value }], { onConflict: 'key' });
}

/** True when the body was signed with one of the secrets (ClickUp's X-Signature: hex HMAC-SHA256). */
export function verifySignature(raw, signature, secrets) {
  const sig = Buffer.from(String(signature || '').trim().toLowerCase());
  if (!sig.length) return false;
  return secrets.some((secret) => {
    const want = Buffer.from(createHmac('sha256', String(secret)).update(raw).digest('hex'));
    return want.length === sig.length && timingSafeEqual(want, sig);
  });
}

/**
 * Makes sure ClickUp sends events for each copied list and the office
 * folder to `endpoint`. Keeps our healthy webhooks, replaces failing or
 * missing ones, and saves their signing secrets. Returns a summary without
 * secrets.
 */
export async function registerWebhooks({ endpoint, db = DB, env = process.env } = {}) {
  if (!/^https:\/\//.test(String(endpoint || ''))) throw Object.assign(new Error('The webhook address must start with https://.'), { status: 400 });
  const cfg = mirrorConfig(env);
  const opts = { env };
  const scopes = [
    ...Object.entries(cfg.crmLists).map(([name, id]) => ({ name, list_id: id })),
    { name: 'office_folder', folder_id: cfg.officeFolder }
  ];
  const state = await getState('webhooks', db);
  const saved = Array.isArray(state.hooks) ? state.hooks : [];
  const live = ((await cu(`/team/${encodeURIComponent(cfg.workspace)}/webhook`, opts)) || {}).webhooks || [];
  const liveById = new Map(live.map((w) => [String(w.id), w]));
  const hooks = [];
  const summary = [];
  for (const scope of scopes) {
    const mine = saved.find((h) => h.name === scope.name);
    const there = mine && liveById.get(String(mine.id));
    const healthy = there && there.endpoint === endpoint && (!there.health || there.health.status === 'active');
    if (healthy) {
      hooks.push(mine);
      summary.push({ scope: scope.name, id: mine.id, status: 'kept' });
      continue;
    }
    if (there) {
      try { await cu(`/webhook/${encodeURIComponent(there.id)}`, { ...opts, method: 'DELETE' }); } catch (e) { if (e.status !== 404) throw e; }
    }
    // ClickUp takes these ids as numbers.
    const { name, ...ids } = scope;
    const where = Object.fromEntries(Object.entries(ids).map(([k, v]) => [k, /^\d+$/.test(String(v)) ? Number(v) : v]));
    const made = await cu(`/team/${encodeURIComponent(cfg.workspace)}/webhook`, { ...opts, method: 'POST', body: { endpoint, events: WEBHOOK_EVENTS, ...where } });
    const hook = (made && made.webhook) || made || {};
    if (!hook.id || !hook.secret) throw new Error('ClickUp did not return the new webhook.');
    hooks.push({ name, id: String(hook.id), secret: String(hook.secret) });
    summary.push({ scope: name, id: String(hook.id), status: there ? 'replaced' : 'created' });
  }
  await setState('webhooks', { endpoint, hooks, checked_at: new Date().toISOString() }, db);
  return { endpoint, hooks: summary };
}
