/* The access switches (lib/parts.js, lib/switches.js, sql/058): what each set of switches opens and refuses, and
 * that nothing of a part that's off shows anywhere else. Runs on the tour's invented sample data. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { call } from './fake-postgrest.js';
import { start } from '../tools/harness/server.js';
import { PEOPLE as P, CHAT, chatSample } from '../tools/harness/fixtures.js';
import { PARTS, SWITCHES, PRESETS, presetOf, partOfPage } from '../js/parts.js';
import { GUIDE_STEPS } from '../js/guide.js';

const here = (p) => new URL(p, import.meta.url);
const files = readdirSync(here('../api')).filter((f) => f.endsWith('.js') && !f.startsWith('_')).map((f) => f.slice(0, -3)).sort();
const { backend, close } = await start();
await close();
// lib/core.js reads its settings as it loads, so this comes after the sample's are in.
const { threadKey } = await import('../lib/inbox.js');
const { ADDRESS, ANYONE, SUPER, KEY, CHAT: CHAT_RULE, ruleFor, mayOpen, opens, partsFor, ITSELF, checkAddress } = await import('../lib/parts.js');
const db = backend.db;
Object.assign(db, chatSample());
const juno = '61000000-0000-4000-8000-0000000000a1';
const KEYED = `mkc_${'ab12'.repeat(12)}`;

// Every call to Gemini is counted: with it off, there must be none.
let asked = 0;
const web = backend.fetch;
globalThis.fetch = async (href, init) => {
  if (!String(href).includes('generativelanguage')) return web(href, init);
  asked++;
  return Response.json({ candidates: [{ content: { parts: [{ text: '{"items":[],"summary":"ok","action":"archive","business":false}' }] } }] });
};

// Names marked by the part they belong to, so a leak shows anywhere: CRMX, CLIENTX, TASKX.
const kindOf = Object.fromEntries(db['core.lists'].map((l) => [l.id, l.kind]));
for (const t of db['core.tasks']) if (/^crm_/.test(kindOf[t.list_id])) t.name = `${kindOf[t.list_id] === 'crm_accounts' ? 'CLIENTX' : 'CRMX'} ${t.name}`;
for (const c of db['frontrow.companies']) c.name = `CLIENTX ${c.name}`;
for (const u of db['frontrow.updates']) u.title = `CLIENTX ${u.title}`;
for (const i of db['core.work_items']) i.title = `TASKX ${i.title}`;
for (const p of db['core.work_projects']) p.name = `TASKX ${p.name}`;
for (const p of db['core.notebook_pages']) p.title = `TASKX ${p.title}`;

const handlers = {};
const handler = async (name) => (handlers[name] ||= (await import(`../api/${name}.js`)).default);
const send = async (who, method, path, body, extra = {}) => {
  const r = await call(await handler(path.match(/^\/api\/([a-z-]+)/)[1]), path, { method, body, cookie: `__Host-frontrow_mgr_sid=${who}-token${extra.preview ? `; __Host-frontrow_mgr_preview=${encodeURIComponent(extra.preview)}` : ''}`, headers: extra.headers || {} });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { /* a file or a page */ }
  return { status: r.status, text, data, cookies: r.headers.getSetCookie() };
};
const get = (who, path) => send(who, 'GET', path);
/** Turns exactly these parts on for someone, as the Team page would leave it. */
function give(who, on) {
  const id = P[who].id;
  db['core.access_parts'] = db['core.access_parts'].filter((r) => r.person_id !== id);
  db['core.access_parts'].push({ person_id: id, ...Object.fromEntries(SWITCHES.map((p) => [p, on.includes(p)])) });
  db['core.tool_access'] = db['core.tool_access'].filter((r) => !(r.person_id === id && r.tool === 'chat'));
  if (on.includes('chat')) db['core.tool_access'].push({ person_id: id, tool: 'chat', role: 'member' });
}
const co = db['frontrow.companies'].find((c) => c.clickup_account_id);
const deal = db['core.tasks'].find((t) => kindOf[t.list_id] === 'crm_pipeline' || t.clickup_id === 'smpl-deal-0');
const lead = db['core.tasks'].find((t) => kindOf[t.list_id] === 'crm_leads');
const threads = [...new Set(db['core.inbox_items'].map((i) => threadKey(i.line, i.contact)))];
const linked = db['core.work_items'].find((i) => db['core.work_links'].some((l) => l.item_id === i.id && l.core_task_id));

