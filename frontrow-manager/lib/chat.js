import { select, insert, patch, rpc, json, clean, UUID_RE } from './core.js';
import { can } from './access.js';
import { canOpenWork, canSeeSpace, loadWorkAccess, createItem } from './work.js';
import { notify, superAdminIds } from './push.js';

/* MKC Core — Team Chat (sql/051; MK, Dec 27, 2026): rooms and direct messages
 * for the team and the digital team, in a panel over any page (js/chat.js).
 *
 * Chat is for talk and nudges. Work stays in Work items, decisions in the
 * question cards, hand-offs between assistants in core.office_hand. A message
 * is never a yes, and MKC Core never posts one by itself.
 *
 * Who may read or write what is decided in the database, by the core.chat_*
 * functions, from the person the sign-in or the key belongs to. This file only
 * passes that person on, adds what they may see of a linked task, and sends
 * the notification. The chat has its own sign-in check (requireChat in
 * lib/auth.js): a role in MKC Core doesn't open it, and it opens nothing else.
 *
 *   overview(session)                 rooms with what's unread, who you may write to, what you can do
 *   count(session)                    { unread, tagged } for the button
 *   readRoom(session, { room, before, since })   messages, and the rooms again while the panel asks
 *   wakeLines / wakeAdmin             wake-ups (sql/053): what happened under a tag, and the switches
 *   here(session, place) / leave(personId)       who's here (sql/057): 'chat', 'core' or 'out', and an assistant's last look
 *   act(session, body)                everything that changes something (see api/chat.js)
 *   postAs / reactAs / unreadFor (personId, …)   for a bot with its own key (api/chat-connector.js) */

const DB = { select, insert, patch, rpc };
const bad = (error, status = 400) => json(status, { error });

/** A database function's answer; its own refusals ("chat: …") come back as plain words. */
async function ask(db, fn, args) {
  try {
    return await db.rpc('core', fn, args);
  } catch (e) {
    let said = null;
    try { said = JSON.parse(e.body); } catch { /* not ours */ }
    const text = said && /^chat: /.test(said.message || '') ? said.message.slice(6) : null;
    if (text) throw json(e.status >= 400 && e.status < 500 ? e.status : 400, { error: text });
    if (e.status === 404 && said && said.code === 'PGRST202') throw json(503, { error: 'Team Chat isn’t set up yet.', code: 'not_ready' });
    throw e;
  }
}

/** Rooms, people and messages are managed by super admins, and not while one previews another role. */
export const isChatAdmin = (session) => session.realRole === 'super_admin' && !session.previewing && can(session.role, 'manageTeam');
const needAdmin = (session) => { if (!isChatAdmin(session)) throw bad('Only super admins can do that.', 403); };
const id = (v, what) => { if (!UUID_RE.test(String(v || ''))) throw bad(`Choose ${what}.`); return v; };
const msg = (v) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1) throw bad('Choose a message.'); return n; };

/** What this person may see of the tasks linked to these messages: title and status, or that they can't open it. */
export async function withTasks(session, messages, db = DB) {
  const ids = [...new Set(messages.map((m) => m.item).filter(Boolean))];
  if (!ids.length) return messages;
  const seen = new Map();
  if (canOpenWork(session)) {
    await loadWorkAccess(session, db);
    const items = await db.select('core', 'work_items', `select=id,title,status,status_type,closed,archived,project_id&id=in.(${ids.join(',')})`) || [];
    const projects = items.length ? await db.select('core', 'work_projects', `select=id,space_id,archived&id=in.(${[...new Set(items.map((i) => i.project_id))].join(',')})`) || [] : [];
    const spaces = projects.length ? await db.select('core', 'work_spaces', `select=*&id=in.(${[...new Set(projects.map((p) => p.space_id))].join(',')})`) || [] : [];
    for (const i of items) {
      const p = projects.find((x) => x.id === i.project_id);
      const s = p && !p.archived && spaces.find((x) => x.id === p.space_id);
      if (s && !i.archived && canSeeSpace(session, s)) seen.set(i.id, { id: i.id, title: i.title, status: i.status, closed: Boolean(i.closed) });
    }
  }
  return messages.map((m) => (m.item ? { ...m, item: seen.get(m.item) || { locked: true } } : m));
}

/** Where this person is now, 'chat' or 'core', written down, and how everyone they share a room with is:
 *  [{ id, in: 'chat' | 'core' | 'out' | 'bot', at? }]. Null before sql/057, or when it fails: the chat goes on without. */
async function here(session, place, db) {
  try { return await ask(db, 'chat_here', { p_me: session.personId, p_in: place === 'core' ? 'core' : 'chat' }); } catch (e) {
    if (!(e instanceof Response && [403, 503].includes(e.status))) console.error('who is here failed', e && e.message);
    return null;
  }
}

