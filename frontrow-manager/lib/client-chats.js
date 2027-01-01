import { select, insert, rpc, json, clean } from './core.js';
import { canUseSales } from './sales.js';
import { recordOf } from './sales-edit.js';
import { doorKey, office } from './office-gate.js';

/* The AI chats about a client, on its page (MK, Jan 1, 2027).
 *
 * The chats are kept once, in the office's library (Supabase project
 * mkp-tools, migration office_library_clients): a title, a link, one line, and
 * the tag that says which record here they're about. MKC Core keeps nothing of
 * them. It reads and tags through the door it already has to the office
 * (lib/office-gate.js, sql/055); the key stays on the server.
 *
 * For those who see Sales: managers and super admins. The office never gives
 * out a personal or hidden chat, or one without a tag. Nothing here reaches
 * Frontrow, and no assistant or AI is given the list.
 *
 *   clientChats(session, id)          chats tagged with this record, or with one linked to it
 *   addChat(session, { id, link, title?, about?, move? })
 *   removeChat(session, { id, chat, client? })   takes the tag off; the chat stays in the library
 */

const DB = { select, insert, rpc };
const bad = (error, status = 400, more = {}) => json(status, { error, ...more });

/** Where a chat can live: its name here and the sites its links are on. Kept in step with the office's LIB_SRC. */
export const SOURCES = {
  claude: ['Claude', ['claude.ai']], claude_second: ['Claude', ['claude.ai']], perplexity: ['Perplexity', ['perplexity.ai', 'www.perplexity.ai']],
  chatgpt: ['ChatGPT', ['chatgpt.com', 'www.chatgpt.com']], other: ['Another tool', null]
};

/** What a pasted link is: { source, external_id, link }, or null when it isn't one chat's https address. As the office reads links. */
export function chatFromLink(value) {
  let u;
  try { u = new URL(String(value || '').trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const source = Object.keys(SOURCES).find((k) => SOURCES[k][1] && SOURCES[k][1].includes(u.hostname)) || 'other';
  const tail = u.pathname.split('/').filter(Boolean).pop() || '';
  const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.exec(tail);
  // claude.ai/new and the like are a place to start, not a chat.
  if (source === 'claude' && !uuid && !/^session_\w+$/.test(tail)) return null;
  const external = source === 'other' ? u.hostname + u.pathname : uuid ? uuid[0].toLowerCase() : tail;
  return external ? { source, external_id: external.slice(0, 200), link: (u.origin + u.pathname).slice(0, 500) } : null;
}

/** A chat's link, only when it's https and on its own tool's site. */
function safeLink(c) {
  try {
    const u = new URL(c.link), hosts = (SOURCES[c.source] || SOURCES.other)[1];
    return u.protocol === 'https:' && !u.username && !u.password && (!hosts || hosts.includes(u.hostname)) ? u.href : null;
  } catch { return null; }
}

async function chatRecord(session, id, db) {
  if (!canUseSales(session)) throw bad('Chats are open to managers and super admins for now.', 403);
  const r = await recordOf(id, db);
  if (r.key === 'crm-tasks') throw bad('Chats are kept on accounts, contacts, deals and leads.');
  return r;
}

/** The records linked to this one, either way: id → name. */
async function linked(row, db) {
  const out = await db.select('core', 'task_links', `select=to_clickup_id&from_task_id=eq.${row.id}`) || [];
  const back = await db.select('core', 'task_links', `select=from_task_id&to_clickup_id=eq.${encodeURIComponent(row.clickup_id)}`) || [];
  const names = new Map();
  const add = async (filter) => (await db.select('core', 'tasks', `select=clickup_id,name&gone=eq.false&${filter}`) || []).forEach((t) => t.clickup_id !== row.clickup_id && names.set(t.clickup_id, t.name));
  const to = [...new Set(out.map((l) => l.to_clickup_id))].slice(0, 99), from = [...new Set(back.map((l) => l.from_task_id))].slice(0, 99);
  // Quoted: a record made in MKC Core has a ":" in its id, which PostgREST reserves in lists.
  if (to.length) await add(`clickup_id=in.(${to.map((i) => encodeURIComponent(`"${i}"`)).join(',')})`);
  if (from.length) await add(`id=in.(${from.join(',')})`);
  return names;
}

/** { ready, down, chats }. ready: the office has this switched on. down: it couldn't be read just now. */
export async function clientChats(session, id, { db = DB, fetchImpl = fetch } = {}) {
  const { row } = await chatRecord(session, id, db);
  const key = await doorKey(db);
  if (!key) return { ready: false, down: false, chats: [] };
  const near = await linked(row, db);
  let rows;
  try { rows = await office('office_core_client_chats', { p_key: key, p_refs: [row.clickup_id, ...near.keys()].slice(0, 100) }, fetchImpl); } catch (e) {
    console.error('client chats not read', e && e.message);
    return { ready: e.status !== 404, down: e.status !== 404, chats: [] };
  }
  return {
    ready: true, down: false,
    chats: (Array.isArray(rows) ? rows : []).map((c) => ({
      id: c.id, title: clean(c.title, 200) || 'Untitled chat', link: safeLink(c), about: clean(c.summary, 300), where: (SOURCES[c.source] || SOURCES.other)[0], at: c.at,
      client: c.client, from: c.client === row.clickup_id ? null : near.get(c.client) || null
    }))
  };
}

const WHY = {
  title: [400, 'Give it a title. The library doesn’t have this chat yet.'], private: [409, 'That chat is kept out of MKC Core. MK can change that in the office’s library.'],
  secret: [400, 'That looks like it holds a password or a key. Leave it out.']
};

async function call(fn, args, db, fetchImpl) {
  const key = await doorKey(db);
  if (!key) throw bad('Chats aren’t switched on yet.', 503);
  try { return await office(fn, { p_key: key, ...args }, fetchImpl); } catch (e) { console.error(fn, 'failed', e && e.message); throw bad('The office’s library didn’t answer. Try again in a minute.', 502); }
}
const audit = (db, session, action, row, detail) => db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'sales', action, entity: 'task', entity_id: row.clickup_id, detail })
  .catch((e) => console.error('chat audit failed', e && e.message));

