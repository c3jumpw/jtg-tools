/* A project's dashboard (lib/work-dashboard.js, js/work-dashboard.js, sql/052)
 * against the fake PostgREST. All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fakeBackend, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { cleanMetrics, settingsOf, SOURCES, MAX_METRICS } = await import('../lib/work-dashboard.js');
const { leftText, figure } = await import('../js/work-dashboard.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const FILE = readFileSync(new URL('../sql/052_core_project_dashboards.sql', import.meta.url), 'utf8');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const id = (k, n) => `${k.repeat(8)}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P = { boss: id('b', 1), mgr: id('b', 2), am: id('b', 3) };
const S = { sa: id('c', 1), jtg: id('c', 2) };
const PR = { bots: id('d', 1), plain: id('d', 2), secret: id('d', 3) };
const I = (n) => id('e', n);
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const STATUSES = [{ name: 'planned', type: 'open', color: '#87909e' }, { name: 'built', type: 'active' }, { name: 'waits on MK', type: 'active' }, { name: 'tried', type: 'closed' }, { name: 'live', type: 'closed' }];
const nyDay = (off) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(Date.now() + off * 864e5));

function world({ on = true, metrics = [] } = {}) {
  const space = (sid, slug, priv) => ({ id: sid, slug, name: slug.toUpperCase(), team_id: null, private: priv, members_only: false, sort: 0, archived: false });
  const project = (pid, space_id, name, dashboard) => ({ id: pid, space_id, name, kind: 'tasks', statuses: STATUSES, fields: [], description: '', sort: 0, archived: false, dashboard });
  const item = (n, project_id, title, status, extra = {}) => { const type = STATUSES.find((s) => s.name === status).type; return { id: I(n), project_id, parent_id: null, title, body: '', status, status_type: type, closed: type === 'closed', tags: [], fields: {}, sort: n, due_at: null, due_has_time: false, completed_at: type === 'closed' ? ago(30) : null, archived: false, created_at: ago(100), updated_at: ago(1), ...extra }; };
  const ask = (n, item_id, headline, extra = {}) => ({ id: id('a', n), item_id, author_name: 'HELPER (AI assistant)', body: headline, headline, is_log: false, kind: 'question', state: 'open', created_at: ago(5), deadline: null, ask_person_id: null, ask_name: null, snoozed_until: null, ...extra });
  const run = (n, status, at, pid = PR.bots) => ({ id: n, agent_id: id('f', 1), at, kind: 'run', status, summary: 'Ran', detail: pid ? { project: pid } : {} });
  const b = fakeBackend({
    sqlPath: SQL, rpc: { 'core.hub_mk': () => P.boss },
    seed: {
      'core.people': [['boss', 'Bea Boss'], ['mgr', 'Morgan Manager'], ['am', 'Avery Account']].map(([k, full_name]) => ({ id: P[k], email: `${k}@mkc.test`, full_name, active: true })),
      'core.tool_access': [{ person_id: P.mgr, tool: 'frontrow', role: 'manager' }, { person_id: P.am, tool: 'frontrow', role: 'account_manager' }],
      'core.sessions': ['boss', 'mgr', 'am'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: new Date(Date.now() + 864e5).toISOString() })),
      'core.work_spaces': [space(S.sa, 'super-admin', true), space(S.jtg, 'jtg', false)],
      'core.work_space_members': [{ space_id: S.jtg, person_id: P.am }],
      'core.work_projects': [
        project(PR.bots, S.jtg, 'Helpers 1.0', on === null ? null : { on, goal: 'Twelve helpers', ends_on: nyDay(3), metrics }),
        project(PR.plain, S.jtg, 'Plain', null), project(PR.secret, S.sa, 'Secret', { on: true, goal: 'Hidden', metrics: [] })
      ],
      'core.work_items': [
        item(1, PR.bots, 'One', 'planned', { due_at: `${nyDay(-2)}T12:00:00.000Z` }),
        item(2, PR.bots, 'Two', 'built'), item(3, PR.bots, 'Three', 'waits on MK'),
        item(4, PR.bots, 'Four', 'built'), item(5, PR.bots, 'Five', 'tried'),
        item(6, PR.bots, 'Six', 'live', { completed_at: ago(24 * 40) }),
        item(7, PR.bots, 'Seven', 'built'), item(8, PR.bots, 'Eight', 'built', { tags: ['waiting-on-mk'] }),
        item(9, PR.bots, 'A sub-item', 'planned', { parent_id: I(2) }), item(10, PR.bots, 'Taken off', 'built', { archived: true }),
        item(20, PR.secret, 'The secret plan', 'planned')
      ],
      'core.work_comments': [ask(1, I(4), 'Which color?', { deadline: ago(-24) }), ask(2, I(7), 'What size?', { ask_name: 'Rosa Diaz' }), ask(3, I(2), 'Later, please', { snoozed_until: ago(-48) }), ask(4, I(10), 'On an archived item')],
      'core.work_links': [{ id: id('9', 1), item_id: I(1), other_item_id: I(20), relation: 'blocked_by' }, { id: id('9', 2), item_id: I(1), other_item_id: I(5), relation: 'blocked_by' }, { id: id('9', 3), item_id: I(4), other_item_id: I(2), relation: 'blocks' }],
      'core.work_time_entries': [{ id: id('8', 1), item_id: I(1), person_id: P.mgr, minutes: 90, note: '', worked_on: nyDay(0) }],
      'core.agent_activity': [run(1, 'ok', ago(2)), run(2, 'failed', ago(3)), run(3, 'ok', ago(30)), run(4, 'ok', ago(1), PR.secret), run(5, 'ok', ago(1), null)]
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: '', SITE_URL: 'https://manager.test', GEMINI_API_KEY: '' });
  return b;
}
const work = async () => (await import('../api/work.js')).default;
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const read = async (res) => ({ status: res.status, body: await res.json() });
const get = async (who, pid) => read(await call(await work(), `/api/work?view=dashboard&id=${pid}`, { cookie: as(who) }));
const post = async (who, body) => call(await work(), '/api/work', { method: 'POST', cookie: as(who), body: { op: 'dashboard', ...body } });

test('dashboard: everything is counted from the project’s own items', async () => {
  const all = Object.keys(SOURCES).filter((s) => !['status', 'typed', 'items', 'open', 'finished', 'finished_week'].includes(s));
  world({ metrics: all.map((source, n) => ({ id: `m${n}`, label: source, source })) });
  const r = await get('boss', PR.bots);
  assert.equal(r.status, 200);
  const d = r.body;
  assert.equal(d.progress.total, 8, 'top-level items, not the archived one');
  assert.equal(d.progress.finished, 2);
  assert.equal(d.progress.overdue, 1);
  assert.deepEqual(d.progress.by_status.map((s) => [s.name, s.count]), [['planned', 1], ['built', 4], ['waits on MK', 1], ['tried', 1], ['live', 1]]);
  assert.equal(d.days_left, 3);
  assert.equal(d.mine, true);
  assert.deepEqual(d.waits.items.map((i) => i.title), ['Four', 'Eight', 'Three'], 'an open question, the tag and the status; a question put off or on an archived item is left out');
  assert.equal(d.waits.items[0].why, 'Which color?');
  assert.deepEqual(d.blocked.items.map((i) => [i.title, i.why]), [['One', 'Needs The secret plan first'], ['Seven', 'Waits on Rosa Diaz'], ['Two', 'Needs Four first']], 'a super admin sees the other item’s name; a finished one holds nothing up');
  assert.deepEqual(d.lately.items.map((i) => i.title), ['Five'], 'the last 14 days');
  assert.deepEqual(Object.fromEntries(d.metrics.map((m) => [m.source, m.value])), { overdue: 1, waiting: 3, blocked: 3, hours: 1.5, runs_day: 2, failed_day: 1 }, 'runs of this project in the last day only');
  assert.ok(MAX_METRICS === 6 && all.length === 6);
});

test('dashboard: the same people as the project, and nothing they can’t see is named', async () => {
  world();
  const am = await get('am', PR.bots);
  assert.equal(am.status, 200, 'an account manager on the space');
  assert.equal(am.body.may_edit, false);
  assert.equal(am.body.sources, undefined);
  assert.equal(am.body.mine, false);
  assert.equal(am.body.blocked.items[0].why, 'Needs something outside this project first');
  assert.ok(!JSON.stringify(am.body).includes('secret'));
  assert.equal((await get('mgr', PR.secret)).status, 404, 'a private space stays private');
  assert.equal((await get('am', PR.secret)).status, 404);
  assert.equal((await call(await work(), `/api/work?view=dashboard&id=${PR.bots}`, {})).status, 401);
  assert.equal((await post('am', { project: PR.bots, goal: 'Mine' })).status, 403);
  assert.equal((await post('mgr', { project: PR.secret, goal: 'Mine' })).status, 404);
});

test('dashboard: off by default; turning it on starts with four numbers; off keeps what was set', async () => {
  const b = world();
  const row = (pid) => b.db['core.work_projects'].find((p) => p.id === pid);
  assert.equal((await get('mgr', PR.plain)).status, 404);
  assert.equal((await post('mgr', { project: PR.plain, on: true })).status, 200);
  assert.deepEqual(row(PR.plain).dashboard.metrics.map((m) => m.source), ['finished', 'open', 'overdue', 'waiting']);
  assert.equal((await get('mgr', PR.plain)).status, 200);
  assert.equal((await post('mgr', { project: PR.plain, on: true, goal: '  Ship it', ends_on: '2027-01-10', metrics: [{ source: 'typed', label: 'Leads', value: '12', as_of: '2026-12-27', target: '50', sql: 'drop table x' }] })).status, 200);
  assert.deepEqual(row(PR.plain).dashboard.metrics, [{ id: 'm1', label: 'Leads', source: 'typed', value: 12, as_of: '2026-12-27', target: 50 }], 'only the known fields are kept');
  const d = (await get('mgr', PR.plain)).body;
  assert.deepEqual([d.metrics[0].value, d.metrics[0].target, d.metrics[0].as_of], [12, 50, '2026-12-27']);
  assert.equal((await post('mgr', { project: PR.plain, on: false })).status, 200);
  assert.equal((await get('mgr', PR.plain)).status, 404);
  assert.equal(row(PR.plain).dashboard.goal.trim(), 'Ship it');
  assert.equal((await post('mgr', { project: PR.plain, on: true })).status, 200);
  assert.equal(row(PR.plain).dashboard.metrics.length, 1, 'the same numbers come back');
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'dashboard' && a.entity_id === PR.plain));
});

test('dashboard: numbers come from the fixed list, at most six, each one complete', async () => {
  const refuse = async (metrics, pattern) => { try { cleanMetrics(metrics, STATUSES); } catch (r) { assert.match((await r.json()).error, pattern); return; } assert.fail(`accepted ${JSON.stringify(metrics)}`); };
  await refuse('x', /list/);
  await refuse([{ source: 'select * from core.people' }], /where each number comes from/);
  await refuse([{ source: 'constructor' }], /where each number comes from/);
  await refuse(Array.from({ length: 7 }, () => ({ source: 'open' })), /up to 6/);
  await refuse([{ source: 'status', statuses: ['gone'] }], /at least one status/);
  await refuse([{ source: 'typed', value: '', as_of: '2026-12-27' }], /Type the number/);
  await refuse([{ source: 'typed', value: 'many', as_of: '2026-12-27' }], /has to be a number/);
  await refuse([{ source: 'typed', value: 1 }], /what day/);
  await refuse([{ source: 'typed', value: 1, as_of: '2026-02-31' }], /is a day/);
  await refuse([{ source: 'typed', value: 1, as_of: '2026-12-27', unit: '<b>' }], /unit/);
  assert.deepEqual(cleanMetrics([{ source: 'status', statuses: ['Built', 'built', 'LIVE'] }], STATUSES), [{ id: 'm1', label: 'Items with a status you pick', source: 'status', statuses: ['built', 'live'] }]);
  assert.deepEqual(settingsOf({ dashboard: { on: true, metrics: [{ source: 'gone' }, { source: 'status' }] } }).metrics, [{ source: 'status', statuses: [] }], 'a source that no longer exists drops out');
  assert.equal(settingsOf({ dashboard: null }).on, false);
  assert.equal(settingsOf({}).on, false);
});

test('dashboard: days and figures read the way people say them', () => {
  assert.deepEqual([3, 1, 0, -1, -4, null].map(leftText), ['3 days left', '1 day left', 'last day', '1 day past', '4 days past', '']);
  assert.deepEqual([[1234, ''], [1234.5, '$'], [-20, '$'], [40, '%'], [1.5, 'h'], [null, '']].map(([v, u]) => figure(v, u)), ['1,234', '$1,234.5', '−$20', '40%', '1.5 h', '—']);
});

test('sql/052: only adds, and the report goes through the office’s own checks', () => {
  // The function was run on a real Postgres with every migration before it; here the file is checked.
  assert.doesNotMatch(FILE.replace(/^--.*$/gm, ''), /\b(drop|delete from|truncate)\b/i);
  assert.match(FILE, /add column if not exists dashboard jsonb;/);
  assert.match(FILE, /core\.hub_may_change\(p_by, i\.id\)/);
  assert.match(FILE, /core\.hub_sees\(p_by, p\.space_id\)/);
  assert.match(FILE, /i\.archived or i\.trashed_at is not null or i\.project_id <> p\.id/, 'never brings back what a person took off');
  assert.match(FILE, /revoke all on function core\.project_report\([a-z, ]+\) from public, anon, authenticated;/);
  assert.match(FILE, /security definer set search_path = ''/);
});
