import { linkRecords, unlinkRecords } from '../lib/sales-link.js';
import { json, originAllowed, route, rateLimited, readJson } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { loadWorkAccess } from '../lib/work.js';
import { salesSummary, salesList, salesRecord, updateRecord, addNote } from '../lib/sales.js';
import { newRecordForm, createRecord } from '../lib/sales-new.js';
import { editForm, editRecord } from '../lib/sales-edit.js';
import { moveForm, moveRecord, closeDeal } from '../lib/sales-move.js';
import { salesExport } from '../lib/sales-export.js';
import { clientChats, addChat, removeChat } from '../lib/client-chats.js';
import { onPortals, syncPortals } from '../lib/sync.js';

/* MKC Core's Sales screens: the CRM's Leads, Pipeline, Contacts, Accounts
 * and CRM tasks (lib/sales.js). Signed-in managers and super admins only.
 * Everything is read from and saved in MKC Core; while a list still lives in
 * ClickUp, changes are sent on there too (lib/outbox.js).
 *
 *   GET ?view=summary                 records and open records per list
 *   GET ?view=list&key=               leads | pipeline | contacts | companies | crm-tasks
 *   GET ?view=record&id=              one record by its ClickUp id (or "core:…"
 *                                     for one made in MKC Core): fields,
 *                                     activity, related records, linked work
 *   GET ?view=new&key=                the New record form: where the list
 *                                     lives, its statuses and fields (lib/sales-new.js)
 *
 *   POST { op: 'update', id, change: status | priority | due | next_action, value }
 *   POST { op: 'note', id, tag?, day?, text, response? }   the CRM's Log Activity
 *   POST { op: 'create', key, name, status?, priority?, due?, description?, fields?, link? }
 *        a new record: in ClickUp while its list lives there, else in MKC Core
 *   POST { op: 'edit', id, name?, description?, fields? }   saved in MKC Core first, queued for ClickUp
 *   GET ?view=edit&id=   the Edit form: name, details and fields with their values (lib/sales-edit.js)
 *   GET ?view=move&id=   the Move to Contacts form (lib/sales-move.js)
 *   POST { op: 'move', id, outcome: contact | not_fit, types? }   a lead to Contacts, or not a fit
 *   POST { op: 'close', id, outcome: won | lost | void, … }   a deal closed, as the CRM logs it, or voided
 *   POST { op: 'link' | 'unlink', id, to }   two records joined through the CRM's relationship field (lib/sales-link.js)
 *   GET ?view=chats&id=   the AI chats about this client, from the office's library (lib/client-chats.js)
 *   POST { op: 'chat-add', id, link, title?, about?, move? } | { op: 'chat-remove', id, chat, client? }   a chat's client tag
 *   GET ?view=export&key=   the whole list as CSV: { filename, count, csv } (lib/sales-export.js)
 *
 * Every write goes in core.audit_log (tool 'sales'). */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  // Work membership too: a record's linked Work items show only from spaces this person can see.
  const session = await loadWorkAccess(await requireSession(request));
  if (request.method === 'GET') {
    const url = new URL(request.url);
    const view = url.searchParams.get('view') || 'summary';
    if (view === 'summary') return json(200, await salesSummary(session));
    if (view === 'list') return json(200, await salesList(session, url.searchParams.get('key') || ''));
    if (view === 'record') return json(200, await salesRecord(session, url.searchParams.get('id') || ''));
    if (view === 'new') return json(200, await newRecordForm(session, url.searchParams.get('key') || ''));
    if (view === 'edit') return json(200, await editForm(session, url.searchParams.get('id') || ''));
    if (view === 'move') return json(200, await moveForm(session, url.searchParams.get('id') || ''));
    if (view === 'chats') return json(200, await clientChats(session, url.searchParams.get('id') || ''));
    if (view === 'export') {
      if (rateLimited(`sales-export:${session.email}`, 10, 60_000)) return json(429, { error: 'Too many downloads at once. Try again in a minute.' });
      return json(200, await salesExport(session, url.searchParams.get('key') || ''));
    }
    return json(400, { error: 'Unknown view.' });
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  if (rateLimited(`sales:${session.email}`, 60, 60_000)) return json(429, { error: 'Too many changes at once. Try again in a minute.' });
  const { body, error } = await readJson(request, 20_000);
  if (error) return error;
  const op = String(body.op || '');
  if (op === 'update') return json(200, await updateRecord(session, body));
  if (op === 'note') return json(200, await addNote(session, body));
  // These can change who may use a client portal (an account's status, a contact's email or account), so it follows at once.
  const change = { create: createRecord, edit: editRecord, move: moveRecord, link: linkRecords, unlink: unlinkRecords }[op];
  if (change) {
    const out = await change(session, body);
    if (await onPortals(op === 'create' ? out.id : body.id) || (body.to && await onPortals(body.to))) await syncPortals();
    return json(200, out);
  }
  if (op === 'chat-add') return json(200, await addChat(session, body));
  if (op === 'chat-remove') return json(200, await removeChat(session, body));
  if (op === 'close') return json(200, await closeDeal(session, body));
  return json(400, { error: 'Unknown op.' });
});
