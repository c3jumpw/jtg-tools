/* MKC Core — Team Chat (MK, Dec 27, 2026): rooms and direct messages for the
 * team and the digital team, in a panel on the right over any page. On a phone
 * it fills the screen. Someone with the chat and nothing else gets it as the
 * whole page. Data: /api/chat (lib/chat.js); who may see what is decided there.
 *
 *   mountChat(x)                 once per sign-in; keeps the count and the panel
 *   chatButton(x, mini) / chatTopButton(x)   the button beside Capture, and in the phone's top bar
 *   openChat(x, room?)           opens the panel, on a room if named
 *   chatPage(x, main, signOut)   the chat as the whole page
 *   closeChat() / forgetChat()   shut the panel; forget everything at sign-out
 *   chatAccess(x)                who is in the chat and its rooms (super admins)
 *
 * It asks for news every 5 seconds while it's open, once a minute for the
 * number on the button, and not at all while the tab is hidden. The same
 * asking says who's here (sql/057): the chat open is green, MKC Core open is
 * amber, neither is gray; ten minutes with nobody touching the page is amber
 * too. An assistant never signs in, so it has a mark of its own. */
import { moreMenu } from './ui.js';
import { askDialog } from './asks.js';
import { avatar } from './people.js';

const OPEN_EVERY = 5000, COUNT_EVERY = 60000;
const EDIT_FOR = 15 * 60000, UNTOUCHED = 10 * 60000;
const REACTIONS = [['👍', 'Thumbs up'], ['❤️', 'Heart'], ['😂', 'Funny'], ['🎉', 'Celebrate'], ['👀', 'Looking'], ['✅', 'Done']];
const LINK = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]/g;
const TASK_LINK = /#\/work\/(?:i|p\/[0-9a-f-]{36})\/([0-9a-f]{8}-[0-9a-f-]{27})/i;

const fresh = () => ({ x: null, on: false, page: false, el: null, data: null, room: null, messages: [], wakes: [], more: false, at: null, reply: null, editing: null, picking: null, shownTo: 0, here: null, drafts: new Map(), timer: null, busy: false, count: { unread: 0, tagged: 0 }, countAt: 0, seq: 0, lost: false });
let C = fresh();

const post = (body) => C.x.api('/api/chat', { method: 'POST', body });
const roomNow = () => (C.data ? C.data.rooms.find((r) => r.id === C.room) : null) || null;
const me = () => (C.data || {}).me;
const enabled = (x) => Boolean((x.me() || {}).chat);

/* ---------- who's here ---------- */

let touched = Date.now();
if (typeof document !== 'undefined') for (const e of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) document.addEventListener(e, () => { touched = Date.now(); }, { passive: true, capture: true });
const place = () => (Date.now() - touched > UNTOUCHED ? 'core' : 'chat');

const ORDER = ['chat', 'core', 'bot', 'out'];
const hereNow = (id) => (C.here && C.here.get(id)) || { in: 'out' };
/** What the mark means, in words: for the list, and for anyone who can't tell the colours apart. */
function hereWords(m) {
  const s = hereNow(m.id);
  if (m.on === false) return m.bot ? 'Switched off' : 'Chat is off for them';
  if (m.bot) return s.in === 'chat' ? 'Here now' : s.at ? `Comes by on its own schedule. Last here ${when(s.at)}` : 'Hasn’t been here yet';
  return { chat: 'In the chat', core: 'Idle: MKC Core is open' }[s.in] || 'Out';
}
/** The small mark on someone's picture or before their name. Null until the database can say (sql/057). */
function dot(m) {
  if (!C.here) return null;
  return C.x.h('i', { class: `chat-dot chat-dot-${hereNow(m.id).in}`, role: 'img', 'aria-label': hereWords(m), title: hereWords(m) });
}
/** Keeps what the server said. True when anyone's mark changes. */
function keepHere(list) {
  if (!list) return false;
  const next = new Map(list.map((p) => [p.id, p]));
  const same = C.here && C.here.size === next.size && [...next].every(([id, p]) => { const q = C.here.get(id); return q && q.in === p.in && q.at === p.at; });
  C.here = next;
  return !same;
}

/** Everyone in the room, with the mark and what it means. */
function whoIsHere() {
  const { h, modal } = C.x, r = roomNow();
  if (!r) return;
  const list = [...r.members].sort((a, b) => ORDER.indexOf(hereNow(a.id).in) - ORDER.indexOf(hereNow(b.id).in) || a.bot - b.bot || a.name.localeCompare(b.name));
  modal({
    title: r.kind === 'dm' ? 'Who’s here' : `Who’s in ${r.name}`, submitLabel: 'Done', cancel: false, onSubmit: async () => {},
    body: [h('ul', { class: 'chat-here-list' }, list.map((m) => h('li', {}, [
      face(m), h('span', { class: 'chat-here-name' }, [h('b', {}, m.id === me() ? `${m.name} (you)` : m.name), C.here ? h('small', {}, hereWords(m)) : null])
    ])))]
  });
}
const face = (m) => C.x.h('span', { class: 'chat-face' }, [avatar(C.x, m.name, m.id, 'sm'), dot(m)]);

/* ---------- the count and the buttons ---------- */

function paintCount() {
  const n = C.count.tagged || C.count.unread;
  for (const b of document.querySelectorAll('.chat-btn, .chat-top')) {
    const old = b.querySelector('.nav-count');
    if (old) old.remove();
    if (n) b.appendChild(C.x.h('span', { class: `nav-count${C.count.tagged ? '' : ' chat-quiet'}`, 'aria-label': C.count.tagged ? `${n} for you` : `${n} unread` }, n > 99 ? '99+' : String(n)));
  }
}

function countFromRooms() {
  if (!C.data) return;
  const r = C.data.rooms;
  C.count = { unread: r.reduce((n, a) => n + a.unread, 0), tagged: r.reduce((n, a) => n + (a.kind === 'dm' ? a.unread : a.mentions), 0) };
  C.countAt = Date.now();
  paintCount();
}

export function chatButton(x, mini) {
  if (!enabled(x)) return null;
  return x.h('button', { type: 'button', class: 'capture-btn chat-btn', 'data-tour': 'team-chat', title: mini ? 'Team Chat' : null, onclick: () => (C.on ? closeChat() : openChat(x)) }, [
    x.h('span', { class: 'icon' }, x.icon('chat')), x.h('span', { class: 'nav-label' }, 'Team Chat')
  ]);
}
export function chatTopButton(x) {
  return enabled(x) ? x.h('button', { type: 'button', class: 'chat-top', 'aria-label': 'Team Chat', onclick: () => openChat(x) }, x.icon('chat', 22)) : null;
}

/** Every page draw calls this: the button is new each time, the chat isn't. */
export function mountChat(x) {
  C.x = x;
  if (!enabled(x)) { closeChat(); return; }
  paintCount();
  if (!C.timer) tick(true);
}

