import { select, insert, patch, remove, json, clean, UUID_RE } from './core.js';
import { selectAll, selectIn } from './paging.js';
import { canUseSales, SALES, KEY_OF, salesLists } from './sales.js';
import { loadItem, loadWorkAccess, canSeeSpace, isTeam } from './work.js';
import { opensKind } from './parts.js';
import { recordOf } from './sales-edit.js';
import { blockSender, letIn, spamSuspects } from './spam.js';
import { trashRecord, trashLine } from './trash-put.js';
import { STORAGE } from './portfolio-view.js';

/* The Trash (sql/044_core_trash.sql).
 *
 * MK, Dec 24, 2026: "can entries be removed, marked for delete on system.
 * perhaps a trash can feature would do."
 *
 * Deleting a CRM record or a Work item puts it here. It leaves every list,
 * count, search, calendar and report at once, with what hangs on it (notes,
 * links, its notebook, a Work item's sub-items) kept as it was, so Restore puts
 * back exactly what was there. Nothing is erased by itself: only a super admin's
 * Delete Forever does that.
 *
 * Mark as Spam is a delete that also remembers the sender (lib/spam.js), so the
 * next one from them comes straight here. Not Spam brings the lead back and
 * lets them in again.
 *
 * Nothing here is sent to ClickUp. While a record's list still lives there, its
 * copy there stays, and the copy into MKC Core leaves a trashed record alone
 * (core.tasks.trashed_at, lib/mirror.js).
 *
 * Who: managers and super admins for CRM records, as for the rest of Sales; for
 * a Work item, anyone who can open it, as for changing it. The Trash shows each
 * person only what they could open before it was deleted. Every delete, restore
 * and erase is in the audit log (tool 'core').
 *
 * Every function takes an optional db ({ select, insert, patch, remove }) so tests can pass a fake.
 */

const DB = { select, insert, patch, remove };
const bad = (message, status = 400, extra = {}) => json(status, { error: message, ...extra });
const MAX_AT_ONCE = 500;
const chunk = (list, size) => { const out = []; for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size)); return out; };
const OPEN = 'restored_at=is.null&erased_at=is.null';

async function audit(db, session, action, detail) {
  try {
    await db.insert('core', 'audit_log', [{ actor_person_id: session.personId || null, tool: 'core', action, entity: 'trash', entity_id: null, detail }]);
  } catch (e) { console.error('trash audit failed', e && e.message); }
}

/** Puts a Work item in the Trash with the sub-items still on it. */
async function trashItem(session, { item, project, space }, db) {
  const at = new Date().toISOString();
  const kids = [];
  for (let level = [item.id]; level.length && kids.length < 2000;) {
    const next = await selectIn(db, 'core', 'work_items', 'select=id,title&archived=eq.false', 'parent_id', level);
    kids.push(...next);
    level = next.map((k) => k.id);
  }
  const place = clean(`${space.name} › ${project.name}`, 300);
  await db.insert('core', 'trash', [trashLine(session.personId, { kind: 'item', entry_id: item.id, ref: item.id, type: 'item', name: clean(item.title, 500), place, space_id: space.id, deleted_at: at })]);
  for (const part of chunk(kids, 200)) await db.insert('core', 'trash', part.map((k) => trashLine(session.personId, { kind: 'item', entry_id: k.id, ref: k.id, type: 'item', name: clean(k.title, 500), place, space_id: space.id, with_id: item.id, deleted_at: at })));
  for (const part of chunk([item.id, ...kids.map((k) => k.id)], 150)) await db.patch('core', 'work_items', `id=in.(${part.join(',')})`, { archived: true, trashed_at: at });
  return 1 + kids.length;
}

/**
 * Deletes entries. body: { kind: 'record' | 'item', refs: [ids], reason?: 'deleted' | 'spam' }.
 * refs are the ids the screens use: a record's own id ("core:…" or ClickUp's), an item's.
 * Returns { done, ids (the Trash lines, for Undo), blocked, portal }.
 */