/** Signed out: gray at once, instead of a few minutes later. Never in the way of signing out. */
export async function leave(personId, db = DB) {
  if (!personId) return;
  try { await ask(db, 'chat_here', { p_me: personId, p_in: 'out' }); } catch { /* it turns gray by itself */ }
}

export async function overview(session, db = DB, place = 'chat') {
  const rooms = await ask(db, 'chat_rooms_for', { p_me: session.personId });
  return {
    me: session.personId, rooms, here: await here(session, place, db),
    people: await ask(db, 'chat_people', { p_me: session.personId, p_admin: isChatAdmin(session) }),
    can: { admin: isChatAdmin(session), work: canOpenWork(session) }
  };
}

export async function count(session, db = DB) {
  const [rooms] = await Promise.all([ask(db, 'chat_rooms_for', { p_me: session.personId }), here(session, 'core', db)]);
  return { unread: rooms.reduce((n, r) => n + r.unread, 0), tagged: rooms.reduce((n, r) => n + (r.kind === 'dm' ? r.unread : r.mentions), 0) };
}

export async function readRoom(session, { room, before = null, since = null, place = 'chat' }, db = DB) {
  id(room, 'a room');
  if (since && Number.isNaN(Date.parse(since))) throw bad('That isn’t a time.');
  const d = await ask(db, 'chat_read', { p_me: session.personId, p_room: room, p_before: before ? msg(before) : null, p_since: since || null, p_limit: since ? 100 : 50 });
  const [messages, wakes, who] = await Promise.all([withTasks(session, d.messages, db), wakeLines(session, room, db), before ? null : here(session, place, db)]);
  const out = { ...d, messages, wakes, here: who };
  // The panel asks every few seconds with `since`: one answer keeps the room list right too.
  if (since) out.rooms = await ask(db, 'chat_rooms_for', { p_me: session.personId });
  return out;
}

/** Under a message that tags a bot: whether it was woken, and whether it has read it. Never in the way of the messages. */
async function wakeLines(session, room, db) {
  try { return await ask(db, 'wake_lines', { p_me: session.personId, p_room: room }); } catch (e) {
    if (!(e instanceof Response && e.status === 503)) console.error('wake lines failed', e && e.message);
    return [];
  }
}

export async function longText(session, message, db = DB) {
  return ask(db, 'chat_long', { p_me: session.personId, p_message: msg(message) });
}

/** Tells the people a message was for: once for each room until they read it (the database keeps count). */
async function tell(d, room, db, opts) {
  if (!d.tell || !d.tell.length) return;
  const m = d.message;
  await notify(d.tell, { kind: 'chat', title: clean(d.title, 120), body: clean(String(m.text || (m.long && m.long.title) || '').replace(/\s+/g, ' '), 200), url: `/#/chat/${room}` }, opts || { db });
}

export async function send(session, b, db = DB, opts = null) {
  const room = id(b.room, 'a room');
  if (b.item) {
    // Only a task the writer can open may be linked.
    const [seen] = await withTasks(session, [{ item: id(b.item, 'a task') }], db);
    if (seen.item.locked) throw bad('You can’t open that task, so you can’t link it.', 403);
  }
  const d = await ask(db, 'chat_send', {
    p_me: session.personId, p_room: room, p_text: String(b.text || '').slice(0, 5000), p_long: String(b.long || '').slice(0, 40000), p_long_title: String(b.longTitle || '').slice(0, 200),
    p_reply: b.reply ? msg(b.reply) : null, p_item: b.item || null, p_via: 'app', p_ref: /^[A-Za-z0-9-]{8,60}$/.test(b.ref || '') ? b.ref : null
  });
  await tell(d, room, db, opts);
  const [message] = await withTasks(session, [d.message], db);
  return { message };
}

/** Make a Task: a Work item the normal way, then the message points to it. */
async function makeTask(session, b, db) {
  const message = msg(b.message);
  // First, so a message that can't take a task never leaves a stray one behind.
  const [before] = (await ask(db, 'chat_read', { p_me: session.personId, p_room: id(b.room, 'a room'), p_before: message + 1, p_since: null, p_limit: 1 })).messages;
  if (!before || before.id !== message || before.removed) throw bad('That message isn’t here any more.', 404);
  if (before.item) throw bad('That message has a task already.', 409);
  const item = await createItem(session, { project: b.project, title: b.title, body: b.body, due: b.due || undefined, assignees: Array.isArray(b.assignees) ? b.assignees : [] }, db);
  const m = await ask(db, 'chat_link', { p_me: session.personId, p_message: message, p_item: item.id });
  const [shown] = await withTasks(session, [m], db);
  return { message: shown, item: { id: item.id, title: item.title } };
}

