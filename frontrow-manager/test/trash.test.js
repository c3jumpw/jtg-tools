/* The Trash, spam kept out of Leads, and what the CRM lists need to leave
 * ClickUp (sql/044): lib/trash.js, lib/spam.js, lib/sync.js reading MKC Core's
 * own records, lib/crm-records.js, lib/account-status.js, leaveCrm and
 * lib/notebook-import.js. All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, fakeClickUp, install, call, ORG_IDS, seedOrganizations } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { choppedGmail, emailKey, looksLikeSpam, leadFacts, nameless } = await import('../lib/spam.js');
const { runMirror, mirrorTask } = await import('../lib/mirror.js');
const { forgetReady } = await import('../lib/outbox.js');
const { runSync } = await import('../lib/sync.js');
const { intakeActivity } = await import('../lib/crm-intake.js');
const crm = await import('../lib/crm-records.js');
const { planDoc, tidy, written, dayIn, docId, tickImports } = await import('../lib/notebook-import.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const id = (n, k = 'a') => `${k.repeat(8)}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P = { boss: id(1), mgr: id(2), am: id(3) };
const L = { leads: id(1, 'c'), deals: id(2, 'c'), contacts: id(3, 'c'), accounts: id(4, 'c'), tasks: id(5, 'c') };
const CU = { leads: '901710477809', deals: '901710326878', contacts: '901710477009', accounts: '901710481777', tasks: '901714539764' };
const S = { open: id(1, 'b'), locked: id(2, 'b') };
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const now = () => new Date().toISOString();
const ago = (days) => new Date(Date.now() - days * 864e5).toISOString();
const STATUS = { id: 'c5315bbe-aada-489b-8efd-d48f75cda9d5', name: 'Account Status', type: 'drop_down' };
const EMAIL = { id: '7e3e1cac-80c3-4424-988c-e66c89b44fe5', name: 'Primary Contact Email', type: 'email' };
const statuses = [{ name: 'new lead', type: 'open' }, { name: 'closed', type: 'closed' }];

function world({ home = 'core', clickup = null, tasks = [], seed = {}, env = {} } = {}) {
  const task = (n, list, name, cid, fields = [], more = {}) => ({ id: id(n, 'd'), clickup_id: cid, list_id: list, parent_clickup_id: null, name, description: '', status: 'new lead', status_type: 'open', closed: false, gone: false, archived: false, trashed_at: null, custom_fields: fields, assignees: [], assignee_ids: [], tags: [], url: `https://app.clickup.com/t/${cid}`, clickup_created_at: ago(20), clickup_updated_at: ago(2), ...more });
  const item = (n, title, more = {}) => ({ id: id(n, 'e'), project_id: id(1, 'f'), title, status: 'to do', status_type: 'open', closed: false, archived: false, trashed_at: null, body: '', fields: {}, tags: [], parent_id: null, sort: 0, ...more });
  const people = { boss: 'super_admin', mgr: 'manager', am: 'account_manager' };
  const b = fakeBackend({ sqlPath: SQL, ...(clickup ? { clickup } : {}), seed: { ...seedOrganizations(),
    'core.people': Object.keys(people).map((k) => ({ id: P[k], email: `${k}@mkc.test`, full_name: `${k[0].toUpperCase()}${k.slice(1)} Sample`, active: true })),
    'core.tool_access': Object.entries(people).map(([k, role]) => ({ person_id: P[k], tool: 'frontrow', role })),
    'core.sessions': Object.keys(people).map((k) => ({ token_hash: sha(`${k}-token`), email: `${k}@mkc.test`, person_id: P[k], expires_at: ago(-1) })),
    'core.lists': Object.entries({ leads: 'crm_leads', deals: 'crm_pipeline', contacts: 'crm_contacts', accounts: 'crm_accounts', tasks: 'crm_tasks' }).map(([k, kind]) => ({ id: L[k], clickup_list_id: CU[k], name: k, kind, active: true, home, statuses,
      fields: k === 'accounts' ? [{ ...STATUS, options: ['Active', 'Inactive', 'Pre-Deal', 'On Hold'].map((name) => ({ id: name, name })), links_to: null }, { id: 'f-main', name: 'Main Contact', type: 'list_relationship', options: [], links_to: CU.contacts }] : k === 'contacts' ? [{ ...EMAIL, options: [], links_to: null }] : k === 'leads' ? [{ ...EMAIL, options: [], links_to: null }, { id: 'd41f3e8a-c719-4de5-b5d6-00ac496a5e60', name: 'Phone', type: 'phone', options: [], links_to: null }, { id: '038eb48b-ffec-49ca-8a16-f5beecd19bff', name: 'Recent Opt-in Action', type: 'short_text', options: [], links_to: null }, { id: '55530338-993f-4187-b1fe-e66254971d14', name: 'Last Name', type: 'short_text', options: [], links_to: null }] : [] })),
    'core.tasks': [
      task(1, L.leads, 'Robin Reed', 'lead1', [{ ...EMAIL, value: 'robin.reed@gmail.com' }, { id: 'p', name: 'Phone', type: 'phone', value: '+1 (678) 555-0142' }]),
      task(2, L.leads, 'x.yz.a.b.c.12@gmail.com: Sign-up', 'lead2'),
      task(3, L.accounts, 'Corner Café', 'acct1', [{ ...STATUS, value: 'Active' }, { id: 'f-main', name: 'Main Contact', type: 'list_relationship', value: ['cont1'] }]),
      task(4, L.accounts, 'North Gym', 'acct2', [{ ...STATUS, value: 'Pre-Deal' }]),
      task(5, L.contacts, 'Dana Cole', 'cont1', [{ ...EMAIL, value: 'dana@corner.test' }]),
      task(6, L.contacts, 'Lee Park', 'cont2', [{ ...EMAIL, value: 'lee@north.test' }]), ...tasks
    ],
    'core.task_links': [{ from_task_id: id(3, 'd'), to_clickup_id: 'cont1', field_name: 'Main Contact' }],
    'core.work_spaces': [{ id: S.open, slug: 'jtg', name: 'JTG', private: false, members_only: false, archived: false }, { id: S.locked, slug: 'mine', name: 'Mine', private: true, members_only: true, archived: false }],
    'core.work_space_members': [{ space_id: S.locked, person_id: P.boss }],
    'core.work_projects': [{ id: id(1, 'f'), space_id: S.open, name: 'Tasks', kind: 'tasks', archived: false }, { id: id(2, 'f'), space_id: S.locked, name: 'Home', kind: 'tasks', archived: false }],
    'core.work_items': [item(1, 'Spring page'), item(2, 'Photos', { parent_id: id(1, 'e') }), item(3, 'Crop them', { parent_id: id(2, 'e') }), item(4, 'Already put away', { parent_id: id(1, 'e'), archived: true }), item(5, 'Private thing', { project_id: id(2, 'f') })],
    ...seed
  } });
  install(b, { PORTAL_ADMIN_EMAILS: '', CLICKUP_API_TOKEN: clickup ? 'pk_test' : '', SITE_URL: 'https://manager.test', GEMINI_API_KEY: '', CORE_CLICKUP_PACE_MS: '0', CRON_SECRET: 'cron-secret-123', ...env });
  forgetReady();
  return b;
}
const api = async (name, who, opts = {}, q = '') => { const r = await call((await import(`../api/${name}.js`)).default, `/api/${name}${q}`, { cookie: as(who), ...opts }); return { status: r.status, body: await r.json() }; };
const post = (name, who, body) => api(name, who, { method: 'POST', body });
const taskOf = (b, cid) => b.db['core.tasks'].find((t) => t.clickup_id === cid);

test('spam signs: chopped Gmail addresses, links for names, crowds of names that don’t match; real people pass', () => {
  for (const e of ['a.bc.d.e.12@gmail.com', 'q.w.er.t.y.77@gmail.com']) assert.ok(choppedGmail(e), e);
  for (const e of ['mary.jane.o.connor@gmail.com', 'j.r.r.sample@gmail.com', 'first.last@gmail.com', 'a.b.c.d.e@corner.test', '']) assert.ok(!choppedGmail(e), e);
  assert.equal(emailKey('Ro.bin.Reed+news@GoogleMail.com'), 'robinreed@gmail.com');
  assert.equal(emailKey('ro.bin@corner.test'), 'ro.bin@corner.test');
  const f = (name, email, more = {}) => ({ name, first: '', last: '', emails: [email], phones: [], form: 'JTG · Updates sign-up', at: 1, ...more });
  assert.match(looksLikeSpam(f('https://win.test', 'x@y.test')), /web address/);
  assert.match(looksLikeSpam(f('Winona', 'lpark1948@mail.test'), 12), /One of 12/);
  assert.equal(looksLikeSpam(f('Winona', 'lpark1948@mail.test'), 4), '', 'a few are only a few');
  for (const ok of [f('Winona', 'winona.p@mail.test'), f('Winona', 'lpark@mail.test', { last: 'Park' }), f('Winona', 'lpark@mail.test', { phones: ['6785550142'] })]) assert.ok(!nameless(ok));
  assert.deepEqual(leadFacts({ name: 'x.y@gmail.com: Sign-up', custom_fields: [{ name: 'Recent Opt-in Action', value: 'JTG · Updates sign-up (Dec 11, 2026)' }] }).form, 'JTG · Updates sign-up');
});

test('deleting a record puts it in the Trash and out of every list; Restore puts it back; who may', async () => {
  const b = world();
  assert.equal((await post('trash', 'am', { op: 'delete', kind: 'record', refs: ['lead1'] })).status, 403, 'managers and up');
  const out = await post('trash', 'mgr', { op: 'delete', kind: 'record', refs: ['lead1'] });
  assert.deepEqual([out.status, out.body.done, out.body.ids.length], [200, 1, 1]);
  assert.ok(taskOf(b, 'lead1').gone && taskOf(b, 'lead1').trashed_at);
  assert.deepEqual((await api('sales', 'mgr', {}, '?view=list&key=leads')).body.records.map((r) => r.clickup_id), ['lead2']);
  assert.equal((await api('sales', 'mgr', {}, '?view=record&id=lead1')).status, 404);
  const t = (await api('trash', 'boss')).body;
  assert.deepEqual(t.entries.map((e) => [e.name, e.one, e.place, e.by, e.reason]), [['Robin Reed', 'lead', 'Leads', 'Mgr Sample', 'deleted']]);
  assert.equal(t.can_erase, true);
  assert.equal((await api('trash', 'am')).body.entries.length, 0, 'only what they could open');
  assert.equal(b.db['core.outbox'].length, 0, 'nothing goes to ClickUp');
  const back = await post('trash', 'mgr', { op: 'restore', ids: out.body.ids });
  assert.deepEqual(back.body.back, [{ kind: 'record', name: 'Robin Reed', href: '#/leads/lead1' }]);
  assert.deepEqual([taskOf(b, 'lead1').gone, taskOf(b, 'lead1').trashed_at], [false, null]);
  assert.equal((await api('trash', 'boss')).body.entries.length, 0);
  assert.equal((await post('trash', 'mgr', { op: 'restore', ids: out.body.ids })).status, 404, 'once');
  // Deleted a second time is a second line.
  assert.equal((await post('trash', 'mgr', { op: 'delete', kind: 'record', refs: ['lead1', 'lead2', 'nope1'] })).body.done, 2, 'one already gone doesn’t stop the rest');
});

test('a task goes with its sub-items and comes back with them; ones put away before stay away; private spaces stay private', async () => {
  const b = world();
  const of = (n) => b.db['core.work_items'].find((i) => i.id === id(n, 'e'));
  assert.equal((await post('trash', 'mgr', { op: 'delete', kind: 'item', refs: [id(5, 'e')] })).status, 404, 'a members-only space');
  assert.equal((await post('trash', 'boss', { op: 'delete', kind: 'item', refs: [id(5, 'e')] })).body.done, 1);
  const out = await post('trash', 'mgr', { op: 'delete', kind: 'item', refs: [id(1, 'e')] });
  assert.equal(out.body.done, 1);
  assert.deepEqual([1, 2, 3].map((n) => Boolean(of(n).archived && of(n).trashed_at)), [true, true, true]);
  assert.equal(of(4).trashed_at, null);
  const seen = (await api('trash', 'mgr')).body.entries;
  assert.deepEqual(seen.map((e) => [e.name, e.place, e.with]), [['Spring page', 'JTG › Tasks', 2]], 'not the private one');
  assert.equal((await post('trash', 'mgr', { op: 'restore', ids: [seen[0].id] })).status, 200);
  assert.deepEqual([1, 2, 3, 4].map((n) => of(n).archived), [false, false, false, true]);
  // A sub-item whose parent is gone comes back on its own.
  const kid = await post('trash', 'mgr', { op: 'delete', kind: 'item', refs: [id(2, 'e')] });
  await post('trash', 'mgr', { op: 'delete', kind: 'item', refs: [id(1, 'e')] });
  await post('trash', 'mgr', { op: 'restore', ids: kid.body.ids });
  assert.deepEqual([of(2).archived, of(2).parent_id], [false, null]);
});

test('Delete Forever: super admins only; the entry, its notebook and their files go, and nothing brings it back', async () => {
  const clickup = fakeClickUp({ lists: [{ id: CU.leads, name: 'Leads', statuses: [{ status: 'new lead', type: 'open' }] }], tasks: [{ id: 'lead1', name: 'Robin Reed', list: { id: CU.leads }, status: { status: 'new lead', type: 'open' }, date_created: String(Date.now()), date_updated: String(Date.now()), custom_fields: [] }] });
  const b = world({ home: 'clickup', clickup, seed: { 'core.notebooks': [{ id: id(1, '6'), entry_kind: 'record', entry_id: id(1, 'd'), main: true, private: false, title: '', archived_at: null }], 'core.notebook_files': [{ id: id(1, '7'), notebook_id: id(1, '6'), name: 'a.png', type: 'image/png', path: 'notebooks/x/a.png', uploaded_at: now() }] } });
  const gone = []; const rest = b.fetch;
  b.fetch = async (href, init = {}) => (String(href).includes('/storage/v1/') ? (gone.push(...JSON.parse(init.body).prefixes), Response.json([])) : rest(href, init));
  install(b, { CLICKUP_API_TOKEN: 'pk_test', CORE_CLICKUP_PACE_MS: '0' });
  const { body } = await post('trash', 'mgr', { op: 'delete', kind: 'record', refs: ['lead1'] });
  // ClickUp still has it: neither the copy nor a webhook undoes the delete.
  await mirrorTask('lead1');
  assert.ok(taskOf(b, 'lead1').gone, 'still in the Trash');
  assert.equal((await post('trash', 'mgr', { op: 'erase', ids: body.ids })).status, 403);
  assert.equal((await post('trash', 'boss', { op: 'erase', ids: body.ids })).body.done, 1);
  assert.equal(taskOf(b, 'lead1'), undefined);
  assert.equal(b.db['core.notebooks'].length, 0);
  assert.deepEqual(gone, ['notebooks/x/a.png']);
  assert.deepEqual([b.db['core.trash'][0].name, Boolean(b.db['core.trash'][0].erased_at)], ['', true], 'only its id is kept');
  assert.deepEqual(await mirrorTask('lead1'), { gone: true });
  assert.equal(taskOf(b, 'lead1'), undefined, 'the copy doesn’t make it again');
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'trash.erase'));
});

test('Mark as Spam blocks the sender, however they write their address; Not Spam lets them in again', async () => {
  const b = world();
  assert.equal((await post('trash', 'mgr', { op: 'delete', kind: 'record', refs: ['acct1'], reason: 'spam' })).status, 400, 'leads only');
  const out = await post('trash', 'mgr', { op: 'delete', kind: 'record', refs: ['lead1'], reason: 'spam' });
  assert.equal(out.body.blocked, 2);
  assert.deepEqual(b.db['core.blocked_senders'].map((x) => [x.kind, x.value]).sort(), [['email', 'robinreed@gmail.com'], ['phone', '6785550142']]);
  const form = (ref, person) => intakeActivity({ ref, person, comment: 'Signed up', ctx: { optin: 'JTG · Updates sign-up (Dec 24, 2026)' } });
  const r = await form('s1', { email: 'r.obin.re.ed+2@gmail.com', firstName: 'Robin', lastName: 'Reed' });
  assert.deepEqual([r.status, r.body.ok, r.body.spam], [200, true, true]);
  const caught = b.db['core.trash'].find((t) => t.caught);
  assert.match(caught.why, /marked as spam before/);
  assert.equal(b.db['core.tasks'].filter((t) => !t.gone && t.list_id === L.leads).length, 1);
  assert.ok(b.db['core.task_comments'].some((c) => c.task_id === caught.entry_id), 'what they sent is kept with it');
  assert.equal((await form('s1', { email: 'r.obin.re.ed+2@gmail.com', firstName: 'Robin' })).body.replay, true, 'a retry makes nothing twice');
  assert.equal(b.db['core.blocked_senders'].find((x) => x.kind === 'email').hits >= 1, true);
  // By phone, from a new address.
  assert.equal((await form('s2', { email: 'other@corner.test', phone: '678 555 0142' })).body.spam, true);
  await post('trash', 'mgr', { op: 'restore', ids: out.body.ids });
  assert.equal(b.db['core.blocked_senders'].length, 0);
  assert.equal((await form('s3', { email: 'robin.reed@gmail.com' })).body.action, 'matched', 'back on their own lead');
});

test('a new lead that looks like spam goes to the Trash by itself, from a form or from ClickUp; a booking never does; one brought back is left alone', async () => {
  const clickup = fakeClickUp({ lists: [{ id: CU.leads, name: 'Leads', statuses: [{ status: 'new lead', type: 'open' }] }], tasks: [
    { id: 'spam1', name: 'a.bc.d.e.12@gmail.com: Sign-up', list: { id: CU.leads }, status: { status: 'new lead', type: 'open' }, date_created: String(Date.now()), date_updated: String(Date.now()), custom_fields: [] },
    { id: 'good1', name: 'Pat Lane', list: { id: CU.leads }, status: { status: 'new lead', type: 'open' }, date_created: String(Date.now()), date_updated: String(Date.now()), custom_fields: [] },
    { id: 'olde1', name: 'q.w.er.t.y.77@gmail.com: Sign-up', list: { id: CU.leads }, status: { status: 'new lead', type: 'open' }, date_created: String(Date.now() - 30 * 864e5), date_updated: String(Date.now()), custom_fields: [] }] });
  const b = world({ home: 'clickup', clickup });
  await mirrorTask('spam1'); await mirrorTask('good1'); await mirrorTask('olde1');
  assert.deepEqual(['spam1', 'good1', 'olde1'].map((c) => taskOf(b, c).gone), [true, false, false], 'an old one is only pointed out');
  const line = b.db['core.trash'].find((t) => t.ref === 'spam1');
  assert.deepEqual([line.caught, line.reason], [true, 'spam']);
  await post('trash', 'mgr', { op: 'restore', ids: [line.id] });
  await mirrorTask('spam1');
  assert.equal(taskOf(b, 'spam1').gone, false, 'a person decided');

  const c = world();
  const form = (ref, person, more = {}) => intakeActivity({ ref, person, comment: 'Signed up', ctx: { optin: 'JTG · Updates sign-up (Dec 24, 2026)' }, ...more });
  assert.equal((await form('b1', { email: 'a.bc.d.e.12@gmail.com', firstName: 'Win' }, { kind: 'booking', ctx: { optin: 'JTG · Booked a call (Dec 24, 2026)' } })).body.spam, undefined);
  const got = [];
  for (let i = 1; i <= 12; i += 1) got.push(Boolean((await form(`c${i}`, { email: `zq${i}@mail.test`, firstName: 'Winona' })).body.spam));
  assert.deepEqual(got.map(Number).join(''), '000000000111', 'from the tenth in a day');
  assert.equal((await form('c13', { email: 'zq13@mail.test', firstName: 'Winona', lastName: 'Park' })).body.spam, undefined, 'a full name passes');
  assert.ok(c.db['core.tasks'].length > 12);
});

test('Find Spam points out leads already in the list, and changes nothing', async () => {
  const b = world();
  const r = await api('trash', 'mgr', {}, '?view=suspects');
  assert.deepEqual(r.body.leads.map((l) => l.id), ['lead2']);
  assert.match(r.body.leads[0].why, /broken up with dots/);
  assert.equal(taskOf(b, 'lead2').gone, false);
  assert.equal((await api('trash', 'am', {}, '?view=suspects')).status, 403);
});

test('the portals follow MKC Core’s own accounts and contacts, with ClickUp switched off', async () => {
  const b = world();
  const { counts } = await runSync({});
  assert.deepEqual([counts.accounts, counts.contacts, counts.links], [2, 2, 1]);
  const co = (cid) => b.db['frontrow.companies'].find((c) => c.clickup_account_id === cid);
  assert.deepEqual([co('acct1').active, co('acct2').active, co('acct2').clickup_status, co('acct1').organization_id], [true, false, 'pre-deal', ORG_IDS.mkc]);
  const dana = b.db['frontrow.contacts'].find((c) => c.email === 'dana@corner.test');
  assert.ok(b.db['frontrow.contact_companies'].some((l) => l.contact_id === dana.id && l.company_id === co('acct1').id));

  // Portal Users: who isn't tied to an account, for managers.
  let r = await api('accounts', 'mgr');
  assert.deepEqual(r.body.unlinked.map((p) => p.email), ['lee@north.test']);
  assert.deepEqual((await api('accounts', 'am')).body.unlinked, []);
  // Tying them is saved on the CRM record.
  const lee = r.body.unlinked[0].contactId;
  // (requireVisibleContact: a manager sees everyone.)
  r = await api('accounts', 'mgr', { method: 'POST', body: { contactId: lee, companyId: co('acct2').id } }, '?action=link');
  assert.deepEqual([r.status, r.body.related], [200, true]);
  assert.deepEqual(taskOf(b, 'acct2').custom_fields.find((f) => f.id === 'f-main').value, ['cont2']);
  assert.ok(b.db['core.task_comments'].some((c) => c.task_id === id(6, 'd') && /linked to North Gym/.test(c.body)));

  // Making the account active turns its portal on, there and then.
  r = await api('companies', 'mgr', {}, `?id=${co('acct2').id}`);
  assert.deepEqual(r.body.statuses, ['Active', 'Inactive', 'Pre-Deal', 'On Hold'], 'every choice, not only the ones in use');
  r = await api('companies', 'mgr', { method: 'PATCH', body: { status: 'Active' } }, `?id=${co('acct2').id}`);
  assert.deepEqual([r.status, r.body.status], [200, 'Active']);
  assert.equal(taskOf(b, 'acct2').custom_fields.find((f) => f.id === STATUS.id).value, 'Active');
  assert.equal(co('acct2').active, true);
  assert.equal((await api('companies', 'mgr', { method: 'PATCH', body: { status: 'Nope' } }, `?id=${co('acct2').id}`)).status, 400);
  assert.equal((await api('companies', 'am', { method: 'PATCH', body: { status: 'Active' } }, `?id=${co('acct2').id}`)).status, 403);

  // So does an edit on the record itself; and deleting the account turns it off until it's back.
  await post('sales', 'mgr', { op: 'edit', id: 'acct2', fields: { [STATUS.id]: 'On Hold' } });
  assert.equal(co('acct2').active, false);
  const t = await post('trash', 'mgr', { op: 'delete', kind: 'record', refs: ['acct1'] });
  assert.equal(co('acct1').active, false);
  await post('trash', 'mgr', { op: 'restore', ids: t.body.ids });
  assert.equal(co('acct1').active, true);
  assert.equal(b.db['core.outbox'].filter((o) => o.state !== 'kept').length, 0, 'nothing waits for ClickUp');
});

test('a CRM with no accounts in it is a fault, not a reason to switch every portal off', async () => {
  const b = world();
  await runSync({});
  b.db['core.tasks'].filter((t) => t.list_id === L.accounts).forEach((t) => { t.gone = true; });
  await assert.rejects(runSync({}), /No accounts were found/);
  assert.ok(b.db['frontrow.companies'].some((c) => c.active && c.clickup_account_id === 'acct1'));
  assert.equal(b.db['frontrow.sync_runs'].at(-1).status, 'failed');
});

test('someone new from the portal becomes a contact in MKC Core, once; before the move it goes to ClickUp as it did', async () => {
  const b = world();
  const one = await crm.createContact({ name: 'Nora New', email: 'Nora@Corner.test' });
  assert.match(one, /^mkc[0-9a-hjkmnp-tv-z]{8}$/);
  assert.deepEqual(taskOf(b, one).custom_fields.map((f) => [f.name, f.value]), [['Primary Contact Email', 'nora@corner.test'], ['First Name', 'Nora'], ['Last Name', 'New']]);
  assert.equal(await crm.createContact({ name: 'Nora New', email: 'nora@corner.test' }), one, 'the one already there');
  assert.equal(await crm.comment(one, 'Asked for a link.'), true);
  assert.equal(await crm.relateContactToAccount(one, 'acct1'), true);
  assert.deepEqual(taskOf(b, 'acct1').custom_fields.find((f) => f.id === 'f-main').value, ['cont1', one]);
  assert.equal(await crm.crmAvailable(), true);
  const clickup = fakeClickUp({ tasks: [{ id: 'cont1', name: 'Dana Cole', list: { id: CU.contacts }, custom_fields: [] }] });
  world({ home: 'clickup', clickup });
  assert.equal(await crm.comment('cont1', 'Hello'), true);
  assert.deepEqual(clickup.comments.map((c) => [c.taskId, c.text]), [['cont1', 'Hello']]);
});

test('Move the CRM Off ClickUp: every list in one press, keeping its fields; new leads are then made here only', async () => {
  const lists = Object.entries(CU).map(([k, cid]) => ({ id: cid, name: k, statuses: [{ status: 'new lead', type: 'open' }] }));
  const defs = { [CU.accounts]: [{ ...STATUS, type_config: { options: [{ id: 'o1', name: 'Active' }, { id: 'o2', name: 'On Hold' }] } }], ...Object.fromEntries(['leads', 'deals', 'contacts', 'tasks'].map((k) => [CU[k], [{ ...EMAIL }]])) };
  const clickup = fakeClickUp({ lists, tasks: [{ id: 'lead1', name: 'Robin Reed', list: { id: CU.leads }, status: { status: 'new lead', type: 'open' }, date_updated: String(Date.now()), custom_fields: [] }], fieldDefs: defs });
  const b = world({ home: 'clickup', clickup });
  b.db['core.lists'].forEach((l) => { l.fields = []; });
  assert.equal((await intakeActivity({ ref: 'x', person: { email: 'a@b.test' }, comment: 'Hi', ctx: {} })).status, 409);
  assert.equal((await post('core-sync', 'mgr', { op: 'leave_crm' })).status, 403);
  await runMirror({});
  const r = await post('core-sync', 'boss', { op: 'leave_crm' });
  assert.deepEqual([r.status, r.body.done, r.body.moved.length, r.body.left], [200, true, 5, []], JSON.stringify(r.body));
  assert.ok(b.db['core.lists'].every((l) => l.home === 'core'));
  assert.deepEqual(b.db['core.lists'].find((l) => l.kind === 'crm_accounts').fields[0].options.map((o) => o.name), ['Active', 'On Hold']);
  const made = await intakeActivity({ ref: 'y', person: { email: 'pat@lane.test', firstName: 'Pat', lastName: 'Lane' }, comment: 'Hi', ctx: {} });
  assert.match(made.body.entryId, /^mkc[0-9a-hjkmnp-tv-z]{8}$/);
  assert.equal(clickup.created.length, 0);
  assert.deepEqual((await post('core-sync', 'boss', { op: 'leave_crm' })).body, { done: true, moved: [], left: [] });
  // A form that still makes its lead in ClickUp: it comes in, with what it fills in a moment later, and spam is caught.
  const late = (cid, name, extra = {}) => ({ id: cid, name, list: { id: CU.leads }, status: { status: 'new lead', type: 'open' }, date_created: String(Date.now()), date_updated: String(Date.now()), custom_fields: [], ...extra });
  clickup.store.set('late1', late('late1', 'Sam Late')); clickup.store.set('late2', late('late2', 'a.bc.d.e.12@gmail.com: Sign-up'));
  assert.ok((await mirrorTask('late1')).row);
  clickup.store.set('late1', late('late1', 'Sam Late', { custom_fields: [{ ...EMAIL, value: 'sam@late.test' }] }));
  await mirrorTask('late1');
  assert.equal(taskOf(b, 'late1').custom_fields[0].value, 'sam@late.test');
  await mirrorTask('late2');
  assert.equal(taskOf(b, 'late2').gone, true);
  // An older lead changed there is only pointed out, as before.
  assert.deepEqual(await mirrorTask('lead1'), { kept: true });
});

/* ---------- old notebooks ---------- */