export function forgetChat() {
  clearTimeout(C.timer);
  if (C.el) C.el.remove();
  document.body.classList.remove('chat-open');
  C = fresh();
}

/** The chat was the whole page and now it isn't: its parts go, so the panel can open again. */
export const forgetChatPage = () => { if (C.page) forgetChat(); };

/* ---------- asking for news ---------- */

function later() {
  clearTimeout(C.timer);
  C.timer = setTimeout(tick, C.on ? OPEN_EVERY : COUNT_EVERY);
}

async function tick(now) {
  clearTimeout(C.timer); C.timer = null;
  if (!C.x || !enabled(C.x)) return;
  // Hidden: nothing is asked. Coming back asks at once (below).
  if (document.visibilityState === 'hidden') { C.timer = null; return; }
  try {
    if (C.on) await news();
    else if (now === true || Date.now() - C.countAt >= COUNT_EVERY - 1000) { C.count = await C.x.api('/api/chat?view=count'); C.countAt = Date.now(); paintCount(); }
    if (C.lost) { C.lost = false; line(''); }
  } catch (e) {
    if (e.status === 401) return;
    // Switched off while it was open.
    if (e.status === 403) { shutOut(e); return; }
    if (C.on) { C.lost = true; line('Can’t reach the chat right now. Trying again…'); }
  }
  later();
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (C.x && document.visibilityState === 'visible') tick(true); });

function shutOut(e) {
  const x = C.x, page = C.page;
  const user = x.me();
  if (user) user.chat = false;
  forgetChat();
  if (page) location.reload(); else { x.toast(e.message, 'err'); x.renderApp(); }
}

async function news() {
  const seq = C.seq;
  if (!C.room) {
    const d = await C.x.api(`/api/chat?place=${place()}`);
    if (seq !== C.seq || C.room) return;
    const moved = keepHere(d.here), sum = (o) => JSON.stringify({ ...o, here: null });
    const changed = sum(d) !== sum(C.data);
    C.data = d; countFromRooms();
    if (changed || moved) drawList();
    return;
  }
  const d = await C.x.api(`/api/chat?view=room&id=${C.room}&since=${encodeURIComponent(C.at)}&place=${place()}`);
  if (seq !== C.seq) return;
  C.at = d.at;
  const roomsChanged = JSON.stringify(d.rooms) !== JSON.stringify(C.data.rooms);
  C.data.rooms = d.rooms;
  if (!roomNow()) { C.room = null; C.seq++; C.x.toast('You’re no longer in that room.'); draw(); return; }
  const wakesChanged = JSON.stringify(d.wakes || []) !== JSON.stringify(C.wakes);
  C.wakes = d.wakes || [];
  const changed = take(d.messages) || wakesChanged;
  const moved = keepHere(d.here);
  if (roomsChanged) countFromRooms();
  if (roomsChanged || moved) { drawList(); drawHead(); }
  if (changed) drawMessages();
  seen();
}

/** Puts what came into the messages kept here. True when anything is new or different. */
function take(list) {
  let changed = false;
  for (const m of list) {
    const i = C.messages.findIndex((q) => q.id === m.id);
    if (i < 0) { C.messages.push(m); changed = true; }
    else if (JSON.stringify(C.messages[i]) !== JSON.stringify(m)) { C.messages[i] = m; changed = true; }
  }
  if (changed) C.messages.sort((a, b) => a.id - b.id);
  return changed;
}

/** What's on the screen has been read. */
async function seen() {
  const r = roomNow(), last = C.messages[C.messages.length - 1];
  if (!r || !r.unread || !last || document.visibilityState === 'hidden' || !atEnd()) return;
  r.unread = 0; r.mentions = 0;
  countFromRooms(); drawList();
  try { await post({ op: 'read', room: r.id, upto: last.id }); } catch { /* asked again with the next news */ }
}

/* ---------- opening and closing ---------- */

export async function openChat(x, room = null) {
  C.x = x;
  if (!enabled(x)) { x.toast('Team Chat isn’t switched on for you.'); return; }
  if (!C.el) build(false);
  C.on = true;
  document.body.classList.add('chat-open');
  C.el.hidden = false;
  if (room && room !== C.room) await enter(room); else await start();
  const box = C.el.querySelector('.chat-write textarea') || C.el.querySelector('.chat-list a, .chat-list button');
  if (box && !matchMedia('(max-width: 800px)').matches) box.focus();
}

export function closeChat() {
  if (C.page || !C.on) return;
  keepDraft();
  C.on = false;
  C.seq++;
  document.body.classList.remove('chat-open');
  if (C.el) C.el.hidden = true;
  const b = document.querySelector('.chat-btn');
  if (b) b.focus();
  later();
}

/** The whole page, for someone with the chat and nothing else. */
export async function chatPage(x, main, signOut) {
  C.x = x; C.page = true; C.on = true;
  build(true, signOut);
  main.replaceChildren(C.el);
  const m = location.hash.match(/^#\/chat\/([0-9a-f-]{36})$/);
  if (m) await enter(m[1]); else await start();
}

async function start() {
  const seq = ++C.seq;
  draw();
  try {
    const d = await C.x.api('/api/chat');
    if (seq !== C.seq) return;
    keepHere(d.here); C.data = d; countFromRooms();
    // On a wide page both sides show, so a room opens by itself.
    if (!C.room && C.page && matchMedia('(min-width: 801px)').matches && d.rooms.length) { await enter(d.rooms[0].id); return; }
    if (C.room && roomNow()) { await enter(C.room); return; }
    C.room = null;
    draw(); later();
  } catch (e) { if (e.status === 403) shutOut(e); else { line(e.message); later(); } }
}

async function enter(room) {
  keepDraft();
  const seq = ++C.seq;
  Object.assign(C, { room, messages: [], wakes: [], more: false, at: null, reply: null, editing: null, picking: null, shownTo: 0 });
  try {
    if (!C.data) { draw(); C.data = await C.x.api('/api/chat'); if (seq !== C.seq) return; keepHere(C.data.here); }
    draw();
    const d = await C.x.api(`/api/chat?view=room&id=${room}`);
    if (seq !== C.seq) return;
    Object.assign(C, { messages: d.messages, wakes: d.wakes || [], more: d.more, at: d.at });
    if (keepHere(d.here)) { drawList(); drawHead(); }
    drawMessages(true); seen(); later();
  } catch (e) {
    if (seq !== C.seq) return;
    if (e.status === 403) { shutOut(e); return; }
    C.room = null; draw(); C.x.toast(e.message, 'err'); later();
  }
}

/* ---------- drawing ---------- */

function build(page, signOut) {
  const { h } = C.x;
  C.el = h('section', { class: `chat-panel${page ? ' chat-whole' : ''}`, 'aria-label': 'Team Chat', role: page ? null : 'dialog' }, [
    h('div', { class: 'chat-side' }, [
      h('header', { class: 'chat-head' }, [
        h('h2', {}, 'Team Chat'),
        h('div', { class: 'chat-tools' }, [
          h('button', { type: 'button', class: 'tool-btn chat-who', title: 'Rooms and Access', 'aria-label': 'Rooms and Access', hidden: true, onclick: () => chatAccess(C.x) }, C.x.icon('admin')),
          // Someone with a role has a profile and settings too, though no other part is on.
          page && C.x.me().role ? h('a', { class: 'btn btn-link btn-sm', href: '#/profile' }, 'My Profile') : null,
          page ? h('button', { type: 'button', class: 'btn btn-link btn-sm', onclick: () => { forgetChat(); signOut(); } }, 'Sign Out')
            : h('button', { type: 'button', class: 'tool-btn', title: 'Close', 'aria-label': 'Close Team Chat', onclick: closeChat }, '×')
        ])
      ]),
      h('div', { class: 'chat-list' })
    ]),
    h('div', { class: 'chat-room' })
  ]);
  C.el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.stopPropagation();
    if (C.picking) { C.picking = null; drawMessages(); } else if (C.editing) { C.editing = null; drawMessages(); } else if (C.reply) { C.reply = null; drawReply(); } else closeChat();
  });
  if (!page) document.body.appendChild(C.el);
}

