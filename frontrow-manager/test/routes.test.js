/* End-to-end route tests for Frontrow Manager against the fake PostgREST and
 * a fake ClickUp. Each test builds its own world; env is set before routes load. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, fakeClickUp, install, call, seedOrganizations, ORG_IDS, BRANCH_IDS, CU } from './fake-postgrest.js';

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();

const P = {
  boss: 'aaaaaaaa-0000-4000-8000-000000000001',
  am: 'aaaaaaaa-0000-4000-8000-000000000002',
  sup: 'aaaaaaaa-0000-4000-8000-000000000003'
};
const C = { acme: 'cccccccc-0000-4000-8000-000000000001', globex: 'cccccccc-0000-4000-8000-000000000002', dormant: 'cccccccc-0000-4000-8000-000000000003' };
const K = { pat: 'bbbbbbbb-0000-4000-8000-000000000001', lou: 'bbbbbbbb-0000-4000-8000-000000000002' };

function world(extra = {}, { clickup = null } = {}) {
  const b = fakeBackend({
    sqlPath: SQL,
    clickup,
    seed: {
      ...seedOrganizations(),
      'core.people': [
        { id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true },
        { id: P.am, email: 'am@mkc.test', full_name: 'Avery Manager', active: true },
        { id: P.sup, email: 'sup@mkc.test', full_name: 'Sam Supervisor', active: true }
      ],
      'core.tool_access': [
        { person_id: P.am, tool: 'frontrow', role: 'account_manager' },
        { person_id: P.sup, tool: 'frontrow', role: 'supervisor' },
        { person_id: P.boss, tool: 'booking', role: 'admin' }
      ],
      'core.sessions': [
        { token_hash: sha('boss-token'), email: 'boss@mkc.test', person_id: P.boss, expires_at: future() },
        { token_hash: sha('am-token'), email: 'am@mkc.test', person_id: P.am, expires_at: future() },
        { token_hash: sha('sup-token'), email: 'sup@mkc.test', person_id: P.sup, expires_at: future() },
        { token_hash: sha('old-token'), email: 'am@mkc.test', person_id: P.am, expires_at: '2020-01-01T00:00:00Z' }
      ],
      'frontrow.companies': [
        { id: C.acme, name: 'Acme', organization_id: ORG_IDS.jtg, branch_id: BRANCH_IDS.f5, active: true, branding: {}, source: 'clickup', clickup_account_id: 'acc1', clickup_status: 'active' },
        { id: C.globex, name: 'Globex', organization_id: ORG_IDS.uny, branch_id: null, active: true, branding: {}, source: 'manual' },
        { id: C.dormant, name: 'Dormant Co', organization_id: ORG_IDS.jtg, branch_id: null, active: false, branding: {}, source: 'clickup', clickup_account_id: 'acc9', clickup_status: 'pre-deal' }
      ],
      'frontrow.contacts': [
        { id: K.pat, email: 'pat@acme.test', full_name: 'Pat Client', clickup_contact_id: 'con1', active: true },
        { id: K.lou, email: 'lou@dormant.test', full_name: 'Lou Waiting', clickup_contact_id: 'con9', active: true }
      ],
      'frontrow.contact_companies': [
        { contact_id: K.pat, company_id: C.acme, role: 'owner', source: 'clickup' },
        { contact_id: K.lou, company_id: C.dormant, role: 'member', source: 'clickup' }
      ],
      'frontrow.staff_company_assignments': [{ person_id: P.am, company_id: C.acme, is_primary: true }, { person_id: P.sup, company_id: C.acme, is_primary: false }],
      ...extra
    },
    gemini: async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '```html\n<!doctype html><html><body><h1>Draft</h1><script>x()</script></body></html>\n```' }] } }] }), { status: 200 })
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', GEMINI_API_KEY: '', GEMINI_PAUSED: '', CLICKUP_API_TOKEN: clickup ? 'pk_test' : '', CRON_SECRET: 'cron-secret-123' });
  return b;
}
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;

const load = async () => ({
  me: (await import('../api/auth-me.js')).default,
  companies: (await import('../api/companies.js')).default,
  updates: (await import('../api/updates.js')).default,
  view: (await import('../api/view.js')).default,
  assist: (await import('../api/assist.js')).default,
  team: (await import('../api/team.js')).default,
  contacts: (await import('../api/contacts.js')).default,
  assignments: (await import('../api/assignments.js')).default,
  authRequest: (await import('../api/auth-request.js')).default,
  accounts: (await import('../api/accounts.js')).default,
  orgs: (await import('../api/orgs.js')).default,
  sync: (await import('../api/sync.js')).default,
  requests: (await import('../api/requests.js')).default
});

test('who-am-I: signed out, expired, bootstrap owner, and Gemini paused', async () => {
  world();
  const r = await load();
  assert.deepEqual(await (await call(r.me, '/api/auth-me')).json(), { authenticated: false, revoked: false });
  assert.equal((await (await call(r.me, '/api/auth-me', { cookie: as('old') })).json()).authenticated, false);
  const me = await (await call(r.me, '/api/auth-me', { cookie: as('boss') })).json();
  assert.equal(me.role, 'super_admin');
  assert.equal(me.can.manageTeam, true);
  assert.equal(me.gemini.available, false);
  assert.equal(me.gemini.reason, 'no_key');
});

test('account managers see only assigned clients; another client is a 404', async () => {
  world();
  const r = await load();
  const list = await (await call(r.companies, '/api/companies', { cookie: as('am') })).json();
  assert.deepEqual(list.companies.map((c) => c.name), ['Acme']);
  assert.equal(list.companies[0].organizationId, ORG_IDS.jtg);
  assert.equal(list.companies[0].branchId, BRANCH_IDS.f5);
  const boss = await (await call(r.companies, '/api/companies', { cookie: as('boss') })).json();
  assert.deepEqual(boss.companies.map((c) => c.name), ['Acme', 'Dormant Co', 'Globex']);
  assert.equal((await call(r.companies, `/api/companies?id=${C.globex}`, { cookie: as('am') })).status, 404);
  assert.equal((await call(r.companies, '/api/companies', { method: 'POST', cookie: as('am'), body: { name: 'X', organizationId: ORG_IDS.jtg } })).status, 403);
});

test('cross-site requests are refused', async () => {
  world();
  const r = await load();
  assert.equal((await call(r.companies, '/api/companies', { cookie: as('boss'), origin: 'https://evil.example' })).status, 403);
});

test('draft → preview → publish, with the page sanitised and audited', async () => {
  const b = world();
  const r = await load();
  const created = await call(r.updates, '/api/updates', { method: 'POST', cookie: as('am'), body: { companyId: C.acme, type: 'update', title: 'October', notes: 'leads +32%', bodyHtml: '<h1 onclick="x()">Hi</h1><script>steal()</script>' } });
  assert.equal(created.status, 201);
  const { update } = await created.json();
  assert.equal(update.bodyHtml, '<h1>Hi</h1>');

  const preview = await call(r.view, `/api/view?id=${update.id}`, { cookie: as('am') });
  assert.equal(preview.status, 200);
  assert.match(preview.headers.get('content-security-policy'), /^sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'/);
  assert.match(await preview.text(), /<h1>Hi<\/h1>/);
  assert.equal((await call(r.view, `/api/view?id=${update.id}`, { cookie: as('sup') })).status, 200, 'supervisors can read');

  assert.equal((await call(r.updates, `/api/updates?id=${update.id}&action=publish`, { method: 'POST', cookie: as('sup') })).status, 403);
  const pub = await call(r.updates, `/api/updates?id=${update.id}&action=publish`, { method: 'POST', cookie: as('am') });
  assert.equal(pub.status, 200);
  assert.equal((await pub.json()).update.status, 'published');

  const actions = b.db['core.audit_log'].map((a) => a.action);
  assert.deepEqual(actions, ['update.create', 'update.publish']);
  assert.ok(b.db['core.audit_log'].every((a) => a.tool === 'frontrow' && a.actor_person_id === P.am));
});

test('stale saves are refused; status and company cannot be changed by PATCH', async () => {
  const b = world();
  const r = await load();
  const { update } = await (await call(r.updates, '/api/updates', { method: 'POST', cookie: as('am'), body: { companyId: C.acme, title: 'A' } })).json();
  const first = await call(r.updates, `/api/updates?id=${update.id}`, { method: 'PATCH', cookie: as('am'), body: { title: 'B', expectedUpdatedAt: update.updatedAt, status: 'published', companyId: C.globex } });
  assert.equal(first.status, 200);
  const row = b.db['frontrow.updates'][0];
  assert.equal(row.status, 'draft');
  assert.equal(row.company_id, C.acme);
  const second = await call(r.updates, `/api/updates?id=${update.id}`, { method: 'PATCH', cookie: as('am'), body: { title: 'C', expectedUpdatedAt: update.updatedAt } });
  assert.equal(second.status, 409);
});

test('an unassigned client’s update cannot be read, previewed or edited', async () => {
  const b = world({ 'frontrow.updates': [{ id: 'dddddddd-0000-4000-8000-000000000001', company_id: C.globex, title: 'Secret', status: 'draft', body_html: '<p>secret</p>', notes: 'internal', summary: '', updated_at: new Date().toISOString() }] });
  const r = await load();
  const id = 'dddddddd-0000-4000-8000-000000000001';
  assert.equal((await call(r.updates, `/api/updates?id=${id}`, { cookie: as('am') })).status, 404);
  const v = await call(r.view, `/api/view?id=${id}`, { cookie: as('am') });
  assert.equal(v.status, 404);
  assert.doesNotMatch(await v.text(), /secret/);
  assert.equal((await call(r.updates, `/api/updates?id=${id}`, { method: 'PATCH', cookie: as('am'), body: { title: 'x' } })).status, 404);
  assert.equal(b.db['frontrow.updates'][0].title, 'Secret');
});

test('Gemini writing help: paused answers 503; titles and summaries come back as text and are audited', async () => {
  const b = world();
  const r = await load();
  const paused = await call(r.assist, '/api/assist', { method: 'POST', cookie: as('am'), body: { task: 'title', companyId: C.acme, notes: 'n' } });
  assert.equal(paused.status, 503);
  assert.equal((await paused.json()).paused, true);
  assert.equal(b.sent.gemini.length, 0);

  process.env.GEMINI_API_KEY = 'test-gemini-key';
  const live = await call(r.assist, '/api/assist', { method: 'POST', cookie: as('am'), body: { task: 'summary', companyId: C.acme, type: 'task', title: 'Oct', notes: 'Send logo files by Friday' } });
  assert.equal(live.status, 200);
  const d = await live.json();
  assert.equal(typeof d.text, 'string');
  const sentPrompt = JSON.parse(b.sent.gemini[0].init.body).contents[0].parts[0].text;
  assert.match(sentPrompt, /"Acme"/);
  assert.match(sentPrompt, /Jump Tech Group/);
  assert.match(sentPrompt, /<notes>\nTitle: Oct\nSend logo files by Friday\n<\/notes>/);
  assert.doesNotMatch(sentPrompt, /<!doctype html/i, 'writing help never asks for a page');
  assert.equal(b.sent.gemini[0].init.headers['x-goog-api-key'], 'test-gemini-key');
  assert.equal(b.db['core.audit_log'].at(-1).action, 'assist.write');
  assert.equal((await call(r.assist, '/api/assist', { method: 'POST', cookie: as('am'), body: { task: 'page', companyId: C.acme, notes: 'n' } })).status, 400, 'no page drafting');
  assert.equal((await call(r.assist, '/api/assist', { method: 'POST', cookie: as('sup'), body: { task: 'title', companyId: C.acme, notes: 'n' } })).status, 403);
  assert.equal((await call(r.assist, '/api/assist', { method: 'POST', cookie: as('am'), body: { task: 'title', companyId: C.globex, notes: 'n' } })).status, 404);
  process.env.GEMINI_API_KEY = '';
});

test('people: added lower-cased and linked once; supervisors can’t; only managers take off someone tied in the CRM', async () => {
  const b = world();
  const r = await load();
  const add = (cookie, email) => call(r.contacts, '/api/contacts', { method: 'POST', cookie, body: { companyId: C.acme, email, fullName: 'New Person', role: 'member' } });
  assert.equal((await add(as('am'), 'New@Client.COM')).status, 201);
  assert.equal((await add(as('am'), 'new@client.com')).status, 201, 'adding again is idempotent');
  const fresh = b.db['frontrow.contacts'].filter((c) => c.email === 'new@client.com');
  assert.equal(fresh.length, 1);
  assert.equal(b.db['frontrow.contact_companies'].filter((l) => l.contact_id === fresh[0].id).length, 1);
  assert.equal((await add(as('sup'), 'x@client.com')).status, 403);
  const list = await (await call(r.contacts, `/api/contacts?companyId=${C.acme}`, { cookie: as('sup') })).json();
  assert.deepEqual(list.contacts.map((c) => c.email).sort(), ['new@client.com', 'pat@acme.test']);
  assert.equal((await call(r.contacts, `/api/contacts?contactId=${K.pat}&companyId=${C.acme}`, { method: 'DELETE', cookie: as('am') })).status, 403, 'tied in the CRM');
  assert.equal((await call(r.contacts, `/api/contacts?contactId=${K.pat}&companyId=${C.acme}`, { method: 'DELETE', cookie: as('boss') })).status, 200);
  assert.ok(!b.db['frontrow.contact_companies'].some((l) => l.contact_id === K.pat && l.company_id === C.acme));
  assert.equal((await call(r.contacts, `/api/contacts?contactId=${fresh[0].id}&companyId=${C.acme}`, { method: 'DELETE', cookie: as('am') })).status, 200);
});

test('team: only super admins change access, and never their own', async () => {
  const b = world();
  const r = await load();
  assert.equal((await call(r.team, '/api/team', { cookie: as('am') })).status, 403);
  const grant = await call(r.team, '/api/team', { method: 'POST', cookie: as('boss'), body: { email: 'New@MKC.test', fullName: 'New Person', role: 'manager' } });
  assert.equal(grant.status, 201);
  const { personId } = await grant.json();
  assert.ok(b.db['core.tool_access'].some((t) => t.person_id === personId && t.tool === 'frontrow' && t.role === 'manager'));
  assert.equal((await call(r.team, `/api/team?personId=${P.boss}`, { method: 'PATCH', cookie: as('boss'), body: { role: 'manager' } })).status, 400);
  const list = await (await call(r.team, '/api/team', { cookie: as('boss') })).json();
  assert.ok(list.team.every((p) => p.role), 'every listed person has a Frontrow role');
  assert.ok(!list.team.some((p) => p.email === 'boss@mkc.test' && p.role === 'admin'), 'booking-only roles are not Frontrow roles');
  assert.equal((await call(r.team, `/api/team?personId=${P.am}`, { method: 'DELETE', cookie: as('boss') })).status, 200);
  assert.equal(b.db['frontrow.staff_company_assignments'].filter((a) => a.person_id === P.am).length, 0);
});

test('assignments: one primary per client', async () => {
  const b = world();
  const r = await load();
  const res = await call(r.assignments, '/api/assignments', { method: 'POST', cookie: as('boss'), body: { companyId: C.acme, personId: P.sup, isPrimary: true } });
  assert.equal(res.status, 201);
  const prim = b.db['frontrow.staff_company_assignments'].filter((a) => a.company_id === C.acme && a.is_primary);
  assert.deepEqual(prim.map((a) => a.person_id), [P.sup]);
  assert.equal(b.db['frontrow.companies'].find((c) => c.id === C.acme).primary_owner_person_id, P.sup);
});

test('sign-in links: only for people with Frontrow access, wildcard-safe', async () => {
  const b = world();
  const r = await load();
  // "a_@mkc.test" must not match "am@mkc.test" through LIKE's "_" wildcard.
  const res = await call(r.authRequest, '/api/auth-request', { method: 'POST', body: { email: 'a_@mkc.test' }, ip: '198.51.100.1' });
  assert.equal(res.status, 200);
  assert.equal(b.sent.emails.length, 0);
  await call(r.authRequest, '/api/auth-request', { method: 'POST', body: { email: 'AM@mkc.test' }, ip: '198.51.100.2' });
  assert.equal(b.sent.emails.length, 1);
  assert.equal(b.db['core.magic_links'].length, 1);
  assert.match(b.sent.emails[0].html, /\/#signin=[A-Za-z0-9_-]{32}/);
  assert.doesNotMatch(b.sent.emails[0].html, /\?t=/, 'token must not be in the query string');
});

test('sign-in exchange: POST only, spent once, access re-checked first', async () => {
  const b = world({
    'core.magic_links': [
      { token_hash: sha('good-staff-link-aaaaaaaaaaaa'), email: 'am@mkc.test', expires_at: future(), used_at: null },
      { token_hash: sha('nobody-link-aaaaaaaaaaaaaaaa'), email: 'nobody@mkc.test', expires_at: future(), used_at: null }
    ]
  });
  const cb = (await import('../api/auth-callback.js')).default;
  const me = (await import('../api/auth-me.js')).default;
  // A mail scanner opening the link does nothing.
  assert.equal((await call(cb, '/api/auth-callback?t=good-staff-link-aaaaaaaaaaaa')).status, 405);
  assert.equal(b.db['core.magic_links'][0].used_at, null);
  const spend = (t) => call(cb, '/api/auth-callback', { method: 'POST', body: { t }, ip: '198.51.100.20' });
  const [one, two] = await Promise.all([spend('good-staff-link-aaaaaaaaaaaa'), spend('good-staff-link-aaaaaaaaaaaa')]);
  assert.deepEqual([one.status, two.status].sort(), [200, 400], 'two taps at once: exactly one wins');
  const winner = one.status === 200 ? one : two;
  const sid = winner.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await call(me, '/api/auth-me', { cookie: sid })).json()).role, 'account_manager');
  const refused = await spend('nobody-link-aaaaaaaaaaaaaaaa');
  assert.equal((await refused.json()).code, 'notallowed');
  assert.equal(b.db['core.magic_links'][1].used_at, null, 'a refused link is not spent');
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'staff.sign_in'));
});

test('client list counts come from the overview view', async () => {
  world({ 'frontrow.updates': [
    { id: 'dddddddd-0000-4000-8000-000000000011', company_id: C.acme, title: 'a', status: 'draft' },
    { id: 'dddddddd-0000-4000-8000-000000000012', company_id: C.acme, title: 'b', status: 'published', published_at: '2026-11-01T00:00:00Z' }
  ] });
  const r = await load();
  const { companies } = await (await call(r.companies, '/api/companies', { cookie: as('boss') })).json();
  const acme = companies.find((c) => c.name === 'Acme');
  assert.equal(acme.drafts, 1);
  assert.equal(acme.lastPublishedAt, '2026-11-01T00:00:00Z');
});

/* ---------------- Frontrow: organizations, ClickUp, accounts, requests ---------------- */

