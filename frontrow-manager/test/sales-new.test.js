// MKC Core: new Sales records (lib/sales-new.js), in ClickUp while a list lives there, else in MKC Core only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, fakeClickUp, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { runMirror } = await import('../lib/mirror.js');
const { flush, forgetReady } = await import('../lib/outbox.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001', am: 'aaaaaaaa-0000-4000-8000-000000000002' };
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const post = (who, body) => ({ method: 'POST', cookie: as(who), body });
const L = { leads: '901710477809', tasks: '901714539764' };
const statuses = [{ status: 'to do', type: 'open' }, { status: 'in progress', type: 'custom' }, { status: 'completed/approved', type: 'closed' }];

const SOURCE = { options: [{ id: 'o-web', name: 'Website', orderindex: 0 }, { id: 'o-ref', name: 'Referral', orderindex: 1 }] };
const BRANCH = { options: [{ id: 'b-atl', label: 'Atlanta' }, { id: 'b-nyc', label: 'New York' }] };
const FIELD_DEFS = {
  [L.leads]: [
    { id: 'f-email', name: 'Primary Contact Email', type: 'email' },
    { id: 'f-phone', name: 'Phone', type: 'phone' },
    { id: 'f-src', name: 'Lead Source', type: 'drop_down', type_config: SOURCE },
    { id: 'f-branch', name: 'Branch', type: 'labels', type_config: BRANCH },
    { id: 'f-notes', name: 'Lead Source Notes', type: 'text' },
    { id: 'f-mkc', name: 'MKC ID', type: 'short_text' },
    { id: 'f-owner', name: 'Owner', type: 'users' }
  ],
  [L.tasks]: [
    { id: 'f-rel', name: 'Related Contact', type: 'list_relationship', type_config: { subcategory_id: L.leads } },
    { id: 'f-rel-id', name: 'Related Lead/Contact ID', type: 'short_text' },
    { id: 'f-mkc2', name: 'MKC ID', type: 'short_text' }
  ]
};

function world() {
  const crm = (id, name) => ({ id, name, statuses, folder: { id: 'f-crm', name: 'Sales Pipeline Mgmt' }, space: { id: 's-crm', name: 'CRM & Operations' } });
  const clickup = fakeClickUp({
    lists: [crm(L.leads, 'Leads'), crm(L.tasks, 'Master CRM Tasks')],
    fieldDefs: FIELD_DEFS,
    tasks: [{
      id: 'lead1', name: 'Kim at Acme', list: { id: L.leads }, status: { status: 'to do', type: 'open' }, date_updated: String(Date.now() - 864e5), _comments: [],
      custom_fields: [
        { id: 'f-email', name: 'Primary Contact Email', type: 'email', value: 'kim@acme.test' },
        { id: 'f-src', name: 'Lead Source', type: 'drop_down', type_config: SOURCE, value: 1 },
        { id: 'f-branch', name: 'Branch', type: 'labels', type_config: BRANCH, value: ['b-atl'] }
      ]
    }]
  });
  const b = fakeBackend({
    sqlPath: SQL,
    clickup,
    seed: {
      'core.people': [
        { id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true },
        { id: P.am, email: 'am@mkc.test', full_name: 'Avery Manager', active: true }
      ],
      'core.tool_access': [{ person_id: P.am, tool: 'frontrow', role: 'account_manager' }],
      'core.sessions': ['boss', 'am'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: future() }))
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: 'pk_test', SITE_URL: 'https://manager.test', CRON_SECRET: 'cron-secret-123', GEMINI_API_KEY: '', CORE_CLICKUP_PACE_MS: '0' });
  forgetReady();
  return b;
}
const load = async () => ({ sales: (await import('../api/sales.js')).default, coreSync: (await import('../api/core-sync.js')).default });
const send = async (api, path, opts) => { const r = await call(api, path, opts); return { status: r.status, body: await r.json() }; };
const taskOf = (b, cu) => b.db['core.tasks'].find((t) => t.clickup_id === cu);
const listOf = (b, cu) => b.db['core.lists'].find((l) => l.clickup_list_id === cu);
const valueOf = (t, name) => ((t.custom_fields || []).find((f) => f.name === name) || {}).value;