function draw() {
  if (!C.el) return;
  C.el.classList.toggle('in-room', Boolean(C.room));
  drawList();
  drawRoom();
}

const line = (text) => { const el = C.el && C.el.querySelector('.chat-line'); if (el) el.textContent = text; };

const clock = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const daysAgo = (d) => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
/** The clock beside a message: its day is on the line above it. full: day, date and time, for a pointer resting on it. */
const timeOf = (iso, full) => (full ? new Date(iso).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : clock(new Date(iso)));
/** "7:02 PM" today, "Mon 7:02 PM" this week, "Dec 3" before that. */
function when(iso) {
  const d = new Date(iso), n = daysAgo(d);
  return n < 1 ? clock(d) : n < 7 ? `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${clock(d)}` : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
/** At the end of a line in the list, as short as it goes: "7:02 PM", "Mon", "Dec 3". */
function brief(iso) {
  const d = new Date(iso), n = daysAgo(d);
  return n < 1 ? clock(d) : n < 7 ? d.toLocaleDateString('en-US', { weekday: 'short' }) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
const dayOf = (iso) => new Date(iso).toDateString();
function dayWords(iso) {
  const d = new Date(iso), n = daysAgo(d);
  return n < 1 ? 'Today' : n === 1 ? 'Yesterday' : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}

function drawList() {
  if (!C.el) return;
  const { h } = C.x, box = C.el.querySelector('.chat-list');
  C.el.querySelector('.chat-who').hidden = !(C.data && C.data.can.admin);
  if (!C.data) { box.replaceChildren(h('p', { class: 'chat-empty' }, 'Loading…')); return; }
  const row = (r) => h('button', { type: 'button', class: 'chat-row', 'aria-current': r.id === C.room ? 'true' : null, onclick: () => enter(r.id) }, [
    r.kind === 'dm' ? face(r.members.find((m) => m.id !== me()) || { id: r.id, name: r.name }) : h('span', { class: 'chat-hash', 'aria-hidden': 'true' }, C.x.icon(r.shared ? 'assistants' : 'accounts', 17)),
    h('span', { class: 'chat-row-text' }, [
      h('span', { class: `chat-row-name${r.unread ? ' chat-new' : ''}` }, r.name),
      h('span', { class: 'chat-row-last' }, r.last ? `${r.last.by}: ${r.last.text}` : r.topic || 'No messages yet')
    ]),
    h('span', { class: 'chat-row-end' }, [
      r.last ? h('time', { datetime: r.last.at, title: timeOf(r.last.at, true) }, brief(r.last.at)) : null,
      r.unread ? h('span', { class: `nav-count${r.mentions || r.kind === 'dm' ? '' : ' chat-quiet'}`, 'aria-label': `${r.unread} unread` }, r.unread > 99 ? '99+' : String(r.unread)) : null
    ])
  ]);
  const rooms = C.data.rooms.filter((r) => r.kind === 'room'), dms = C.data.rooms.filter((r) => r.kind === 'dm');
  const at = box.scrollTop;
  box.replaceChildren(...[
    h('div', { class: 'chat-label' }, 'Rooms'),
    ...rooms.map(row),
    rooms.length ? null : h('p', { class: 'chat-empty' }, C.data.can.admin ? 'No rooms yet. Make one with the button at the top.' : 'You aren’t in a room yet. A super admin can add you.'),
    h('div', { class: 'chat-label' }, ['Direct Messages', C.data.people.length ? h('button', { type: 'button', class: 'btn btn-link btn-sm', onclick: newMessage }, 'New') : null]),
    ...dms.map(row),
    dms.length ? null : h('p', { class: 'chat-empty' }, 'None yet.')
  ].filter(Boolean));
  box.scrollTop = at;
}

function newMessage() {
  const { h, modal, field } = C.x;
  const who = h('select', {}, C.data.people.map((p) => h('option', { value: p.id }, p.name)));
  modal({ title: 'New message', sub: 'Only the two of you see it.', body: [field('To', who)], submitLabel: 'Open', onSubmit: async () => { const r = await post({ op: 'dm', person: who.value }); C.data = null; await enter(r.room); } });
}

function drawHead() {
  const head = C.el && C.el.querySelector('.chat-room .chat-head'), r = roomNow();
  if (!head || !r) return;
  const { h } = C.x;
  // Whoever is here comes first, since a long list is cut short.
  const others = r.members.filter((m) => m.id !== me()).sort((a, b) => ORDER.indexOf(hereNow(a.id).in) - ORDER.indexOf(hereNow(b.id).in));
  const line = r.kind === 'dm' && others[0] ? [dot(others[0]), others[0].bot && !C.here ? 'Assistant' : C.here ? hereWords(others[0]) : 'Just the two of you']
    : others.length ? others.flatMap((m, n) => [n ? ', ' : null, dot(m), `${m.name}${m.on ? '' : ' (chat off)'}`]) : ['Only you so far'];
  head.replaceChildren(...[
    h('button', { type: 'button', class: 'tool-btn chat-back', 'aria-label': 'Back to rooms', onclick: () => { keepDraft(); C.room = null; C.seq++; draw(); tick(true); } }, '‹'),
    h('div', { class: 'chat-title' }, [h('h2', {}, r.name), h('button', { type: 'button', class: 'chat-members', title: 'Who’s here', onclick: whoIsHere }, line.filter(Boolean))]),
    C.page ? null : h('button', { type: 'button', class: 'tool-btn', title: 'Close', 'aria-label': 'Close Team Chat', onclick: closeChat }, '×')
  ].filter(Boolean));
}

function drawRoom() {
  const { h } = C.x, box = C.el.querySelector('.chat-room'), r = roomNow();
  if (!C.room || !r) { box.replaceChildren(C.page && !C.room ? h('p', { class: 'chat-empty' }, 'Choose a room.') : ''); return; }
  const log = h('div', { class: 'chat-log', role: 'log', 'aria-label': `Messages in ${r.name}`, tabindex: '0' }, h('p', { class: 'chat-empty' }, 'Loading…'));
  log.addEventListener('scroll', () => { const b = box.querySelector('.chat-down'); if (b && atEnd()) { b.hidden = true; seen(); } }, { passive: true });
  box.replaceChildren(...[
    h('header', { class: 'chat-head' }),
    r.shared ? h('p', { class: 'chat-shared' }, 'Other bots can read this. No client names, keys, codes or private company details.') : null,
    log,
    h('button', { type: 'button', class: 'chat-down', hidden: true, onclick: () => { log.scrollTop = log.scrollHeight; } }, 'New messages ↓'),
    h('div', { class: 'chat-line', role: 'status' }),
    writer()
  ].filter(Boolean));
  drawHead();
}

const atEnd = () => { const l = C.el && C.el.querySelector('.chat-log'); return Boolean(l) && l.scrollHeight - l.scrollTop - l.clientHeight < 60; };

function drawMessages(first) {
  const log = C.el && C.el.querySelector('.chat-log');
  if (!log) return;
  const { h } = C.x;
  const end = first || atEnd(), was = log.scrollHeight, top = log.scrollTop;
  // A menu that's open, and the button someone is on, stay through a redraw.
  const open = log.querySelector('.wk-more[open]'), openId = open && open.closest('.chat-msg') ? open.closest('.chat-msg').dataset.id : null;
  const on = log.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  const kids = [];
  if (C.more) kids.push(h('button', { type: 'button', class: 'btn btn-link btn-sm chat-older', onclick: older }, 'Earlier messages'));
  let prev = null;
  for (const m of C.messages) {
    if (!prev || dayOf(prev.at) !== dayOf(m.at)) { kids.push(h('div', { class: 'chat-day' }, h('span', {}, dayWords(m.at)))); prev = null; }
    // One writer's messages within five minutes sit together under one name.
    const run = prev && !prev.removed && !m.reply && prev.by.id === m.by.id && Date.parse(m.at) - Date.parse(prev.at) < 300000;
    kids.push(message(m, run));
    prev = m;
  }
  if (!C.messages.length) kids.push(h('p', { class: 'chat-empty' }, 'Nothing here yet. Say hello.'));
  C.drawing = true;
  log.replaceChildren(...kids);
  C.drawing = false;
  const last = C.messages.length ? C.messages[C.messages.length - 1].id : 0;
  if (end) log.scrollTop = log.scrollHeight;
  else { log.scrollTop = top; const b = C.el.querySelector('.chat-down'); if (b && last > C.shownTo && log.scrollHeight > was) b.hidden = false; }
  C.shownTo = Math.max(C.shownTo, last);
  if (openId) { const again = log.querySelector(`.chat-msg[data-id="${openId}"] .wk-more`); if (again) again.open = true; }
  if (on) { const again = [...log.querySelectorAll('[data-k]')].find((b) => b.dataset.k === on) || log.querySelector(`[data-k="react ${on.split(' ')[1]}"]`); if (again) again.focus({ preventScroll: true }); }
}

async function older() {
  const log = C.el.querySelector('.chat-log'), was = log.scrollHeight - log.scrollTop, seq = C.seq;
  try {
    const d = await C.x.api(`/api/chat?view=room&id=${C.room}&before=${C.messages[0].id}`);
    if (seq !== C.seq) return;
    C.more = d.more; take(d.messages); drawMessages();
    log.scrollTop = log.scrollHeight - was;
  } catch (e) { C.x.fail(e); }
}

/** The names that make a tag in this room, longest first: @Dana Ortiz, @Dana, @mk. */
function tagWords() {
  const r = roomNow();
  if (!r) return [];
  return r.members.flatMap((m) => { const n = m.name.replace(/ \(Grok\)$/, ''); return [[n, m.id], [n.split(' ')[0], m.id]]; }).filter(([w]) => w).sort((a, b) => b[0].length - a[0].length);
}

/** Text with its links and tags. Everything goes in as text, so nothing written here can become markup. */
function words(text, tagged) {
  const { h } = C.x, out = [];
  const tags = tagWords().filter(([, id]) => tagged.includes(id)).map(([w]) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`${LINK.source}${tags.length ? `|@(?:${tags.join('|')})(?![A-Za-z0-9_])` : ''}`, 'gi');
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    if (m[0].startsWith('@')) out.push(h('b', { class: 'chat-tag' }, m[0]));
    else { const here = m[0].startsWith(`${location.origin}/#/`); out.push(h('a', here ? { href: m[0].slice(location.origin.length + 1) } : { href: m[0], target: '_blank', rel: 'noopener noreferrer' }, m[0])); }
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return out;
}

function message(m, run) {
  const { h } = C.x, mine = m.by.id === me();
  if (m.removed) return h('div', { class: 'chat-msg chat-gone' }, [h('span', {}, `${m.by.name}’s message was removed.`), h('time', { title: timeOf(m.at, true) }, timeOf(m.at))]);
  const forMe = !mine && m.mentions.includes(me());
  if (C.editing === m.id) return editBox(m);
  const body = [
    m.reply ? h('button', { type: 'button', class: 'chat-reply', onclick: () => jump(m.reply.id) }, [h('b', {}, m.reply.by), ` ${m.reply.removed ? 'Removed message' : m.reply.text}`]) : null,
    m.text ? h('div', { class: 'chat-text' }, words(m.text, m.mentions)) : null,
    m.long ? longBox(m) : null,
    m.item ? taskChip(m.item) : null,
    m.edited ? h('span', { class: 'chat-edited' }, 'edited') : null,
    // What really happened to a bot that was tagged: woken, read, or neither (sql/053).
    ...C.wakes.filter((w) => w.message === m.id).map((w) => h('div', { class: 'chat-wake' }, `${w.bot}: ${w.text}`)),
    reactionsUnder(m)
  ];
  const time = (cls, text) => h('time', { class: cls, datetime: m.at, title: timeOf(m.at, true) }, text);
  return h('div', {
    class: `chat-msg${run ? ' chat-run' : ''}${forMe ? ' chat-for-me' : ''}${C.picking === m.id ? ' chat-picking' : ''}`, 'data-id': m.id,
    // On a phone, a tap on a message shows its time; with a mouse, resting on it does.
    onclick: (e) => { if (matchMedia('(hover: none)').matches && !e.target.closest('a, button, summary, details')) e.currentTarget.classList.toggle('chat-tapped'); }
  }, [
    // One under another: no name again, and the time only when asked for.
    run ? time('chat-gap', timeOf(m.at).replace(/ [AP]M$/i, '')) : avatar(C.x, m.by.name, m.by.id, 'sm'),
    h('div', { class: 'chat-body' }, [
      run ? null : h('div', { class: 'chat-by' }, [h('b', {}, m.by.name), m.by.bot ? h('span', { class: 'chat-bot' }, 'Assistant') : null, time(null, timeOf(m.at))]),
      ...body
    ]),
    C.picking === m.id ? picker(m) : h('div', { class: 'chat-acts' }, [
      C.here ? h('button', { type: 'button', class: 'tool-btn chat-act', 'data-k': `react ${m.id}`, title: 'React', 'aria-label': `React to ${m.by.name}’s message`, onclick: () => { C.picking = m.id; drawMessages(); const b = C.el.querySelector('.chat-picker button'); if (b) b.focus({ preventScroll: true }); } }, C.x.icon('smile', 17)) : null,
      h('button', { type: 'button', class: 'tool-btn chat-act', 'data-k': `reply ${m.id}`, title: 'Reply', 'aria-label': `Reply to ${m.by.name}`, onclick: () => answer(m) }, C.x.icon('reply', 17)),
      menuFor(m, mine)
    ])
  ]);
}

function answer(m) { C.reply = m; drawReply(); C.el.querySelector('.chat-write textarea').focus(); }

/* Reactions: six of them, one of each a person. They notify nobody, and like a message they're never a yes. */
const mineOn = (m, emoji) => (m.reactions || []).some((r) => r.emoji === emoji && r.by.some((p) => p.id === me()));

function picker(m) {
  const { h } = C.x;
  const shut = () => { C.picking = null; };
  return h('div', { class: 'chat-acts chat-picker', role: 'group', 'aria-label': 'Choose a reaction', onfocusout: (e) => { if (!C.drawing && C.picking === m.id && !e.currentTarget.contains(e.relatedTarget)) { shut(); setTimeout(drawMessages, 0); } } },
    REACTIONS.map(([emoji, name]) => h('button', { type: 'button', class: 'chat-pick-one', 'data-k': `pick ${m.id} ${emoji}`, title: name, 'aria-label': name, 'aria-pressed': String(mineOn(m, emoji)), onmousedown: (e) => e.preventDefault(), onclick: () => { shut(); react(m, emoji); } }, emoji)));
}

function reactionsUnder(m) {
  const { h } = C.x;
  if (!(m.reactions || []).length) return null;
  return h('div', { class: 'chat-reacts' }, m.reactions.map((r) => {
    const names = r.by.map((p) => (p.id === me() ? 'You' : p.name)).join(', ');
    return h('button', { type: 'button', class: 'chat-react', 'data-k': `chip ${m.id} ${r.emoji}`, 'aria-pressed': String(mineOn(m, r.emoji)), title: names, 'aria-label': `${(REACTIONS.find(([e]) => e === r.emoji) || [])[1] || 'Reaction'}: ${names}`, onclick: () => react(m, r.emoji) }, [h('span', {}, r.emoji), String(r.by.length)]);
  }));
}

/** Shown at once, and set right by the server's answer. */
async function react(m, emoji) {
  const on = !mineOn(m, emoji), room = C.room, was = m.reactions || [];
  const mine = { id: me(), name: ((roomNow() || { members: [] }).members.find((p) => p.id === me()) || {}).name || 'You' };
  const next = was.map((r) => (r.emoji === emoji ? { ...r, by: on ? [...r.by, mine] : r.by.filter((p) => p.id !== mine.id) } : r)).filter((r) => r.by.length);
  if (on && !was.some((r) => r.emoji === emoji)) next.push({ emoji, by: [mine] });
  take([{ ...m, reactions: next }]); drawMessages();
  try {
    const d = await post({ op: 'react', message: m.id, emoji, on });
    if (C.room === room && take([d.message])) drawMessages();
  } catch (e) {
    if (C.room === room) { take([{ ...m, reactions: was }]); drawMessages(); }
    if (e.status === 401) C.x.fail(e); else C.x.toast(e.message, 'err');
  }
}

function whoReacted(m) {
  const { h, modal } = C.x;
  modal({
    title: 'Reactions', submitLabel: 'Done', cancel: false, onSubmit: async () => {},
    body: [h('ul', { class: 'chat-here-list' }, m.reactions.map((r) => h('li', {}, [h('span', { class: 'chat-big' }, r.emoji), h('span', {}, r.by.map((p) => (p.id === me() ? 'You' : p.name)).join(', '))])))]
  });
}

function menuFor(m, mine) {
  const work = C.data.can.work;
  const menu = moreMenu(C.x, 'Message options', [
    { label: 'Reply', onClick: () => answer(m) },
    (m.reactions || []).length ? { label: 'Who Reacted', onClick: () => whoReacted(m) } : null,
    work && !m.item ? { label: 'Make a Task', tour: 'chat-task', onClick: () => makeTask(m) } : null,
    work && m.item && m.item.id ? { label: 'Ask on This Task', onClick: () => askDialog(C.x, { id: m.item.id, title: m.item.title }) } : null,
    m.text ? { label: 'Copy Text', onClick: async () => { try { await navigator.clipboard.writeText(m.text); C.x.toast('Copied.'); } catch { C.x.toast('The browser didn’t allow copying.', 'err'); } } } : null,
    mine && m.text && Date.now() - Date.parse(m.at) < EDIT_FOR ? { label: 'Edit', onClick: () => { C.editing = m.id; drawMessages(); const t = C.el.querySelector('.chat-edit textarea'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } } } : null,
    mine || C.data.can.admin ? { label: 'Remove', danger: true, onClick: () => removeIt(m, mine) } : null
  ]);
  const pop = menu.querySelector('.wk-more-menu');
  // A phone has no buttons to rest on, so the reactions are the menu's first line.
  if (C.here) pop.prepend(C.x.h('div', { class: 'chat-menu-reacts', role: 'group', 'aria-label': 'React' }, REACTIONS.map(([emoji, name]) => C.x.h('button', { type: 'button', role: 'menuitem', 'aria-label': name, 'aria-pressed': String(mineOn(m, emoji)), onclick: () => { menu.open = false; react(m, emoji); } }, emoji))));
  // Near the end of the messages it opens upwards.
  menu.addEventListener('toggle', () => {
    const log = menu.closest('.chat-log');
    menu.classList.remove('chat-up');
    if (menu.open && log && pop.getBoundingClientRect().bottom > log.getBoundingClientRect().bottom && menu.getBoundingClientRect().top - log.getBoundingClientRect().top > pop.offsetHeight + 8) menu.classList.add('chat-up');
  });
  return menu;
}

function jump(id) {
  const el = C.el.querySelector(`.chat-msg[data-id="${id}"]`);
  if (!el) { C.x.toast('That message is further back. Use Earlier messages.'); return; }
  el.scrollIntoView({ block: 'center' });
  el.classList.add('chat-flash');
  setTimeout(() => el.classList.remove('chat-flash'), 1600);
}

function longBox(m) {
  const { h } = C.x;
  const inside = h('div', { class: 'chat-long-text' }, 'Loading…');
  const box = h('details', { class: 'chat-long' }, [h('summary', {}, [m.long.title, h('span', { class: 'chat-size' }, ` · ${Math.max(1, Math.round(m.long.size / 1000))}k characters`)]), inside]);
  box.addEventListener('toggle', async () => {
    if (!box.open || box.dataset.got) return;
    box.dataset.got = '1';
    try {
      const d = await C.x.api(`/api/chat?view=long&id=${m.id}`);
      const pre = h('pre', {}, d.text);
      inside.replaceChildren(h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: async (e) => { const b = e.currentTarget; try { await navigator.clipboard.writeText(d.text); b.textContent = 'Copied'; } catch { C.x.toast('The browser didn’t allow copying.', 'err'); } } }, 'Copy'), pre);
    } catch (e) { delete box.dataset.got; inside.textContent = e.message; }
  });
  return box;
}

