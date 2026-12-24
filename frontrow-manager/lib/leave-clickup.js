import { select, insert, patch, remove, json, UUID_RE } from './core.js';
import { clickupAvailable } from './clickup.js';
import { mirrorTask, commentPass, saveListFields } from './mirror.js';
import { flush } from './outbox.js';
import { homeReady, notApplied, isCoreRecord } from './list-home.js';

/* MKC Core — moving copied lists off ClickUp, one at a time (sql/015).
 *
 * ClickUp drops to its Free plan as an archive once the CRM and the Digital
 * Team lists leave it (build plan, Dec 14). A super admin moves each list
 * from Settings → MKC Core:
 *
 *   leaveList    only when nothing for the list still waits to reach ClickUp,
 *                so ClickUp's copy is complete at the moment it stops being
 *                current. From then on the copy leaves the list alone and
 *                changes made here are kept (lib/list-home.js, lib/outbox.js).
 *   leaveCrm     the CRM's five lists together, in one press: what waits is sent
 *                first, then each leaves, Accounts and Contacts one after the
 *                other so the client portals never see one without the other.
 *   rejoinList   the way back: kept changes become pending, so ClickUp catches
 *                up, and the list is copied from ClickUp again.
 *   strays       ClickUp edits to a list after it left (the old MKC CRM, a
 *                ClickUp form, ClickUp itself), logged instead of copied.
 *                bring: copy ClickUp's version in, with this list's kept
 *                changes still on top; dismiss: leave MKC Core as it is.
 *
 * Every change is in the audit log (tool 'core'). Super admins only: the
 * route checks that (api/core-sync.js). Every function takes an optional db
 * ({ select, insert, patch, remove }) so tests can pass a fake.
 */

const DB = { select, insert, patch, remove };
const notReady = () => json(409, { error: 'Moving lists off ClickUp switches on once migration 015 is applied.', code: 'not_ready' });
const clickupUrl = (id) => `https://app.clickup.com/t/${encodeURIComponent(id)}`;

async function audit(db, session, action, entityId, detail) {
  try {
    await db.insert('core', 'audit_log', [{ actor_person_id: session.personId || null, tool: 'core', action, entity: 'list', entity_id: entityId ? String(entityId) : null, detail: detail || {} }]);
  } catch (e) {
    console.error('core audit failed', action, e && e.message);
  }
}

async function listById(id, db) {
  if (!UUID_RE.test(String(id || ''))) throw json(400, { error: 'Choose a list.' });
  const [l] = await db.select('core', 'lists', `select=*&id=eq.${id}`) || [];
  if (!l) throw json(404, { error: 'That list isn’t in MKC Core.' });
  return l;
}

const taskIdsOf = async (listId, db) => (await db.select('core', 'tasks', `select=id&list_id=eq.${listId}&limit=10000`) || []).map((t) => t.id);

/** How many of a list's changes wait, failed or are kept: { pending, failed, kept }. */
async function queueOf(ids, db) {
  const out = { pending: 0, failed: 0, kept: 0 };
  if (!ids.length) return out;
  for (let i = 0; i < ids.length; i += 150) {
    let rows = [];
    try {
      rows = await db.select('core', 'outbox', `select=state&state=neq.sent&task_id=in.(${ids.slice(i, i + 150).join(',')})&limit=10000`) || [];
    } catch (e) {
      if (notApplied(e)) return out;
      throw e;
    }
    for (const r of rows) if (r.state in out) out[r.state]++;
  }
  return out;
}

/**
 * Every copied list with where it lives and whether it is ready to leave:
 * { ready, lists: [{ id, name, kind, staff_code, active, synced_at, home,
 *   left_clickup_at, left_by, records, waiting, failed, kept,
 *   last_clickup_change, strays }] }
 */