test('the New record form reads a ClickUp list’s fields and choices, the table’s columns first', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  let res = await send(r.sales, '/api/sales?view=new&key=leads', { cookie: as('boss') });
  assert.equal(res.status, 200);
  assert.deepEqual([res.body.can_create, res.body.home, res.body.one], [true, 'clickup', 'lead']);
  assert.deepEqual(res.body.statuses, ['to do', 'in progress'], 'closed statuses aren’t offered');
  assert.deepEqual(res.body.fields.map((f) => f.name), ['Primary Contact Email', 'Phone', 'Lead Source', 'Branch']);
  assert.deepEqual(res.body.fields.find((f) => f.name === 'Lead Source').options, ['Website', 'Referral']);
  assert.deepEqual(res.body.fields.find((f) => f.name === 'Branch').options, ['Atlanta', 'New York']);
  assert.deepEqual(res.body.more.map((f) => f.name), ['Lead Source Notes'], 'the CRM’s MKC ID and people fields aren’t typed in');
  res = await send(r.sales, '/api/sales?view=new&key=leads', { cookie: as('am') });
  assert.equal(res.status, 403, 'managers and super admins, as for the rest of Sales');

  process.env.CLICKUP_API_TOKEN = '';
  try {
    res = await send(r.sales, '/api/sales?view=new&key=leads', { cookie: as('boss') });
    assert.equal(res.body.can_create, false);
    assert.match(res.body.why, /can’t reach ClickUp/);
    res = await send(r.sales, '/api/sales', post('boss', { op: 'create', key: 'leads', name: 'Nova Bakery' }));
    assert.equal(res.status, 503);
  } finally {
    process.env.CLICKUP_API_TOKEN = 'pk_test';
  }
});

test('a new lead is made in ClickUp, logged as the CRM does, and copied straight back', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  const bad = async (body, re) => {
    const res = await send(r.sales, '/api/sales', post('boss', { op: 'create', key: 'leads', name: 'Nova Bakery', ...body }));
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.match(res.body.error, re);
  };
  await bad({ name: '  ' }, /name/);
  await bad({ fields: { 'f-email': 'not an email' } }, /email/);
  await bad({ fields: { 'f-src': 'Billboard' } }, /isn’t a choice/);
  await bad({ fields: { 'f-mkc': 'MKC-1' } }, /isn’t on this list/);
  await bad({ status: 'completed/approved' }, /isn’t a status/);
  assert.equal(b.clickup.created.length, 0, 'nothing is made when something is wrong');

  const res = await send(r.sales, '/api/sales', post('boss', { op: 'create', key: 'leads', name: 'Nova Bakery', status: 'in progress', description: 'Wants a new site.', fields: { 'f-email': 'Owner@Nova.test', 'f-src': 'Website', 'f-branch': ['New York'], 'f-notes': 'Met at the fair' } }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.home, res.body.key], ['clickup', 'leads']);
  const made = b.clickup.store.get(res.body.id);
  assert.ok(made, 'made in ClickUp');
  assert.equal(made.status.status, 'in progress');
  assert.equal(made.custom_fields.find((f) => f.id === 'f-src').value, 0, 'a dropdown is sent as ClickUp’s choice');
  assert.deepEqual(made.custom_fields.find((f) => f.id === 'f-branch').value, ['b-nyc']);
  assert.ok(b.clickup.comments.some((c) => c.taskId === res.body.id && /^\[LOG\] Lead created — Bea Boss \| \d\d\/\d\d\/\d{4} \| /.test(c.text)), 'the CRM’s log line');

  const row = taskOf(b, res.body.id);
  assert.ok(row, 'copied straight back');
  assert.deepEqual([row.name, row.status, row.description], ['Nova Bakery', 'in progress', 'Wants a new site.']);
  assert.equal(valueOf(row, 'Primary Contact Email'), 'owner@nova.test');
  assert.equal(valueOf(row, 'Lead Source'), 'Website');
  assert.deepEqual(valueOf(row, 'Branch'), ['New York']);
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'sales.create' && a.entity_id === res.body.id && a.detail.home === 'clickup'));
});