function clickupWorld(extraSeed = {}) {
  const cu = fakeClickUp({
    tasks: [
      CU.account('acc1', 'Acme', { status: 'active', branch: 'JTG', sub: 'F5', contacts: ['con1'] }),
      CU.account('acc2', 'Initech', { status: 'active', branch: 'MCO', sub: 'Anvil', contacts: ['con2', 'con3'] }),
      CU.account('acc3', 'Pending Ltd', { status: 'pre-deal', branch: 'JTG', contacts: ['con4'] }),
      CU.account('acc4', 'Nowhere Inc', { status: 'active', branch: 'Elsewhere' }),
      CU.contact('con1', 'Pat Client', 'Pat@Acme.test', { accounts: ['acc1'] }),
      CU.contact('con2', 'Ira Initech', 'ira@initech.test', { accounts: ['acc2'] }),
      CU.contact('con3', 'No Email', '', { accounts: ['acc2'] }),
      CU.contact('con4', 'Penny Pending', 'penny@pending.test', { accounts: ['acc3'] }),
      { id: 'other1', name: 'A deal', list: { id: '999' }, custom_fields: [] }
    ]
  });
  const b = world(extraSeed, { clickup: cu });
  return { b, cu };
}

test('organizations: everyone signed in sees portal links and which are theirs; only super admins edit; branding is checked', async () => {
  const b = world();
  const r = await load();
  const { organizations } = await (await call(r.orgs, '/api/orgs', { cookie: as('sup') })).json();
  const jtg = organizations.find((o) => o.slug === 'jtg');
  assert.equal(jtg.portalUrl, 'https://frontrow.test/jtg');
  assert.equal(jtg.companies, 2);
  assert.equal(jtg.activeCompanies, 1);
  assert.deepEqual(jtg.branches.map((x) => x.name), ['Fortune 5 Agency', 'Build My Start-Up']);
  // Whose organizations: a super admin's are all of them; an account manager's, those of the clients they're assigned to.
  const all = (await (await call(r.orgs, '/api/orgs', { cookie: as('boss') })).json()).organizations;
  assert.ok(all.length > 1 && all.every((o) => o.mine === true));
  const forAm = (await (await call(r.orgs, '/api/orgs', { cookie: as('am') })).json()).organizations;
  const amCompanies = b.db['frontrow.staff_company_assignments'].filter((a) => a.person_id === P.am).map((a) => a.company_id);
  const amOrgs = new Set(b.db['frontrow.companies'].filter((c) => amCompanies.includes(c.id)).map((c) => c.organization_id));
  assert.deepEqual(forAm.filter((o) => o.mine).map((o) => o.id).sort(), [...amOrgs].sort());
  assert.ok(forAm.some((o) => !o.mine), 'not every organization is theirs');
  const edit = (cookie, body) => call(r.orgs, `/api/orgs?id=${ORG_IDS.mco}`, { method: 'PATCH', cookie, body });
  assert.equal((await edit(as('sup'), { name: 'MCO Group' })).status, 403);
  assert.equal((await edit(as('am'), { name: 'MCO Group' })).status, 403, 'account managers can’t edit organizations');
  assert.equal((await edit(as('boss'), { branding: { accent: 'red; background:url(x)' } })).status, 400);
  assert.equal((await edit(as('boss'), { branding: { logo: 'javascript:alert(1)' } })).status, 400);
  assert.equal((await edit(as('boss'), { customDomain: 'https://Portal.MCO.test/path' })).status, 200);
  const mco = b.db['frontrow.organizations'].find((o) => o.id === ORG_IDS.mco);
  assert.equal(mco.custom_domain, 'portal.mco.test');
  const again = await (await call(r.orgs, '/api/orgs', { cookie: as('boss') })).json();
  assert.equal(again.organizations.find((o) => o.slug === 'mco').portalUrl, 'https://portal.mco.test');
  // New organizations: super admins only, reserved words refused.
  const add = (cookie, body) => call(r.orgs, '/api/orgs', { method: 'POST', cookie, body });
  assert.equal((await add(as('am'), { slug: 'acme', name: 'Acme Org' })).status, 403);
  assert.equal((await add(as('boss'), { slug: 'api', name: 'Nope' })).status, 400);
  assert.equal((await add(as('boss'), { slug: 'jtg', name: 'Dup' })).status, 409);
  assert.equal((await add(as('boss'), { slug: 'north', name: 'North Co', clickupLabel: 'NORTH' })).status, 201);
  // Branches.
  assert.equal((await call(r.orgs, '/api/orgs?branch', { method: 'POST', cookie: as('boss'), body: { organizationId: ORG_IDS.jtg, name: 'Dup', clickupValue: 'F5' } })).status, 409);
  assert.equal((await call(r.orgs, '/api/orgs?branch', { method: 'POST', cookie: as('boss'), body: { organizationId: ORG_IDS.jtg, name: 'New Team', clickupValue: 'NT', logo: '/assets/brands/nt.png' } })).status, 201);
});

