import { randomUUID } from 'node:crypto';
import { select, insert, patch } from './core.js';
import * as clickup from './clickup.js';

/* The client portal's notes and people, written where the CRM lives. Shared by
 * Frontrow and MKC Core (copied; a test keeps the copies identical).
 *
 * MK, Dec 24, 2026: "new entries dont need to be added into clickup". Each CRM
 * list lives in MKC Core or, until it moves, in ClickUp (core.lists.home,
 * sql/015). These do the same things as lib/clickup.js's, in whichever has the
 * record:
 *
 *   comment(id, text)                   a note on a contact's or account's record. Never throws
 *   createContact({ name, email, … })   a new contact; the one already there with that address, if any
 *   relateContactToAccount(c, a)        ties a contact to an account. Never throws
 *   crmAvailable()                      whether a contact can be made right now
 *
 * ids are core.tasks.clickup_id. Whether a record was made here is its made_in
 * (sql/064), never the look of its id.
 * Every function takes opts { env, fetchImpl, db } so tests can pass fakes. */

const DB = { select, insert, patch };
const REL = ['list_relationship', 'relationship', 'tasks'];
const notReady = (e) => e && (e.status === 404 || e.status === 400) && /PGRST20[45]|42P01|42703|does not exist|column/i.test(String(e.body || e.message || ''));

/** The record and its list, when MKC Core has it: { row, list, here } or null. here: its list lives in MKC Core. */
async function recordOf(id, db) {
  try {
    const [row] = await db.select('core', 'tasks', `select=id,clickup_id,made_in,list_id,name,custom_fields,gone&clickup_id=eq.${encodeURIComponent(id)}`) || [];
    if (!row) return null;
    const [list] = await db.select('core', 'lists', `select=*&id=eq.${row.list_id}`) || [];
    return list ? { row, list, here: list.home === 'core' || row.made_in === 'core' } : null;
  } catch (e) { if (notReady(e)) return null; throw e; }
}
/** Whether ClickUp could have this record: not when it was made here. One that's gone from MKC Core is still in the register of MKC IDs. */
async function inClickUp(id, r, db) {
  if (r) return !r.here;
  try {
    for (const col of ['id', 'was']) {
      const [m] = await db.select('core', 'mkc_ids', `select=origin&${col}=eq.${encodeURIComponent(String(id))}`) || [];
      if (m) return m.origin !== 'core';
    }
    return true;
  } catch (e) { if (notReady(e)) return true; throw e; }
}
async function listOf(kind, db) {
  try { return (await db.select('core', 'lists', `select=*&active=eq.true&kind=eq.${kind}&limit=1`) || [])[0] || null; } catch (e) { if (notReady(e)) return null; throw e; }
}

export async function crmAvailable({ env = process.env, db = DB } = {}) {
  const l = await listOf('crm_contacts', db).catch(() => null);
  return Boolean(l && l.home === 'core') || clickup.clickupAvailable(env);
}

export async function comment(id, text, opts = {}) {
  if (!id) return false;
  const db = opts.db || DB;
  try {
    const r = await recordOf(id, db);
    if (!r || !r.here) return await inClickUp(id, r, db) ? clickup.comment(id, text, opts) : false;
    const at = new Date().toISOString();
    await db.insert('core', 'task_comments', [{
      clickup_comment_id: `core:${randomUUID()}`, task_id: r.row.id, author_clickup_id: null, author_name: 'Client portal', author_email: null,
      body: String(text).slice(0, 20000), posted_at: at, is_log: false, log_what: null, log_who: null, log_ai: false, log_when: null, synced_at: at
    }]);
    return true;
  } catch (e) {
    console.error('record note failed', id, e && e.message);
    return false;
  }
}

const FIELDS = [
  ['email', /^primary (contact )?email$/i, { id: 'core-field:primary-contact-email', name: 'Primary Contact Email', type: 'email' }],
  ['first', /^first name$/i, { id: 'core-field:first-name', name: 'First Name', type: 'short_text' }],
  ['last', /^last name$/i, { id: 'core-field:last-name', name: 'Last Name', type: 'short_text' }]
];

