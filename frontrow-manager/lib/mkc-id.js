import { select, clean } from './core.js';
import { canUseWork, canOpenWork, canSeeSpace, loadWorkAccess, loadItem } from './work.js';
import { SALES, KEY_OF } from './sales.js';
import { notebookView, pageView } from './notebooks.js';
import { oneEvent } from './events.js';

/* MKC IDs (sql/064_core_mkc_ids.sql): finding the record an ID belongs to.
 *
 * Every lead, deal, contact, account, CRM task, Work task, project, notebook,
 * notebook page and event has one. A record from ClickUp keeps its ClickUp ID;
 * one made here gets "mkc" and 8 random characters from the database.
 *
 * An ID is a label, never a key. This only answers someone who is signed in,
 * and only with what they could already open: every kind goes through the same
 * check as its own page. An ID that isn't there, one in the Trash and one they
 * may not open all get the same answer. */

const DB = { select };

/** The ID in what someone typed or pasted: the ID itself, MKC Core's own link to it (/t/…) or ClickUp's. '' when it can't be one. */
export function idIn(text) {
  const t = clean(text, 300).trim();
  const link = /^https?:\/\/[^\s/]+\/(?:#\/)?t\/(?:\d+\/)?([^\s/?#]+)/i.exec(t);
  let id = link ? link[1] : t;
  try { id = decodeURIComponent(id); } catch { /* as typed */ }
  id = id.toLowerCase();
  return /^(core:[0-9a-f]{32}|[a-z0-9]{5,32})$/.test(id) ? id : '';
}

const fine = async (p) => { try { return await p; } catch (e) { if (e instanceof Response && [400, 403, 404].includes(e.status)) return null; throw e; } };

async function record(session, id, db) {
  if (!canUseWork(session)) return null;
  const [row] = await db.select('core', 'tasks', `select=id,clickup_id,mkc_id,name,status,list_id&id=eq.${id}&gone=eq.false`) || [];
  const [list] = row ? await db.select('core', 'lists', `select=id,kind&id=eq.${row.list_id}`) || [] : [];
  const key = list && KEY_OF[list.kind];
  return key ? { kind: 'record', mkc_id: row.mkc_id, title: row.name, meta: [SALES[key].one, row.status].filter(Boolean).join(' · '), href: `#/${key}/${encodeURIComponent(row.clickup_id)}` } : null;
}
async function item(session, id, db) {
  const r = await fine(loadItem(session, id, db));
  return r ? { kind: 'item', mkc_id: r.item.mkc_id, title: r.item.title, meta: `task · ${r.space.name} › ${r.project.name}`, href: `#/work/i/${r.item.id}` } : null;
}
async function project(session, id, db) {
  const [p] = await db.select('core', 'work_projects', `select=id,name,space_id,mkc_id&id=eq.${id}&archived=eq.false`) || [];
  const [s] = p ? await db.select('core', 'work_spaces', `select=*&id=eq.${p.space_id}`) || [] : [];
  return s && canSeeSpace(session, s) ? { kind: 'project', mkc_id: p.mkc_id, title: p.name, meta: `project · ${s.name}`, href: `#/work/p/${p.id}` } : null;
}
async function notebook(session, id, db) {
  const v = await fine(notebookView(session, id, db));
  const n = v && v.notebooks.find((b) => b.id === id);
  return n ? { kind: 'notebook', mkc_id: n.mkc_id, title: n.name, meta: `notebook · ${v.entry.name}`, href: `#/notebook/${id}` } : null;
}
async function page(session, id, db) {
  const v = await fine(pageView(session, id, { db }));
  return v ? { kind: 'page', mkc_id: v.page.mkc_id, title: v.page.title || 'Untitled', meta: `notebook page · ${v.entry.name}`, href: `#/notebook/${v.notebook.id}/${id}` } : null;
}
async function event(session, id, db) {
  const e = await fine(oneEvent(session, id, db));
  return e ? { kind: 'event', mkc_id: e.mkc_id, title: e.title, meta: `event · ${e.space}`, href: '#/work/t/calendar', event: e } : null;
}

/** The record an MKC ID belongs to, if this person may open it: { kind, mkc_id, title, meta, href, event? }, else null. */
export async function findByMkcId(session, text, db = DB) {
  const id = idIn(text);
  if (!id || !canOpenWork(session)) return null;
  let [m] = await db.select('core', 'mkc_ids', `select=*&id=eq.${encodeURIComponent(id)}`) || [];
  // The long id a record made here had before sql/064.
  if (!m) [m] = await db.select('core', 'mkc_ids', `select=*&was=eq.${encodeURIComponent(id)}`) || [];
  if (!m) return null;
  await loadWorkAccess(session, db);
  // A ClickUp task copied into both the CRM's lists and Work is one item with one ID: its record first, for those who can open it.
  return (m.task_id && await record(session, m.task_id, db))
    || (m.item_id && await item(session, m.item_id, db))
    || (m.project_id && await project(session, m.project_id, db))
    || (m.notebook_id && await notebook(session, m.notebook_id, db))
    || (m.page_id && await page(session, m.page_id, db))
    || (m.event_id && await event(session, m.event_id, db))
    || null;
}
