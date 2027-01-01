/* The AI chats about a client, from the office's library (lib/client-chats.js, js/client-chats.js). All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { clientChats, addChat, removeChat, chatFromLink } from '../lib/client-chats.js';
import { chatOpener, newChatUrl } from '../js/client-chats.js';

const KEY = `mkcg_${'a'.repeat(64)}`;
const ID = '11111111-2222-4333-8444-555555555555';
const boss = { personId: 'p1', role: 'super_admin', email: 'bea@example.com' };
const manager = { personId: 'p2', role: 'manager', email: 'max@example.com' };
const LISTS = [{ id: 'L1', name: 'Accounts', kind: 'crm_accounts', home: 'core' }, { id: 'L2', name: 'Pipeline', kind: 'crm_pipeline', home: 'core' }, { id: 'L3', name: 'CRM Tasks', kind: 'crm_tasks', home: 'core' }];
const TASKS = [
  { id: 't1', clickup_id: '86acct', name: 'Bluebird Bakery', list_id: 'L1', gone: false },
  { id: 't2', clickup_id: 'core:0123456789abcdef0123456789abcdef', name: 'Holiday menu', list_id: 'L2', gone: false },
  { id: 't3', clickup_id: '86task', name: 'Call back', list_id: 'L3', gone: false }
];
const LINKS = [{ from_task_id: 't2', to_clickup_id: '86acct' }];

function setup({ key = KEY, reply = () => Response.json([]) } = {}) {
  const calls = [], audit = [];
  const db = {
    rpc: async () => key,
    insert: async (s, t, r) => { audit.push(r); return [r]; },
    select: async (s, t, q) => {
      const eq = (c) => (new RegExp(`(?:^|&)${c}=eq\\.([^&]+)`).exec(q) || [])[1];
      const among = (c) => { const m = new RegExp(`(?:^|&)${c}=in\\.\\(([^)]*)\\)`).exec(q); return m && m[1].split(',').map((v) => decodeURIComponent(v).replace(/"/g, '')); };
      const rows = { tasks: TASKS, lists: LISTS, task_links: LINKS }[t];
      return rows.filter((r) => ['id', 'clickup_id', 'from_task_id', 'to_clickup_id'].every((c) => (!eq(c) || r[c] === decodeURIComponent(eq(c))) && (!among(c) || among(c).includes(r[c]))));
    }
  };
  const fetchImpl = async (url, init) => { const a = JSON.parse(init.body); calls.push({ fn: url.split('/').pop(), ...a }); return reply(a); };
  return { calls, audit, opts: { db, fetchImpl } };
}
const says = async (p, status, re) => { const e = await p.then(() => null, (x) => x); assert.ok(e instanceof Response, 'it was refused'); assert.equal(e.status, status); const b = await e.json(); assert.match(b.error, re); return b; };
const chat = (more) => ({ id: 7, source: 'claude', title: 'Menu design', link: `https://claude.ai/chat/${ID}`, summary: 'The holiday menu.', status: 'active', client: '86acct', client_name: 'Bluebird Bakery', at: '2026-12-20T10:00:00Z', ...more });

test('chats: an account has its own chats and its deals’; a deal has its client’s, and says whose they are', async () => {
  const a = setup({ reply: () => Response.json([chat(), chat({ id: 8, client: 'core:0123456789abcdef0123456789abcdef' })]) });
  const got = await clientChats(manager, '86acct', a.opts);
  assert.deepEqual(a.calls[0], { fn: 'office_core_client_chats', p_key: KEY, p_refs: ['86acct', 'core:0123456789abcdef0123456789abcdef'] });
  assert.deepEqual(got.chats.map((c) => [c.id, c.from, c.where]), [[7, null, 'Claude'], [8, 'Holiday menu', 'Claude']]);
  assert.ok(!JSON.stringify(got).includes(KEY));
  const d = setup({ reply: () => Response.json([chat()]) });
  assert.equal((await clientChats(boss, 'core:0123456789abcdef0123456789abcdef', d.opts)).chats[0].from, 'Bluebird Bakery');
  assert.deepEqual(d.calls[0].p_refs, ['core:0123456789abcdef0123456789abcdef', '86acct']);
});

test('chats: only managers and super admins, and the office isn’t asked for anyone else; not on a CRM task', async () => {
  for (const s of [{ role: 'editor', personId: 'p3' }, { role: 'viewer' }]) {
    const { opts, calls } = setup();
    await says(clientChats(s, '86acct', opts), 403, /managers/);
    await says(addChat(s, { id: '86acct', link: `https://claude.ai/chat/${ID}` }, opts), 403, /managers/);
    await says(removeChat(s, { id: '86acct', chat: 7 }, opts), 403, /managers/);
    assert.equal(calls.length, 0);
  }
  await says(clientChats(boss, '86task', setup().opts), 400, /accounts, contacts, deals/);
});

test('chats: nothing shows before the office has it; an office that’s down is said, and the record still opens', async () => {
  assert.deepEqual(await clientChats(boss, '86acct', setup({ key: null }).opts), { ready: false, down: false, chats: [] });
  assert.deepEqual(await clientChats(boss, '86acct', setup({ reply: () => new Response('{}', { status: 404 }) }).opts), { ready: false, down: false, chats: [] });
  assert.deepEqual(await clientChats(boss, '86acct', setup({ reply: () => new Response('{}', { status: 500 }) }).opts), { ready: true, down: true, chats: [] });
  await says(addChat(boss, { id: '86acct', link: `https://claude.ai/chat/${ID}` }, setup({ key: null }).opts), 503, /switched on/);
});

test('chats: a link that isn’t on its tool’s own site isn’t a link', async () => {
  for (const link of ['javascript:alert(1)', 'http://claude.ai/chat/1', 'https://claude.ai.example.com/chat/1', 'https://a:b@claude.ai/chat/1', '']) {
    assert.equal((await clientChats(boss, '86acct', setup({ reply: () => Response.json([chat({ link })]) }).opts)).chats[0].link, null, link);
  }
});

test('chats: a pasted link is read as the office reads it; a page that isn’t a chat is refused', () => {
  assert.deepEqual(chatFromLink(` https://claude.ai/chat/${ID.toUpperCase()}?x=1#y `), { source: 'claude', external_id: ID, link: `https://claude.ai/chat/${ID.toUpperCase()}` });
  assert.equal(chatFromLink(`https://www.perplexity.ai/search/menu-${ID}`).external_id, ID);
  assert.equal(chatFromLink('https://claude.ai/code/session_01AbC').external_id, 'session_01AbC');
  assert.deepEqual(chatFromLink('https://notes.example.com/a/b?k=1'), { source: 'other', external_id: 'notes.example.com/a/b', link: 'https://notes.example.com/a/b' });
  for (const v of ['https://claude.ai/new', 'https://claude.ai/', 'http://claude.ai/chat/1', 'https://u:p@claude.ai/chat/1', 'chat', null]) assert.equal(chatFromLink(v), null, String(v));
});

test('chats: adding tags it with the record’s id and name, and is logged without the title or the key', async () => {
  const { opts, calls, audit } = setup({ reply: () => Response.json({ ok: true, id: 9, title: 'Menu', new: true }) });
  assert.deepEqual(await addChat(manager, { id: 'core:0123456789abcdef0123456789abcdef', link: `https://claude.ai/chat/${ID}`, title: ' Menu ', about: 'The menu.' }, opts), { ok: true, id: 9, title: 'Menu' });
  assert.deepEqual(calls[0], { fn: 'office_core_client_chat_add', p_key: KEY, p_client: 'core:0123456789abcdef0123456789abcdef', p_client_name: 'Holiday menu', p_source: 'claude', p_external_id: ID, p_link: `https://claude.ai/chat/${ID}`, p_title: 'Menu', p_summary: 'The menu.', p_move: false });
  assert.deepEqual([audit[0].action, audit[0].entity_id, audit[0].detail], ['chat.add', 'core:0123456789abcdef0123456789abcdef', { chat: 9, moved: false }]);
});

test('chats: each refusal says what to do', async () => {
  const why = (w, more = {}) => setup({ reply: () => Response.json({ ok: false, why: w, ...more }) }).opts;
  const body = { id: '86acct', link: `https://claude.ai/chat/${ID}` };
  await says(addChat(boss, { ...body, link: 'https://claude.ai/new' }, why('x')), 400, /own address/);
  assert.equal((await says(addChat(boss, body, why('title')), 400, /title/)).why, 'title');
  assert.equal((await says(addChat(boss, body, why('taken', { client_name: 'Fern Studio' })), 409, /Fern Studio/)).why, 'taken');
  await says(addChat(boss, body, why('private')), 409, /kept out/);
  await says(addChat(boss, body, why('secret')), 400, /password/);
  await says(addChat(boss, body, setup({ reply: () => new Response('{}', { status: 500 }) }).opts), 502, /didn’t answer/);
});

test('chats: taking one off reaches only this record or one linked to it', async () => {
  const { opts, calls } = setup({ reply: () => Response.json({ ok: true }) });
  await removeChat(boss, { id: '86acct', chat: 7 }, opts);
  await removeChat(boss, { id: '86acct', chat: 8, client: 'core:0123456789abcdef0123456789abcdef' }, opts);
  assert.deepEqual(calls.map((c) => [c.p_id, c.p_client]), [[7, '86acct'], [8, 'core:0123456789abcdef0123456789abcdef']]);
  await says(removeChat(boss, { id: '86acct', chat: 9, client: '86other' }, opts), 400, /isn’t on this record/);
  await says(removeChat(boss, { id: '86acct', chat: 'x' }, opts), 400, /Which chat/);
  await says(removeChat(boss, { id: '86acct', chat: 7 }, setup({ reply: () => Response.json({ ok: false }) }).opts), 409, /any more/);
});

test('chats: a new chat opens with the line the sweep reads', () => {
  const r = { name: 'Bluebird  Bakery & Co', clickup_id: 'core:0123456789abcdef0123456789abcdef' };
  assert.equal(chatOpener(r), 'Client: Bluebird Bakery & Co (Core ref core:0123456789abcdef0123456789abcdef)\n\n');
  assert.equal(new URL(newChatUrl(r)).searchParams.get('q'), chatOpener(r));
});
