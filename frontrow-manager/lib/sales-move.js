import { fieldValue } from './sales-new.js';
import { insert, patch, select, remove, json, clean, cleanBlock } from './core.js';
import { clickupAvailable, cu } from './clickup.js';
import { mirrorConfig, logStamp, parseLog } from './mirror.js';
import { localPatch } from './local-change.js';
import { outboxReady, queue, flush, localCommentId } from './outbox.js';
import { isCoreRecord } from './list-home.js';
import { requireSales, recordOf, fieldsOf, signer } from './sales-edit.js';
import { offersFor } from './status-messages.js';

/* MKC Core — a lead's way out of Leads, and a deal's close, as the old CRM
 * does them.
 *
 * Move to Contacts: someone says what the person is (client, supporter…) and
 * the same record moves to Contacts, with its history, fields and links. A
 * lead that isn't a fit stays in Leads as Churned/Disqualified. While the
 * lists live in ClickUp the move is made there first, at once, and MKC Core
 * changes only if ClickUp did: a move can't wait in the queue, because the
 * nightly copy would find the record in neither list. A record made in MKC
 * Core, or lists that live here, just move here.
 *
 * Closed Won / Closed Lost: a deal gets the CRM's log line (deposit, balance,
 * terms, notes; or the reason), its Deposit and Remaining Balance amounts,
 * and the Closed / Won or Closed / Lost status (or Archived), all through the
 * Sales queue like any other change. A voided deal (called off, nothing owed)
 * is logged as Voided with its reason and goes to Archived.
 *
 * Managers and super admins, as for the rest of Sales. Audited (sales.move,
 * sales.close).
 */

const DB = { select, insert, patch, remove };
const bad = (message) => json(400, { error: message });

/** What a person can be, as the CRM offers it (Lead/Contact Type). */
export const MOVE_TYPES = ['Client', 'Potential Client', 'Supporter', 'Resource/Partner', 'High Value', 'Demo Prospect'];
const TYPE_FIELD = /^lead\s*\/\s*contact type$/i;

const valueOf = (row, test) => {
  const f = (row.custom_fields || []).find((x) => test.test(String(x.name || '')));
  return f && f.value !== null && f.value !== undefined && String(f.value).trim() ? f.value : null;
};
/** What a lead still needs before it can be a contact. */
export function missingForContact(row) {
  const out = [];
  if (!String(row.name || '').trim()) out.push('a name');
  if (!valueOf(row, /email/i) && !valueOf(row, /phone/i)) out.push('an email or phone');
  return out;
}
const statusLike = (list, test) => (list.statuses || []).map((s) => ({ name: String(s.name || s.status || ''), type: String(s.type || '') })).find((s) => test.test(s.name));
const asStatus = (s) => ({ status: s.name, status_type: s.type, closed: s.type === 'closed' || s.type === 'done' });

/** The Lead/Contact Type field: Contacts' own, else the lead's list's (the CRM shares it). */
async function typeFieldOf(dest, from, db, env) {
  const look = async (l) => (await fieldsOf(l, l.home === 'core' ? 'core' : 'clickup', db, env)).find((f) => TYPE_FIELD.test(f.name));
  return (dest && await look(dest)) || (from && await look(from)) || null;
}

async function listOfKind(kind, db) {
  const [l] = await db.select('core', 'lists', `select=*&active=eq.true&kind=eq.${kind}&limit=1`) || [];
  return l || null;
}

/** One log line on the record, saved here and queued for ClickUp. */
async function logLine(session, row, line, db) {
  const log = parseLog(line.split('\n')[0]);
  const commentId = localCommentId();
  const at = new Date().toISOString();
  await db.insert('core', 'task_comments', [{
    clickup_comment_id: commentId, task_id: row.id, author_clickup_id: null, author_name: signer(session),
    author_email: session.email ? String(session.email).toLowerCase() : null, body: line, posted_at: at,
    is_log: true, log_what: log.what, log_who: log.who, log_ai: false, log_when: log.when, synced_at: at
  }]);
  return queue({ task: row, change: 'note', payload: { text: line, comment_id: commentId }, personId: session.personId || null }, db);
}

async function audit(db, session, action, row, detail) {
  try {
    await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'sales', action, entity: 'task', entity_id: row.clickup_id, detail });
  } catch (e) { console.error('sales audit failed', e && e.message); }
}