export async function deleteEntries(session, body, db = DB) {
  const refs = [...new Set((Array.isArray(body.refs) ? body.refs : [body.ref]).filter(Boolean).map(String))];
  if (!refs.length) throw bad('Choose what to delete.');
  if (refs.length > MAX_AT_ONCE) throw bad(`Delete up to ${MAX_AT_ONCE} at a time.`);
  const done = [];
  let blocked = 0;
  let portal = false;
  if (body.kind === 'record') {
    if (!canUseSales(session)) throw json(403, { error: 'Only managers and super admins can delete CRM records.' });
    const reason = body.reason === 'spam' ? 'spam' : 'deleted';
    for (const ref of refs) {
      let r;
      // One that someone else just deleted isn't a reason to stop.
      try { r = await recordOf(session, ref, db); } catch (e) { if (refs.length > 1 && e instanceof Response && e.status === 404) continue; throw e; }
      if (reason === 'spam') {
        if (r.key !== 'leads') throw bad('Only a lead can be marked as spam. Delete it instead.');
        blocked += await blockSender(r.row, session, db);
      }
      await trashRecord(session.personId, r.row, r.list, { reason, why: reason === 'spam' ? 'Marked as spam' : '' }, db);
      if (r.key === 'companies' || r.key === 'contacts') portal = true;
      done.push(ref);
    }
  } else if (body.kind === 'item') {
    const s = await loadWorkAccess(session, db);
    for (const ref of refs) {
      let r;
      try { r = await loadItem(s, ref, db); } catch (e) { if (refs.length > 1 && e instanceof Response && e.status === 404) continue; throw e; }
      await trashItem(session, r, db);
      done.push(ref);
    }
  } else throw bad('Say what kind of entry it is.');
  const rows = done.length ? (await Promise.all(chunk(done, 100).map((part) => db.select('core', 'trash', `select=id,ref&${OPEN}&with_id=is.null&ref=in.(${part.map((r) => encodeURIComponent(`"${r}"`)).join(',')})`)))).flat().filter(Boolean) : [];
  await audit(db, session, body.reason === 'spam' ? 'trash.spam' : 'trash.delete', { kind: body.kind, count: done.length, refs: done.slice(0, 50), blocked });
  return { done: done.length, ids: rows.map((r) => r.id), blocked, portal };
}

/** The open Trash lines this person may see. */
async function mine(session, db, more = '') {
  const s = await loadWorkAccess(session, db);
  const rows = await selectAll(db, 'core', 'trash', `select=*&${OPEN}${more}&order=deleted_at.desc,id.asc`, { max: 5000 });
  const spaceIds = [...new Set(rows.map((r) => r.space_id).filter(Boolean))];
  const spaces = spaceIds.length ? await selectIn(db, 'core', 'work_spaces', 'select=*', 'id', spaceIds) : [];
  const ok = new Set(spaces.filter((sp) => canSeeSpace(s, sp)).map((sp) => sp.id));
  return rows.filter((r) => (r.kind === 'record' ? canUseSales(session) && opensKind(session, (SALES[r.type] || {}).kind) : ok.has(r.space_id)));
}

/** What the Trash page shows. */
export async function trashPage(session, db = DB) {
  if (!isTeam(session)) throw json(403, { error: 'The Trash is open to the MKC team.' });
  const rows = await mine(session, db);
  const tops = rows.filter((r) => !r.with_id);
  const people = [...new Set(tops.map((r) => r.deleted_by).filter(Boolean))];
  const names = new Map((people.length ? await selectIn(db, 'core', 'people', 'select=id,full_name,email', 'id', people) : []).map((p) => [p.id, p.full_name || p.email]));
  const under = new Map();
  rows.filter((r) => r.with_id).forEach((r) => under.set(r.with_id, (under.get(r.with_id) || 0) + 1));
  const blocked = canUseSales(session) ? await db.select('core', 'blocked_senders', 'select=id,kind,shown,value,blocked_at,hits,last_hit_at&order=blocked_at.desc&limit=500') || [] : [];
  return {
    can_erase: session.role === 'super_admin',
    entries: tops.map((r) => ({
      id: r.id, kind: r.kind, type: r.type, one: r.kind === 'item' ? 'task' : SALES[r.type] ? SALES[r.type].one : 'record', name: r.name || 'Untitled', place: r.place,
      reason: r.reason, caught: r.caught, why: r.why, by: names.get(r.deleted_by) || '', at: r.deleted_at, with: under.get(r.entry_id) || 0
    })),
    blocked: blocked.map((b) => ({ id: b.id, kind: b.kind, shown: b.shown || b.value, at: b.blocked_at, hits: b.hits || 0, last_hit_at: b.last_hit_at || null }))
  };
}

