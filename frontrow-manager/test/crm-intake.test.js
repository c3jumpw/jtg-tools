// MKC Core: keys for other MKC services (sql/017) and the CRM's web-form intake (lib/crm-intake.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { F } = await import('../lib/crm-intake.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001', mgr: 'aaaaaaaa-0000-4000-8000-000000000002' };
const L = { leads: 'b1000000-0000-4000-8000-000000000001', contacts: 'b1000000-0000-4000-8000-000000000002', tasks: 'b1000000-0000-4000-8000-000000000003' };
const T = { lead: 'c1000000-0000-4000-8000-000000000001', contact: 'c1000000-0000-4000-8000-000000000002' };
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const post = (who, body) => ({ method: 'POST', cookie: as(who), body });
const statuses = [{ name: 'new lead', type: 'open' }, { name: 'contacted', type: 'custom' }, { name: 'closed', type: 'closed' }];
const field = (id, name, type, value) => ({ id, name, type, value });

function world({ home = 'core' } = {}) {
  const list = (id, kind, name, i) => ({ id, clickup_list_id: `90171047780${i}`, name, kind, staff_code: null, statuses, active: true, home, synced_at: new Date().toISOString() });
  const b = fakeBackend({
    sqlPath: SQL,
    seed: {
      'core.people': [
        { id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true },
        { id: P.mgr, email: 'mgr@mkc.test', full_name: 'Max Manager', active: true }
      ],
      'core.tool_access': [{ person_id: P.mgr, tool: 'frontrow', role: 'manager' }],
      'core.sessions': ['boss', 'mgr'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: future() })),
      'core.lists': [list(L.leads, 'crm_leads', 'Leads', 1), list(L.contacts, 'crm_contacts', 'Contacts', 2), list(L.tasks, 'crm_tasks', 'Master CRM Tasks', 3)],
      'core.tasks': [
        { id: T.lead, clickup_id: 'lead0001', list_id: L.leads, name: 'Old Lead', status: 'new lead', status_type: 'open', closed: false, gone: false, archived: false, parent_clickup_id: null, custom_fields: [
          field(F.FIRST_NAME, 'First Name', 'short_text', 'Old'), field(F.PRIMARY_EMAIL, 'Primary Contact Email', 'email', 'old@lead.test'),
          field(F.PHONE, 'Phone', 'phone', '+16785550100'), field(F.BRANCH, 'Branch', 'labels', ['JTG']),
          field(F.LEAD_SOURCE, 'Lead Source', 'labels', ['Opted-In']), field(F.LAST_NAME, 'Last Name', 'short_text', 'Lead'),
          field(F.RECENT_OPTIN, 'Recent Opt-in Action', 'short_text', 'JTG · Contact form (Dec 1, 2026)'), field(F.NEXT_ACTION_DATE, 'Next Action Date', 'date', 1764000000000),
          field(F.LEAD_SOURCE_NOTES, 'Lead Source Notes', 'text', 'From the site'), field(F.LEAD_CONTACT_TYPE, 'Lead/Contact Type', 'labels', ['Prospect'])
        ] },
        { id: T.contact, clickup_id: 'cont0001', list_id: L.contacts, name: 'Dana Client', status: 'new lead', status_type: 'open', closed: false, gone: false, archived: false, parent_clickup_id: null, custom_fields: [
          field(F.PRIMARY_EMAIL, 'Primary Contact Email', 'email', 'dana@client.test'), field(F.PHONE, 'Phone', 'phone', '(678) 555-0142'),
          field(F.BRANCH, 'Branch', 'labels', ['F5']), field(F.EMAIL_2, 'Email 2', 'email', ''), field(F.FIRST_NAME, 'First Name', 'short_text', '')
        ] }
      ]
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', SITE_URL: 'https://manager.test', CRON_SECRET: 'cron-secret-123', GEMINI_API_KEY: '' });
  return b;
}
const load = async () => ({ coreSync: (await import('../api/core-sync.js')).default, intake: (await import('../api/core-intake.js')).default });
const send = async (api, path, opts) => { const r = await call(api, path, opts); return { status: r.status, body: await r.json() }; };
const hit = (r, key, body) => r.intake.fetch(new Request('https://manager.test/api/core-intake', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })).then(async (x) => ({ status: x.status, body: await x.json() }));
const activity = (ref, person, extra = {}) => ({
  op: 'activity', ref, person,
  comment: '[ACTIVITY: JTG · Updates sign-up]\nSigned up for Jump Tech Group updates.\nSystemé tag: JTG · Updates sign-up',
  lead_note: 'First came in through JTG · Updates sign-up on Dec 15, 2026.',
  ctx: { branch: 'JTG', contact_type: 'Prospect', lead_source: 'opted-in', notes: 'Jump Tech Group · Updates sign-up on Dec 15, 2026', optin: 'JTG · Updates sign-up (Dec 15, 2026)', when: '2026-12-15T15:00:00.000Z' },
  ...extra
});
const valueOf = (t, id) => ((t.custom_fields || []).find((f) => f.id === id) || {}).value;

