/* MKC Core's Work space (lib/work.js, api/work.js) against the fake
 * PostgREST, which reads the real tables from sql/009. All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { parseDue, mapClickUpStatus, itemFromClickUp, kindForClickUpList, WORKFLOWS, statusesOf, nextDate, nextDates, fieldValue, clickUpUrl } = await import('../lib/work.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'bbbbbbbb-0000-4000-8000-000000000001', mgr: 'bbbbbbbb-0000-4000-8000-000000000002', am: 'bbbbbbbb-0000-4000-8000-000000000003', gone: 'bbbbbbbb-0000-4000-8000-000000000004' };
const S = { sa: 'cccccccc-0000-4000-8000-000000000001', jtg: 'cccccccc-0000-4000-8000-000000000002' };
const L = { crm: 'dddddddd-0000-4000-8000-000000000001', office: 'dddddddd-0000-4000-8000-000000000002', leads: 'dddddddd-0000-4000-8000-000000000003' };
const T = { deal: 'eeeeeeee-0000-4000-8000-000000000001', crmTask: 'eeeeeeee-0000-4000-8000-000000000002', officeTask: 'eeeeeeee-0000-4000-8000-000000000003', lead1: 'eeeeeeee-0000-4000-8000-000000000004', lead2: 'eeeeeeee-0000-4000-8000-000000000005', lead3: 'eeeeeeee-0000-4000-8000-000000000006' };
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;

function world() {
  const space = (id, slug, name, priv, sort) => ({ id, slug, name, team_id: null, private: priv, sort, archived: false });
  const task = (id, list, name, extra = {}) => ({ id, clickup_id: `cu-${id.slice(-3)}`, list_id: list, name, status: 'to do', status_type: 'open', closed: false, priority: null, due_at: null, assignee_ids: [], url: `https://app.clickup.com/t/${id.slice(-3)}`, gone: false, archived: false, ...extra });
  const b = fakeBackend({
    sqlPath: SQL,
    seed: {
      'core.people': [
        { id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true },
        { id: P.mgr, email: 'mgr@mkc.test', full_name: 'Morgan Manager', active: true },
        { id: P.am, email: 'am@mkc.test', full_name: 'Avery Account', active: true },
        { id: P.gone, email: 'gone@mkc.test', full_name: 'Gone Person', active: false }
      ],
      'core.tool_access': [
        { person_id: P.mgr, tool: 'frontrow', role: 'manager' },
        { person_id: P.am, tool: 'frontrow', role: 'account_manager' }
      ],
      'core.sessions': ['boss', 'mgr', 'am'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: future() })),
      'core.work_spaces': [space(S.sa, 'super-admin', 'Super Admin', true, 0), space(S.jtg, 'jtg', 'JTG', false, 2)],
      'core.lists': [
        { id: L.crm, clickup_list_id: '901', name: 'Master CRM Tasks', kind: 'crm_tasks', active: true, statuses: [] },
        { id: L.office, clickup_list_id: '902', name: 'Requests', kind: 'office_requests', active: true, statuses: [] },
        { id: L.leads, clickup_list_id: '903', name: 'Leads', kind: 'crm_leads', active: true, statuses: [] }
      ],
      'core.tasks': [
        task(T.deal, L.crm, 'Acme rebrand (deal)'),
        task(T.crmTask, L.crm, 'Call Acme back', { assignee_ids: [P.mgr], due_at: '2026-12-20T12:00:00.000Z', status_type: 'custom', status: 'in progress' }),
        task(T.officeTask, L.office, 'IRIS · Spring flyer', { assignee_ids: [P.boss] }),
        // Invented sample leads: one follow-up for Morgan (Dec 19 in New York), one with no date, one someone else's.
        task(T.lead1, L.leads, 'Harbor Bakery', { assignee_ids: [P.mgr], custom_fields: [{ name: 'Next Action Date', type: 'date', value: String(Date.UTC(2026, 11, 19, 5)) }] }),
        task(T.lead2, L.leads, 'No date yet', { assignee_ids: [P.mgr], custom_fields: [] }),
        task(T.lead3, L.leads, 'Not Morgan’s', { assignee_ids: [P.boss], custom_fields: [{ name: 'Next Action Date', type: 'date', value: String(Date.UTC(2026, 11, 19, 5)) }] })
      ]
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: '', SITE_URL: 'https://manager.test', GEMINI_API_KEY: '' });
  return b;
}
const work = async () => (await import('../api/work.js')).default;
const post = (who, body) => ({ method: 'POST', cookie: as(who), body });

test('due dates: a day, an exact time, or empty to clear; nonsense refused', () => {
  assert.deepEqual(parseDue('2026-12-24'), { due_at: '2026-12-24T12:00:00.000Z', due_has_time: false });
  assert.deepEqual(parseDue('2026-12-24T15:30:00-05:00'), { due_at: '2026-12-24T20:30:00.000Z', due_has_time: true });
  assert.deepEqual(parseDue(''), { due_at: null, due_has_time: false });
  assert.equal(parseDue('2026-02-30'), null);
  assert.equal(parseDue('next friday'), null);
});

test('ClickUp import mapping: list kinds, statuses by name then by type, fields', () => {
  assert.equal(kindForClickUpList('MCO - Lightbub Workflow'), 'ideas');
  assert.equal(kindForClickUpList('JTG - Admin Content Strategy Workflow'), 'content');
  assert.equal(kindForClickUpList('Process/System Creation Workflow'), 'process');
  assert.equal(kindForClickUpList('SA - Projects & Tasks'), 'tasks');
  const content = { id: 'p1', kind: 'content', statuses: WORKFLOWS.content };
  assert.equal(mapClickUpStatus(content, { status: 'idea', type: 'open' }).name, 'idea');
  assert.equal(mapClickUpStatus(content, { status: 'copy - in progress', type: 'custom' }).name, 'copy in progress', 'unknown custom status → first active one');
  assert.equal(mapClickUpStatus({ kind: 'tasks', statuses: [] }, { status: 'complete', type: 'closed' }).name, 'done', 'empty statuses fall back to the template');
  const row = itemFromClickUp({ id: 'p2', kind: 'tasks', statuses: [] }, { id: '86abc', name: 'Contact Submagic', status: { status: 'not started', type: 'open' }, priority: { priority: 'high' }, due_date: '1793523600000', tags: [{ name: 'Live' }] });
  assert.equal(row.status, 'to do');
  assert.equal(row.priority, 'high');
  assert.equal(row.clickup_id, '86abc');
  assert.equal(row.source, 'clickup');
  assert.deepEqual(row.tags, ['live']);
  assert.ok(row.due_at.startsWith('2026-'));
  assert.equal(statusesOf({ kind: 'nope' }).length, WORKFLOWS.tasks.length);
});

test('who sees what: super admins every space, managers the shared ones, others only spaces they were added to', async () => {
  world();
  const h = await work();
  let res = await call(h, '/api/work?view=spaces', { cookie: as('boss') });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).spaces.map((s) => s.slug), ['super-admin', 'jtg']);
  res = await call(h, '/api/work?view=spaces', { cookie: as('mgr') });
  assert.deepEqual((await res.json()).spaces.map((s) => s.slug), ['jtg']);
  res = await call(h, '/api/work?view=spaces', { cookie: as('am') });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).spaces, [], 'an account manager added to no space sees none');
  res = await call(h, '/api/work?view=spaces');
  assert.equal(res.status, 401);
  res = await call(h, '/api/work', post('mgr', { op: 'project', space: 'super-admin', name: 'Secret', kind: 'tasks' }));
  assert.equal(res.status, 404, 'a private space looks like no space to a manager');
});

test('projects and items: workflow statuses, closing, sub-items, assignees, audit', async () => {
  const b = world();
  const h = await work();
  let res = await call(h, '/api/work', post('boss', { op: 'project', space: 'super-admin', name: 'SA - Projects & Tasks', kind: 'tasks' }));
  assert.equal(res.status, 200);
  const project = (await res.json()).project;
  assert.deepEqual(project.statuses.map((s) => s.name), ['to do', 'in progress', 'waiting', 'in review', 'done']);

  res = await call(h, '/api/work', post('boss', { op: 'create', project: project.id, title: 'Cancel Canva trial', priority: 'high', due: '2026-12-15', assignees: [P.boss, P.mgr] }));
  assert.equal(res.status, 200);
  const item = (await res.json()).item;
  assert.equal(item.status, 'to do');
  assert.equal(item.status_type, 'open');
  assert.deepEqual(item.assignee_ids.sort(), [P.boss, P.mgr].sort());

  res = await call(h, '/api/work', post('boss', { op: 'create', project: project.id, title: 'Nobody', assignees: [P.gone] }));
  assert.equal(res.status, 400, 'inactive people can’t be assigned');
  res = await call(h, '/api/work', post('boss', { op: 'create', project: project.id, title: 'Bad date', due: 'soon' }));
  assert.equal(res.status, 400);

  res = await call(h, '/api/work', post('boss', { op: 'create', project: project.id, title: 'Export invoices', parent: item.id }));
  const child = (await res.json()).item;
  assert.equal(child.parent_id, item.id);

  res = await call(h, '/api/work', post('boss', { op: 'update', id: item.id, change: 'status', value: 'Shipped' }));
  assert.equal(res.status, 400, 'only the project’s statuses');
  res = await call(h, '/api/work', post('boss', { op: 'update', id: item.id, change: 'status', value: 'done' }));
  const closed = (await res.json()).item;
  assert.equal(closed.closed, true);
  assert.ok(closed.completed_at);
  res = await call(h, '/api/work', post('boss', { op: 'update', id: item.id, change: 'assignees', value: [P.boss] }));
  assert.deepEqual((await res.json()).item.assignee_ids, [P.boss]);
  assert.deepEqual(b.db['core.work_assignees'].filter((a) => a.item_id === item.id).map((a) => a.person_id), [P.boss]);

  res = await call(h, `/api/work?view=project&id=${project.id}`, { cookie: as('boss') });
  const listed = await res.json();
  assert.equal(listed.items.length, 2, 'a just-closed item still shows');

  res = await call(h, '/api/work', post('boss', { op: 'create', project: project.id, title: 'Renew domain' }));
  res = await call(h, '/api/work?view=spaces', { cookie: as('boss') });
  const sa = (await res.json()).spaces.find((s) => s.slug === 'super-admin').projects.find((p) => p.id === project.id);
  assert.deepEqual([sa.open, sa.by_status], [1, { 'to do': 1 }], 'the sidebar counts open top-level items only, by status');
  assert.equal(listed.project.id, project.id);
  // The menu's order: by rank, then A to Z, so lists of the same rank (the assistants' own) stay put.
  const model = b.db['core.work_projects'].find((p) => p.id === project.id);
  for (const [n, name] of ['Staff · VIDEO', 'Staff · AUDIT'].entries()) b.db['core.work_projects'].push({ ...model, id: `3f000000-0000-4000-8000-00000000000${n}`, name, sort: 120 });
  res = await call(h, '/api/work?view=spaces', { cookie: as('boss') });
  assert.deepEqual((await res.json()).spaces.find((s) => s.slug === 'super-admin').projects.filter((p) => p.sort === 120).map((p) => p.name), ['Staff · AUDIT', 'Staff · VIDEO']);

  res = await call(h, `/api/work?view=project&id=${project.id}`, { cookie: as('mgr') });
  assert.equal(res.status, 404, 'a manager can’t open a Super Admin project');
  res = await call(h, `/api/work?view=item&id=${item.id}`, { cookie: as('mgr') });
  assert.equal(res.status, 404);

  const actions = b.db['core.audit_log'].filter((a) => a.tool === 'work').map((a) => a.action);
  assert.deepEqual(actions, ['project_create', 'create', 'create', 'status', 'assign', 'create']);
  assert.ok(b.db['core.audit_log'].filter((a) => a.tool === 'work').every((a) => a.actor_person_id === P.boss));
});

test('the CRM link: an item points at a CRM record; the item shows its name; office tasks aren’t CRM records', async () => {
  world();
  const h = await work();
  const project = (await (await call(h, '/api/work', post('mgr', { op: 'project', space: 'jtg', name: 'JTG admin', kind: 'tasks' }))).json()).project;
  const item = (await (await call(h, '/api/work', post('mgr', { op: 'create', project: project.id, title: 'Rebrand kickoff deck' }))).json()).item;
  let res = await call(h, '/api/work', post('mgr', { op: 'link', id: item.id, record: T.deal }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).link.core_task_id, T.deal);
  res = await call(h, '/api/work', post('mgr', { op: 'link', id: item.id, record: T.officeTask }));
  assert.equal(res.status, 404);
  res = await call(h, '/api/work', post('mgr', { op: 'link', id: item.id }));
  assert.equal(res.status, 400);
  res = await call(h, '/api/work', post('mgr', { op: 'comment', id: item.id, text: '[LOG] Deck drafted — Morgan | 12/11/2026 | 1:00 PM' }));
  assert.equal((await res.json()).comment.is_log, true);

  res = await call(h, `/api/work?view=item&id=${item.id}`, { cookie: as('mgr') });
  const d = await res.json();
  assert.equal(d.links.length, 1);
  assert.equal(d.links[0].record.name, 'Acme rebrand (deal)');
  assert.equal(d.links[0].record.list, 'Master CRM Tasks');
  assert.equal(d.comments.length, 1);
});

test('My work: native items and copied CRM and office tasks, soonest due first, private spaces hidden', async () => {
  const b = world();
  const h = await work();
  const jtg = (await (await call(h, '/api/work', post('boss', { op: 'project', space: 'jtg', name: 'JTG admin', kind: 'tasks' }))).json()).project;
  const sa = (await (await call(h, '/api/work', post('boss', { op: 'project', space: 'super-admin', name: 'SA', kind: 'tasks' }))).json()).project;
  await call(h, '/api/work', post('boss', { op: 'create', project: jtg.id, title: 'Send JTG invoice', due: '2026-12-18', assignees: [P.mgr] }));
  await call(h, '/api/work', post('boss', { op: 'create', project: jtg.id, title: 'Someday', assignees: [P.mgr] }));
  await call(h, '/api/work', post('boss', { op: 'create', project: sa.id, title: 'SA secret', due: '2026-12-12', assignees: [P.mgr] }));

  let res = await call(h, '/api/work?view=mine', { cookie: as('mgr') });
  const mine = (await res.json()).items;
  assert.deepEqual(mine.map((i) => [i.source, i.title]), [
    ['work', 'Send JTG invoice'],
    ['crm', 'Harbor Bakery'],
    ['crm', 'Call Acme back'],
    ['work', 'Someday']
  ]);
  assert.equal(mine[2].status_type, 'active');
  assert.deepEqual(mine[2].record, { key: 'crm-tasks', id: mine[2].record.id }, 'a CRM task opens on its Core Sales page');
  assert.equal(mine[1].due_at, '2026-12-19T12:00:00.000Z', 'a lead shows by its next action date, in New York');
  assert.equal(mine[1].where, 'Leads · next action');
  assert.equal(mine[1].record.key, 'leads');
  assert.equal(mine[0].where, 'JTG › JTG admin');

  res = await call(h, '/api/work?view=mine', { cookie: as('boss') });
  const boss = (await res.json()).items;
  assert.deepEqual(boss.map((i) => [i.source, i.title]), [['crm', 'Not Morgan’s'], ['office', 'IRIS · Spring flyer']], 'each person sees only their own follow-ups');
  assert.ok(b.db['core.work_items'].length === 3);
});

test('ClickUp features: checklist, time, watchers, custom fields, estimates, repeats, the ClickUp link', async () => {
  const b = world();
  const h = await work();
  assert.equal(nextDate('2026-01-31T12:00:00.000Z', 'weekly'), '2026-02-07T12:00:00.000Z');
  assert.equal(nextDate(null, 'daily'), null);
  // Weekdays skip the weekend; a time of day keeps New York's clock across the change to summer time.
  assert.equal(nextDate('2026-12-18T22:40:00.000Z', 'weekdays', true), '2026-12-21T22:40:00.000Z', 'Friday → Monday');
  assert.equal(nextDate('2026-12-15T22:40:00.000Z', 'weekdays', true), '2026-12-16T22:40:00.000Z');
  assert.equal(nextDate('2027-03-13T12:40:00.000Z', 'daily', true), '2027-03-14T11:40:00.000Z', '7:40 am stays 7:40 am');
  assert.equal(nextDate('2027-11-06T12:40:00.000Z', 'daily', true), '2027-11-07T13:40:00.000Z', 'and back in November');
  assert.equal(nextDate('2027-03-13T12:00:00.000Z', 'daily'), '2027-03-14T12:00:00.000Z', 'a day-only item stays at noon UTC');
  assert.equal(nextDate('2027-01-31T12:00:00.000Z', 'monthly'), '2027-02-28T12:00:00.000Z', 'kept to the month');
  assert.equal(nextDate('2028-02-29T12:00:00.000Z', 'yearly'), '2029-02-28T12:00:00.000Z');
  // An office duty skips the runs already missed; anything else moves on one step.
  const duty = { due_at: '2026-12-01T12:40:00.000Z', due_has_time: true, recurrence: 'weekdays', fields: { office_duty: 'morning-brief' } };
  assert.equal(nextDates(duty, Date.parse('2026-12-14T20:00:00Z')).due_at, '2026-12-15T12:40:00.000Z');
  assert.equal(nextDates({ ...duty, fields: {} }, Date.parse('2026-12-14T20:00:00Z')).due_at, '2026-12-02T12:40:00.000Z');
  assert.equal(fieldValue({ type: 'url' }, 'javascript:alert(1)'), undefined, 'only https links');
  assert.equal(fieldValue({ type: 'select', options: ['A'] }, 'B'), undefined);
  assert.equal(clickUpUrl({ source: 'clickup', clickup_id: '86e2gktxr' }), 'https://app.clickup.com/t/86e2gktxr');
  assert.equal(clickUpUrl({ source: 'native', clickup_id: null, mkc_id: 'mkc2r7xk9qa' }), null, 'one made here has no page there, whatever its ID looks like');

  const project = (await (await call(h, '/api/work', post('mgr', { op: 'project', space: 'jtg', name: 'JTG admin', kind: 'tasks' }))).json()).project;
  let res = await call(h, '/api/work', post('mgr', { op: 'fields', project: project.id, fields: [{ name: 'Client budget', type: 'money' }, { name: 'Channel', type: 'select', options: ['Email', 'Social'] }] }));
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).project.fields.map((f) => f.key), ['client_budget', 'channel']);
  res = await call(h, '/api/work', post('mgr', { op: 'fields', project: project.id, fields: [{ name: 'Oops', type: 'formula' }] }));
  assert.equal(res.status, 400);

  const item = (await (await call(h, '/api/work', post('mgr', { op: 'create', project: project.id, title: 'Weekly report', due: '2026-12-14', recurrence: 'weekly', assignees: [P.mgr] }))).json()).item;
  res = await call(h, '/api/work', post('mgr', { op: 'update', id: item.id, change: 'field', value: { key: 'channel', value: 'Email' } }));
  assert.deepEqual((await res.json()).item.fields, { channel: 'Email' });
  res = await call(h, '/api/work', post('mgr', { op: 'update', id: item.id, change: 'field', value: { key: 'channel', value: 'Fax' } }));
  assert.equal(res.status, 400);
  res = await call(h, '/api/work', post('mgr', { op: 'update', id: item.id, change: 'estimate', value: 90 }));
  assert.equal((await res.json()).item.time_estimate_min, 90);
  // A reminder: a moment still ahead, or none. A new one is not yet given.
  const soon = new Date(Date.now() + 3600_000).toISOString();
  res = await call(h, '/api/work', post('mgr', { op: 'update', id: item.id, change: 'remind', value: soon }));
  assert.deepEqual(await res.json().then((r) => [r.item.remind_at, r.item.reminded_at]), [soon, null]);
  assert.equal((await call(h, '/api/work', post('mgr', { op: 'update', id: item.id, change: 'remind', value: '2026-01-01T09:00:00Z' }))).status, 400);
  assert.equal((await (await call(h, '/api/work', post('mgr', { op: 'update', id: item.id, change: 'remind', value: null }))).json()).item.remind_at, null);

  res = await call(h, '/api/work', post('mgr', { op: 'checklist', id: item.id, action: 'add', text: 'Pull the numbers' }));
  const line = (await res.json()).result;
  res = await call(h, '/api/work', post('mgr', { op: 'checklist', id: item.id, action: 'toggle', entry: line.id }));
  assert.equal((await res.json()).result.done, true);

  res = await call(h, '/api/work', post('mgr', { op: 'time', id: item.id, minutes: 45, note: 'Drafting', day: '2026-12-11' }));
  const entry = (await res.json()).result;
  assert.equal(entry.minutes, 45);
  res = await call(h, '/api/work', post('mgr', { op: 'time', id: item.id, minutes: 2000 }));
  assert.equal(res.status, 400);
  res = await call(h, '/api/work', post('boss', { op: 'time', id: item.id, minutes: 15 }));
  const bossEntry = (await res.json()).result;
  res = await call(h, '/api/work', post('mgr', { op: 'time', id: item.id, action: 'remove', entry: bossEntry.id }));
  assert.equal(res.status, 403, 'a manager can’t remove someone else’s time');

  res = await call(h, '/api/work', post('mgr', { op: 'watch', id: item.id, on: true }));
  assert.equal((await res.json()).watching, true);

  res = await call(h, `/api/work?view=item&id=${item.id}`, { cookie: as('mgr') });
  const d = await res.json();
  assert.equal(d.checklist.length, 1);
  assert.equal(d.time.total_min, 60);
  assert.deepEqual(d.item.watcher_ids, [P.mgr]);
  assert.equal(d.project.fields.length, 2);

  res = await call(h, '/api/work', post('mgr', { op: 'update', id: item.id, change: 'status', value: 'done' }));
  const done = (await res.json()).item;
  assert.ok(done.next_id, 'closing a repeating item makes the next one');
  const next = b.db['core.work_items'].find((i) => i.id === done.next_id);
  assert.equal(next.status, 'to do');
  assert.equal(next.due_at, '2026-12-21T12:00:00.000Z');
  assert.deepEqual(next.fields, { channel: 'Email', repeat_of: item.id });
  assert.deepEqual(b.db['core.work_assignees'].filter((a) => a.item_id === next.id).map((a) => a.person_id), [P.mgr]);
  assert.deepEqual(b.db['core.work_checklist'].filter((c) => c.item_id === next.id).map((c) => c.done), [false]);

  res = await call(h, '/api/work?view=people', { cookie: as('mgr') });
  assert.deepEqual((await res.json()).people.map((p) => p.name), ['Avery Account', 'Bea Boss', 'Morgan Manager']);
});

test('search: Work items in spaces you can see and Sales records by name, open first', async () => {
  world();
  const h = await work();
  const { searchTerm } = await import('../lib/search.js');
  assert.equal(searchTerm(' acme*,(x) '), 'acme x', 'filter characters are taken out');
  const jtg = (await (await call(h, '/api/work', post('boss', { op: 'project', space: 'jtg', name: 'JTG admin', kind: 'tasks' }))).json()).project;
  const sa = (await (await call(h, '/api/work', post('boss', { op: 'project', space: 'super-admin', name: 'SA', kind: 'tasks' }))).json()).project;
  await call(h, '/api/work', post('boss', { op: 'create', project: jtg.id, title: 'Email Acme the invoice' }));
  await call(h, '/api/work', post('boss', { op: 'create', project: sa.id, title: 'Acme secret plan' }));

  let res = await call(h, '/api/work?view=search&q=acme', { cookie: as('mgr') });
  assert.equal(res.status, 200);
  let r = await res.json();
  assert.deepEqual(r.work.map((i) => [i.title, i.where]), [['Email Acme the invoice', 'JTG › JTG admin']], 'a private space stays hidden from a manager');
  assert.deepEqual(r.sales.map((s) => [s.name, s.key]).sort(), [['Acme rebrand (deal)', 'crm-tasks'], ['Call Acme back', 'crm-tasks']]);

  r = await (await call(h, '/api/work?view=search&q=ACME', { cookie: as('boss') })).json();
  assert.equal(r.work.length, 2, 'a super admin sees every space, and case does not matter');

  r = await (await call(h, '/api/work?view=search&q=a', { cookie: as('mgr') })).json();
  assert.deepEqual([r.work.length, r.sales.length], [0, 0], 'one letter finds nothing');
  r = await (await call(h, '/api/work?view=search&q=acme', { cookie: as('am') })).json();
  assert.deepEqual([r.work.length, r.sales.length], [0, 0], 'an account manager in no space finds nothing, and never Sales records');
});

test('brand teams: a super admin adds account managers to a shared space; they work there and nowhere else', async () => {
  const b = world();
  const h = await work();
  const jtg = (await (await call(h, '/api/work', post('boss', { op: 'project', space: 'jtg', name: 'JTG admin', kind: 'tasks' }))).json()).project;
  const sa = (await (await call(h, '/api/work', post('boss', { op: 'project', space: 'super-admin', name: 'SA', kind: 'tasks' }))).json()).project;
  const item = (await (await call(h, '/api/work', post('boss', { op: 'create', project: jtg.id, title: 'Update the JTG price sheet', assignees: [P.am] }))).json()).item;
  await call(h, '/api/work', post('boss', { op: 'create', project: sa.id, title: 'Private plan' }));

  let res = await call(h, `/api/work?view=members&id=${S.jtg}`, { cookie: as('mgr') });
  assert.equal(res.status, 403, 'only super admins choose space members');
  res = await call(h, `/api/work?view=members&id=${S.sa}`, { cookie: as('boss') });
  assert.equal(res.status, 400, 'the private space stays with super admins');
  res = await call(h, `/api/work?view=members&id=${S.jtg}`, { cookie: as('boss') });
  let m = await res.json();
  assert.equal(m.ready, true);
  assert.deepEqual(m.people.map((p) => [p.name, p.role, p.member]), [['Avery Account', 'account_manager', false]], 'only account managers and supervisors are offered');

  res = await call(h, '/api/work', post('boss', { op: 'members', space: S.jtg, people: [P.mgr] }));
  assert.equal(res.status, 400, 'managers already see shared spaces');
  res = await call(h, '/api/work', post('boss', { op: 'members', space: S.jtg, people: [P.am] }));
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).people.map((p) => p.member), [true]);
  res = await call(h, '/api/work?view=spaces', { cookie: as('boss') });
  assert.equal((await res.json()).spaces.find((s) => s.slug === 'jtg').members, 1);

  res = await call(h, '/api/work?view=spaces', { cookie: as('am') });
  assert.deepEqual((await res.json()).spaces.map((s) => s.slug), ['jtg']);
  res = await call(h, '/api/work?view=mine', { cookie: as('am') });
  m = await res.json();
  assert.deepEqual(m.items.map((i) => [i.source, i.title]), [['work', 'Update the JTG price sheet']], 'My work holds Work items only, no Sales records');
  res = await call(h, '/api/work', post('am', { op: 'update', id: item.id, change: 'status', value: 'in progress' }));
  assert.equal(res.status, 200, 'they can work on items in the space');
  res = await call(h, '/api/work', post('am', { op: 'create', project: jtg.id, title: 'Ask for the new logo' }));
  assert.equal(res.status, 200);
  res = await call(h, '/api/work', post('am', { op: 'project', space: 'jtg', name: 'Mine', kind: 'tasks' }));
  assert.equal(res.status, 403, 'new projects are for managers');
  res = await call(h, '/api/work', post('am', { op: 'fields', project: jtg.id, fields: [] }));
  assert.equal(res.status, 403, 'custom fields are for managers');
  res = await call(h, `/api/work?view=project&id=${sa.id}`, { cookie: as('am') });
  assert.equal(res.status, 404, 'the private space doesn’t exist for them');
  const r = await (await call(h, '/api/work?view=search&q=price', { cookie: as('am') })).json();
  assert.deepEqual(r.work.map((i) => i.title), ['Update the JTG price sheet']);

  res = await call(h, '/api/work', post('boss', { op: 'members', space: S.jtg, people: [] }));
  assert.equal(res.status, 200);
  res = await call(h, '/api/work?view=spaces', { cookie: as('am') });
  assert.deepEqual((await res.json()).spaces, [], 'taken off the space, they see it no more');
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'space_members'));
});

test('private spaces: members only (any role), a super admin chooses them; the Super Admin space stays locked', async () => {
  const b = world();
  const h = await work();
  const made = await (await call(h, '/api/work', post('boss', { op: 'space', name: 'Private Brand', private: true }))).json();
  const space = made.space || made;
  assert.ok(space.id && space.private);
  const pr = (await (await call(h, '/api/work', post('boss', { op: 'project', space: space.slug, name: 'Plans', kind: 'tasks' }))).json()).project;
  await call(h, '/api/work', post('boss', { op: 'create', project: pr.id, title: 'A private plan' }));
  const slugs = async (who) => (await (await call(h, '/api/work?view=spaces', { cookie: as(who) })).json()).spaces.map((s) => s.slug);
  assert.ok(!(await slugs('mgr')).includes(space.slug), 'managers don’t see a private space they’re not in');
  const m = await (await call(h, `/api/work?view=members&id=${space.id}`, { cookie: as('boss') })).json();
  assert.deepEqual(m.people.map((p) => p.role).sort(), ['account_manager', 'manager', 'super_admin'], 'a private space offers managers too, and super admins for when it is made members-only');
  assert.equal((await call(h, '/api/work', post('boss', { op: 'members', space: space.id, people: [P.mgr] }))).status, 200);
  assert.ok((await slugs('mgr')).includes(space.slug), 'a member manager sees it');
  assert.equal((await call(h, `/api/work?view=project&id=${pr.id}`, { cookie: as('mgr') })).status, 200);
  assert.ok(!(await slugs('am')).includes(space.slug));
  assert.equal((await call(h, `/api/work?view=project&id=${pr.id}`, { cookie: as('am') })).status, 404);
  const found = await (await call(h, '/api/work?view=search&q=private', { cookie: as('mgr') })).json();
  assert.deepEqual(found.work.map((i) => i.title), ['A private plan']);
  // The Super Admin space can't take members, so nobody but super admins ever sees it.
  assert.equal((await call(h, `/api/work?view=members&id=${S.sa}`, { cookie: as('boss') })).status, 400);
  b.db['core.work_space_members'].push({ space_id: S.sa, person_id: P.mgr });
  assert.ok(!(await slugs('mgr')).includes('super-admin'), 'even if a row were added by hand');
});

test('brand teams before migration 013: account managers are in no space, and nothing breaks', async () => {
  const { loadWorkAccess, canSeeSpace } = await import('../lib/work.js');
  const broken = { select: async () => { throw new Error('relation "core.work_space_members" does not exist'); } };
  const s = await loadWorkAccess({ role: 'account_manager', personId: P.am }, broken);
  assert.equal(s.workSpaceIds.size, 0);
  assert.equal(canSeeSpace(s, { id: S.jtg, private: false, archived: false }), false);
  const m = await loadWorkAccess({ role: 'manager', personId: P.mgr }, broken);
  assert.equal(canSeeSpace(m, { id: S.jtg, private: false, archived: false }), true, 'managers don’t need the table');
});

test('duplicate and move: a copy with its checklist unticked; a move takes sub-items and keeps what fits', async () => {
  const b = world();
  const h = await work();
  const jtg = (await (await call(h, '/api/work', post('boss', { op: 'project', space: 'jtg', name: 'JTG admin', kind: 'tasks' }))).json()).project;
  const ideas = (await (await call(h, '/api/work', post('boss', { op: 'project', space: 'jtg', name: 'JTG ideas', kind: 'ideas' }))).json()).project;
  const sa = (await (await call(h, '/api/work', post('boss', { op: 'project', space: 'super-admin', name: 'SA', kind: 'tasks' }))).json()).project;
  await call(h, '/api/work', post('boss', { op: 'fields', id: jtg.id, fields: [{ name: 'Budget', type: 'money' }] }));
  const item = (await (await call(h, '/api/work', post('boss', { op: 'create', project: jtg.id, title: 'Plan the launch', priority: 'high', due: '2026-12-20', assignees: [P.mgr], tags: ['launch'] }))).json()).item;
  await call(h, '/api/work', post('boss', { op: 'update', id: item.id, change: 'status', value: 'in progress' }));
  const line = (await (await call(h, '/api/work', post('boss', { op: 'checklist', id: item.id, action: 'add', text: 'Book the room' }))).json()).result;
  await call(h, '/api/work', post('boss', { op: 'checklist', id: item.id, action: 'toggle', entry: line.id }));
  await call(h, '/api/work', post('boss', { op: 'comment', id: item.id, text: 'Stays with the original' }));
  const child = (await (await call(h, '/api/work', post('boss', { op: 'create', project: jtg.id, title: 'Draft the email', parent: item.id }))).json()).item;

  let res = await call(h, '/api/work', post('mgr', { op: 'duplicate', id: item.id }));
  assert.equal(res.status, 200);
  const copy = (await res.json()).item;
  assert.deepEqual([copy.title, copy.status, copy.priority, copy.project_id, copy.tags], ['Plan the launch (copy)', 'in progress', 'high', jtg.id, ['launch']]);
  assert.deepEqual(copy.assignee_ids, [P.mgr]);
  assert.deepEqual(b.db['core.work_checklist'].filter((c) => c.item_id === copy.id).map((c) => [c.body, c.done]), [['Book the room', false]]);
  assert.equal(b.db['core.work_comments'].filter((c) => c.item_id === copy.id).length, 0, 'comments stay with the original');
  assert.equal(b.db['core.work_items'].filter((i) => i.parent_id === copy.id).length, 0, 'sub-items stay with the original');

  res = await call(h, '/api/work', post('boss', { op: 'update', id: child.id, change: 'project', value: ideas.id }));
  assert.equal(res.status, 400, 'a sub-item moves with its parent');
  res = await call(h, '/api/work', post('mgr', { op: 'update', id: item.id, change: 'project', value: sa.id }));
  assert.equal(res.status, 404, 'a manager can’t move an item into a private space');

  const before = b.db['core.work_items'].find((i) => i.id === item.id);
  before.fields = { budget: 500, gone_field: 'x' };
  res = await call(h, '/api/work', post('boss', { op: 'update', id: item.id, change: 'project', value: ideas.id }));
  assert.equal(res.status, 200);
  const moved = (await res.json()).item;
  assert.equal(moved.project_id, ideas.id);
  assert.equal(moved.status, 'idea', 'no status of the same name there, so it takes the first one');
  assert.deepEqual(moved.fields, {}, 'custom fields the new project doesn’t have are dropped');
  const kid = b.db['core.work_items'].find((i) => i.id === child.id);
  assert.deepEqual([kid.project_id, kid.status], [ideas.id, 'idea'], 'its sub-items go with it');
  res = await call(h, '/api/work', post('boss', { op: 'update', id: copy.id, change: 'project', value: sa.id }));
  assert.equal((await res.json()).item.status, 'in progress', 'a status of the same name is kept');
  assert.equal(b.db['core.audit_log'].filter((a) => a.action === 'move').length, 2);
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'duplicate'));
});

test('archiving projects: only empty of open items, never an office desk place, and restore brings it back', async () => {
  const b = world();
  const api = await work();
  const make = async (name, space = 'jtg') => (await (await call(api, '/api/work', post('boss', { op: 'project', space, name, kind: 'tasks' }))).json()).project;
  const empty = await make('Old imports');
  const busy = await make('Live work');
  await call(api, '/api/work', post('boss', { op: 'create', project: busy.id, title: 'Still open' }));
  const desk = await make('Digital Team · Requests', 'super-admin');
  b.db['core.office_places'] = [{ key: 'requests', project_id: desk.id }];

  // Account managers can't; a busy project or an office desk place is refused, with the reason.
  assert.equal((await call(api, '/api/work', post('am', { op: 'project_archive', project: empty.id }))).status, 403);
  let res = await call(api, '/api/work', post('mgr', { op: 'project_archive', project: busy.id }));
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /still has open items/);
  res = await call(api, '/api/work', post('boss', { op: 'project_archive', project: desk.id }));
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /office desk/);

  // The space shows the desk badge flag and, after archiving, the archived count.
  let spaces = (await (await call(api, '/api/work?view=spaces', { cookie: as('boss') })).json()).spaces;
  assert.equal(spaces.find((s) => s.slug === 'super-admin').projects.find((p) => p.id === desk.id).desk, 'requests');
  res = await call(api, '/api/work', post('mgr', { op: 'project_archive', project: empty.id }));
  assert.equal(res.status, 200);
  spaces = (await (await call(api, '/api/work?view=spaces', { cookie: as('mgr') })).json()).spaces;
  const jtg = spaces.find((s) => s.slug === 'jtg');
  assert.ok(!jtg.projects.some((p) => p.id === empty.id), 'gone from the space');
  assert.equal(jtg.archived_projects, 1);
  assert.equal((await call(api, `/api/work?view=project&id=${empty.id}`, { cookie: as('mgr') })).status, 404);

  const list = await (await call(api, `/api/work?view=archived&id=${S.jtg}`, { cookie: as('mgr') })).json();
  assert.deepEqual(list.projects.map((p) => [p.name, p.items]), [['Old imports', 0]]);
  assert.equal((await call(api, `/api/work?view=archived&id=${S.jtg}`, { cookie: as('am') })).status, 403);

  res = await call(api, '/api/work', post('mgr', { op: 'project_archive', project: empty.id, archived: false }));
  assert.equal(res.status, 200);
  assert.equal((await call(api, `/api/work?view=project&id=${empty.id}`, { cookie: as('mgr') })).status, 200, 'restored as it was');
  const actions = b.db['core.audit_log'].filter((a) => a.tool === 'work' && /^project_(archive|restore)$/.test(a.action)).map((a) => a.action);
  assert.deepEqual(actions, ['project_archive', 'project_restore']);
});
