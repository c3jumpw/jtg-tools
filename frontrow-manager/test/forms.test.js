// MKC Core: the doors the JTG sites and the booking system use (lib/forms.js), moved from the MKC CRM's server:
// the team list for booking pages, the form intake and bookings, with Systeme.io.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, install } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { F } = await import('../lib/crm-intake.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001', mgr: 'aaaaaaaa-0000-4000-8000-000000000002', gone: 'aaaaaaaa-0000-4000-8000-000000000003', bot: 'aaaaaaaa-0000-4000-8000-000000000004' };
const O = { jtg: 'dddddddd-0000-4000-8000-000000000001' };
const L = { leads: 'b1000000-0000-4000-8000-000000000001', contacts: 'b1000000-0000-4000-8000-000000000002', tasks: 'b1000000-0000-4000-8000-000000000003' };
const SECRET = 'form-secret-for-tests-only';
const FORMS_KEY = `mkc_${'cd34'.repeat(12)}`;
const statuses = [{ name: 'new lead', type: 'open' }, { name: 'closed', type: 'closed' }];

/** Systeme.io as the tests see it: one tag store, one contact store. */
function systeme() {
  const s = { tags: [{ id: 1, name: 'F5 · Contact form' }], contacts: [], fields: [], calls: [] };
  s.handle = async (href, init = {}) => {
    if (!href.startsWith('https://api.systeme.io/api')) return undefined;
    const u = new URL(href);
    const path = u.pathname.replace('/api', '');
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    s.calls.push({ method, path, body, key: init.headers['X-API-Key'] });
    const ok = (x, status = 200) => new Response(JSON.stringify(x), { status });
    if (path === '/tags' && method === 'GET') return ok({ items: s.tags, hasMore: false });
    if (path === '/tags' && method === 'POST') { const t = { id: s.tags.length + 1, name: body.name }; s.tags.push(t); return ok(t, 201); }
    if (path === '/contact_fields' && method === 'GET') return ok({ items: s.fields, hasMore: false });
    if (path === '/contact_fields' && method === 'POST') { s.fields.push({ slug: body.slug }); return ok({}, 201); }
    if (path === '/contacts' && method === 'GET') return ok({ items: s.contacts.filter((c) => c.email === u.searchParams.get('email')) });
    if (path === '/contacts' && method === 'POST') { const c = { id: 100 + s.contacts.length, email: body.email, fields: body.fields, tags: [] }; s.contacts.push(c); return ok(c, 201); }
    let m;
    if ((m = path.match(/^\/contacts\/(\d+)\/tags$/))) { s.contacts.find((c) => c.id === Number(m[1])).tags.push({ id: body.tagId }); return new Response(null, { status: 204 }); }
    if ((m = path.match(/^\/contacts\/(\d+)$/)) && method === 'PATCH') return ok({});
    return ok({ error: 'no route' }, 404);
  };
  return s;
}