test('sync: needs ClickUp; managers only; maps organizations, branches, status and links', async () => {
  {
    world();
    const r = await load();
    const res = await call(r.sync, '/api/sync', { method: 'POST', cookie: as('boss') });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).code, 'clickup_off');
  }
  const { b } = clickupWorld({ 'frontrow.contact_companies': [
    { contact_id: K.pat, company_id: C.acme, role: 'owner', source: 'clickup' },
    { contact_id: K.pat, company_id: C.globex, role: 'member', source: 'manual' },
    { contact_id: K.lou, company_id: C.dormant, role: 'member', source: 'clickup' }
  ] });
  const r = await load();
  assert.equal((await call(r.sync, '/api/sync', { method: 'POST', cookie: as('am') })).status, 403);
  const res = await call(r.sync, '/api/sync', { method: 'POST', cookie: as('boss') });
  assert.equal(res.status, 200);
  const { counts } = await res.json();
  assert.equal(counts.accounts, 4);
  // Every account gets a page (Dec 21): Branch "Elsewhere" matches no organization, so it goes under MKC.
  assert.equal(counts.accountsWithoutOrganization, 0);
  assert.equal(b.db['frontrow.companies'].find((c) => c.clickup_account_id === 'acc4').organization_id, ORG_IDS.mkc);
  assert.equal(counts.contactsWithoutEmail, 1);
  const companies = b.db['frontrow.companies'];
  const acme = companies.find((c) => c.clickup_account_id === 'acc1');
  assert.equal(acme.id, C.acme, 'existing company kept its id');
  assert.equal(acme.branch_id, BRANCH_IDS.f5);
  const initech = companies.find((c) => c.clickup_account_id === 'acc2');
  assert.equal(initech.organization_id, ORG_IDS.mco);
  assert.equal(initech.branch_id, BRANCH_IDS.anvil);
  assert.equal(companies.find((c) => c.clickup_account_id === 'acc3').active, false, 'pre-deal is not active');
  assert.equal(companies.find((c) => c.id === C.dormant).active, false, 'gone from ClickUp → switched off');
  assert.equal(companies.find((c) => c.id === C.globex).active, true, 'manual companies are left alone');
  const pat = b.db['frontrow.contacts'].find((c) => c.clickup_contact_id === 'con1');
  assert.equal(pat.id, K.pat);
  assert.equal(pat.email, 'pat@acme.test');
  const links = b.db['frontrow.contact_companies'];
  assert.ok(links.some((l) => l.contact_id === K.pat && l.company_id === C.globex && l.source === 'manual'), 'manual links survive a sync');
  const ira = b.db['frontrow.contacts'].find((c) => c.email === 'ira@initech.test');
  assert.ok(links.some((l) => l.contact_id === ira.id && l.company_id === initech.id && l.source === 'clickup'));
  assert.equal(b.db['frontrow.sync_runs'].at(-1).status, 'ok');
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'sync.run'));
});

test('nightly sync: only with the cron secret', async () => {
  const { b } = clickupWorld();
  const r = await load();
  assert.equal((await call(r.sync, '/api/sync', { headers: { authorization: 'Bearer wrong-secret-12' } })).status, 401);
  const ok = await call(r.sync, '/api/sync', { headers: { authorization: 'Bearer cron-secret-123' } });
  assert.equal(ok.status, 200);
  assert.equal(b.db['frontrow.sync_runs'].length, 1);
});

test('Add to Frontrow: imports a contact or account with its links; other tasks are refused', async () => {
  const { b } = clickupWorld();
  const r = await load();
  const imp = (cookie, clickupId) => call(r.sync, '/api/sync', { method: 'POST', cookie, body: { clickupId } });
  assert.equal((await imp(as('sup'), 'con2')).status, 403, 'supervisors can’t add');
  assert.equal((await imp(as('am'), 'not a task id!')).status, 400);
  assert.equal((await imp(as('am'), 'other1')).status, 400);
  assert.equal((await imp(as('am'), 'missing9')).status, 404);
  const res = await imp(as('am'), 'con2');
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.kind, 'contact');
  assert.equal(out.contacts.length, 1);
  assert.equal(out.contacts[0].email, 'ira@initech.test');
  assert.equal(out.contacts[0].eligible, true);
  assert.equal(out.contacts[0].companies[0].name, 'Initech');
  const acc = await (await imp(as('am'), 'acc2')).json();
  assert.equal(acc.kind, 'account');
  assert.deepEqual(acc.skipped.contactsWithoutEmail, ['No Email']);
  assert.equal(b.db['frontrow.contacts'].filter((c) => c.email === 'ira@initech.test').length, 1, 'importing twice doesn’t duplicate');
  const pending = await (await imp(as('am'), 'con4')).json();
  assert.equal(pending.contacts[0].eligible, false, 'pre-deal account → not eligible yet');
});

