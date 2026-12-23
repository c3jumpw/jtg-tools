/* MKC Core: the office's desk in the Work space (lib/office-desk.js, wired
 * into api/core-office.js; tables from sql/012). The office door answers from
 * the Work space when the office says { system: 'core' }, and a uuid id always
 * means a Work space item. Nothing here calls ClickUp. All data is invented.
 * The SQL functions in sql/012 are checked against a real Postgres by
 * test/office-desk/load.sh. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeBackend, fakeClickUp, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const KEY = 'office-door-key-for-tests-0123456789abcdef';
const door = (body, key = KEY) => ({ method: 'POST', body, headers: { authorization: `Bearer ${key}` } });

const SPACE = '30b970de-0000-4000-8000-000000000001';
const PR = {
  requests: 'bbbbbbbb-0000-4000-8000-000000000001', sync: 'bbbbbbbb-0000-4000-8000-000000000002',
  reports: 'bbbbbbbb-0000-4000-8000-000000000003', cleanup: 'bbbbbbbb-0000-4000-8000-000000000004',
  cos: 'bbbbbbbb-0000-4000-8000-000000000005', other: 'bbbbbbbb-0000-4000-8000-000000000009'
};
const IT = {
  req: 'cccccccc-0000-4000-8000-000000000001', sync: 'cccccccc-0000-4000-8000-000000000002',
  home: 'cccccccc-0000-4000-8000-000000000003', waitingElsewhere: 'cccccccc-0000-4000-8000-000000000004',
  notOurs: 'cccccccc-0000-4000-8000-000000000005', done: 'cccccccc-0000-4000-8000-000000000006',
  duty: 'cccccccc-0000-4000-8000-000000000007'
};
const REQ_STATUSES = [{ name: 'not started', type: 'open' }, { name: 'in progress', type: 'active' }, { name: 'in review', type: 'done' }, { name: 'completed', type: 'closed' }];
const TASK_STATUSES = [{ name: 'to do', type: 'open' }, { name: 'in progress', type: 'active' }, { name: 'waiting', type: 'active' }, { name: 'in review', type: 'done' }, { name: 'done', type: 'closed' }];

const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
function item(id, project, title, extra = {}) {
  return {
    id, project_id: project, parent_id: null, title, body: '', status: 'not started', status_type: 'open', closed: false, priority: null,
    due_at: null, due_has_time: false, tags: [], fields: {}, sort: 0, completed_at: null, source: 'native', clickup_id: null,
    archived: false, created_at: iso(now - 864e5), updated_at: iso(now - 3600e3), ...extra
  };
}
const project = (id, name, kind, statuses) => ({ id, space_id: SPACE, name, kind, statuses, description: '', fields: [], clickup_list_id: null, sort: 0, archived: false });

function world({ places = true, rpc = {} } = {}) {
  const b = fakeBackend({
    sqlPath: SQL,
    rpc,
    clickup: fakeClickUp({ tasks: [], lists: [] }),
    seed: {
      'core.work_spaces': [{ id: SPACE, slug: 'super-admin', name: 'Super Admin', private: true, sort: 0 }],
      'core.work_projects': [
        project(PR.requests, 'Digital Team · Requests', 'requests', REQ_STATUSES),
        project(PR.sync, 'Digital Team · Daily Sync', 'requests', REQ_STATUSES),
        project(PR.reports, 'Digital Team · Reports', 'requests', REQ_STATUSES),
        project(PR.cleanup, 'Digital Team · Clean-up Projects', 'tasks', TASK_STATUSES),
        project(PR.cos, 'Staff · Rowan (COS)', 'tasks', TASK_STATUSES),
        project(PR.other, 'Some JTG project', 'tasks', TASK_STATUSES)
      ],
      'core.office_places': places ? [
        { key: 'requests', project_id: PR.requests }, { key: 'daily-sync', project_id: PR.sync },
        { key: 'reports', project_id: PR.reports }, { key: 'cleanup', project_id: PR.cleanup }, { key: 'home:cos', project_id: PR.cos }
      ] : [],
      'core.work_items': [
        item(IT.req, PR.requests, 'COS · Book the venue', { tags: ['waiting-on-mk'], fields: { office_bot: 'cos', office_route: 'request' } }),
        item(IT.sync, PR.sync, 'Midday sweep · Sat Dec 12', { tags: ['sync'] }),
        item(IT.home, PR.cos, 'COS · Weekly scorecard', { status: 'to do', due_at: iso(now + 2 * 864e5) }),
        item(IT.waitingElsewhere, PR.other, 'Sign the JTG brief', { status: 'to do', tags: ['waiting-on-mk'], fields: { office_bot: 'tech' } }),
        item(IT.notOurs, PR.other, 'Someone else’s task', { status: 'to do' }),
        item(IT.done, PR.requests, 'COS · Old ask', { status: 'completed', status_type: 'closed', closed: true, tags: ['waiting-on-mk'] })
      ],
      'core.lists': [{ id: 'dddddddd-0000-4000-8000-000000000001', clickup_list_id: '1600400000011903', name: 'Requests', kind: 'office_requests', active: true, statuses: [] }],
      'core.tasks': [
        { id: 'eeeeeeee-0000-4000-8000-000000000001', clickup_id: 'cu1', list_id: 'dddddddd-0000-4000-8000-000000000001', name: 'THEO · Still in ClickUp', status: 'to do', closed: false, gone: false, archived: false, tags: ['waiting-on-mk'], url: 'https://app.clickup.com/t/cu1', assignees: [] }
      ]
    }
  });
  install(b, { CLICKUP_API_TOKEN: 'pk_test', OFFICE_CORE_KEY: KEY, SITE_URL: 'https://manager.test', CORE_CLICKUP_PACE_MS: '0' });
  return b;
}
const office = async () => (await import('../api/core-office.js')).default;
let H;
const post = async (body) => { const res = await call(H, '/api/core-office', door({ actor: 'MK', ...body })); return { status: res.status, body: await res.json() }; };

test('team, on MKC Core: the Digital Team projects under the office\'s list names, the homes and waiting[]', async () => {
  const b = world();
  H = await office();
  const calls = b.clickup.edits.length;
  const { status, body } = await post({ op: 'team', system: 'core' });
  assert.equal(status, 200);
  assert.equal(body.system, 'core');
  const byId = Object.fromEntries(body.tasks.map((t) => [t.id, t]));
  assert.equal(byId[IT.req].list.name, 'Requests', 'the office finds Requests by list name, as with ClickUp');
  assert.equal(byId[IT.sync].list.name, 'Daily Sync');
  assert.equal(byId[IT.req].url, `https://manager.test/#/work/p/${PR.requests}/${IT.req}`);
  assert.equal(byId[IT.notOurs], undefined, 'only the office places');
  assert.deepEqual(body.staff.map((s) => [s.code, s.tasks.map((t) => t.id)]), [['cos', [IT.home]]]);
  assert.equal(typeof body.staff[0].tasks[0].due_date, 'string', 'dates in ms, as the office reads them');
  const waiting = body.waiting.map((w) => [w.id, w.source]).sort();
  assert.deepEqual(waiting, [[IT.req, 'core'], [IT.waitingElsewhere, 'core'], ['cu1', 'clickup']].sort(), 'open items only, from both the Work space and the ClickUp copy');
  assert.equal(b.clickup.edits.length, calls, 'nothing asked of ClickUp');
});

test('team without system:"core" still answers from the ClickUp copy, as before', async () => {
  world();
  H = await office();
  const { status, body } = await post({ op: 'team' });
  assert.equal(status, 200);
  assert.equal(body.system, undefined);
  assert.deepEqual(body.tasks.map((t) => t.id), ['cu1']);
});

test('team on MKC Core before sql/012 is set up says so instead of answering half', async () => {
  world({ places: false });
  H = await office();
  const { status, body } = await post({ op: 'team', system: 'core' });
  assert.equal(status, 503);
  assert.match(body.message, /sql\/012/);
});

test('a uuid opens a Work space item, whatever the system', async () => {
  world();
  H = await office();
  const { status, body } = await post({ op: 'task', id: IT.req });
  assert.equal(status, 200);
  assert.deepEqual(body.item.statuses, ['not started', 'in progress', 'in review', 'completed']);
  assert.equal(body.item.kind, 'requests');
  assert.equal(body.item.bot, 'cos');
  assert.equal((await post({ op: 'task', id: 'cccccccc-0000-4000-8000-0000000000ff' })).status, 404);
});

test('approved changes on a Work space item land in MKC Core only, and are read back', async () => {
  const b = world();
  H = await office();
  const calls = b.clickup.edits.length;
  let res = await post({ op: 'update', id: IT.req, change: 'status', value: 'In Progress' });
  assert.deepEqual([res.status, res.body.verified, res.body.now.status], [200, true, 'in progress']);
  res = await post({ op: 'update', id: IT.req, change: 'status', value: 'shipped' });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /not started, in progress, in review, completed/);
  res = await post({ op: 'update', id: IT.req, change: 'due_date', value: '2026-12-24' });
  assert.deepEqual([res.body.verified, res.body.now.due], [true, '2026-12-24']);
  res = await post({ op: 'update', id: IT.req, change: 'priority', value: 'high' });
  assert.deepEqual([res.body.verified, res.body.now.priority], [true, 'high']);
  res = await post({ op: 'update', id: IT.req, change: 'status', value: 'completed' });
  const row = b.db['core.work_items'].find((i) => i.id === IT.req);
  assert.equal(row.closed, true, 'a closed status closes it');
  assert.ok(row.completed_at);

  res = await post({ op: 'comment', id: IT.req, text: 'Venue booked for the 20th.' });
  assert.deepEqual([res.status, res.body.verified], [200, true]);
  const note = b.db['core.work_comments'].find((c) => c.item_id === IT.req);
  assert.deepEqual([note.author_name, note.body], ['MK', 'Venue booked for the 20th.']);

  assert.equal((await post({ op: 'update', id: IT.notOurs, change: 'status', value: 'done' })).status, 403, 'not the office\'s item');
  assert.equal((await post({ op: 'comment', id: IT.notOurs, text: 'hi' })).status, 403);
  assert.equal((await post({ op: 'update', id: IT.waitingElsewhere, change: 'status', value: 'in progress' })).status, 200, 'an item an assistant filed elsewhere is the office\'s');
  assert.equal(b.clickup.edits.length, calls, 'nothing asked of ClickUp');
  const actions = b.db['core.audit_log'].filter((a) => a.tool === 'office').map((a) => a.action);
  assert.ok(actions.includes('office.update') && actions.includes('office.comment'));
});

test('closing a repeating office duty makes the next one, past the runs already missed, once', async () => {
  const b = world();
  b.db['core.work_items'].push(item(IT.duty, PR.cos, 'EA · Morning brief', { status: 'to do', due_at: '2026-12-01T12:40:00.000Z', due_has_time: true, start_at: null, recurrence: 'weekdays',
    time_estimate_min: null, parent_id: null, tags: ['office-duty', 'waiting-on-mk'], fields: { office_bot: 'ea', office_duty: 'morning-brief' } }));
  b.db['core.work_checklist'].push({ id: 'ffffffff-0000-4000-8000-000000000001', item_id: IT.duty, body: 'Milo: meeting prep', done: true, done_by: null, done_at: null, sort: 0, created_at: iso(now) });
  H = await office();
  let res = await post({ op: 'update', id: IT.duty, change: 'status', value: 'done' });
  assert.equal(res.status, 200);
  assert.ok(res.body.next_id, 'the next one is made');
  const next = b.db['core.work_items'].find((i) => i.id === res.body.next_id);
  assert.deepEqual([next.title, next.status, next.closed, next.recurrence, next.due_has_time], ['EA · Morning brief', 'to do', false, 'weekdays', true]);
  assert.ok(Date.parse(next.due_at) > Date.now(), 'not left in the past');
  assert.equal(new Date(next.due_at).getUTCMinutes(), 40, 'same time of day');
  assert.ok(![0, 6].includes(new Date(Date.parse(next.due_at) - 5 * 3600e3).getUTCDay()), 'a weekday');
  assert.deepEqual(next.tags, ['office-duty'], 'not waiting on MK any more');
  assert.deepEqual(next.fields, { office_bot: 'ea', office_duty: 'morning-brief', repeat_of: IT.duty });
  assert.deepEqual(b.db['core.work_checklist'].filter((c) => c.item_id === next.id).map((c) => [c.body, c.done]), [['Milo: meeting prep', false]]);
  res = await post({ op: 'update', id: IT.duty, change: 'status', value: 'done' });
  assert.equal(res.body.next_id, undefined, 'closing it again makes nothing');
  assert.equal(b.db['core.work_items'].filter((i) => i.title === 'EA · Morning brief').length, 2);
});

test('create on MKC Core files the request in Digital Team · Requests', async () => {
  const b = world();
  H = await office();
  const calls = b.clickup.edits.length;
  const res = await post({ op: 'create', system: 'core', name: 'Order new cards', description: 'For the spring show.' });
  assert.equal(res.status, 200);
  const row = b.db['core.work_items'].find((i) => i.id === res.body.id);
  assert.deepEqual([row.project_id, row.status, row.title], [PR.requests, 'not started', 'Order new cards']);
  assert.equal((await post({ op: 'create', system: 'core', name: '' })).status, 400);
  assert.equal(b.clickup.edits.length, calls, 'nothing asked of ClickUp');
});

/* sql/025: the activity feed, the Needs you inbox and MK's answers. */
const C = {
  ask: 'aaaaaaaa-0000-4000-8000-0000000000a1', appr: 'aaaaaaaa-0000-4000-8000-0000000000a2', fyi: 'aaaaaaaa-0000-4000-8000-0000000000a3',
  done: 'aaaaaaaa-0000-4000-8000-0000000000a4', reply: 'aaaaaaaa-0000-4000-8000-0000000000a5', plain: 'aaaaaaaa-0000-4000-8000-0000000000a6',
  full: 'aaaaaaaa-0000-4000-8000-0000000000a7'
};
function comment(id, itemId, extra = {}) {
  return {
    id, item_id: itemId, author_person_id: null, author_name: 'TECH (AI assistant)', body: extra.headline || 'A note', is_log: false,
    created_at: iso(now - 3600e3), kind: null, bot: null, headline: null, bullets: null, about: null, deadline: null, state: null,
    parent_id: null, answer: null, answered_by: null, answered_at: null, answer_source: null, acted_at: null, ...extra
  };
}
function feedWorld(opts) {
  const b = world(opts);
  b.db['core.work_comments'].push(
    comment(C.ask, IT.home, { kind: 'question', bot: 'cos', headline: 'Acme Bakery: renew the SSL certificate?', bullets: ['Expires Fri Dec 18'], about: 'Acme Bakery', deadline: iso(now + 2 * 864e5), state: 'open', created_at: iso(now - 600e3) }),
    comment(C.appr, IT.home, { kind: 'approval', bot: 'cos', headline: 'Zed Co: turn on daily backups', state: 'open', created_at: iso(now - 1200e3) }),
    comment(C.fyi, IT.home, { kind: 'fyi', bot: 'cos', headline: 'Vercel: all 6 projects deployed', created_at: iso(now - 1800e3) }),
    comment(C.done, IT.home, { kind: 'question', bot: 'cos', headline: 'Jovel: call Thursday at 2 PM?', state: 'answered', answer: 'Yes, Thursday works', answered_by: 'MK', answered_at: iso(now - 300e3), answer_source: 'duet', created_at: iso(now - 7200e3) }),
    comment(C.reply, IT.home, { kind: 'answer', bot: 'cos', author_name: 'MK', body: 'Yes, Thursday works', parent_id: C.done, state: 'answered', created_at: iso(now - 300e3) }),
    comment(C.plain, IT.home, { body: 'An older note, before the feed.', created_at: iso(now - 9000e3) }),
    comment(C.full, IT.home, { kind: 'update', bot: 'cos', headline: 'Full text from COS', bullets: [], body: '# Scorecard\n\n- Runs: 12\n- Missed: 0', created_at: iso(now - 8000e3) })
  );
  return b;
}

