import { randomUUID } from 'node:crypto';
import { select, insert, patch, remove } from './core.js';
import { cu, clickupAvailable } from './clickup.js';
import { mirrorTask } from './mirror.js';
import { nyMidnight, NEXT_ACTION } from './local-change.js';
import { livesInCore, madeHere } from './list-home.js';

/* Sending MKC Core's Sales changes on to ClickUp (sql/010_core_sales_first.sql).
 *
 * A change is saved in MKC Core first (lib/sales.js) and queued in
 * core.outbox. flush() sends what is waiting, oldest first and in order for
 * each record, then copies the record back from ClickUp so both agree.
 *
 *   ClickUp busy, down or token refused → tried again later, waiting longer
 *     each time (1, 2, 4 … minutes, at most 6 hours), up to MAX_TRIES.
 *   ClickUp refuses the change itself (a status it doesn't have, a deleted
 *     record) → failed at once; the record shows it, and the next copy shows
 *     what ClickUp holds.
 *
 * flush() runs straight after each Sales change, and in the nightly pass
 * and the Admin Console's "Copy now" (api/sync.js, api/core-sync.js).
 *
 * A change to a record whose list lives in MKC Core (sql/015) is saved as
 * 'kept': it is never sent. Moving the list back to ClickUp turns its kept
 * changes into pending ones (lib/leave-clickup.js), and flush() sends them.
 *
 * Every function takes an optional db ({ select, insert, patch, remove }) so tests can pass a fake.
 */

const DB = { select, insert, patch, remove };
export const MAX_TRIES = 10;
const PRIORITY_CODE = { urgent: 1, high: 2, normal: 3, low: 4 };
const missingTable = (e) => e && (e.status === 404 || /PGRST205|42P01|does not exist/.test(String(e.body || e.message || '')));

let ready = null;
/** Whether sql/010 is applied, so changes can be saved in Core first. A "no" is asked again after a minute. */
export async function outboxReady(db = DB) {
  if (ready && (ready.value || Date.now() - ready.at < 60_000)) return ready.value;
  try {
    await db.select('core', 'outbox', 'select=id&limit=1');
    ready = { value: true, at: Date.now() };
  } catch (e) {
    if (!missingTable(e)) throw e;
    ready = { value: false, at: Date.now() };
  }
  return ready.value;
}
/** For tests. */
export function forgetReady() { ready = null; }

/** Queues a change: { task, change, payload, personId }. Kept, not queued, when the task's list lives in MKC Core or it was made here. */
export async function queue({ task, change, payload, personId = null }, db = DB) {
  const kept = madeHere(task) || await livesInCore(task.list_id, db);
  const [row] = await db.insert('core', 'outbox', [{
    id: randomUUID(), task_id: task.id, change, payload, state: kept ? 'kept' : 'pending', tries: 0, last_error: null,
    next_try_at: new Date().toISOString(), actor_person_id: personId, created_at: new Date().toISOString(), sent_at: null
  }]) || [];
  return row;
}

/** The placeholder id of a note saved in Core before ClickUp has it. */
export const localCommentId = () => `core:${randomUUID()}`;