test('accounts: setup links only for eligible contacts the staff member can see; noted in ClickUp', async () => {
  const { b, cu } = clickupWorld();
  const r = await load();
  const invite = (cookie, contactId, send = false) => call(r.accounts, '/api/accounts?action=invite', { method: 'POST', cookie, body: { contactId, send } });
  assert.equal((await invite(as('sup'), K.pat)).status, 403);
  // Lou is linked only to an inactive company.
  const lou = await invite(as('boss'), K.lou);
  assert.equal(lou.status, 409);
  assert.equal((await lou.json()).code, 'not_eligible');
  // Account managers see Pat (Acme is assigned) but not people on other clients.
  const copied = await (await invite(as('am'), K.pat)).json();
  assert.equal(copied.purpose, 'setup');
  assert.equal(copied.sent, false);
  assert.equal(copied.organization, 'jtg');
  assert.match(copied.url, /^https:\/\/frontrow\.test\/jtg#setup=[A-Za-z0-9_-]{32,64}$/);
  const tokens = b.db['frontrow.account_tokens'];
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].token_hash, sha(copied.url.split('#setup=')[1]), 'only the hash is stored');
  assert.ok(Date.parse(tokens[0].expires_at) - Date.now() > 6 * 86400000);
  // Emailing makes a fresh link and expires the copied one.
  const emailed = await (await invite(as('am'), K.pat, true)).json();
  assert.equal(emailed.sent, true);
  assert.deepEqual(b.sent.emails.at(-1).to, ['pat@acme.test']);
  assert.match(b.sent.emails.at(-1).html, /Jump Tech Group/);
  assert.ok(b.sent.emails.at(-1).html.includes(emailed.url.replace(/&/g, '&amp;')));
  const live = b.db['frontrow.account_tokens'].filter((t) => !t.used_at && Date.parse(t.expires_at) > Date.now());
  assert.equal(live.length, 1, 'issuing a new link retires the old one');
  assert.ok(cu.comments.some((c) => c.taskId === 'con1' && /setup link emailed to pat@acme\.test/.test(c.text)));
  // Once they have a password, the same button emails a reset link — and a
  // reset link is never handed to staff.
  b.db['frontrow.accounts'].push({ contact_id: K.pat, password_hash: 'scrypt$16384$8$1$x$y', status: 'active', failed_attempts: 0 });
  const copyReset = await invite(as('boss'), K.pat);
  assert.equal(copyReset.status, 409);
  assert.equal((await copyReset.json()).code, 'email_only');
  const emailedReset = await (await invite(as('am'), K.pat, true)).json();
  assert.deepEqual([emailedReset.purpose, emailedReset.sent], ['reset', true]);
  // Listing: the account manager sees Pat only.
  const { accounts } = await (await call(r.accounts, '/api/accounts', { cookie: as('am') })).json();
  assert.deepEqual(accounts.map((a) => a.email), ['pat@acme.test']);
  assert.equal(accounts[0].account.hasPassword, true);
  assert.equal(accounts[0].eligible, true);
  const search = await (await call(r.accounts, '/api/accounts?q=lou', { cookie: as('boss') })).json();
  assert.deepEqual(search.accounts.map((a) => a.email), ['lou@dormant.test']);
  assert.equal(search.accounts[0].eligible, false);
});

test('accounts: switching off ends sessions; managers only; linking writes back to ClickUp', async () => {
  const { b, cu } = clickupWorld({
    'frontrow.accounts': [{ contact_id: K.pat, password_hash: 'scrypt$16384$8$1$x$y', status: 'active', failed_attempts: 3 }],
    'frontrow.client_sessions': [{ token_hash: sha('pat-session'), contact_id: K.pat, expires_at: future() }]
  });
  const r = await load();
  const status = (cookie, s) => call(r.accounts, '/api/accounts?action=status', { method: 'POST', cookie, body: { contactId: K.pat, status: s } });
  assert.equal((await status(as('am'), 'disabled')).status, 403);
  assert.equal((await status(as('boss'), 'disabled')).status, 200);
  assert.equal(b.db['frontrow.accounts'][0].status, 'disabled');
  assert.equal(b.db['frontrow.client_sessions'].length, 0);
  const blocked = await call(r.accounts, '/api/accounts?action=invite', { method: 'POST', cookie: as('boss'), body: { contactId: K.pat } });
  assert.equal(blocked.status, 409);
  assert.equal((await status(as('boss'), 'active')).status, 200);
  assert.equal(b.db['frontrow.accounts'][0].failed_attempts, 0);
  assert.equal((await call(r.accounts, '/api/accounts?action=status', { method: 'POST', cookie: as('boss'), body: { contactId: K.lou, status: 'disabled' } })).status, 404, 'no account yet');
  // Link Lou to Acme (active) → now eligible; ClickUp gets the relationship.
  assert.equal((await call(r.accounts, '/api/accounts?action=link', { method: 'POST', cookie: as('am'), body: { contactId: K.lou, companyId: C.acme } })).status, 404, 'am can’t see Lou');
  const linked = await (await call(r.accounts, '/api/accounts?action=link', { method: 'POST', cookie: as('boss'), body: { contactId: K.lou, companyId: C.acme } })).json();
  assert.equal(linked.ok, true);
  assert.ok(b.db['frontrow.contact_companies'].some((l) => l.contact_id === K.lou && l.company_id === C.acme && l.source === 'manual'));
  assert.ok(cu.comments.some((c) => c.taskId === 'con9' && /linked to Acme/.test(c.text)));
});

test('people: someone new to ClickUp gets a ClickUp contact first', async () => {
  const { b, cu } = clickupWorld();
  const r = await load();
  const res = await call(r.contacts, '/api/contacts', { method: 'POST', cookie: as('am'), body: { companyId: C.acme, email: 'Newbie@Acme.test', fullName: 'Nora Newbie' } });
  assert.equal(res.status, 201);
  const out = await res.json();
  assert.equal(out.created, true);
  assert.equal(cu.created.length, 1);
  assert.equal(cu.created[0].list.id, CU.contactsList);
  assert.ok(cu.created[0].custom_fields.some((f) => f.id === CU.f.email && f.value === 'newbie@acme.test'));
  const row = b.db['frontrow.contacts'].find((c) => c.email === 'newbie@acme.test');
  assert.equal(row.clickup_contact_id, cu.created[0].id);
  assert.ok(cu.comments.some((c) => c.taskId === cu.created[0].id && /contact created and added to Acme/.test(c.text)));
});

test('access requests: approve links, emails a setup link and notes ClickUp; dismiss; handled once', async () => {
  const REQ = { a: 'eeeeeeee-0000-4000-8000-000000000001', d: 'eeeeeeee-0000-4000-8000-000000000002', u: 'eeeeeeee-0000-4000-8000-000000000003' };
  const { b, cu } = clickupWorld({ 'frontrow.access_requests': [
    { id: REQ.a, organization_id: ORG_IDS.jtg, email: 'quinn@acme.test', full_name: 'Quinn Asker', company_name: 'Acme', status: 'confirmed', clickup_task_id: 'con77' },
    { id: REQ.d, organization_id: ORG_IDS.jtg, email: 'spam@x.test', full_name: 'Spam', status: 'confirmed' },
    { id: REQ.u, organization_id: ORG_IDS.jtg, email: 'notyet@x.test', full_name: 'Unconfirmed', status: 'unconfirmed' }
  ] });
  const r = await load();
  assert.equal((await call(r.requests, '/api/requests', { cookie: as('am') })).status, 403);
  const { requests } = await (await call(r.requests, '/api/requests', { cookie: as('boss') })).json();
  assert.deepEqual(requests.map((x) => x.email).sort(), ['quinn@acme.test', 'spam@x.test'], 'unconfirmed requests are hidden');
  assert.equal((await call(r.requests, `/api/requests?action=approve&id=${REQ.a}`, { method: 'POST', cookie: as('boss'), body: { companyId: C.dormant } })).status, 409, 'inactive company');
  const ok = await call(r.requests, `/api/requests?action=approve&id=${REQ.a}`, { method: 'POST', cookie: as('boss'), body: { companyId: C.acme } });
  assert.equal(ok.status, 200);
  const { invite } = await ok.json();
  assert.equal(invite.sent, true);
  assert.equal(invite.purpose, 'setup');
  const quinn = b.db['frontrow.contacts'].find((c) => c.email === 'quinn@acme.test');
  assert.ok(b.db['frontrow.contact_companies'].some((l) => l.contact_id === quinn.id && l.company_id === C.acme));
  assert.deepEqual(b.sent.emails.at(-1).to, ['quinn@acme.test']);
  assert.equal(b.db['frontrow.access_requests'].find((x) => x.id === REQ.a).status, 'approved');
  assert.equal((await call(r.requests, `/api/requests?action=approve&id=${REQ.a}`, { method: 'POST', cookie: as('boss'), body: { companyId: C.acme } })).status, 409, 'handled once');
  assert.equal((await call(r.requests, `/api/requests?action=dismiss&id=${REQ.d}`, { method: 'POST', cookie: as('boss'), body: {} })).status, 200);
  assert.equal(b.db['frontrow.access_requests'].find((x) => x.id === REQ.d).status, 'dismissed');
  assert.equal(quinn.clickup_contact_id, 'con77', 'the ClickUp entry made when they confirmed');
  assert.ok(cu.comments.some((c) => c.taskId === 'con77' && /setup link emailed to quinn@acme\.test/.test(c.text)));
  // A request whose ClickUp entry already belongs to someone else doesn't steal it.
  b.db['frontrow.access_requests'].push({ id: 'eeeeeeee-0000-4000-8000-000000000004', organization_id: ORG_IDS.jtg, email: 'pat.new@acme.test', full_name: 'Pat New', status: 'confirmed', clickup_task_id: 'con1' });
  assert.equal((await call(r.requests, '/api/requests?action=approve&id=eeeeeeee-0000-4000-8000-000000000004', { method: 'POST', cookie: as('boss'), body: { companyId: C.acme } })).status, 200);
  assert.equal(b.db['frontrow.contacts'].find((c) => c.email === 'pat.new@acme.test').clickup_contact_id, null);
});

test('account managers can’t reach accounts on clients they don’t manage', async () => {
  const VIC = 'bbbbbbbb-0000-4000-8000-000000000003';
  const { b } = clickupWorld({
    'frontrow.contacts': [
      { id: K.pat, email: 'pat@acme.test', full_name: 'Pat Client', clickup_contact_id: 'con1', active: true },
      { id: VIC, email: 'vic@globex.test', full_name: 'Vic Victim', clickup_contact_id: null, active: true }
    ],
    'frontrow.contact_companies': [
      { contact_id: K.pat, company_id: C.acme, role: 'owner', source: 'clickup' },
      { contact_id: K.pat, company_id: C.globex, role: 'member', source: 'manual' },
      { contact_id: VIC, company_id: C.globex, role: 'owner', source: 'manual' }
    ],
    'frontrow.accounts': [{ contact_id: VIC, password_hash: 'scrypt$16384$8$1$x$y', status: 'active', failed_attempts: 0 }]
  });
  const r = await load();
  // Adding someone who belongs to another client: refused for an account manager…
  const add = await call(r.contacts, '/api/contacts', { method: 'POST', cookie: as('am'), body: { companyId: C.acme, email: 'vic@globex.test' } });
  assert.equal(add.status, 403);
  assert.equal((await add.json()).code, 'other_client');
  assert.ok(!b.db['frontrow.contact_companies'].some((l) => l.contact_id === VIC && l.company_id === C.acme));
  // …so Vic stays invisible to them.
  assert.equal((await call(r.accounts, '/api/accounts?action=invite', { method: 'POST', cookie: as('am'), body: { contactId: VIC, send: true } })).status, 404);
  // Pat is on Acme (theirs) and Globex (not theirs): the setup link can be
  // emailed to Pat, but not copied by this account manager.
  const copy = await call(r.accounts, '/api/accounts?action=invite', { method: 'POST', cookie: as('am'), body: { contactId: K.pat, send: false } });
  assert.equal(copy.status, 403);
  assert.equal((await copy.json()).code, 'email_only');
  assert.equal((await call(r.accounts, '/api/accounts?action=invite', { method: 'POST', cookie: as('am'), body: { contactId: K.pat, send: true } })).status, 200);
  // A manager sees every client, so they can add Vic and copy setup links.
  assert.equal((await call(r.contacts, '/api/contacts', { method: 'POST', cookie: as('boss'), body: { companyId: C.acme, email: 'vic@globex.test' } })).status, 201);
});