const PG = (name, content = '', pages = [], more = {}) => ({ id: name, name, content, pages, date_created: 1784331241579, date_edited: 1784331241579, ...more });
const DOC = [
  PG('Deal Notebook - 86abc'),
  PG('Activty Log', '', [PG('Activity Notes Master Log', '| Date | Activity Details |\n| ---| --- |\n|  |  |\n|  |  |')]),
  PG('Meeting & Workshops', '', [PG('[year]', '', [PG('[month]', '', [PG('[date] - [Meeting Name]', '', [PG('Transcript : [date] - [Meeting Name]')])])]), PG('2026', '', [PG('July', '', [PG('7/17/26 - Kickoff', '*   Agreed the menu', [PG('Transcript : Kickoff', 'Avery: hi')])])])]),
  PG('Project Files', '', [PG('Ideas/Not Started', '', [PG('Case study', '*   \\-Party platters\n    *   Pizza\n\n* * *\n\n![menu](https://t1.p.clickup-attachments.com/t1/abc/menu.png)', [PG('Notes', 'Deep', [PG('Deeper', 'Down here')])])]), PG('In-Progress'), PG('Completed/Archived', '', [PG('Logo', 'Done')])]),
  PG('Initial Plan', '## Goal\nMore tables\\.')
];

test('an old ClickUp notebook: only what was written, meetings with their transcripts, project files with their state', () => {
  const p = planDoc(DOC);
  assert.deepEqual(p.meetings.map((m) => [m.title, m.kind, m.met_on, m.transcript]), [['7/17/26 - Kickoff', 'meeting', '2026-07-17', 'Avery: hi']]);
  assert.deepEqual(p.files.map((f) => [f.title, f.state, f.pages.length]), [['Case study', 'idea', 1], ['Logo', 'done', 0]]);
  assert.deepEqual(p.top.map((t) => t.title), ['Initial Plan'], 'no cover sheet, no empty log');
  assert.equal(tidy('*   \\-Party platters\n    *   Pizza\n1.  One\n\n\n\n* * *\n###   Head\n\\- Dash'), '- Party platters\n   - Pizza\n1. One\n\n---\n### Head\n- Dash');
  assert.ok(!written('| A | B |\n| ---| --- |\n|  |  |') && written('| A | B |\n| --- | --- |\n| 1 | 2 |'));
  assert.deepEqual([dayIn('2026-04-01 x'), dayIn('Kickoff, July 7 2026'), dayIn('[date]'), dayIn('99/99/26')], ['2026-04-01', '2026-07-07', null, null]);
  assert.deepEqual([docId('https://app.clickup.com/1/docs/ab1cd-203/ab1cd-9?x=1'), docId('https://app.clickup.com/1/v/dc/ab1cd-203'), docId('https://evil.test/1/docs/ab1cd-203')], ['ab1cd-203', 'ab1cd-203', null]);
});

