// MKC Core: Move to Contacts and Closed won/lost (lib/sales-move.js), as the old CRM does them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, fakeClickUp, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { runMirror } = await import('../lib/mirror.js');
const { forgetReady } = await import('../lib/outbox.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001' };
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const post = (body) => ({ method: 'POST', cookie: as('boss'), body });
const L = { leads: '901710477809', contacts: '901710477009', pipeline: '901710326878' };
const ST = {
  [L.leads]: [{ id: 'sl1', status: 'pre-engagement', type: 'open' }, { id: 'sl2', status: 'nurturing', type: 'custom' }, { id: 'sl3', status: 'churned/disqualified', type: 'done' }],
  [L.contacts]: [{ id: 'sc1', status: 'listed', type: 'open' }, { id: 'sc2', status: 'burnt', type: 'done' }, { id: 'sc3', status: 'archived', type: 'closed' }],
  [L.pipeline]: [{ id: 'sp1', status: 'opportunity', type: 'open' }, { id: 'sp2', status: 'closed / won', type: 'done' }, { id: 'sp3', status: 'closed / lost', type: 'done' }, { id: 'sp4', status: 'archived', type: 'closed' }]
};
const TYPES = { options: ['Client', 'Potential Client', 'Supporter', 'Resource/Partner', 'High Value', 'Demo Prospect'].map((n, i) => ({ id: `t${i}`, label: n })) };
const typeField = { id: 'f-type', name: 'Lead/Contact Type', type: 'labels', type_config: TYPES };
const FIELD_DEFS = {
  [L.leads]: [{ id: 'f-email', name: 'Primary Contact Email', type: 'email' }, { id: 'f-phone', name: 'Phone', type: 'phone' }, typeField],
  [L.contacts]: [{ id: 'f-email', name: 'Primary Contact Email', type: 'email' }, { id: 'f-phone', name: 'Phone', type: 'phone' }, typeField],
  [L.pipeline]: [{ id: 'f-dep', name: 'Deposit Amount', type: 'currency' }, { id: 'f-bal', name: 'Remaining Balance', type: 'currency' },
    { id: 'f-inv', name: 'Invoice Status', type: 'drop_down', type_config: { options: ['Pending', 'Sent', 'Paid', 'Overdue'].map((n, i) => ({ id: `i${i}`, name: n, orderindex: i })) } }]
};

function world() {
  const crm = (id, name) => ({ id, name, statuses: ST[id], folder: { id: 'f-crm', name: 'Sales Pipeline Mgmt' }, space: { id: 's-crm', name: 'CRM & Operations' } });
  const task = (id, name, list, status, fields = []) => ({ id, name, list: { id: list }, status: { ...ST[list].find((s) => s.status === status) }, date_updated: String(Date.now() - 864e5), _comments: [], custom_fields: fields });
  const clickup = fakeClickUp({
    lists: [crm(L.leads, 'Leads'), crm(L.contacts, 'Contacts'), crm(L.pipeline, 'Pipeline')],
    fieldDefs: FIELD_DEFS,
    tasks: [
      task('lead1', 'Robin Vale', L.leads, 'nurturing', [{ id: 'f-email', name: 'Primary Contact Email', type: 'email', value: 'robin@vale.test' }]),
      task('lead2', 'No Way To Reach', L.leads, 'pre-engagement'),
      task('deal1', 'Vale Co retainer', L.pipeline, 'opportunity')
    ]
  });
  const b = fakeBackend({
    sqlPath: SQL,
    clickup,
    seed: {
      'core.people': [{ id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true }],
      'core.sessions': [{ token_hash: sha('boss-token'), email: 'boss@mkc.test', person_id: P.boss, expires_at: future() }]
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: 'pk_test', SITE_URL: 'https://manager.test', CRON_SECRET: 'cron-secret-123', GEMINI_API_KEY: '', CORE_CLICKUP_PACE_MS: '0' });
  forgetReady();
  return { b, clickup };
}
const sales = async () => (await import('../api/sales.js')).default;
const send = async (api, path, opts) => { const r = await call(api, path, opts); return { status: r.status, body: await r.json() }; };
const taskOf = (b, cu) => b.db['core.tasks'].find((t) => t.clickup_id === cu);
const listOf = (b, cu) => b.db['core.lists'].find((l) => l.clickup_list_id === cu);
const valueOf = (t, name) => ((t.custom_fields || []).find((f) => f.name === name) || {}).value;

test('Move to Contacts moves the lead in ClickUp first, then MKC Core follows, typed and logged', async () => {
  const { b, clickup } = world();
  const api = await sales();
  await runMirror({});
  let res = await send(api, '/api/sales?view=move&id=lead1', { cookie: as('boss') });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.can_move, res.body.missing, res.body.not_fit, res.body.where], [true, [], 'churned/disqualified', 'clickup']);
  assert.equal(res.body.types.length, 6);

  res = await send(api, '/api/sales', post({ op: 'move', id: 'lead1', outcome: 'contact', types: ['client', 'Supporter'] }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.to, res.body.status, res.body.state], ['contacts', 'listed', 'sent']);
  const moved = clickup.edits.find((e) => e.move);
  assert.equal(moved.move, L.contacts);
  assert.deepEqual(moved.body, { move_custom_fields: true, status_mappings: [{ source_status: 'sl2', destination_status: 'sc1' }] });
  const row = taskOf(b, 'lead1');
  assert.deepEqual([row.list_id, row.status, row.closed], [listOf(b, L.contacts).id, 'listed', false]);
  assert.deepEqual(valueOf(row, 'Lead/Contact Type'), ['Client', 'Supporter']);
  assert.ok(clickup.comments.some((c) => c.taskId === 'lead1' && /^\[LOG\] Moved from Leads to Contacts as Client, Supporter — Bea Boss \| /.test(c.text)));

  // The next copy finds it in Contacts and nowhere else.
  await runMirror({});
  const again = taskOf(b, 'lead1');
  assert.deepEqual([again.list_id, again.gone], [listOf(b, L.contacts).id, false]);
});

