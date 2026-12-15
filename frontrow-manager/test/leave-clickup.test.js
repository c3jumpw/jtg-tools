// MKC Core: moving copied lists off ClickUp, one at a time (sql/015, lib/leave-clickup.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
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

const L = { leads: '901710477809', tasks: '901714539764', requests: '1600400000011903' };
const OFFICE = '1600400000005101';
const crmStatuses = [{ status: 'to do', type: 'open' }, { status: 'in progress', type: 'custom' }, { status: 'completed/approved', type: 'closed' }];
const officeStatuses = [{ status: 'to do', type: 'open' }, { status: 'complete', type: 'closed' }];

function world() {
  const crm = (id, name) => ({ id, name, statuses: crmStatuses, folder: { id: 'f-crm', name: 'Sales Pipeline Mgmt' }, space: { id: 's-crm', name: 'CRM & Operations' } });
  const now = Date.now();
  const clickup = fakeClickUp({
    lists: [crm(L.leads, 'Leads'), crm(L.tasks, 'Master CRM Tasks'), { id: L.requests, name: 'Requests', statuses: officeStatuses, folder: { id: OFFICE, name: 'SA - Digital Team' }, space: { id: 's-sa', name: 'Super Admin' } }],
    tasks: [
      { id: 'task1', name: 'Follow up with Kim', list: { id: L.tasks }, status: { status: 'to do', type: 'open' }, date_updated: String(now - 864e5), custom_fields: [], _comments: [] },
      { id: 'task2', name: 'Send the proposal', list: { id: L.tasks }, status: { status: 'to do', type: 'open' }, date_updated: String(now - 864e5), custom_fields: [], _comments: [] },
      { id: 'lead1', name: 'Acme Studio', list: { id: L.leads }, status: { status: 'to do', type: 'open' }, date_updated: String(now - 864e5), custom_fields: [], _comments: [] },
      { id: 'req1', name: 'COS · Book the venue', list: { id: L.requests }, status: { status: 'to do', type: 'open' }, date_updated: String(now - 864e5), _comments: [] }
    ]
  });
  const b = fakeBackend({
    sqlPath: SQL,
    clickup,
    seed: {
      'core.people': [
        { id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true },
        { id: P.am, email: 'am@mkc.test', full_name: 'Avery Manager', active: true }
      ],
      'core.tool_access': [{ person_id: P.am, tool: 'frontrow', role: 'manager' }],
      'core.sessions': ['boss', 'am'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: future() }))
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: 'pk_test', SITE_URL: 'https://manager.test', CRON_SECRET: 'cron-secret-123', GEMINI_API_KEY: '', CORE_CLICKUP_PACE_MS: '0' });
  forgetReady();
  return b;
}
const load = async () => ({
  coreSync: (await import('../api/core-sync.js')).default,
  hook: (await import('../api/core-hook.js')).default,
  sales: (await import('../api/sales.js')).default
});
const listOf = (b, cu) => b.db['core.lists'].find((l) => l.clickup_list_id === cu);
const taskOf = (b, cu) => b.db['core.tasks'].find((t) => t.clickup_id === cu);
const send = async (api, path, opts) => { const r = await call(api, path, opts); return { status: r.status, body: await r.json() }; };

async function hooked(b, r) {
  await call(r.coreSync, '/api/core-sync', post('boss', { op: 'webhooks' }));
  const secret = b.clickup.webhooks[0].secret;
  return (payload) => {
    const raw = JSON.stringify(payload);
    return r.hook.fetch(new Request('https://manager.test/api/core-hook', { method: 'POST', body: raw, headers: { 'x-signature': createHmac('sha256', secret).update(raw).digest('hex'), 'content-type': 'application/json' } }));
  };
}

