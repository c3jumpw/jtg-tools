/* MKC Core's Sales screens (lib/sales.js, api/sales.js): the CRM's lists read
 * from MKC Core's copy, and changes saved in Core first and sent on to
 * ClickUp (lib/outbox.js), or, before sql/010, made in ClickUp and copied back.
 * Runs against the fake PostgREST and a fake ClickUp. All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, fakeClickUp, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { showField, nyMidnight, nyDayOf, noteText, SALES, KEY_OF } = await import('../lib/sales.js');
const { runMirror, mirrorTask } = await import('../lib/mirror.js');
const { flush, forgetReady } = await import('../lib/outbox.js');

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
      assignees: [{ id: 901, username: 'Robin Vale', email: 'robin@example.com' }],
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
  forgetReady();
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
  assert.deepEqual(lead.assignees, ['Robin Vale'], 'who it is assigned to, for the Assigned to filter');
  assert.ok(lead.find.includes('robin vale'), 'search finds a record by who it is assigned to');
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

test('a status change saves in Core first, reaches ClickUp, and is logged as the CRM logs it', async () => {
  const b = world();
  await runMirror({});
  const api = await sales();
  let res = await call(api, '/api/sales', post('mgr', { op: 'update', id: 'lead1', change: 'status', value: 'Pre-Engagement' }));
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.deepEqual([out.done, out.saved, out.state, out.verified, out.logged, out.status], [true, 'core', 'sent', true, true, 'pre-engagement']);
  assert.equal(task(b, 'lead1').status, 'pre-engagement', 'MKC Core’s copy shows it at once');
  assert.equal(b.clickup.store.get('lead1').status.status, 'pre-engagement', 'and ClickUp has it');
  assert.deepEqual(b.db['core.outbox'].map((e) => [e.change, e.state]), [['status', 'sent'], ['note', 'sent']]);
  assert.equal(b.db['core.task_comments'].filter((c) => c.clickup_comment_id.startsWith('core:')).length, 0, 'the log line has ClickUp’s own id now');
  assert.match(b.clickup.comments.at(-1).text, /^\[LOG\] Status Nurturing → Pre-Engagement — Morgan Manager \| \d\d\/\d\d\/\d{4} \| \d{1,2}:\d\d [AP]M$/);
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
  const refused = await res.json();
  assert.deepEqual([res.status, refused.state], [200, 'failed'], 'a list without the field: ClickUp can’t take it');
  assert.match(refused.error, /no Next Action Date field/);
  assert.equal(task(b, 'con1').custom_fields.find((f) => f.name === NEXT), undefined, 'so Core shows what ClickUp holds');
  const con = (await get('mgr', 'view=record&id=con1')).body;
  assert.deepEqual(con.outbox.failed.map((f) => f.change), ['next_action'], 'and the record says what didn’t go through');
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

test('without ClickUp, changes still save in Core, wait, survive a fresh copy, and go through later', async () => {
  const b = world();
  await runMirror({});
  const api = await sales();
  process.env.CLICKUP_API_TOKEN = '';
  assert.equal((await get('mgr', 'view=record&id=lead1')).body.can_write, true);
  assert.equal((await get('mgr', 'view=list&key=leads')).body.can_write, true, 'the list can be changed in place too');
  let out = await (await call(api, '/api/sales', post('mgr', { op: 'update', id: 'lead1', change: 'status', value: 'pre-engagement' }))).json();
  assert.deepEqual([out.saved, out.state, out.status], ['core', 'pending', 'pre-engagement']);
  out = await (await call(api, '/api/sales', post('mgr', { op: 'note', id: 'lead1', tag: '#call', text: 'Left a message.' }))).json();
  assert.equal(out.state, 'pending');
  assert.equal(b.clickup.edits.length + b.clickup.comments.length, 0, 'nothing reached ClickUp');
  let lead = (await get('mgr', 'view=record&id=lead1')).body;
  assert.equal(lead.record.status, 'pre-engagement');
  assert.equal(lead.outbox.waiting, 3, 'the status, its log line and the note');
  assert.deepEqual(lead.activity.slice(0, 2).map((a) => a.waiting), [true, true]);

  // ClickUp is back. A copy from ClickUp (a webhook, the nightly pass) arrives
  // before the queue is sent: Core keeps its change and its notes.
  process.env.CLICKUP_API_TOKEN = 'pk_test';
  await runMirror({});
  await mirrorTask('lead1');
  assert.equal(task(b, 'lead1').status, 'pre-engagement');
  assert.equal(b.db['core.task_comments'].filter((c) => c.clickup_comment_id.startsWith('core:')).length, 2);

  const sent = await flush({});
  assert.deepEqual(sent, { sent: 3, waiting: 0, failed: 0 });
  assert.equal(b.clickup.store.get('lead1').status.status, 'pre-engagement');
  assert.deepEqual(b.clickup.comments.map((c) => c.text.split(' ')[0]), ['[LOG]', '#call'], 'in the order they were made');
  lead = (await get('mgr', 'view=record&id=lead1')).body;
  assert.deepEqual([lead.outbox.waiting, lead.activity.some((a) => a.waiting)], [0, false]);
});

test('before sql/010 is applied, changes go the old way: ClickUp first, then copied back', async () => {
  const b = world();
  delete b.schema['core.outbox'];
  await runMirror({});
  const api = await sales();
  const out = await (await call(api, '/api/sales', post('mgr', { op: 'update', id: 'lead1', change: 'status', value: 'pre-engagement' }))).json();
  assert.deepEqual([out.saved, out.verified, out.logged], [undefined, true, true]);
  assert.equal(task(b, 'lead1').status, 'pre-engagement');
  const lead = (await get('mgr', 'view=record&id=lead1')).body;
  assert.equal(lead.core_first, false);
  process.env.CLICKUP_API_TOKEN = '';
  assert.equal((await get('mgr', 'view=record&id=lead1')).body.can_write, false);
  assert.equal((await get('mgr', 'view=list&key=leads')).body.can_write, false, 'no in-list changes either');
  assert.equal((await call(api, '/api/sales', post('mgr', { op: 'note', id: 'lead1', text: 'Hello' }))).status, 503);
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

test('when ClickUp has a problem the change waits, later changes wait behind it, and it gives up after the last try', async () => {
  const b = world();
  await runMirror({});
  const api = await sales();
  const real = globalThis.fetch;
  let down = true;
  globalThis.fetch = (url, init = {}) => (down && String(url).includes('clickup') && (init.method || 'GET') !== 'GET')
    ? Promise.resolve(new Response('{"err":"down"}', { status: 502, headers: { 'content-type': 'application/json' } }))
    : real(url, init);
  try {
    let out = await (await call(api, '/api/sales', post('mgr', { op: 'update', id: 'lead1', change: 'priority', value: 'high' }))).json();
    assert.deepEqual([out.state, out.error], ['pending', undefined], 'waiting is not an error');
    assert.equal(b.db['core.outbox'][0].last_error, 'ClickUp had a problem.');
    out = await (await call(api, '/api/sales', post('mgr', { op: 'update', id: 'lead1', change: 'due', value: '2027-02-01' }))).json();
    assert.equal(out.state, 'pending');
    const [first, second] = b.db['core.outbox'];
    assert.deepEqual([first.tries, second.tries], [2, 0], 'the second waits behind the first and isn’t tried');
    assert.ok(Date.parse(first.next_try_at) > Date.now() + 60_000, 'and the next try is pushed back');
    assert.equal(task(b, 'lead1').priority, 'high', 'MKC Core shows the change meanwhile');

    // The first isn't due yet, so a pass holds the second back behind it.
    assert.deepEqual(await flush({}), { sent: 0, waiting: 1, failed: 0 });
    assert.equal(second.tries, 0);
    // Forced due, the first gives up at its last try, and the second then gets its turn.
    first.tries = 9; first.next_try_at = new Date(0).toISOString();
    assert.deepEqual(await flush({}), { sent: 0, waiting: 1, failed: 1 });
    assert.deepEqual([first.state, second.tries], ['failed', 1]);

    down = false;
    second.next_try_at = new Date(0).toISOString();
    assert.deepEqual(await flush({}), { sent: 1, waiting: 0, failed: 0 });
    const lead = (await get('mgr', 'view=record&id=lead1')).body;
    assert.deepEqual(lead.outbox.failed.map((f) => f.change), ['priority']);
  } finally { globalThis.fetch = real; }
});