async function chosen(session, body, db) {
  const all = await mine(session, db);
  const tops = all.filter((r) => !r.with_id);
  if (body.all === 'spam' || body.all === 'deleted') return { rows: tops.filter((r) => r.reason === body.all), all };
  const want = new Set((Array.isArray(body.ids) ? body.ids : [body.id]).filter((v) => UUID_RE.test(String(v || ''))));
  if (!want.size) throw bad('Choose something in the Trash.');
  const rows = tops.filter((r) => want.has(r.id));
  if (!rows.length) throw json(404, { error: 'That isn’t in the Trash any more.' });
  return { rows, all };
}

/** Puts entries back where they were. body: { ids }. A spam lead's sender is let in again. */
export async function restoreEntries(session, body, db = DB) {
  const { rows, all } = await chosen(session, body, db);
  const now = new Date().toISOString();
  const back = [];
  let portal = false;
  for (const r of rows) {
    const lines = [r.id];
    if (r.kind === 'record') {
      if (r.reason === 'spam') {
        const [row] = await db.select('core', 'tasks', `select=name,custom_fields,clickup_created_at&id=eq.${r.entry_id}`) || [];
        if (row) await letIn(row, db);
      }
      await db.patch('core', 'tasks', `id=eq.${r.entry_id}`, { trashed_at: null, gone: false });
      if (r.type === 'companies' || r.type === 'contacts') portal = true;
    } else {
      const kids = all.filter((k) => k.with_id === r.entry_id);
      lines.push(...kids.map((k) => k.id));
      for (const part of chunk([r.entry_id, ...kids.map((k) => k.entry_id)], 150)) await db.patch('core', 'work_items', `id=in.(${part.join(',')})`, { trashed_at: null, archived: false });
      // The task it was under is itself in the Trash (or erased): it comes back on its own.
      const [item] = await db.select('core', 'work_items', `select=id,parent_id&id=eq.${r.entry_id}`) || [];
      if (item && item.parent_id) {
        const [p] = await db.select('core', 'work_items', `select=id,archived&id=eq.${item.parent_id}`) || [];
        if (!p || p.archived) await db.patch('core', 'work_items', `id=eq.${item.id}`, { parent_id: null });
      }
    }
    for (const part of chunk(lines, 150)) await db.patch('core', 'trash', `id=in.(${part.join(',')})`, { restored_at: now, restored_by: session.personId || null });
    back.push({ kind: r.kind, name: r.name, href: r.kind === 'item' ? `#/work/i/${r.entry_id}` : `#/${r.type}/${encodeURIComponent(r.ref)}` });
  }
  await audit(db, session, 'trash.restore', { count: rows.length, refs: rows.slice(0, 50).map((r) => r.ref) });
  return { done: rows.length, back, portal };
}

/** Takes stored files away. One that can't be removed is only logged: nothing points at it any more. */
async function dropFiles(bucket, paths, storage) {
  for (const part of chunk(paths.filter(Boolean), 100)) {
    try { await storage(`/object/${bucket}`, { method: 'DELETE', body: JSON.stringify({ prefixes: part }) }); } catch (e) { console.error('trash: files stayed', bucket, e && e.message); }
  }
}

