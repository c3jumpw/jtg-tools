/* My Work (lib/mywork.js) and Work's folders and spaces (lib/work-folders.js)
 * through api/work.js, against the fake PostgREST, which reads the real
 * tables from the migrations (sql/014 included). All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { nyToday, LINEUP_MAX } = await import('../lib/mywork.js');
const { slugFor } = await import('../lib/work-folders.js');
const { forgetReady } = await import('../lib/outbox.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'b1b1b1b1-0000-4000-8000-000000000001', mgr: 'b1b1b1b1-0000-4000-8000-000000000002', am: 'b1b1b1b1-0000-4000-8000-000000000003' };
const S = { sa: 'c1c1c1c1-0000-4000-8000-000000000001', jtg: 'c1c1c1c1-0000-4000-8000-000000000002' };
const PR = { sa: 'd1d1d1d1-0000-4000-8000-000000000001', jtg: 'd1d1d1d1-0000-4000-8000-000000000002', ideas: 'd1d1d1d1-0000-4000-8000-000000000003', desk: 'd1d1d1d1-0000-4000-8000-000000000004' };
const L = { crm: 'e1e1e1e1-0000-4000-8000-000000000001', home: 'e1e1e1e1-0000-4000-8000-000000000002', run: 'e1e1e1e1-0000-4000-8000-000000000003', sync: 'e1e1e1e1-0000-4000-8000-000000000004' };
const T = { crm1: 'f1f1f1f1-0000-4000-8000-000000000001', home1: 'f1f1f1f1-0000-4000-8000-000000000002', run1: 'f1f1f1f1-0000-4000-8000-000000000003', sync1: 'f1f1f1f1-0000-4000-8000-000000000004', home2: 'f1f1f1f1-0000-4000-8000-000000000005' };
const I = (n) => `a1a1a1a1-0000-4000-8000-${String(n).padStart(12, '0')}`;
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const post = (who, body) => ({ method: 'POST', cookie: as(who), body });
const TODAY = nyToday();
const dayAt = (n) => new Date(Date.parse(`${TODAY}T12:00:00Z`) + n * 864e5).toISOString();
const tasks = [{ name: 'to do', type: 'open', color: '#87909e' }, { name: 'in progress', type: 'active', color: '#5f55ee' }, { name: 'done', type: 'closed', color: '#008844' }];
const crmStatuses = [{ name: 'to do', type: 'open' }, { name: 'completed/approved', type: 'closed' }];

function world() {
  const space = (id, slug, name, priv, sort) => ({ id, slug, name, team_id: null, private: priv, sort, archived: false });
  const proj = (id, space_id, name, kind) => ({ id, space_id, name, kind, statuses: tasks, description: '', fields: [], clickup_list_id: null, sort: 0, archived: false });
  const item = (n, project_id, title, extra = {}) => ({ id: I(n), project_id, parent_id: null, title, body: '', status: 'to do', status_type: 'open', closed: false, priority: null, due_at: null, due_has_time: false, start_at: null, tags: [], fields: {}, recurrence: null, sort: n, source: 'native', clickup_id: null, archived: false, created_by: P.boss, completed_at: null, ...extra });
  const b = fakeBackend({
    sqlPath: SQL,
    seed: {
      'core.people': [
        { id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true },
        { id: P.mgr, email: 'mgr@mkc.test', full_name: 'Morgan Manager', active: true },
        { id: P.am, email: 'am@mkc.test', full_name: 'Avery Account', active: true }
      ],
      'core.tool_access': [{ person_id: P.mgr, tool: 'frontrow', role: 'manager' }, { person_id: P.am, tool: 'frontrow', role: 'account_manager' }],
      'core.sessions': ['boss', 'mgr', 'am'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: future() })),
      'core.work_spaces': [space(S.sa, 'super-admin', 'Super Admin', true, 0), space(S.jtg, 'jtg', 'JTG', false, 1)],
      'core.work_projects': [proj(PR.sa, S.sa, 'Projects & Tasks', 'tasks'), proj(PR.jtg, S.jtg, 'Admin Tasks', 'tasks'), proj(PR.ideas, S.jtg, 'Lightbulb', 'ideas'), proj(PR.desk, S.sa, 'Staff · Rowan (COS)', 'tasks')],
      'core.office_places': [{ key: 'home:cos', project_id: PR.desk }],
      'core.work_items': [
        item(1, PR.sa, 'Recruit technical assistants', { priority: 'urgent', due_at: dayAt(-3) }),
        item(2, PR.sa, 'Cancel the trial', { due_at: dayAt(7) }),
        item(3, PR.jtg, 'Fix confirmation emails', { priority: 'high' }),
        item(4, PR.ideas, 'A podcast for clients'),
        item(5, PR.jtg, 'Weekly review', { recurrence: 'weekly', due_at: dayAt(0) }),
        item(6, PR.jtg, 'Brief the designer'),
        item(7, PR.jtg, 'Shipped last week', { closed: true, status: 'done', status_type: 'closed', completed_at: dayAt(-2) })
      ],
      'core.work_assignees': [1, 2, 3, 4, 5, 7].map((n) => ({ item_id: I(n), person_id: P.boss })).concat([{ item_id: I(6), person_id: P.mgr }]),
      'core.lists': [
        { id: L.crm, clickup_list_id: '901714539764', name: 'Master CRM Tasks', kind: 'crm_tasks', active: true, statuses: crmStatuses },
        { id: L.home, clickup_list_id: '1600400000012088', name: 'Staff · Rowan (COS)', kind: 'staff_home', staff_code: 'cos', active: true, statuses: [] },
        { id: L.run, clickup_list_id: '1600400000011900', name: 'Run Log', kind: 'office_run_log', active: true, statuses: [] },
        { id: L.sync, clickup_list_id: '1600400000011899', name: 'Daily Sync', kind: 'office_daily_sync', active: true, statuses: [] }
      ],
      'core.tasks': [
        { id: T.crm1, clickup_id: 'crm1', list_id: L.crm, name: 'Follow up with Kim', status: 'to do', status_type: 'open', closed: false, gone: false, archived: false, priority: null, due_at: dayAt(-150), assignee_ids: [P.boss], tags: [], custom_fields: [] },
        { id: T.home1, clickup_id: 'home1', list_id: L.home, name: 'Chase · Morning brief', status: 'in progress', status_type: 'custom', closed: false, gone: false, archived: false, due_at: dayAt(-3), assignee_ids: [P.boss], tags: ['waiting-on-mk'] },
        { id: T.home2, clickup_id: 'home2', list_id: L.home, name: 'Draft the scorecard', status: 'to do', status_type: 'open', closed: false, gone: false, archived: false, due_at: dayAt(2), assignee_ids: [], tags: [] },
        { id: T.run1, clickup_id: 'run1', list_id: L.run, name: 'COS · sweep · checked A · 5 waiting · ok', status: 'complete', closed: true, gone: false, archived: false, clickup_created_at: dayAt(-1), tags: [] },
        { id: T.sync1, clickup_id: 'sync1', list_id: L.sync, name: 'Morning brief · today', status: 'not started', closed: false, gone: false, archived: false, due_at: dayAt(0), assignee_ids: [P.boss], tags: [] }
      ]
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: '', SITE_URL: 'https://manager.test', GEMINI_API_KEY: '' });
  forgetReady();
  return b;
}
const work = async () => (await import('../api/work.js')).default;
const get = async (api, who, view) => { const r = await call(api, `/api/work?view=${view}`, { cookie: as(who) }); return { status: r.status, body: await r.json() }; };
const send = async (api, who, body) => { const r = await call(api, '/api/work', post(who, body)); return { status: r.status, body: await r.json() }; };

test('the office panel adds the Work desk to ClickUp’s copy, so it stays right once the office files in MKC Core', async () => {
  const b = world();
  const DS = 'b2b2b2b2-0000-4000-8000-000000000001';
  b.db['core.work_projects'].push({ id: DS, space_id: S.sa, name: 'Daily Sync', kind: 'tasks', statuses: tasks, description: '', fields: [], clickup_list_id: null, sort: 0, archived: false });
  b.db['core.office_places'].push({ key: 'daily-sync', project_id: DS });
  const desk = (n, project_id, title, extra) => ({ id: I(n), project_id, parent_id: null, title, body: '', status: 'to do', status_type: 'open', closed: false, priority: null, due_at: null, due_has_time: false, start_at: null, tags: [], fields: { office_bot: 'cos' }, recurrence: null, sort: n, source: 'native', clickup_id: null, archived: false, created_by: null, completed_at: null, created_at: dayAt(-5), ...extra });
  b.db['core.work_items'].push(
    desk(20, PR.desk, 'Write the Friday scorecard', { due_at: dayAt(-2), created_at: dayAt(0) }),
    desk(21, PR.desk, 'Filed and finished', { closed: true, status: 'done', status_type: 'closed' }),
    desk(22, DS, 'Evening wrap · today', { due_at: dayAt(0) })
  );
  const { body } = await get(await work(), 'boss', 'today');
  const rowan = body.team.find((t) => t.code === 'COS');
  assert.deepEqual([rowan.name, rowan.open, rowan.overdue], ['Rowan', 3, 2], 'the ClickUp home list and the desk’s home project add up');
  assert.equal(rowan.last_run, dayAt(0), 'the latest report: the Run Log copy or the desk, whichever is newer');
  assert.deepEqual(body.daily.map((d) => d.name), ['Morning brief · today', 'Evening wrap · today']);
  assert.match(body.daily[1].url, /#\/work\/p\//, 'a desk entry opens in Work');
});

test('an office item carried onto the desk (sql/016) counts once, as the desk’s', async () => {
  const b = world();
  let { body } = await get(await work(), 'boss', 'today');
  const before = { open: body.team.find((t) => t.code === 'COS').open, waiting: body.waiting.count };
  b.db['core.work_items'].push({ id: I(30), project_id: PR.desk, parent_id: null, title: 'Chase · Morning brief', body: 'Carried over from ClickUp.', status: 'in progress', status_type: 'active', closed: false, priority: null, due_at: dayAt(-3), due_has_time: false, start_at: null, tags: ['waiting-on-mk'], fields: { office_bot: 'cos' }, recurrence: null, sort: 0, source: 'clickup', clickup_id: 'home1', archived: false, created_by: null, completed_at: null, created_at: dayAt(-3) });
  ({ body } = await get(await work(), 'boss', 'today'));
  assert.equal(body.team.find((t) => t.code === 'COS').open, before.open, 'the copy and the desk item are one item');
  assert.equal(body.waiting.count, before.waiting, 'and it waits on MK once');
  assert.equal(body.waiting.items.filter((i) => i.name === 'Chase · Morning brief').length, 1);
});

test('slugs for new spaces', () => {
  assert.equal(slugFor('Mambay Co'), 'mambay-co');
  assert.equal(slugFor('  Fortune 5 Agency!  '), 'fortune-5-agency');
  assert.equal(slugFor('É'), '');
});

test('today: the feed with due days and kinds, and for super admins the decisions, the team and the Daily Sync', async () => {
  world();
  const api = await work();
  const { status, body } = await get(api, 'boss', 'today');
  assert.equal(status, 200);
  assert.equal(body.day, TODAY);
  assert.deepEqual(body.ready, { lineup: true, someday: true, folders: true });
  const byTitle = (t) => body.items.find((i) => i.title === t);
  assert.equal(byTitle('Recruit technical assistants').due_day, dayAt(-3).slice(0, 10));
  assert.equal(byTitle('A podcast for clients').kind, 'ideas', 'the client keeps Lightbulbs out of My Work by kind');
  assert.equal(byTitle('Weekly review').recurrence, 'weekly');
  const crm = byTitle('Follow up with Kim');
  assert.deepEqual([crm.source, crm.clickup_id, crm.change], ['crm', 'crm1', 'due']);
  assert.equal(byTitle('Chase · Morning brief').source, 'office');
  assert.ok(!body.items.some((i) => i.title === 'Shipped last week'), 'closed items stay out');
  assert.equal(body.waiting.count, 1);
  assert.equal(body.waiting.items[0].name, 'Chase · Morning brief');
  assert.deepEqual(body.team.map((t) => [t.name, t.code, t.open, t.overdue, Boolean(t.last_run)]), [['Rowan', 'COS', 2, 1, true]]);
  assert.deepEqual(body.daily.map((d) => d.name), ['Morning brief · today']);

  const mgr = await get(api, 'mgr', 'today');
  assert.equal(mgr.body.waiting, undefined, 'decisions and the team are for super admins');
  assert.equal(mgr.body.team, undefined);
  assert.deepEqual(mgr.body.items.map((i) => i.title), ['Brief the designer']);
});

test('the lineup: up to five for today, Work and CRM, resolved with titles; account managers keep to Work', async () => {
  const b = world();
  const api = await work();
  let r = await send(api, 'boss', { op: 'lineup', action: 'add', ref_id: I(1), source: 'work' });
  assert.equal(r.status, 200);
  r = await send(api, 'boss', { op: 'lineup', action: 'add', ref_id: T.crm1, source: 'crm' });
  assert.deepEqual(r.body.lineup.map((x) => [x.title, x.source, x.where]), [['Recruit technical assistants', 'work', 'Super Admin › Projects & Tasks'], ['Follow up with Kim', 'crm', 'Master CRM Tasks']]);
  assert.deepEqual(r.body.lineup[1].record, { key: 'crm-tasks', id: 'crm1' });
  await send(api, 'boss', { op: 'lineup', action: 'add', ref_id: I(1), source: 'work' });
  assert.equal(b.db['core.work_lineup'].length, 2, 'adding twice keeps one');
  for (const n of [2, 3, 5]) await send(api, 'boss', { op: 'lineup', action: 'add', ref_id: I(n), source: 'work' });
  r = await send(api, 'boss', { op: 'lineup', action: 'add', ref_id: I(4), source: 'work' });
  assert.equal(r.status, 409);
  assert.match(r.body.error, new RegExp(`already has ${LINEUP_MAX}`));

  r = await send(api, 'boss', { op: 'lineup', action: 'order', ids: [T.crm1, I(5), I(1)] });
  assert.deepEqual(r.body.lineup.slice(0, 3).map((x) => x.ref_id), [T.crm1, I(5), I(1)]);
  r = await send(api, 'boss', { op: 'lineup', action: 'remove', ref_id: I(2) });
  assert.equal(r.body.lineup.length, 4);
  // Closing an item keeps it in the lineup, shown as done.
  await send(api, 'boss', { op: 'complete', id: I(1) });
  const day = await get(api, 'boss', 'today');
  assert.equal(day.body.lineup.find((x) => x.ref_id === I(1)).closed, true);
  assert.ok(b.db['core.work_lineup'].every((x) => x.day === TODAY && x.person_id === P.boss));

  r = await send(api, 'am', { op: 'lineup', action: 'add', ref_id: T.crm1, source: 'crm' });
  assert.equal(r.status, 403);
  r = await send(api, 'mgr', { op: 'lineup', action: 'add', ref_id: I(1), source: 'work' });
  assert.equal(r.status, 404, 'only items you can see');
});

test('someday, complete, done and delegated', async () => {
  const b = world();
  const api = await work();
  let r = await send(api, 'boss', { op: 'someday', id: I(3), on: true });
  assert.equal(r.status, 200);
  let feed = (await get(api, 'boss', 'today')).body.items;
  assert.equal(feed.find((i) => i.id === I(3)).someday, true);
  await send(api, 'boss', { op: 'someday', id: I(3), on: false });
  feed = (await get(api, 'boss', 'today')).body.items;
  assert.equal(feed.find((i) => i.id === I(3)).someday, false);

  r = await send(api, 'boss', { op: 'complete', id: I(5) });
  assert.equal(r.status, 200);
  const closed = b.db['core.work_items'].find((i) => i.id === I(5));
  assert.deepEqual([closed.status, closed.closed], ['done', true]);
  assert.ok(r.body.item.next_id, 'a repeating item makes its next one');

  const done = (await get(api, 'boss', 'done')).body.items;
  assert.deepEqual(done.map((i) => i.title).sort(), ['Shipped last week', 'Weekly review']);
  const del = (await get(api, 'boss', 'delegated')).body.items;
  assert.deepEqual(del.map((i) => [i.title, i.assignees]), [['Brief the designer', ['Morgan Manager']]]);
  assert.deepEqual((await get(api, 'mgr', 'delegated')).body.items, []);
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'someday'));
});

test('reschedule: Work items and CRM tasks in one go, each on its own', async () => {
  const b = world();
  const api = await work();
  const next = dayAt(7).slice(0, 10);
  const r = await send(api, 'boss', { op: 'reschedule', moves: [
    { source: 'work', id: I(1), due: next },
    { source: 'crm', id: 'crm1', change: 'due', due: next },
    { source: 'work', id: I(2), due: 'next friday' },
    { source: 'work', id: I(6), due: next }
  ] });
  assert.equal(r.status, 200);
  assert.equal(r.body.moved, 3);
  assert.deepEqual(r.body.results.map((x) => x.ok), [true, true, false, true]);
  assert.equal(b.db['core.work_items'].find((i) => i.id === I(1)).due_at.slice(0, 10), next);
  const crm = b.db['core.tasks'].find((t) => t.id === T.crm1);
  assert.equal(String(crm.due_at).slice(0, 10), next, 'saved in Core first, through Sales');
  assert.ok(b.db['core.outbox'].some((o) => o.change === 'due'), 'and queued for ClickUp');
  assert.match(r.body.results[2].error, /YYYY-MM-DD/);
  assert.equal((await send(api, 'am', { op: 'reschedule', moves: [{ source: 'crm', id: 'crm1', change: 'due', due: next }] })).body.moved, 0);
  assert.equal((await send(api, 'boss', { op: 'reschedule', moves: [] })).status, 400);
});

test('folders and spaces: make them, file lists, archive only empty folders', async () => {
  const b = world();
  const api = await work();
  assert.equal((await send(api, 'am', { op: 'folder', space: S.jtg, name: 'Clients' })).status, 403);
  let r = await send(api, 'mgr', { op: 'folder', space: S.jtg, name: 'Clients' });
  assert.equal(r.status, 200);
  const folder = r.body.folder;
  assert.equal((await send(api, 'mgr', { op: 'folder', space: S.jtg, name: 'clients' })).status, 400, 'no two folders of the same name');
  assert.equal((await send(api, 'mgr', { op: 'folder', space: S.sa, name: 'Private' })).status, 404, 'managers don’t see the private space');

  r = await send(api, 'mgr', { op: 'project_folder', project: PR.jtg, folder: folder.id });
  assert.equal(r.status, 200);
  const jtg = (await get(api, 'mgr', 'spaces')).body.spaces.find((s) => s.id === S.jtg);
  assert.deepEqual(jtg.folders.map((f) => f.name), ['Clients']);
  assert.equal(jtg.projects.find((p) => p.id === PR.jtg).folder_id, folder.id);
  assert.equal((await send(api, 'boss', { op: 'project_folder', project: PR.sa, folder: folder.id })).status, 400, 'a folder of the same space only');

  r = await send(api, 'mgr', { op: 'folder', id: folder.id, archived: true });
  assert.equal(r.status, 409);
  await send(api, 'mgr', { op: 'project_folder', project: PR.jtg, folder: null });
  r = await send(api, 'mgr', { op: 'folder', id: folder.id, name: 'Client work' });
  assert.equal(r.body.folder.name, 'Client work');
  r = await send(api, 'mgr', { op: 'folder', id: folder.id, archived: true });
  assert.equal(r.status, 200);
  assert.deepEqual((await get(api, 'mgr', 'spaces')).body.spaces.find((s) => s.id === S.jtg).folders, []);

  assert.equal((await send(api, 'mgr', { op: 'space', name: 'Barboost' })).status, 403, 'super admins add spaces');
  r = await send(api, 'boss', { op: 'space', name: 'JTG' });
  assert.equal(r.body.space.slug, 'jtg-2', 'slugs stay unique');
  r = await send(api, 'boss', { op: 'space', name: 'Personal', private: true });
  assert.equal(r.body.space.private, true);
  const spaces = (await get(api, 'mgr', 'spaces')).body.spaces.map((s) => s.name);
  assert.ok(spaces.includes('JTG') && !spaces.includes('Personal'));
  const actions = b.db['core.audit_log'].filter((a) => a.tool === 'work').map((a) => a.action);
  for (const want of ['folder_create', 'project_folder', 'folder_rename', 'folder_archive', 'space_create']) assert.ok(actions.includes(want), want);
});

test('before migration 014: My Work and the sidebar work; the lineup, Someday and folders say why they wait', async () => {
  const b = world();
  delete b.schema['core.work_lineup'];
  delete b.schema['core.work_folders'];
  b.schema['core.work_items'] = b.schema['core.work_items'].filter((c) => c !== 'someday_at');
  b.schema['core.work_projects'] = b.schema['core.work_projects'].filter((c) => c !== 'folder_id');
  const api = await work();
  const t = await get(api, 'boss', 'today');
  assert.equal(t.status, 200);
  assert.deepEqual(t.body.ready, { lineup: false, someday: false, folders: false });
  assert.deepEqual(t.body.lineup, []);
  assert.ok(t.body.items.length > 3);
  const sp = await get(api, 'boss', 'spaces');
  assert.equal(sp.status, 200);
  assert.equal(sp.body.spaces[0].folders, null);
  for (const body of [{ op: 'lineup', action: 'add', ref_id: I(1), source: 'work' }, { op: 'someday', id: I(3), on: true }, { op: 'folder', space: S.jtg, name: 'Clients' }]) {
    const r = await send(api, 'boss', body);
    assert.equal(r.status, 409, body.op);
    assert.match(r.body.error, /migration 014/);
  }
});

test('My Work’s days: this week, next week, and spreading a heavy day, most urgent first', async () => {
  const { addDays, thisWeek, nextMonday, spreadPlan } = await import('../js/mywork.js');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(thisWeek('2026-12-14'), '2026-12-18', 'Monday → Friday');
  assert.equal(thisWeek('2026-12-18'), '2026-12-18', 'Friday → today');
  assert.equal(thisWeek('2026-12-19'), '2026-12-25', 'a Saturday → next Friday');
  assert.equal(nextMonday('2026-12-14'), '2026-12-21');
  assert.equal(nextMonday('2026-12-20'), '2026-12-21', 'a Sunday → tomorrow');
  const items = ['low', null, 'urgent', 'high', 'normal', null, 'high', null, 'low', 'urgent'].map((priority, n) => ({ id: String(n), title: `Item ${n}`, priority }));
  const plan = spreadPlan(items, '2026-12-21');
  const perDay = plan.reduce((m, p) => ({ ...m, [p.day]: (m[p.day] || 0) + 1 }), {});
  assert.deepEqual(perDay, { '2026-12-21': 2, '2026-12-22': 2, '2026-12-23': 2, '2026-12-24': 2, '2026-12-25': 2 }, 'two a day over five weekdays');
  assert.deepEqual(plan.filter((p) => p.day === '2026-12-21').map((p) => p.item.priority), ['urgent', 'urgent']);
  assert.ok(!plan.some((p) => ['2026-12-26', '2026-12-27'].includes(p.day)), 'never on a weekend');
  assert.deepEqual([...new Set(spreadPlan(items.slice(0, 3), '2026-12-25').map((p) => p.day))], ['2026-12-25', '2026-12-28', '2026-12-29'], 'a Friday spreads into next week');
});

test('colors: lists and folders by managers, spaces by super admins, each status of a list; the sidebar and My Work get them', async () => {
  const b = world();
  const api = await work();
  assert.equal((await send(api, 'am', { op: 'color', kind: 'project', id: PR.jtg, color: '#3B82F6' })).status, 403);
  assert.equal((await send(api, 'mgr', { op: 'color', kind: 'project', id: PR.jtg, color: 'blue' })).status, 400);
  let r = await send(api, 'mgr', { op: 'color', kind: 'project', id: PR.jtg, color: '#3B82F6' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.project.color, '#3b82f6');
  assert.equal((await send(api, 'mgr', { op: 'color', kind: 'space', id: S.jtg, color: '#10b981' })).status, 403, 'spaces: super admins');
  assert.equal((await send(api, 'mgr', { op: 'color', kind: 'project', id: PR.sa, color: '#10b981' })).status, 404, 'not a space they can see');
  assert.equal((await send(api, 'boss', { op: 'color', kind: 'space', id: S.jtg, color: '#10b981' })).status, 200);
  r = await send(api, 'mgr', { op: 'status_color', project: PR.jtg, status: 'In Progress', color: '#f59e0b' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.project.statuses.find((s) => s.name === 'in progress').color, '#f59e0b');
  assert.deepEqual(r.body.project.statuses.map((s) => s.name), ['to do', 'in progress', 'done'], 'names and order kept');
  assert.equal((await send(api, 'mgr', { op: 'status_color', project: PR.jtg, status: 'nope', color: '#f59e0b' })).status, 400);
  // Back to the default.
  assert.equal((await send(api, 'mgr', { op: 'color', kind: 'project', id: PR.jtg, color: null })).body.project.color, null);
  await send(api, 'mgr', { op: 'color', kind: 'project', id: PR.jtg, color: '#3b82f6' });

  const jtg = (await get(api, 'boss', 'spaces')).body.spaces.find((s) => s.id === S.jtg);
  assert.equal(jtg.color, '#10b981');
  assert.equal(jtg.projects.find((p) => p.id === PR.jtg).color, '#3b82f6');
  const today = (await get(api, 'boss', 'today')).body.items;
  const fix = today.find((i) => i.title === 'Fix confirmation emails');
  assert.deepEqual([fix.color, fix.status_color], ['#3b82f6', '#87909e']);
  const ideas = today.find((i) => i.title === 'A podcast for clients');
  assert.equal(ideas.color, '#10b981', 'a list without a color takes its space’s');
  assert.deepEqual(b.db['core.audit_log'].filter((a) => a.tool === 'work' && /color/.test(a.action)).map((a) => a.action), ['color', 'color', 'status_color', 'color', 'color']);
});