test('sync: people deleted or archived in ClickUp lose their ClickUp links (hand-made links stay)', async () => {
  const GONE = 'bbbbbbbb-0000-4000-8000-000000000004';
  const { b } = clickupWorld({
    'frontrow.contacts': [
      { id: K.pat, email: 'pat@acme.test', full_name: 'Pat Client', clickup_contact_id: 'con1', active: true },
      { id: GONE, email: 'gone@acme.test', full_name: 'Gone Person', clickup_contact_id: 'conGone', active: true }
    ],
    'frontrow.contact_companies': [
      { contact_id: K.pat, company_id: C.acme, role: 'owner', source: 'clickup' },
      { contact_id: GONE, company_id: C.acme, role: 'member', source: 'clickup' },
      { contact_id: GONE, company_id: C.globex, role: 'member', source: 'manual' }
    ]
  });
  const r = await load();
  const { counts } = await (await call(r.sync, '/api/sync', { method: 'POST', cookie: as('boss') })).json();
  assert.equal(counts.contactsGoneFromClickUp, 1);
  const links = b.db['frontrow.contact_companies'].filter((l) => l.contact_id === GONE);
  assert.deepEqual(links.map((l) => [l.company_id, l.source]), [[C.globex, 'manual']]);
  assert.ok(b.db['frontrow.contact_companies'].some((l) => l.contact_id === K.pat && l.company_id === C.acme), 'people still in ClickUp keep theirs');
});

test('sync: a fetch that looks partial doesn’t remove anyone', async () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ id: `bbbbbbbb-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`, email: `p${i}@acme.test`, full_name: `P${i}`, clickup_contact_id: `old${i}`, active: true }));
  const { b } = clickupWorld({
    'frontrow.contacts': many,
    'frontrow.contact_companies': many.map((c) => ({ contact_id: c.id, company_id: C.acme, role: 'member', source: 'clickup' }))
  });
  const r = await load();
  const { counts } = await (await call(r.sync, '/api/sync', { method: 'POST', cookie: as('boss') })).json();
  assert.equal(counts.goneCheckSkipped, true);
  assert.equal(b.db['frontrow.contact_companies'].filter((l) => l.contact_id.startsWith('bbbbbbbb-0000-4000-8000-0000000001')).length, 10);
});

test('access requests: two approvals at once → one wins', async () => {
  const REQ = 'eeeeeeee-0000-4000-8000-000000000009';
  const { b } = clickupWorld({ 'frontrow.access_requests': [
    { id: REQ, organization_id: ORG_IDS.jtg, email: 'twice@acme.test', full_name: 'Twice', status: 'confirmed' }
  ] });
  const r = await load();
  const approve = () => call(r.requests, `/api/requests?action=approve&id=${REQ}`, { method: 'POST', cookie: as('boss'), body: { companyId: C.acme } });
  const [one, two] = await Promise.all([approve(), approve()]);
  assert.deepEqual([one.status, two.status].sort(), [200, 409]);
  assert.equal(b.sent.emails.filter((e) => e.to[0] === 'twice@acme.test').length, 1);
});

/* ---------------- Frontrow 1.6: review, client emails, conversations, rhythm ---------------- */

const U6 = {
  pub: 'dddddddd-0000-4000-8000-000000000061', task: 'dddddddd-0000-4000-8000-000000000062',
  review: 'dddddddd-0000-4000-8000-000000000063', draft: 'dddddddd-0000-4000-8000-000000000064'
};
const K6 = { wes: 'bbbbbbbb-0000-4000-8000-000000000061', ina: 'bbbbbbbb-0000-4000-8000-000000000062' };
const DAY_MS = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY_MS).toISOString();
const page6 = '<!doctype html><html><body><h1>Results</h1></body></html>';
const load16 = async () => ({
  replies: (await import('../api/replies.js')).default,
  activity: (await import('../api/activity.js')).default,
  dashboard: (await import('../api/dashboard.js')).default,
  settings: (await import('../api/settings.js')).default,
  daily: (await import('../api/daily.js')).default
});
// Acme gets two more people: Wes wants a weekly summary, Ina's address can't receive mail.
const acmePeople = () => ({
  'frontrow.contacts': [
    { id: K.pat, email: 'pat@acme.test', full_name: 'Pat Client', clickup_contact_id: 'con1', active: true },
    { id: K.lou, email: 'lou@dormant.test', full_name: 'Lou Waiting', clickup_contact_id: 'con9', active: true },
    { id: K6.wes, email: 'wes@acme.test', full_name: 'Wes Weekly', clickup_contact_id: null, active: true },
    { id: K6.ina, email: 'ina@example.invalid', full_name: 'Ina Invalid', clickup_contact_id: null, active: true }
  ],
  'frontrow.contact_companies': [
    { contact_id: K.pat, company_id: C.acme, role: 'owner', source: 'clickup' },
    { contact_id: K.lou, company_id: C.dormant, role: 'member', source: 'clickup' },
    { contact_id: K6.wes, company_id: C.acme, role: 'member', source: 'manual' },
    { contact_id: K6.ina, company_id: C.acme, role: 'member', source: 'manual' }
  ],
  'frontrow.notification_prefs': [{ contact_id: K6.wes, email_mode: 'weekly', email_enabled: true }]
});
const to = (b) => b.sent.emails.map((e) => e.to[0]);

test('review: account managers submit, managers approve or send back, and the right people are emailed', async () => {
  const b = world();
  b.db['frontrow.companies'].find((c) => c.id === C.acme).requires_review = true;
  const r = await load();
  const { update } = await (await call(r.updates, '/api/updates', { method: 'POST', cookie: as('am'), body: { companyId: C.acme, type: 'update', title: 'November', bodyHtml: page6 } })).json();

  const direct = await call(r.updates, `/api/updates?id=${update.id}&action=publish`, { method: 'POST', cookie: as('am') });
  assert.equal(direct.status, 409, 'needs review');
  assert.match((await direct.json()).error, /Submit for review/);

  const sub = await call(r.updates, `/api/updates?id=${update.id}&action=submit`, { method: 'POST', cookie: as('am') });
  assert.equal(sub.status, 200);
  assert.equal((await sub.json()).update.status, 'in_review');
  assert.deepEqual(to(b), ['boss@mkc.test'], 'reviewers are told');
  assert.equal((await call(r.updates, `/api/updates?id=${update.id}&action=approve`, { method: 'POST', cookie: as('am') })).status, 403, 'account managers can’t approve');

  assert.equal((await call(r.updates, `/api/updates?id=${update.id}&action=sendback`, { method: 'POST', cookie: as('boss'), body: { note: '' } })).status, 400, 'a note is needed');
  const back = await call(r.updates, `/api/updates?id=${update.id}&action=sendback`, { method: 'POST', cookie: as('boss'), body: { note: 'Add the holiday hours.' } });
  assert.equal(back.status, 200);
  const sentBack = (await back.json()).update;
  assert.equal(sentBack.status, 'draft');
  assert.equal(sentBack.reviewNote, 'Add the holiday hours.');
  assert.equal(to(b).at(-1), 'am@mkc.test');
  assert.match(b.sent.emails.at(-1).subject, /Changes requested/);

  await call(r.updates, `/api/updates?id=${update.id}&action=submit`, { method: 'POST', cookie: as('am') });
  const ok = await call(r.updates, `/api/updates?id=${update.id}&action=approve`, { method: 'POST', cookie: as('boss'), body: { notify: false } });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).update.status, 'published');
  assert.equal(to(b).at(-1), 'am@mkc.test');
  assert.match(b.sent.emails.at(-1).subject, /Approved and published/);
  const row = b.db['frontrow.updates'].find((u) => u.id === update.id);
  assert.equal(row.reviewed_by, P.boss);
  assert.deepEqual(b.db['core.audit_log'].map((a) => a.action).filter((a) => a.startsWith('update.')),
    ['update.create', 'update.submit', 'update.sendback', 'update.submit', 'update.approve']);
});

test('publishing can email the client’s people who chose every update, and notes it in ClickUp', async () => {
  const cu = fakeClickUp({ tasks: [CU.account('acc1', 'Acme', { status: 'active', branch: 'JTG', sub: 'F5', contacts: ['con1'] })] });
  const b = world(acmePeople(), { clickup: cu });
  const r = await load();
  const mk = async (title) => (await (await call(r.updates, '/api/updates', { method: 'POST', cookie: as('am'), body: { companyId: C.acme, type: 'update', title, bodyHtml: page6 } })).json()).update;

  const quiet = await mk('Quiet one');
  await call(r.updates, `/api/updates?id=${quiet.id}&action=publish`, { method: 'POST', cookie: as('am'), body: { notify: false } });
  assert.equal(b.sent.emails.length, 0, 'not asked to email');

  const loud = await mk('November results');
  const pub = await call(r.updates, `/api/updates?id=${loud.id}&action=publish`, { method: 'POST', cookie: as('am'), body: { notify: true, message: 'Great month, have a look.' } });
  assert.equal(pub.status, 200);
  const res = await pub.json();
  assert.deepEqual(to(b), ['pat@acme.test'], 'only people who chose every update, with a real address');
  assert.match(b.sent.emails[0].subject, /November results/);
  assert.match(b.sent.emails[0].html, /Great month, have a look\./);
  assert.equal(res.update.notifiedCount, 1);
  assert.ok(cu.comments.some((c) => c.taskId === 'acc1' && /^\[FRONTROW\] Published to the client portal: “November results” \(emailed 1\)/.test(c.text)));

  // The publish dialog counts the same people.
  const { contacts } = await (await call(r.contacts, `/api/contacts?companyId=${C.acme}`, { cookie: as('am') })).json();
  assert.deepEqual(Object.fromEntries(contacts.map((c) => [c.fullName, c.emailMode])), { 'Pat Client': 'each', 'Wes Weekly': 'weekly', 'Ina Invalid': 'each' });
});

