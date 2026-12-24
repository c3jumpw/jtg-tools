import { select, insert, patch, clean } from './core.js';

/* The Trash's own writes for a CRM record (sql/044_core_trash.sql), kept apart
 * from lib/trash.js so the copy from ClickUp (lib/mirror.js) and the forms'
 * intake (lib/crm-intake.js) can use them without reading Sales or Work. */

const DB = { select, insert, patch };
const TYPE = { crm_leads: ['leads', 'Leads'], crm_pipeline: ['pipeline', 'Pipeline'], crm_contacts: ['contacts', 'Contacts'], crm_accounts: ['companies', 'Accounts'], crm_tasks: ['crm-tasks', 'CRM Tasks'] };
/** Whether an error means sql/044 isn't applied. */
export const noTrash = (e) => Boolean(e && (e.status === 404 || e.status === 400) && /PGRST20[45]|42P01|42703|does not exist|column/i.test(String(e.body || e.message || '')));

/** A new Trash line. */
export const trashLine = (personId, more) => ({ reason: 'deleted', caught: false, why: '', space_id: null, with_id: null, deleted_by: personId || null, deleted_at: new Date().toISOString(), restored_at: null, erased_at: null, ...more });

/** Puts one CRM record in the Trash. row: core.tasks, list: core.lists. */
export async function trashRecord(personId, row, list, { reason = 'deleted', caught = false, why = '' } = {}, db = DB) {
  const at = new Date().toISOString();
  const [type, place] = TYPE[list.kind];
  await db.insert('core', 'trash', [trashLine(personId, { kind: 'record', entry_id: row.id, ref: row.clickup_id, type, name: clean(row.name, 500), place, reason, caught, why: clean(why, 300), deleted_at: at })]);
  await db.patch('core', 'tasks', `id=eq.${row.id}`, { trashed_at: at, gone: true });
  return at;
}

/** Which of these ids were deleted forever, so a copy doesn't make them again. */
export async function erasedRefs(refs, db = DB) {
  const out = new Set();
  try {
    for (let i = 0; i < refs.length; i += 100) {
      for (const r of await db.select('core', 'trash', `select=ref&kind=eq.record&erased_at=not.is.null&ref=in.(${refs.slice(i, i + 100).map((x) => encodeURIComponent(`"${x}"`)).join(',')})`) || []) out.add(r.ref);
    }
  } catch (e) { if (!noTrash(e)) throw e; }
  return out;
}

/** Which of these records have been in the Trash before: a person has decided about them already. */
export async function decided(ids, db = DB) {
  if (!ids.length) return new Set();
  try {
    return new Set((await db.select('core', 'trash', `select=entry_id&kind=eq.record&entry_id=in.(${ids.slice(0, 200).join(',')})`) || []).map((r) => r.entry_id));
  } catch (e) { if (noTrash(e)) return new Set(ids); throw e; }
}