function taskChip(i) {
  const { h } = C.x;
  if (i.locked) return h('span', { class: 'chat-task chat-locked' }, 'A task you can’t open');
  return h('a', { class: 'chat-task', href: `#/work/i/${i.id}`, onclick: () => { if (matchMedia('(max-width: 800px)').matches) closeChat(); } }, [C.x.icon('work', 15), h('span', { class: i.closed ? 'chat-done' : null }, i.title), h('span', { class: 'chat-status' }, i.status)]);
}

/* ---------- writing ---------- */

function keepDraft() {
  if (!C.room || !C.el) return;
  const t = C.el.querySelector('.chat-write textarea'), l = C.el.querySelector('.chat-longer textarea');
  if (!t) return;
  const d = { text: t.value, long: l ? l.value : '', title: l ? C.el.querySelector('.chat-longer input').value : '' };
  if (d.text || d.long) C.drafts.set(C.room, d); else C.drafts.delete(C.room);
}

const grow = (t) => { t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight + 2, 180)}px`; };

function writer() {
  const { h } = C.x, r = roomNow();
  const draft = C.drafts.get(C.room) || { text: '', long: '', title: '' };
  const t = h('textarea', { rows: 1, maxlength: 2000, 'aria-label': `Message ${r.name}`, placeholder: `Message ${r.name}`, value: draft.text });
  const title = h('input', { type: 'text', maxlength: 120, placeholder: 'What it is, e.g. Prompt for the site check', 'aria-label': 'Title of the longer text', value: draft.title });
  const long = h('textarea', { rows: 5, maxlength: 20000, placeholder: 'A prompt or a long report. It shows folded under your message.', 'aria-label': 'Longer text', value: draft.long });
  const more = h('div', { class: 'chat-longer', hidden: !draft.long }, [title, long]);
  const pick = h('div', { class: 'chat-pick', role: 'listbox', 'aria-label': 'People to tag', hidden: true });
  const go = h('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, 'Send');
  let choice = 0, hits = [];
  /* @ and the start of a name offers the people in this room. */
  const at = () => { const m = t.value.slice(0, t.selectionStart).match(/(?:^|[\s(])@([\p{L}' ]{0,24})$/u); return m ? m[1].toLowerCase() : null; };
  const offer = () => {
    const q = at();
    hits = q === null ? [] : roomNow().members.filter((p) => p.id !== me() && p.name.toLowerCase().startsWith(q)).slice(0, 6);
    choice = Math.min(choice, Math.max(0, hits.length - 1));
    pick.hidden = !hits.length;
    pick.replaceChildren(...hits.map((p, n) => h('button', { type: 'button', role: 'option', 'aria-selected': String(n === choice), class: 'chat-hit', onmousedown: (e) => { e.preventDefault(); use(p); } }, p.name)));
  };
  const use = (p) => {
    const to = t.selectionStart, from = t.value.slice(0, to).lastIndexOf('@');
    const name = `@${p.name.replace(/ \(Grok\)$/, '')} `;
    t.value = t.value.slice(0, from) + name + t.value.slice(to);
    t.setSelectionRange(from + name.length, from + name.length);
    hits = []; pick.hidden = true; t.focus();
  };
  t.addEventListener('input', () => { grow(t); offer(); });
  t.addEventListener('blur', () => { pick.hidden = true; });
  t.addEventListener('keydown', (e) => {
    if (!pick.hidden && hits.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); choice = (choice + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; offer(); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); use(hits[choice]); return; }
      if (e.key === 'Escape') { e.preventDefault(); pick.hidden = true; hits = []; return; }
    }
    // Enter sends; on a phone's keyboard it starts a new line, as it does with Shift.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); form.requestSubmit(); }
  });
  const form = h('form', {
    class: 'chat-write', novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      const text = t.value.trim(), extra = long.value.trim();
      if (C.busy || (!text && !extra)) return;
      C.busy = true; go.disabled = true; line('');
      const room = C.room, item = (text.match(TASK_LINK) || [])[1];
      // The same try keeps the same mark, so a retry after a lost answer can't post twice.
      form.dataset.ref = form.dataset.ref || crypto.randomUUID();
      try {
        const d = await post({ op: 'send', room, text, long: extra, longTitle: title.value.trim(), reply: C.reply ? C.reply.id : null, item: item && C.data.can.work ? item : null, ref: form.dataset.ref });
        delete form.dataset.ref;
        t.value = ''; long.value = ''; title.value = ''; more.hidden = true; grow(t);
        C.drafts.delete(room);
        if (C.room === room) {
          C.reply = null; drawReply(); take([d.message]);
          const mine = roomNow(); if (mine) { mine.unread = 0; mine.mentions = 0; mine.last = { id: d.message.id, at: d.message.at, by: d.message.by.name, text: (d.message.text || (d.message.long || {}).title || '').slice(0, 90) }; }
          countFromRooms(); drawList(); drawMessages(true);
        }
      } catch (err) {
        if (err.status) delete form.dataset.ref; // The server answered: it wasn't kept.
        if (err.status === 401) C.x.fail(err); else line(err.message);
      } finally { C.busy = false; go.disabled = false; if (!matchMedia('(pointer: coarse)').matches) t.focus(); }
    }
  }, [
    h('div', { class: 'chat-replying', hidden: true }), pick, t, more,
    h('div', { class: 'chat-write-tools' }, [
      h('button', { type: 'button', class: 'btn btn-link btn-sm', onclick: () => { more.hidden = !more.hidden; if (!more.hidden) title.focus(); } }, 'Longer Text'),
      C.data.can.work ? h('button', { type: 'button', class: 'btn btn-link btn-sm', onclick: () => linkTask(t) }, 'Link a Task') : null,
      h('span', { class: 'chat-flex' }), go
    ])
  ]);
  setTimeout(() => { grow(t); drawReply(); }, 0);
  return form;
}

function drawReply() {
  const box = C.el && C.el.querySelector('.chat-replying');
  if (!box) return;
  const { h } = C.x, m = C.reply;
  box.hidden = !m;
  box.replaceChildren(...(m ? [h('span', {}, [h('b', {}, `Replying to ${m.by.name}`), ` ${(m.text || (m.long || {}).title || '').slice(0, 90)}`]), h('button', { type: 'button', class: 'tool-btn', 'aria-label': 'Don’t reply to this', onclick: () => { C.reply = null; drawReply(); } }, '×')] : []));
}

function linkTask(t) {
  const { h, modal, field } = C.x;
  const q = h('input', { type: 'search', autocomplete: 'off', placeholder: 'Part of its title' });
  const list = h('div', { class: 'chat-found', role: 'radiogroup', 'aria-label': 'Tasks' });
  let timer = null;
  q.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (q.value.trim().length < 2) { list.replaceChildren(); return; }
      try {
        const d = await C.x.api(`/api/work?view=search&q=${encodeURIComponent(q.value.trim())}`);
        list.replaceChildren(...(d.work.length ? d.work.slice(0, 8).map((i) => h('label', { class: 'check-row' }, [h('input', { type: 'radio', name: 'chat-task', value: i.id }), h('span', {}, [` ${i.title}`, h('small', { class: 'muted' }, ` ${i.where}`)])])) : [h('p', { class: 'muted' }, 'Nothing by that title.')]));
      } catch (e) { list.replaceChildren(h('p', { class: 'muted' }, e.message)); }
    }, 250);
  });
  modal({
    title: 'Link a task', sub: 'The message shows its title and status, to people who can open it.', body: [field('Find it', q), list], submitLabel: 'Link It',
    onSubmit: async () => {
      const on = list.querySelector('input:checked');
      if (!on) throw new Error('Choose a task.');
      t.value = `${t.value.replace(/\s+$/, '')} ${location.origin}/#/work/i/${on.value}`.trim();
      grow(t); setTimeout(() => t.focus(), 0);
    }
  });
}

