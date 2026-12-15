/* How a Sales change looks on MKC Core's own record (core.tasks).
 *
 * Used twice: by lib/sales.js when someone makes the change (Core first),
 * and by lib/mirror.js to put still-unsent changes back on top of a fresh
 * copy from ClickUp (sql/010_core_sales_first.sql). Kept apart from both so
 * neither has to import the other.
 */

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const NY_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const NY_HOUR = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' });

export const NEXT_ACTION = /^next action date$/i;
export const PRIORITIES = ['urgent', 'high', 'normal', 'low'];

/** Midnight in New York on a day, in ms: how the CRM saves a date field. */
export function nyMidnight(day) {
  if (!DAY_RE.test(String(day || '')) || Number.isNaN(Date.parse(day))) return null;
  for (const offset of [5, 4]) {
    const ms = Date.parse(`${day}T0${offset}:00:00Z`);
    if (NY_DAY.format(new Date(ms)) === day && Number(NY_HOUR.format(new Date(ms))) === 0) return ms;
  }
  return null;
}

/** A due day as the instant MKC Core saves (5 PM UTC, so it is that day everywhere in the US). */
export const dueInstant = (day) => `${day}T17:00:00.000Z`;

/** The list's status called `name` (any case), as { name, type }. */
export function statusOn(list, name) {
  const s = (list && list.statuses || []).find((x) => String(x.name || x.status || '').toLowerCase() === String(name || '').toLowerCase());
  return s ? { name: String(s.name || s.status), type: String(s.type || '') } : null;
}

/**
 * The columns of core.tasks a change sets, or null when it sets none (a
 * note, or a status the list doesn't have).
 * change: status | priority | due | next_action | name | description | field; value as the Sales screen sends it
 * (for field, the whole payload: { field_id, name, type, value }).
 */
export function localPatch(row, list, change, value) {
  if (change === 'status') {
    const s = statusOn(list, value);
    return s ? { status: s.name, status_type: s.type, closed: s.type === 'closed' || s.type === 'done' } : null;
  }
  if (change === 'priority') return { priority: PRIORITIES.includes(value) ? value : null };
  if (change === 'due') return value ? { due_at: dueInstant(value), due_has_time: false } : { due_at: null, due_has_time: false };
  if (change === 'next_action') {
    const fields = Array.isArray(row && row.custom_fields) ? row.custom_fields : [];
    const old = fields.find((f) => NEXT_ACTION.test(String(f.name || '').trim()));
    const rest = fields.filter((f) => f !== old);
    const ms = value ? nyMidnight(value) : null;
    if (value && !ms) return null;
    return { custom_fields: ms ? [...rest, { id: old ? old.id : 'next-action-date', name: old ? old.name : 'Next Action Date', type: 'date', value: String(ms) }] : rest };
  }
  // Sales edits (sql/018): the name, the details, one field (value as MKC Core shows it; null clears it).
  if (change === 'name') return value ? { name: String(value) } : null;
  if (change === 'description') return { description: String(value || '') };
  if (change === 'field') {
    const f = value && typeof value === 'object' ? value : null;
    if (!f || !f.field_id) return null;
    const fields = Array.isArray(row && row.custom_fields) ? row.custom_fields : [];
    const rest = fields.filter((x) => x.id !== f.field_id);
    const empty = f.value === null || f.value === undefined || f.value === '' || (Array.isArray(f.value) && !f.value.length);
    return { custom_fields: empty ? rest : [...rest, { id: f.field_id, name: f.name, type: f.type, value: f.value }] };
  }
  return null;
}

/**
 * Puts changes that haven't reached ClickUp yet back on top of freshly
 * copied rows, oldest first, and saves the result. Returns the rows as they
 * now stand. Before sql/010 is applied there's no queue, and rows come back
 * as they were.
 */
export async function overlayPending(rows, db) {
  if (!rows.length) return rows;
  let pending;
  try {
    // Kept changes (a list that lives in MKC Core, sql/015) win over ClickUp's version too.
    pending = await db.select('core', 'outbox', `select=task_id,change,payload&state=in.(pending,kept)&change=neq.note&task_id=in.(${rows.map((r) => r.id).join(',')})&order=created_at.asc`) || [];
  } catch (e) {
    if (e.status === 404 || /PGRST205|42P01|does not exist/.test(String(e.body || e.message || ''))) return rows;
    throw e;
  }
  if (!pending.length) return rows;
  const lists = new Map();
  const out = [];
  for (const row of rows) {
    const mine = pending.filter((p) => p.task_id === row.id);
    if (!mine.length) { out.push(row); continue; }
    if (!lists.has(row.list_id)) {
      const [l] = await db.select('core', 'lists', `select=id,statuses&id=eq.${row.list_id}`) || [];
      lists.set(row.list_id, l || { statuses: [] });
    }
    let cur = { ...row };
    const changes = {};
    for (const p of mine) {
      const patch = localPatch(cur, lists.get(row.list_id), p.change, p.change === 'field' ? p.payload : (p.payload || {}).value || '');
      if (patch) { Object.assign(cur, patch); Object.assign(changes, patch); }
    }
    const [saved] = await db.patch('core', 'tasks', `id=eq.${row.id}`, changes) || [];
    out.push(saved || cur);
  }
  return out;
}