/* ---------- every address has a part ---------- */

test('every address in api/ names its part, and nothing else does', () => {
  assert.deepEqual(Object.keys(ADDRESS).sort(), files, 'a new address needs a line in lib/parts.js ADDRESS');
  for (const f of files) {
    const src = readFileSync(here(`../api/${f}.js`), 'utf8');
    const signed = /requireSession\(/.test(src);
    const rule = ADDRESS[f];
    if (rule === KEY) assert.ok(!signed, `${f} takes a sign-in, so it isn’t a key’s address`);
    else if (rule === CHAT_RULE) assert.ok(/requireChat\(/.test(src) && !signed);
    else assert.ok(signed, `${f} never asks who it is (requireSession)`);
  }
});

test('an address with no part opens for super admins alone', () => {
  const all = Object.fromEntries(SWITCHES.map((p) => [p, true]));
  assert.equal(ruleFor('GET', 'https://x.test/api/brand-new'), null);
  for (const role of ['manager', 'account_manager', 'supervisor']) assert.equal(mayOpen({ role, realRole: role, parts: all }, null), false);
  assert.equal(mayOpen({ role: 'super_admin', realRole: 'super_admin', parts: all }, null), true);
  assert.throws(() => checkAddress({ role: 'manager', parts: all }, { method: 'GET', url: 'https://x.test/api/brand-new' }), (e) => e instanceof Response && e.status === 403);
  // The names of an object's own workings aren't addresses.
  for (const odd of ['constructor', 'toString', '__proto__']) assert.equal(ruleFor('GET', `https://x.test/api/${odd}`), null);
});

/* ---------- the table: each ready-made choice, address by address ---------- */

// Written out by hand, apart from lib/parts.js, so a wrong line there shows here. A part, 'a+b' for both, 'a|b' for either.
const TABLE = [
  ['GET', '/api/work', 'tasks'], ['GET', '/api/work?view=today', 'tasks'], ['GET', '/api/work?view=people', 'tasks'], ['POST', '/api/work', 'tasks', { op: 'x' }],
  ['GET', '/api/work?view=search&q=an', 'tasks|crm'], ['POST', '/api/work?view=search', 'tasks', { op: 'x' }],
  ['GET', '/api/notebooks', 'tasks'], ['POST', '/api/notebooks', 'tasks', { op: 'x' }], ['GET', '/api/calendar', 'tasks'], ['POST', '/api/calendar', 'tasks', { op: 'x' }],
  ['GET', '/api/events?from=2026-12-01&to=2026-12-08', 'tasks'], ['POST', '/api/events', 'tasks', { op: 'x' }], ['GET', '/api/google', 'tasks'], ['POST', '/api/google', 'tasks', { op: 'x' }],
  ['GET', '/api/sales', 'crm'], ['GET', '/api/sales?view=list&key=leads', 'crm'], ['POST', '/api/sales', 'crm', { op: 'x' }], ['GET', '/api/inbox', 'crm'], ['POST', '/api/inbox', 'crm', { op: 'x' }],
  ['GET', '/api/messages?op=templates', 'crm'], ['POST', '/api/messages', 'crm', { op: 'x' }], ['POST', '/api/capture', 'crm', { op: 'x' }],
  ['GET', '/api/trash', 'tasks|crm'], ['POST', '/api/trash', 'tasks|crm', { op: 'x' }],
  ['GET', '/api/companies', 'clients'], ['POST', '/api/companies', 'clients', {}], ['GET', '/api/contacts', 'clients'], ['POST', '/api/contacts', 'clients', {}],
  ['GET', '/api/accounts', 'clients'], ['GET', `/api/updates?companyId=${co.id}`, 'clients'], ['POST', '/api/updates', 'clients', {}], ['GET', '/api/view?id=x', 'clients'],
  ['GET', '/api/dashboard', 'clients'], ['GET', '/api/requests', 'clients'], ['POST', '/api/replies', 'clients', {}],
  ['GET', `/api/statements?companyId=${co.id}`, 'clients'], ['POST', '/api/statements', 'clients', {}], ['GET', `/api/portfolio?companyId=${co.id}`, 'clients'], ['POST', '/api/portfolio', 'clients', {}],
  ['GET', '/api/templates', 'clients'], ['GET', '/api/sync', 'clients'], ['POST', '/api/assignments', 'clients', {}], ['GET', '/api/agent-files', 'clients'],
  ['GET', `/api/activity?companyId=${co.id}`, 'clients+crm'], ['POST', '/api/assist', 'clients+gemini', { task: 'title' }], ['GET', '/api/chat', 'chat'],
  // Everyone with a role: who they are, their own profile and devices, MKC's organizations.
  ['GET', '/api/auth-me', ''], ['GET', '/api/profile', ''], ['GET', '/api/push', ''], ['GET', '/api/orgs', ''], ['GET', '/api/team', ''],
  // Super admins only, whatever is on.
  ...['settings', 'setup', 'keys', 'demo', 'core-sync', 'space-import', 'system-map'].map((f) => ['GET', `/api/${f}`, 'never']), ['GET', '/api/assist?action=test', 'never']
];

test('the table covers every address people use', () => {
  const people = files.filter((f) => ADDRESS[f] !== KEY);
  const covered = new Set(TABLE.map((t) => t[1].match(/^\/api\/([a-z-]+)/)[1]));
  assert.deepEqual(people.filter((f) => !covered.has(f)), []);
});

const wants = (rule, on) => rule === '' || (rule !== 'never' && (rule.includes('|') ? rule.split('|').some((p) => on.includes(p)) : rule.split('+').every((p) => on.includes(p))));
for (const preset of [...PRESETS, { id: 'nothing', label: 'Nothing', on: [] }, { id: 'gemini', label: 'Gemini alone', on: ['gemini'] }]) {
  test(`switches: a manager with “${preset.label}” gets ${preset.on.join(', ') || 'nothing'} and is refused the rest`, async () => {
    give('manager', preset.on);
    const wrong = [];
    for (const [method, path, rule, body] of TABLE) {
      const r = await send('manager', method, path, body);
      const shut = r.status === 403 && ['part_off', 'no_chat'].includes((r.data || {}).code);
      // A client's page in its frame says so as a page.
      const refused = shut || (rule === 'never' && r.status === 403) || (path.startsWith('/api/view') && r.status === 401);
      if (refused === wants(rule, preset.on)) wrong.push(`${method} ${path}: ${r.status} ${r.text.slice(0, 90)}`);
      // Refused before any of it ran: only the word that it's off comes back.
      if (shut) assert.ok(r.text.length < 200 && !/[A-Z]+X /.test(r.text), path);
      assert.notEqual(r.status, 500, `${path}: ${r.text.slice(0, 200)}`);
    }
    assert.deepEqual(wrong, []);
    const me = await get('manager', '/api/auth-me');
    assert.deepEqual(me.data.parts, Object.fromEntries(SWITCHES.map((p) => [p, preset.on.includes(p)])));
    assert.equal(me.data.chat, preset.on.includes('chat'));
    assert.equal(me.data.gemini.available, preset.on.includes('gemini'));
    assert.equal(me.data.can.assist, preset.on.includes('gemini'));
  });
}

/* ---------- nothing of a closed part shows anywhere else ---------- */

/** Every page someone can read, with every record on it. */
function everything() {
  const ids = (t) => db[t].map((r) => r.id);
  return [
    ...TABLE.filter((t) => t[0] === 'GET').map((t) => t[1]),
    ...['asks', 'mine', 'done', 'delegated', 'spaces'].map((v) => `/api/work?view=${v}`),
    ...['bakery', 'harbor', 'spring', 'crmx', 'clientx', 'taskx', 'call'].map((q) => `/api/work?view=search&q=${q}`),
    ...ids('core.work_projects').flatMap((id) => [`/api/work?view=project&id=${id}`, `/api/work?view=dashboard&id=${id}`]),
    ...ids('core.work_items').map((id) => `/api/work?view=item&id=${id}`),
    ...['recent', 'search&q=taskx', 'search&q=menu'].map((v) => `/api/notebooks?view=${v}`), ...ids('core.notebooks').flatMap((id) => [`/api/notebooks?notebook=${id}`, `/api/notebooks?view=export&notebook=${id}`]),
    `/api/notebooks?kind=record&ref=${deal.clickup_id}`, `/api/notebooks?kind=item&ref=${linked.id}`,
    ...['leads', 'pipeline', 'contacts', 'crm-tasks', 'companies'].flatMap((k) => ['list', 'new', 'export'].map((v) => `/api/sales?view=${v}&key=${k}`)),
    ...db['core.tasks'].filter((t) => /^crm_/.test(kindOf[t.list_id])).flatMap((t) => ['record', 'edit'].map((v) => `/api/sales?view=${v}&id=${encodeURIComponent(t.clickup_id)}`)),
    ...['new', 'all', 'mine', 'archived'].map((f) => `/api/inbox?filter=${f}`), `/api/inbox?record=${deal.clickup_id}`, '/api/inbox?op=count',
    ...threads.map((k) => `/api/inbox?thread=${encodeURIComponent(k)}`),
    `/api/messages?record=${lead.clickup_id}`, `/api/messages?record=${deal.clickup_id}`, '/api/trash?view=suspects',
    ...ids('frontrow.companies').flatMap((id) => [`/api/updates?companyId=${id}`, `/api/statements?companyId=${id}`, `/api/portfolio?companyId=${id}`, `/api/contacts?companyId=${id}`]),
    `/api/team?personId=${P.manager.id}`, '/api/events?op=choices', `/api/chat?view=room&id=${CHAT.team}`
  ];
}

for (const [label, on, hidden] of [
  ['Tasks and chat', ['tasks', 'chat'], ['CRMX', 'CLIENTX']],
  ['Sales', ['crm', 'chat'], ['TASKX', 'CLIENTX']],
  ['Clients alone', ['clients'], ['TASKX', 'CRMX']],
  ['Chat only', ['chat'], ['TASKX', 'CRMX', 'CLIENTX']]
]) {
  test(`leaks: “${label}” never shows a name from ${hidden.join(' or ')}`, async () => {
    give('manager', on);
    // Someone in every line's list, a notification of each kind, and a chat message about a task.
    db['core.notifications'] = [['/#/work/i/1', 'TASKX due', 'due'], ['/#/leads/1', 'CRMX lead', 'inbox'], ['/#/clients/1', 'CLIENTX wrote', 'work'], ['', 'TASKX', 'input']].map(([url, title, kind], n) => ({ id: `1e000000-0000-4000-8000-00000000000${n}`, person_id: P.manager.id, title, body: `${title} `, url, kind, created_at: new Date().toISOString(), read_at: null }));
    db['core.chat_messages'][0].item_id = linked.id;
    const found = []; let seen = 0;
    for (const path of everything()) {
      const r = await get('manager', path);
      assert.notEqual(r.status, 500, `${path}: ${r.text.slice(0, 200)}`);
      if (r.status === 200) seen++;
      for (const word of hidden) if (r.text.includes(`${word} `)) found.push(`${path} → ${r.text.slice(Math.max(0, r.text.indexOf(`${word} `) - 80), r.text.indexOf(`${word} `) + 40)}`);
    }
    assert.deepEqual(found, []);
    assert.ok(seen >= 6, `${seen} pages answered`);
  });
}

test('leaks: the marks work: with everything on, all three show', async () => {
  give('manager', PARTS.map((p) => p.id));
  let text = '';
  for (const path of [`/api/work?view=item&id=${linked.id}`, `/api/sales?view=record&id=${deal.clickup_id}`, '/api/companies', '/api/work?view=today']) text += (await get('manager', path)).text;
  for (const w of ['TASKX', 'CRMX', 'CLIENTX']) assert.ok(text.includes(w), w);
});

/* ---------- switches and roles ---------- */

test('a switch never lifts a role', async () => {
  for (const who of ['am', 'advisor']) {
    give(who, PARTS.map((p) => p.id));
    for (const [path, status] of [['/api/sales', 403], ['/api/inbox', 403], ['/api/settings', 403], ['/api/team', 403], ['/api/agent-files', 403]]) assert.equal((await get(who, path)).status, status, `${who} ${path}`);
  }
  assert.equal((await send('advisor', 'POST', '/api/assist', { task: 'title', companyId: co.id })).status, 403);
  assert.equal((await send('advisor', 'POST', '/api/updates', { companyId: co.id, title: 'x' })).status, 403);
  // And only the clients assigned to them, as before.
  const mine = (await get('am', '/api/companies')).data.companies.map((c) => c.id);
  const theirs = new Set(db['frontrow.staff_company_assignments'].filter((a) => a.person_id === P.am.id).map((a) => a.company_id));
  assert.ok(mine.length && mine.every((id) => theirs.has(id)));
});

test('super admins open everything, whatever their row says', async () => {
  give('boss', []);
  for (const path of ['/api/work', '/api/sales', '/api/companies', '/api/settings']) assert.equal((await get('boss', path)).status, 200, path);
  assert.deepEqual((await get('boss', '/api/auth-me')).data.parts, { tasks: true, crm: true, clients: true, gemini: true });
});

test('before sql/058 a role opens what it did; after it, no row opens nothing, and trouble reading never opens', async () => {
  const gone = { select: async () => { throw Object.assign(new Error('no'), { status: 404, body: '{"code":"PGRST205"}' }); } };
  assert.deepEqual(await partsFor(P.am.id, 'account_manager', gone), { tasks: true, crm: true, clients: true, gemini: true });
  assert.deepEqual(await partsFor(P.am.id, 'account_manager', { select: async () => [] }), { tasks: false, crm: false, clients: false, gemini: false });
  assert.deepEqual(await partsFor(null, 'manager', { select: async () => [] }), { tasks: false, crm: false, clients: false, gemini: false });
  await assert.rejects(partsFor(P.am.id, 'manager', { select: async () => { throw Object.assign(new Error('down'), { status: 503 }); } }));
  assert.equal(opens(null, 'tasks'), false);
  assert.equal(opens(ITSELF, 'tasks'), true);
});

test('switching a part off closes it in the middle of a session, and on opens it again', async () => {
  give('manager', ['crm', 'tasks']);
  assert.equal((await get('manager', '/api/sales')).status, 200);
  const off = await send('boss', 'PATCH', `/api/team?personId=${P.manager.id}`, { parts: { crm: false } });
  assert.deepEqual([off.status, off.data.parts.crm, off.data.parts.tasks], [200, false, true]);
  const r = await get('manager', '/api/sales');
  assert.deepEqual([r.status, r.data.code, r.data.part], [403, 'part_off', 'crm']);
  assert.equal((await get('manager', '/api/work')).status, 200);
  await send('boss', 'PATCH', `/api/team?personId=${P.manager.id}`, { parts: { crm: true } });
  assert.equal((await get('manager', '/api/sales')).status, 200);
});

test('Gemini off means no call to it, from any of its places', async () => {
  const page = db['core.notebook_pages'].find((p) => !p.deleted_at);
  page.transcript = 'Dana: the photos are ready.';
  const uses = [
    ['/api/assist', { task: 'title', companyId: co.id, notes: 'New photos are up', type: 'update' }],
    ['/api/capture', { op: 'read', text: 'Called Harbor about the site, follow up Thursday' }], ['/api/capture', { op: 'recap', record: lead.clickup_id, id: lead.clickup_id }],
    ['/api/inbox', { op: 'suggest', key: threads[0] }], ['/api/notebooks', { op: 'draft', id: page.id }], ['/api/messages', { op: 'draft', record: lead.clickup_id, mode: 'new', about: 'hello', channel: 'email' }]
  ];
  give('manager', ['tasks', 'crm', 'clients', 'chat']);
  asked = 0;
  for (const [path, body] of uses) { const r = await send('manager', 'POST', path, body); assert.equal(r.status, 403, `${path} ${r.text.slice(0, 120)}`); assert.equal(r.data.part, 'gemini'); }
  assert.equal(asked, 0);
  give('manager', PARTS.map((p) => p.id));
  for (const [path, body] of uses) await send('manager', 'POST', path, body);
  assert.ok(asked >= 4, `with it on, Gemini is asked (${asked})`);
  // One check for every use: nothing outside lib/gemini.js writes to Gemini but through askFor.
  for (const dir of ['../lib', '../api']) for (const f of readdirSync(here(dir))) {
    if (!f.endsWith('.js') || f === 'gemini.js' || f === '_system-map.js') continue;
    const src = readFileSync(here(`${dir}/${f}`), 'utf8');
    assert.ok(!/generativelanguage|:generateContent/.test(src), `${f} calls Gemini itself`);
    const names = (src.match(/import \{([^}]*)\} from '[^']*gemini\.js'/) || [])[1] || '';
    assert.deepEqual(names.split(',').map((s) => s.trim()).filter((s) => s && !['geminiConfig', 'askFor', 'levelModels', 'testGeminiKey', 'cleanText', 'stripFences'].includes(s)), [], f);
  }
});

/* ---------- changing them ---------- */

test('only super admins change switches, never their own, never another super admin’s; every change is in the audit log', async () => {
  give('manager', ['tasks']); give('am', ['tasks', 'clients']);
  const patch = (who, id, parts) => send(who, 'PATCH', `/api/team?personId=${id}`, { parts });
  assert.equal((await patch('manager', P.am.id, { crm: true })).status, 403);
  assert.equal((await patch('manager', P.manager.id, { crm: true })).status, 403);
  assert.equal((await patch('boss', P.boss.id, { crm: false })).status, 400);
  db['core.tool_access'].push({ person_id: P.advisor.id, tool: 'frontrow', role: 'super_admin' });
  db['core.tool_access'] = db['core.tool_access'].filter((r) => !(r.person_id === P.advisor.id && r.role === 'supervisor'));
  assert.equal((await patch('boss', P.advisor.id, { crm: false })).status, 400);
  Object.assign(db['core.tool_access'].find((r) => r.person_id === P.advisor.id), { role: 'supervisor' });
  for (const odd of [{ admin: true }, { crm: 'yes' }, {}, [], null]) assert.equal((await patch('boss', P.am.id, odd)).status, 400, JSON.stringify(odd));
  const before = db['core.audit_log'].length;
  assert.equal((await patch('boss', P.am.id, { clients: false, gemini: true })).status, 200);
  const log = db['core.audit_log'].slice(before).find((a) => a.action === 'access.switches');
  assert.equal(log.actor_person_id, P.boss.id);
  assert.deepEqual([log.detail.from.clients, log.detail.to.clients, log.detail.to.gemini], [true, false, true]);
  const row = db['core.access_parts'].find((r) => r.person_id === P.am.id);
  assert.equal(row.set_by, P.boss.id); assert.ok(row.set_at);
  // Someone with no role has the chat alone: a switch without a role would open nothing, so it's refused.
  db['core.people'].push({ id: '10000000-0000-4000-8000-000000000099', email: 'casey@example.com', full_name: 'Casey Hart', active: true });
  assert.equal((await patch('boss', '10000000-0000-4000-8000-000000000099', { tasks: true })).status, 409);
});

test('someone new starts with only what was chosen, and leaves with nothing', async () => {
  const none = await send('boss', 'POST', '/api/team', { email: 'new1@example.com', role: 'manager' });
  assert.equal(none.status, 201);
  assert.deepEqual(await partsFor(none.data.personId, 'manager'), { tasks: false, crm: false, clients: false, gemini: false });
  const some = await send('boss', 'POST', '/api/team', { email: 'new2@example.com', role: 'manager', parts: { crm: true, chat: false } });
  assert.deepEqual(await partsFor(some.data.personId, 'manager'), { tasks: false, crm: true, clients: false, gemini: false });
  assert.equal((await send('boss', 'DELETE', `/api/team?personId=${some.data.personId}`)).status, 200);
  assert.equal(db['core.access_parts'].some((r) => r.person_id === some.data.personId), false);
});

test('the Team page lists everyone’s switches for super admins alone, assistants too', async () => {
  give('manager', ['tasks']);
  const d = (await get('boss', '/api/team')).data;
  assert.equal(d.switches, true);
  assert.deepEqual(d.team.find((p) => p.personId === P.manager.id).parts, { tasks: true, crm: false, clients: false, gemini: false });
  assert.deepEqual(d.team.find((p) => p.personId === P.boss.id)?.parts ?? { tasks: true }, d.team.find((p) => p.personId === P.boss.id) ? { tasks: true, crm: true, clients: true, gemini: true } : { tasks: true });
  assert.ok(d.assistants.length);
  const seen = (await get('manager', '/api/team')).data;
  assert.equal(seen.assistants, undefined);
  assert.ok(seen.team.every((p) => p.parts === undefined));
  // An assistant's switches change the same way; Gemini isn't one of theirs.
  const a = d.assistants.find((x) => x.personId === juno) || d.assistants[0];
  const r = await send('boss', 'PATCH', `/api/team?personId=${a.personId}`, { parts: { tasks: true, clients: false } });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual([r.data.parts.tasks, r.data.parts.clients], [true, false]);
  assert.equal((await send('boss', 'PATCH', `/api/team?personId=${a.personId}`, { parts: { gemini: true } })).status, 400);
});

test('preview takes a role and any set of parts, and can always be ended', async () => {
  const on = await send('boss', 'POST', '/api/auth-me?action=preview', { role: 'manager', parts: ['tasks', 'nonsense'] });
  assert.deepEqual(on.data.parts, ['tasks']);
  const cookie = decodeURIComponent(on.cookies.find((c) => /preview/.test(c)).match(/=([^;]*)/)[1]);
  const as = (path, method = 'GET', body) => send('boss', method, path, body, { preview: cookie });
  const me = (await as('/api/auth-me')).data;
  assert.deepEqual([me.role, me.previewing, me.chat, me.parts], ['manager', true, false, { tasks: true, crm: false, clients: false, gemini: false }]);
  assert.equal((await as('/api/work')).status, 200);
  assert.equal((await as('/api/sales')).status, 403);
  assert.equal((await as('/api/chat')).status, 403);
  assert.equal((await as('/api/auth-me?action=preview', 'POST', { role: '' })).status, 200);
  // Someone else's preview cookie does nothing.
  give('manager', ['tasks']);
  assert.equal((await send('manager', 'GET', '/api/sales', undefined, { preview: 'manager~crm' })).status, 403);
});

/* ---------- keys ---------- */

test('a key that opens the chat opens nothing else, on any address', async () => {
  const { botOfKey, PURPOSES } = await import('../lib/api-keys.js');
  const { addressesReached } = { addressesReached: [] };
  db['core.api_keys'].push({ id: '1a000000-0000-4000-8000-0000000000aa', purpose: 'chat-pam', label: 'x', key_hash: createHash('sha256').update(KEYED).digest('hex'), key_hint: 'ab12', created_at: new Date().toISOString(), revoked_at: null, last_used_at: null });
  if (!db['core.agents'].some((a) => a.code === 'relay')) db['core.agents'].push({ id: '61000000-0000-4000-8000-0000000000f1', code: 'relay', name: 'Pam', status: 'active', platform: 'grok', person_id: juno });
  const bearer = new Request('https://x.test/', { headers: { authorization: `Bearer ${KEYED}` } });
  assert.equal((await botOfKey(bearer, 'chat')).code, 'relay');
  // “Its own tasks” is named, and off: a key that lists it still opens nothing.
  PURPOSES['chat-pam'].opens.push('own_tasks');
  try { for (const part of ['own_tasks', 'tasks', 'crm', 'clients', 'gemini', 'toString']) assert.equal(await botOfKey(bearer, part), null, part); } finally { PURPOSES['chat-pam'].opens.pop(); }
  assert.deepEqual(PURPOSES['chat-pam'].opens, ['chat']);
  for (const f of files.filter((x) => x !== 'chat-connector')) for (const method of ['GET', 'POST']) {
    const r = await call(await handler(f), `/api/${f}`, { method, headers: { authorization: `Bearer ${KEYED}`, 'x-form-secret': KEYED }, body: method === 'POST' ? {} : undefined });
    const text = await r.text();
    if (r.status < 400 && !['auth-me', 'auth-request', 'attach', 'unsubscribe'].includes(f)) addressesReached.push(`${method} ${f}: ${r.status} ${text.slice(0, 80)}`);
    assert.ok(!/(TASKX|CRMX|CLIENTX) /.test(text), f);
  }
  assert.deepEqual(addressesReached, []);
});

/* ---------- the page ---------- */

test('ready-made choices, and the part each page and guide belongs to', () => {
  for (const p of PRESETS) assert.equal(presetOf(Object.fromEntries(p.on.map((id) => [id, true]))).id, p.id);
  assert.equal(presetOf({ crm: true }), null);
  assert.equal(presetOf({ tasks: true, crm: true, clients: true, chat: true }, ['chat', 'tasks', 'crm', 'clients']).id, 'all', 'an assistant’s everything leaves Gemini out');
  assert.deepEqual(['/#/work/i/1', '#/leads', '#/clients/2', '#/chat/1', '#/profile', '#/team'].map(partOfPage), ['tasks', 'crm', 'clients', 'chat', null, null]);
  for (const s of GUIDE_STEPS) for (const p of s.parts || []) assert.ok(PARTS.some((x) => x.id === p), `${s.id}: ${p}`);
  assert.deepEqual([ANYONE, SUPER].map((r) => typeof r), ['string', 'string']);
});

test('emails, pushes and the calendar link keep to what’s open', async () => {
  const { openTo } = await import('../lib/notify.js');
  give('manager', ['crm']); give('am', ['tasks']);
  db['core.tool_access'].push({ person_id: P.boss.id, tool: 'frontrow', role: 'super_admin' });
  const two = [P.manager.id, P.am.id, P.boss.id];
  assert.deepEqual(await openTo(two, 'tasks'), [P.am.id, P.boss.id]);
  assert.deepEqual(await openTo(two, 'crm'), [P.manager.id, P.boss.id]);
  assert.deepEqual(await openTo(two, 'clients'), [P.boss.id]);
  // A task assigned to someone without Tasks doesn't reach their phone, and a client's message doesn't reach their mail.
  const { notify } = await import('../lib/push.js');
  const had = db['core.notifications'].length;
  await notify([P.manager.id, P.am.id], { kind: 'work', title: 'Assigned to you', body: 'x', url: '/#/work/i/1' });
  assert.deepEqual(db['core.notifications'].slice(had).map((n) => n.person_id), [P.am.id]);
  // The private calendar link stops with Tasks and starts again with it.
  give('manager', ['tasks']);
  const url = new URL((await send('manager', 'POST', '/api/calendar', { op: 'make' })).data.url);
  const feed = async () => (await call(await handler('calendar'), `${url.pathname}${url.search}`)).status;
  assert.equal(await feed(), 200);
  give('manager', ['crm', 'clients', 'chat']);
  assert.equal(await feed(), 404);
  give('manager', ['tasks']);
  assert.equal(await feed(), 200);
});

test('a change can’t reach into a closed part either', async () => {
  const tried = async (on, list) => {
    give('manager', on);
    const before = JSON.stringify([db['core.trash'], db['core.work_links'], db['core.work_items'].length, db['core.tasks'].length, db['core.task_comments'].length, db['core.task_links']]);
    for (const [path, body] of list) {
      const r = await send('manager', 'POST', path, body);
      assert.ok(r.status >= 400 && r.status < 500, `${path} ${JSON.stringify(body)}: ${r.status} ${r.text.slice(0, 120)}`);
      assert.ok(!/(TASKX|CRMX|CLIENTX) /.test(r.text), r.text.slice(0, 200));
    }
    assert.equal(JSON.stringify([db['core.trash'], db['core.work_links'], db['core.work_items'].length, db['core.tasks'].length, db['core.task_comments'].length, db['core.task_links']]), before);
  };
  const own = db['core.work_items'].find((i) => i.project_id === linked.project_id && i.id !== linked.id);
  const inTrash = db['core.trash'].map((t) => t.id);
  assert.ok(inTrash.length);
  await tried(['tasks'], [
    ['/api/work', { op: 'link', id: own.id, record: deal.id, relation: 'about' }], ['/api/work', { op: 'link', id: own.id, company: co.id, relation: 'about' }],
    ['/api/trash', { op: 'delete', kind: 'record', refs: [lead.clickup_id] }], ['/api/trash', { op: 'keep', refs: [lead.clickup_id] }],
    ['/api/notebooks', { op: 'create', kind: 'record', ref: deal.clickup_id, title: 'x', name: 'x' }]
  ]);
  const account = db['core.tasks'].find((t) => kindOf[t.list_id] === 'crm_accounts');
  await tried(['crm'], [
    ['/api/trash', { op: 'delete', kind: 'item', refs: [own.id] }], ['/api/trash', { op: 'delete', kind: 'record', refs: [account.clickup_id] }],
    ['/api/sales', { op: 'note', id: account.clickup_id, tag: '#call', text: 'x' }], ['/api/sales', { op: 'link', id: lead.clickup_id, to: account.clickup_id }],
    ['/api/inbox', { op: 'link', key: threads[0], record: account.clickup_id }]
  ]);
  give('manager', ['tasks', 'crm', 'clients']);
  assert.equal((await send('manager', 'POST', '/api/work', { op: 'link', id: own.id, record: deal.id, relation: 'about' })).status, 200, 'with both on, it links');
});