/** Sends one queued change to ClickUp. Throws ClickUp's error. */
async function send(entry, task, list, db, env) {
  const id = encodeURIComponent(task.clickup_id);
  const opts = { env };
  const p = entry.payload || {};
  const value = p.value || '';
  if (entry.change === 'status') {
    await cu(`/task/${id}`, { ...opts, method: 'PUT', body: { status: value } });
  } else if (entry.change === 'priority') {
    await cu(`/task/${id}`, { ...opts, method: 'PUT', body: { priority: PRIORITY_CODE[value] || null } });
  } else if (entry.change === 'due') {
    await cu(`/task/${id}`, { ...opts, method: 'PUT', body: value ? { due_date: Date.parse(`${value}T17:00:00Z`), due_date_time: false } : { due_date: null } });
  } else if (entry.change === 'next_action') {
    // The field's id comes from the list, since an empty field isn't in the copy.
    const fields = ((await cu(`/list/${encodeURIComponent(list.clickup_list_id)}/field`, opts)) || {}).fields || [];
    const f = fields.find((x) => NEXT_ACTION.test(String(x.name || '').trim()) && x.type === 'date');
    if (!f) throw Object.assign(new Error(`${list.name} has no Next Action Date field.`), { status: 400, refused: true });
    const ms = value ? nyMidnight(value) : null;
    await cu(`/task/${id}/field/${encodeURIComponent(f.id)}`, value ? { ...opts, method: 'POST', body: { value: ms, value_options: { time: false } } } : { ...opts, method: 'DELETE' });
  } else if (entry.change === 'name') {
    await cu(`/task/${id}`, { ...opts, method: 'PUT', body: { name: String(value) } });
  } else if (entry.change === 'description') {
    await cu(`/task/${id}`, { ...opts, method: 'PUT', body: { description: String(p.value || '') } });
  } else if (entry.change === 'field') {
    // ClickUp wants a dropdown's or a label's choice id: read them off the list now.
    const fields = ((await cu(`/list/${encodeURIComponent(list.clickup_list_id)}/field`, opts)) || {}).fields || [];
    const f = fields.find((x) => String(x.id) === String(p.field_id));
    if (!f) throw Object.assign(new Error(`${list.name} has no ${p.name || 'such'} field any more.`), { status: 400, refused: true });
    const v = p.value;
    if (['list_relationship', 'relationship'].includes(f.type) && (Array.isArray(p.add) || Array.isArray(p.rem))) {
      // A link (lib/sales-link.js): ClickUp takes the difference, and shows it on both records.
      // It can't hold a link to a record it has never had, so it isn't asked to.
      const others = [...(p.add || []), ...(p.rem || [])].map(String);
      const ours = others.length ? await db.select('core', 'tasks', `select=clickup_id&made_in=eq.core&clickup_id=in.(${others.map((x) => encodeURIComponent(`"${x}"`)).join(',')})`) || [] : [];
      if (ours.length) throw Object.assign(new Error('The other record was made in MKC Core, so ClickUp can’t hold a link to it. They can be linked once this list lives in MKC Core too.'), { status: 400, refused: true });
      await cu(`/task/${id}/field/${encodeURIComponent(f.id)}`, { ...opts, method: 'POST', body: { value: { add: p.add || [], rem: p.rem || [] } } });
    } else if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) {
      await cu(`/task/${id}/field/${encodeURIComponent(f.id)}`, { ...opts, method: 'DELETE' });
    } else {
      await cu(`/task/${id}/field/${encodeURIComponent(f.id)}`, { ...opts, method: 'POST', body: clickUpValue(f, v) });
    }
  } else if (entry.change === 'note') {
    const posted = await cu(`/task/${id}/comment`, { ...opts, method: 'POST', body: { comment_text: String(p.text || ''), notify_all: false } });
    const real = String((posted && (posted.id || posted.hist_id)) || '');
    const local = String(p.comment_id || '');
    if (real && local.startsWith('core:')) {
      // ClickUp has the note now, so nothing below may make it send again.
      // The copy may already hold ClickUp's version (a webhook got there first).
      const where = `clickup_comment_id=eq.${encodeURIComponent(local)}`;
      try {
        const [have] = await db.select('core', 'task_comments', `select=id&clickup_comment_id=eq.${encodeURIComponent(real)}`) || [];
        if (have) await db.remove('core', 'task_comments', where);
        else await db.patch('core', 'task_comments', where, { clickup_comment_id: real, synced_at: new Date().toISOString() });
      } catch (e) {
        try { await db.remove('core', 'task_comments', where); } catch { /* the next full copy tidies it */ }
      }
    }
  } else {
    throw Object.assign(new Error('Unknown change.'), { status: 400, refused: true });
  }
}

/** A field's value as ClickUp takes it, from the value MKC Core shows: choices by name become ClickUp's ids. */
export function clickUpValue(f, v) {
  const opts = ((f.type_config || {}).options || []);
  const idOf = (name) => {
    const o = opts.find((x) => String(x.name || x.label || '').toLowerCase() === String(name).toLowerCase());
    if (!o) throw Object.assign(new Error(`“${name}” isn’t a choice for ${f.name} in ClickUp.`), { status: 400, refused: true });
    return String(o.id);
  };
  if (f.type === 'drop_down') return { value: idOf(v) };
  if (f.type === 'labels') return { value: (Array.isArray(v) ? v : [v]).map(idOf) };
  if (f.type === 'date') return { value: Number(v), value_options: { time: false } };
  if (f.type === 'number' || f.type === 'currency') return { value: Number(v) };
  return { value: String(v) };
}