test('needs: open questions and approvals, then items still marked waiting on MK, urgent first', async () => {
  feedWorld();
  H = await office();
  const { status, body } = await post({ op: 'needs' });
  assert.equal(status, 200);
  assert.equal(body.ready, true);
  const ids = body.items.map((i) => i.id);
  assert.equal(ids[0], C.ask, 'a deadline within 72 hours puts it first');
  assert.ok(ids.includes(C.appr) && ids.includes(IT.req) && ids.includes(IT.waitingElsewhere));
  assert.ok(!ids.includes(C.fyi) && !ids.includes(C.done) && !ids.includes(IT.done), 'not fyi, not answered, not closed');
  const ask = body.items[0];
  assert.deepEqual([ask.kind, ask.bot, ask.item, ask.about, ask.urgent, ask.source], ['question', 'cos', 'COS · Weekly scorecard', 'Acme Bakery', true, 'comment']);
  assert.deepEqual(ask.bullets, ['Expires Fri Dec 18']);
  assert.equal(ask.url, `https://manager.test/#/work/p/${PR.cos}/${IT.home}`);
  assert.equal(body.items.find((i) => i.id === IT.req).kind, 'waiting');
  assert.ok(body.items.every((i) => Array.isArray(i.options)), 'every item says its choices, or none');
});

