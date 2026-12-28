// MKC Core: Team Chat (lib/chat.js, api/chat.js, api/chat-connector.js, sql/051).
// The rules themselves live in the database and are checked in test/team-chat; here: who the routes let in,
// and that they pass the right person on. With CHAT_DB=1 the same tests run on the real functions (load.sh).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fakeBackend, install, call } from './fake-postgrest.js';
import { fakeChat } from './fake-chat.js';

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const n = (x) => `aaaaaaaa-0000-4000-8000-${String(x).padStart(12, '0')}`;
const P = { boss: n(1), mgr: n(2), only: n(3), am: n(4), duet: n(11), pam: n(13) };
const SPACE = 'bbbbbbbb-0000-4000-8000-000000000001', PROJECT = 'bbbbbbbb-0000-4000-8000-000000000002';
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const KEY = `mkc_${'ab12'.repeat(12)}`;

async function world({ chat = ['boss', 'mgr', 'only', 'duet', 'pam'], key = true } = {}) {
  const seed = {
    'core.people': [
      { id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true }, { id: P.mgr, email: 'mgr@mkc.test', full_name: 'Morgan Lee', active: true },
      { id: P.only, email: 'only@mkc.test', full_name: 'Casey Hart', active: true }, { id: P.am, email: 'am@mkc.test', full_name: 'Avery Stone', active: true },
      { id: P.duet, email: 'duet@assistants.mkc.invalid', full_name: 'Duet (assistant)', active: true }, { id: P.pam, email: 'relay@assistants.mkc.invalid', full_name: 'Pam (assistant)', active: true }
    ],
    'core.agents': [
      { id: n(21), code: 'duet', name: 'Duet', title: 'Control center', status: 'active', platform: 'duet', person_id: P.duet, acts_for: P.boss },
      { id: n(23), code: 'relay', name: 'Pam', title: 'Relay', status: 'active', platform: 'grok', person_id: P.pam }
    ],
    'core.tool_access': [
      { person_id: P.boss, tool: 'frontrow', role: 'super_admin' }, { person_id: P.mgr, tool: 'frontrow', role: 'manager' }, { person_id: P.am, tool: 'frontrow', role: 'account_manager' },
      ...chat.map((w) => ({ person_id: P[w], tool: 'chat', role: 'member' }))
    ],
    'core.sessions': ['boss', 'mgr', 'only', 'am'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: future() })),
    'core.api_keys': key ? [{ id: n(31), purpose: 'chat-pam', label: 'x', key_hash: sha(KEY), key_hint: 'ab12', created_at: new Date().toISOString(), revoked_at: null, last_used_at: null }] : [],
    'core.work_spaces': [{ id: SPACE, slug: 'team', name: 'Team', private: false, members_only: false, archived: false }, { id: n(41), slug: 'super-admin', name: 'Locked', private: true, members_only: false, archived: false }],
    'core.work_projects': [{ id: PROJECT, space_id: SPACE, name: 'To do', kind: 'tasks', statuses: [], archived: false }, { id: n(42), space_id: n(41), name: 'Private', kind: 'tasks', statuses: [], archived: false }],
    'core.work_items': [{ id: n(51), project_id: n(42), title: 'A private plan', status: 'to do', status_type: 'open', closed: false, archived: false }],
    'frontrow.companies': [{ id: n(61), name: 'Brightside Dental', demo: false, active: true }]
  };
  const rpc = process.env.CHAT_DB ? (await import('./team-chat/bridge.js')).realChat(seed) : fakeChat();
  const b = fakeBackend({ sqlPath: SQL, seed, rpc });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', SITE_URL: 'https://manager.test', RESEND_API_KEY: 're_test' });
  return b;
}
const route = async (name) => (await import(`../api/${name}.js`)).default;
const send = async (name, path, opts) => { const r = await call(await route(name), path, opts); const t = await r.text(); let body = null; try { body = t ? JSON.parse(t) : null; } catch { body = t; } return { status: r.status, body }; };
const get = (who, q = '') => send('chat', `/api/chat${q}`, { cookie: as(who) });
const act = (who, body) => send('chat', '/api/chat', { method: 'POST', cookie: as(who), body });
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const mcp = (body, { key = KEY, path = '/api/chat-connector' } = {}) => send('chat-connector', path, { method: 'POST', body, headers: key ? { authorization: `Bearer ${key}` } : {} });
const tool = async (name, args = {}) => (await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).body.result;