/** Whether ClickUp's error means "try again later" rather than "no". */
const passing = (e) => !e || !e.status || e.status === 429 || e.status === 401 || e.status >= 500;
const readable = (e) => {
  if (e && e.refused) return String(e.message).slice(0, 300);
  if (e && e.status === 429) return 'ClickUp was busy.';
  if (e && e.status === 401) return 'ClickUp rejected MKC Core’s token.';
  if (e && e.status >= 500) return 'ClickUp had a problem.';
  if (e && e.status === 404) return 'ClickUp no longer has this record.';
  if (e && e.status) return `ClickUp refused the change (${e.status}).`;
  return 'MKC Core couldn’t reach ClickUp.';
};
const backoff = (tries) => Math.min(6 * 3600_000, 60_000 * 2 ** Math.max(0, tries - 1));

/**
 * Sends waiting changes: those of one record (taskId), or the oldest due
 * ones overall. Stops at `limit` changes or `deadline`. Returns counts.
 */
export async function flush({ db = DB, env = process.env, taskId = null, limit = 20, deadline = Date.now() + 20_000, now = () => Date.now() } = {}) {
  const out = { sent: 0, waiting: 0, failed: 0 };
  if (!clickupAvailable(env) || !(await outboxReady(db))) return out;
  const filter = taskId ? `task_id=eq.${taskId}` : `next_try_at=lte.${encodeURIComponent(new Date(now()).toISOString())}`;
  const due = await db.select('core', 'outbox', `select=*&state=eq.pending&${filter}&order=created_at.asc&limit=${Math.max(1, Math.min(200, limit))}`) || [];
  const blocked = new Set();
  const touched = new Map();
  // Keep each record's changes in order: a change goes only when it is the
  // oldest one still waiting for its record, so one that must wait (even one
  // not due in this pass) holds the later ones back.
  const ids = [...new Set(due.map((e) => e.task_id))];
  const line = new Map(ids.map((id) => [id, []]));
  if (ids.length) {
    const waiting = await db.select('core', 'outbox', `select=id,task_id&state=eq.pending&task_id=in.(${ids.join(',')})&order=created_at.asc`) || [];
    for (const w of waiting) if (line.has(w.task_id)) line.get(w.task_id).push(w.id);
  }
  for (const entry of due) {
    if (Date.now() > deadline) break;
    const ahead = line.get(entry.task_id) || [];
    if (blocked.has(entry.task_id) || (ahead.length && ahead[0] !== entry.id)) { out.waiting++; blocked.add(entry.task_id); continue; }
    const [task] = await db.select('core', 'tasks', `select=id,clickup_id,list_id,made_in&id=eq.${entry.task_id}`) || [];
    // select=* so the list's home comes along once sql/015 is applied.
    const [list] = task ? await db.select('core', 'lists', `select=*&id=eq.${task.list_id}`) || [] : [];
    if ((list && list.home === 'core') || madeHere(task)) {
      // The list moved to MKC Core after this was queued, or the record was made in MKC Core: keep it here.
      await db.patch('core', 'outbox', `id=eq.${entry.id}`, { state: 'kept' });
      ahead.shift();
      continue;
    }
    try {
      if (!task || !list) throw Object.assign(new Error('MKC Core no longer has this record.'), { status: 404, refused: true });
      await send(entry, task, list, db, env);
      await db.patch('core', 'outbox', `id=eq.${entry.id}`, { state: 'sent', sent_at: new Date(now()).toISOString(), tries: entry.tries + 1, last_error: null });
      out.sent++;
      ahead.shift();
      touched.set(task.id, task.clickup_id);
    } catch (e) {
      const tries = entry.tries + 1;
      const again = passing(e) && tries < MAX_TRIES;
      await db.patch('core', 'outbox', `id=eq.${entry.id}`, {
        state: again ? 'pending' : 'failed', tries, last_error: readable(e),
        next_try_at: new Date(now() + backoff(tries)).toISOString()
      });
      if (again) { out.waiting++; blocked.add(entry.task_id); } else { out.failed++; ahead.shift(); if (task) touched.set(task.id, task.clickup_id); }
      if (e && e.status === 429) break;
    }
  }
  // Copy each record back, so MKC Core shows exactly what ClickUp now holds
  // (with anything still waiting kept on top).
  for (const clickupId of touched.values()) {
    try { await mirrorTask(clickupId, { db, env }); } catch (e) { console.error('outbox: copy back failed', e && e.message); }
  }
  return out;
}

/** What one record still has waiting or refused, for its page. */
export async function recordQueue(taskId, db = DB) {
  if (!(await outboxReady(db))) return { core_first: false, waiting: 0, kept: 0, failed: [] };
  const rows = await db.select('core', 'outbox', `select=change,state,last_error,created_at,tries&task_id=eq.${taskId}&state=neq.sent&order=created_at.desc&limit=20`) || [];
  return {
    core_first: true,
    waiting: rows.filter((r) => r.state === 'pending').length,
    kept: rows.filter((r) => r.state === 'kept').length,
    failed: rows.filter((r) => r.state === 'failed').map((r) => ({ change: r.change, error: r.last_error || '', at: r.created_at }))
  };
}