test('a list moves off ClickUp only when nothing waits for it; then the nightly pass leaves it alone', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  const crmTasks = listOf(b, L.tasks);
  assert.ok(crmTasks, 'the CRM tasks list is copied');
  assert.equal(crmTasks.home, 'clickup');

  // A change still on its way to ClickUp holds the move back.
  b.db['core.outbox'].push({ id: 'b0b0b0b0-0000-4000-8000-000000000001', task_id: taskOf(b, 'task1').id, change: 'due', payload: { value: '2026-12-21' }, state: 'pending', tries: 0, last_error: null, next_try_at: new Date().toISOString(), actor_person_id: P.boss, created_at: new Date().toISOString(), sent_at: null });
  let res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'leave', list: crmTasks.id }));
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'waiting');
  b.db['core.outbox'][0].state = 'sent';

  res = await send(r.coreSync, '/api/core-sync', post('am', { op: 'leave', list: crmTasks.id }));
  assert.equal(res.status, 403, 'super admins only');

  res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'leave', list: crmTasks.id }));
  assert.equal(res.status, 200);
  assert.equal(res.body.records, 2);
  assert.equal(listOf(b, L.tasks).home, 'core');
  assert.equal(listOf(b, L.tasks).left_clickup_by, P.boss);
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'core.list_leave' && a.entity_id === crmTasks.id));
  res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'leave', list: crmTasks.id }));
  assert.equal(res.body.code, 'already');

  // ClickUp changes after the move: renamed list, edited and deleted tasks, the list gone from ClickUp.
  b.clickup.store.get('task1').name = 'Changed in ClickUp';
  b.clickup.store.get('task1').date_updated = String(Date.now());
  b.clickup.store.delete('task2');
  b.clickup.store.get('lead1').name = 'Acme Studio LLC';
  b.clickup.store.get('lead1').date_updated = String(Date.now());
  const pass = await runMirror({});
  assert.equal(pass.counts.keptLists, 1);
  assert.equal(taskOf(b, 'task1').name, 'Follow up with Kim', 'a list that lives in MKC Core isn’t copied again');
  assert.equal(taskOf(b, 'task2').gone, false, 'nor marked gone when ClickUp deletes a task');
  assert.equal(taskOf(b, 'lead1').name, 'Acme Studio LLC', 'other lists are copied as before');
  b.clickup.lists.splice(b.clickup.lists.findIndex((l) => l.id === L.tasks), 1);
  await runMirror({});
  assert.equal(listOf(b, L.tasks).active, true, 'and never switched off when ClickUp loses it');
});

test('webhooks for a list that lives in MKC Core are logged as ClickUp edits, not copied', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  const hook = await hooked(b, r);
  await send(r.coreSync, '/api/core-sync', post('boss', { op: 'leave', list: listOf(b, L.tasks).id }));

  b.clickup.store.get('task1').name = 'Changed in ClickUp';
  let res = await (await hook({ event: 'taskUpdated', task_id: 'task1' })).json();
  assert.equal(res.kept, true);
  assert.equal(taskOf(b, 'task1').name, 'Follow up with Kim');
  await hook({ event: 'taskStatusUpdated', task_id: 'task1' });
  await hook({ event: 'taskDeleted', task_id: 'task1' });
  assert.equal(taskOf(b, 'task1').gone, false, 'a delete in ClickUp doesn’t remove the record here');
  const strays = b.db['core.clickup_strays'];
  assert.equal(strays.length, 1, 'one open entry per task');
  assert.deepEqual([strays[0].times, strays[0].event, strays[0].task_id], [3, 'taskDeleted', taskOf(b, 'task1').id]);

  // A task made in ClickUp after the move isn't copied either.
  b.clickup.store.set('task3', { id: 'task3', name: 'Made from a ClickUp form', list: { id: L.tasks }, status: { status: 'to do', type: 'open' }, date_updated: String(Date.now()), custom_fields: [], _comments: [] });
  res = await (await hook({ event: 'taskCreated', task_id: 'task3' })).json();
  assert.equal(res.kept, true);
  assert.equal(taskOf(b, 'task3'), undefined);
  assert.ok(b.db['core.clickup_strays'].some((s) => s.clickup_task_id === 'task3' && s.task_id === null && s.event === 'taskCreated'));

  // Other lists still follow ClickUp.
  b.clickup.store.get('lead1').name = 'Acme Studio LLC';
  await hook({ event: 'taskUpdated', task_id: 'lead1' });
  assert.equal(taskOf(b, 'lead1').name, 'Acme Studio LLC');
});