/** Team: boss, mgr, only. Desk (shared computer): boss, duet, pam. */
async function rooms() {
  const team = ok(await act('boss', { op: 'room', name: 'Team', topic: '' })).room;
  const desk = ok(await act('boss', { op: 'room', name: 'Pam’s desk', topic: '', shared: true })).room;
  for (const w of ['boss', 'mgr', 'only']) ok(await act('boss', { op: 'member', room: team, person: P[w], on: true }));
  for (const w of ['boss', 'duet', 'pam']) ok(await act('boss', { op: 'member', room: desk, person: P[w], on: true }));
  return { team, desk };
}

test('Team Chat: rooms, messages, tags, unread and read', async () => {
  const b = await world();
  const { team, desk } = await rooms();
  const sent = ok(await act('mgr', { op: 'send', room: team, text: 'Morning @Bea Boss, ready?' }));
  assert.equal(sent.message.by.name, 'Morgan Lee');
  assert.deepEqual(sent.message.mentions, [P.boss]);
  assert.deepEqual(ok(await get('boss', '?view=count')), { unread: 1, tagged: 1 });
  assert.deepEqual(ok(await get('only', '?view=count')), { unread: 1, tagged: 0 }, 'not tagged: only unread');
  // One notification for each room until it's read.
  ok(await act('mgr', { op: 'send', room: team, text: '@Bea again' }));
  const told = () => b.db['core.notifications'].filter((x) => x.kind === 'chat');
  assert.deepEqual(told().map((x) => [x.person_id, x.title, x.url]), [[P.boss, 'Morgan Lee mentioned you in Team', `/#/chat/${team}`]]);
  const d = ok(await get('boss', `?view=room&id=${team}`));
  assert.deepEqual(d.messages.map((m) => m.text), ['Morning @Bea Boss, ready?', '@Bea again']);
  ok(await act('boss', { op: 'read', room: team, upto: d.messages[1].id }));
  assert.deepEqual(ok(await get('boss', '?view=count')), { unread: 0, tagged: 0 });
  ok(await act('mgr', { op: 'send', room: team, text: 'And @bea' }));
  assert.equal(told().length, 2, 'once read, the next tag tells again');
  // News since the last look, with the rooms beside it.
  const news = ok(await get('boss', `?view=room&id=${team}&since=${encodeURIComponent(d.at)}`));
  assert.ok(news.messages.some((m) => m.text === 'And @bea'));
  assert.equal(news.rooms.find((r) => r.id === team).unread, 1);
  // A person not in the room can't reach it, and doesn't see it listed.
  assert.equal((await get('mgr', `?view=room&id=${desk}`)).status, 404);
  assert.equal((await act('mgr', { op: 'send', room: desk, text: 'hi' })).status, 404);
  assert.deepEqual(ok(await get('mgr')).rooms.map((r) => r.name), ['Team']);
  // The writer is whoever is signed in, whatever the page says.
  const other = ok(await act('mgr', { op: 'send', room: team, text: 'me', p_me: P.boss, person: P.boss, by: P.boss }));
  assert.equal(other.message.by.id, P.mgr);
});

test('Team Chat: the switch is its own: a role doesn’t open it, and off works at once', async () => {
  await world({ chat: ['boss', 'mgr'] });
  assert.equal((await get('am')).status, 403);
  assert.equal((await get('am')).body.code, 'no_chat');
  assert.equal((await send('auth-me', '/api/auth-me', { cookie: as('am') })).body.chat, false);
  assert.equal((await send('auth-me', '/api/auth-me', { cookie: as('mgr') })).body.chat, true);
  const { team } = { team: ok(await act('boss', { op: 'room', name: 'Team', topic: '' })).room };
  ok(await act('boss', { op: 'member', room: team, person: P.mgr, on: true }));
  ok(await get('mgr', `?view=room&id=${team}`));
  ok(await act('boss', { op: 'switch', person: P.mgr, on: false }));
  assert.equal((await get('mgr', `?view=room&id=${team}`)).status, 403, 'signed in already, and out');
  assert.equal((await act('mgr', { op: 'send', room: team, text: 'x' })).status, 403);
  assert.equal((await send('dashboard', '/api/dashboard', { cookie: as('mgr') })).status, 200, 'the rest of MKC Core is as it was');
  // Only super admins make rooms, choose who is in them, and turn the switch.
  ok(await act('boss', { op: 'switch', person: P.mgr, on: true }));
  for (const body of [{ op: 'room', name: 'Mine' }, { op: 'member', room: team, person: P.mgr, on: true }, { op: 'switch', person: P.am, on: true }]) assert.equal((await act('mgr', body)).status, 403, body.op);
  assert.equal((await get('mgr', '?view=admin')).status, 403);
  assert.equal((await send('chat', '/api/chat', {})).status, 401, 'signed out');
});