test('needs: a question brings its choices to tap, at most 6, and the feed says them too', async () => {
  const w = feedWorld();
  const row = w.db['core.work_comments'].find((c) => c.id === C.ask);
  row.options = ['Renew it', ' Let it lapse ', '', 'c', 'd', 'e', 'f', 'g'];
  H = await office();
  const { body } = await post({ op: 'needs' });
  assert.deepEqual(body.items.find((i) => i.id === C.ask).options, ['Renew it', 'Let it lapse', 'c', 'd', 'e', 'f']);
  assert.deepEqual(body.items.find((i) => i.id === C.appr).options, []);
  const item = (await post({ op: 'task', id: IT.home })).body.item;
  assert.equal(item.feed.find((c) => c.id === C.ask).options[0], 'Renew it');
});

test('task: the activity feed, newest first, with each answer folded into its question', async () => {
  feedWorld();
  H = await office();
  const { body } = await post({ op: 'task', id: IT.home });
  const feed = body.item.feed;
  assert.deepEqual(feed.map((c) => c.id), [C.ask, C.appr, C.fyi, C.done, C.full, C.plain], 'newest first; the answer is not its own entry');
  const done = feed.find((c) => c.id === C.done);
  assert.deepEqual([done.state, done.answer, done.answered_by, done.source], ['answered', 'Yes, Thursday works', 'MK', 'duet']);
  assert.equal(feed[0].text, '', 'headline and bullets say it all');
  assert.equal(feed.find((c) => c.id === C.plain).text, 'An older note, before the feed.');
  assert.match(feed.find((c) => c.id === C.full).text, /Runs: 12/, 'long text kept where it says more');
  assert.equal(body.item.comments.length, 7, 'the older comments list still there for older readers');
  assert.deepEqual([body.item.duty, body.item.run_missed, body.item.owner], [false, false, null]);
});