async function sendNow(db, env, row, last, n) {
  try { await flush({ db, env, taskId: row.id, limit: n + 2, deadline: Date.now() + 15_000 }); } catch (e) { console.error('sales move: send failed', e && e.message); }
  const [e] = last ? await db.select('core', 'outbox', `select=state,last_error&id=eq.${last.id}`) || [] : [];
  return { state: e ? e.state : 'pending', error: e && e.state === 'failed' ? e.last_error || '' : undefined };
}

/** The Move to Contacts form: what the lead still needs, and the types to pick from. */
export async function moveForm(session, id, db = DB, env = process.env) {
  requireSales(session);
  const { row, list, key, home } = await recordOf(id, db);
  if (key !== 'leads') throw bad('Only a lead moves to Contacts.');
  const dest = await listOfKind('crm_contacts', db);
  const typeField = await typeFieldOf(dest, list, db, env);
  // ClickUp's field lists every choice; a copy knows only the ones records use, so all six are offered then.
  const fromClickUp = !isCoreRecord(row.clickup_id) && dest && dest.home !== 'core' && clickupAvailable(env);
  const offered = fromClickUp && typeField && typeField.options.length ? MOVE_TYPES.filter((t) => typeField.options.some((o) => o.name.toLowerCase() === t.toLowerCase())) : MOVE_TYPES;
  const current = [].concat(valueOf(row, TYPE_FIELD) || []).flatMap((v) => String(v).split(',')).map((v) => v.trim()).filter(Boolean);
  const notFit = statusLike(list, /churn|disqual/i);
  const why = !dest ? 'MKC Core doesn’t copy the Contacts list.'
    : !(await outboxReady(db)) ? 'Moving records needs MKC Core’s Sales queue (sql/010).'
    : !isCoreRecord(row.clickup_id) && (home === 'core') !== (dest.home === 'core') ? `${list.name} and ${dest.name} must both live in MKC Core, or both in ClickUp, to move a record between them.`
    : !isCoreRecord(row.clickup_id) && home === 'clickup' && !clickupAvailable(env) ? 'ClickUp isn’t connected, so the move can’t be made there.'
    : null;
  return {
    id: row.clickup_id, name: row.name, from: list.name, to: dest ? dest.name : 'Contacts',
    types: offered.length ? offered : MOVE_TYPES, current, missing: missingForContact(row),
    not_fit: notFit ? notFit.name : null, where: isCoreRecord(row.clickup_id) || home === 'core' ? 'core' : 'clickup',
    can_move: !why, why
  };
}

/** Moves the ClickUp task to the other list now, landing on `status`. Throws ClickUp's error. */
async function moveInClickUp(row, dest, status, env) {
  const opts = { env };
  const id = encodeURIComponent(row.clickup_id);
  const there = await cu(`/list/${encodeURIComponent(dest.clickup_list_id)}`, opts) || {};
  const target = (there.statuses || []).find((s) => String(s.status || '').toLowerCase() === status.toLowerCase());
  const now = await cu(`/task/${id}`, opts) || {};
  const body = { move_custom_fields: true };
  if (now.status && now.status.id && target && target.id) body.status_mappings = [{ source_status: now.status.id, destination_status: target.id }];
  await cu(`/workspaces/${encodeURIComponent(mirrorConfig(env).workspace)}/tasks/${id}/home_list/${encodeURIComponent(dest.clickup_list_id)}`, { ...opts, v3: true, method: 'PUT', body });
}

/**
 * body: { id, outcome: 'contact', types: [...] } moves a lead to Contacts;
 * { id, outcome: 'not_fit' } keeps it in Leads as Churned/Disqualified.
 * Returns { done, to: 'contacts'|'leads', status, state }.
 */