test('Team Chat only: they sign in to the chat, and every other address refuses them', async () => {
  const b = await world();
  const me = (await send('auth-me', '/api/auth-me', { cookie: as('only') })).body;
  assert.deepEqual([me.authenticated, me.chatOnly, me.role, me.can], [true, true, null, {}]);
  // A link is made for them, as for anyone with a role; and for nobody else.
  const { maySignIn } = await import('../lib/auth.js');
  assert.deepEqual([await maySignIn('only@mkc.test'), await maySignIn('am@mkc.test'), await maySignIn('duet@example.com')], [true, true, false]);
  const all = readdirSync(new URL('../api/', import.meta.url)).filter((f) => f.endsWith('.js') && !f.startsWith('_')).map((f) => f.slice(0, -3)).filter((r) => !['chat', 'auth-me'].includes(r));
  assert.ok(all.length > 45);
  const list = [];
  for (const r of all) {
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
      const at = (opts) => send(r, `/api/${r}`, { method, ...(method === 'GET' ? {} : { body: {} }), ...opts }).catch((e) => ({ status: 0, body: e.message }));
      const none = await at({ ip: '203.0.113.1' }), cookie = await at({ cookie: as('only'), ip: '203.0.113.2' }), key = r === 'chat-connector' ? none : await at({ headers: { authorization: `Bearer ${KEY}` }, ip: '203.0.113.3' });
      // Refused outright, or treated exactly like a stranger with no sign-in (the public doors: sign-in, webhooks, unsubscribe).
      for (const [who, got] of [['chat only', cookie], ['chat key', key]]) {
        assert.ok(got.status === 403 || (got.status === none.status && JSON.stringify(got.body) === JSON.stringify(none.body)), `${method} ${r} for ${who}: ${got.status} ${JSON.stringify(got.body).slice(0, 200)}`);
        assert.ok(![200, 201].includes(got.status) || none.status === got.status, `${method} ${r}`);
      }
      if (method === 'GET') list.push(`${r} ${cookie.status}`);
    }
  }
  if (process.env.CHAT_LIST) console.log(list.join('\n'));
  // In the chat itself: their own rooms and the names in them, nothing about anyone.
  await rooms();
  const o = ok(await get('only'));
  assert.deepEqual(o.rooms.map((r) => r.name), ['Team']);
  assert.deepEqual(o.people.map((p) => Object.keys(p).sort().join()), ['bot,id,name', 'bot,id,name']);
  assert.deepEqual(o.can, { admin: false, work: false });
  assert.doesNotMatch(JSON.stringify(o), /@mkc\.test|Pam|Duet/);
});

test('Team Chat: a task from a message, and who sees its title', async () => {
  const b = await world();
  const { team } = await rooms();
  const m = ok(await act('mgr', { op: 'send', room: team, text: 'Fix the footer' })).message;
  assert.equal((await act('only', { op: 'task', room: team, message: m.id, project: PROJECT, title: 'No' })).status, 403, 'only someone who may use Work');
  const made = ok(await act('mgr', { op: 'task', room: team, message: m.id, project: PROJECT, title: 'Fix the footer', assignees: [P.mgr] }));
  assert.equal(made.message.item.title, 'Fix the footer');
  assert.equal(b.db['core.work_items'].filter((i) => i.title === 'Fix the footer').length, 1);
  assert.equal((await act('mgr', { op: 'task', room: team, message: m.id, project: PROJECT, title: 'Again' })).status, 409);
  assert.equal(b.db['core.work_items'].filter((i) => i.title === 'Again').length, 0, 'and no stray task');
  const seenBy = async (w) => ok(await get(w, `?view=room&id=${team}`)).messages.find((x) => x.id === m.id).item;
  assert.equal((await seenBy('boss')).title, 'Fix the footer');
  assert.deepEqual(await seenBy('only'), { locked: true });
  // A task they can't open can't be linked, and shows no title when someone else links it.
  assert.equal((await act('mgr', { op: 'send', room: team, text: 'this', item: n(51) })).status, 403);
  const linked = ok(await act('boss', { op: 'send', room: team, text: 'this', item: n(51) })).message;
  assert.equal(linked.item.title, 'A private plan');
  assert.deepEqual(ok(await get('mgr', `?view=room&id=${team}`)).messages.find((x) => x.id === linked.id).item, { locked: true });
});

