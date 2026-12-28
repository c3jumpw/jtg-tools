/* Big Projects and milestones (lib/work-big.js, lib/work-milestones.js, js/work-timeline.js, js/work-big.js,
 * sql/060) against the fake PostgREST. All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fakeBackend, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { standing, overall } = await import('../lib/work-milestones.js');
const { spread, months, standingText, addDays } = await import('../js/work-timeline.js');
const { copyPlan } = await import('../js/work-big.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const FILE = readFileSync(new URL('../sql/060_core_big_projects.sql', import.meta.url), 'utf8');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const id = (k, n) => `${k.repeat(8)}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P = { boss: id('b', 1), mgr: id('b', 2), am: id('b', 3) };
const S = { sa: id('c', 1), jtg: id('c', 2), own: id('c', 3) };
const L = (n) => id('d', n);
const I = (n) => id('e', n);
const ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
const ny = (off) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(Date.now() + off * 864e5));
const STATUSES = [{ name: 'to do', type: 'open' }, { name: 'tried', type: 'closed' }, { name: 'live', type: 'closed' }];
const TEST = { weeks: 3, tasks: 5, quiet_days: 21, words: ['One', 'Two'] };
const three = [{ title: 'First', due_on: ny(10) }, { title: 'Second', due_on: ny(20) }, { title: 'Third', due_on: ny(30) }];
const BIG = { on: true, big: true, goal: 'Ship it', ends_on: ny(30), starts_on: ny(-10), metrics: [], milestones: [
  { id: 's1', title: 'Labelled work', due_on: ny(-2), counts: { label: 'spring launch' } },
  { id: 's2', title: 'All live', due_on: ny(10), counts: { list: L(1), status: 'live' } },
  { id: 's3', title: 'By hand', due_on: ny(30) }] };

function world({ dashboards = { 1: BIG }, extra = [], rpc = {} } = {}) {
  const space = (sid, slug, priv, members_only = false) => ({ id: sid, slug, name: slug.toUpperCase(), team_id: null, private: priv, members_only, sort: 0, archived: false });
  const list = (n, space_id, name, more = {}) => ({ id: L(n), space_id, name, kind: 'tasks', statuses: STATUSES, fields: [], description: '', sort: n, archived: false, dashboard: dashboards[n] || null, ...more });
  const item = (n, l, status, more = {}) => { const type = STATUSES.find((s) => s.name === status).type; return { id: I(n), project_id: L(l), parent_id: null, title: `Item ${n}`, body: '', status, status_type: type, closed: type === 'closed', tags: [], fields: {}, sort: n, due_at: null, due_has_time: false, completed_at: type === 'closed' ? ago(3) : null, archived: false, created_at: ago(40), updated_at: ago(1), ...more }; };
  const b = fakeBackend({
    sqlPath: SQL, rpc: { 'core.hub_mk': () => P.boss, 'core.big_test': () => TEST, ...rpc },
    seed: {
      'core.people': [['boss', 'Bea Boss'], ['mgr', 'Morgan Manager'], ['am', 'Avery Account']].map(([k, full_name]) => ({ id: P[k], email: `${k}@mkc.test`, full_name, active: true })),
      'core.tool_access': [{ person_id: P.mgr, tool: 'frontrow', role: 'manager' }, { person_id: P.am, tool: 'frontrow', role: 'account_manager' }],
      'core.sessions': ['boss', 'mgr', 'am'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: ago(-1) })),
      'core.work_spaces': [space(S.sa, 'super-admin', true), space(S.jtg, 'jtg', false), space(S.own, 'own', true, true)],
      'core.work_space_members': [{ space_id: S.jtg, person_id: P.am }, { space_id: S.own, person_id: P.boss }],
      'core.work_projects': [list(1, S.sa, 'Bots'), list(2, S.sa, 'Other'), list(3, S.jtg, 'Shared'), list(4, S.own, 'Mine'), list(5, S.sa, 'Ideas', { kind: 'ideas' }), list(6, S.sa, 'Desk'), list(7, S.sa, 'Admin Tasks & Projects')],
      'core.office_places': [{ key: 'home:x', project_id: L(6) }],
      'core.work_items': [
        item(1, 1, 'live'), item(2, 1, 'tried'), item(3, 1, 'to do', { tags: ['waiting-on-mk'] }), item(4, 1, 'to do', { parent_id: I(1) }), item(5, 1, 'live', { archived: true }),
        item(10, 2, 'tried', { tags: ['spring launch'], completed_at: ago(1) }), item(11, 2, 'to do', { tags: ['other'] }),
        item(12, 3, 'to do', { tags: ['spring launch'] }), // another space: never counted
        ...extra.map((f) => f(item))
      ],
      'core.work_comments': [], 'core.work_links': [], 'core.work_time_entries': [], 'core.agent_activity': [], 'core.work_folders': [], 'core.work_assignees': []
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: '', SITE_URL: 'https://manager.test', GEMINI_API_KEY: '' });
  return b;
}
const work = async () => (await import('../api/work.js')).default;
const get = async (who, q) => { const r = await call(await work(), `/api/work?${q}`, { cookie: `__Host-frontrow_mgr_sid=${who}-token` }); return { status: r.status, body: await r.json() }; };
const post = async (who, body) => { const r = await call(await work(), '/api/work', { method: 'POST', cookie: `__Host-frontrow_mgr_sid=${who}-token`, body: { op: 'dashboard', ...body } }); return { status: r.status, body: await r.json() }; };
const row = (b, n) => b.db['core.work_projects'].find((p) => p.id === L(n));

test('pace: done, late when its day passed or it is clearly behind, on pace, coming up', () => {
  const m = (due_on, total, finished, done = false) => ({ due_on, total, finished, done });
  const run = (list, today) => standing(list, '2027-01-01', today).map((x) => [x.state, x.expected]);
  assert.deepEqual(run([m('2027-01-10', 10, 0)], '2027-01-01'), [['pace', undefined]], 'the first day asks for nothing');
  assert.deepEqual(run([m('2027-01-10', 10, 5)], '2027-01-06'), [['pace', undefined]]);
  assert.deepEqual(run([m('2027-01-10', 10, 4)], '2027-01-06'), [['late', 5]]);
  assert.deepEqual(run([m('2027-01-10', 10, 9)], '2027-01-10'), [['pace', undefined]], 'the day itself still counts');
  assert.deepEqual(run([m('2027-01-10', 10, 9)], '2027-01-11'), [['late', undefined]]);
  assert.deepEqual(run([m('2027-01-10', 3, 3, true), m('2027-01-20', 4, 0), m('2027-01-30', 4, 0)], '2027-01-11'), [['done', undefined], ['pace', undefined], ['next', undefined]], 'each runs from the one before it');
  assert.deepEqual(run([m('2027-01-10', 0, 0)], '2027-01-05'), [['next', undefined]], 'nothing counted: no pace is claimed');
  assert.equal(overall([], null, '2027-01-01'), null);
  assert.equal(overall([{ state: 'done' }, { state: 'done' }], '2026-12-01', '2027-01-01'), 'done');
  assert.equal(overall([{ state: 'done' }, { state: 'late' }], '2027-02-01', '2027-01-01'), 'late');
  assert.equal(overall([{ state: 'done' }, { state: 'next' }], '2026-12-31', '2027-01-01'), 'late', 'the end date passed');
  assert.equal(overall([{ state: 'pace' }, { state: 'next' }], '2027-02-01', '2027-01-01'), 'pace');
  assert.equal(overall([{ state: 'next' }], '2027-02-01', '2027-01-01'), 'next');
});

test('page: milestones count a label or a list, in the project’s own space only', async () => {
  world();
  const r = await get('boss', 'view=big');
  assert.equal(r.status, 200);
  const [p] = r.body.projects;
  assert.deepEqual(p.milestones.map((m) => [m.title, m.state, m.finished, m.total]), [['Labelled work', 'done', 1, 1], ['All live', 'pace', 1, 3], ['By hand', 'next', 0, 0]], 'the item in another space, the sub-item and the archived one are left out; only “live” counts');
  assert.ok(p.milestones[0].done_on);
  assert.equal(p.state, 'pace');
  assert.deepEqual(p.progress, { total: 3, finished: 2 });
  assert.deepEqual(p.waits.items.map((i) => i.title), ['Item 3']);
  assert.equal(p.last.title, 'Item 10', 'the newest finished thing it covers, in any of its lists');
  assert.deepEqual([r.body.used, r.body.max, r.body.mine, r.body.may_edit], [1, 5, true, true]);
});

test('page: a project shows only to those who can open it', async () => {
  world({ dashboards: { 1: BIG, 3: { ...BIG, goal: 'Shared goal', milestones: three.map((m, n) => ({ id: `s${n}`, ...m })) }, 4: { ...BIG, goal: 'Private goal' } } });
  assert.deepEqual((await get('boss', 'view=big')).body.projects.map((p) => p.name), ['Bots', 'Mine', 'Shared']);
  for (const who of ['mgr', 'am']) {
    const r = await get(who, 'view=big');
    assert.deepEqual(r.body.projects.map((p) => p.name), ['Shared']);
    assert.ok(!JSON.stringify(r.body).includes('Private goal') && !JSON.stringify(r.body).includes('Bots'));
  }
  assert.equal((await get('am', 'view=big')).body.may_edit, false);
  assert.equal((await get('am', 'view=big_pick')).status, 403);
  assert.equal((await get('am', `view=dashboard&setup=1&id=${L(3)}`)).status, 200, 'on already');
  assert.equal((await call(await work(), '/api/work?view=big', {})).status, 401);
});

test('set up: a goal, an end date, three to five milestones, five projects at most', async () => {
  const b = world({ dashboards: {} });
  const good = { project: L(2), on: true, big: true, goal: 'Ship it', ends_on: ny(40), milestones: three };
  const no = async (change, pattern, status = 400) => { const r = await post('boss', { ...good, ...change }); assert.equal(r.status, status, JSON.stringify(change)); assert.match(r.body.error, pattern); };
  await no({ goal: '' }, /goal/);
  await no({ ends_on: null }, /end date/);
  await no({ ends_on: ny(25) }, /“Third” is after the end date/);
  await no({ milestones: three.slice(1) }, /3 to 5/);
  await no({ milestones: [...three, ...three] }, /up to 5/);
  await no({ milestones: [{ title: '', due_on: ny(1) }, ...three] }, /name/);
  await no({ milestones: [{ title: 'X', due_on: '2027-02-31' }, ...three] }, /needs a day/);
  await no({ milestones: [{ title: 'X', due_on: ny(1), counts: { list: L(3) } }, ...three] }, /same space/);
  await no({ milestones: [{ title: 'X', due_on: ny(1), counts: { list: L(1), status: 'gone' } }, ...three] }, /status that list has/);
  await no({ milestones: [{ title: 'X', due_on: ny(1), counts: { label: 'a},{b' } }, ...three] }, /label/);
  await no({ milestones: [{ title: 'X', due_on: ny(1), done_on: ny(3) }, ...three] }, /hasn’t come yet/);
  assert.equal(row(b, 2).dashboard, null, 'nothing was kept');
  assert.equal((await post('am', good)).status, 403);
  const ok = await post('boss', { ...good, milestones: [three[2], { ...three[0], counts: { list: L(1), status: 'LIVE', sql: 'x' } }, three[1]] });
  assert.equal(ok.status, 200);
  assert.deepEqual(row(b, 2).dashboard.milestones, [{ id: 's1', title: 'First', due_on: ny(10), counts: { list: L(1), status: 'live' } }, { id: 's2', title: 'Second', due_on: ny(20) }, { id: 's3', title: 'Third', due_on: ny(30) }], 'soonest first, only the known fields');
  assert.equal(row(b, 2).dashboard.starts_on, ny(0));
  assert.equal(row(b, 2).dashboard.metrics.length, 4, 'and its dashboard starts with its four numbers');
  row(b, 2).dashboard.dates_draft = true;
  assert.equal((await post('boss', { project: L(2), goal: 'New words' })).status, 200);
  assert.equal(row(b, 2).dashboard.dates_draft, true);
  assert.equal((await post('boss', { project: L(2), milestones: three })).status, 200);
  assert.equal(row(b, 2).dashboard.dates_draft, false, 'saving the dates makes them settled');
  for (const n of [1, 3, 4, 5]) row(b, n).dashboard = BIG;
  await (async () => { const r = await post('boss', { ...good, project: L(6) }); assert.equal(r.status, 409); assert.match(r.body.error, /holds 5/); })();
  assert.equal((await post('boss', { ...good })).status, 200, 'one that is on it can still be changed');
});

test('settings: what is kept is made safe, and an older dashboard is as it was', async () => {
  const b = world({ dashboards: { 1: { on: true, goal: 'Old', ends_on: null, metrics: [] }, 2: { ...BIG, milestones: ['x', null, { title: 'No day' }, { title: 'Gone list', due_on: ny(5), counts: { list: L(3) } }] } } });
  const old = await get('boss', `view=dashboard&id=${L(1)}`);
  assert.equal(old.body.timeline, null);
  assert.deepEqual(old.body.settings.milestones, []);
  const odd = await get('boss', `view=dashboard&id=${L(2)}`);
  assert.deepEqual(odd.body.timeline.milestones.map((m) => [m.title, m.total, m.state]), [['Gone list', 0, 'next']], 'a list outside the space is never counted');
  assert.equal((await get('mgr', `view=dashboard&setup=1&id=${L(3)}`)).body.settings.on, false, 'setup reads one that is off');
  assert.equal((await get('am', `view=dashboard&setup=1&id=${L(3)}`)).status, 404, 'only for whoever may set it up');
  assert.equal(row(b, 3).dashboard, null);
});

test('suggested: by the one test, never a private space, a desk or one turned down', async () => {
  const many = (l, from) => Array.from({ length: 5 }, (_, n) => (item) => item(from + n, l, 'to do'));
  const idea = (item) => item(90, 2, 'to do', { title: 'Big project? Spring fair', tags: ['big-project-idea'], recorded_by: 'duet', fields: { big: { name: 'Spring fair', goal: 'Fill the hall', weeks: 6, tasks: 9, waiting: 'The venue' } } });
  const b = world({ extra: [...many(2, 100), ...many(3, 200), ...many(4, 300), ...many(6, 400), ...many(7, 500), idea] });
  const r = (await get('boss', 'view=big_pick')).body;
  assert.deepEqual(r.lists.filter((l) => l.likely).map((l) => l.name), ['Shared', 'Other']);
  assert.ok(r.lists.some((l) => l.name === 'Admin Tasks & Projects' && !l.likely), 'a list of odd jobs can be picked but is never suggested');
  assert.ok(!r.lists.some((l) => ['Bots', 'Ideas', 'Desk'].includes(l.name)), 'on the page already, ideas and desks are not offered');
  assert.deepEqual(r.ideas.map(({ id: _, ...i }) => i), [{ name: 'Spring fair', goal: 'Fill the hall', weeks: 6, tasks: 9, waiting: 'The venue', by: 'duet', space: 'super-admin' }]);
  assert.equal((await get('mgr', 'view=big_pick')).body.ideas.length, 0);
  assert.equal((await post('boss', { project: L(3), not_big: true })).status, 200);
  assert.deepEqual((await get('boss', 'view=big_pick')).body.lists.filter((l) => l.likely).map((l) => l.name), ['Other']);
  assert.equal((await get('boss', `view=dashboard&id=${L(3)}`)).status, 404, 'turning it down turns nothing on');
  assert.equal((await post('boss', { project: L(3), on: true })).status, 200);
  assert.equal(row(b, 3).dashboard.metrics.length, 4);
  world({ extra: many(3, 200), rpc: { 'core.big_test': () => { throw new Error('no such function'); } } });
  const none = await get('boss', 'view=big_pick');
  assert.equal(none.status, 200, 'before sql/060 the page works, with nothing suggested');
  assert.ok(none.body.test === null && !none.body.lists.some((l) => l.likely));
});

test('a list says how far along it is, unless it has no end', async () => {
  world({ extra: [(item) => item(50, 1, 'tried', { completed_at: ago(400) })] });
  assert.deepEqual((await get('boss', `view=project&id=${L(1)}`)).body.progress, { finished: 3, total: 4 }, 'closed long ago still counts; sub-items and archived ones don’t');
  assert.equal((await get('boss', `view=project&id=${L(5)}`)).body.progress, null);
  assert.equal((await get('boss', `view=project&id=${L(6)}`)).body.progress, null);
});

test('timeline: marks never touch, months are thinned, words match', () => {
  assert.deepEqual(spread([10, 11, 60], 8), [10, 18, 60]);
  assert.deepEqual(spread([95, 98, 100], 8), [84, 92, 100]);
  assert.deepEqual(months('2026-12-28', '2027-03-31'), ['2027-01-01', '2027-02-01', '2027-03-01']);
  assert.ok(months('2026-01-10', '2027-12-31').length <= 6);
  assert.equal(standingText({ state: 'late', total: 8, finished: 2, expected: 5, days_left: 3 }, '2027-01-01'), '3 days left · 2 of 8 finished, about 5 expected by now');
  assert.equal(standingText({ state: 'late', total: 0, days_left: -1 }, '2027-01-01'), '1 day past');
  assert.equal(addDays('2026-12-28', 5), '2027-01-02');
  assert.deepEqual(copyPlan({ starts_on: '2026-10-01', ends_on: '2026-10-31', milestones: [{ title: 'A', due_on: '2026-10-11', counts: { label: 'x' } }] }, '2027-01-01'), { ends_on: '2027-01-31', milestones: [{ title: 'A', due_on: '2027-01-11', counts: null }] });
});

test('sql/060: only adds, through the hub’s own checks', () => {
  // The functions run on a real Postgres in test/big-projects/load.sh; here the file is checked.
  assert.doesNotMatch(FILE.replace(/^--.*$/gm, ''), /\b(drop|delete from|truncate|alter table)\b/i);
  assert.match(FILE, /core\.hub_actor\(p_by\)/);
  assert.match(FILE, /core\.hub_record\(p_by, 'task'/);
  for (const f of ['big_test\\(\\)', 'big_suggest\\([a-z, ]+\\)']) assert.match(FILE, new RegExp(`revoke all on function core\\.${f} from public, anon, authenticated;`));
});
