import test from 'node:test';
import assert from 'node:assert/strict';
import { sendWorkReminders, planWorkReminders, dueDay, itemLine } from '../lib/work-reminders.js';

// Invented people and items only.
const P = { ana: 'aaaaaaaa-0000-4000-8000-000000000001', bo: 'aaaaaaaa-0000-4000-8000-000000000002', cy: 'aaaaaaaa-0000-4000-8000-000000000003' };
const NOW = Date.parse('2026-03-10T14:00:00Z'); // 10:00 AM in New York, March 10

function fakeDb(tables) {
  return {
    async select(schema, table, query) {
      const rows = tables[`${schema}.${table}`] || [];
      const inMatch = /(?:^|&)(id|item_id)=in\.\(([^)]*)\)/.exec(query);
      let out = rows;
      if (inMatch) { const ids = inMatch[2].split(','); out = out.filter((r) => ids.includes(r[inMatch[1]])); }
      if (/closed=eq\.false/.test(query)) out = out.filter((r) => !r.closed);
      const lt = /due_at=lt\.([^&]+)/.exec(query);
      if (lt) out = out.filter((r) => r.due_at && r.due_at < lt[1]);
      if (/active=eq\.true/.test(query)) out = out.filter((r) => r.active);
      return out;
    }
  };
}

test('work reminders: due day for date-only and timed items, in New York', () => {
  assert.equal(dueDay({ due_at: '2026-03-10T00:00:00.000Z', due_has_time: false }), '2026-03-10');
  assert.equal(dueDay({ due_at: '2026-03-11T02:00:00.000Z', due_has_time: true }), '2026-03-10', '10 PM in New York');
  assert.equal(dueDay({ due_at: null }), null);
  assert.equal(itemLine({ title: 'Brief', due_at: '2026-03-08T00:00:00.000Z' }, 'Launch', '2026-03-10'), 'Brief (Launch): overdue by 2 days');
  assert.equal(itemLine({ title: 'Call', due_at: '2026-03-10T19:00:00.000Z', due_has_time: true }, 'Launch', '2026-03-10'), 'Call (Launch): due today at 3:00 PM');
});

test('work reminders: one email per person, overdue and due today only, open items in live projects', async () => {
  const items = [
    { id: 'i1', project_id: 'p1', title: 'Write the brief', due_at: '2026-03-08T00:00:00.000Z', due_has_time: false },
    { id: 'i2', project_id: 'p1', title: 'Client call', due_at: '2026-03-10T19:00:00.000Z', due_has_time: true },
    { id: 'i3', project_id: 'p1', title: 'Next week', due_at: '2026-03-17T00:00:00.000Z', due_has_time: false },
    { id: 'i4', project_id: 'p1', title: 'Done already', due_at: '2026-03-09T00:00:00.000Z', closed: true },
    { id: 'i5', project_id: 'p2', title: 'In an archived project', due_at: '2026-03-09T00:00:00.000Z' },
    { id: 'i6', project_id: 'p1', title: 'Late tonight', due_at: '2026-03-11T03:30:00.000Z', due_has_time: true }
  ];
  const db = fakeDb({
    'core.work_items': items,
    'core.work_projects': [{ id: 'p1', name: 'Launch', archived: false }, { id: 'p2', name: 'Old', archived: true }],
    'core.work_assignees': [
      { item_id: 'i1', person_id: P.ana }, { item_id: 'i2', person_id: P.ana }, { item_id: 'i3', person_id: P.ana },
      { item_id: 'i4', person_id: P.bo }, { item_id: 'i5', person_id: P.bo }, { item_id: 'i6', person_id: P.bo },
      { item_id: 'i1', person_id: P.cy }
    ],
    'core.people': [
      { id: P.ana, full_name: 'Ana Test', email: 'ana@team.test', active: true },
      { id: P.bo, full_name: 'Bo Test', email: 'bo@team.test', active: true },
      { id: P.cy, full_name: 'Cy Gone', email: 'cy@team.test', active: false }
    ]
  });
  const sent = [];
  const env = { RESEND_API_KEY: 'test-key', FROM_EMAIL: 'core@team.test', MANAGER_URL: 'https://core.team.test' };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { sent.push(JSON.parse(opts.body)); return new Response(JSON.stringify({ id: 'x' }), { status: 200 }); };
  try {
    const out = await sendWorkReminders({ db, env, now: NOW });
    assert.deepEqual(out, { people: 2, items: 3, emails: 2 });
  } finally { globalThis.fetch = realFetch; }
  const ana = sent.find((m) => m.to.includes('ana@team.test') || m.to === 'ana@team.test');
  assert.equal(ana.subject, 'Your Work today: 1 overdue, 1 due today');
  assert.match(ana.text, /- Write the brief \(Launch\): overdue by 2 days\n- Client call \(Launch\): due today at 3:00 PM/);
  assert.ok(!/Next week/.test(ana.text));
  const bo = sent.find((m) => String(m.to).includes('bo@team.test'));
  assert.equal(bo.subject, 'Your Work today: 1 due today');
  assert.match(bo.text, /Late tonight \(Launch\): due today at 11:30 PM/);
  assert.ok(!sent.some((m) => String(m.to).includes('cy@team.test')), 'inactive people get nothing');
});