test('conversations: the team reads and answers client messages; supervisors only read', async () => {
  const cu = fakeClickUp({ tasks: [CU.account('acc1', 'Acme', { status: 'active', branch: 'JTG', sub: 'F5', contacts: ['con1'] })] });
  const b = world({
    'frontrow.updates': [
      { id: U6.pub, company_id: C.acme, type: 'update', title: 'October', summary: 's', body_html: page6, status: 'published', published_at: ago(3) },
      { id: U6.draft, company_id: C.acme, type: 'update', title: 'Draft', summary: 's', body_html: page6, status: 'draft' }
    ],
    'frontrow.update_replies': [{ id: 'eeeeeeee-0000-4000-8000-000000000001', update_id: U6.pub, company_id: C.acme, contact_id: K.pat, body: 'Can we see weekends too?', created_at: ago(1), read_at: null }],
    'frontrow.update_reads': [{ update_id: U6.pub, contact_id: K.pat, first_viewed_at: ago(2), last_viewed_at: ago(1), views: 2 }]
  }, { clickup: cu });
  const r = { ...(await load()), ...(await load16()) };

  const one = await (await call(r.updates, `/api/updates?id=${U6.pub}`, { cookie: as('am') })).json();
  assert.equal(one.thread.length, 1);
  assert.equal(one.thread[0].unread, true);
  assert.equal(one.reads[0].views, 2);
  const list = await (await call(r.updates, `/api/updates?companyId=${C.acme}`, { cookie: as('am') })).json();
  const row = list.updates.find((u) => u.id === U6.pub);
  assert.equal(row.unread, 1);
  assert.equal(row.reads, 1);

  assert.equal((await call(r.replies, '/api/replies', { method: 'POST', cookie: as('sup'), body: { updateId: U6.pub, body: 'Hi' } })).status, 403);
  assert.equal((await call(r.replies, '/api/replies?action=read', { method: 'POST', cookie: as('sup'), body: { updateId: U6.pub } })).status, 200, 'anyone who can see it can mark it read');
  assert.ok(b.db['frontrow.update_replies'][0].read_at);

  assert.equal((await call(r.replies, '/api/replies', { method: 'POST', cookie: as('am'), body: { updateId: U6.draft, body: 'Hi' } })).status, 409, 'clients can’t see drafts');
  assert.equal((await call(r.replies, '/api/replies', { method: 'POST', cookie: as('am'), body: { updateId: U6.pub, body: '  ' } })).status, 400);
  const sent = await call(r.replies, '/api/replies', { method: 'POST', cookie: as('am'), body: { updateId: U6.pub, body: 'Yes, in the December report.' } });
  assert.equal(sent.status, 201);
  assert.equal((await sent.json()).emailed, 1);
  assert.deepEqual(to(b), ['pat@acme.test']);
  assert.match(b.sent.emails[0].subject, /replied: October/);
  assert.equal(b.db['frontrow.update_replies'].at(-1).person_id, P.am);
  assert.ok(cu.comments.some((c) => c.taskId === 'acc1' && /^\[FRONTROW\] Team reply on “October”: Yes, in the December report\./.test(c.text)));

  // Someone who can't see the client can't read or answer.
  assert.equal((await call(r.replies, '/api/replies', { method: 'POST', cookie: as('am'), body: { updateId: '00000000-0000-4000-8000-00000000dead', body: 'x' } })).status, 404);
});

