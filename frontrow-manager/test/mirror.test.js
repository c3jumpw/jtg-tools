/* MKC Core, phase 1: the copy of ClickUp work (lib/mirror.js), the ClickUp
 * webhook receiver (api/core-hook.js), the super admins' controls
 * (api/core-sync.js) and the MKC office's door (api/core-office.js), against
 * the fake PostgREST and a fake ClickUp. All data here is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { fakeBackend, fakeClickUp, install, call } from './fake-postgrest.js';

// lib/core.js reads the Supabase address when it is first imported, so the
// code under test is loaded only after the test environment is in place.
Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { parseLog, classifyOfficeList, runMirror, readableFields } = await import('../lib/mirror.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001', am: 'aaaaaaaa-0000-4000-8000-000000000002' };
const KEY = 'office-door-key-for-tests-0123456789abcdef';
const MK = '63106208';
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const door = (body, key = KEY) => ({ method: 'POST', body, headers: { authorization: `Bearer ${key}` } });

const L = {
  leads: '901710477809', pipeline: '901710326878', contacts: '901710477009', accounts: '901710481777', tasks: '901714539764',
  sync: '1600400000011899', run: '1600400000011900', cleanup: '1600400000011901', requests: '1600400000011903', reports: '1600400000011904', iris: '1600400000011950',
  elsewhere: '901799999999'
};
const OFFICE = '1600400000005101';
const officeStatuses = [{ status: 'to do', type: 'open' }, { status: 'in progress', type: 'custom' }, { status: 'complete', type: 'closed' }];
const crmStatuses = [{ status: 'new', type: 'open' }, { status: 'active', type: 'custom' }, { status: 'closed', type: 'closed' }];

function lists() {
  const crm = (id, name) => ({ id, name, statuses: crmStatuses, folder: { id: 'f-crm', name: 'Sales Pipeline Mgmt' }, space: { id: 's-crm', name: 'CRM & Operations' } });
  const office = (id, name) => ({ id, name, statuses: officeStatuses, folder: { id: OFFICE, name: 'SA - Digital Team' }, space: { id: 's-sa', name: 'Super Admin' } });
  return [
    crm(L.leads, 'Leads'), crm(L.pipeline, 'Pipeline'), crm(L.contacts, 'Contacts'), crm(L.accounts, 'Companies & Accounts'), crm(L.tasks, 'Master CRM Tasks'),
    office(L.sync, 'Daily Sync'), office(L.run, 'Run Log'), office(L.cleanup, 'Clean-up Projects'), office(L.requests, 'Requests'), office(L.reports, 'Reports'),
    office(L.iris, 'Staff · Iris (IRIS)'),
    { id: L.elsewhere, name: 'Somewhere else', statuses: officeStatuses, folder: { id: 'f-other', name: 'Other' }, space: { id: 's-other', name: 'Other' } }
  ];
}

const day = 864e5;
function tasks() {
  const now = Date.now();
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, comment_text: `Note ${i}`, date: String(now - (i + 1) * 60000), user: { id: 2, username: 'Bea' } }));
  return [
    {
      id: 'acc1', name: 'Acme Studio', list: { id: L.accounts }, status: { status: 'active', type: 'custom' }, priority: { priority: 'high' },
      assignees: [{ id: 11, username: 'Avery', email: 'am@mkc.test' }], tags: [{ name: 'vip' }], date_updated: String(now - day), date_created: String(now - 30 * day),
      markdown_description: '**Brand refresh** client', url: 'https://app.clickup.com/t/acc1',
      custom_fields: [
        { id: 'f-status', name: 'Account Status', type: 'drop_down', value: 1, type_config: { options: [{ id: 'o0', name: 'pre-deal', orderindex: 0 }, { id: 'o1', name: 'active', orderindex: 1 }] } },
        { id: 'f-main', name: 'Main Contact', type: 'list_relationship', value: [{ id: 'con1' }] },
        { id: 'f-empty', name: 'Website', type: 'url', value: null }
      ],
      _comments: [
        { id: 'c3', comment_text: '[LOG] Logo files sent — Iris (AI assistant) | 12/01/2026 | 2:15 PM', date: String(now - 2 * day), user: { id: 99, username: 'MKC Admin' } },
        { id: 'c2', comment_text: 'Kickoff call booked for Tuesday.', date: String(now - 3 * day), user: { id: 11, username: 'Avery', email: 'am@mkc.test' } },
        { id: 'c1', comment_text: '[LOG] Status → Active — Avery | 11/30/2026 | 9:00 AM', date: String(now - 4 * day), user: { id: 11, username: 'Avery' } }
      ]
    },
    { id: 'con1', name: 'Pat Client', list: { id: L.contacts }, status: { status: 'new', type: 'open' }, date_updated: String(now - day), custom_fields: [] },
    { id: 'deal1', name: 'Acme rebrand', list: { id: L.pipeline }, status: { status: 'new', type: 'open' }, date_updated: String(now - day), custom_fields: [], _comments: many },
    { id: 'req1', name: 'IRIS · Make the spring flyer', list: { id: L.requests }, status: { status: 'to do', type: 'open' }, date_updated: String(now - day) },
    { id: 'run1', name: 'IRIS · flyers · checked A, B · 0 waiting · ok', list: { id: L.run }, status: { status: 'complete', type: 'closed' }, date_updated: String(now - day) },
    { id: 'home1', name: 'Spring flyer', list: { id: L.iris }, status: { status: 'in progress', type: 'custom' }, due_date: String(now + 3 * day), assignees: [{ id: Number(MK), username: 'MK', email: 'boss@mkc.test' }], date_updated: String(now - day) },
    { id: 'away1', name: 'Not copied', list: { id: L.elsewhere }, status: { status: 'to do', type: 'open' }, date_updated: String(now - day) }
  ];
}

function world() {
  const clickup = fakeClickUp({ tasks: tasks(), lists: lists() });
  const b = fakeBackend({
    sqlPath: SQL,
    clickup,
    seed: {
      'core.people': [
        { id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true },
        { id: P.am, email: 'am@mkc.test', full_name: 'Avery Manager', active: true }
      ],
      'core.tool_access': [{ person_id: P.am, tool: 'frontrow', role: 'account_manager' }],
      'core.sessions': [
        { token_hash: sha('boss-token'), email: 'boss@mkc.test', person_id: P.boss, expires_at: future() },
        { token_hash: sha('am-token'), email: 'am@mkc.test', person_id: P.am, expires_at: future() }
      ]
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: 'pk_test', CRON_SECRET: 'cron-secret-123', OFFICE_CORE_KEY: KEY, SITE_URL: 'https://manager.test', GEMINI_API_KEY: '', CORE_CLICKUP_PACE_MS: '0' });
  return b;
}
const load = async () => ({
  coreSync: (await import('../api/core-sync.js')).default,
  hook: (await import('../api/core-hook.js')).default,
  office: (await import('../api/core-office.js')).default,
  sync: (await import('../api/sync.js')).default
});
const taskIn = (b, id) => b.db['core.tasks'].find((t) => t.clickup_id === id);

test('activity lines: what, who and when, and whether an assistant wrote it', () => {
  assert.deepEqual(parseLog('[LOG] Status → Active — Avery | 11/30/2026 | 9:00 AM'), { what: 'Status → Active', who: 'Avery', ai: false, when: '11/30/2026 | 9:00 AM' });
  assert.deepEqual(parseLog('[LOG] Logo files sent — Iris (AI assistant) | 12/01/2026 | 2:15 PM\n\nDetails below'), { what: 'Logo files sent', who: 'Iris', ai: true, when: '12/01/2026 | 2:15 PM' });
  assert.deepEqual(parseLog('[LOG] Deal created: Acme — $500 — Avery'), { what: 'Deal created: Acme — $500', who: 'Avery', ai: false, when: null });
  assert.equal(parseLog('Kickoff call booked.'), null);
  assert.equal(parseLog('Re: [LOG] something'), null, 'only a line that starts with [LOG]');
});

test('office lists are told apart by name; a "Staff · Name (CODE)" list is a home list', () => {
  assert.deepEqual(classifyOfficeList('Staff · Iris (IRIS)'), { kind: 'staff_home', staffCode: 'iris' });
  assert.equal(classifyOfficeList('Daily Sync').kind, 'office_daily_sync');
  assert.equal(classifyOfficeList('Run Log').kind, 'office_run_log');
  assert.equal(classifyOfficeList('Clean-up Projects').kind, 'office_cleanup');
  assert.equal(classifyOfficeList('Requests').kind, 'office_requests');
  assert.equal(classifyOfficeList('Reports').kind, 'office_reports');
  assert.equal(classifyOfficeList('Playbook').kind, 'office_other');
});

test('custom fields are kept readable: dropdown names, related ids; empty ones are left out', () => {
  const f = readableFields(tasks()[0]);
  assert.deepEqual(f.map((x) => [x.name, x.value]), [['Account Status', 'active'], ['Main Contact', ['con1']]]);
});

test('a full pass copies the CRM and office lists, tasks, links and every comment', async () => {
  const b = world();
  const r = await runMirror({});
  assert.equal(r.status, 'ok');
  const kinds = Object.fromEntries(b.db['core.lists'].map((l) => [l.clickup_list_id, l.kind]));
  assert.deepEqual(kinds, {
    [L.leads]: 'crm_leads', [L.pipeline]: 'crm_pipeline', [L.contacts]: 'crm_contacts', [L.accounts]: 'crm_accounts', [L.tasks]: 'crm_tasks',
    [L.sync]: 'office_daily_sync', [L.run]: 'office_run_log', [L.cleanup]: 'office_cleanup', [L.requests]: 'office_requests', [L.reports]: 'office_reports', [L.iris]: 'staff_home'
  });
  assert.equal(b.db['core.lists'].find((l) => l.clickup_list_id === L.iris).staff_code, 'iris');
  assert.equal(b.db['core.lists'].find((l) => l.clickup_list_id === L.run).statuses.length, 3, 'statuses come along (fetched per list)');
  assert.equal(taskIn(b, 'away1'), undefined, 'lists outside the CRM and the office folder are not copied');

  const acc = taskIn(b, 'acc1');
  assert.equal(acc.status, 'active');
  assert.equal(acc.priority, 'high');
  assert.equal(acc.description, '**Brand refresh** client');
  assert.deepEqual(acc.assignee_ids, [P.am], 'assignees matched to the team by email');
  assert.deepEqual(acc.tags, ['vip']);
  assert.ok(b.db['core.task_links'].some((l) => l.from_task_id === acc.id && l.to_clickup_id === 'con1' && l.field_name === 'Main Contact'));

  const comments = b.db['core.task_comments'].filter((c) => c.task_id === acc.id);
  assert.equal(comments.length, 3);
  const ai = comments.find((c) => c.clickup_comment_id === 'c3');
  assert.deepEqual([ai.is_log, ai.log_what, ai.log_who, ai.log_ai], [true, 'Logo files sent', 'Iris', true]);
  assert.equal(comments.find((c) => c.clickup_comment_id === 'c2').is_log, false);
  assert.equal(b.db['core.task_comments'].filter((c) => c.task_id === taskIn(b, 'deal1').id).length, 30, 'comments are paged back to the first');
  assert.equal(acc.comments_stale, false);
  assert.equal(b.db['core.mirror_runs'][0].status, 'ok');
});

test('a second pass marks tasks gone instead of deleting them, and refetches only what changed', async () => {
  const b = world();
  await runMirror({});
  b.clickup.store.delete('con1');
  b.clickup.store.get('acc1').date_updated = String(Date.now());
  const before = b.clickup.store.get('deal1')._comments.length;
  const r = await runMirror({});
  assert.equal(r.counts.gone, 1);
  assert.equal(taskIn(b, 'con1').gone, true);
  assert.equal(r.counts.commentTasks, 1, 'only acc1 changed, so only its comments are fetched again');
  assert.equal(before, 30);
});

test('webhooks: super admins register them per list and folder; secrets never leave the server', async () => {
  const b = world();
  const r = await load();
  assert.equal((await call(r.coreSync, '/api/core-sync', { method: 'POST', cookie: as('am'), body: { op: 'webhooks' } })).status, 403);
  let res = await call(r.coreSync, '/api/core-sync', { method: 'POST', cookie: as('boss'), body: { op: 'webhooks' } });
  assert.equal(res.status, 200);
  const made = await res.json();
  assert.equal(made.hooks.length, 6);
  assert.ok(!JSON.stringify(made).includes('secret-'), 'no secret in the answer');
  assert.deepEqual(b.clickup.webhooks.map((w) => String(w.list_id || `folder:${w.folder_id}`)).sort(), [L.contacts, L.accounts, L.pipeline, L.leads, L.tasks, `folder:${OFFICE}`].sort());
  assert.equal(typeof b.clickup.webhooks[0].list_id, 'number', 'ClickUp takes the ids as numbers');
  assert.ok(b.clickup.webhooks.every((w) => w.endpoint === 'https://manager.test/api/core-hook'));

  // Again: healthy ones are kept; a failing one is replaced.
  b.clickup.webhooks[0].health.status = 'failing';
  res = await call(r.coreSync, '/api/core-sync', { method: 'POST', cookie: as('boss'), body: { op: 'webhooks' } });
  const again = await res.json();
  assert.equal(again.hooks.filter((h) => h.status === 'kept').length, 5);
  assert.equal(again.hooks.filter((h) => h.status === 'replaced').length, 1);
  assert.equal(b.clickup.webhooks.length, 6);

  res = await call(r.coreSync, '/api/core-sync', { cookie: as('boss') });
  const status = await res.json();
  assert.equal(status.webhooks.hooks.length, 6);
  assert.equal(status.officeDoor, true, 'says whether the office door is set up, never the key');
  assert.deepEqual(status.outbox, { ready: true, waiting: 0, failed: 0, kept: 0 }, 'and how many Sales changes wait for ClickUp (or are kept in MKC Core)');
  assert.equal(status.homes_ready, true);
  assert.ok(status.lists.every((l) => l.home === 'clickup'), 'every list lives in ClickUp until a super admin moves it');
  assert.ok(!JSON.stringify(status).includes(KEY));
  assert.ok(!JSON.stringify(status).includes('secret-'));
});

test('webhook events: signed ones copy the task again; deleted or moved-out tasks are marked gone', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  await call(r.coreSync, '/api/core-sync', { method: 'POST', cookie: as('boss'), body: { op: 'webhooks' } });
  const secret = b.clickup.webhooks[0].secret;
  const post = (payload, key = secret) => {
    const raw = JSON.stringify(payload);
    return r.hook.fetch(new Request('https://manager.test/api/core-hook', { method: 'POST', body: raw, headers: { 'x-signature': createHmac('sha256', key).update(raw).digest('hex'), 'content-type': 'application/json' } }));
  };
  assert.equal((await post({ event: 'taskUpdated', task_id: 'acc1' }, 'wrong-secret')).status, 401);

  b.clickup.store.get('acc1').name = 'Acme Studio LLC';
  let res = await post({ event: 'taskUpdated', task_id: 'acc1' });
  assert.equal(res.status, 200);
  assert.equal(taskIn(b, 'acc1').name, 'Acme Studio LLC');

  b.clickup.store.get('acc1')._comments.unshift({ id: 'c4', comment_text: 'New note', date: String(Date.now()), user: { username: 'Avery' } });
  await post({ event: 'taskCommentPosted', task_id: 'acc1' });
  assert.ok(b.db['core.task_comments'].some((c) => c.clickup_comment_id === 'c4'));

  b.clickup.store.get('req1').list = { id: L.elsewhere };
  await post({ event: 'taskMoved', task_id: 'req1' });
  assert.equal(taskIn(b, 'req1').gone, true, 'moved out of the copied lists');

  await post({ event: 'taskDeleted', task_id: 'run1' });
  assert.equal(taskIn(b, 'run1').gone, true);
  assert.ok(b.db['core.mirror_state'].some((s) => s.key === 'webhook_seen'));
});

test('a new home list in the office folder is picked up by its first webhook', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  await call(r.coreSync, '/api/core-sync', { method: 'POST', cookie: as('boss'), body: { op: 'webhooks' } });
  b.clickup.lists.push({ id: '1600400000011960', name: 'Staff · Theo (THEO)', statuses: officeStatuses, folder: { id: OFFICE, name: 'SA - Digital Team' }, space: { id: 's-sa', name: 'Super Admin' } });
  b.clickup.store.set('theo1', { id: 'theo1', name: 'Set up', list: { id: '1600400000011960' }, folder: { id: OFFICE }, status: { status: 'to do', type: 'open' } });
  const raw = JSON.stringify({ event: 'taskCreated', task_id: 'theo1' });
  const sig = createHmac('sha256', b.clickup.webhooks.find((w) => w.folder_id).secret).update(raw).digest('hex');
  await r.hook.fetch(new Request('https://manager.test/api/core-hook', { method: 'POST', body: raw, headers: { 'x-signature': sig } }));
  const list = b.db['core.lists'].find((l) => l.clickup_list_id === '1600400000011960');
  assert.deepEqual([list.kind, list.staff_code], ['staff_home', 'theo']);
  assert.ok(taskIn(b, 'theo1'));
});

test('the nightly job runs the Frontrow sync and then MKC Core\'s pass', async () => {
  const b = world();
  const r = await load();
  const res = await call(r.sync, '/api/sync', { headers: { authorization: 'Bearer cron-secret-123' } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.core.status, 'ok');
  assert.ok(taskIn(b, 'acc1'));
  assert.deepEqual(body.core.webhooks, Array(6).fill('created'), 'and it makes sure ClickUp sends changes');
});

test('office door: needs its key; reads the team, home lists and MK\'s week from MKC Core', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  assert.equal((await call(r.office, '/api/core-office', door({ op: 'team' }, 'wrong'))).status, 401);
  assert.equal((await call(r.office, '/api/core-office', { method: 'POST', body: { op: 'team' } })).status, 401);
  process.env.OFFICE_CORE_KEY = 'short';
  assert.equal((await call(r.office, '/api/core-office', door({ op: 'team' }))).status, 503, 'a short key means not set up');
  process.env.OFFICE_CORE_KEY = KEY;

  const calls = b.clickup.edits.length;
  const res = await call(r.office, '/api/core-office', door({ op: 'team', homes: [{ code: 'iris', id: L.iris }] }));
  assert.equal(res.status, 200);
  const t = await res.json();
  assert.deepEqual(t.tasks.map((x) => x.id).sort(), ['req1', 'run1']);
  assert.equal(t.tasks.find((x) => x.id === 'run1').closed, true);
  assert.deepEqual(t.staff.map((s) => [s.code, s.tasks.map((x) => x.id)]), [['iris', ['home1']]]);
  assert.deepEqual(t.todos.map((x) => x.id), ['home1'], 'MK\'s tasks due within a week');
  assert.equal(typeof t.todos[0].due_date, 'string', 'dates in ms, as the office reads them from ClickUp today');
  assert.equal(b.clickup.edits.length, calls, 'reading touches nothing in ClickUp');

  const item = await (await call(r.office, '/api/core-office', door({ op: 'task', id: 'acc1' }))).json();
  assert.deepEqual(item.item.statuses, ['new', 'active', 'closed']);
  assert.deepEqual(item.item.assignees, ['Avery']);
  assert.equal(item.item.comments.length, 3);
  assert.equal(item.item.comments[0].log, true, 'oldest first');
  assert.equal((await call(r.office, '/api/core-office', door({ op: 'task', id: 'away1' }))).status, 404, 'only what MKC Core holds');
});

test('office door: approved changes go to ClickUp and are read back from MKC Core', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  const post = async (body) => { const res = await call(r.office, '/api/core-office', door({ actor: 'MK', ...body })); return { status: res.status, body: await res.json() }; };

  let res = await post({ op: 'update', id: 'req1', change: 'status', value: 'In Progress' });
  assert.deepEqual([res.status, res.body.verified, res.body.now.status], [200, true, 'in progress']);
  assert.equal(taskIn(b, 'req1').status, 'in progress', 'the copy shows it straight away');

  const before = b.clickup.edits.length;
  res = await post({ op: 'update', id: 'req1', change: 'status', value: 'shipped' });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /to do, in progress, complete/);
  assert.equal(b.clickup.edits.length, before, 'refused before ClickUp is asked');

  res = await post({ op: 'update', id: 'req1', change: 'due_date', value: '2026-12-24' });
  assert.deepEqual([res.body.verified, res.body.now.due], [true, '2026-12-24']);
  res = await post({ op: 'update', id: 'req1', change: 'priority', value: 'urgent' });
  assert.deepEqual([res.body.verified, res.body.now.priority], [true, 'urgent']);
  assert.equal((await post({ op: 'update', id: 'req1', change: 'name', value: 'x' })).status, 400, 'only status, due date and priority');
  assert.equal((await post({ op: 'update', id: 'away1', change: 'priority', value: 'low' })).status, 404, 'only tasks MKC Core holds');

  res = await post({ op: 'comment', id: 'req1', text: 'Draft is in the shared folder.' });
  assert.deepEqual([res.status, res.body.verified], [200, true]);

  res = await post({ op: 'log', id: 'acc1', what: 'Sent the spring flyer drafts', who: 'Iris' });
  assert.equal(res.status, 200);
  assert.match(res.body.text, /^\[LOG\] Sent the spring flyer drafts — Iris \(AI assistant\) \| \d{2}\/\d{2}\/\d{4} \| \d{1,2}:\d{2} (AM|PM)$/);
  assert.equal(res.body.verified, true);
  const log = b.db['core.task_comments'].find((c) => c.log_what === 'Sent the spring flyer drafts');
  assert.deepEqual([log.log_who, log.log_ai], ['Iris', true]);
  assert.equal((await post({ op: 'log', id: 'req1', what: 'x', who: 'Iris' })).status, 400, 'activity lines go on CRM records');

  res = await post({ op: 'create', name: 'IRIS · Resize the flyer', description: 'For Instagram' });
  assert.equal(res.body.verified, true);
  const made = taskIn(b, res.body.id);
  assert.equal(b.db['core.lists'].find((l) => l.id === made.list_id).kind, 'office_requests');

  res = await post({ op: 'account', name: 'Globex Bakery', branch: 'JTG' });
  assert.equal(res.body.verified, true);
  assert.equal(b.db['core.lists'].find((l) => l.id === taskIn(b, res.body.id).list_id).kind, 'crm_accounts');
  res = await post({ op: 'account', name: 'acme studio' });
  assert.equal(res.status, 409, 'no second account with the same name');
  assert.equal(res.body.existing.id, 'acc1');
  assert.equal((await post({ op: 'account', name: 'New Co', branch: 'XYZ' })).status, 400);

  const audit = b.db['core.audit_log'].filter((a) => a.tool === 'office').map((a) => a.action);
  assert.deepEqual(audit, ['office.update', 'office.update', 'office.update', 'office.comment', 'office.log', 'office.create', 'office.account']);
  assert.ok(b.db['core.audit_log'].filter((a) => a.tool === 'office').every((a) => a.detail.actor === 'MK'));
});