export async function moveRecord(session, body, db = DB, env = process.env) {
  requireSales(session);
  if (!(await outboxReady(db))) throw json(409, { error: 'Moving records needs MKC Core’s Sales queue (sql/010).', code: 'not_ready' });
  const { row, list, key, home } = await recordOf(body.id, db);
  if (key !== 'leads') throw bad('Only a lead moves to Contacts.');
  const who = signer(session);
  if (body.outcome === 'not_fit') {
    const st = statusLike(list, /churn|disqual/i);
    if (!st) throw bad(`${list.name} has no Churned/Disqualified status.`);
    const cols = localPatch(row, list, 'status', st.name);
    await db.patch('core', 'tasks', `id=eq.${row.id}`, { ...cols, clickup_updated_at: new Date().toISOString() });
    await queue({ task: row, change: 'status', payload: { value: st.name }, personId: session.personId || null }, db);
    const last = await logLine(session, row, `[LOG] Status → ${st.name.toUpperCase()} (not a fit) — ${who} | ${logStamp()}`, db);
    await audit(db, session, 'sales.move', row, { outcome: 'not_fit', status: st.name, home });
    return { done: true, to: 'leads', status: st.name, ...(await sendNow(db, env, row, last, 2)) };
  }
  if (body.outcome !== 'contact') throw bad('Say whether the lead moves to Contacts or isn’t a fit.');
  const types = [...new Set((Array.isArray(body.types) ? body.types : []).map((t) => clean(t, 60)).filter((t) => MOVE_TYPES.some((m) => m.toLowerCase() === t.toLowerCase())))]
    .map((t) => MOVE_TYPES.find((m) => m.toLowerCase() === t.toLowerCase()));
  if (!types.length) throw bad('Pick what the person is: at least one type.');
  const missing = missingForContact(row);
  if (missing.length) throw bad(`This lead needs ${missing.join(' and ')} before it can be a contact. Add it with Edit, then move it.`);
  const dest = await listOfKind('crm_contacts', db);
  if (!dest) throw json(409, { error: 'MKC Core doesn’t copy the Contacts list.' });
  const born = isCoreRecord(row.clickup_id);
  const destHome = dest.home === 'core' ? 'core' : 'clickup';
  if (!born && home !== destHome) throw json(409, { error: `${list.name} and ${dest.name} must both live in MKC Core, or both in ClickUp, to move a record between them.` });
  const landing = statusLike(dest, /^listed$/i) || statusLike(dest, /./);
  if (!landing) throw json(409, { error: `${dest.name} has no statuses in MKC Core’s copy.` });
  if (!born && home === 'clickup') {
    if (!clickupAvailable(env)) throw json(503, { error: 'ClickUp isn’t connected, so the move can’t be made there.' });
    try { await moveInClickUp(row, dest, landing.name, env); } catch (e) {
      console.error('sales move: ClickUp refused', e && e.message);
      throw json(502, { error: `ClickUp didn’t move it, so nothing changed: ${String((e && e.message) || 'no reason given').slice(0, 200)}` });
    }
  }
  // The record is in Contacts now (or only ever lived here): MKC Core's copy follows.
  const moved = { ...row, list_id: dest.id, ...asStatus(landing) };
  await db.patch('core', 'tasks', `id=eq.${row.id}`, { list_id: dest.id, ...asStatus(landing), clickup_updated_at: new Date().toISOString() });
  // Lists that live here know a field only once a record uses it; MKC Core then keeps its own.
  const typeField = (await typeFieldOf(dest, list, db, env)) || (born || destHome === 'core' ? { id: 'core-field:lead-contact-type', name: 'Lead/Contact Type', type: 'labels', options: [] } : null);
  let n = 0;
  if (typeField) {
    const payload = { field_id: typeField.id, name: typeField.name, type: typeField.type, value: typeField.type === 'labels' ? types : types[0] };
    const cols = localPatch(moved, dest, 'field', payload);
    if (cols) await db.patch('core', 'tasks', `id=eq.${row.id}`, cols);
    await queue({ task: moved, change: 'field', payload, personId: session.personId || null }, db);
    n++;
  }
  const last = await logLine(session, moved, `[LOG] Moved from ${list.name} to ${dest.name} as ${types.join(', ')} — ${who} | ${logStamp()}`, db);
  await audit(db, session, 'sales.move', row, { outcome: 'contact', types, from: list.kind, to: dest.kind, home: born ? 'core' : home });
  return { done: true, to: 'contacts', status: landing.name, types, offers: await offersFor('contacts', db), ...(await sendNow(db, env, moved, last, n + 1)) };
}