test('Pull from the CRM: recent conversations and CRM tasks, without status noise or the portal’s own notes', async () => {
  const ms = (days) => new Date(Date.now() - days * DAY_MS).toISOString();
  const L1 = { acc: 'a1000000-0000-4000-8000-000000000001', con: 'a1000000-0000-4000-8000-000000000002', task: 'a1000000-0000-4000-8000-000000000003' };
  const T = (id, clickup_id, list_id, name, more = {}) => ({ id, clickup_id, list_id, name, gone: false, archived: false, closed: false, custom_fields: [], ...more });
  const T1 = (n) => `b1000000-0000-4000-8000-00000000000${n}`;
  const said = (n, task_id, body, days, author_name = 'Avery') => ({ id: `c1000000-0000-4000-8000-00000000000${n}`, clickup_comment_id: `c${n}`, task_id, author_name, body, posted_at: ms(days) });
  const rel = (v) => [{ id: '80a6aefc-e9d9-488f-926b-6dcb780f3736', name: 'Related Account ID', type: 'short_text', value: v }];
  world({
    'core.lists': [{ id: L1.acc, kind: 'crm_accounts', active: true }, { id: L1.con, kind: 'crm_contacts', active: true }, { id: L1.task, kind: 'crm_tasks', active: true }],
    'core.tasks': [
      T(T1(1), 'acc1', L1.acc, 'Acme'), T(T1(2), 'con1', L1.con, 'Pat Client'),
      T(T1(3), 't1', L1.task, 'Set up holiday hours', { custom_fields: rel('acc1'), closed: true, clickup_closed_at: ms(4) }),
      T(T1(4), 't2', L1.task, 'Send December photos', { custom_fields: [{ id: 'x', name: 'Related Account', type: 'list_relationship', value: ['acc1'] }], due_at: new Date(Date.now() + 5 * DAY_MS).toISOString() }),
      T(T1(5), 't3', L1.task, 'Someone else’s task', { custom_fields: rel('acc2') }), T(T1(6), 't4', L1.task, 'In the Trash', { custom_fields: rel('acc1'), gone: true })
    ],
    'core.task_comments': [
      said(1, T1(1), '[LOG] Status → Active — Avery | Nov 30', 2), said(2, T1(1), 'Called Pat about holiday hours.', 3), said(3, T1(1), '[FRONTROW] Published to the client portal: “October”.', 3),
      said(4, T1(1), 'Ancient history', 60), said(5, T1(2), '[LOG] Custom Message (Outgoing, text) — Avery | Dec 1\n\nHi Pat, photos are up.', 1), said(6, T1(5), 'Not this client', 1),
      said(7, T1(1), '[LOG] Account status Active → Paused · Contact info updated (2 fields) — Avery | 12/30/2026 | 9:00 AM', 1), said(8, T1(2), '[LOG] Contact info updated (phone, email) — Avery | 12/30/2026 | 9:05 AM', 1), said(9, T1(1), '[LOG] Next action Jan 4 → Jan 8 — Avery | 12/30/2026 | 9:06 AM', 1)
    ]
  });
  const r = await load16();
  const res = await call(r.activity, `/api/activity?companyId=${C.acme}&days=30`, { cookie: as('am') });
  assert.equal(res.status, 200);
  const a = await res.json();
  assert.deepEqual(a.activity.map((x) => x.text), ['Custom Message (Outgoing, text) — Avery | Dec 1\n\nHi Pat, photos are up.', 'Called Pat about holiday hours.']);
  assert.equal(a.activity[0].source, 'Pat Client');
  assert.deepEqual(a.done.map((t) => [t.name, t.url]), [['Set up holiday hours', '#/crm-tasks/t1']]);
  assert.deepEqual(a.open.map((t) => t.name), ['Send December photos']);
  assert.match(a.notes, /Work completed:\n- Set up holiday hours/);
  assert.match(a.notes, /Coming up:\n- Send December photos \(due /);
  assert.ok(!/Status →|FRONTROW|Ancient/.test(a.notes));
  assert.ok(!/ → |updated \(/.test(a.notes), 'nor what a record used to say (lib/edit-line.js)');
  assert.equal((await call(r.activity, `/api/activity?companyId=${C.globex}`, { cookie: as('am') })).status, 404, 'not their client');
});

test('Pull from the CRM: a client with no account record says so', async () => {
  const b = world();
  b.db['frontrow.companies'].find((c) => c.id === C.acme).clickup_account_id = null;
  const r = await load16();
  const a = await (await call(r.activity, `/api/activity?companyId=${C.acme}`, { cookie: as('am') })).json();
  assert.equal(a.notes, '');
  assert.match(a.message, /no account record/);
});

test('dashboard: due clients, the review queue, unread messages and waiting tasks; the team table for managers', async () => {
  const b = world({
    'frontrow.updates': [
      { id: U6.pub, company_id: C.acme, type: 'update', title: 'October', status: 'published', published_at: ago(10), published_by: P.am },
      { id: U6.task, company_id: C.acme, type: 'task', title: 'Approve the post', status: 'published', published_at: ago(9), published_by: P.am },
      { id: U6.review, company_id: C.acme, type: 'guide', title: 'How to', status: 'in_review', submitted_by: P.am, submitted_at: ago(1) },
      { id: U6.draft, company_id: C.globex, type: 'update', title: 'Globex draft', status: 'in_review', submitted_by: P.boss, submitted_at: ago(1) }
    ],
    'frontrow.update_replies': [{ id: 'eeeeeeee-0000-4000-8000-000000000002', update_id: U6.pub, company_id: C.acme, contact_id: K.pat, body: 'Thanks!', created_at: ago(1), read_at: null }],
    'frontrow.update_reads': [{ update_id: U6.pub, contact_id: K.pat, views: 1 }]
  });
  b.db['frontrow.companies'].find((c) => c.id === C.acme).cadence = 'weekly';
  b.db['frontrow.companies'].find((c) => c.id === C.globex).cadence = 'monthly';
  const r = await load16();

  const mine = await (await call(r.dashboard, '/api/dashboard', { cookie: as('am') })).json();
  assert.deepEqual(mine.rhythm.map((x) => [x.name, x.state]), [['Acme', 'overdue']], 'only clients they can see');
  assert.deepEqual(mine.rhythm[0].team.sort(), ['Avery Manager', 'Sam Supervisor']);
  assert.deepEqual(mine.review.map((x) => [x.title, x.submittedBy]), [['How to', 'Avery Manager']]);
  assert.deepEqual(mine.replies.map((x) => [x.title, x.name, x.excerpt]), [['October', 'Pat Client', 'Thanks!']]);
  assert.deepEqual(mine.waiting.map((x) => [x.title, x.opened]), [['Approve the post', false]]);
  assert.equal(mine.portal.published30, 2);
  assert.equal(mine.portal.opened30, 1);
  assert.equal(mine.canSeeTeam, false);
  assert.equal(mine.team, undefined);

  const all = await (await call(r.dashboard, '/api/dashboard', { cookie: as('boss') })).json();
  assert.deepEqual(all.rhythm.map((x) => [x.name, x.state]), [['Globex', 'overdue'], ['Acme', 'overdue']], 'never published comes first');
  assert.equal(all.review.length, 2);
  const avery = all.team.find((t) => t.name === 'Avery Manager');
  assert.deepEqual([avery.clients, avery.published30, avery.overdue, avery.unread], [1, 2, 1, 1]);
});

test('daily job: needs the cron secret; reminders at most every three days, weekly summaries, monthly report drafts once', async () => {
  const now = Date.now();
  const f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', day: 'numeric' });
  const p = Object.fromEntries(f.formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  const people = acmePeople();
  people['frontrow.contact_companies'].push({ contact_id: K6.wes, company_id: C.globex, role: 'member', source: 'manual' });
  const b = world({
    ...people,
    'frontrow.updates': [
      { id: U6.pub, company_id: C.acme, type: 'update', title: 'October', summary: 'Leads up', status: 'published', published_at: ago(9) },
      { id: U6.task, company_id: C.globex, type: 'update', title: 'Globex this week', summary: 'New site live', status: 'published', published_at: ago(2) }
    ],
    'frontrow.settings': [{ key: 'digest_weekday', value: weekday }, { key: 'report_day', value: Math.min(Number(p.day), 28) }]
  });
  const acme = b.db['frontrow.companies'].find((c) => c.id === C.acme);
  Object.assign(acme, { cadence: 'weekly', monthly_report: true });
  const r = await load16();

  assert.equal((await call(r.daily, '/api/daily')).status, 401);
  assert.equal((await call(r.daily, '/api/daily', { headers: { authorization: 'Bearer wrong-secret-12' } })).status, 401);
  const run = await call(r.daily, '/api/daily', { headers: { authorization: 'Bearer cron-secret-123' } });
  assert.equal(run.status, 200);
  const result = await run.json();

  assert.deepEqual(result.reminders, { clients: 1, emails: 2 });
  const reminders = b.sent.emails.filter((e) => /Client updates due/.test(e.subject));
  assert.deepEqual(reminders.map((e) => e.to[0]).sort(), ['am@mkc.test', 'sup@mkc.test']);
  assert.match(reminders[0].text, /Acme: overdue by 2 days \(weekly\)/);

  assert.deepEqual(result.digests, { people: 1, emails: 1 });
  const digest = b.sent.emails.find((e) => e.to[0] === 'wes@acme.test');
  assert.ok(digest, 'Wes chose a weekly summary');
  assert.match(digest.html, /Globex this week/);
  assert.ok(!/October/.test(digest.html), 'only the last week');
  assert.ok(!b.sent.emails.some((e) => e.to[0] === 'pat@acme.test'), 'Pat gets each update instead');

  if (Number(p.day) <= 28) {
    assert.equal(result.reports.drafts, 1);
    const draft = b.db['frontrow.updates'].find((u) => u.auto_created && u.auto_created.startsWith('report:'));
    assert.equal(draft.status, 'draft');
    assert.equal(draft.type, 'report');
    assert.match(draft.title, /^[A-Z][a-z]+ \d{4} report$/);
    assert.ok(b.sent.emails.some((e) => /report draft ready: Acme/.test(e.subject)));
  }

  // The same day again: nothing new.
  const before = b.sent.emails.length;
  const again = await (await call(r.daily, '/api/daily', { headers: { authorization: 'Bearer cron-secret-123' } })).json();
  assert.deepEqual(again.reminders, { clients: 0, emails: 0 });
  assert.deepEqual(again.digests, { people: 0, emails: 0 });
  if (again.reports) assert.equal(again.reports.drafts, 0);
  assert.equal(b.sent.emails.length, before);
  assert.equal(b.db['frontrow.updates'].filter((u) => u.auto_created).length, Number(p.day) <= 28 ? 1 : 0);
});

test('daily job: switched-off reminders are skipped', async () => {
  const b = world({ 'frontrow.settings': [{ key: 'reminders', value: false }, { key: 'digest_weekday', value: 9 }, { key: 'report_day', value: 99 }] });
  b.db['frontrow.companies'].find((c) => c.id === C.acme).cadence = 'weekly';
  const { runDaily } = await import('../lib/daily.js');
  const res = await runDaily();
  assert.equal(res.reminders, null);
  assert.equal(b.sent.emails.length, 0);
});

test('settings: super admins only; bad values refused; publishing’s default follows them', async () => {
  world();
  const r = { ...(await load()), ...(await load16()) };
  assert.equal((await call(r.settings, '/api/settings', { cookie: as('am') })).status, 403);
  const got = await (await call(r.settings, '/api/settings', { cookie: as('boss') })).json();
  assert.equal(got.settings.notify_on_publish, true);
  assert.equal(got.settings.ai_level, 'standard');
  for (const bad of [{ digest_weekday: 9 }, { report_day: 31 }, { ai_level: 'ultra' }, { mystery: true }, { reminders: 'yes' }]) {
    assert.equal((await call(r.settings, '/api/settings', { method: 'PATCH', cookie: as('boss'), body: bad })).status, 400, JSON.stringify(bad));
  }
  const ok = await call(r.settings, '/api/settings', { method: 'PATCH', cookie: as('boss'), body: { notify_on_publish: false, ai_level: 'premium' } });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).settings.ai_level, 'premium');
  const me = await (await call(r.me, '/api/auth-me', { cookie: as('am') })).json();
  assert.equal(me.defaults.notifyOnPublish, false);
});

/* ---------------- Frontrow 1.7: staff follow ClickUp assignees ---------------- */

test('sync: ClickUp assignees become the client’s staff; hand-made assignments stay; unassigned in ClickUp are removed', async () => {
  const cu = fakeClickUp({
    tasks: [
      { ...CU.account('acc1', 'Acme', { status: 'active', branch: 'JTG', sub: 'F5', contacts: ['con1'] }), assignees: [{ id: 1, email: 'stranger@elsewhere.test' }] },
      { ...CU.account('acc2', 'Initech', { status: 'active', branch: 'MCO', sub: 'Anvil' }), assignees: [{ id: 2, email: 'SUP@mkc.test' }, { id: 3, email: 'am@mkc.test' }] },
      CU.contact('con1', 'Pat Client', 'pat@acme.test', { accounts: ['acc1'] })
    ]
  });
  const b = world({
    'frontrow.staff_company_assignments': [
      { person_id: P.am, company_id: C.acme, is_primary: true },
      { person_id: P.sup, company_id: C.acme, is_primary: false, source: 'clickup' },
      { person_id: P.sup, company_id: C.globex, is_primary: false, source: 'clickup' }
    ]
  }, { clickup: cu });
  const r = await load();
  const res = await call(r.sync, '/api/sync', { method: 'POST', cookie: as('boss') });
  assert.equal(res.status, 200);
  const { counts } = await res.json();
  assert.equal(counts.staffAdded, 2);
  assert.equal(counts.staffRemoved, 1);
  const initech = b.db['frontrow.companies'].find((c) => c.clickup_account_id === 'acc2').id;
  const rows = b.db['frontrow.staff_company_assignments'].map((a) => [a.person_id, a.company_id, a.source || 'manual']);
  const has = (p, c, s) => rows.some((x) => x[0] === p && x[1] === c && x[2] === s);
  assert.ok(has(P.am, C.acme, 'manual'), 'assigned by hand: kept though ClickUp doesn’t list them');
  assert.ok(!rows.some((x) => x[0] === P.sup && x[1] === C.acme), 'unassigned in ClickUp: removed');
  assert.ok(has(P.sup, C.globex, 'clickup'), 'a client that isn’t in ClickUp is left alone');
  assert.ok(has(P.sup, initech, 'clickup') && has(P.am, initech, 'clickup'), 'assignees matched by email, any case');
  assert.equal(rows.length, 4, 'someone without Frontrow access is ignored');

  // The account manager now sees Initech; the Staff tab says where each came from.
  const mine = await (await call(r.companies, '/api/companies', { cookie: as('am') })).json();
  assert.deepEqual(mine.companies.map((c) => c.name).sort(), ['Acme', 'Initech']);
  const detail = await (await call(r.companies, `/api/companies?id=${initech}`, { cookie: as('boss') })).json();
  assert.deepEqual(detail.staff.map((s) => [s.name, s.fromCrm]).sort(), [['Avery Manager', true], ['Sam Supervisor', true]]);

  // A second sync changes nothing.
  const again = await (await call(r.sync, '/api/sync', { method: 'POST', cookie: as('boss') })).json();
  assert.deepEqual([again.counts.staffAdded, again.counts.staffRemoved], [0, 0]);
});

test('templates: the portal invite for each of your organizations; account managers and up email it, to one address, as written', async () => {
  const b = world();
  const api = (await import('../api/templates.js')).default;
  const get = async (who) => (await call(api, '/api/templates', { cookie: as(who) })).json();
  const send = (who, body) => call(api, '/api/templates', { method: 'POST', cookie: as(who), body: { op: 'send', ...body } });
  const boss = await get('boss');
  assert.equal(boss.can_send, true);
  const jtg = boss.templates.find((t) => t.org.id === ORG_IDS.jtg);
  assert.deepEqual([jtg.id, jtg.link], ['portal-invite', 'https://frontrow.test/jtg']);
  assert.match(jtg.text, /^Hello, here's your .* client portal: https:\/\/frontrow\.test\/jtg\n\nEnter your email there/);
  assert.match(jtg.text, /\n\nBea Boss$/);
  // An account manager gets the organizations of the clients they're assigned to; an advisor can copy but not send.
  const am = await get('am');
  assert.ok(am.templates.length >= 1 && am.templates.length < boss.templates.length);
  const sup = await get('sup');
  assert.equal(sup.can_send, false);
  assert.equal((await send('sup', { template: 'portal-invite', org: sup.templates[0] ? sup.templates[0].org.id : ORG_IDS.jtg, to: 'kim@client.test' })).status, 403);

  const mineOrg = am.templates[0].org.id;
  const other = boss.templates.find((t) => !am.templates.some((x) => x.org.id === t.org.id)).org.id;
  assert.equal((await send('am', { template: 'portal-invite', org: other, to: 'kim@client.test' })).status, 404, 'not one of their organizations');
  assert.equal((await send('am', { template: 'portal-invite', org: mineOrg, to: 'kim@client.test, other@x.test' })).status, 400, 'one address');
  assert.equal((await send('am', { template: 'something-else', org: mineOrg, to: 'kim@client.test', text: 'Buy now' })).status, 400, 'only the fixed template');
  const before = b.sent.emails.length;
  const ok = await send('am', { template: 'portal-invite', org: mineOrg, to: 'Kim@Client.test', name: 'Kim Reyes', text: 'ignored', subject: 'ignored' });
  assert.equal(ok.status, 200, JSON.stringify(await ok.clone().json()));
  const mail = b.sent.emails[before];
  assert.deepEqual(mail.to, ['kim@client.test']);
  assert.match(mail.subject, /^Your .* client portal$/);
  assert.match(mail.text, /^Hi Kim, here's your /);
  assert.ok(!/ignored|Buy now/.test(mail.html + mail.text + mail.subject), 'nothing from the browser but the name and address');
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'template.send' && a.detail.to === 'kim@client.test'));
});

test('team profiles: super admins edit everything (organizations, accounts, Quo line, HR); a person sees theirs without HR notes', async () => {
  const b = world();
  const { team, orgs } = await load();
  const profile = (await import('../api/profile.js')).default;
  const edit = (who, id, body) => call(team, `/api/team?personId=${id}`, { method: 'PATCH', cookie: as(who), body: { op: 'profile', ...body } });

  const r = await edit('boss', P.am, {
    fullName: 'Avery Stone', position: 'Account Manager', department: 'Client Success', employmentType: 'full_time',
    status: 'active', startDate: '2024-01-08', reportsTo: P.boss, quoLine: '(404) 555-0102', phone: '404 555 0102',
    orgIds: [ORG_IDS.jtg], mainOrgId: ORG_IDS.uny, accountIds: [C.acme, C.globex], hrNotes: 'Review in March.',
    birthday: '09-30', emergency: { name: 'Jordan', phone: '470 555 0199', relation: 'Partner' }
  });
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
  const person = (await r.json()).person;
  assert.equal(person.fullName, 'Avery Stone');
  assert.equal(person.quoLine, '+14045550102', 'Quo line kept as +E.164');
  assert.deepEqual(new Set(person.orgIds), new Set([ORG_IDS.jtg, ORG_IDS.uny]), 'the main organization is always among theirs');
  assert.equal(person.mainOrgId, ORG_IDS.uny);
  assert.deepEqual(person.accounts.map((a) => a.name), ['Acme', 'Globex']);
  assert.equal(person.hrNotes, 'Review in March.');
  assert.equal(person.reportsTo.name, 'Bea Boss');
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'team.profile' && a.entity_id === P.am));

  // Taking an account away also clears them as its accountable person.
  await edit('boss', P.am, { accountIds: [C.globex] });
  assert.ok(!b.db['frontrow.staff_company_assignments'].some((a) => a.person_id === P.am && a.company_id === C.acme));

  // My Organizations follows: their chosen ones plus their accounts' organizations, main first.
  const list = (await (await call(orgs, '/api/orgs', { cookie: as('am') })).json()).organizations;
  assert.equal(list[0].id, ORG_IDS.uny);
  assert.ok(list[0].main && list[0].mine);
  assert.ok(list.find((o) => o.id === ORG_IDS.jtg).mine);

  // The person sees their own profile, without HR notes; others' are refused.
  const mine = (await (await call(profile, '/api/profile', { cookie: as('am') })).json()).person;
  assert.equal(mine.position, 'Account Manager');
  assert.equal(mine.hrNotes, undefined);
  assert.equal((await call(team, `/api/team?personId=${P.sup}`, { cookie: as('am') })).status, 403);
  assert.equal((await edit('am', P.sup, { position: 'Boss' })).status, 403);

  // What a person may change about themselves: never their position; their theme at once; their details by asking a super admin.
  const own = await call(profile, '/api/profile', { method: 'PATCH', cookie: as('am'), body: { theme: 'midnight', knownAs: 'Ave', position: 'CEO', personalEmail: 'ave@home.test' } });
  assert.equal(own.status, 200);
  const asked = await own.json();
  assert.deepEqual([asked.person.theme, asked.person.knownAs, asked.person.position, asked.person.personalEmail], ['midnight', '', 'Account Manager', ''], 'only the theme saves at once');
  assert.deepEqual(asked.request.diff.map((d) => [d.label, d.to]), [['Goes by', 'Ave'], ['Personal email', 'ave@home.test']]);
  const team2 = (await import('../api/team.js')).default;
  assert.equal((await call(team2, '/api/team?op=requests', { cookie: as('am') })).status, 403);
  const open = await (await call(team2, '/api/team?op=requests', { cookie: as('boss') })).json();
  assert.deepEqual(open.requests.map((r) => [r.personId, r.diff.length]), [[P.am, 2]]);
  const ok = await call(team2, '/api/team?op=decide', { method: 'POST', cookie: as('boss'), body: { id: open.requests[0].id, decision: 'approve' } });
  assert.equal(ok.status, 200);
  const after = (await (await call(profile, '/api/profile', { cookie: as('am') })).json()).person;
  assert.deepEqual([after.theme, after.knownAs, after.position, after.personalEmail, after.request], ['midnight', 'Ave', 'Account Manager', 'ave@home.test', null]);
  assert.ok(b.db['core.notifications'].some((n) => n.person_id === P.am && n.title === 'Your profile change was approved'));
  const me = await (await call((await import('../api/auth-me.js')).default, '/api/auth-me', { cookie: as('am') })).json();
  assert.equal(me.theme, 'midnight');
  assert.equal((await call(profile, '/api/profile', { method: 'PATCH', cookie: as('am'), body: { theme: 'neon' } })).status, 400);
  assert.equal((await call(profile, '/api/profile', { method: 'PATCH', cookie: as('am'), body: { birthday: '13-40' } })).status, 400);
});

