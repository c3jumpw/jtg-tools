/* MKC Core's Sales screens (lib/sales.js, api/sales.js): the CRM's lists read
 * from MKC Core's copy, and changes made through ClickUp and copied back.
 * Runs against the fake PostgREST and a fake ClickUp. All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, fakeClickUp, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { showField, nyMidnight, nyDayOf, noteText, SALES, KEY_OF } = await import('../lib/sales.js');
const { runMirror } = await import('../lib/mirror.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'abababab-0000-4000-8000-000000000001', mgr: 'abababab-0000-4000-8000-000000000002', am: 'abababab-0000-4000-8000-000000000003' };
const S = { jtg: 'acacacac-0000-4000-8000-000000000001' };
const PROJ = 'adadadad-0000-4000-8000-000000000001';
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const L = { leads: '901710477809', pipeline: '901710326878', contacts: '901710477009', accounts: '901710481777', tasks: '901714539764', requests: '1600400000011903' };
const NEXT = 'Next Action Date';

const leadStatuses = [{ status: 'pre-engagement', type: 'open' }, { status: 'nurturing', type: 'custom' }, { status: 'churned/disqualified', type: 'closed' }];
const dealStatuses = [{ status: 'opportunity', type: 'open' }, { status: 'proposal sent', type: 'custom' }, { status: 'closed / won', type: 'closed' }];
const plain = [{ status: 'listed', type: 'open' }, { status: 'archived', type: 'closed' }];

function lists() {
  const crm = (id, name, statuses) => ({ id, name, statuses, folder: { id: 'f-crm', name: 'Sales Pipeline Mgmt' }, space: { id: 's-crm', name: 'CRM & Operations' } });
  return [
    crm(L.leads, 'Leads', leadStatuses), crm(L.pipeline, 'Pipeline', dealStatuses), crm(L.contacts, 'Contacts', plain),
    crm(L.accounts, 'Companies & Accounts', plain), crm(L.tasks, 'Master CRM Tasks', plain),
    { id: L.requests, name: 'Requests', statuses: plain, folder: { id: '1600400000005101', name: 'SA - Digital Team' }, space: { id: 's-sa', name: 'Super Admin' } }
  ];
}

const now = Date.now();
function tasks() {
  return [
    {
      id: 'lead1', name: 'Jordan Avila', list: { id: L.leads }, status: { status: 'nurturing', type: 'custom' }, date_updated: String(now - 864e5), url: 'https://app.clickup.com/t/lead1',
      custom_fields: [
        { id: 'f-email', name: 'Primary Contact Email', type: 'email', value: 'jordan@sunrise.example.com' },
        { id: 'f-phone', name: 'Phone', type: 'phone', value: '+1 (404) 555-0110' },
        { id: 'f-src', name: 'Lead Source', type: 'labels', value: ['l1'], type_config: { options: [{ id: 'l1', label: 'Referral' }] } },
        { id: NEXT, name: NEXT, type: 'date', value: String(Date.UTC(2026, 11, 20, 5)) }
      ],
      _comments: [{ id: 'c1', comment_text: '[LOG] Status → nurturing — Avery | 12/01/2026 | 9:00 AM', date: String(now - 2 * 864e5), user: { id: 1, username: 'Avery' } }]
    },
    { id: 'lead2', name: 'Old lead', list: { id: L.leads }, status: { status: 'churned/disqualified', type: 'closed' }, date_updated: String(now - 9 * 864e5), custom_fields: [] },
    {
      id: 'deal1', name: 'Sunrise website refresh', list: { id: L.pipeline }, status: { status: 'proposal sent', type: 'custom' }, date_updated: String(now - 864e5),
      custom_fields: [
        { id: 'f-amt', name: 'Opportunity', type: 'currency', value: '4800' },
        { id: 'f-main', name: 'Main Contact', type: 'list_relationship', value: [{ id: 'con1' }] },
        { id: 'f-acc', name: 'Associated Account', type: 'list_relationship', value: [{ id: 'acc1' }, { id: 'elsewhere9' }] },
        { id: 'f-web', name: 'Notebook Link', type: 'url', value: 'javascript:alert(1)' }
      ]
    },
    { id: 'con1', name: 'Pat Client', list: { id: L.contacts }, status: { status: 'listed', type: 'open' }, date_updated: String(now - 864e5), custom_fields: [] },
    { id: 'acc1', name: 'Sunrise Bakery', list: { id: L.accounts }, status: { status: 'listed', type: 'open' }, date_updated: String(now - 864e5), custom_fields: [] },
    { id: 'req1', name: 'IRIS · A request', list: { id: L.requests }, status: { status: 'listed', type: 'open' }, date_updated: String(now - 864e5) }
  ];
}

function world({ token = 'pk_test' } = {}) {
  const clickup = fakeClickUp({ tasks: tasks(), lists: lists(), listFields: { [L.leads]: [NEXT], [L.pipeline]: [NEXT], [L.contacts]: ['Phone'] }, fields: { [NEXT]: 'date' } });
  const b = fakeBackend({
    sqlPath: SQL,
    clickup,
    seed: {
      'core.people': [
        { id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true },
        { id: P.mgr, email: 'mgr@mkc.test', full_name: 'Morgan Manager', active: true },
        { id: P.am, email: 'am@mkc.test', full_name: 'Avery Account', active: true }
      ],
      'core.tool_access': [{ person_id: P.mgr, tool: 'frontrow', role: 'manager' }, { person_id: P.am, tool: 'frontrow', role: 'account_manager' }],
      'core.sessions': ['boss', 'mgr', 'am'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: future() })),
      'core.work_spaces': [{ id: S.jtg, slug: 'jtg', name: 'JTG', team_id: null, private: false, sort: 1, archived: false }],
      'core.work_projects': [{ id: PROJ, space_id: S.jtg, name: 'Admin Tasks', kind: 'tasks', statuses: [{ name: 'to do', type: 'open', color: '#87909e' }, { name: 'done', type: 'closed', color: '#008844' }], description: '', fields: [], clickup_list_id: null, sort: 0, archived: false }]
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: token, SITE_URL: 'https://manager.test', GEMINI_API_KEY: '', CORE_CLICKUP_PACE_MS: '0' });
  return b;
}
const sales = async () => (await import('../api/sales.js')).default;
const work = async () => (await import('../api/work.js')).default;
const post = (who, body) => ({ method: 'POST', cookie: as(who), body });
const get = async (who, q) => { const res = await call(await sales(), `/api/sales?${q}`, { cookie: as(who) }); return { status: res.status, body: await res.json() }; };
const task = (b, id) => b.db['core.tasks'].find((t) => t.clickup_id === id);

test('fields are made readable: dates in New York, money, labels, and only safe links', () => {
  const byId = new Map([['con1', { name: 'Pat Client', kind: 'crm_contacts' }]]);
  assert.deepEqual(showField({ name: NEXT, type: 'date', value: String(Date.UTC(2026, 11, 20, 5)) }), { name: NEXT, type: 'date', text: 'Dec 20, 2026', day: '2026-12-20' });
  assert.equal(showField({ name: 'Opportunity', type: 'currency', value: '4800' }).text, '$4,800');
  assert.equal(showField({ name: 'Branch', type: 'labels', value: ['JTG', 'MCO'] }).text, 'JTG, MCO');
  assert.equal(showField({ name: 'Email', type: 'email', value: 'a@b.example.com' }).href, 'mailto:a@b.example.com');
  assert.equal(showField({ name: 'Phone', type: 'phone', value: '+1 (404) 555-0110' }).href, 'tel:+14045550110');
  assert.equal(showField({ name: 'Site', type: 'url', value: 'javascript:alert(1)' }).href, undefined, 'only http and https links');
  assert.deepEqual(showField({ name: 'Main Contact', type: 'list_relationship', value: ['con1', 'zz99'] }, byId).refs, [
    { id: 'con1', name: 'Pat Client', key: 'contacts' }, { id: 'zz99', name: 'A record MKC Core doesn’t copy', key: null }
  ]);
});

test('dates are saved as midnight in New York, as the CRM saves them, in winter and summer', () => {
  assert.equal(nyMidnight('2026-12-20'), Date.UTC(2026, 11, 20, 5));
  assert.equal(nyMidnight('2026-07-04'), Date.UTC(2026, 6, 4, 4));
  assert.equal(nyDayOf(nyMidnight('2026-03-08')), '2026-03-08', 'the day the clocks change');
  assert.equal(nyMidnight('2026-02-30'), null);
  assert.equal(nyMidnight('soon'), null);
});

test('notes use the CRM’s Log Activity format', () => {
  const stamp = '12/10/2026 | 4:05 PM';
  assert.equal(noteText({ tag: '#call', day: '2026-12-10', text: 'Left a message', response: 'No Answer' }, 'Morgan Manager', stamp),
    '#call [2026-12-10] Left a message — Morgan Manager | 12/10/2026 | 4:05 PM\n\nResponse: No Answer');
  assert.equal(noteText({ tag: '#hack', text: 'Two\nlines' }, 'M', stamp), '#note Two lines — M | 12/10/2026 | 4:05 PM', 'unknown tags become #note; one line');
  assert.deepEqual(Object.keys(SALES), ['leads', 'pipeline', 'contacts', 'companies', 'crm-tasks']);
  assert.equal(KEY_OF.crm_accounts, 'companies', 'the CRM’s Accounts never use the Portal users route');
});

test('lists: managers and super admins see every record with its columns; others are turned away', async () => {
  world();
  await runMirror({});
  assert.equal((await get('am', 'view=list&key=leads')).status, 403);
  const { status, body } = await get('mgr', 'view=list&key=leads');
  assert.equal(status, 200);
  assert.equal(body.records.length, 2, 'closed ones come too; the screen hides them until asked');
  const lead = body.records.find((r) => r.clickup_id === 'lead1');
  assert.equal(lead.cells['Primary Contact Email'].href, 'mailto:jordan@sunrise.example.com');
  assert.equal(lead.cells['Lead Source'].text, 'Referral');
  assert.equal(lead.cells[NEXT].day, '2026-12-20');
  assert.ok(lead.find.includes('jordan avila') && lead.find.includes('referral'));
  assert.equal(body.statuses.length, 3);

  const deals = (await get('boss', 'view=list&key=pipeline')).body;
  assert.equal(deals.records[0].amount, 4800);
  assert.equal((await get('boss', 'view=summary')).body.lists.find((l) => l.key === 'leads').open, 1);
  assert.equal((await get('boss', 'view=list&key=nope')).status, 400);
});

test('a record: fields, activity, related records both ways, and no unsafe links', async () => {
  world();
  await runMirror({});
  const deal = (await get('mgr', 'view=record&id=deal1')).body;
  assert.equal(deal.key, 'pipeline');
  assert.deepEqual(deal.related.map((r) => [r.name, r.key]).sort(), [['Pat Client', 'contacts'], ['Sunrise Bakery', 'companies']]);
  assert.equal(deal.record.fields.find((f) => f.name === 'Notebook Link').href, undefined);
  assert.equal(deal.record.fields.find((f) => f.name === 'Associated Account').refs[1].key, null, 'a record outside the copy is named, not linked');

  const contact = (await get('mgr', 'view=record&id=con1')).body;
  assert.deepEqual(contact.related.map((r) => r.name), ['Sunrise website refresh'], 'the deal that points here shows on the contact');

  const lead = (await get('mgr', 'view=record&id=lead1')).body;
  assert.equal(lead.activity.length, 1);
  assert.deepEqual([lead.activity[0].log, lead.activity[0].what, lead.activity[0].who], [true, 'Status → nurturing', 'Avery']);
  assert.equal((await get('mgr', 'view=record&id=req1')).status, 404, 'office tasks aren’t Sales records');
  assert.equal((await get('am', 'view=record&id=lead1')).status, 403);
});

test('a status change saves in ClickUp, is copied back, and is logged as the CRM logs it', async () => {
  const b = world();
  await runMirror({});
  const api = await sales();
  let res = await call(api, '/api/sales', post('mgr', { op: 'update', id: 'lead1', change: 'status', value: 'Pre-Engagement' }));
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.deepEqual([out.done, out.verified, out.logged, out.status], [true, true, true, 'pre-engagement']);
  assert.equal(task(b, 'lead1').status, 'pre-engagement', 'MKC Core’s copy shows it at once');
  assert.match(b.clickup.comments.at(-1).text, /^\[LOG\] Status → pre-engagement — Morgan Manager \| \d\d\/\d\d\/\d{4} \| \d{1,2}:\d\d [AP]M$/);
  const audit = b.db['core.audit_log'].at(-1);
  assert.deepEqual([audit.tool, audit.action, audit.entity_id], ['sales', 'sales.status', 'lead1']);

  res = await call(api, '/api/sales', post('mgr', { op: 'update', id: 'lead1', change: 'status', value: 'won' }));
  assert.equal(res.status, 400, 'only the list’s own statuses');
  res = await call(api, '/api/sales', post('am', { op: 'update', id: 'lead1', change: 'status', value: 'nurturing' }));
  assert.equal(res.status, 403);
  assert.equal(b.clickup.edits.length, 1, 'nothing else reached ClickUp');
});

test('the next action date is set and cleared in ClickUp, and read back', async () => {
  const b = world();
  await runMirror({});
  const api = await sales();
  let out = await (await call(api, '/api/sales', post('mgr', { op: 'update', id: 'lead1', change: 'next_action', value: '2027-01-15' }))).json();
  assert.equal(out.verified, true);
  assert.equal(b.clickup.relations.at(-1).value, Date.UTC(2027, 0, 15, 5));
  assert.equal(task(b, 'lead1').custom_fields.find((f) => f.name === NEXT).value, String(Date.UTC(2027, 0, 15, 5)));
  out = await (await call(api, '/api/sales', post('mgr', { op: 'update', id: 'lead1', change: 'next_action', value: '' }))).json();
  assert.equal(out.verified, true);
  assert.equal(task(b, 'lead1').custom_fields.find((f) => f.name === NEXT), undefined);
  const res = await call(api, '/api/sales', post('mgr', { op: 'update', id: 'con1', change: 'next_action', value: '2027-01-15' }));
  assert.equal(res.status, 400, 'a list without the field says so');
});

test('notes post in the CRM’s format and show in the record’s activity', async () => {
  const b = world();
  await runMirror({});
  const api = await sales();
  const res = await call(api, '/api/sales', post('boss', { op: 'note', id: 'deal1', tag: '#meeting', day: '2026-12-10', text: 'Walked through the designs.', response: 'Liked option B' }));
  const out = await res.json();
  assert.equal(out.verified, true);
  assert.match(out.text, /^#meeting \[2026-12-10\] Walked through the designs\. — Bea Boss \| .+\n\nResponse: Liked option B$/);
  const deal = (await get('boss', 'view=record&id=deal1')).body;
  assert.equal(deal.activity[0].text, out.text);
  assert.equal((await call(api, '/api/sales', post('boss', { op: 'note', id: 'deal1', text: '  ' }))).status, 400);
  assert.equal(b.db['core.audit_log'].at(-1).action, 'sales.note');
});

test('without ClickUp, records still read but nothing can be changed', async () => {
  world();
  await runMirror({});
  process.env.CLICKUP_API_TOKEN = '';
  const lead = (await get('mgr', 'view=record&id=lead1')).body;
  assert.equal(lead.can_write, false);
  const res = await call(await sales(), '/api/sales', post('mgr', { op: 'note', id: 'lead1', text: 'Hello' }));
  assert.equal(res.status, 503);
  process.env.CLICKUP_API_TOKEN = 'pk_test';
});

test('a Work item about a record shows on the record, and only where the person can see it', async () => {
  const b = world();
  await runMirror({});
  const w = await work();
  const made = await (await call(w, '/api/work', post('mgr', { op: 'create', project: PROJ, title: 'Follow up: Sunrise website refresh' }))).json();
  const link = await call(w, '/api/work', post('mgr', { op: 'link', id: made.item.id, record: task(b, 'deal1').id }));
  assert.equal(link.status, 200);
  const deal = (await get('mgr', 'view=record&id=deal1')).body;
  assert.deepEqual(deal.work.map((x) => [x.title, x.where]), [['Follow up: Sunrise website refresh', 'JTG › Admin Tasks']]);
  const item = await (await call(w, `/api/work?view=item&id=${made.item.id}`, { cookie: as('mgr') })).json();
  assert.equal(item.links[0].record.clickup_id, 'deal1', 'the item knows the record, so it can open it in Sales');
});