test('Sales changes to a list in MKC Core are kept, never sent; moving it back sends them', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  const crmTasks = listOf(b, L.tasks);
  await send(r.coreSync, '/api/core-sync', post('boss', { op: 'leave', list: crmTasks.id }));
  const before = b.clickup.edits.length;

  let res = await send(r.sales, '/api/sales', post('boss', { op: 'update', id: 'task1', change: 'due', value: '2026-12-21' }));
  assert.equal(res.status, 200);
  assert.deepEqual([res.body.saved, res.body.state], ['core', 'kept']);
  assert.equal(taskOf(b, 'task1').due_at, '2026-12-21T17:00:00.000Z');
  res = await send(r.sales, '/api/sales', post('boss', { op: 'note', id: 'task1', tag: '#call', text: 'Left a voicemail' }));
  assert.equal(res.body.state, 'kept');
  assert.deepEqual(b.db['core.outbox'].map((e) => e.state), ['kept', 'kept']);
  await flush({});
  assert.equal(b.clickup.edits.length, before, 'nothing goes to ClickUp');
  assert.equal(b.clickup.comments.length, 0);

  res = await send(r.sales, '/api/sales?view=record&id=task1', { cookie: as('boss') });
  assert.equal(res.body.home, 'core');
  assert.equal(res.body.outbox.kept, 2);

  const status = await send(r.coreSync, '/api/core-sync', { cookie: as('boss') });
  const row = status.body.lists.find((l) => l.id === crmTasks.id);
  assert.deepEqual([row.home, row.kept, row.waiting, row.records], ['core', 2, 0, 2]);

  res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'rejoin', list: crmTasks.id }));
  assert.equal(res.status, 200);
  assert.equal(res.body.released, 2);
  assert.equal(listOf(b, L.tasks).home, 'clickup');
  assert.deepEqual(b.db['core.outbox'].map((e) => e.state), ['pending', 'pending']);
  await flush({});
  assert.ok(b.clickup.edits.some((e) => e.id === 'task1' && e.body.due_date), 'the kept due date reaches ClickUp');
  assert.ok(b.db['core.outbox'].every((e) => e.state === 'sent'));
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'core.list_rejoin'));
});