test('Team Chat: change your own, remove your own, and a super admin removes any', async () => {
  const b = await world();
  const { team } = await rooms();
  const m = ok(await act('only', { op: 'send', room: team, text: 'Helo', ref: 'try-00000001' })).message;
  assert.equal(ok(await act('only', { op: 'send', room: team, text: 'Helo', ref: 'try-00000001' })).message.id, m.id, 'sent twice, kept once');
  assert.equal(ok(await act('only', { op: 'edit', message: m.id, text: 'Hello' })).message.edited, true);
  assert.equal((await act('mgr', { op: 'edit', message: m.id, text: 'Hacked' })).status, 403);
  assert.equal((await act('mgr', { op: 'remove', message: m.id })).status, 403);
  assert.equal((await act('only', { op: 'edit', message: m.id })).status, 400, 'an edit with no words is not a removal');
  const gone = ok(await act('boss', { op: 'remove', message: m.id })).message;
  assert.deepEqual([gone.removed, gone.text], [true, '']);
  const log = b.db['core.audit_log'].filter((a) => /^chat\.(edit|remove)$/.test(a.action));
  assert.deepEqual(log.map((a) => [a.action, a.actor_person_id]), [['chat.edit', P.only], ['chat.remove', P.boss]]);
  assert.doesNotMatch(JSON.stringify(log), /Hello|Helo/, 'the log keeps who and when, not the words');
  // Direct messages: only with someone you share a room with.
  assert.equal((await act('only', { op: 'dm', person: P.duet })).status, 404);
  const dm = ok(await act('only', { op: 'dm', person: P.mgr })).room;
  ok(await act('only', { op: 'send', room: dm, text: 'psst' }));
  assert.equal(b.db['core.notifications'].filter((x) => x.kind === 'chat' && x.person_id === P.mgr).length, 1);
  assert.equal((await get('boss', `?view=room&id=${dm}`)).status, 404, 'not even a super admin reads someone else’s');
});