test('a lead without an email or phone can’t move; one that isn’t a fit stays in Leads as Churned/Disqualified', async () => {
  const { b, clickup } = world();
  const api = await sales();
  await runMirror({});
  let res = await send(api, '/api/sales?view=move&id=lead2', { cookie: as('boss') });
  assert.deepEqual(res.body.missing, ['an email or phone']);
  res = await send(api, '/api/sales', post({ op: 'move', id: 'lead2', outcome: 'contact', types: ['Client'] }));
  assert.equal(res.status, 400);
  assert.match(res.body.error, /needs an email or phone/);
  res = await send(api, '/api/sales', post({ op: 'move', id: 'lead1', outcome: 'contact', types: [] }));
  assert.equal(res.status, 400, 'a type is needed');
  assert.equal(clickup.edits.filter((e) => e.move).length, 0, 'nothing moved');

  res = await send(api, '/api/sales', post({ op: 'move', id: 'lead2', outcome: 'not_fit' }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.to, res.body.status], ['leads', 'churned/disqualified']);
  const row = taskOf(b, 'lead2');
  assert.deepEqual([row.list_id, row.status, row.closed], [listOf(b, L.leads).id, 'churned/disqualified', true]);
  assert.equal(clickup.edits.find((e) => e.id === 'lead2' && e.body.status).body.status, 'churned/disqualified');
  assert.ok(clickup.comments.some((c) => c.taskId === 'lead2' && /^\[LOG\] Status → CHURNED\/DISQUALIFIED \(not a fit\)/.test(c.text)));
});

