/* One short MKC ID for every record (sql/064, lib/mkc-id.js): what tells a
 * record made here from one of ClickUp's, finding a record by its ID, and that
 * an ID opens nothing by itself. All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
import { fakeBackend, fakeClickUp, install, call, ORG_IDS, seedOrganizations } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { runMirror, mirrorTask, markGone } = await import('../lib/mirror.js');
const { flush, forgetReady } = await import('../lib/outbox.js');
const crm = await import('../lib/crm-records.js');
const { idIn } = await import('../lib/mkc-id.js');
const { importRecord } = await import('../lib/sync.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const MADE = /^mkc[0-9a-hjkmnp-tv-z]{8}$/;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const id = (n, k = 'a') => `${k.repeat(8)}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P = { boss: id(1), mgr: id(2), am: id(3) };
const CU = { leads: '901710477809', accounts: '901710481777', deals: '901710326878', contacts: '901710477009', tasks: '901714539764' };
const KIND = { leads: 'crm_leads', accounts: 'crm_accounts', deals: 'crm_pipeline', contacts: 'crm_contacts', tasks: 'crm_tasks' };
const L = Object.fromEntries(Object.keys(CU).map((k, n) => [k, id(n + 1, 'c')]));
const LONG = `core:${'0f'.repeat(16)}`;
const S = { open: id(1, 'b'), mine: id(2, 'b') };
const J = { open: id(1, 'f'), mine: id(2, 'f') };
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const soon = new Date(Date.now() + 864e5).toISOString();
const statuses = [{ status: 'to do', type: 'open' }, { status: 'done', type: 'closed' }];

/** Lists that still live in ClickUp, a record ClickUp knows, one made here since MKC IDs and one made here before. */
async function world() {
  const clickup = fakeClickUp({
    lists: Object.entries(CU).map(([k, v]) => ({ id: v, name: k, statuses, folder: { id: 'f' }, space: { id: 's' } })),
    fieldDefs: Object.fromEntries(Object.values(CU).map((v) => [v, [{ id: 'rel', name: 'Related Account', type: 'list_relationship', type_config: {} }]])),
    tasks: [{ id: '86sample1', name: 'Corner Café', list: { id: CU.accounts }, status: { status: 'to do', type: 'open' }, date_updated: '1', custom_fields: [], _comments: [] },
      { id: '86deal001', name: 'Café site', list: { id: CU.deals }, status: { status: 'to do', type: 'open' }, date_updated: '1', custom_fields: [], _comments: [] }]
  });
  const people = { boss: 'super_admin', mgr: 'manager', am: 'account_manager' };
  const b = fakeBackend({ sqlPath: SQL, clickup, seed: { ...seedOrganizations(),
    'core.people': Object.keys(people).map((k) => ({ id: P[k], email: `${k}@mkc.test`, full_name: `${k} Sample`, active: true })),
    'core.tool_access': Object.entries(people).map(([k, role]) => ({ person_id: P[k], tool: 'frontrow', role })),
    'core.sessions': Object.keys(people).map((k) => ({ token_hash: sha(`${k}-token`), email: `${k}@mkc.test`, person_id: P[k], expires_at: soon })),
    'core.lists': Object.entries(CU).map(([k, v]) => ({ id: L[k], clickup_list_id: v, name: k, kind: KIND[k], active: true, home: 'clickup', statuses: [{ name: 'to do', type: 'open' }, { name: 'done', type: 'closed' }], fields: [] })),
    'core.work_spaces': [{ id: S.open, slug: 'jtg', name: 'JTG', private: false, members_only: false, archived: false, sort: 0 }, { id: S.mine, slug: 'mine', name: 'Mine', private: true, members_only: true, archived: false, sort: 1 }],
    'core.work_space_members': [{ space_id: S.mine, person_id: P.boss }],
    'core.work_projects': [{ id: J.open, space_id: S.open, name: 'Site tasks', kind: 'tasks', archived: false, clickup_list_id: null }, { id: J.mine, space_id: S.mine, name: 'Home', kind: 'tasks', archived: false, clickup_list_id: null }],
    'core.work_items': [
      { id: id(1, 'e'), project_id: J.open, title: 'Spring page', status: 'To Do', status_type: 'open', closed: false, archived: false, source: 'native', clickup_id: null, tags: [], fields: {}, sort: 0 },
      { id: id(2, 'e'), project_id: J.mine, title: 'A private thing', status: 'To Do', status_type: 'open', closed: false, archived: false, source: 'native', clickup_id: null, tags: [], fields: {}, sort: 0 }],
    'core.notebooks': [{ id: id(1, '9'), entry_kind: 'item', entry_id: id(1, 'e'), title: '', main: true, private: false, owner_person_id: null, template: 'item', archived_at: null }, { id: id(2, '9'), entry_kind: 'item', entry_id: id(1, 'e'), title: 'Just mine', main: false, private: true, owner_person_id: P.boss, template: null, archived_at: null }],
    'core.notebook_pages': [{ id: id(3, '9'), notebook_id: id(1, '9'), parent_id: null, title: 'Kick-off', body: 'Hi', kind: 'page', state: null, pinned: false, sort: 0, blank: false, version: 1, archived_at: null }, { id: id(4, '9'), notebook_id: id(2, '9'), parent_id: null, title: 'Secret plan', body: 'Shh', kind: 'page', state: null, pinned: false, sort: 0, blank: false, version: 1, archived_at: null }],
    'core.events': [{ id: id(5, '9'), space_id: S.open, kind: 'event', title: 'Photo day', starts_at: soon, ends_at: soon, all_day: false, status: 'on', guests: [], tags: [], owner_person_id: P.mgr }, { id: id(6, '9'), space_id: S.mine, kind: 'event', title: 'Dentist', starts_at: soon, ends_at: soon, all_day: false, status: 'on', guests: [], tags: [], owner_person_id: P.boss }]
  } });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: 'pk_test', SITE_URL: 'https://manager.test', CORE_CLICKUP_PACE_MS: '0', CRON_SECRET: 'cron-secret-123', GEMINI_API_KEY: '', OFFICE_CORE_KEY: 'office-door-key-for-tests-0000000000' });
  forgetReady();
  await runMirror({});
  const { insert } = await import('../lib/core.js');
  const [here] = await insert('core', 'tasks', [{ made_in: 'core', list_id: L.accounts, name: 'North Gym', status: 'to do', status_type: 'open' }]);
  const [older] = await insert('core', 'tasks', [{ clickup_id: LONG, list_id: L.contacts, name: 'Dana Cole', status: 'to do', status_type: 'open' }]);
  return { b, clickup, here, older, row: (cid) => b.db['core.tasks'].find((t) => t.clickup_id === cid) };
}
const get = async (who, query) => { const r = await call((await import('../api/work.js')).default, `/api/work?${query}`, { cookie: who ? as(who) : undefined }); return { status: r.status, body: await r.json() }; };
const find = async (who, text) => (await get(who, `view=mkc_id&id=${encodeURIComponent(text)}`)).body.found;
const asked = (w) => { const seen = []; const real = globalThis.fetch; globalThis.fetch = (u, i) => { if (String(u).includes('api.clickup.com')) seen.push(`${(i && i.method) || 'GET'} ${new URL(u).pathname} ${(i && i.body) || ''}`); return real(u, i); }; return seen; };