export async function act(session, b, db = DB) {
  const me = session.personId;
  switch (b.op) {
    case 'send': return send(session, b, db);
    case 'read': return ask(db, 'chat_seen', { p_me: me, p_room: id(b.room, 'a room'), p_upto: b.upto ? msg(b.upto) : null });
    case 'edit': {
      if (typeof b.text !== 'string') throw bad('Write something, or remove the message.');
      const [message] = await withTasks(session, [await ask(db, 'chat_change', { p_me: me, p_message: msg(b.message), p_text: b.text.slice(0, 5000), p_admin: false })], db);
      return { message };
    }
    case 'remove': return { message: await ask(db, 'chat_change', { p_me: me, p_message: msg(b.message), p_text: null, p_admin: isChatAdmin(session) }) };
    // One of the six in sql/057. It tells nobody, and it is never a yes.
    case 'react': {
      const [message] = await withTasks(session, [await ask(db, 'chat_react', { p_me: me, p_message: msg(b.message), p_emoji: String(b.emoji || '').slice(0, 16), p_on: b.on !== false })], db);
      return { message };
    }
    case 'dm': {
      const other = id(b.person, 'someone');
      // Only someone they already share a room with; anyone in the chat for a super admin.
      const people = await ask(db, 'chat_people', { p_me: me, p_admin: isChatAdmin(session) });
      if (!people.some((p) => p.id === other)) throw bad('They aren’t in Team Chat.', 404);
      return { room: await ask(db, 'chat_dm', { p_me: me, p_other: other }) };
    }
    case 'task': return makeTask(session, b, db);
    case 'room': needAdmin(session); return { room: await ask(db, 'chat_room_save', { p_by: me, p_room: b.room ? id(b.room, 'a room') : null, p_name: clean(b.name, 200), p_topic: clean(b.topic, 300), p_shared: b.shared === true, p_archived: b.archived === true }) };
    case 'member': needAdmin(session); return { on: await ask(db, 'chat_member_set', { p_by: me, p_room: id(b.room, 'a room'), p_person: id(b.person, 'someone'), p_on: b.on === true }) };
    case 'switch': needAdmin(session); return { on: await switchChat(session, b.person, b.on === true, db) };
    // Wake-ups (sql/053). An address and a key go straight into Supabase Vault; nothing gives them back.
    case 'wake-key': needAdmin(session); return { set: await ask(db, 'wake_key_save', { p_by: me, p_code: clean(b.bot, 24), p_way: b.way === 'claude' ? 'claude' : 'grok', p_url: String(b.url || '').slice(0, 500), p_key: String(b.key || '').slice(0, 500) }) };
    case 'wake-switch': needAdmin(session); return { on: await ask(db, 'wake_switch', { p_by: me, p_code: b.bot ? clean(b.bot, 24) : null, p_on: b.on === true, p_next_look: typeof b.nextLook === 'string' ? clean(b.nextLook, 60) : null }) };
    case 'wake-test': needAdmin(session); return { state: await ask(db, 'wake_test', { p_by: me, p_code: clean(b.bot, 24) }) };
    default: throw bad('Unknown action.');
  }
}

export async function adminView(session, db = DB) {
  needAdmin(session);
  const d = await ask(db, 'chat_admin', {});
  // The owners named in the server's settings have a role without a row for it.
  const owners = await superAdminIds(db);
  let wake = null;
  try { wake = await ask(db, 'wake_admin', {}); } catch (e) { if (!(e instanceof Response && e.status === 503)) throw e; }
  return { ...d, wake, people: d.people.map((p) => ({ ...p, only: p.only && !owners.includes(p.id) })) };
}

/** The Chat switch for a person or an assistant. The caller has checked who asks. */
export async function switchChat(session, person, on, db = DB) {
  return ask(db, 'chat_switch', { p_by: session.personId, p_person: id(person, 'someone'), p_on: on });
}

/* ---- a bot with its own key (api/chat-connector.js) ---- */

export const unreadFor = (person, db = DB) => ask(db, 'chat_unread_for', { p_me: person });
export const recentFor = (person, room, limit, db = DB) => ask(db, 'chat_recent_for', { p_me: person, p_room: room, p_limit: limit });
export const seenFor = (person, room, upto, db = DB) => ask(db, 'chat_seen', { p_me: person, p_room: room, p_upto: upto });
export const reactAs = (person, message, emoji, on, db = DB) => ask(db, 'chat_react', { p_me: person, p_message: msg(message), p_emoji: String(emoji || '').slice(0, 16), p_on: on !== false });
export async function postAs(person, { room, text, long = '', longTitle = '', reply = null, ref = null }, db = DB, opts = null) {
  const d = await ask(db, 'chat_send', { p_me: person, p_room: room, p_text: text, p_long: long, p_long_title: longTitle, p_reply: reply, p_item: null, p_via: 'key', p_ref: ref });
  await tell(d, room, db, opts);
  return d;
}