/** Tags a chat with this record by its link. One the library doesn't have is added to it, with a title. */
export async function addChat(session, body, { db = DB, fetchImpl = fetch } = {}) {
  const { row } = await chatRecord(session, body.id, db);
  const chat = chatFromLink(body.link);
  if (!chat) throw bad('Paste the chat’s own address, starting with https://.');
  const out = await call('office_core_client_chat_add', {
    p_client: row.clickup_id, p_client_name: clean(row.name, 200), p_source: chat.source, p_external_id: chat.external_id, p_link: chat.link,
    p_title: clean(body.title, 200), p_summary: clean(body.about, 300), p_move: body.move === true
  }, db, fetchImpl);
  if (out && out.why === 'taken') throw bad(`That chat is on ${clean(out.client_name, 200) || 'another client'} now. Tick Move It Here to move it.`, 409, { why: 'taken' });
  if (!out || !out.ok) { const [status, message] = WHY[out && out.why] || [502, 'The library didn’t take it. Try again.']; throw bad(message, status, { why: (out && out.why) || null }); }
  await audit(db, session, 'chat.add', row, { chat: out.id, moved: body.move === true });
  return { ok: true, id: out.id, title: clean(out.title, 200) };
}

/** Takes the chat off the record it's tagged with. */
export async function removeChat(session, body, { db = DB, fetchImpl = fetch } = {}) {
  const { row } = await chatRecord(session, body.id, db);
  const chat = Number(body.chat);
  if (!Number.isSafeInteger(chat) || chat < 1) throw bad('Which chat?');
  // A chat shown from a linked record comes off that one.
  const client = body.client && body.client !== row.clickup_id ? String(body.client) : row.clickup_id;
  if (client !== row.clickup_id && !(await linked(row, db)).has(client)) throw bad('That chat isn’t on this record.');
  const out = await call('office_core_client_chat_remove', { p_id: chat, p_client: client }, db, fetchImpl);
  if (!out || !out.ok) throw bad('That chat isn’t on this record any more. Refresh to see the list as it is.', 409);
  await audit(db, session, 'chat.remove', row, { chat });
  return { ok: true };
}