/** Makes a contact. Returns its id. Throws when neither MKC Core nor ClickUp can take one. */
export async function createContact(person, opts = {}) {
  const db = opts.db || DB;
  const list = await listOf('crm_contacts', db);
  if (!list || list.home !== 'core') return clickup.createContact(person, opts);
  const email = String(person.email || '').trim().toLowerCase();
  const rows = await db.select('core', 'tasks', `select=clickup_id,custom_fields&list_id=eq.${list.id}&gone=eq.false&limit=5000`) || [];
  const same = rows.find((r) => (r.custom_fields || []).some((f) => /email/i.test(f.name || '') && String(f.value || '').trim().toLowerCase() === email));
  if (email && same) return same.clickup_id;
  const [first, ...rest] = String(person.name || '').trim().split(/\s+/);
  const saved = Array.isArray(list.fields) ? list.fields : [];
  const values = { email, first, last: rest.join(' ') };
  const custom = FIELDS.filter(([k]) => values[k]).map(([k, test, own]) => { const d = saved.find((f) => test.test(f.name || '')) || own; return { id: d.id, name: d.name, type: d.type, value: values[k] }; });
  const status = (list.statuses || []).map((s) => ({ name: String(s.name || s.status || ''), type: String(s.type || '') })).find((s) => s.name && s.type !== 'closed') || { name: '', type: 'open' };
  const at = new Date().toISOString();
  // The database gives it its MKC ID as it's saved (sql/064).
  const [made] = await db.insert('core', 'tasks', [{
    made_in: 'core', list_id: list.id, parent_clickup_id: null, name: String(person.name || email).slice(0, 300), description: '', status: status.name, status_type: status.type, closed: false, priority: null,
    due_at: null, due_has_time: false, start_at: null, assignees: [], assignee_ids: [], tags: [], custom_fields: custom, url: '', creator: { name: 'Client portal', email: null },
    clickup_created_at: at, clickup_updated_at: at, clickup_closed_at: null, archived: false, gone: false, comments_stale: false, comments_synced_at: at, synced_at: at
  }]);
  return made.clickup_id;
}

const idsIn = (f) => (f && Array.isArray(f.value) ? f.value.map((v) => String(v && typeof v === 'object' ? v.id : v)) : []);

export async function relateContactToAccount(contactId, accountId, opts = {}) {
  const db = opts.db || DB;
  try {
    const [contact, account] = [await recordOf(contactId, db), await recordOf(accountId, db)];
    // Both in ClickUp: tied there. One of them here only: ClickUp can't hold the tie.
    if (!contact || !account || !contact.here || !account.here) return await inClickUp(contactId, contact, db) && await inClickUp(accountId, account, db) ? clickup.relateContactToAccount(contactId, accountId, opts) : false;
    // Tied already, from either side.
    if ([[contact, accountId], [account, contactId]].some(([r, other]) => (r.row.custom_fields || []).some((f) => REL.includes(f.type) && idsIn(f).includes(String(other))))) return true;
    const fields = account.row.custom_fields || [];
    const saved = Array.isArray(account.list.fields) ? account.list.fields : [];
    const points = (f) => REL.includes(f.type) && (f.links_to ? f.links_to === String(contact.list.clickup_list_id) : /contact/i.test(f.name || ''));
    const field = saved.find(points) || fields.find((f) => REL.includes(f.type) && /contact/i.test(f.name || '')) || { id: 'core-field:main-contact', name: 'Main Contact', type: 'list_relationship' };
    const now = fields.find((f) => f.id === field.id);
    const next = [...new Set([...idsIn(now), String(contactId)])];
    await db.patch('core', 'tasks', `id=eq.${account.row.id}`, { custom_fields: [...fields.filter((f) => f.id !== field.id), { id: field.id, name: field.name, type: field.type, value: next }], clickup_updated_at: new Date().toISOString() });
    await db.insert('core', 'task_links', [{ from_task_id: account.row.id, to_clickup_id: String(contactId), field_name: field.name }]);
    return true;
  } catch (e) {
    console.error('record link failed', contactId, accountId, e && e.message);
    return false;
  }
}