test('a ClickUp edit is brought in under the changes kept in MKC Core, or dismissed', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  const hook = await hooked(b, r);
  const crmTasks = listOf(b, L.tasks);
  await send(r.coreSync, '/api/core-sync', post('boss', { op: 'leave', list: crmTasks.id }));
  await send(r.sales, '/api/sales', post('boss', { op: 'update', id: 'task1', change: 'priority', value: 'urgent' }));

  Object.assign(b.clickup.store.get('task1'), { name: 'Follow up with Kim Lee', priority: { priority: 'low' }, date_updated: String(Date.now()) });
  await hook({ event: 'taskUpdated', task_id: 'task1' });
  b.clickup.store.set('task3', { id: 'task3', name: 'Made from a ClickUp form', list: { id: L.tasks }, status: { status: 'to do', type: 'open' }, date_updated: String(Date.now()), custom_fields: [], _comments: [] });
  await hook({ event: 'taskCreated', task_id: 'task3' });
  await hook({ event: 'taskUpdated', task_id: 'task2' });

  let res = await send(r.coreSync, `/api/core-sync?view=strays&list=${crmTasks.id}`, { cookie: as('boss') });
  assert.equal(res.status, 200);
  assert.equal(res.body.open.length, 3);
  const open = res.body.open;
  const byCu = (id) => open.find((s) => s.clickup_id === id);
  assert.deepEqual([byCu('task1').name, byCu('task1').in_core, byCu('task1').what], ['Follow up with Kim', true, 'Changed in ClickUp']);
  assert.deepEqual([byCu('task3').name, byCu('task3').in_core, byCu('task3').what], [null, false, 'Made in ClickUp']);
  assert.equal(byCu('task3').url, 'https://app.clickup.com/t/task3');

  res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'stray', id: byCu('task1').id, action: 'bring' }));
  assert.equal(res.status, 200);
  assert.equal(taskOf(b, 'task1').name, 'Follow up with Kim Lee', 'ClickUp’s version comes in');
  assert.equal(taskOf(b, 'task1').priority, 'urgent', 'with the change kept in MKC Core still on top');

  res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'stray', id: byCu('task3').id, action: 'bring' }));
  assert.equal(taskOf(b, 'task3').name, 'Made from a ClickUp form', 'a task made in ClickUp after the move is brought in');
  assert.equal(res.body.task_id, taskOf(b, 'task3').id);

  res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'stray', id: byCu('task2').id, action: 'dismiss' }));
  assert.equal(res.status, 200);
  res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'stray', id: byCu('task2').id, action: 'dismiss' }));
  assert.equal(res.body.code, 'handled');

  res = await send(r.coreSync, `/api/core-sync?view=strays&list=${crmTasks.id}`, { cookie: as('boss') });
  assert.equal(res.body.open.length, 0);
  assert.deepEqual(res.body.handled.map((s) => s.resolution).sort(), ['brought', 'brought', 'dismissed']);
  assert.equal(b.db['core.audit_log'].filter((a) => /^core\.stray_/.test(a.action)).length, 3);

  // Still in MKC Core: the next ClickUp edit is logged again, not copied.
  b.clickup.store.get('task1').name = 'Once more in ClickUp';
  await hook({ event: 'taskUpdated', task_id: 'task1' });
  assert.equal(taskOf(b, 'task1').name, 'Follow up with Kim Lee');
  assert.equal(b.db['core.clickup_strays'].filter((s) => s.clickup_task_id === 'task1').length, 2);
});

test('moving a list works without ClickUp; bringing an edit in needs it', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  const hook = await hooked(b, r);
  const crmTasks = listOf(b, L.tasks);
  await send(r.coreSync, '/api/core-sync', post('boss', { op: 'leave', list: crmTasks.id }));
  await hook({ event: 'taskUpdated', task_id: 'task1' });
  process.env.CLICKUP_API_TOKEN = '';
  try {
    const stray = b.db['core.clickup_strays'][0];
    let res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'stray', id: stray.id, action: 'bring' }));
    assert.equal(res.status, 503);
    res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'rejoin', list: crmTasks.id }));
    assert.equal(res.status, 200, 'moving back needs no ClickUp: the queue sends once it can');
    assert.equal(b.db['core.clickup_strays'][0].resolution, 'rejoined');
    res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'leave', list: crmTasks.id }));
    assert.equal(res.status, 200);
    res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'run' }));
    assert.equal(res.status, 503, 'a copy still needs ClickUp');
  } finally {
    process.env.CLICKUP_API_TOKEN = 'pk_test';
  }
});