test('answer: MK\'s answer goes to core.office_answer with source office; refusals come back in plain words', async () => {
  const seen = [];
  const rpc = {
    'core.office_answer': (args) => {
      seen.push(args);
      if (args.p_id === IT.home) throw new Error('office: that item has 2 open questions; answer each by its own id (core.office_inbox_sync)');
      if (args.p_id === C.done) return { ok: false, already: true, id: C.done, state: 'answered', source: 'duet' };
      return { ok: true, id: args.p_id, item_id: IT.home, bot: 'cos', state: args.p_action === 'approve' ? 'approved' : 'answered', source: 'office' };
    }
  };
  feedWorld({ rpc });
  H = await office();
  let res = await post({ op: 'answer', id: C.ask, action: 'answer', text: '  Yes, renew it  ' });
  assert.deepEqual([res.status, res.body.done, res.body.state], [200, true, 'answered']);
  assert.deepEqual(seen[0], { p_id: C.ask, p_answer: 'Yes, renew it', p_source: 'office', p_action: 'answer' });
  res = await post({ op: 'answer', id: C.appr, action: 'approve' });
  assert.deepEqual([res.body.done, res.body.state, seen[1].p_answer], [true, 'approved', null]);
  res = await post({ op: 'answer', id: C.done, action: 'answer', text: 'Again' });
  assert.deepEqual([res.status, res.body.done, res.body.already, res.body.source], [200, false, true, 'duet'], 'answered in Duet already');
  res = await post({ op: 'answer', id: IT.home, action: 'resolve' });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /^that item has 2 open questions/);
  const calls = seen.length;
  assert.equal((await post({ op: 'answer', id: C.ask, action: 'answer', text: '   ' })).status, 400, 'an empty answer never reaches Core');
  assert.equal((await post({ op: 'answer', id: C.ask, action: 'shout' })).status, 400);
  assert.equal((await post({ op: 'answer', id: 'cu1', action: 'skip' })).status, 400, 'not a Core id');
  assert.equal(seen.length, calls);
});

