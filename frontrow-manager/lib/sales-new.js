import { randomUUID } from 'node:crypto';
import { select, insert, patch, remove, json, clean, cleanBlock } from './core.js';
import { cu, clickupAvailable } from './clickup.js';
import { mirrorTask, logStamp, parseLog, readFieldDefs } from './mirror.js';
import { canUseSales } from './work.js';
import { opensKind } from './parts.js';
import { dueInstant } from './local-change.js';
import { localCommentId } from './outbox.js';
import { SALES, KEY_OF } from './sales.js';
import { isCoreRecord, notApplied } from './list-home.js';

export { isCoreRecord };

/* MKC Core — new Sales records (leads, deals, contacts, accounts, CRM tasks).
 *
 * Where the record is made depends on where its list lives (sql/015):
 *   ClickUp   made in ClickUp, as the old CRM does (the task, then a
 *             "[LOG] Lead created — Name | 12/14/2026 | 11:30 PM" line), and
 *             copied straight back, so both apps show it at once. Needs
 *             ClickUp; the form reads the list's fields from ClickUp, with
 *             their dropdown choices.
 *   MKC Core  made in MKC Core only, with an id of its own ("core:" and 32
 *             hex digits) that is never sent to ClickUp (lib/outbox.js keeps
 *             its changes, lib/mirror.js never marks it gone). The form's
 *             fields and choices come from the list's records.
 *
 * A CRM task can be made from a record: it is linked to that record the way
 * the CRM links them (the relationship field that points at the record's list
 * and the "Related … ID" text field), so it shows on the record.
 *
 * Managers and super admins, as for the rest of Sales. Every record made is
 * in the audit log (tool 'sales', action 'sales.create').
 */

const DB = { select, insert, patch, remove };
const bad = (message) => json(400, { error: message });

export const newCoreId = () => `core:${randomUUID().replace(/-/g, '')}`;

/** Field kinds the form offers. Links, people and formulas are set elsewhere. */
export const FORM_TYPES = ['short_text', 'text', 'email', 'phone', 'url', 'number', 'currency', 'date', 'drop_down', 'labels'];
// Set by the app, not typed in: the CRM's own ids and its link fields.
const SET_BY_APP = /^(mkc id|related .*\bid)$/i;
const PRIORITIES = ['urgent', 'high', 'normal', 'low'];
const PRIORITY_NO = { urgent: 1, high: 2, normal: 3, low: 4 };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const LOG_WORD = { 'crm-tasks': 'Task', leads: 'Lead', pipeline: 'Deal', contacts: 'Contact', companies: 'Account' };
// The link a CRM task gets to the record it was made from, by that record's list.
const LINK_BY_KIND = {
  crm_accounts: { field: /^related account$/i, idField: /^related (account|acct) id$/i, label: 'Related Account' },
  crm_pipeline: { field: /^related deal$/i, idField: /^related deal id$/i, label: 'Related Deal' },
  crm_contacts: { field: /^related contact$/i, idField: /^related (lead\/contact|contact|lead) id$/i, label: 'Related Contact' },
  crm_leads: { field: /^related (lead|contact)$/i, idField: /^related (lead\/contact|lead|contact) id$/i, label: 'Related Contact' }
};

/** A list's statuses a new record can start in: { name, type }, not closed. The copy keeps them as { name, type }. */
const openStatuses = (l) => (l.statuses || []).map((x) => ({ name: String((x && (x.name || x.status)) || ''), type: String((x && x.type) || '') })).filter((x) => x.name && x.type !== 'closed');

function requireSales(session) {
  if (!canUseSales(session)) throw json(403, { error: 'Sales is open to managers and super admins for now.' });
}

// As lib/sales.js signs activity lines: no characters that would break the CRM's "— Name | date | time".
const signer = (session) => clean(String(session.fullName || session.email || 'MKC Core').replace(/[|—\n]/g, ' '), 60).trim() || 'MKC Core';

async function listFor(key, db) {
  const s = SALES[key];
  if (!s) throw json(404, { error: 'That isn’t a Sales list.' });
  const [l] = await db.select('core', 'lists', `select=*&active=eq.true&kind=eq.${s.kind}&limit=1`) || [];
  if (!l) throw json(404, { error: `${s.label} isn’t copied into MKC Core yet.` });
  return { s, l, home: l.home === 'core' ? 'core' : 'clickup' };
}