test('Team Chat: reactions, on a message in your own rooms, telling nobody', async () => {
  const b = await world();
  const { team, desk } = await rooms();
  const m = ok(await act('mgr', { op: 'send', room: team, text: 'Photos are in' })).message;
  assert.deepEqual(m.reactions, []);
  const d = ok(await get('only', `?view=room&id=${team}`));
  ok(await act('boss', { op: 'react', message: m.id, emoji: '👍', on: true }));
  ok(await act('boss', { op: 'react', message: m.id, emoji: '👍', on: true }));
  const two = ok(await act('only', { op: 'react', message: m.id, emoji: '👍', on: true, person: P.boss, p_me: P.boss })).message;
  assert.deepEqual(two.reactions, [{ emoji: '👍', by: [{ id: P.boss, name: 'Bea Boss' }, { id: P.only, name: 'Casey Hart' }] }], 'once each, and always as yourself');
  // The next look brings it to everyone with the room open; nothing turns unread and nobody is notified.
  const news = ok(await get('mgr', `?view=room&id=${team}&since=${encodeURIComponent(d.at)}`));
  assert.equal(news.messages.find((x) => x.id === m.id).reactions[0].by.length, 2);
  assert.equal(news.rooms[0].unread, 0);
  assert.equal((b.db['core.notifications'] || []).filter((x) => x.kind === 'chat').length, 0);
  assert.deepEqual(ok(await act('boss', { op: 'react', message: m.id, emoji: '👍', on: false })).message.reactions[0].by.map((p) => p.id), [P.only]);
  for (const emoji of ['🔥', 'yes', '', undefined, { a: 1 }]) assert.equal((await act('boss', { op: 'react', message: m.id, emoji })).status, 400, String(emoji));
  assert.equal((await act('am', { op: 'react', message: m.id, emoji: '👍' })).status, 403, 'no chat, no reaction');
  const inDesk = ok(await act('boss', { op: 'send', room: desk, text: 'Is it done?' })).message;
  assert.equal((await act('mgr', { op: 'react', message: inDesk.id, emoji: '👍' })).status, 404, 'not in that room');
  // A linked task still shows only to those who may open it.
  const linked = ok(await act('boss', { op: 'send', room: team, text: 'this', item: n(51) })).message;
  assert.deepEqual(ok(await act('mgr', { op: 'react', message: linked.id, emoji: '👀' })).message.item, { locked: true });
  // A bot with its own key: the same, and the line on top says what it's worth.
  assert.equal((await tool('react_to_message', { message_id: m.id, emoji: '👀' })).isError, true, 'not in Team');
  assert.deepEqual((await tool('react_to_message', { message_id: inDesk.id, emoji: '👀' })).structuredContent, { message: inDesk.id, reactions: { '👀': ['Pam (Grok)'] } });
  const read = (await tool('read_my_messages', { recent: true })).structuredContent;
  assert.deepEqual(read.rooms[0].recent[0].reactions, { '👀': ['Pam (Grok)'] });
  assert.match(read.note, /neither is a reaction/);
  assert.deepEqual((await tool('react_to_message', { message_id: inDesk.id, emoji: '👀', remove: true })).structuredContent.reactions, {});
  // A removed message keeps none, and takes none.
  ok(await act('mgr', { op: 'remove', message: m.id }));
  assert.deepEqual(ok(await get('boss', `?view=room&id=${team}`)).messages.find((x) => x.id === m.id).reactions, []);
  assert.equal((await act('boss', { op: 'react', message: m.id, emoji: '👍' })).status, 404);
});

test('Team Chat: who’s here: in the chat, idle in MKC Core, out, and an assistant’s own', async () => {
  await world();
  const { team, desk } = await rooms();
  const state = (d, w) => (d.here.find((x) => x.id === P[w]) || {}).in;
  let d = ok(await get('boss'));
  assert.deepEqual(['boss', 'mgr', 'only', 'duet', 'pam'].map((w) => state(d, w)), ['chat', 'out', 'out', 'out', 'out']);
  // The count on the button, asked from any page of MKC Core, is idle; the open chat is here; and here wins.
  ok(await get('mgr', '?view=count'));
  d = ok(await get('boss', `?view=room&id=${team}`));
  assert.equal(state(d, 'mgr'), 'core');
  ok(await get('only', '?place=core'));
  assert.equal(state(ok(await get('boss')), 'only'), 'core', 'the chat is open, but nobody has touched it for a while');
  const m = ok(await get('mgr', `?view=room&id=${team}`));
  assert.equal(state(m, 'boss'), 'chat');
  assert.equal(state(ok(await get('boss', `?view=room&id=${team}&since=${encodeURIComponent(d.at)}`)), 'mgr'), 'chat');
  // Only those you share a room with, and only whether they're here, never since when.
  assert.deepEqual(m.here.map((x) => x.id).sort(), [P.boss, P.mgr, P.only].sort());
  assert.ok(m.here.every((x) => Object.keys(x).sort().join() === 'id,in'));
  // Signing out turns gray at once.
  assert.equal((await send('auth-me', '/api/auth-me?action=logout', { method: 'POST', cookie: as('mgr') })).status, 200);
  assert.equal(state(ok(await get('boss')), 'mgr'), 'out');
  // An assistant never signs in: it's here when it reads or writes.
  await tool('read_my_messages');
  assert.equal(state(ok(await get('boss')), 'pam'), 'out', 'nothing was waiting, so it marked nothing read');
  await tool('post_message', { room: desk, text: 'Done' });
  d = ok(await get('boss'));
  assert.equal(state(d, 'pam'), 'chat');
  assert.ok(d.here.find((x) => x.id === P.pam).at);
  ok(await act('boss', { op: 'switch', person: P.pam, on: false }));
  assert.equal(state(ok(await get('boss')), 'pam'), 'out');
});