test('work reminders: nothing due means no email', async () => {
  const out = await sendWorkReminders({ db: fakeDb({}), env: {}, now: NOW });
  assert.deepEqual(out, { people: 0, items: 0, emails: 0 });
});

test('work reminders: off in the daily job until a super admin switches them on', async () => {
  const { runDaily } = await import('../lib/daily.js');
  const base = { 'frontrow.settings': [{ key: 'reminders', value: false }, { key: 'digest_weekday', value: 9 }, { key: 'report_day', value: 99 }] };
  const off = await runDaily({ db: fakeDb(base), env: {}, now: NOW });
  assert.equal(off.work, null);
  const on = fakeDb({ 'frontrow.settings': [...base['frontrow.settings'], { key: 'work_reminders', value: true }] });
  const res = await runDaily({ db: on, env: {}, now: NOW });
  assert.deepEqual(res.work, { people: 0, items: 0, emails: 0 });
});

test('work reminders: the preview shows the same emails and sends nothing', async () => {
  const db = fakeDb({
    'core.work_items': [
      { id: 'i1', project_id: 'p1', title: 'Write the brief', due_at: '2026-03-08T00:00:00.000Z', due_has_time: false },
      { id: 'i2', project_id: 'p1', title: 'Nobody has this', due_at: '2026-03-09T00:00:00.000Z', due_has_time: false },
      { id: 'i3', project_id: 'p1', title: 'Demo item', due_at: '2026-03-10T00:00:00.000Z', due_has_time: false },
      { id: 'i9', project_id: 'p9', title: 'An idea with a date', due_at: '2026-03-09T00:00:00.000Z', due_has_time: false }
    ],
    'core.work_projects': [{ id: 'p1', name: 'Launch', archived: false }, { id: 'p9', name: 'Lightbulb', kind: 'ideas', archived: false }],
    'core.work_assignees': [{ item_id: 'i1', person_id: P.ana }, { item_id: 'i3', person_id: P.bo }, { item_id: 'i9', person_id: P.ana }],
    'core.people': [
      { id: P.ana, full_name: 'Ana Test', email: 'ana@team.test', active: true },
      { id: P.bo, full_name: 'Bo Demo', email: 'bo@demo.example', active: true }
    ]
  });
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response('{}', { status: 200 }); };
  let plan;
  try { plan = await planWorkReminders({ db, env: { RESEND_API_KEY: 'test-key', FROM_EMAIL: 'core@team.test' }, now: NOW }); }
  finally { globalThis.fetch = realFetch; }
  assert.equal(calls, 0, 'a preview never sends');
  assert.equal(plan.today, '2026-03-10');
  assert.deepEqual(plan.emails.map((e) => [e.person.name, e.subject, e.lines]), [['Ana Test', 'Your Work today: 1 overdue', ['Write the brief (Launch): overdue by 2 days']]]);
  assert.equal(plan.unassigned, 1, 'items due with nobody assigned are counted, since nobody is told');
  assert.deepEqual(plan.skipped, [{ name: 'Bo Demo', items: 1, reason: 'No email address that takes mail.' }]);
});
