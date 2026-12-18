/* MKC Core: bringing a ClickUp space into Work (lib/space-import.js, api/space-import.js)
 * and members-only spaces (lib/work.js), against the fake PostgREST and the fake ClickUp.
 * All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, fakeClickUp, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { statusesFromClickUp, fieldDefsFromClickUp, fieldValueFromClickUp, checklistFromClickUp, itemRowFromClickUp, runSlice, runImports, safeError } = await import('../lib/space-import.js');
const { planWorkReminders } = await import('../lib/work-reminders.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'bbbbbbbb-0000-4000-8000-000000000001', boss2: 'bbbbbbbb-0000-4000-8000-000000000002', mgr: 'bbbbbbbb-0000-4000-8000-000000000003', am: 'bbbbbbbb-0000-4000-8000-000000000004', bot: 'bbbbbbbb-0000-4000-8000-000000000005' };
const TICK_KEY = `mkc_${'ab'.repeat(24)}`;
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const post = (who, body) => ({ method: 'POST', cookie: as(who), body });
const SPACE = '90001234';
const LIST = { plans: '80000001', loose: '80000002' };
const day = Date.UTC(2026, 10, 3, 9); // 4 am in New York: how ClickUp keeps a date with no time
const STATUSES = [{ status: 'to do', type: 'open', color: '#87909e', orderindex: 0 }, { status: 'doing', type: 'custom', color: '#5f55ee', orderindex: 1 }, { status: 'complete', type: 'closed', color: '#008844', orderindex: 2 }];
const FIELDS = [
  { id: 'f-stage', name: 'Stage', type: 'drop_down', type_config: { options: [{ id: 'o1', name: 'Seed', orderindex: 0 }, { id: 'o2', name: 'Bloom', orderindex: 1 }] } },
  { id: 'f-cost', name: 'Cost', type: 'currency', type_config: {} },
  { id: 'f-owner', name: 'Owner', type: 'users', type_config: {} }
];

function tasks() {
  const t = (id, list, name, extra = {}) => ({ id, name, list: { id: list }, status: { status: 'to do', type: 'open' }, date_created: String(day - 864e5), date_updated: String(day), orderindex: '1', assignees: [], tags: [], custom_fields: [], checklists: [], _comments: [], ...extra });
  const out = [
    t('t1', LIST.plans, 'Plant the spring beds', {
      markdown_description: 'Order **bulbs** first.', priority: { priority: 'high' }, due_date: String(day), due_date_time: false, time_estimate: 5400000,
      assignees: [{ id: 1, username: 'Avery', email: 'AM@mkc.test' }, { id: 2, username: 'Stranger', email: 'nobody@elsewhere.test' }], tags: [{ name: 'Garden' }],
      custom_fields: [{ ...FIELDS[0], value: 1 }, { ...FIELDS[1], value: '120.5' }, { ...FIELDS[2], value: [{ id: 1 }] }],
      checklists: [{ id: 'c1', name: 'Checklist', items: [{ id: 'ci1', name: 'Buy bulbs', resolved: true, orderindex: 0 }, { id: 'ci2', name: 'Dig', resolved: false, orderindex: 1 }] }],
      _comments: [{ id: '501', comment_text: 'Bulbs are ordered.', date: String(day + 1000), user: { username: 'Avery', email: 'am@mkc.test' }, reply_count: 1 }]
    }),
    t('t2', LIST.plans, 'Water the beds', { parent: 't1', status: { status: 'doing', type: 'custom' } }),
    t('t3', LIST.plans, 'Old plan', { status: { status: 'complete', type: 'closed' }, date_closed: String(day - 3600e3) }),
    t('t4', LIST.plans, 'Shown here too', { list: { id: LIST.loose } })
  ];
  for (let i = 0; i < 130; i++) out.push(t(`b${i}`, LIST.loose, `Bulk item ${i}`, { assignees: [{ id: 1, username: 'Avery', email: 'am@mkc.test' }] }));
  return out;
}

function world({ maxRows = 1000, clickupTasks = tasks() } = {}) {
  const clickup = fakeClickUp({
    tasks: clickupTasks,
    spaces: [{ id: SPACE, name: 'Garden Club', folders: [{ id: '7001', name: 'Events' }] }, { id: '90005678', name: 'Other Space', folders: [] }],
    lists: [
      { id: LIST.plans, name: 'Plans', content: 'What we are planting', space: { id: SPACE }, folder: { id: '7001' }, statuses: STATUSES },
      { id: LIST.loose, name: 'Lightbulb ideas', space: { id: SPACE }, statuses: STATUSES }
    ],
    fieldDefs: { [LIST.plans]: FIELDS, [LIST.loose]: [] },
    replies: { 501: [{ id: '502', comment_text: 'Thank you!', date: String(day + 2000), user: { username: 'Bea', email: 'boss@mkc.test' } }] }
  });
  const b = fakeBackend({
    sqlPath: SQL, clickup, maxRows,
    seed: {
      'core.people': [
        { id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true },
        { id: P.boss2, email: 'boss2@mkc.test', full_name: 'Second Boss', active: true },
        { id: P.mgr, email: 'mgr@mkc.test', full_name: 'Morgan Manager', active: true },
        { id: P.am, email: 'am@mkc.test', full_name: 'Avery Account', active: true },
        { id: P.bot, email: 'helper@assistants.mkc.invalid', full_name: 'Helper (assistant)', active: true }
      ],
      'core.tool_access': [{ person_id: P.boss2, tool: 'frontrow', role: 'super_admin' }, { person_id: P.mgr, tool: 'frontrow', role: 'manager' }, { person_id: P.am, tool: 'frontrow', role: 'account_manager' }],
      'core.agents': [{ id: 'aaaaaaaa-0000-4000-8000-0000000000a1', code: 'helper', name: 'Helper', status: 'active', person_id: P.bot }],
      'core.sessions': ['boss', 'boss2', 'mgr', 'am'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: future() })),
      'core.api_keys': [{ id: 'cccccccc-0000-4000-8000-0000000000ab', purpose: 'core-tick', label: 'Timer', key_hash: sha(TICK_KEY), key_hint: 'abab', created_at: new Date().toISOString() }],
      'core.work_spaces': [{ id: 'cccccccc-0000-4000-8000-000000000001', slug: 'super-admin', name: 'Super Admin', team_id: null, private: true, sort: 0, archived: false }]
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: 'pk_test', SITE_URL: 'https://manager.test', CORE_CLICKUP_PACE_MS: '0' });
  return b;
}
const imp = async () => (await import('../api/space-import.js')).default;
const work = async () => (await import('../api/work.js')).default;
const send = async (h, path, opts) => { const r = await call(h, path, opts); return { status: r.status, body: await r.json() }; };
async function bringIn(who = 'boss', extra = {}) {
  const h = await imp();
  const started = await send(h, '/api/space-import', post(who, { op: 'start', space: SPACE, members: [P.am, P.bot], ...extra }));
  assert.equal(started.status, 200, JSON.stringify(started.body));
  let job = started.body.job;
  for (let i = 0; i < 20 && job.status !== 'done'; i++) job = (await send(h, '/api/space-import', post(who, { op: 'run', id: job.id }))).body.job;
  assert.equal(job.status, 'done', JSON.stringify(job));
  return job;
}

test('ClickUp’s shapes become Work’s: statuses, fields, values, checklists, dates', () => {
  assert.deepEqual(statusesFromClickUp(STATUSES).map((s) => [s.name, s.type]), [['to do', 'open'], ['doing', 'active'], ['complete', 'closed']]);
  assert.equal(statusesFromClickUp([{ status: 'Open', type: 'open' }]).at(-1).type, 'closed', 'a list always has somewhere to finish');
  assert.ok(statusesFromClickUp([]).length >= 2);
  const { fields, skipped } = fieldDefsFromClickUp(FIELDS);
  assert.deepEqual(fields.map((f) => [f.key, f.type]), [['stage', 'select'], ['cost', 'money']]);
  assert.deepEqual(fields[0].options, ['Seed', 'Bloom']);
  assert.equal(skipped, 1, 'a people field stays in ClickUp');
  assert.equal(fieldValueFromClickUp(fields[0], { ...FIELDS[0], value: 1 }), 'Bloom');
  assert.equal(fieldValueFromClickUp(fields[1], { ...FIELDS[1], value: '120.5' }), 120.5);
  assert.equal(fieldValueFromClickUp(fields[1], { ...FIELDS[1], value: '' }), undefined);
  assert.deepEqual(checklistFromClickUp({ checklists: [{ id: 'a', name: 'Before', items: [{ id: '1', name: 'One', resolved: true, orderindex: 1 }] }, { id: 'b', name: 'After', items: [{ id: '2', name: 'Two', orderindex: 0 }] }] }).map((c) => [c.body, c.done]), [['Before: One', true], ['After: Two', false]]);
  const project = { id: 'p1', statuses: statusesFromClickUp(STATUSES), fields };
  const row = itemRowFromClickUp(project, tasks()[0], { people: new Map([['am@mkc.test', P.am]]) });
  assert.equal(row.due_at, '2026-11-03T12:00:00.000Z', 'a date with no time keeps its New York day');
  assert.equal(row.due_has_time, false);
  assert.deepEqual([row.title, row.priority, row.time_estimate_min, row.tags, row.fields, row.body], ['Plant the spring beds', 'high', 90, ['garden'], { stage: 'Bloom', cost: 120.5 }, 'Order **bulbs** first.']);
  const closed = itemRowFromClickUp(project, tasks()[2]);
  assert.deepEqual([closed.status, closed.closed, closed.completed_at], ['complete', true, new Date(day - 3600e3).toISOString()]);
});

test('a ClickUp space comes in as a private, members-only Work space, whole', async () => {
  const b = world();
  const h = await imp();
  const page = await send(h, '/api/space-import', { cookie: as('boss') });
  assert.deepEqual(page.body.spaces.map((s) => s.name), ['Garden Club', 'Other Space']);
  assert.ok(page.body.people.some((p) => p.role === 'assistant') && page.body.people.some((p) => p.role === 'super_admin'));
  assert.equal((await send(h, '/api/space-import', { cookie: as('mgr') })).status, 403);
  assert.equal((await send(h, '/api/space-import', post('boss', { op: 'start', space: 'nope' }))).status, 400);
  assert.equal((await send(h, '/api/space-import', post('boss', { op: 'start', space: SPACE, members: [P.mgr, 'bbbbbbbb-0000-4000-8000-00000000dead'] }))).status, 400, 'members must be on the team');
  const job = await bringIn();
  assert.deepEqual([job.counts.folders, job.counts.lists, job.counts.items, job.counts.subitems, job.counts.comments, job.counts.checklist, job.counts.members], [1, 2, 133, 1, 2, 2, 3]);
  assert.equal(job.counts.assignees_unmatched, 1, 'someone not in MKC Core is counted, not guessed');
  assert.equal(job.counts.fields_skipped, 1);

  const [space] = b.db['core.work_spaces'].filter((s) => s.clickup_space_id === SPACE);
  assert.deepEqual([space.name, space.slug, space.private, space.members_only], ['Garden Club', 'garden-club', true, true]);
  assert.deepEqual(b.db['core.work_space_members'].filter((m) => m.space_id === space.id).map((m) => m.person_id).sort(), [P.boss, P.am, P.bot].sort(), 'whoever starts it is on it, with the people named');
  const [folder] = b.db['core.work_folders'];
  assert.deepEqual([folder.name, folder.space_id], ['Events', space.id]);
  const plans = b.db['core.work_projects'].find((p) => p.clickup_list_id === LIST.plans);
  const loose = b.db['core.work_projects'].find((p) => p.clickup_list_id === LIST.loose);
  assert.deepEqual([plans.name, plans.folder_id, plans.kind, plans.description, plans.statuses.map((s) => s.name)], ['Plans', folder.id, 'tasks', 'What we are planting', ['to do', 'doing', 'complete']]);
  assert.deepEqual([loose.folder_id, loose.kind], [null, 'ideas']);
  const item = (cid) => b.db['core.work_items'].find((i) => i.clickup_id === cid);
  assert.deepEqual([item('t1').project_id, item('t1').source, item('t1').fields], [plans.id, 'clickup', { stage: 'Bloom', cost: 120.5 }]);
  assert.equal(item('t2').parent_id, item('t1').id, 'a sub-task stays under its task');
  assert.equal(item('t2').status_type, 'active');
  assert.equal(item('t4').project_id, loose.id, 'a task shown in two lists comes in once, under its home list');
  assert.equal(b.db['core.work_items'].filter((i) => i.clickup_id === 't4').length, 1);
  assert.deepEqual(b.db['core.work_assignees'].filter((a) => a.item_id === item('t1').id).map((a) => a.person_id), [P.am]);
  assert.deepEqual(b.db['core.work_checklist'].filter((c) => c.item_id === item('t1').id).map((c) => [c.body, c.done]), [['Buy bulbs', true], ['Dig', false]]);
  assert.deepEqual(b.db['core.work_comments'].filter((c) => c.item_id === item('t1').id).map((c) => [c.body, c.author_name, c.author_person_id]), [['Bulbs are ordered.', 'Avery', P.am], ['↳ Thank you!', 'Bea', P.boss]]);
  assert.equal(b.db['core.work_items'].length, 134);
  // Whoever started it is told, once, with counts only.
  const told = b.db['core.notifications'].filter((n) => n.person_id === P.boss && n.kind === 'work');
  assert.deepEqual(told.map((n) => [n.title, n.body, n.url]), [['Garden Club is in Work', '134 items, 2 lists, 2 comments. It stays private to its members.', `/#/work/s/${space.id}`]]);
  // The import's own row holds counts, never what the items say.
  const text = JSON.stringify(b.db['core.space_imports']) + JSON.stringify((await send(h, '/api/space-import', { cookie: as('boss') })).body.jobs);
  for (const secret of ['Plant the spring beds', 'Bulbs are ordered', 'Bulk item']) assert.ok(!text.includes(secret), secret);
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'space_import.start'));
});

test('members-only: only the people on it see the space, its import, its items, anywhere', async () => {
  const b = world();
  const job = await bringIn();
  const h = await imp();
  const w = await work();
  const space = b.db['core.work_spaces'].find((s) => s.clickup_space_id === SPACE);
  const plans = b.db['core.work_projects'].find((p) => p.clickup_list_id === LIST.plans);
  const slugs = async (who) => (await send(w, '/api/work?view=spaces', { cookie: as(who) })).body.spaces.map((s) => s.slug);
  assert.ok((await slugs('boss')).includes('garden-club'));
  assert.ok((await slugs('am')).includes('garden-club'), 'a member sees it, whatever their role');
  for (const who of ['boss2', 'mgr']) {
    assert.ok(!(await slugs(who)).includes('garden-club'), `${who} is not on it`);
    assert.equal((await send(w, `/api/work?view=project&id=${plans.id}`, { cookie: as(who) })).status, 404);
    assert.deepEqual((await send(w, '/api/work?view=search&q=spring', { cookie: as(who) })).body.work, []);
  }
  assert.equal((await send(w, `/api/work?view=project&id=${plans.id}`, { cookie: as('am') })).status, 200);
  assert.deepEqual((await send(w, '/api/work?view=search&q=spring', { cookie: as('boss') })).body.work.map((i) => i.title), ['Plant the spring beds']);
  // The other super admin: no import, no ClickUp space to bring in twice, no way to manage it.
  const other = await send(h, '/api/space-import', { cookie: as('boss2') });
  assert.deepEqual(other.body.jobs, []);
  assert.deepEqual(other.body.spaces.map((s) => s.name), ['Other Space']);
  assert.equal((await send(h, '/api/space-import', post('boss2', { op: 'start', space: SPACE }))).status, 409);
  assert.equal((await send(h, '/api/space-import', post('boss2', { op: 'again', id: job.id }))).status, 404);
  assert.equal((await send(w, `/api/work?view=members&id=${space.id}`, { cookie: as('boss2') })).status, 404);
  assert.equal((await send(w, '/api/work', post('boss2', { op: 'members', space: space.id, people: [P.boss2] }))).status, 404);
  // Managing it: a super admin stays on it; assistants and any role can be members.
  const m = await send(w, `/api/work?view=members&id=${space.id}`, { cookie: as('boss') });
  assert.equal(m.body.space.membersOnly, true);
  assert.deepEqual(m.body.people.filter((p) => p.member).map((p) => p.role).sort(), ['account_manager', 'assistant', 'super_admin']);
  assert.match((await send(w, '/api/work', post('boss', { op: 'members', space: space.id, people: [P.am] }))).body.error, /at least one super admin/);
  assert.equal((await send(w, '/api/work', post('boss', { op: 'members', space: space.id, people: [P.boss, P.boss2, P.mgr] }))).status, 200);
  assert.ok((await slugs('boss2')).includes('garden-club') && (await slugs('mgr')).includes('garden-club') && !(await slugs('am')).includes('garden-club'));
  // Opened to every super admin again (still private), and closed again.
  assert.equal((await send(w, '/api/work', post('boss', { op: 'members', space: space.id, people: [P.mgr], membersOnly: false }))).status, 200);
  assert.equal(b.db['core.work_spaces'].find((s) => s.id === space.id).members_only, false);
  assert.ok((await slugs('boss2')).includes('garden-club'));
  assert.equal((await send(w, '/api/work', post('boss2', { op: 'members', space: space.id, people: [P.boss2], membersOnly: true }))).status, 200);
  assert.ok(!(await slugs('boss')).includes('garden-club'), 'now only boss2 is on it');
  // A new space can start members-only: whoever makes it is on it.
  const made = (await send(w, '/api/work', post('boss', { op: 'space', name: 'Board Only', membersOnly: true }))).body.space;
  assert.deepEqual([made.private, made.members_only], [true, true]);
  assert.ok((await slugs('boss')).includes('board-only') && !(await slugs('boss2')).includes('board-only'));
  assert.equal((await send(w, `/api/work?view=members&id=cccccccc-0000-4000-8000-000000000001`, { cookie: as('boss') })).status, 400, 'the Super Admin space stays as it is');
});

test('bringing it in again: new and changed items follow ClickUp; anything edited in MKC Core is kept', async () => {
  const b = world();
  const job = await bringIn();
  const h = await imp();
  const item = (cid) => b.db['core.work_items'].find((i) => i.clickup_id === cid);
  const before = b.db['core.work_items'].length;
  // In ClickUp: one renamed with a new comment and a ticked checklist line, one renamed that was also edited here, one new.
  const cu = b.clickup.store;
  Object.assign(cu.get('t1'), { name: 'Plant the spring and summer beds', date_updated: String(day + 5000), assignees: [], checklists: [{ id: 'c1', name: 'Checklist', items: [{ id: 'ci1', name: 'Buy bulbs', resolved: true, orderindex: 0 }, { id: 'ci2', name: 'Dig', resolved: true, orderindex: 1 }, { id: 'ci3', name: 'Mulch', resolved: false, orderindex: 2 }] }] });
  cu.get('t1')._comments.unshift({ id: '503', comment_text: 'Summer beds added.', date: String(day + 5000), user: { username: 'Bea', email: 'boss@mkc.test' } });
  Object.assign(cu.get('t3'), { name: 'Old plan, renamed in ClickUp', date_updated: String(day + 5000) });
  Object.assign(item('t3'), { title: 'Old plan, kept from MKC Core', updated_at: new Date(Date.now() + 1000).toISOString() });
  cu.set('t9', { id: 't9', name: 'A brand new task', list: { id: LIST.plans }, status: { status: 'to do', type: 'open' }, date_updated: String(day + 6000), assignees: [], tags: [], custom_fields: [], checklists: [], _comments: [] });

  assert.equal((await send(h, '/api/space-import', post('boss', { op: 'again', id: job.id }))).body.job.status, 'queued');
  let again = { status: 'queued' };
  for (let i = 0; i < 20 && again.status !== 'done'; i++) again = (await send(h, '/api/space-import', post('boss', { op: 'run', id: job.id }))).body.job;
  assert.deepEqual([again.counts.items, again.counts.updated, again.counts.kept, again.counts.same, again.counts.comments], [1, 1, 1, 132, 1]);
  assert.equal(b.db['core.work_items'].length, before + 1);
  assert.equal(item('t1').title, 'Plant the spring and summer beds');
  assert.equal(item('t3').title, 'Old plan, kept from MKC Core');
  assert.deepEqual(b.db['core.work_assignees'].filter((a) => a.item_id === item('t1').id), [], 'assignees follow ClickUp for a changed item');
  assert.deepEqual(b.db['core.work_checklist'].filter((c) => c.item_id === item('t1').id).map((c) => [c.body, c.done]), [['Buy bulbs', true], ['Dig', true], ['Mulch', false]]);
  assert.deepEqual(b.db['core.work_comments'].filter((c) => c.item_id === item('t1').id).map((c) => c.clickup_id).sort(), ['501', '502', '503'], 'no comment twice');
  assert.equal(b.db['core.work_spaces'].filter((s) => s.clickup_space_id === SPACE).length, 1);
  assert.equal(b.db['core.notifications'].filter((n) => n.title.endsWith('is in Work')).length, 1, 'bringing in changes is quiet');
  assert.equal(b.db['core.work_projects'].length, 2);
  assert.equal(b.db['core.work_folders'].length, 1);
});

test('a pass cut off after saving items is finished by the next one, with nothing twice', async () => {
  const b = world();
  const h = await imp();
  const job = (await send(h, '/api/space-import', post('boss', { op: 'start', space: SPACE, members: [P.am] }))).body.job;
  // The server stops the request just after a batch of items is saved: no memory of them, no assignees, no checklist.
  const real = globalThis.fetch;
  let cut = false;
  globalThis.fetch = async (url, init = {}) => {
    if (!cut && init.method === 'POST' && String(url).includes('/rest/v1/space_import_items')) { cut = true; throw new Error('function stopped'); }
    return real(url, init);
  };
  try { await runSlice(job.id); } finally { globalThis.fetch = real; }
  assert.ok(cut);
  assert.ok(b.db['core.work_items'].length > 0 && b.db['core.space_import_items'].length === 0);
  let now = job;
  for (let i = 0; i < 20 && now.status !== 'done'; i++) now = (await send(h, '/api/space-import', post('boss', { op: 'run', id: job.id }))).body.job;
  assert.equal(now.status, 'done');
  assert.equal(b.db['core.work_items'].length, 134);
  assert.equal(b.db['core.space_import_items'].length, 134);
  const t1 = b.db['core.work_items'].find((i) => i.clickup_id === 't1');
  assert.deepEqual(b.db['core.work_assignees'].filter((a) => a.item_id === t1.id).map((a) => a.person_id), [P.am]);
  assert.equal(b.db['core.work_checklist'].filter((c) => c.item_id === t1.id).length, 2);
  assert.equal(b.db['core.work_comments'].filter((c) => c.item_id === t1.id).length, 2);
  assert.equal(b.db['core.work_items'].find((i) => i.clickup_id === 't2').parent_id, t1.id);
});

test('the timer works on what is waiting; a lease keeps passes apart; nightly, cancel and failures', async () => {
  const b = world();
  const h = await imp();
  assert.equal((await call(h, '/api/space-import?op=tick', { method: 'POST', headers: { authorization: 'Bearer mkc_' + '00'.repeat(24) } })).status, 401);
  const job = (await send(h, '/api/space-import', post('boss', { op: 'start', space: SPACE, keepFresh: true }))).body.job;
  // Someone else's pass holds it: this one leaves it alone.
  const row = () => b.db['core.space_imports'].find((j) => j.id === job.id);
  Object.assign(row(), { status: 'running', lease_until: new Date(Date.now() + 60_000).toISOString() });
  assert.deepEqual(await runSlice(job.id), { ran: false });
  row().lease_until = new Date(Date.now() - 1000).toISOString();
  const tick = await call(h, '/api/space-import?op=tick', { method: 'POST', headers: { authorization: `Bearer ${TICK_KEY}` } });
  assert.equal(tick.status, 200);
  assert.deepEqual([row().status, row().lease_until, row().keep_fresh], ['done', null, true]);
  assert.equal(b.db['core.work_items'].length, 134);
  // Nightly: a kept-fresh import is queued again once it's 22 hours old, and not before.
  assert.equal((await runImports({ deadline: Date.now() + 60_000 })).requeued, 0);
  row().finished_at = new Date(Date.now() - 23 * 3600e3).toISOString();
  const night = await runImports({ deadline: Date.now() + 60_000 });
  assert.deepEqual([night.requeued, night.ran, row().status, row().counts.same], [1, 1, 'done', 134]);
  assert.equal((await send(h, '/api/space-import', post('boss', { op: 'fresh', id: job.id, on: false }))).body.job.keepFresh, false);
  // Cancel stops it where it is.
  await send(h, '/api/space-import', post('boss', { op: 'again', id: job.id }));
  assert.equal((await send(h, '/api/space-import', post('boss', { op: 'cancel', id: job.id }))).body.job.status, 'cancelled');
  assert.deepEqual(await runSlice(job.id), { ran: false });
  // ClickUp failing: it tries again on later passes, then stops with ClickUp's words.
  await send(h, '/api/space-import', post('boss', { op: 'again', id: job.id }));
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => (String(url).startsWith('https://api.clickup.com/') ? new Response('{"err":"Team not authorized","ECODE":"OAUTH_023"}', { status: 401 }) : real(url, init));
  try {
    for (let i = 0; i < 4; i++) { await runSlice(job.id); assert.equal(row().status, 'running'); assert.equal(row().lease_until, null); }
    await runSlice(job.id);
  } finally { globalThis.fetch = real; }
  assert.equal(row().status, 'failed');
  assert.match(row().error, /ClickUp 401/);
  assert.ok(b.db['core.notifications'].some((n) => n.person_id === P.boss && n.title === 'Bringing Garden Club in stopped'));
  // The database's errors can quote the row that failed: only the code and message are kept.
  const dbErr = Object.assign(new Error('Supabase 400: {"code":"23514","details":"Failing row contains (A private title, …)","message":"new row violates check constraint \\"work_items_title_check\\""}'), { status: 400, body: '{"code":"23514","details":"Failing row contains (A private title, …)","message":"new row violates check constraint \\"work_items_title_check\\""}' });
  assert.equal(safeError(dbErr), 'The database refused a save (400 23514): new row violates check constraint "work_items_title_check"');
  assert.ok(!safeError(Object.assign(new Error('Supabase 400: {"details":"Failing row contains (A private ti'), { status: 400, body: '{"details":"Failing row contains (A private ti' })).includes('private'));
});

test('thousands of items: My Work, a list and the sidebar read in pages; the morning email keeps members-only items to members', async () => {
  // The database's API answers 50 rows a call here, as Supabase answers 1,000.
  const b = world({ maxRows: 50 });
  await bringIn();
  const w = await work();
  const mine = await send(w, '/api/work?view=mine', { cookie: as('am') });
  assert.equal(mine.status, 200);
  assert.equal(mine.body.items.filter((i) => i.source === 'work').length, 131, 'every item assigned to them, past one page');
  const loose = b.db['core.work_projects'].find((p) => p.clickup_list_id === LIST.loose);
  const list = await send(w, `/api/work?view=project&id=${loose.id}`, { cookie: as('am') });
  assert.equal(list.body.items.length, 131);
  assert.equal(list.body.items.filter((i) => i.assignee_ids.includes(P.am)).length, 130);
  const side = (await send(w, '/api/work?view=spaces', { cookie: as('boss') })).body.spaces.find((s) => s.slug === 'garden-club');
  assert.equal(side.projects.find((p) => p.id === loose.id).open, 131);
  assert.equal(side.members_only, true);
  // t1 is due and assigned to Avery (a member). Second Boss is assigned by hand, and is not on the space.
  const t1 = b.db['core.work_items'].find((i) => i.clickup_id === 't1');
  b.db['core.work_assignees'].push({ item_id: t1.id, person_id: P.boss2 });
  const plan = await planWorkReminders({ now: Date.UTC(2026, 10, 5, 13) });
  assert.deepEqual(plan.emails.map((e) => e.person.id), [P.am]);
  const preview = await planWorkReminders({ now: Date.UTC(2026, 10, 5, 13), preview: true });
  assert.deepEqual([preview.emails.length, preview.hidden], [0, 1], 'any super admin can open the preview, so it leaves these out');
});

test('every read of Work spaces that decides who sees one asks for the members-only flag', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('../lib/', import.meta.url).pathname;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    const src = readFileSync(dir + f, 'utf8');
    if (!src.includes('canSeeSpace(')) continue;
    for (const m of src.matchAll(/'work_spaces', [`']select=([^&`']+)/g)) {
      if (['slug', 'sort', 'slug,sort', 'id'].includes(m[1])) continue;
      assert.ok(m[1] === '*' || m[1].split(',').includes('members_only'), `${f}: select=${m[1]} leaves out members_only, so canSeeSpace would treat a members-only space as open to super admins`);
    }
  }
});

test('hundreds of lists: My Work, search, the sidebar, your assigned-by-you list and the morning email all still answer', async () => {
  const b = world();
  const w = await work();
  const SP = 'cccccccc-0000-4000-8000-0000000000f1';
  b.db['core.work_spaces'].push({ id: SP, slug: 'big-space', name: 'Big Space', private: true, members_only: true, team_id: null, sort: 5, archived: false });
  b.db['core.work_space_members'].push({ space_id: SP, person_id: P.boss }, { space_id: SP, person_id: P.am });
  const statuses = statusesFromClickUp(STATUSES);
  for (let n = 0; n < 250; n++) {
    const pid = `dddddddd-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const iid = `eeeeeeee-0000-4000-8000-${String(n).padStart(12, '0')}`;
    b.db['core.work_projects'].push({ id: pid, space_id: SP, folder_id: null, name: `List ${n}`, kind: 'tasks', statuses, fields: [], sort: n, archived: false, created_by: P.boss });
    b.db['core.work_items'].push({ id: iid, project_id: pid, parent_id: null, title: `Harvest row ${n}`, body: '', status: 'to do', status_type: 'open', closed: false, archived: false, priority: null, due_at: '2026-11-04T12:00:00.000Z', due_has_time: false, tags: [], fields: {}, sort: 0, created_by: P.boss, source: 'clickup', clickup_id: `big${n}`, created_at: '2026-11-01T00:00:00.000Z', updated_at: `2026-11-01T00:${String(n % 60).padStart(2, '0')}:00.000Z` });
    b.db['core.work_assignees'].push({ item_id: iid, person_id: n % 2 ? P.am : P.boss });
  }
  const mine = await send(w, '/api/work?view=mine', { cookie: as('boss') });
  assert.equal(mine.status, 200, JSON.stringify(mine.body).slice(0, 200));
  assert.equal(mine.body.items.filter((i) => i.where.startsWith('Big Space › ')).length, 125);
  const found = await send(w, '/api/work?view=search&q=harvest', { cookie: as('am') });
  assert.equal(found.status, 200);
  assert.ok(found.body.work.length > 0 && found.body.work.every((i) => i.where.startsWith('Big Space')));
  const side = await send(w, '/api/work?view=spaces', { cookie: as('boss') });
  assert.equal(side.status, 200);
  assert.equal(side.body.spaces.find((s) => s.id === SP).projects.length, 250);
  const del = await send(w, '/api/work?view=delegated', { cookie: as('boss') });
  assert.equal(del.status, 200, JSON.stringify(del.body).slice(0, 200));
  assert.equal(del.body.items.length, 125, 'made by Bea, assigned to Avery');
  for (const view of ['today', 'done']) assert.equal((await send(w, `/api/work?view=${view}`, { cookie: as('boss') })).status, 200, view);
  const plan = await planWorkReminders({ now: Date.UTC(2026, 10, 5, 13) });
  assert.deepEqual(plan.emails.map((e) => e.person.id).sort(), [P.boss, P.am].sort());
  assert.equal((await send(w, '/api/work?view=spaces', { cookie: as('boss2') })).body.spaces.some((s) => s.id === SP), false);
});