test('Bring It In: into the record’s notebook, once, with its pictures; the timer does the ones waiting', async () => {
  const link = [{ id: 'nb', name: 'Notebook Link', type: 'url', value: 'https://app.clickup.com/1/docs/ab1cd-203' }];
  const b = world({ env: { CLICKUP_API_TOKEN: 'pk_test' }, tasks: [{ id: id(20, 'd'), clickup_id: 'deal1', list_id: L.deals, name: 'Corner menu', gone: false, archived: false, custom_fields: link }, { id: id(21, 'd'), clickup_id: 'deal2', list_id: L.deals, name: 'Other', gone: false, archived: false, custom_fields: link }, { id: id(22, 'd'), clickup_id: 'deal3', list_id: L.deals, name: 'None', gone: false, archived: false, custom_fields: [] }] });
  const stored = []; const rest = b.fetch; let answer = () => Response.json(DOC);
  b.fetch = async (href, init = {}) => {
    const u = String(href);
    if (u.startsWith('https://api.clickup.com/api/v3/workspaces/') && u.includes('/docs/ab1cd-203/pages?')) return answer();
    if (u.startsWith('https://t1.p.clickup-attachments.com/')) { assert.ok(!(init.headers || {}).Authorization, 'no token goes there'); return new Response('png!', { headers: { 'content-type': 'image/png' } }); }
    if (u.includes('/storage/v1/object/sign/')) return Response.json([]);
    if (u.includes('/storage/v1/object/notebook-files/')) { stored.push([decodeURIComponent(u.split('notebook-files/')[1]), init.headers['Content-Type']]); return Response.json({}); }
    return rest(href, init);
  };
  install(b, { CLICKUP_API_TOKEN: 'pk_test' });
  const tab = async (ref) => (await api('notebooks', 'mgr', {}, `?kind=record&ref=${ref}`)).body;
  assert.deepEqual((await tab('deal1')).old, { waiting: false });
  assert.equal((await post('notebooks', 'mgr', { op: 'bring_old', ref: 'deal3' })).status, 404);

  // ClickUp says no: nothing half done, and it can be tried again.
  answer = () => new Response('{}', { status: 500 });
  assert.equal((await post('notebooks', 'mgr', { op: 'bring_old', ref: 'deal1' })).status, 502);
  assert.equal(b.db['core.notebook_pages'].length, 0);
  answer = () => Response.json(DOC);
  const r = await post('notebooks', 'mgr', { op: 'bring_old', ref: 'deal1' });
  assert.deepEqual([r.status, r.body.status, r.body.files, r.body.files_left], [200, 'done', 1, 0], JSON.stringify(r.body));
  const t = await tab('deal1');
  assert.equal(t.old, null, 'the old link is gone');
  const pages = t.notebooks[0].pages; const at = (title) => pages.find((p) => p.title === title);
  assert.equal(t.notebooks[0].name, 'Deal Notebook');
  assert.deepEqual([at('7/17/26 - Kickoff').parent_id, at('7/17/26 - Kickoff').kind, at('7/17/26 - Kickoff').met_on], [at('Meetings & Workshops').id, 'meeting', '2026-07-17']);
  assert.deepEqual([at('Case study').parent_id, at('Case study').state, at('Logo').state, at('Initial Plan').parent_id], [at('Project Files').id, 'idea', 'done', null]);
  assert.deepEqual([at('Notes').parent_id, at('Deeper').parent_id], [at('Case study').id, at('Case study').id], 'three levels at most');
  const row = (title) => b.db['core.notebook_pages'].find((p) => p.title === title);
  const file = b.db['core.notebook_files'][0];
  assert.equal(row('Case study').body, `- Party platters\n   - Pizza\n\n---\n\n![menu](file:${file.id})`);
  assert.deepEqual([file.name, file.type, stored[0][0], stored[0][1]], ['menu', 'image/png', file.path, 'image/png']);
  assert.equal(row('Initial Plan').updated_at, new Date(1784331241579).toISOString(), 'its own date, so it isn’t news');
  assert.ok(!b.db['core.notebook_pages'].some((p) => /\[|Activt?ity|Deal Notebook -/.test(p.title)));
  const n = b.db['core.notebook_pages'].length;
  assert.equal((await post('notebooks', 'mgr', { op: 'bring_old', ref: 'deal1' })).body.already, true);
  assert.equal(b.db['core.notebook_pages'].length, n);

  // The timer, with its key; a second run has nothing left.
  b.db['core.notebook_imports'].push({ id: id(9, '8'), task_id: id(21, 'd'), doc_id: 'ab1cd-203', status: 'queued', tries: 0, created_at: now(), lease_until: null });
  assert.equal((await call((await import('../api/notebooks.js')).default, '/api/notebooks?op=tick', { method: 'POST', body: {} })).status, 401);
  assert.deepEqual(await tickImports(), { done: 1, empty: 0, failed: 0, waiting: 0 });
  assert.deepEqual(await tickImports(), { done: 0, empty: 0, failed: 0, waiting: 0 });
  assert.equal((await tab('deal2')).notebooks.length, 1);
});

test('The Anvil’s sign-ups have a brand of their own, in Mambay Co’s Systeme account', async () => {
  const { ACTIONS, catalog, findBrand, systemeAccountOf, tagName } = await import('../lib/forms-catalog.js');
  const brand = findBrand('anvil');
  assert.deepEqual([brand.branch, brand.subBranch, systemeAccountOf(brand), tagName(brand, ACTIONS.updates_signup)], ['MCO', 'Anvil', 'MAMBAYCO', 'Anvil · Updates sign-up']);
  assert.ok(catalog().some((t) => t.tag === 'Anvil · Updates sign-up'));
});