test('a key is made by a super admin, shown once, kept as a fingerprint, and one per purpose', async () => {
  const b = world();
  const r = await load();
  let res = await send(r.coreSync, '/api/core-sync', post('mgr', { op: 'key_create', purpose: 'crm-intake' }));
  assert.equal(res.status, 403, 'super admins only');
  res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'key_create', purpose: 'crm-intake' }));
  assert.equal(res.status, 200);
  const first = res.body.key;
  assert.match(first, /^mkc_[0-9a-f]{48}$/);
  assert.match(res.body.where, /MKC_CORE_INTAKE_KEY/);
  assert.equal(b.db['core.api_keys'][0].key_hash, sha(first), 'only the fingerprint is kept');
  assert.ok(!JSON.stringify(b.db['core.api_keys']).includes(first));

  res = await send(r.coreSync, '/api/core-sync', { cookie: as('boss') });
  const shown = res.body.keys.keys.find((k) => k.purpose === 'crm-intake');
  assert.equal(shown.live.hint, first.slice(-4));
  assert.ok(!JSON.stringify(res.body).includes(first), 'the settings page never shows the key again');

  assert.equal((await hit(r, first, activity('k1', { email: 'new@person.test' }))).status, 200);
  res = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'key_create', purpose: 'crm-intake' }));
  const second = res.body.key;
  assert.equal((await hit(r, first, activity('k2', { email: 'new@person.test' }))).status, 401, 'a new key stops the old one');
  assert.equal((await hit(r, second, activity('k3', { email: 'new@person.test' }))).status, 200);
  assert.ok(b.db['core.api_keys'].find((k) => k.key_hash === sha(second)).last_used_at, 'last used is kept');
  await send(r.coreSync, '/api/core-sync', post('boss', { op: 'key_revoke', purpose: 'crm-intake' }));
  assert.equal((await hit(r, second, activity('k4', { email: 'new@person.test' }))).status, 401);
  assert.equal((await hit(r, 'mkc_nonsense', activity('k5', { email: 'new@person.test' }))).status, 401);
  assert.deepEqual(b.db['core.audit_log'].filter((a) => /^core\.key_/.test(a.action)).map((a) => a.action), ['core.key_create', 'core.key_create', 'core.key_revoke']);
});

test('while the CRM lists live in ClickUp, the intake is told to write there', async () => {
  world({ home: 'clickup' });
  const r = await load();
  const { body } = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'key_create', purpose: 'crm-intake' }));
  const res = await hit(r, body.key, activity('c1', { email: 'new@person.test' }));
  assert.deepEqual([res.status, res.body.code], [409, 'clickup']);
});

