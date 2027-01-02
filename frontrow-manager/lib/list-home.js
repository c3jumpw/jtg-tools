import { select, insert, patch } from './core.js';

/* MKC Core — where each copied list lives (sql/015_core_list_home.sql).
 *
 * A list copied from ClickUp lives in ClickUp (home 'clickup') until a super
 * admin moves it to MKC Core (home 'core', lib/leave-clickup.js). From then
 * on the copy (lib/mirror.js) leaves it alone, the Sales queue (lib/outbox.js)
 * keeps its changes instead of sending them, and anything still edited in
 * ClickUp is logged here as a stray, for a person to bring in or dismiss.
 *
 * Before sql/015 there is no home column: every list lives in ClickUp, and
 * every function here answers as if nothing has moved.
 *
 * Every function takes an optional db ({ select, insert, patch }) so tests can pass a fake.
 */

const DB = { select, insert, patch };

/**
 * Whether a CRM record was made in MKC Core, from the record itself (core.tasks.made_in, sql/064).
 * Such a record is never sent to ClickUp, asked about there or marked gone by the copy. An MKC ID
 * looks like ClickUp's, so nothing may go by how an id looks.
 */
export const madeHere = (row) => Boolean(row && row.made_in === 'core');

/** Whether something could be a record's id at all, so it's safe to look up: an MKC ID, or the long
 *  "core:…" one that records made here had before sql/064. Says nothing about where it was made. */
export const okRecordId = (id) => /^(core:[0-9a-f]{32}|[a-z0-9_-]{4,32})$/i.test(String(id || ''));

/** A CRM record that's there (not in the Trash or gone), by its MKC ID or by the long id it had before sql/064. Null when it isn't. */
export async function recordRow(id, db = DB) {
  for (const col of ['clickup_id', 'mkc_id']) {
    const [row] = await db.select('core', 'tasks', `select=*&${col}=eq.${encodeURIComponent(String(id))}&gone=eq.false`) || [];
    if (row) return row;
  }
  return null;
}

/** Whether an error means sql/015 isn't applied (a missing column or table). */
export const notApplied = (e) => Boolean(e && (e.status === 404 || e.status === 400) && /PGRST20[45]|42703|42P01|does not exist|column/i.test(String(e.body || e.message || '')));

/** Whether sql/015 is applied. */
export async function homeReady(db = DB) {
  try {
    await db.select('core', 'lists', 'select=home&limit=1');
    await db.select('core', 'clickup_strays', 'select=id&limit=1');
    return true;
  } catch (e) {
    if (notApplied(e)) return false;
    throw e;
  }
}

/** The lists that live in MKC Core: [{ id, clickup_list_id, name }]. [] before sql/015. */
export async function coreHomeLists(db = DB) {
  try {
    return await db.select('core', 'lists', 'select=id,clickup_list_id,name&home=eq.core') || [];
  } catch (e) {
    if (notApplied(e)) return [];
    throw e;
  }
}

/** Whether one list (by MKC Core id) lives in MKC Core. */
export async function livesInCore(listId, db = DB) {
  if (!listId) return false;
  try {
    const [l] = await db.select('core', 'lists', `select=home&id=eq.${listId}`) || [];
    return Boolean(l && l.home === 'core');
  } catch (e) {
    if (notApplied(e)) return false;
    throw e;
  }
}

/**
 * Logs a ClickUp edit to a list that lives in MKC Core. One open entry per
 * ClickUp task: a second edit before anyone looks only bumps its count.
 */
export async function recordStray({ listId, clickupId, taskId = null, event = '' }, db = DB) {
  const now = new Date().toISOString();
  try {
    const [open] = await db.select('core', 'clickup_strays', `select=id,times&clickup_task_id=eq.${encodeURIComponent(clickupId)}&resolved_at=is.null`) || [];
    if (open) {
      await db.patch('core', 'clickup_strays', `id=eq.${open.id}`, { times: (open.times || 1) + 1, last_seen_at: now, event: String(event).slice(0, 60) });
      return open.id;
    }
    const [row] = await db.insert('core', 'clickup_strays', [{
      list_id: listId, clickup_task_id: String(clickupId), task_id: taskId, event: String(event).slice(0, 60),
      times: 1, first_seen_at: now, last_seen_at: now
    }]) || [];
    return row ? row.id : null;
  } catch (e) {
    if (notApplied(e)) return null;
    throw e;
  }
}

/**
 * Whether MKC Core keeps this ClickUp task as it is, because its list lives
 * here now. When it does, the edit is logged as a stray and the caller
 * copies nothing.
 */
export async function coreKeeps(clickupId, event = '', db = DB) {
  const [task] = await db.select('core', 'tasks', `select=id,list_id,made_in&clickup_id=eq.${encodeURIComponent(clickupId)}`) || [];
  if (madeHere(task)) return true;
  if (!task || !(await livesInCore(task.list_id, db))) return false;
  await recordStray({ listId: task.list_id, clickupId, taskId: task.id, event }, db);
  return true;
}