export async function listsReport(db = DB) {
  const ready = await homeReady(db);
  const lists = await db.select('core', 'lists', 'select=*&order=kind.asc,name.asc') || [];
  const tasks = await db.select('core', 'tasks', 'select=id,clickup_id,list_id,clickup_updated_at&gone=eq.false&limit=20000') || [];
  const byList = new Map();
  for (const t of tasks) {
    if (!byList.has(t.list_id)) byList.set(t.list_id, []);
    byList.get(t.list_id).push(t);
  }
  let outbox = [];
  try { outbox = await db.select('core', 'outbox', 'select=task_id,state&state=neq.sent&limit=10000') || []; } catch (e) { if (!notApplied(e)) throw e; }
  const listOfTask = new Map(tasks.map((t) => [t.id, t.list_id]));
  const strays = ready ? await db.select('core', 'clickup_strays', 'select=list_id&resolved_at=is.null&limit=5000') || [] : [];
  const leftBy = [...new Set(lists.map((l) => l.left_clickup_by).filter(Boolean))];
  const people = leftBy.length ? await db.select('core', 'people', `select=id,full_name,email&id=in.(${leftBy.join(',')})`) || [] : [];
  return {
    ready,
    lists: lists.map((l) => {
      const mine = byList.get(l.id) || [];
      const q = { pending: 0, failed: 0, kept: 0 };
      for (const e of outbox) if (listOfTask.get(e.task_id) === l.id && e.state in q) q[e.state]++;
      const fromClickUp = mine.filter((t) => !isCoreRecord(t.clickup_id));
      const last = fromClickUp.reduce((m, t) => (t.clickup_updated_at && (!m || t.clickup_updated_at > m) ? t.clickup_updated_at : m), null);
      const who = people.find((p) => p.id === l.left_clickup_by);
      return {
        id: l.id, name: l.name, kind: l.kind, staff_code: l.staff_code || null, active: l.active !== false, synced_at: l.synced_at || null,
        home: l.home === 'core' ? 'core' : 'clickup', left_clickup_at: l.left_clickup_at || null, left_by: who ? (who.full_name || who.email) : null,
        records: mine.length, made_here: mine.length - fromClickUp.length, waiting: q.pending, failed: q.failed, kept: q.kept,
        last_clickup_change: last, strays: strays.filter((s) => s.list_id === l.id).length
      };
    })
  };
}

/** Moves a list off ClickUp: it lives in MKC Core from now on. */
export async function leaveList(session, { list: id }, db = DB, env = process.env) {
  if (!(await homeReady(db))) throw notReady();
  const l = await listById(id, db);
  if (l.home === 'core') throw json(409, { error: `${l.name} already lives in MKC Core.`, code: 'already' });
  if (l.active === false) throw json(409, { error: `${l.name} is no longer in ClickUp’s copy, so there’s nothing to move.`, code: 'inactive' });
  const ids = await taskIdsOf(l.id, db);
  const q = await queueOf(ids, db);
  if (q.pending) {
    throw json(409, { error: `${q.pending} ${q.pending === 1 ? 'change' : 'changes'} to ${l.name} still ${q.pending === 1 ? 'waits' : 'wait'} to reach ClickUp. Copy now sends them; then move the list.`, code: 'waiting', waiting: q.pending });
  }
  // Once it lives here its ClickUp comments are no longer copied, so the ones not copied yet come in first.
  let comments = null;
  if (clickupAvailable(env)) {
    comments = await commentPass({ db, env, lists: [l.id], budget: 1000, deadline: Date.now() + 120_000 });
    if (comments.commentTasksLeft) {
      throw json(409, { error: `Comments on ${comments.commentTasksLeft} of ${l.name}’s records haven’t been copied yet${comments.rateLimited ? ' (ClickUp was busy)' : ''}. Try again in a minute; the list stays in ClickUp until then.`, code: 'comments', left: comments.commentTasksLeft });
    }
  }
  // The list's own fields and choices (sql/044): once it lives here, ClickUp isn't asked for them again.
  let fields = null;
  if (clickupAvailable(env) && /^crm_/.test(l.kind)) {
    try { fields = await saveListFields(l, { db, env, wait: 30 }); } catch (e) {
      console.error('leave: fields not saved', l.kind, e && e.message);
      // The nightly pass saved them before, or ClickUp has none to give: only a busy ClickUp and nothing saved is a reason to wait.
      if ((e.status === 429 || e.status >= 500) && !(Array.isArray(l.fields) && l.fields.length)) throw json(409, { error: `${l.name}’s fields couldn’t be read from ClickUp just now, so the list stays there. Try again in a minute.`, code: 'fields' });
    }
  }
  const at = new Date().toISOString();
  const [saved] = await db.patch('core', 'lists', `id=eq.${l.id}`, { home: 'core', left_clickup_at: at, left_clickup_by: session.personId || null }) || [];
  await audit(db, session, 'core.list_leave', l.id, { name: l.name, kind: l.kind, records: ids.length, failed: q.failed, comments_copied: comments ? comments.commentTasks : null, fields });
  return { done: true, list: { id: l.id, name: l.name, home: 'core', left_clickup_at: (saved && saved.left_clickup_at) || at }, records: ids.length };
}