test('when ClickUp won’t move it, nothing changes in MKC Core', async () => {
  const { b, clickup } = world();
  const api = await sales();
  await runMirror({});
  const real = clickup.handle;
  clickup.handle = async (url, init) => (/\/api\/v3\//.test(url) ? new Response('{"err":"No access"}', { status: 403 }) : real(url, init));
  const res = await send(api, '/api/sales', post({ op: 'move', id: 'lead1', outcome: 'contact', types: ['Client'] }));
  clickup.handle = real;
  assert.equal(res.status, 502);
  assert.match(res.body.error, /ClickUp didn’t move it, so nothing changed/);
  const row = taskOf(b, 'lead1');
  assert.deepEqual([row.list_id, row.status], [listOf(b, L.leads).id, 'nurturing']);
  assert.equal(b.db['core.outbox'].length, 0);
});

test('once Leads and Contacts live in MKC Core, a lead just moves here', async () => {
  const { b, clickup } = world();
  const api = await sales();
  await runMirror({});
  for (const id of [L.leads, L.contacts]) listOf(b, id).home = 'core';
  const res = await send(api, '/api/sales', post({ op: 'move', id: 'lead1', outcome: 'contact', types: ['High Value'] }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.state, 'kept');
  assert.equal(clickup.edits.length, 0, 'ClickUp untouched');
  const row = taskOf(b, 'lead1');
  assert.deepEqual([row.list_id, row.status, valueOf(row, 'Lead/Contact Type')], [listOf(b, L.contacts).id, 'listed', ['High Value']]);

  // One list here and the other still in ClickUp: refused, nothing changes.
  listOf(b, L.contacts).home = 'clickup';
  const no = await send(api, '/api/sales', post({ op: 'move', id: 'lead2', outcome: 'contact', types: ['Client'] }));
  assert.equal(no.status, 400, 'lead2 has no email or phone');
  b.db['core.tasks'].find((t) => t.clickup_id === 'lead2').custom_fields = [{ id: 'f-phone', name: 'Phone', type: 'phone', value: '+1 555 0100' }];
  const mixed = await send(api, '/api/sales', post({ op: 'move', id: 'lead2', outcome: 'contact', types: ['Client'] }));
  assert.equal(mixed.status, 409);
  assert.match(mixed.body.error, /must both live in MKC Core, or both in ClickUp/);
});

test('Closed won logs the CRM’s line, sets the amounts and the status; Closed lost can archive', async () => {
  const { b, clickup } = world();
  const api = await sales();
  await runMirror({});
  let res = await send(api, '/api/sales', post({ op: 'close', id: 'deal1', outcome: 'won', deposit_made: true, deposit: '$1,500', balance: '3,000.50', terms: 'Net 30', notes: 'Starts in January' }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.status, res.body.state], ['closed / won', 'sent']);
  const row = taskOf(b, 'deal1');
  assert.deepEqual([row.status, row.closed, valueOf(row, 'Deposit Amount'), valueOf(row, 'Remaining Balance')], ['closed / won', true, 1500, 3000.5]);
  const c = clickup.comments.find((x) => x.taskId === 'deal1');
  assert.match(c.text, /^\[LOG\] Closed\/Won — Bea Boss \| .*\nDeposit made: Yes\nDeposit amount: \$1,500\nRemaining balance: 3,000.50\nBalance terms: Net 30\nNotes: Starts in January$/);
  assert.equal(clickup.edits.find((e) => e.id === 'deal1' && e.body.status).body.status, 'closed / won');

  res = await send(api, '/api/sales', post({ op: 'close', id: 'deal1', outcome: 'lost', reason: 'Went with another agency', archive: true }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(taskOf(b, 'deal1').status, 'archived');
  assert.ok(clickup.comments.some((x) => x.taskId === 'deal1' && /^\[LOG\] Closed\/Lost — Bea Boss \| .*\nReason: Went with another agency$/.test(x.text)));

  res = await send(api, '/api/sales', post({ op: 'close', id: 'lead1', outcome: 'won' }));
  assert.equal(res.status, 400, 'only deals close');
});

test('Closed won also takes the CRM’s job details: the date of service (logged) and the invoice status (its field too)', async () => {
  const { b, clickup } = world();
  const api = await sales();
  await runMirror({});
  assert.equal((await send(api, '/api/sales', post({ op: 'close', id: 'deal1', outcome: 'won', service_date: 'next week' }))).status, 400);
  const res = await send(api, '/api/sales', post({ op: 'close', id: 'deal1', outcome: 'won', service_date: '2027-01-12', invoice: 'Sent', notes: 'Kickoff call booked' }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(valueOf(taskOf(b, 'deal1'), 'Invoice Status'), 'Sent');
  const c = clickup.comments.find((x) => x.taskId === 'deal1');
  assert.match(c.text, /\nDeposit made: No\nDate of service: 2027-01-12\nInvoice status: Sent\nNotes: Kickoff call booked$/);
});

test('Download CSV: every record and field, quoted, with no spreadsheet formulas; audited', async () => {
  const { b } = world();
  const api = await sales();
  await runMirror({});
  const { csvCell } = await import('../lib/sales-export.js');
  assert.deepEqual(['=SUM(A1)', '+1 404 555 0100', '-3', '@x', 'a,b', 'say "hi"', 'plain'].map(csvCell), ["'=SUM(A1)", "'+1 404 555 0100", '-3', "'@x", '"a,b"', '"say ""hi"""', 'plain']);
  taskOf(b, 'lead1').description = 'Met at the fair, wants a call';
  taskOf(b, 'lead2').custom_fields = [{ id: 'f-type', name: 'Lead/Contact Type', type: 'labels', value: ['Client', 'Supporter'] }, { id: 'f-x', name: 'Formula', type: 'short_text', value: '=HYPERLINK("x")' }];
  const res = await send(api, '/api/sales?view=export&key=leads', { cookie: as('boss') });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.match(res.body.filename, /^MKC Leads \d{4}-\d{2}-\d{2}\.csv$/);
  assert.equal(res.body.count, 2);
  const lines = res.body.csv.replace(/^﻿/, '').trim().split('\r\n');
  assert.equal(lines[0], 'Name,Status,Primary Contact Email,Formula,Lead/Contact Type,Assigned to,Priority,Due,Tags,Created,Updated,Archived,Details,Record ID,Link');
  assert.equal(lines.length, 3);
  assert.match(lines[1], /^No Way To Reach,pre-engagement,,"'=HYPERLINK\(""x""\)",Client; Supporter,/);
  assert.match(lines[2], /^Robin Vale,nurturing,robin@vale\.test,,,.*,No,"Met at the fair, wants a call",lead1,/);
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'sales.export' && a.detail.records === 2));
  const no = await send(api, '/api/sales?view=export&key=nope', { cookie: as('boss') });
  assert.equal(no.status, 400);
});

test('a change ClickUp refused is listed in the Admin Console, to try again (unless a later one replaced it) or drop', async () => {
  const { b, clickup } = world();
  const api = await sales();
  const coreSync = (await import('../api/core-sync.js')).default;
  await runMirror({});
  // A status MKC Core's copy has but ClickUp's list doesn't: ClickUp says no.
  listOf(b, L.pipeline).statuses.push({ name: 'on hold', type: 'custom' });
  let res = await send(api, '/api/sales', post({ op: 'update', id: 'deal1', change: 'status', value: 'on hold' }));
  assert.equal(res.body.state, 'failed', JSON.stringify(res.body));
  let d = await send(coreSync, '/api/core-sync', { cookie: as('boss') });
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.equal(d.body.refused.length, 1);
  const r = d.body.refused[0];
  assert.deepEqual([r.change, r.record.id, r.record.name, r.record.key], ['status', 'deal1', 'Vale Co retainer', 'pipeline']);

  // ClickUp gets the status after all: trying again sends it.
  ST[L.pipeline].push({ id: 'sp5', status: 'on hold', type: 'custom' });
  try {
    res = await send(coreSync, '/api/core-sync', post({ op: 'refused_retry', id: r.id }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.state, 'sent');
    assert.equal(clickup.store.get('deal1').status.status, 'on hold');
  } finally { ST[L.pipeline].pop(); }
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'core.outbox_retry'));

  // Refused again, then a later status change goes through: the old one can't be sent over it, only dropped.
  listOf(b, L.pipeline).statuses.push({ name: 'paused', type: 'custom' });
  res = await send(api, '/api/sales', post({ op: 'update', id: 'deal1', change: 'status', value: 'paused' }));
  assert.equal(res.body.state, 'failed');
  res = await send(api, '/api/sales', post({ op: 'update', id: 'deal1', change: 'status', value: 'opportunity' }));
  assert.equal(res.body.state, 'sent');
  d = await send(coreSync, '/api/core-sync', { cookie: as('boss') });
  const id = d.body.refused[0].id;
  res = await send(coreSync, '/api/core-sync', post({ op: 'refused_retry', id }));
  assert.equal(res.status, 409);
  assert.match(res.body.error, /A later change to this record replaced it/);
  res = await send(coreSync, '/api/core-sync', post({ op: 'refused_drop', id }));
  assert.equal(res.status, 200);
  d = await send(coreSync, '/api/core-sync', { cookie: as('boss') });
  assert.equal(d.body.refused.length, 0);
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'core.outbox_drop' && a.detail.payload.value === 'paused'));
  res = await send(coreSync, '/api/core-sync', post({ op: 'refused_drop', id }));
  assert.equal(res.status, 404, 'already gone');
});