/** Super admins: erases entries for good. body: { ids } or { all: 'deleted' | 'spam' }. */
export async function eraseEntries(session, body, db = DB, storage = STORAGE) {
  if (session.role !== 'super_admin') throw json(403, { error: 'Only super admins can delete forever.' });
  const { rows, all } = await chosen(session, body, db);
  const now = new Date().toISOString();
  for (const r of rows) {
    const kids = r.kind === 'item' ? all.filter((k) => k.with_id === r.entry_id) : [];
    const entries = [r.entry_id, ...kids.map((k) => k.entry_id)];
    // Notebooks aren't tied to entries in the database, so they are taken off here; their pages, versions and files go with them.
    const books = (await Promise.all(chunk(entries, 100).map((part) => db.select('core', 'notebooks', `select=id&entry_kind=eq.${r.kind}&entry_id=in.(${part.join(',')})`)))).flat().filter(Boolean).map((n) => n.id);
    const files = [];
    if (books.length) files.push(['notebook-files', (await selectIn(db, 'core', 'notebook_files', 'select=id,path', 'notebook_id', books, { order: 'id.asc' })).map((f) => f.path)]);
    if (r.kind === 'item') files.push(['work-files', (await selectIn(db, 'core', 'work_files', 'select=id,path', 'item_id', entries, { order: 'id.asc' })).map((f) => f.path)]);
    for (const part of chunk(books, 100)) await db.remove('core', 'notebooks', `id=in.(${part.join(',')})`);
    if (r.kind === 'record') await db.remove('core', 'tasks', `id=eq.${r.entry_id}`);
    else for (const part of chunk(entries.reverse(), 100)) await db.remove('core', 'work_items', `id=in.(${part.join(',')})`);
    for (const part of chunk([r.id, ...kids.map((k) => k.id)], 150)) await db.patch('core', 'trash', `id=in.(${part.join(',')})`, { erased_at: now, erased_by: session.personId || null, name: '', why: '' });
    for (const [bucket, paths] of files) await dropFiles(bucket, paths, storage);
  }
  await audit(db, session, 'trash.erase', { count: rows.length, refs: rows.slice(0, 50).map((r) => r.ref) });
  return { done: rows.length };
}

/** Leads that look like spam, for a person to go through. */
export async function suspects(session, db = DB) {
  if (!canUseSales(session)) throw json(403, { error: 'Leads are open to managers and super admins.' });
  const leads = (await salesLists(db, session)).find((l) => l.kind === 'crm_leads');
  if (!leads) return { leads: [] };
  return { leads: (await spamSuspects(leads.id, db)).map(({ row, why }) => ({ id: row.clickup_id, name: row.name, status: row.status, at: row.clickup_created_at, why, email: ((row.custom_fields || []).find((f) => /email/i.test(f.name || '') && f.value) || {}).value || '' })) };
}

/** Leads someone looked at and kept: not pointed out as spam again. body: { refs }. */
export async function keepLeads(session, body, db = DB) {
  if (!canUseSales(session)) throw json(403, { error: 'Leads are open to managers and super admins.' });
  let n = 0;
  for (const ref of [...new Set((Array.isArray(body.refs) ? body.refs : []).map(String))].slice(0, MAX_AT_ONCE)) {
    let r;
    try { r = await recordOf(session, ref, db); } catch (e) { if (e instanceof Response) continue; throw e; }
    if (r.key !== 'leads') continue;
    const at = new Date().toISOString();
    // A line that was never in the Trash: it only says a person has decided.
    await db.insert('core', 'trash', [trashLine(session.personId, { kind: 'record', entry_id: r.row.id, ref: r.row.clickup_id, type: 'leads', name: clean(r.row.name, 500), place: 'Leads', reason: 'spam', why: 'Kept', deleted_at: at, restored_at: at, restored_by: session.personId || null })]);
    n++;
  }
  return { done: n };
}

/** Lets one blocked address or number in again. */
export async function unblock(session, id, db = DB) {
  if (!canUseSales(session)) throw json(403, { error: 'Only managers and super admins can change this.' });
  if (!UUID_RE.test(String(id || ''))) throw bad('Choose an address.');
  await db.remove('core', 'blocked_senders', `id=eq.${id}`);
  await audit(db, session, 'trash.unblock', { id });
  return { done: true };
}
