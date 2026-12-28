import { select, insert, patch, remove, json, clean, cleanBlock } from './core.js';
import { clickupAvailable } from './clickup.js';
import { okClickUpId, logStamp, parseLog } from './mirror.js';
import { canUseSales } from './work.js';
import { opensKind } from './parts.js';
import { localPatch } from './local-change.js';
import { outboxReady, queue, flush, localCommentId } from './outbox.js';
import { isCoreRecord } from './list-home.js';
import { SALES, KEY_OF } from './sales.js';
import { FORM_TYPES, fieldsFromClickUp, fieldsFromCopy, fieldValue, formField } from './sales-new.js';

/* MKC Core — changing a Sales record's name, details and any of its fields,
 * as the old CRM's entry window does (sql/018).
 *
 * Saved in MKC Core first, like every Sales change (sql/010): Core's record
 * changes at once, each change is queued, and lib/outbox.js sends it to
 * ClickUp while the list lives there (choices by ClickUp's own ids, read off
 * the list as it sends), or keeps it once the list lives in MKC Core
 * (sql/015). One "[LOG] Profile updated — Name | date | time" line records
 * the edit, as the CRM writes it.
 *
 * Managers and super admins, as for the rest of Sales. Audited (sales.edit).
 */

const DB = { select, insert, patch, remove };
const bad = (message) => json(400, { error: message });
const SET_BY_APP = /^(mkc id|related .*\bid)$/i;
export const signer = (session) => clean(String(session.fullName || session.email || 'MKC Core').replace(/[|—\n]/g, ' '), 60).trim() || 'MKC Core';

export function requireSales(session) {
  if (!canUseSales(session)) throw json(403, { error: 'Sales is open to managers and super admins for now.' });
}

/** One record, its list and where the list lives; 404 for one of a part this person doesn't open. */
export async function recordOf(session, id, db) {
  const cid = String(id || '');
  if (!okClickUpId(cid) && !isCoreRecord(cid)) throw json(404, { error: 'That record isn’t in MKC Core.' });
  const [row] = await db.select('core', 'tasks', `select=*&clickup_id=eq.${encodeURIComponent(cid)}&gone=eq.false`) || [];
  if (!row) throw json(404, { error: 'That record isn’t in MKC Core.' });
  const [list] = await db.select('core', 'lists', `select=*&id=eq.${row.list_id}`) || [];
  if (list && !opensKind(session, list.kind)) throw json(404, { error: 'That record isn’t in MKC Core.' });
  if (!list || !KEY_OF[list.kind]) throw json(404, { error: 'That record isn’t in a Sales list.' });
  return { row, list, key: KEY_OF[list.kind], home: list.home === 'core' ? 'core' : 'clickup' };
}

/** The list's fields: ClickUp's (with every choice) while it lives there and answers, else as its records use them. */
export async function fieldsOf(list, home, db, env) {
  if (home === 'clickup' && clickupAvailable(env)) {
    try { return await fieldsFromClickUp(list); } catch (e) { console.error('sales edit: ClickUp fields failed', e && e.message); }
  }
  return fieldsFromCopy(list, db);
}

const editable = (f) => FORM_TYPES.includes(f.type) && !SET_BY_APP.test(f.name);

/** The Edit form: the record's name, details and fields, with their values now. */
export async function editForm(session, id, db = DB, env = process.env) {
  requireSales(session);
  const { row, list, key, home } = await recordOf(session, id, db);
  const all = (await fieldsOf(list, home, db, env)).filter(editable);
  // A value the record has that isn't among the choices seen stays choosable.
  const values = {};
  for (const f of row.custom_fields || []) if (all.some((x) => x.id === f.id)) values[f.id] = f.value;
  for (const f of all) {
    if (f.type !== 'drop_down' && f.type !== 'labels') continue;
    const have = values[f.id] === undefined ? [] : [].concat(values[f.id]).map(String);
    for (const v of have) if (v && !f.options.some((o) => o.name === v)) f.options.push({ id: v, name: v });
  }
  const order = SALES[key].columns.map((c) => c.toLowerCase());
  const main = order.map((c) => all.find((f) => f.name.toLowerCase() === c)).filter(Boolean);
  const more = all.filter((f) => !main.includes(f)).sort((a, b) => a.name.localeCompare(b.name));
  return {
    key, one: SALES[key].one, home, list: list.name,
    record: { id: row.clickup_id, name: row.name, description: String(row.description || '') },
    fields: main.map(formField), more: more.filter((f) => (f.type !== 'drop_down' && f.type !== 'labels') || f.options.length).map(formField), values,
    can_edit: (await outboxReady(db)) || clickupAvailable(env)
  };
}