/** "$1,500" → 1500, as the CRM reads an amount; null when there's none. */
export function amount(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = parseFloat(String(v).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/**
 * body: { id, outcome: 'won'|'lost'|'void', archive?, deposit_made?, deposit?, balance?, terms?, notes?, reason? }.
 * Logs the CRM's Closed/Won or Closed/Lost line (or Voided), sets the amounts and the status.
 */
export async function closeDeal(session, body, db = DB, env = process.env) {
  requireSales(session);
  if (!(await outboxReady(db))) throw json(409, { error: 'Closing deals needs MKC Core’s Sales queue (sql/010).', code: 'not_ready' });
  const { row, list, key, home } = await recordOf(body.id, db);
  if (key !== 'pipeline') throw bad('Only a deal is closed won or lost, or voided.');
  const won = body.outcome === 'won';
  const voided = body.outcome === 'void';
  if (!won && !voided && body.outcome !== 'lost') throw bad('Say whether the deal was won, lost or voided.');
  // There's no Void status: a voided deal is archived, and its log line says why.
  const archive = voided || Boolean(body.archive);
  const st = archive ? statusLike(list, /^archived$/i) : statusLike(list, won ? /closed\s*\/?\s*won/i : /closed\s*\/?\s*lost/i);
  if (!st) throw bad(`${list.name} has no ${archive ? 'Archived' : won ? 'Closed / Won' : 'Closed / Lost'} status.`);
  const who = signer(session);
  const lines = [`[LOG] ${won ? 'Closed/Won' : voided ? 'Voided' : 'Closed/Lost'} — ${who} | ${logStamp()}`];
  const changes = [];
  if (won) {
    const depositMade = Boolean(body.deposit_made);
    const deposit = clean(body.deposit, 40);
    const balance = clean(body.balance, 40);
    const terms = clean(body.terms, 300);
    const notes = cleanBlock(body.notes || '', 2000);
    lines.push(`Deposit made: ${depositMade ? 'Yes' : 'No'}`);
    if (depositMade && deposit) lines.push(`Deposit amount: ${deposit}`);
    if (balance) lines.push(`Remaining balance: ${balance}`);
    if (terms) lines.push(`Balance terms: ${terms}`);
    // The CRM's Log Job: the date of service and the invoice status, on their fields when the list has them.
    const service = String(body.service_date || '');
    if (service && !/^\d{4}-\d{2}-\d{2}$/.test(service)) throw bad('Choose the date of service.');
    const invoice = clean(body.invoice, 40);
    if (service) lines.push(`Date of service: ${service}`);
    if (invoice) lines.push(`Invoice status: ${invoice}`);
    if (notes) lines.push(`Notes: ${notes}`);
    const fields = await fieldsOf(list, home, db, env);
    const money = (test) => fields.find((f) => (f.type === 'currency' || f.type === 'number') && test.test(f.name));
    const set = (f, v) => { if (f && v !== null) changes.push({ change: 'field', payload: { field_id: f.id, name: f.name, type: f.type, value: v } }); };
    if (depositMade) set(money(/deposit/i), amount(deposit));
    set(money(/remaining\s*balance|balance/i), amount(balance));
    const df = service && fields.find((f) => f.type === 'date' && /service\s*date|date\s*of\s*service/i.test(f.name));
    if (df) set(df, fieldValue(df, service).core);
    const inf = invoice && fields.find((f) => f.type === 'drop_down' && /invoice\s*status/i.test(f.name));
    const opt = inf && (inf.options || []).find((o) => o.name.toLowerCase() === invoice.toLowerCase());
    if (opt) set(inf, opt.name);
  } else {
    const reason = cleanBlock(body.reason || '', 2000);
    if (reason) lines.push(`Reason: ${reason}`);
  }
  if (st.name !== row.status) changes.push({ change: 'status', payload: { value: st.name } });
  let cur = { ...row };
  for (const c of changes) {
    const cols = localPatch(cur, list, c.change, c.change === 'field' ? c.payload : c.payload.value);
    if (cols) cur = { ...cur, ...cols };
  }
  await db.patch('core', 'tasks', `id=eq.${row.id}`, { custom_fields: cur.custom_fields, status: cur.status, status_type: cur.status_type, closed: cur.closed, clickup_updated_at: new Date().toISOString() });
  // The log line first, as the CRM posts it before the rest.
  const last = await logLine(session, row, lines.join('\n'), db);
  for (const c of changes) await queue({ task: row, change: c.change, payload: c.payload, personId: session.personId || null }, db);
  await audit(db, session, 'sales.close', row, { outcome: body.outcome, archive, status: st.name, set: changes.filter((c) => c.change === 'field').map((c) => c.payload.name), home });
  const sent = await sendNow(db, env, row, last, changes.length + 1);
  return { done: true, outcome: body.outcome, status: st.name, ...sent };
}
