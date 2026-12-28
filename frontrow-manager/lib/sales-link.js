import { select, insert, patch, remove, json } from './core.js';
import { outboxReady, queue } from './outbox.js';
import { logStamp } from './mirror.js';
import { requireSales, recordOf, fieldsOf, signer } from './sales-edit.js';
import { SALES, logOnRecord } from './sales.js';

/* MKC Core — linking Sales records (MK, Dec 15, 2026: "linking records", from
 * the CRM retirement plan). A deal's contact and account, a contact's deals, a
 * CRM task's lead or deal: the CRM's relationship fields, set from the
 * record's Related card.
 *
 *   linkRecords(session, { id, to })    links two records through the field that joins their lists
 *   unlinkRecords(session, { id, to })  takes the link off, whichever record holds it
 *
 * Saved in MKC Core first (the field's value and core.task_links), logged on the
 * record as the CRM logs changes, then sent to ClickUp as { add, rem } while the
 * list still lives there (lib/outbox.js). ClickUp shows the link on both records. */

const DB = { select, insert, patch, remove };
const bad = (error) => json(400, { error });
const REL = ['list_relationship', 'relationship'];
// What a relationship field that points at each kind of list is called in the CRM.
const POINTS_AT = {
  crm_contacts: /contact/i,
  crm_leads: /lead|contact/i,
  crm_accounts: /account/i,
  crm_pipeline: /deal|pipeline|opportunit/i,
  crm_tasks: /task/i
};

/** The relationship field on `from`'s list that points at `to`'s list, or null. */
async function joining(from, to, db, env) {
  const fields = (await fieldsOf(from.list, from.home, db, env)).filter((f) => REL.includes(f.type));
  const byTarget = fields.find((f) => f.links_to && f.links_to === String(to.list.clickup_list_id));
  if (byTarget) return byTarget;
  // From MKC Core's copy, where ClickUp's targets aren't kept: a field already holding a record from that list, then the CRM's names.
  const lists = new Map();
  for (const f of from.row.custom_fields || []) {
    if (!REL.includes(f.type) || !Array.isArray(f.value) || !f.value.length) continue;
    const ids = f.value.map((v) => String(v && typeof v === 'object' ? v.id : v));
    const rows = await db.select('core', 'tasks', `select=list_id&clickup_id=in.(${ids.map(encodeURIComponent).join(',')})&limit=1`) || [];
    if (rows[0]) lists.set(f.id, rows[0].list_id);
  }
  const held = fields.find((f) => lists.get(f.id) === to.list.id);
  if (held) return held;
  const want = POINTS_AT[to.list.kind];
  const named = want ? fields.filter((f) => !f.links_to && want.test(f.name) && !/\bid\b/i.test(f.name)) : [];
  return named.length === 1 ? named[0] : null;
}

const idsOf = (f) => (f && Array.isArray(f.value) ? f.value.map((v) => String(v && typeof v === 'object' ? v.id : v)) : []);

/** Changes one record's relationship field: Core's copy, its links, the queue for ClickUp. */
async function setLink(session, holder, field, otherId, add, db) {
  const have = (holder.row.custom_fields || []).find((f) => f.id === field.id);
  const now = idsOf(have);
  const next = add ? [...new Set([...now, otherId])] : now.filter((x) => x !== otherId);
  const rest = (holder.row.custom_fields || []).filter((f) => f.id !== field.id);
  const custom_fields = next.length ? [...rest, { id: field.id, name: field.name, type: field.type, value: next }] : rest;
  await db.patch('core', 'tasks', `id=eq.${holder.row.id}`, { custom_fields, clickup_updated_at: new Date().toISOString() });
  if (add) await db.insert('core', 'task_links', [{ from_task_id: holder.row.id, to_clickup_id: otherId, field_name: field.name }]);
  else await db.remove('core', 'task_links', `from_task_id=eq.${holder.row.id}&to_clickup_id=eq.${encodeURIComponent(otherId)}`);
  // The queue replays the whole value on a fresh copy; ClickUp takes just the difference.
  await queue({ task: holder.row, change: 'field', payload: { field_id: field.id, name: field.name, type: field.type, value: next, add: add ? [otherId] : [], rem: add ? [] : [otherId] }, personId: session.personId || null }, db);
}

async function audit(db, session, action, holder, other) {
  try {
    await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'sales', action, entity: 'task', entity_id: holder.row.clickup_id, detail: { other: other.row.clickup_id, list: holder.list.kind, home: holder.home } });
  } catch (e) { console.error('sales audit failed', e && e.message); }
}

const one = (r) => (SALES[r.key] || {}).one || 'record';
const cap = (w) => w.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const who = (session) => ({ personId: session.personId || null, fullName: signer(session), email: session.email });

export async function linkRecords(session, body, db = DB, env = process.env) {
  requireSales(session);
  if (!(await outboxReady(db))) throw json(409, { error: 'Linking needs MKC Core’s Sales queue (sql/010).', code: 'not_ready' });
  const a = await recordOf(session, body.id, db);
  const b = await recordOf(session, body.to, db);
  if (a.row.id === b.row.id) throw bad('A record can’t be linked to itself.');
  let holder = a, other = b, field = await joining(a, b, db, env);
  if (!field) { holder = b; other = a; field = await joining(b, a, db, env); }
  if (!field) throw bad(`A ${one(a)} and a ${one(b)} aren’t linked in the CRM.`);
  if (idsOf((holder.row.custom_fields || []).find((f) => f.id === field.id)).includes(other.row.clickup_id)) throw bad('Those two are already linked.');
  await setLink(session, holder, field, other.row.clickup_id, true, db);
  await logOnRecord(who(session), holder.row.clickup_id, `[LOG] Linked ${cap(one(other))}: ${other.row.name} (${field.name}) — ${signer(session)} | ${logStamp()}`, db);
  await audit(db, session, 'sales.link', holder, other);
  return { done: true, field: field.name, on: holder.row.clickup_id };
}

export async function unlinkRecords(session, body, db = DB, env = process.env) {
  requireSales(session);
  if (!(await outboxReady(db))) throw json(409, { error: 'Linking needs MKC Core’s Sales queue (sql/010).', code: 'not_ready' });
  const a = await recordOf(session, body.id, db);
  const b = await recordOf(session, body.to, db);
  // Whichever record's field holds the other one.
  for (const [holder, other] of [[a, b], [b, a]]) {
    const f = (holder.row.custom_fields || []).find((x) => REL.includes(x.type) && idsOf(x).includes(other.row.clickup_id));
    if (!f) continue;
    await setLink(session, holder, f, other.row.clickup_id, false, db);
    await logOnRecord(who(session), holder.row.clickup_id, `[LOG] Unlinked ${cap(one(other))}: ${other.row.name} (${f.name}) — ${signer(session)} | ${logStamp()}`, db);
    await audit(db, session, 'sales.unlink', holder, other);
    return { done: true, field: f.name, on: holder.row.clickup_id };
  }
  throw bad('Those two aren’t linked through a field MKC Core can change.');
}