const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);

/**
 * Saves an edit. body: { id, name?, description?, fields?: { <field id>: value | null } }.
 * Only what differs is queued. Returns { done, saved: 'core', state, changed }.
 */
export async function editRecord(session, body, db = DB, env = process.env) {
  requireSales(session);
  if (!(await outboxReady(db))) throw json(409, { error: 'Editing records needs MKC Core’s Sales queue (sql/010).', code: 'not_ready' });
  const { row, list, home } = await recordOf(session, body.id, db);
  const changes = [];
  if (body.name !== undefined) {
    const name = clean(body.name, 300);
    if (!name) throw bad('Give the record a name.');
    if (name !== row.name) changes.push({ change: 'name', payload: { value: name }, label: 'Name' });
  }
  if (body.description !== undefined) {
    const d = cleanBlock(body.description || '', 20000);
    if (d !== String(row.description || '')) changes.push({ change: 'description', payload: { value: d }, label: 'Details' });
  }
  const given = body.fields && typeof body.fields === 'object' ? Object.entries(body.fields) : [];
  if (given.length) {
    const all = (await fieldsOf(list, home, db, env)).filter(editable);
    const now = new Map((row.custom_fields || []).map((f) => [f.id, f.value]));
    for (const [fid, raw] of given) {
      const f = all.find((x) => x.id === fid);
      if (!f) throw bad('One of the fields isn’t on this list.');
      // A choice the record already has stays allowed, even if no other record uses it.
      if ((f.type === 'drop_down' || f.type === 'labels') && now.has(fid)) {
        for (const v of [].concat(now.get(fid) || []).map(String)) if (v && !f.options.some((o) => o.name === v)) f.options.push({ id: v, name: v });
      }
      const v = fieldValue(f, raw);
      const value = v ? v.core : null;
      if (same(value, now.get(fid) ?? null) || (value === null && !now.has(fid))) continue;
      changes.push({ change: 'field', payload: { field_id: f.id, name: f.name, type: f.type, value }, label: f.name });
    }
  }
  if (!changes.length) return { done: true, saved: 'core', state: 'sent', changed: [] };

  // Core's record first, change by change, as the queue will replay them.
  let cur = { ...row };
  for (const c of changes) {
    const cols = localPatch(cur, list, c.change, c.change === 'field' ? c.payload : c.payload.value);
    if (cols) cur = { ...cur, ...cols };
  }
  await db.patch('core', 'tasks', `id=eq.${row.id}`, { name: cur.name, description: cur.description, custom_fields: cur.custom_fields, clickup_updated_at: new Date().toISOString() });
  let last = null;
  for (const c of changes) last = await queue({ task: row, change: c.change, payload: c.payload, personId: session.personId || null }, db);

  // One activity line, as the CRM writes it.
  const line = `[LOG] Profile updated — ${signer(session)} | ${logStamp()}`;
  const log = parseLog(line);
  const commentId = localCommentId();
  const at = new Date().toISOString();
  await db.insert('core', 'task_comments', [{
    clickup_comment_id: commentId, task_id: row.id, author_clickup_id: null, author_name: signer(session),
    author_email: session.email ? String(session.email).toLowerCase() : null, body: line, posted_at: at,
    is_log: true, log_what: log.what, log_who: log.who, log_ai: false, log_when: log.when, synced_at: at
  }]);
  await queue({ task: row, change: 'note', payload: { text: line, comment_id: commentId }, personId: session.personId || null }, db);

  try {
    await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'sales', action: 'sales.edit', entity: 'task', entity_id: row.clickup_id, detail: { list: list.kind, changed: changes.map((c) => c.label), home } });
  } catch (e) { console.error('sales audit failed', e && e.message); }

  try { await flush({ db, env, taskId: row.id, limit: changes.length + 2, deadline: Date.now() + 15_000 }); } catch (e) { console.error('sales edit: send failed', e && e.message); }
  const [e] = last ? await db.select('core', 'outbox', `select=state,last_error&id=eq.${last.id}`) || [] : [];
  return { done: true, saved: 'core', state: e ? e.state : 'pending', error: e && e.state === 'failed' ? e.last_error || '' : undefined, changed: changes.map((c) => c.label) };
}