/** The list's fields from ClickUp, with their choices: [{ id, name, type, options:[{ id, name }], links_to }]. */
export async function fieldsFromClickUp(l) {
  return readFieldDefs(await cu(`/list/${encodeURIComponent(l.clickup_list_id)}/field`));
}

/** The list's fields as MKC Core has them: the ones saved from ClickUp with every choice (sql/044), then any its
 *  records use besides, with every value seen as a choice. */
export async function fieldsFromCopy(l, db) {
  let saved = Array.isArray(l.fields) ? l.fields : null;
  if (!saved) {
    try { const [row] = await db.select('core', 'lists', `select=fields&id=eq.${l.id}`) || []; saved = (row && Array.isArray(row.fields) && row.fields) || []; } catch (e) { if (!notApplied(e)) throw e; saved = []; }
  }
  const rows = await db.select('core', 'tasks', `select=custom_fields&list_id=eq.${l.id}&gone=eq.false&limit=2000`) || [];
  const byId = new Map(saved.filter((f) => f && f.id).map((f) => [String(f.id), { id: String(f.id), name: clean(f.name, 120), type: String(f.type || ''), seen: new Set(), options: Array.isArray(f.options) ? f.options : [], links_to: f.links_to || null }]));
  for (const r of rows) {
    for (const f of r.custom_fields || []) {
      if (!f || !f.id) continue;
      if (!byId.has(f.id)) byId.set(f.id, { id: String(f.id), name: clean(f.name, 120), type: String(f.type || ''), seen: new Set(), options: [], links_to: null });
      const seen = byId.get(f.id).seen;
      if (f.type === 'drop_down' && f.value) seen.add(String(f.value));
      if (f.type === 'labels' && Array.isArray(f.value)) f.value.forEach((v) => v && seen.add(String(v)));
    }
  }
  return [...byId.values()].map(({ seen, options, ...f }) => {
    const known = new Set(options.map((o) => String(o.name).toLowerCase()));
    return { ...f, options: [...options, ...[...seen].filter((v) => !known.has(v.toLowerCase())).sort((a, b) => a.localeCompare(b)).slice(0, 60).map((name) => ({ id: name, name }))] };
  });
}

export const formField = (f) => ({ id: f.id, name: f.name, type: f.type, ...(f.type === 'drop_down' || f.type === 'labels' ? { options: f.options.map((o) => o.name) } : {}) });

/** What the New record form needs: where the list lives, whether a record can be made now, its statuses and fields. */
export async function newRecordForm(session, key, db = DB, env = process.env) {
  requireSales(session);
  const { s, l, home } = await listFor(key, db);
  const statuses = openStatuses(l).map((x) => x.name);
  const base = { key, one: s.one, list: l.name, home, statuses, default_status: statuses[0] || null, with_due: key === 'crm-tasks', with_priority: key === 'crm-tasks' };
  if (home === 'clickup' && !clickupAvailable(env)) {
    return { ...base, can_create: false, why: `MKC Core can’t reach ClickUp right now, and ${l.name} still lives there.`, fields: [], more: [] };
  }
  let all;
  try {
    all = home === 'core' ? await fieldsFromCopy(l, db) : await fieldsFromClickUp(l);
  } catch (e) {
    console.error('sales new: fields failed', e && e.message);
    return { ...base, can_create: false, why: 'ClickUp didn’t answer with the list’s fields. Try again in a minute.', fields: [], more: [] };
  }
  const usable = all.filter((f) => FORM_TYPES.includes(f.type) && !SET_BY_APP.test(f.name) && ((f.type !== 'drop_down' && f.type !== 'labels') || f.options.length));
  const order = s.columns.map((c) => c.toLowerCase());
  const main = order.map((c) => usable.find((f) => f.name.toLowerCase() === c)).filter(Boolean);
  const more = usable.filter((f) => !main.includes(f)).sort((a, b) => a.name.localeCompare(b.name));
  return { ...base, can_create: true, fields: main.map(formField), more: more.map(formField) };
}