const CRM_ORDER = ['crm_leads', 'crm_pipeline', 'crm_tasks', 'crm_contacts', 'crm_accounts'];

/**
 * Moves whatever is left of the CRM's five lists off ClickUp. Sends what waits
 * first; stops at the first list that can't move yet, saying why, with the ones
 * before it moved. Pressing it again carries on from there.
 */
export async function leaveCrm(session, db = DB, env = process.env) {
  if (!(await homeReady(db))) throw notReady();
  const lists = (await db.select('core', 'lists', 'select=*&active=eq.true') || []).filter((l) => CRM_ORDER.includes(l.kind));
  const left = lists.filter((l) => l.home !== 'core').sort((a, b) => CRM_ORDER.indexOf(a.kind) - CRM_ORDER.indexOf(b.kind));
  if (!left.length) return { done: true, moved: [], left: [] };
  if (clickupAvailable(env)) {
    try { await flush({ db, env, limit: 200, deadline: Date.now() + 45_000 }); } catch (e) { console.error('leave: queue not sent', e && e.message); }
  }
  const moved = [];
  for (const l of left) {
    try { await leaveList(session, { list: l.id }, db, env); moved.push(l.name); } catch (e) {
      if (!(e instanceof Response)) throw e;
      const said = await e.json().catch(() => ({}));
      return { done: false, moved, left: left.filter((x) => !moved.includes(x.name)).map((x) => x.name), why: said.error || `${l.name} couldn’t move just now.`, code: said.code || null };
    }
  }
  return { done: true, moved, left: [] };
}

/** Moves a list back to ClickUp: its kept changes are sent, and it is copied again. */
export async function rejoinList(session, { list: id }, db = DB) {
  if (!(await homeReady(db))) throw notReady();
  const l = await listById(id, db);
  if (l.home !== 'core') throw json(409, { error: `${l.name} already lives in ClickUp.`, code: 'already' });
  const ids = await taskIdsOf(l.id, db);
  const now = new Date().toISOString();
  let released = 0;
  for (let i = 0; i < ids.length; i += 150) {
    const rows = await db.patch('core', 'outbox', `state=eq.kept&task_id=in.(${ids.slice(i, i + 150).join(',')})`, { state: 'pending', next_try_at: now, tries: 0, last_error: null }) || [];
    released += rows.length;
  }
  await db.patch('core', 'lists', `id=eq.${l.id}`, { home: 'clickup', left_clickup_at: null, left_clickup_by: null });
  // Edits made in ClickUp meanwhile come in with the next copy, under the changes just released.
  const open = await db.patch('core', 'clickup_strays', `list_id=eq.${l.id}&resolved_at=is.null`, { resolved_at: now, resolved_by: session.personId || null, resolution: 'rejoined' }) || [];
  // Records made here while the list lived in MKC Core stay here only (lib/sales-new.js).
  const madeHere = (await db.select('core', 'tasks', `select=clickup_id&list_id=eq.${l.id}&gone=eq.false&limit=10000`) || []).filter((t) => isCoreRecord(t.clickup_id)).length;
  await audit(db, session, 'core.list_rejoin', l.id, { name: l.name, kind: l.kind, released, strays: open.length, made_here: madeHere });
  return { done: true, list: { id: l.id, name: l.name, home: 'clickup' }, released, strays: open.length, made_here: madeHere };
}