test('team profiles: changing someone’s sign-in email ends their sessions; never your own, never a taken address', async () => {
  const b = world();
  const { team } = await load();
  const edit = (who, id, body) => call(team, `/api/team?personId=${id}`, { method: 'PATCH', cookie: as(who), body: { op: 'profile', ...body } });
  assert.equal((await edit('boss', P.am, { email: 'sup@mkc.test' })).status, 409);
  assert.equal((await edit('boss', P.boss, { email: 'new-boss@mkc.test' })).status, 400);
  const ok = await edit('boss', P.am, { email: 'Avery@MKC.test' });
  assert.equal(ok.status, 200);
  assert.equal(b.db['core.people'].find((p) => p.id === P.am).email, 'avery@mkc.test');
  assert.ok(b.db['core.sessions'].filter((s) => s.person_id === P.am).every((s) => new Date(s.expires_at) <= new Date()));
  assert.equal((await call(team, '/api/team', { cookie: as('am') })).status, 401, 'their old session no longer works');
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'team.email'));
});

test('templates: a phone number is texted through Quo from the sender’s own line; without a line it is refused', async () => {
  const b = world();
  process.env.QUO_API_KEY = 'quo-test-key';
  const { team } = await load();
  const api = (await import('../api/templates.js')).default;
  const send = (who, body) => call(api, '/api/templates', { method: 'POST', cookie: as(who), body: { op: 'send', template: 'portal-invite', ...body } });
  const org = (await (await call(api, '/api/templates', { cookie: as('am') })).json()).templates[0].org.id;
  assert.equal((await send('am', { org, to: '(470) 555-0142' })).status, 400, 'no Quo line yet');
  await call(team, `/api/team?personId=${P.am}`, { method: 'PATCH', cookie: as('boss'), body: { op: 'profile', quoLine: '+14045550102' } });
  const d = await (await call(api, '/api/templates', { cookie: as('am') })).json();
  assert.equal(d.can_text, true);
  const r = await send('am', { org, to: '(470) 555-0142', name: 'Kim Reyes' });
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
  const text = b.sent.texts[b.sent.texts.length - 1];
  assert.equal(text.auth, 'quo-test-key');
  assert.deepEqual([text.body.from, text.body.to], ['+14045550102', ['+14705550142']]);
  assert.match(text.body.content, /^Hi Kim, here's your /);
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'template.send' && a.detail.channel === 'text'));
  // Super admins list the account's Quo numbers to choose from.
  const lines = await (await call(team, '/api/team?op=quo-lines', { cookie: as('boss') })).json();
  assert.equal(lines.lines[0].number, '+14045550100');
  assert.equal((await call(team, '/api/team?op=quo-lines', { cookie: as('am') })).status, 403);
  delete process.env.QUO_API_KEY;
});