test('Team Chat works before sql/057 is in: no reactions, no colours, and nothing else missing', { skip: Boolean(process.env.CHAT_DB) && 'needs functions taken away' }, async () => {
  const b = await world();
  const { team } = await rooms();
  const fake = b.fetch;
  globalThis.fetch = (href, init) => (/rpc\/chat_(here|react)$/.test(String(href)) ? Response.json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 }) : fake(href, init));
  const m = ok(await act('mgr', { op: 'send', room: team, text: 'Hello' })).message;
  assert.equal(ok(await get('boss')).here, null);
  assert.equal(ok(await get('boss', `?view=room&id=${team}`)).here, null);
  assert.equal(ok(await get('boss', '?view=count')).unread, 1);
  assert.equal((await act('boss', { op: 'react', message: m.id, emoji: '👍' })).status, 503);
  assert.equal((await send('auth-me', '/api/auth-me?action=logout', { method: 'POST', cookie: as('mgr') })).status, 200);
});

test('Team Chat: the refusals come back in plain words', async () => {
  await world();
  const { team, desk } = await rooms();
  const card = await act('mgr', { op: 'send', room: team, text: 'use 4242 4242 4242 4242' });
  assert.deepEqual([card.status, /card number/.test(card.body.error)], [422, true]);
  const client = await act('boss', { op: 'send', room: desk, text: 'Brightside Dental is waiting' });
  assert.deepEqual([client.status, /names a client/.test(client.body.error)], [422, true]);
  ok(await act('boss', { op: 'send', room: team, text: 'Brightside Dental is waiting' }));
  assert.equal((await act('boss', { op: 'member', room: team, person: P.pam, on: true })).status, 409, 'a Grok bot only where it’s marked');
  assert.equal((await act('mgr', { op: 'nope' })).status, 400);
  assert.equal((await act('mgr', { op: 'send', room: 'x', text: 'y' })).status, 400);
});