test('a CRM task made from a lead is linked to it, as the CRM links them', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  const res = await send(r.sales, '/api/sales', post('boss', { op: 'create', key: 'crm-tasks', name: 'Call Kim', due: '2026-12-21', priority: 'high', link: 'lead1' }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(b.clickup.relations.some((x) => x.taskId === res.body.id && x.fieldId === 'f-rel' && x.value.add[0] === 'lead1'), 'the relationship that points at Leads');
  assert.ok(b.clickup.relations.some((x) => x.taskId === res.body.id && x.fieldId === 'f-rel-id' && x.value === 'lead1'), 'and the CRM’s Related … ID');
  const row = taskOf(b, res.body.id);
  assert.deepEqual([row.priority, row.due_at], ['high', '2026-12-21T17:00:00.000Z']);
  const lead = await send(r.sales, '/api/sales?view=record&id=lead1', { cookie: as('boss') });
  assert.ok(lead.body.related.some((x) => x.id === res.body.id && x.key === 'crm-tasks'), 'it shows on the lead');

  const wrong = await send(r.sales, '/api/sales', post('boss', { op: 'create', key: 'crm-tasks', name: 'Nowhere', link: 'nope123' }));
  assert.equal(wrong.status, 400);
});

test('in a list that lives in MKC Core a record is made here only, and stays here', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  await send(r.coreSync, '/api/core-sync', post('boss', { op: 'leave', list: listOf(b, L.leads).id }));
  await send(r.coreSync, '/api/core-sync', post('boss', { op: 'leave', list: listOf(b, L.tasks).id }));
  process.env.CLICKUP_API_TOKEN = '';
  let id;
  let taskId;
  try {
    let res = await send(r.sales, '/api/sales?view=new&key=leads', { cookie: as('boss') });
    assert.deepEqual([res.body.can_create, res.body.home], [true, 'core'], 'no ClickUp needed');
    assert.deepEqual(res.body.fields.find((f) => f.name === 'Lead Source').options, ['Website', 'Referral'], 'every choice the list has, kept from before it moved, not only the ones in use');
    res = await send(r.sales, '/api/sales', post('boss', { op: 'create', key: 'leads', name: 'Pine Studio', fields: { 'f-src': 'Referral', 'f-email': 'hi@pine.test' } }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    id = res.body.id;
    assert.match(id, /^core:[0-9a-f]{32}$/);
    assert.equal(res.body.home, 'core');
    assert.equal(b.clickup.created.length, 0, 'nothing in ClickUp');
    const row = taskOf(b, id);
    assert.deepEqual([row.name, row.status, valueOf(row, 'Lead Source'), valueOf(row, 'Primary Contact Email')], ['Pine Studio', 'to do', 'Referral', 'hi@pine.test']);
    assert.ok(b.db['core.task_comments'].some((c) => c.task_id === row.id && c.is_log && c.log_what === 'Lead created' && c.log_who === 'Bea Boss'));

    res = await send(r.sales, `/api/sales?view=record&id=${encodeURIComponent(id)}`, { cookie: as('boss') });
    assert.equal(res.status, 200);
    assert.deepEqual([res.body.home, res.body.record.url], ['core', null]);
    res = await send(r.sales, '/api/sales', post('boss', { op: 'update', id, change: 'status', value: 'in progress' }));
    assert.equal(res.body.state, 'kept');

    // A CRM task made from it: linked here, since both lists live in MKC Core.
    res = await send(r.sales, '/api/sales', post('boss', { op: 'create', key: 'crm-tasks', name: 'Send Pine the quote', link: id }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    taskId = res.body.id;
    res = await send(r.sales, `/api/sales?view=record&id=${encodeURIComponent(id)}`, { cookie: as('boss') });
    assert.ok(res.body.related.some((x) => x.id === taskId), 'the task shows on the lead');
  } finally {
    process.env.CLICKUP_API_TOKEN = 'pk_test';
  }

  // Back to ClickUp: the record made here stays here, and is never marked gone or sent.
  const back = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'rejoin', list: listOf(b, L.leads).id }));
  assert.equal(back.body.made_here, 1);
  await flush({});
  assert.equal(b.clickup.edits.length, 0);
  assert.ok(b.db['core.outbox'].filter((e) => e.task_id === taskOf(b, id).id).every((e) => e.state === 'kept'));
  await runMirror({});
  assert.equal(taskOf(b, id).gone, false);
  assert.equal(taskOf(b, taskId).gone, false);
});

test('editing a record: saved in MKC Core first, each change sent to ClickUp by ClickUp’s own ids', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  let res = await send(r.sales, '/api/sales?view=edit&id=lead1', { cookie: as('boss') });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.record.name, res.body.home], ['Kim at Acme', 'clickup']);
  assert.equal(res.body.values['f-src'], 'Referral');
  assert.deepEqual(res.body.values['f-branch'], ['Atlanta']);
  assert.deepEqual(res.body.fields.map((f) => f.name), ['Primary Contact Email', 'Phone', 'Lead Source', 'Branch']);

  res = await send(r.sales, '/api/sales', post('boss', { op: 'edit', id: 'lead1', name: 'Kim Lee at Acme', description: 'Met at the fair.', fields: { 'f-src': 'Website', 'f-branch': ['Atlanta', 'New York'], 'f-email': null, 'f-phone': '' } }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.changed, ['Name', 'Details', 'Lead Source', 'Branch', 'Primary Contact Email']);
  const row = taskOf(b, 'lead1');
  assert.deepEqual([row.name, row.description, valueOf(row, 'Lead Source'), valueOf(row, 'Primary Contact Email')], ['Kim Lee at Acme', 'Met at the fair.', 'Website', undefined]);
  assert.deepEqual(valueOf(row, 'Branch'), ['Atlanta', 'New York']);
  assert.ok(b.clickup.edits.some((e) => e.id === 'lead1' && e.body.name === 'Kim Lee at Acme'));
  assert.ok(b.clickup.edits.some((e) => e.id === 'lead1' && e.body.description === 'Met at the fair.'));
  const rel = (fid) => b.clickup.relations.filter((x) => x.taskId === 'lead1' && x.fieldId === fid).map((x) => x.value);
  assert.deepEqual(rel('f-src'), ['o-web'], 'a dropdown goes by its choice id');
  assert.deepEqual(rel('f-branch'), [['b-atl', 'b-nyc']]);
  assert.deepEqual(rel('f-email'), [null], 'an emptied field is cleared');
  assert.ok(b.clickup.comments.some((c) => c.taskId === 'lead1' && /^\[LOG\] Lead info updated \(name, lead source, branch\) · Contact info updated \(email\) · Details edited — Bea Boss \| /.test(c.text)), 'one line says what changed');
  assert.ok(b.db['core.outbox'].every((e) => e.state === 'sent'));

  res = await send(r.sales, '/api/sales', post('boss', { op: 'edit', id: 'lead1', name: 'Kim Lee at Acme', fields: { 'f-src': 'Website' } }));
  assert.deepEqual(res.body.changed, [], 'nothing changed, nothing queued');
  res = await send(r.sales, '/api/sales', post('boss', { op: 'edit', id: 'lead1', fields: { 'f-mkc': 'X-1' } }));
  assert.equal(res.status, 400);
  res = await send(r.sales, '/api/sales', post('boss', { op: 'edit', id: 'lead1', fields: { 'f-src': 'Billboard' } }));
  assert.equal(res.status, 400);
  res = await send(r.sales, '/api/sales', post('boss', { op: 'edit', id: 'lead1', name: '  ' }));
  assert.equal(res.status, 400);

  // The nightly copy doesn't undo an edit that hasn't reached ClickUp yet.
  process.env.CLICKUP_API_TOKEN = '';
  try {
    await send(r.sales, '/api/sales', post('boss', { op: 'edit', id: 'lead1', name: 'Kim waiting' }));
  } finally { process.env.CLICKUP_API_TOKEN = 'pk_test'; }
  assert.equal(b.db['core.outbox'].filter((e) => e.state === 'pending').length, 2, 'the name and its log line wait');
  b.clickup.store.get('lead1').date_updated = String(Date.now());
  await runMirror({});
  assert.equal(taskOf(b, 'lead1').name, 'Kim waiting');
});

test('editing a record in a list that lives in MKC Core keeps the change here', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  await send(r.coreSync, '/api/core-sync', post('boss', { op: 'leave', list: listOf(b, L.leads).id }));
  const before = b.clickup.edits.length + b.clickup.relations.length;
  const res = await send(r.sales, '/api/sales', post('boss', { op: 'edit', id: 'lead1', name: 'Kim (Core)', fields: { 'f-src': 'Referral', 'f-email': 'kim@new.test' } }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.state, res.body.changed], ['kept', ['Name', 'Primary Contact Email']]);
  assert.equal(valueOf(taskOf(b, 'lead1'), 'Primary Contact Email'), 'kim@new.test');
  assert.equal(b.clickup.edits.length + b.clickup.relations.length, before, 'nothing goes to ClickUp');
  assert.ok(b.db['core.outbox'].every((e) => e.state === 'kept'));
});