test('a new person becomes a Lead in MKC Core, with the CRM’s fields and comment, and a retry replays', async () => {
  const b = world();
  const r = await load();
  const { body } = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'key_create', purpose: 'crm-intake' }));
  const person = { email: 'Sam@New.test', phone: '678-555-0199', firstName: 'Sam', lastName: 'Rivera', website: 'https://instagram.com/samr' };
  let res = await hit(r, body.key, activity('pbb-1-s2', person));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.action, res.body.entryType, res.body.entryName, res.body.via], ['created', 'Lead', 'Sam Rivera', 'mkc-core']);
  assert.match(res.body.entryId, /^mkc[0-9a-hjkmnp-tv-z]{8}$/);
  const lead = b.db['core.tasks'].find((t) => t.clickup_id === res.body.entryId);
  assert.equal(lead.list_id, L.leads);
  assert.equal(lead.description, 'First came in through JTG · Updates sign-up on Dec 15, 2026.');
  assert.equal(valueOf(lead, F.PRIMARY_EMAIL), 'sam@new.test');
  assert.equal(valueOf(lead, F.PHONE), '+16785550199', 'the CRM’s phone format');
  assert.deepEqual(valueOf(lead, F.BRANCH), ['JTG']);
  assert.deepEqual(valueOf(lead, F.LEAD_SOURCE), ['Opted-In'], 'the list’s own spelling of the choice');
  assert.equal(valueOf(lead, F.RECENT_OPTIN), 'JTG · Updates sign-up (Dec 15, 2026)');
  assert.equal(valueOf(lead, F.NEXT_ACTION_DATE), Date.parse('2026-12-15T15:00:00.000Z'));
  assert.ok(res.body.fields.skipped.includes('Website / social'), 'a field the list doesn’t have is skipped, as in ClickUp');
  const said = b.db['core.task_comments'].filter((c) => c.task_id === lead.id);
  assert.equal(said.length, 1);
  assert.match(said[0].body, /^\[ACTIVITY: JTG · Updates sign-up\][\s\S]*\[activity-ref:pbb-1-s2\|created\]$/);

  res = await hit(r, body.key, activity('pbb-1-s2', person));
  assert.deepEqual([res.body.replay, res.body.action, res.body.entryId], [true, 'created', lead.clickup_id], 'a retry replays the first answer');
  assert.equal(b.db['core.task_comments'].filter((c) => c.task_id === lead.id).length, 1, 'and logs nothing twice');
  assert.equal(b.db['core.tasks'].filter((t) => t.list_id === L.leads).length, 2);
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'sales.intake' && a.entity_id === lead.clickup_id));
});

test('a known person is matched (Accounts, Deals, Leads, Contacts) and only empty fields are filled', async () => {
  const b = world();
  const r = await load();
  const { body } = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'key_create', purpose: 'crm-intake' }));
  // Dana's phone, written differently, and a new email: matched by phone, the email goes to Email 2.
  const res = await hit(r, body.key, activity('m1', { email: 'dana@newjob.test', phone: '+1 678 555 0142', firstName: 'Dana' }));
  assert.deepEqual([res.body.action, res.body.entryType, res.body.entryId], ['matched', 'Contact', 'cont0001']);
  const dana = b.db['core.tasks'].find((t) => t.id === T.contact);
  assert.equal(valueOf(dana, F.PRIMARY_EMAIL), 'dana@client.test', 'a filled field is never overwritten');
  assert.equal(valueOf(dana, F.EMAIL_2), 'dana@newjob.test');
  assert.equal(valueOf(dana, F.FIRST_NAME), 'Dana');
  assert.deepEqual(valueOf(dana, F.BRANCH), ['F5', 'JTG'], 'a branch is added, not replaced');
  assert.equal(b.db['core.tasks'].filter((t) => t.list_id === L.leads).length, 1, 'no new lead');

  const bad = await hit(r, body.key, activity('m2', {}));
  assert.equal(bad.status, 400);
});