function editBox(m) {
  const { h } = C.x;
  const t = h('textarea', { rows: 2, maxlength: 2000, 'aria-label': 'Edit your message', value: m.text });
  const done = () => { C.editing = null; drawMessages(); };
  const save = async () => {
    try { const d = await post({ op: 'edit', message: m.id, text: t.value }); C.editing = null; take([d.message]); drawMessages(); } catch (e) { line(e.message); }
  };
  t.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); save(); } });
  setTimeout(() => grow(t), 0);
  return h('div', { class: 'chat-msg chat-edit', 'data-id': m.id }, [h('span', { class: 'chat-gap' }), h('div', { class: 'chat-body' }, [t, h('div', { class: 'btn-row' }, [h('button', { type: 'button', class: 'btn btn-primary btn-sm', onclick: save }, 'Save'), h('button', { type: 'button', class: 'btn btn-link btn-sm', onclick: done }, 'Cancel')])])]);
}

function removeIt(m, mine) {
  C.x.modal({
    title: 'Remove this message?', sub: mine ? 'Its words go for everyone in the room. This can’t be undone.' : `It’s ${m.by.name}’s. Its words go for everyone in the room. This can’t be undone.`,
    body: [], submitLabel: 'Remove', submitClass: 'btn-danger',
    onSubmit: async () => { const d = await post({ op: 'remove', message: m.id }); take([d.message]); drawMessages(); }
  });
}