test('a record keeps ClickUp’s ID; one made here gets its own from the database, and nobody else’s', async () => {
  const w = await world();
  assert.equal(w.row('86sample1').mkc_id, '86sample1', 'ClickUp’s, letter for letter');
  assert.equal(w.row('86sample1').made_in, 'clickup');
  assert.match(w.here.mkc_id, MADE);
  assert.equal(w.here.clickup_id, w.here.mkc_id, 'the same ID everywhere it’s pointed at');
  assert.equal(w.here.made_in, 'core');
  assert.match(w.older.mkc_id, MADE, 'one made here before gets a short ID too');
  assert.equal(w.older.clickup_id, LONG, 'and what points at its long one still works');
  const rows = ['tasks', 'work_items', 'work_projects', 'notebooks', 'notebook_pages', 'events'].flatMap((t) => w.b.db[`core.${t}`]);
  assert.ok(rows.every((r) => r.mkc_id));
  assert.equal(new Set(rows.map((r) => r.mkc_id)).size, rows.length, 'no two alike');
});

test('whatever its ID looks like, a record made here is never sent to ClickUp, asked about there or marked gone', async () => {
  const w = await world();
  const mine = w.here.clickup_id;
  const seen = asked(w);
  await runMirror({});
  for (const cid of [mine, LONG]) assert.equal(w.row(cid).gone, false, 'the nightly copy leaves it');
  assert.deepEqual(await mirrorTask(mine, {}), { kept: true });
  assert.deepEqual(await mirrorTask(mine, { force: true }), { kept: true }, 'not even when a super admin forces a copy');
  assert.equal(await markGone(mine), 0);
  assert.equal(w.row(mine).gone, false);

  const sales = (await import('../api/sales.js')).default;
  const post = async (body) => { const r = await call(sales, '/api/sales', { method: 'POST', cookie: as('mgr'), body }); return { status: r.status, body: await r.json() }; };
  for (const cid of [mine, LONG]) {
    const r = await post({ op: 'update', id: cid, change: 'status', value: 'done' });
    assert.equal(r.body.state, 'kept', 'kept here, though its list still lives in ClickUp');
    assert.equal((await post({ op: 'note', id: cid, tag: '#call', text: 'Left a message' })).status, 200);
  }
  // Someone puts a kept change back in the queue (a list that rejoins ClickUp does).
  for (const o of w.b.db['core.outbox']) o.state = 'pending';
  await flush({});
  assert.ok(w.b.db['core.outbox'].every((o) => o.state === 'kept'));
  assert.equal(await crm.comment(mine, 'A note from the portal'), true, 'the portal’s note goes on the record here');

  // The office's old door writes straight to ClickUp.
  const office = (await import('../api/core-office.js')).default;
  const r = await office.fetch(new Request('https://manager.test/api/core-office', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer office-door-key-for-tests-0000000000', 'x-office-key': 'office-door-key-for-tests-0000000000' }, body: JSON.stringify({ op: 'comment', id: mine, text: 'Hello', actor: 'ea' }) }));
  assert.equal(r.status, 404, 'that door doesn’t reach a record made here');

  // Deleted forever: the register still says it was made here.
  w.b.db['core.tasks'] = w.b.db['core.tasks'].filter((t) => t.clickup_id !== mine);
  assert.equal(await crm.comment(mine, 'Too late'), false);
  await assert.rejects(importRecord(LONG.replace('0f', '0e'), {}), 'an unknown one is looked up as before');
  assert.ok(!seen.some((s) => s.includes(mine) || s.includes(encodeURIComponent(LONG)) || s.includes(LONG)), seen.filter((s) => s.includes('mkc')).join('\n'));
  assert.ok(seen.length > 3, 'ClickUp was still asked about its own');
});

test('a ClickUp record linked to one made here: ClickUp isn’t given the ID', async () => {
  const w = await world();
  const seen = asked(w);
  const sales = (await import('../api/sales.js')).default;
  const r = await call(sales, '/api/sales', { method: 'POST', cookie: as('mgr'), body: { op: 'link', id: '86deal001', to: w.here.clickup_id } });
  assert.equal(r.status, 200);
  const o = w.b.db['core.outbox'].find((x) => x.change === 'field');
  assert.equal(o.state, 'failed');
  assert.match(o.last_error, /made in MKC Core/);
  assert.ok(!seen.some((s) => / \{.*"add"/.test(s) && s.includes(w.here.clickup_id)));
});

test('made here while the lists live in ClickUp, and after they leave: no extra step', async () => {
  const w = await world();
  const sales = (await import('../api/sales.js')).default;
  const make = async (name) => { const r = await call(sales, '/api/sales', { method: 'POST', cookie: as('mgr'), body: { op: 'create', key: 'leads', name, fields: {} } }); return r.json(); };
  const a = await make('While it lives there');
  assert.equal(a.home, 'clickup');
  assert.ok(w.clickup.store.has(a.id), 'made in ClickUp, with ClickUp’s ID');
  assert.equal(w.row(a.id).mkc_id, a.id);
  w.b.db['core.lists'].forEach((l) => { l.home = 'core'; });
  const c = await make('After it left');
  assert.match(c.id, MADE);
  assert.equal(w.row(c.id).made_in, 'core');
  assert.ok(!w.clickup.store.has(c.id));
});

test('an MKC ID finds its record, whatever kind it is, also from a pasted link', async () => {
  const w = await world();
  const of = (t, n) => w.b.db[`core.${t}`][n].mkc_id;
  assert.deepEqual(await find('mgr', w.here.mkc_id), { kind: 'record', mkc_id: w.here.mkc_id, title: 'North Gym', meta: 'account · to do', href: `#/companies/${w.here.mkc_id}` });
  assert.equal((await find('mgr', w.older.mkc_id)).href, `#/contacts/${encodeURIComponent(LONG)}`);
  assert.equal((await find('mgr', LONG)).title, 'Dana Cole', 'the long ID it had before still finds it');
  assert.equal((await find('mgr', ' 86SAMPLE1 ')).title, 'Corner Café', 'typed in capitals, with spaces');
  assert.equal((await find('mgr', of('work_items', 0))).href, `#/work/i/${id(1, 'e')}`);
  assert.equal((await find('mgr', of('work_projects', 0))).href, `#/work/p/${J.open}`);
  assert.equal((await find('mgr', of('notebooks', 0))).href, `#/notebook/${id(1, '9')}`);
  assert.equal((await find('mgr', of('notebook_pages', 0))).href, `#/notebook/${id(1, '9')}/${id(3, '9')}`);
  const e = await find('mgr', of('events', 0));
  assert.equal(e.event.title, 'Photo day');
  for (const link of [`https://core.mkcworkspace.com/t/${w.here.mkc_id}`, `https://core.mkcworkspace.com/#/t/${w.here.mkc_id}`]) assert.equal((await find('mgr', link)).title, 'North Gym');
  assert.equal(idIn('https://app.clickup.com/t/86sample1'), '86sample1');
  assert.equal(idIn('https://app.clickup.com/t/25724879/86sample1?x=1'), '86sample1');
  for (const no of ['', 'a', 'two words', '../etc', 'id=eq.1', 'x,y', '%', null]) assert.equal(idIn(no), '', String(no));

  const s = (await get('mgr', `view=search&q=${w.here.mkc_id}`)).body;
  assert.equal(s.exact.title, 'North Gym', 'typed into Search, it’s the one answer');
  assert.deepEqual([s.work.length, s.sales.length], [0, 0]);
  const words = (await get('mgr', 'view=search&q=Spring')).body;
  assert.equal(words.exact, null);
  assert.equal(words.work[0].title, 'Spring page', 'words search as before');
});

test('an MKC ID is a label: it opens nothing its own page wouldn’t, and says nothing about what it can’t', async () => {
  const w = await world();
  const of = (t, n) => w.b.db[`core.${t}`][n].mkc_id;
  const secret = { item: of('work_items', 1), project: of('work_projects', 1), event: of('events', 1), notebook: of('notebooks', 1), page: of('notebook_pages', 1) };
  for (const [kind, x] of Object.entries(secret)) {
    assert.ok(await find('boss', x), `${kind}: its owner finds it`);
    const no = await get('mgr', `view=mkc_id&id=${x}`);
    assert.deepEqual([no.status, no.body], [200, { found: null }], `${kind}: a manager who can’t open it`);
  }
  assert.deepEqual((await get('mgr', 'view=mkc_id&id=mkc00000000')).body, { found: null }, 'the same answer as one that doesn’t exist');
  // Sales is for managers; an account manager with no spaces finds nothing at all.
  for (const x of [w.here.mkc_id, '86sample1', ...Object.values(secret), of('work_items', 0)]) assert.equal(await find('am', x), null);
  assert.equal((await get('am', `view=search&q=${w.here.mkc_id}`)).body.exact, null);
  // Signed out: refused, as for every page.
  assert.equal((await get(null, `view=mkc_id&id=${w.here.mkc_id}`)).status, 401);
  // In the Trash: not found.
  Object.assign(w.row(w.here.clickup_id), { gone: true, trashed_at: soon });
  assert.equal(await find('mgr', w.here.mkc_id), null);
  // It doesn't work as a session, a sign-in or a portal address.
  const r = await call((await import('../api/auth-me.js')).default, '/api/auth-me', { cookie: `__Host-frontrow_mgr_sid=${w.here.mkc_id}` });
  assert.notEqual((await r.json()).authenticated, true);
});

test('nothing in the app tells a Core record from a ClickUp one by how its ID looks', () => {
  const files = [['../lib/', 'lib'], ['../api/', 'api'], ['../js/', 'js'], ['../../frontrow/lib/', 'frontrow/lib'], ['../../frontrow/api/', 'frontrow/api']]
    .flatMap(([d, n]) => readdirSync(new URL(d, import.meta.url)).filter((f) => f.endsWith('.js')).map((f) => [`${n}/${f}`, readFileSync(new URL(d + f, import.meta.url), 'utf8')]));
  const allowed = {
    // Notes waiting for ClickUp have a "core:" placeholder of their own (core.task_comments), which isn't a record's ID.
    'lib/mirror.js': /startsWith\('core:'\)/, 'lib/outbox.js': /local\.startsWith\('core:'\)|`core:\$\{randomUUID\(\)\}`/, 'lib/sales.js': /clickup_comment_id \|\| ''\)\.startsWith\('core:'\)/,
    'lib/crm-records.js': /clickup_comment_id: `core:/, 'frontrow/lib/crm-records.js': /clickup_comment_id: `core:/,
    // What an id may look like at all, before it's looked up.
    'lib/list-home.js': /okRecordId = /, 'lib/mkc-id.js': /\.test\(id\) \? id : ''/, 'api/companies.js': /isn’t valid/
  };
  const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/ \/\/ .*$/, ''));
  for (const [name, src] of files) {
    for (const line of code(src)) {
      if (!/['"`^(]core:|['"`^(]mkc\[|startsWith\('mkc/.test(line)) continue;
      assert.ok(allowed[name] && allowed[name].test(line), `${name}: ${line.trim().slice(0, 160)}`);
    }
  }
  assert.ok(files.length > 150);
});

test('sql/064 covers every kind of record, and its undo takes off what it put on', () => {
  const up = readFileSync(new URL('../sql/064_core_mkc_ids.sql', import.meta.url), 'utf8');
  const down = readFileSync(new URL('../sql/undo/064_core_mkc_ids_undo.sql', import.meta.url), 'utf8');
  for (const t of ['tasks', 'work_items', 'work_projects', 'notebooks', 'notebook_pages', 'events']) {
    assert.match(up, new RegExp(`alter table core\\.${t} add column if not exists mkc_id text`));
    assert.match(up, new RegExp(`\\('${t}', '\\w+_id', `));
    assert.match(down, new RegExp(`alter table core\\.${t} drop column if exists mkc_id`));
  }
  assert.doesNotMatch(down, /drop table/, 'the register stays, so an ID is never given out twice');
  assert.match(up, /revoke all on core\.mkc_ids from public, anon, authenticated, service_role/);
});

test('the client portal never reads or shows an MKC ID', () => {
  const dir = new URL('../../frontrow/', import.meta.url);
  for (const d of ['api/', 'js/']) for (const f of readdirSync(new URL(d, dir)).filter((x) => x.endsWith('.js'))) assert.doesNotMatch(readFileSync(new URL(d + f, dir), 'utf8'), /mkc_id/, `${d}${f}`);
});