test('as in the CRM, a Contact wins over an Account with the same email', async () => {
  const b = world();
  b.db['core.lists'].push({ id: 'b1000000-0000-4000-8000-000000000004', clickup_list_id: '901710481777', name: 'Companies & Accounts', kind: 'crm_accounts', staff_code: null, statuses, active: true, home: 'core', synced_at: new Date().toISOString() });
  b.db['core.tasks'].push({ id: 'c1000000-0000-4000-8000-000000000009', clickup_id: 'acct0001', list_id: 'b1000000-0000-4000-8000-000000000004', name: 'Client Co', status: 'new lead', status_type: 'open', closed: false, gone: false, archived: false, parent_clickup_id: null, custom_fields: [field(F.PRIMARY_EMAIL, 'Primary Contact Email', 'email', 'dana@client.test')] });
  const r = await load();
  const { body } = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'key_create', purpose: 'crm-intake' }));
  const res = await hit(r, body.key, activity('o1', { email: 'dana@client.test' }));
  assert.deepEqual([res.body.entryType, res.body.entryId], ['Contact', 'cont0001']);
});

test('a booking logs on the person and makes the rep’s follow-up, linked to them; a retry makes nothing twice', async () => {
  const b = world();
  const r = await load();
  const { body } = await send(r.coreSync, '/api/core-sync', post('boss', { op: 'key_create', purpose: 'crm-intake' }));
  const booking = (id) => ({
    op: 'activity', kind: 'booking', ref: id, person: { email: 'pat@new.test', firstName: 'Pat', lastName: 'Lane', company: 'Lane Co' },
    comment: '[BOOKING: Discovery call with Avery on 2026-12-18T15:00:00-05:00]\nMode: video\nCompany: Lane Co',
    lead_note: 'Company: Lane Co',
    ctx: { branch: 'JTG', sub_branch: 'F5', contact_type: 'potential client', lead_source: 'inquiry', notes: 'The Fortune 5 Agency · Booked a call on Dec 15, 2026 (Discovery call with Avery)', optin: 'F5 · Booked a call (Dec 15, 2026)', when: '2026-12-15T15:00:00.000Z' },
    rep_task: { name: 'Booking: Discovery call — Pat Lane', start: '2026-12-18T15:00:00-05:00', rep_name: 'Avery Rep' }
  });
  let res = await hit(r, body.key, booking('bk-0001'));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.action, res.body.entryType, res.body.entryName], ['created', 'Lead', 'Pat Lane']);
  const lead = b.db['core.tasks'].find((t) => t.clickup_id === res.body.entryId);
  assert.equal(lead.description, 'Company: Lane Co');
  assert.match(b.db['core.task_comments'].find((c) => c.task_id === lead.id).body, /\[booking-ref:bk-0001\|created\]$/);
  const task = b.db['core.tasks'].find((t) => t.clickup_id === res.body.taskId);
  assert.ok(task, 'the rep’s follow-up');
  assert.deepEqual([task.list_id, task.name, task.due_at, task.due_has_time, task.assignees[0].name], [L.tasks, 'Booking: Discovery call — Pat Lane', '2026-12-18T20:00:00.000Z', true, 'Avery Rep']);
  assert.ok(b.db['core.task_links'].some((l) => l.from_task_id === task.id && l.to_clickup_id === lead.clickup_id), 'linked to the person');

  res = await hit(r, body.key, booking('bk-0001'));
  assert.deepEqual([res.body.replay, res.body.action], [true, 'created']);
  assert.equal(b.db['core.tasks'].filter((t) => t.list_id === L.tasks).length, 1, 'no second task');

  // Master CRM Tasks still in ClickUp: the booking is logged, the task isn't made, and it says so.
  b.db['core.lists'].find((l) => l.id === L.tasks).home = 'clickup';
  res = await hit(r, body.key, booking('bk-0002'));
  assert.equal(res.body.action, 'matched');
  assert.match(res.body.warnings[0], /Master CRM Tasks still lives in ClickUp/);
});