/** How the whole queue stands, for the Admin Console. */
export async function queueSummary(db = DB) {
  if (!(await outboxReady(db))) return { ready: false, waiting: 0, failed: 0, kept: 0 };
  const rows = await db.select('core', 'outbox', 'select=state&state=neq.sent&limit=5000') || [];
  const count = (st) => rows.filter((r) => r.state === st).length;
  return { ready: true, waiting: count('pending'), failed: count('failed'), kept: count('kept') };
}

/* ---------- refused changes, for the Admin Console ---------- */

const KEY_OF_KIND = { crm_leads: 'leads', crm_pipeline: 'pipeline', crm_contacts: 'contacts', crm_accounts: 'companies', crm_tasks: 'crm-tasks' };

/** The changes ClickUp refused, newest first, each with its record: [{ id, change, label, error, at, tries, record }]. */
export async function refusedList(db = DB, limit = 50) {
  if (!(await outboxReady(db))) return [];
  const rows = await db.select('core', 'outbox', `select=id,task_id,change,payload,last_error,created_at,tries&state=eq.failed&order=created_at.desc&limit=${limit}`) || [];
  if (!rows.length) return [];
  const tasks = await db.select('core', 'tasks', `select=id,clickup_id,name,list_id&id=in.(${[...new Set(rows.map((r) => r.task_id))].join(',')})`) || [];
  const lists = tasks.length ? await db.select('core', 'lists', `select=id,kind,name&id=in.(${[...new Set(tasks.map((t) => t.list_id))].join(',')})`) || [] : [];
  return rows.map((r) => {
    const t = tasks.find((x) => x.id === r.task_id);
    const l = t && lists.find((x) => x.id === t.list_id);
    const p = r.payload || {};
    return {
      id: r.id, change: r.change, label: r.change === 'field' ? p.name || 'A field' : null, error: r.last_error || '', at: r.created_at, tries: r.tries,
      record: t ? { id: t.clickup_id, name: t.name, list: l ? l.name : '', key: l ? KEY_OF_KIND[l.kind] || null : null } : null
    };
  });
}

async function failedEntry(id, db) {
  const [e] = /^[0-9a-f-]{36}$/i.test(String(id || '')) ? await db.select('core', 'outbox', `select=*&id=eq.${id}`) || [] : [];
  if (!e || e.state !== 'failed') throw Object.assign(new Error('That change isn’t waiting on a decision any more.'), { status: 404 });
  return e;
}
const sameThing = (a, b) => a.change === b.change && (a.change !== 'field' || String((a.payload || {}).field_id) === String((b.payload || {}).field_id));

/**
 * Sends a refused change again, from the start. Not when a later change of the
 * same kind (the same field) to the record has been made since: sending this
 * one would undo it. Returns { state, error? }.
 */
export async function retryRefused(id, { db = DB, env = process.env } = {}) {
  const e = await failedEntry(id, db);
  if (e.change !== 'note') {
    const later = await db.select('core', 'outbox', `select=change,payload&task_id=eq.${e.task_id}&created_at=gt.${encodeURIComponent(e.created_at)}&state=neq.failed`) || [];
    if (later.some((x) => sameThing(x, e))) throw Object.assign(new Error('A later change to this record replaced it, so sending it now would undo that. Drop it instead.'), { status: 409 });
  }
  await db.patch('core', 'outbox', `id=eq.${e.id}`, { state: 'pending', tries: 0, last_error: null, next_try_at: new Date().toISOString() });
  try { await flush({ db, env, taskId: e.task_id, limit: 20, deadline: Date.now() + 15_000 }); } catch (err) { console.error('outbox retry: send failed', err && err.message); }
  const [now] = await db.select('core', 'outbox', `select=state,last_error&id=eq.${e.id}`) || [];
  return { state: now ? now.state : 'pending', error: now && now.state === 'failed' ? now.last_error || '' : undefined, entry: e };
}

/** Gives up on a refused change: ClickUp's version stands (MKC Core already shows it). Returns the entry. */
export async function dropRefused(id, { db = DB } = {}) {
  const e = await failedEntry(id, db);
  await db.remove('core', 'outbox', `id=eq.${e.id}`);
  return e;
}