async function makeTask(m) {
  const { h, modal, field } = C.x;
  let spaces;
  try { spaces = (await C.x.api('/api/work?view=spaces')).spaces || []; } catch (e) { C.x.fail(e); return; }
  const groups = spaces.map((s) => ({ name: s.name, projects: (s.projects || []).filter((p) => !p.archived) })).filter((s) => s.projects.length);
  if (!groups.length) { C.x.toast('You have no project to put it in yet.'); return; }
  const said = m.text || (m.long || {}).title || '';
  const title = h('input', { type: 'text', maxlength: 300, value: said.replace(/\s+/g, ' ').slice(0, 120) });
  const project = h('select', {}, groups.map((s) => h('optgroup', { label: s.name }, s.projects.map((p) => h('option', { value: p.id }, p.name)))));
  const last = C.x.readPref('chat.project');
  if (last && groups.some((s) => s.projects.some((p) => p.id === last))) project.value = last;
  const due = h('input', { type: 'date' });
  const mine = h('input', { type: 'checkbox', checked: true });
  modal({
    title: 'Make a task', sub: 'It goes in Work like any other. The message then shows its title and status.',
    body: [field('Title', title), h('div', { class: 'row' }, [field('Project', project), field('Due', due, null, '(optional)')]), h('label', { class: 'check-row' }, [mine, ' Assign it to me'])],
    submitLabel: 'Make It',
    onSubmit: async () => {
      if (!title.value.trim()) throw new Error('Give the task a title.');
      const d = await post({ op: 'task', room: C.room, message: m.id, project: project.value, title: title.value, body: said.length > 120 ? said : '', due: due.value || null, assignees: mine.checked ? [me()] : [] });
      C.x.writePref('chat.project', project.value);
      take([d.message]); drawMessages(); C.x.toast('Task made.');
    }
  });
}