test('team, on MKC Core: a duty item the run closed is left out; one 2 hours late shows as a missed run', async () => {
  const b = world();
  b.db['core.work_items'].push(
    item('cccccccc-0000-4000-8000-0000000000d1', PR.cos, 'EA · Midday sweep', { status: 'done', status_type: 'closed', closed: true, fields: { office_bot: 'ea', office_duty: 'midday-sweep' } }),
    item('cccccccc-0000-4000-8000-0000000000d2', PR.cos, 'EA · Morning brief', { status: 'to do', due_at: iso(now - 3 * 3600e3), fields: { office_bot: 'ea', office_duty: 'morning-brief' } }),
    item('cccccccc-0000-4000-8000-0000000000d3', PR.cos, 'EA · Evening wrap', { status: 'to do', due_at: iso(now - 3600e3), fields: { office_bot: 'ea', office_duty: 'evening-wrap' } })
  );
  H = await office();
  const { body } = await post({ op: 'team', system: 'core' });
  const home = body.staff.find((s) => s.code === 'cos').tasks;
  const byId = Object.fromEntries(home.map((t) => [t.id, t]));
  assert.equal(byId['cccccccc-0000-4000-8000-0000000000d1'], undefined, 'closed duty hidden');
  assert.deepEqual([byId['cccccccc-0000-4000-8000-0000000000d2'].duty, byId['cccccccc-0000-4000-8000-0000000000d2'].run_missed], [true, true]);
  assert.deepEqual([byId['cccccccc-0000-4000-8000-0000000000d3'].duty, byId['cccccccc-0000-4000-8000-0000000000d3'].run_missed], [true, false], 'an hour late is not missed yet');
  assert.equal(byId[IT.home].duty, false);
});