const EVENT_WORDS = {
  taskCreated: 'Made in ClickUp', taskUpdated: 'Changed in ClickUp', taskDeleted: 'Deleted in ClickUp', taskMoved: 'Moved in ClickUp',
  taskStatusUpdated: 'Status changed in ClickUp', taskDueDateUpdated: 'Due date changed in ClickUp', taskPriorityUpdated: 'Priority changed in ClickUp',
  taskAssigneeUpdated: 'Assignee changed in ClickUp', taskTagUpdated: 'Tags changed in ClickUp', taskCommentPosted: 'Comment added in ClickUp', taskCommentUpdated: 'Comment edited in ClickUp'
};

/** A list's ClickUp edits since it left: the open ones, then the last 20 handled. */
export async function straysOf({ list: id }, db = DB) {
  if (!(await homeReady(db))) throw notReady();
  const l = await listById(id, db);
  const rows = await db.select('core', 'clickup_strays', `select=*&list_id=eq.${l.id}&order=last_seen_at.desc&limit=200`) || [];
  const open = rows.filter((r) => !r.resolved_at);
  const done = rows.filter((r) => r.resolved_at).slice(0, 20);
  const taskIds = [...new Set([...open, ...done].map((r) => r.task_id).filter(Boolean))];
  const tasks = taskIds.length ? await db.select('core', 'tasks', `select=id,name&id=in.(${taskIds.join(',')})`) || [] : [];
  const shape = (r) => {
    const t = tasks.find((x) => x.id === r.task_id);
    return {
      id: r.id, clickup_id: r.clickup_task_id, name: t ? t.name : null, in_core: Boolean(t), event: r.event,
      what: EVENT_WORDS[r.event] || 'Changed in ClickUp', times: r.times || 1, first_seen_at: r.first_seen_at, last_seen_at: r.last_seen_at,
      resolution: r.resolution || null, resolved_at: r.resolved_at || null, url: clickupUrl(r.clickup_task_id)
    };
  };
  return { list: { id: l.id, name: l.name, home: l.home === 'core' ? 'core' : 'clickup', left_clickup_at: l.left_clickup_at || null }, open: open.map(shape), handled: done.map(shape) };
}

/** Brings one ClickUp edit in (ClickUp's version, kept changes on top) or dismisses it. */
export async function resolveStray(session, { id, action }, db = DB, env = process.env) {
  if (!(await homeReady(db))) throw notReady();
  if (!UUID_RE.test(String(id || ''))) throw json(400, { error: 'Choose an edit.' });
  if (action !== 'bring' && action !== 'dismiss') throw json(400, { error: 'Bring it in or dismiss it.' });
  const [s] = await db.select('core', 'clickup_strays', `select=*&id=eq.${id}`) || [];
  if (!s) throw json(404, { error: 'That edit isn’t listed any more.' });
  if (s.resolved_at) throw json(409, { error: 'Someone has already handled that edit.', code: 'handled' });
  let taskId = s.task_id || null;
  let gone = false;
  if (action === 'bring') {
    if (!clickupAvailable(env)) throw json(503, { error: 'MKC Core can’t reach ClickUp right now, so the edit can’t be brought in.', code: 'clickup_off' });
    const r = await mirrorTask(s.clickup_task_id, { db, env, force: true, withComments: true });
    if (r.row) taskId = r.row.id;
    gone = Boolean(r.gone);
  }
  await db.patch('core', 'clickup_strays', `id=eq.${s.id}`, { resolved_at: new Date().toISOString(), resolved_by: session.personId || null, resolution: action === 'bring' ? 'brought' : 'dismissed', task_id: taskId });
  await audit(db, session, action === 'bring' ? 'core.stray_bring' : 'core.stray_dismiss', s.list_id, { clickup_id: s.clickup_task_id, event: s.event, gone });
  return { done: true, action, task_id: taskId, gone };
}