/* ---------- rooms and access, for super admins ---------- */

export async function chatAccess(x) {
  const { h, modal, field } = x;
  const box = h('div', { class: 'chat-access' }, h('p', { class: 'muted' }, 'Loading…'));
  const api = (body) => x.api('/api/chat', { method: 'POST', body });
  let tab = 'people', d = null;
  const load = async () => { d = await x.api('/api/chat?view=admin'); show(); };
  // A switch that didn't take goes back to how it was.
  const flip = (input, body) => async () => { input.disabled = true; try { await api(body(input.checked)); await load(); } catch (e) { input.checked = !input.checked; x.toast(e.message, 'err'); } finally { input.disabled = false; } };
  const toggle = (label, on, body, off) => { const i = h('input', { type: 'checkbox', 'aria-label': label, checked: on, disabled: off || null }); i.addEventListener('change', flip(i, body)); return h('span', { class: 'st-switch' }, [i, h('span', { 'aria-hidden': 'true' })]); };
  const personRow = (p) => h('li', {}, [
    h('div', {}, [h('b', {}, p.name), h('small', { class: 'muted' }, [p.bot ? ` ${p.title || 'Assistant'}` : p.only ? ' Chat only' : '', p.paused ? ' · paused, so it stays out' : ''].join(''))]),
    toggle(`Chat for ${p.name}`, p.on, (on) => ({ op: 'switch', person: p.id, on }))
  ]);
  const roomCard = (r) => {
    const open = d.people.filter((p) => p.on && (!p.grok || r.shared));
    return h('details', { class: 'chat-room-card' }, [
      h('summary', {}, [h('b', {}, r.name), h('small', { class: 'muted' }, ` ${d.people.filter((p) => p.rooms.includes(r.id)).length} in it${r.shared ? ' · shared computer' : ''}`)]),
      h('ul', { class: 'chat-access-list' }, open.map((p) => h('li', {}, [h('span', {}, p.name), toggle(`${p.name} in ${r.name}`, p.rooms.includes(r.id), (on) => ({ op: 'member', room: r.id, person: p.id, on }))]))),
      open.length ? null : h('p', { class: 'muted' }, 'Switch the chat on for someone first.'),
      h('div', { class: 'btn-row' }, [
        h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => roomForm(r) }, 'Change…')
      ])
    ]);
  };
  const roomForm = (r) => {
    const name = h('input', { type: 'text', maxlength: 60, value: r ? r.name : '' });
    const topic = h('input', { type: 'text', maxlength: 200, value: r ? r.topic : '' });
    const shared = h('input', { type: 'checkbox', checked: Boolean(r && r.shared) });
    const shut = r ? h('input', { type: 'checkbox' }) : null;
    // The box opens over this one, which has done its job.
    closeAll();
    setTimeout(() => modal({
      title: r ? `Change ${r.name}` : 'New room', body: [field('Name', name), field('What it’s for', topic, null, '(optional)'),
        h('label', { class: 'check-row' }, [shared, ' Shared computer: a Grok bot may be in it']),
        h('p', { class: 'hint' }, 'All Grok bots share one computer, so any of them could read such a room. Client names are refused there.'),
        shut ? h('label', { class: 'check-row' }, [shut, ' Close this room. Nobody can open it any more; its messages are kept.']) : null],
      submitLabel: 'Save',
      onSubmit: async () => { await api({ op: 'room', room: r ? r.id : null, name: name.value, topic: topic.value, shared: shared.checked, archived: Boolean(shut && shut.checked) }); setTimeout(() => chatAccess(x), 0); if (C.on) tick(true); }
    }), 0);
  };
  const closeAll = () => { const b = box.closest('.modal-back'); if (b) b.querySelector('button[type="submit"]').click(); };
  /* Wake-ups: everything is off until a super admin says otherwise. */
  const wakeTab = () => {
    const w = d.wake;
    return [
      h('p', { class: 'hint' }, 'A wake-up starts a bot’s run when it’s tagged or written to. It says only that something is waiting: no words from the chat, and never a go-ahead. At most one every 10 minutes and 6 a day for each bot, 20 a day in all.'),
      h('ul', { class: 'chat-access-list' }, [h('li', {}, [h('div', {}, [h('b', {}, 'Wake-ups'), h('small', { class: 'muted' }, ` ${w.on ? `on · ${w.today} of ${w.perDay} today` : 'off for every bot'}`)]), toggle('Wake-ups for all', w.on, (on) => ({ op: 'wake-switch', on }))])]),
      h('h3', {}, 'Each bot'),
      h('ul', { class: 'chat-access-list' }, w.bots.map((b) => h('li', {}, [
        h('div', {}, [h('b', {}, b.name), h('small', { class: 'muted' }, ` ${b.set ? `set up · ${b.today} of ${b.perDay} today` : 'not set up'}${b.nextLook ? ` · next look: ${b.nextLook}` : ''}`)]),
        h('span', { class: 'chat-tools' }, [
          h('button', { type: 'button', class: 'btn btn-link btn-sm', onclick: () => wakeForm(b) }, b.set ? 'Change' : 'Set Up'),
          b.set && b.on && w.on ? h('button', { type: 'button', class: 'btn btn-link btn-sm', onclick: async (e) => { const t = e.currentTarget; t.disabled = true; try { await api({ op: 'wake-test', bot: b.code }); x.toast('Test sent.'); await load(); } catch (err) { x.toast(err.message, 'err'); t.disabled = false; } } }, 'Test') : null,
          toggle(`Wake-ups for ${b.name}`, b.on, (on) => ({ op: 'wake-switch', bot: b.code, on }), !b.set && !b.on)
        ])
      ])))
    ];
  };
  const wakeForm = (b) => {
    const way = b.grok ? 'grok' : 'claude';
    const url = h('input', { type: 'url', autocomplete: 'off', placeholder: way === 'grok' ? 'https://…' : 'https://api.anthropic.com/v1/claude_code/routines/…/fire' });
    const key = h('input', { type: 'password', autocomplete: 'new-password' });
    const next = h('input', { type: 'text', maxlength: 60, value: b.nextLook, placeholder: 'e.g. 1 PM' });
    closeAll();
    setTimeout(() => modal({
      title: `Wake-ups for ${b.name}`, sub: way === 'grok' ? 'In Grok, open the routine, add a webhook trigger, and copy its address and key here.' : 'In Claude, open the scheduled task, add an API trigger, and copy its address and token here.',
      body: [field('Address', url, b.set ? 'Saved already. Fill both in to replace them.' : null), field('Key', key, 'Both go straight into the vault. MKC Core never shows them again.'), field('When it next looks by itself', next, 'Shown when it isn’t woken.', '(optional)')],
      submitLabel: 'Save',
      onSubmit: async () => {
        if (url.value.trim() || key.value) await api({ op: 'wake-key', bot: b.code, way, url: url.value.trim(), key: key.value });
        else if (!b.set) throw new Error('Paste the address and the key.');
        await api({ op: 'wake-switch', bot: b.code, on: b.on, nextLook: next.value });
        setTimeout(() => chatAccess(x), 0);
      }
    }), 0);
  };
  const show = () => {
    const people = d.people.filter((p) => !p.bot), bots = d.people.filter((p) => p.bot), rooms = d.rooms.filter((r) => !r.archived);
    const keep = [...box.querySelectorAll('details[open] summary b')].map((b) => b.textContent);
    box.replaceChildren(...[
      h('div', { class: 'seg', role: 'group', 'aria-label': 'What to change' }, [['people', 'Who’s in the Chat'], ['rooms', 'Rooms'], ...(d.wake ? [['wake', 'Wake-Ups']] : [])].map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(tab === k), onclick: () => { tab = k; show(); } }, l))),
      ...(tab === 'people' ? [
        h('p', { class: 'hint' }, 'A switch opens the chat and nothing else in MKC Core. It works at once, both ways.'),
        h('h3', {}, 'People'), h('ul', { class: 'chat-access-list' }, people.map(personRow)),
        h('h3', {}, 'Assistants'), h('ul', { class: 'chat-access-list' }, bots.map(personRow))
      ] : tab === 'wake' ? wakeTab() : [
        ...rooms.map(roomCard), rooms.length ? null : h('p', { class: 'muted' }, 'No rooms yet.'),
        h('div', { class: 'btn-row' }, [h('button', { type: 'button', class: 'btn btn-primary btn-sm', onclick: () => roomForm(null) }, 'New Room')])
      ])
    ].filter(Boolean));
    for (const el of box.querySelectorAll('details')) if (keep.includes(el.querySelector('summary b').textContent)) el.open = true;
  };
  modal({ title: 'Team Chat: rooms and access', sub: 'Only super admins see this.', body: [box], submitLabel: 'Done', cancel: false, onSubmit: async () => { if (C.on) tick(true); } });
  try { await load(); } catch (e) { box.replaceChildren(h('p', { class: 'muted' }, e.message)); }
}