/** Checks one typed value; returns it as ClickUp wants it and as MKC Core shows it. */
export function fieldValue(f, raw) {
  if (raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && !raw.length)) return null;
  const name = f.name;
  switch (f.type) {
    case 'email': {
      const v = clean(raw, 200).toLowerCase();
      if (!EMAIL_RE.test(v)) throw bad(`${name} needs an email address.`);
      return { cu: v, core: v };
    }
    case 'url': {
      const v = clean(raw, 1000);
      if (!/^https?:\/\/[^\s<>"]+$/i.test(v)) throw bad(`${name} needs a web address starting with https://.`);
      return { cu: v, core: v };
    }
    case 'phone': {
      const v = clean(raw, 40);
      if (!/^[+()0-9 .-]{7,40}$/.test(v)) throw bad(`${name} needs a phone number.`);
      return { cu: v, core: v };
    }
    case 'number':
    case 'currency': {
      const n = Number(String(raw).replace(/[$,\s]/g, ''));
      if (!Number.isFinite(n)) throw bad(`${name} needs a number.`);
      return { cu: n, core: n };
    }
    case 'date': {
      if (!DAY_RE.test(String(raw))) throw bad(`${name} needs a date.`);
      const ms = Date.parse(dueInstant(String(raw)));
      return { cu: ms, core: ms };
    }
    case 'drop_down': {
      const o = f.options.find((x) => x.name === String(raw));
      if (!o) throw bad(`“${clean(raw, 60)}” isn’t a choice for ${name}.`);
      return { cu: o.id, core: o.name };
    }
    case 'labels': {
      const picked = (Array.isArray(raw) ? raw : [raw]).map(String);
      const opts = picked.map((p) => f.options.find((x) => x.name === p));
      if (opts.some((o) => !o)) throw bad(`Pick ${name} from its choices.`);
      return { cu: opts.map((o) => o.id), core: opts.map((o) => o.name) };
    }
    case 'text':
      return { cu: cleanBlock(raw, 4000), core: cleanBlock(raw, 4000) };
    default:
      return { cu: clean(raw, 300), core: clean(raw, 300) };
  }
}

/** The record a new CRM task is made from: { row, list }. */
async function linkTarget(session, id, db) {
  const cid = String(id || '');
  if (!cid) return null;
  const [row] = await db.select('core', 'tasks', `select=id,clickup_id,name,list_id&clickup_id=eq.${encodeURIComponent(cid)}&gone=eq.false`) || [];
  if (!row) throw bad('The record to link isn’t in MKC Core.');
  const [list] = await db.select('core', 'lists', `select=id,clickup_list_id,kind,name&id=eq.${row.list_id}`) || [];
  if (list && !opensKind(session, list.kind)) throw bad('The record to link isn’t in MKC Core.');
  if (!list || !LINK_BY_KIND[list.kind]) throw bad('A CRM task can be linked to a lead, deal, contact or account.');
  return { row, list };
}

/**
 * Makes a Sales record. body: { key, name, status?, priority?, due?, description?, fields: { id: value }, link? }
 * Returns { done, id, key, home }.
 */
export async function createRecord(session, body, db = DB, env = process.env) {
  requireSales(session);
  const key = String(body.key || '');
  const { s, l, home } = await listFor(key, db);
  const name = clean(body.name, 300);
  if (!name) throw bad(`Give the ${s.one} a name.`);
  const statuses = openStatuses(l);
  const status = body.status ? statuses.find((x) => x.name.toLowerCase() === String(body.status).toLowerCase()) : statuses[0];
  if (body.status && !status) throw bad(`“${clean(body.status, 60)}” isn’t a status on ${l.name}.`);
  const priority = body.priority ? String(body.priority) : null;
  if (priority && !PRIORITIES.includes(priority)) throw bad('Choose urgent, high, normal or low.');
  const due = body.due ? String(body.due) : null;
  if (due && !DAY_RE.test(due)) throw bad('Choose a due date.');
  const description = cleanBlock(body.description || '', 10000);
  const link = key === 'crm-tasks' ? await linkTarget(session, body.link, db) : null;

  if (home === 'clickup' && !clickupAvailable(env)) throw json(503, { error: `MKC Core can’t reach ClickUp right now, and ${l.name} still lives there. Try again in a minute.`, code: 'clickup_off' });
  const all = home === 'core' ? await fieldsFromCopy(l, db) : await fieldsFromClickUp(l);
  const values = [];
  for (const [id, raw] of Object.entries(body.fields && typeof body.fields === 'object' ? body.fields : {})) {
    const f = all.find((x) => x.id === id && FORM_TYPES.includes(x.type) && !SET_BY_APP.test(x.name));
    if (!f) throw bad('One of the fields isn’t on this list.');
    const v = fieldValue(f, raw);
    if (v) values.push({ f, v });
  }
  const logLine = `[LOG] ${LOG_WORD[key]} created — ${signer(session)} | ${logStamp()}`;

  let id;
  if (home === 'clickup') {
    const made = await cu(`/list/${encodeURIComponent(l.clickup_list_id)}/task`, {
      method: 'POST',
      body: {
        name, ...(status ? { status: status.name } : {}), ...(priority ? { priority: PRIORITY_NO[priority] } : {}),
        ...(due ? { due_date: Date.parse(dueInstant(due)), due_date_time: false } : {}),
        ...(description ? { markdown_content: description } : {}),
        custom_fields: values.map(({ f, v }) => ({ id: f.id, value: v.cu }))
      }
    });
    id = String(made && made.id || '');
    if (!id) throw json(502, { error: 'ClickUp didn’t make the record. Nothing was saved.' });
    try { await cu(`/task/${encodeURIComponent(id)}/comment`, { method: 'POST', body: { comment_text: logLine, notify_all: false } }); } catch (e) { console.error('sales new: log line failed', e && e.message); }
    if (link) {
      const rule = LINK_BY_KIND[link.list.kind];
      const rel = all.find((f) => ['list_relationship', 'relationship'].includes(f.type) && (f.links_to ? f.links_to === String(link.list.clickup_list_id) : rule.field.test(f.name)));
      const idField = all.find((f) => f.type === 'short_text' && rule.idField.test(f.name));
      try {
        if (rel) await cu(`/task/${encodeURIComponent(id)}/field/${encodeURIComponent(rel.id)}`, { method: 'POST', body: { value: { add: [link.row.clickup_id], rem: [] } } });
        if (idField) await cu(`/task/${encodeURIComponent(id)}/field/${encodeURIComponent(idField.id)}`, { method: 'POST', body: { value: link.row.clickup_id } });
      } catch (e) { console.error('sales new: link failed', e && e.message); }
    }
    await mirrorTask(id, { db, env, withComments: true });
  } else {
    id = newCoreId();
    const at = new Date().toISOString();
    const fields = values.map(({ f, v }) => ({ id: f.id, name: f.name, type: f.type, value: v.core }));
    let rule = null;
    if (link) {
      rule = LINK_BY_KIND[link.list.kind];
      const known = all.find((f) => ['list_relationship', 'relationship'].includes(f.type) && rule.field.test(f.name));
      fields.push({ id: known ? known.id : `core-field:${rule.label.toLowerCase().replace(/\s+/g, '-')}`, name: known ? known.name : rule.label, type: 'list_relationship', value: [link.row.clickup_id] });
    }
    const [row] = await db.insert('core', 'tasks', [{
      clickup_id: id, list_id: l.id, parent_clickup_id: null, name, description, status: status ? status.name : '', status_type: status ? status.type : 'open',
      closed: false, priority, due_at: due ? dueInstant(due) : null, due_has_time: false, start_at: null, assignees: [], assignee_ids: [], tags: [],
      custom_fields: fields, url: '', creator: { name: signer(session), email: session.email ? String(session.email).toLowerCase() : null },
      clickup_created_at: at, clickup_updated_at: at, clickup_closed_at: null, archived: false, gone: false,
      comments_stale: false, comments_synced_at: at, synced_at: at
    }]) || [];
    if (!row) throw json(500, { error: 'MKC Core didn’t save the record.' });
    if (link) await db.insert('core', 'task_links', [{ from_task_id: row.id, to_clickup_id: link.row.clickup_id, field_name: fields[fields.length - 1].name }]);
    const log = parseLog(logLine);
    await db.insert('core', 'task_comments', [{
      clickup_comment_id: localCommentId(), task_id: row.id, author_clickup_id: null, author_name: signer(session),
      author_email: session.email ? String(session.email).toLowerCase() : null, body: logLine, posted_at: at,
      is_log: true, log_what: log.what, log_who: log.who, log_ai: false, log_when: log.when, synced_at: at
    }]);
  }
  try {
    await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'sales', action: 'sales.create', entity: 'task', entity_id: id, detail: { key, list: l.kind, home, name, link: link ? link.row.clickup_id : null } });
  } catch (e) { console.error('sales audit failed', e && e.message); }
  return { done: true, id, key, home, kind: KEY_OF[l.kind] };
}