function world({ home = 'clickup' } = {}) {
  const sys = systeme();
  const list = (id, kind, name, i) => ({ id, clickup_list_id: `90171047780${i}`, name, kind, staff_code: null, statuses, active: true, home, synced_at: new Date().toISOString() });
  const b = fakeBackend({
    sqlPath: SQL,
    other: sys.handle,
    seed: {
      'frontrow.organizations': [{ id: O.jtg, slug: 'jtg', name: 'Jump Tech Group', clickup_label: 'JTG', active: true }],
      'core.people': [
        { id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true },
        { id: P.mgr, email: 'Morgan@MKC.test', full_name: 'Morgan Lee', active: true },
        { id: P.gone, email: 'gone@mkc.test', full_name: 'Former Person', active: true },
        { id: P.bot, email: 'bot@mkc.test', full_name: 'An Assistant', active: true }
      ],
      'core.tool_access': [{ person_id: P.boss, tool: 'frontrow', role: 'super_admin' }, { person_id: P.mgr, tool: 'frontrow', role: 'manager' }, { person_id: P.gone, tool: 'frontrow', role: 'account_manager' }],
      'core.person_profiles': [
        { person_id: P.mgr, known_as: 'Mo', position: 'Sales Lead', status: 'active', main_org_id: O.jtg, quo_line: '+14045550101', personal_phone: '(470) 555-0142', hr_notes: 'private', intro_call_link: 'https://book.mkc.test/mo', theme: 'sky' },
        { person_id: P.gone, status: 'former', theme: 'sky' }
      ],
      'core.api_keys': [
        { id: 'cccccccc-0000-4000-8000-000000000001', purpose: 'forms', label: 'Forms', key_hash: sha(FORMS_KEY), key_hint: 'cd34', created_at: new Date().toISOString() },
        { id: 'cccccccc-0000-4000-8000-000000000002', purpose: 'crm-intake', label: 'CRM intake', key_hash: sha(`mkc_${'ef56'.repeat(12)}`), key_hint: 'ef56', created_at: new Date().toISOString() }
      ],
      'core.lists': [list(L.leads, 'crm_leads', 'Leads', 1), list(L.contacts, 'crm_contacts', 'Contacts', 2), list(L.tasks, 'crm_tasks', 'Master CRM Tasks', 3)],
      'core.tasks': [{ id: 'c1000000-0000-4000-8000-000000000001', clickup_id: 'lead0001', list_id: L.leads, name: 'Old Lead', status: 'new lead', status_type: 'open', closed: false, gone: false, archived: false, parent_clickup_id: null, custom_fields: [
        { id: F.FIRST_NAME, name: 'First Name', type: 'short_text', value: 'Old' }, { id: F.LAST_NAME, name: 'Last Name', type: 'short_text', value: 'Lead' },
        { id: F.PRIMARY_EMAIL, name: 'Primary Contact Email', type: 'email', value: 'old@lead.test' }, { id: F.PHONE, name: 'Phone', type: 'phone', value: '+16785550100' }
      ] }, { id: 'c1000000-0000-4000-8000-000000000002', clickup_id: 'cont0001', list_id: L.contacts, name: 'Dana Client', status: 'new lead', status_type: 'open', closed: false, gone: false, archived: false, parent_clickup_id: null, custom_fields: [
        { id: F.PRIMARY_EMAIL, name: 'Primary Contact Email', type: 'email', value: 'dana@client.test' }, { id: F.PHONE, name: 'Phone', type: 'phone', value: '(678) 555-0142' }
      ] }]
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', SITE_URL: 'https://manager.test', GEMINI_API_KEY: '', FORM_SECRET: SECRET, INTAKE_SECRET: '', SYSTEME_API_KEY: 'sys-test' });
  return { b, sys };
}

const hit = async (name, path, { method = 'GET', secret, auth, body } = {}) => {
  const api = (await import(`../api/${name}.js`)).default;
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' };
  if (secret) headers['x-form-secret'] = secret;
  if (auth) headers.authorization = auth;
  const r = await api.fetch(new Request(`https://manager.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: r.status, cors: r.headers.get('access-control-allow-origin'), body: r.status === 204 ? null : await r.json() };
};

test('Team list for booking pages: MKC Core’s Team, active people with a sign-in only, no HR details; secret or forms key', async () => {
  world();
  assert.equal((await hit('team-directory', '/api/team-directory')).status, 401);
  assert.equal((await hit('team-directory', '/api/team-directory', { secret: 'wrong' })).status, 401);
  assert.equal((await hit('team-directory', '/api/team-directory', { secret: `mkc_${'ef56'.repeat(12)}` })).status, 401, 'a key for something else');
  assert.equal((await hit('team-directory', '/api/team-directory', { method: 'OPTIONS' })).status, 204);
  const r = await hit('team-directory', '/api/team-directory', { secret: SECRET });
  assert.deepEqual([r.status, r.cors, r.body.count], [200, '*', 2]);
  const mo = r.body.members.find((m) => m.fullName === 'Morgan Lee');
  assert.deepEqual(mo, {
    clickupId: P.mgr, mkcId: P.mgr, status: 'active', firstName: 'Morgan', lastName: 'Lee', fullName: 'Morgan Lee', knownAs: 'Mo', title: 'Sales Lead', branch: 'JTG',
    email: 'morgan@mkc.test', publicEmail: 'morgan@mkc.test', publicPhone: '+14045550101', accessLevel: 'Admin', bookable: true,
    bookingLinks: { intro: 'https://book.mkc.test/mo', discovery: '', walkthrough: '' }
  });
  assert.ok(!JSON.stringify(r.body).includes('470') && !JSON.stringify(r.body).includes('private'), 'no personal phone or HR notes');
  assert.ok(!r.body.members.some((m) => m.fullName === 'An Assistant'), 'no sign-in, not on the list');
  const all = await hit('team-directory', '/api/team-directory?includeInactive=true', { auth: `Bearer ${FORMS_KEY}` });
  assert.deepEqual(all.body.members.map((m) => [m.fullName, m.status]).sort(), [['Bea Boss', 'active'], ['Former Person', 'former'], ['Morgan Lee', 'active']]);
});

test('Team list: the booking system writes a rep’s booking links back, and nothing else', async () => {
  const { b } = world();
  const path = `/api/team-directory/${P.boss}`;
  assert.equal((await hit('team-directory', path, { method: 'PATCH', body: { discoveryCallLink: 'https://x.test' } })).status, 401);
  let r = await hit('team-directory', path, { method: 'PATCH', secret: SECRET, body: { accessLevel: 'Super Admin' } });
  assert.deepEqual([r.status, r.body.error], [400, '"accessLevel" can\'t be written here. Allowed: introCallLink, discoveryCallLink, walkthroughLink.']);
  assert.equal((await hit('team-directory', path, { method: 'PATCH', secret: SECRET, body: { discoveryCallLink: 'http://plain.test' } })).status, 400);
  assert.equal((await hit('team-directory', `/api/team-directory/${P.bot}`, { method: 'PATCH', secret: SECRET, body: { discoveryCallLink: 'https://x.test' } })).status, 404);
  r = await hit('team-directory', path, { method: 'PATCH', secret: SECRET, body: { discoveryCallLink: 'https://start.befortune5.com/bea' } });
  assert.deepEqual([r.status, r.body.updated], [200, ['discoveryCallLink']]);
  assert.equal(b.db['core.person_profiles'].find((p) => p.person_id === P.boss).discovery_call_link, 'https://start.befortune5.com/bea');
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'team.booking_links'));
});

test('Form intake: the tag guide; before the cut-over Systeme.io is tagged and the CRM part says to keep using the CRM', async () => {
  const { sys } = world();
  const guide = await hit('lead-activity', '/api/lead-activity?catalog=1');
  assert.ok(guide.body.tags.some((t) => t.tag === 'BMS · Brand brief started'));
  const body = { ref: 'site-1', brand: 'f5', action: 'contact_form', person: { email: 'New@Person.test', name: 'Nia Person' }, details: [['Message', 'Need a site']] };
  assert.equal((await hit('lead-activity', '/api/lead-activity', { method: 'POST', body })).status, 401);
  assert.equal((await hit('lead-activity', '/api/lead-activity', { method: 'POST', secret: SECRET, body: { ...body, action: 'nope' } })).status, 400);
  const r = await hit('lead-activity', '/api/lead-activity', { method: 'POST', secret: SECRET, body });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.ok, r.body.tag, r.body.crm.ok, r.body.crm.code, r.body.systeme.ok, r.body.systeme.created], [false, 'F5 · Contact form', false, 'clickup', true, true]);
  const c = sys.contacts[0];
  assert.deepEqual([c.email, c.tags, c.fields.find((f) => f.slug === 'first_name').value], ['new@person.test', [{ id: 1 }], 'Nia']);
  assert.match(c.fields.find((f) => f.slug === 'last_action').value, /^F5 · Contact form \(.+\): Sent The Fortune 5 Agency a message through the contact form on befortune5\.com\.$/);
  assert.ok(sys.calls.every((x) => x.key === 'sys-test'));
});

test('Form intake after the cut-over: the lead is made and logged in MKC Core, a retry replays; bookings assign the rep’s follow-up', async () => {
  const { b, sys } = world({ home: 'core' });
  const body = { ref: 'site-2', brand: 'BMS', action: 'start_form', person: { email: 'pat@new.test', firstName: 'Pat', lastName: 'Lin', company: 'Lin Co' }, page: '/start' };
  let r = await hit('lead-activity', '/api/lead-activity', { method: 'POST', secret: SECRET, body });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.ok, r.body.crm.action, r.body.crm.entryType, r.body.crm.entryName, r.body.crm.via], [true, 'created', 'Lead', 'Pat Lin', 'mkc-core']);
  assert.ok(sys.tags.some((t) => t.name === 'BMS · Start form'), 'a new tag is made');
  const lead = b.db['core.tasks'].find((t) => t.name === 'Pat Lin');
  const said = b.db['core.task_comments'].find((c) => c.task_id === lead.id).body;
  assert.match(said, /^\[ACTIVITY: BMS · Start form\]\nSubmitted the "Start your build" intake form for Build My Startup\.\nCompany: Lin Co\nPage: \/start\nSysteme\.io tag: BMS · Start form\n\[activity-ref:site-2\|created\]$/);
  r = await hit('lead-activity', '/api/lead-activity', { method: 'POST', secret: SECRET, body });
  assert.deepEqual([r.body.crm.replay, r.body.crm.action], [true, 'created'], 'a retry replays');

  const booking = { bookingId: 'bk-1', attendee: { email: 'dana@client.test', firstName: 'Dana' }, meeting: { topic: 'Discovery Call', startTime: '2027-01-12T15:00:00Z', mode: 'Video', meetingUrl: 'https://meet.test/x' }, repName: 'Ignored', repMkcId: P.mgr, brand: 'F5' };
  r = await hit('booking-created', '/api/booking-created', { method: 'POST', auth: `Bearer ${FORMS_KEY}`, body: booking });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.action, r.body.entryId, r.body.entryType, r.body.tag, r.body.via, r.body.systeme.ok], ['matched', 'cont0001', 'Contact', 'F5 · Booked call', 'mkc-core', true]);
  const task = b.db['core.tasks'].find((t) => t.clickup_id === r.body.taskId);
  assert.deepEqual([task.name, task.assignee_ids, task.assignees[0].email, task.due_at], ['Booking: Discovery Call — Dana', [P.mgr], 'morgan@mkc.test', '2027-01-12T15:00:00.000Z']);
  assert.ok(b.db['core.task_comments'].some((c) => /^\[BOOKING: Discovery Call with Morgan Lee on 2027-01-12T15:00:00Z\]\nMode: Video\nLink: https:\/\/meet\.test\/x\n\[booking-ref:bk-1\|matched\]$/.test(c.body)));
  const again = await hit('booking-created', '/api/booking-created', { method: 'POST', secret: SECRET, body: booking });
  assert.deepEqual(again.body, { action: 'matched', entryId: 'cont0001', entryType: 'Contact', entryName: 'Dana Client' });
  assert.equal(b.db['core.tasks'].filter((t) => /^Booking:/.test(t.name)).length, 1, 'no second follow-up');
  assert.equal((await hit('booking-created', '/api/booking-created', { method: 'POST', secret: SECRET, body: { ...booking, bookingId: '' } })).status, 400);
});

test('Bookings before the cut-over are refused with a clear reason, so the booking system keeps using the CRM', async () => {
  world();
  const r = await hit('booking-created', '/api/booking-created', { method: 'POST', secret: SECRET, body: { bookingId: 'bk-2', attendee: { email: 'a@b.test' }, meeting: {} } });
  assert.deepEqual([r.status, r.body.error], [503, 'The CRM lists still live in ClickUp, so MKC Core can’t take this yet. Keep using the CRM’s address until the cut-over.']);
});

test('Cut-over checklist: says what MKC Core can see done, and never shows a secret', async () => {
  const { cutoverReport } = await import('../lib/cutover.js');
  const db = { select: async (schema, table) => (table === 'inbox_settings' ? [{ webhook_id: 'WH1', last_event_at: '2026-12-15T23:04:00Z' }] : table === 'person_profiles' ? [{ person_id: 'a', quo_line: '+14703001898' }, { person_id: 'b' }] : []) };
  const lists = [{ kind: 'crm_leads', home: 'core' }, { kind: 'crm_contacts', home: 'clickup' }, { kind: 'crm_pipeline', home: 'clickup' }, { kind: 'crm_accounts', home: 'clickup' }, { kind: 'crm_tasks', home: 'clickup' }, { kind: 'office_cleanup', home: 'core' }];
  const keys = [{ purpose: 'crm-intake', live: { last_used_at: '2026-12-14T12:00:00Z' } }, { purpose: 'forms', live: null }];
  const r = await cutoverReport({ keys, lists }, { FORM_SECRET: 'shh-very-secret', SYSTEME_API_KEY: '' }, db);
  assert.deepEqual(r.steps.map((s) => [s.id, s.state]), [['quo', 'done'], ['lines', 'done'], ['links', 'todo'], ['intake', 'done'], ['lists', 'todo'], ['forms', 'todo'], ['senders', 'todo'], ['switch', 'later'], ['retire', 'later']]);
  assert.equal(r.done, 3);
  assert.match(r.steps.find((s) => s.id === 'lists').detail, /^1 of 5 moved; still in ClickUp: Contacts, Pipeline, Accounts, Master CRM Tasks\./);
  assert.match(r.steps.find((s) => s.id === 'forms').detail, /Systeme\.io keys: Jump Tech Group not set, Unywebs not set, Mambay Co not set\.$/);
  const ready = await cutoverReport({ keys, lists }, { SYSTEME_API_KEY: 'jtg', SYSTEME_API_KEY_MAMBAYCO: 'mc', RESEND_API_KEY_A: 're_a' }, { select: async (s, t) => (t === 'person_profiles' ? [{ person_id: 'a', send_from_email: 'mk@befortune5.com' }] : []) });
  assert.match(ready.steps.find((s) => s.id === 'forms').detail, /Systeme\.io keys: Jump Tech Group set, Unywebs not set, Mambay Co set\.$/);
  assert.equal(ready.steps.find((s) => s.id === 'senders').state, 'done');
  assert.ok(!JSON.stringify([r, ready]).match(/shh-very-secret|re_a|"jtg"|"mc"/));
});

test('A contact field the sub-account doesn’t have is left out, and the person is still added (error 422)', async () => {
  const { runSysteme } = await import('../lib/systeme.js');
  const person = { email: 'sam@sample.test', firstName: 'Sam', lastName: 'Sample', website: 'https://sample.test' };
  const go = async (has, refuse = () => false) => {
    const sys = systeme();
    sys.fields = has.map((slug) => ({ slug }));
    const strict = async (href, init = {}) => {
      const body = init.body && /\/contacts(\/\d+)?$/.test(new URL(href).pathname) ? JSON.parse(init.body) : null;
      // As Systeme.io does: one field it doesn't know, and the whole person is refused.
      if (body && ['POST', 'PATCH'].includes(init.method) && (body.fields || []).some((f) => !sys.fields.some((x) => x.slug === f.slug) || refuse(f))) return new Response('{"detail":"fields[3].slug: This field does not exist"}', { status: 422 });
      return sys.handle(href, init);
    };
    const r = await runSysteme({ person, tag: 'JTG · Contact form', lastAction: 'Wrote to us' }, { env: { SYSTEME_API_KEY_JTG: 'k' }, fetchImpl: strict });
    return { r, sys };
  };
  const base = ['first_name', 'surname', 'phone_number', 'company_name'];
  const no = await go(base);
  assert.deepEqual([no.r.ok, no.r.created, no.sys.contacts.length, no.sys.contacts[0].fields.map((f) => f.slug), no.sys.contacts[0].tags.length], [true, true, 1, ['first_name', 'surname', 'last_action'], 1]);
  assert.ok(!no.sys.calls.some((c) => c.path === '/contact_fields' && c.method === 'POST' && c.body.slug === 'website'), 'no field is added there for it');
  const has = await go([...base, 'website']);
  assert.equal(has.sys.contacts[0].fields.find((f) => f.slug === 'website').value, 'https://sample.test', 'kept where the field exists');
  // A value it won't take, like a phone number it can't read: the person is added without the details.
  const odd = await go(base, (f) => f.slug === 'surname');
  assert.deepEqual([odd.r.ok, odd.sys.contacts.length, odd.sys.contacts[0].tags.length], [true, 1, 1]);
});