test('The door for bots: a key opens the chat for one bot, in shared-computer rooms, and nothing else', async () => {
  const b = await world();
  const { team, desk } = await rooms();
  assert.equal((await send('chat-connector', '/api/chat-connector', {})).status, 405);
  assert.equal((await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { key: null })).status, 401);
  assert.equal((await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { key: `mkc_${'00'.repeat(24)}` })).status, 401);
  assert.equal((await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { path: `/api/chat-connector?key=${KEY}` })).status, 400, 'never in the address');
  const hi = await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(hi.body.result.protocolVersion, '2025-06-18');
  assert.equal((await mcp({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  assert.deepEqual((await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).body.result.tools.map((t) => t.name), ['read_my_messages', 'post_message', 'react_to_message']);

  ok(await act('boss', { op: 'send', room: team, text: 'For people only' }));
  ok(await act('boss', { op: 'send', room: desk, text: 'Hi @Pam, is it done?', item: n(51) }));
  const read = (await tool('read_my_messages')).structuredContent;
  assert.match(read.note, /never a yes/);
  assert.deepEqual(read.rooms.map((r) => [r.room, r.unread]), [['Pam’s desk', 1]]);
  assert.equal(read.rooms[0].messages[0].task, 'A task is linked');
  assert.doesNotMatch(JSON.stringify(read), /private plan|For people only/i);
  assert.equal((await tool('read_my_messages')).structuredContent.rooms[0].unread, 0, 'read once');
  assert.equal((await tool('read_my_messages', { recent: true })).structuredContent.rooms[0].recent.length, 1);

  const posted = await tool('post_message', { room: 'pam’s desk', text: 'Done, @Bea Boss' });
  assert.equal(posted.isError, false, JSON.stringify(posted));
  const seen = ok(await get('boss', `?view=room&id=${desk}`)).messages.at(-1);
  assert.deepEqual([seen.by.name, seen.by.bot, seen.text], ['Pam (Grok)', true, 'Done, @Bea Boss']);
  assert.ok(b.db['core.notifications'].some((x) => x.kind === 'chat' && x.person_id === P.boss && x.title === 'Pam (Grok) mentioned you in Pam’s desk'));
  assert.equal((await tool('post_message', { room: 'Team', text: 'hi' })).isError, true);
  assert.equal((await tool('post_message', { room: team, text: 'hi' })).isError, true);
  assert.match((await tool('post_message', { room: desk, text: 'Brightside Dental called' })).content[0].text, /names a client/);
  assert.match((await tool('post_message', { room: desk, text: `it is ${KEY}` })).content[0].text, /key or a password/);

  // The bot's own switch, its pause, and the key's: each shuts the door at once.
  ok(await act('boss', { op: 'switch', person: P.pam, on: false }));
  assert.equal((await tool('read_my_messages')).isError, true);
  ok(await act('boss', { op: 'switch', person: P.pam, on: true }));
  b.db['core.agents'].find((a) => a.code === 'relay').status = 'paused';
  assert.equal((await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401);
  b.db['core.agents'].find((a) => a.code === 'relay').status = 'active';
  assert.equal((await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' })).status, 200);
  b.db['core.api_keys'][0].revoked_at = new Date().toISOString();
  assert.equal((await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401);
});

test('Wake-ups: only super admins set them, and nobody gets an address or key back', { skip: Boolean(process.env.CHAT_DB) && 'checked on the real functions in check-053.sql' }, async () => {
  const b = await world();
  const { desk } = await rooms();
  ok(await act('boss', { op: 'send', room: desk, text: '@Pam hello' }));
  assert.deepEqual(ok(await get('boss', `?view=room&id=${desk}`)).wakes.map((w) => [w.bot, w.text]), [['Pam', 'Not woken. Reads this at its next run']]);
  const seen = [];
  const fake = b.fetch;
  globalThis.fetch = async (href, init) => {
    const m = /rpc\/(wake_(?:key_save|switch|test))$/.exec(String(href));
    if (!m) return fake(href, init);
    seen.push([m[1], JSON.parse(init.body)]);
    return Response.json(true);
  };
  for (const body of [{ op: 'wake-key', bot: 'relay', url: 'https://grok.com/x', key: 'sample-key' }, { op: 'wake-switch', on: true }, { op: 'wake-test', bot: 'relay' }]) assert.equal((await act('mgr', body)).status, 403, body.op);
  assert.equal(seen.length, 0);
  assert.deepEqual(ok(await act('boss', { op: 'wake-key', bot: 'relay', way: 'grok', url: 'https://grok.com/x', key: 'sample-key' })), { set: true });
  assert.deepEqual(seen[0], ['wake_key_save', { p_by: P.boss, p_code: 'relay', p_way: 'grok', p_url: 'https://grok.com/x', p_key: 'sample-key' }]);
  ok(await act('boss', { op: 'wake-switch', on: true }));
  assert.deepEqual(seen[1][1], { p_by: P.boss, p_code: null, p_on: true, p_next_look: null }, 'no bot: the main switch');
});

test('Team page: the Team Chat switch, someone with the chat alone, and removing takes both', async () => {
  const b = await world({ chat: ['mgr'] });
  const team = (q = '', opts = {}) => send('team', `/api/team${q}`, { cookie: as('boss'), ...opts });
  const list = ok(await team());
  assert.deepEqual(list.team.map((p) => [p.fullName, p.chat]).sort(), [['Avery Stone', false], ['Bea Boss', false], ['Morgan Lee', true]]);
  assert.equal(ok(await team(`?personId=${P.boss}`, { method: 'PATCH', body: { chat: true } })).chat, true, 'your own chat switch, though not your own role');
  assert.equal((await team(`?personId=${P.boss}`, { method: 'PATCH', body: { role: 'manager' } })).status, 400);
  assert.equal((await team(`?personId=${P.mgr}`, { method: 'PATCH', cookie: as('mgr'), body: { chat: true } })).status, 403);
  assert.equal(ok(await send('team', '/api/team', { cookie: as('mgr') })).chatOnly, undefined, 'managers see the team as before');
  if (!process.env.CHAT_DB) {
    const added = await team('', { method: 'POST', body: { email: 'new@mkc.test', fullName: 'New Person', role: 'chat' } });
    assert.equal(added.status, 201);
    assert.deepEqual(b.db['core.tool_access'].filter((t) => t.person_id === added.body.personId).map((t) => t.tool), ['chat']);
    assert.deepEqual(ok(await team()).chatOnly.map((p) => p.fullName), ['New Person']);
  }
  ok(await team(`?personId=${P.mgr}`, { method: 'DELETE' }));
  assert.equal(b.db['core.tool_access'].filter((t) => t.person_id === P.mgr).length, 0);
});