test('before a list leaves ClickUp its comments not copied yet come in; if ClickUp is busy it stays', async () => {
  const b = world();
  const r = await load();
  await runMirror({});
  const crmTasks = listOf(b, L.tasks);
  // A comment added in ClickUp since the last pass (a webhook marks the record stale).
  b.clickup.store.get('task2')._comments = [{ id: 'cm-901', comment_text: 'Kim asked for Friday', user: { username: 'Morgan Lee', email: 'morgan@mkc.test' }, date: String(Date.now() - 6e4) }];
  taskOf(b, 'task2').comments_stale = true;

  // ClickUp busy: nothing moves, and it says why.
  const real = b.clickup.handle;
  b.clickup.handle = async (url, init) => (/\/comment/.test(url) ? new Response('{"err":"Rate limited"}', { status: 429, headers: { 'retry-after': '0' } }) : real(url, init));
  let res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'leave', list: crmTasks.id }));
  b.clickup.handle = real;
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.equal(res.body.code, 'comments');
  assert.match(res.body.error, /Comments on 1 of Master CRM Tasks’s records haven’t been copied yet \(ClickUp was busy\)/);
  assert.equal(listOf(b, L.tasks).home, 'clickup');

  res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'leave', list: crmTasks.id }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(listOf(b, L.tasks).home, 'core');
  assert.ok(b.db['core.task_comments'].some((c) => c.clickup_comment_id === 'cm-901' && c.task_id === taskOf(b, 'task2').id), 'the comment came in');
  assert.equal(taskOf(b, 'task2').comments_stale, false);
  assert.equal(b.db['core.audit_log'].find((a) => a.action === 'core.list_leave').detail.comments_copied, 1);
});

test('the daily job copies comments the nightly pass had no time for, leaving lists kept in MKC Core alone', async () => {
  const b = world();
  await runMirror({});
  const { runDaily } = await import('../lib/daily.js');
  b.clickup.store.get('task1')._comments = [{ id: 'cm-902', comment_text: 'Called, no answer', user: { username: 'Morgan Lee' }, date: String(Date.now() - 6e4) }];
  b.clickup.store.get('lead1')._comments = [{ id: 'cm-903', comment_text: 'Left a message', user: { username: 'Morgan Lee' }, date: String(Date.now() - 6e4) }];
  taskOf(b, 'task1').comments_stale = true;
  taskOf(b, 'lead1').comments_stale = true;
  listOf(b, L.leads).home = 'core';
  const result = await runDaily({});
  assert.equal(result.comments.commentTasks, 1, JSON.stringify(result.comments));
  assert.equal(result.comments.commentTasksLeft, 0);
  assert.ok(b.db['core.task_comments'].some((c) => c.clickup_comment_id === 'cm-902'));
  assert.ok(!b.db['core.task_comments'].some((c) => c.clickup_comment_id === 'cm-903'), 'a kept list is left alone');
});

test('a busy ClickUp minute no longer stops the nightly copy: it waits for ClickUp’s reset and goes on', async () => {
  const { rateLimitWait } = await import('../lib/clickup.js');
  const H = (o) => new Headers(o);
  const now = 1_800_000_000_000;
  assert.equal(rateLimitWait(H({ 'retry-after': '7' }), 10, now), 7);
  assert.equal(rateLimitWait(H({ 'retry-after': '90' }), 65, now), 65, 'never past the patience given');
  assert.equal(rateLimitWait(H({ 'x-ratelimit-reset': String(now / 1000 + 40) }), 65, now), 41);
  assert.equal(rateLimitWait(H({ 'x-ratelimit-reset': String(now / 1000 + 40) }), 10, now), 10, 'a call someone waits on stays short');
  assert.equal(rateLimitWait(H({}), 10, now), 2);

  const b = world();
  const real = b.clickup.handle;
  let refused = 0;
  // The first two calls hit the limit, as at 02:17 on Dec 15; ClickUp says it resets in a second.
  b.clickup.handle = async (url, init) => (refused++ < 2
    ? new Response('{"err":"Rate limit reached","ECODE":"APP_002"}', { status: 429, headers: { 'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000)) } })
    : real(url, init));
  const r = await runMirror({});
  b.clickup.handle = real;
  assert.notEqual(r.status, 'failed', JSON.stringify(r));
  assert.ok(r.counts.lists >= 3 && r.counts.tasks >= 4, JSON.stringify(r.counts));
});
