// MKC Core: email from each brand's own address (lib/brand-mail.js, sql/039): the sender a client sees, consent, unsubscribing, and MK's OK on what an assistant writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, fakeClickUp, install, call, seedOrganizations, ORG_IDS, BRANCH_IDS } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { runMirror } = await import('../lib/mirror.js');
const { forgetReady } = await import('../lib/outbox.js');
const { clearSenderCache } = await import('../lib/senders.js');
const { brandForCompany, brandForRecord, brands } = await import('../lib/brand-mail.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001', mgr: 'aaaaaaaa-0000-4000-8000-000000000002' };
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const LEADS = '901710477809';

function world({ resendFails = 0 } = {}) {
  let failsLeft = resendFails;
  const list = { id: LEADS, name: 'Leads', statuses: [{ id: 's', status: 'nurturing', type: 'open' }], folder: { id: 'f', name: 'Sales Pipeline Mgmt' }, space: { id: 'sp', name: 'CRM & Operations' } };
  const lead = (id, name, sub) => ({ id, name, list: { id: LEADS }, status: { id: 's', status: 'nurturing', type: 'open' }, date_updated: String(Date.now() - 864e5), _comments: [], custom_fields: [
    { id: 'f-email', name: 'Primary Contact Email', type: 'email', value: `${id}@client.test` }, { id: 'f-sub', name: 'Sub-Branch (JTG)', type: 'short_text', value: sub }] });
  const clickup = fakeClickUp({ lists: [list], tasks: [lead('lead1', 'Robin Vale', 'F5'), lead('lead2', 'Sam Reed', '')] });
  const b = fakeBackend({
    sqlPath: SQL, clickup,
    resend: async (init, href) => {
      if (href && href.endsWith('/domains')) return new Response('{}', { status: 401 });
      if (failsLeft-- > 0) return new Response('{"message":"try later"}', { status: 500 });
      return new Response('{"id":"re-mail-1"}', { status: 200 });
    },
    seed: {
      ...seedOrganizations(),
      'core.people': [{ id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true }, { id: P.mgr, email: 'mgr@mkc.test', full_name: 'Morgan Lee', active: true }],
      'core.tool_access': [{ person_id: P.mgr, tool: 'frontrow', role: 'manager' }],
      'core.sessions': ['boss', 'mgr'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: future() })),
      'core.agents': [{ code: 'ea', name: 'Sloane', title: 'Operations Director', active: true }],
      'core.brand_senders': [
        { slug: 'f5', name: 'Fortune 5 Agency', organization_id: ORG_IDS.jtg, branch_id: BRANCH_IDS.f5, from_name: 'Pia at Fortune 5', from_email: 'pia@befortune5.com', reply_to: 'pia@inbox.test', mailing_address: '1 Main St, Atlanta', is_default: false, active: true },
        { slug: 'jtg', name: 'Jump Tech Group', organization_id: ORG_IDS.jtg, branch_id: null, from_name: 'Pia at JTG', from_email: 'pia@j-tgroup.com', reply_to: null, mailing_address: '', is_default: false, active: true },
        { slug: 'mkc', name: 'MKC', organization_id: null, branch_id: null, from_name: 'Pia at MKC', from_email: 'pia@mkcworkspace.com', reply_to: 'pia@inbox.test', mailing_address: '', is_default: true, active: true }
      ]
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: 'pk_test', SITE_URL: 'https://manager.test', CORE_CLICKUP_PACE_MS: '0', CLIENT_FROM_EMAIL: 'MKC Team <team@mkc.test>', RESEND_API_KEY: 're_core', RESEND_API_KEY_A: 're_a' });
  delete process.env.RESEND_API_KEY_B;
  forgetReady(); clearSenderCache();
  return { b, clickup };
}
const go = async (name, path, opts) => { const r = await call((await import(`../api/${name}.js`)).default, path, opts); return { status: r.status, body: await r.json() }; };
const post = (who, body) => go('messages', '/api/messages', { method: 'POST', cookie: as(who), body });
const mail = (extra = {}) => ({ op: 'send', record: 'lead1', channel: 'email', to: 'lead1@client.test', subject: 'Your plan', body: 'Hi Robin', brand: 'f5', ...extra });

test('the brand a client sees: their branch’s, their organization’s, else the default; two organizations is a guess nobody makes', async () => {
  world();
  const rows = await brands();
  const slug = (o, b) => brandForCompany({ organization_id: o, branch_id: b }, rows).slug;
  assert.deepEqual([slug(ORG_IDS.jtg, BRANCH_IDS.f5), slug(ORG_IDS.jtg, BRANCH_IDS.bms), slug(ORG_IDS.mco, null), slug(null, null)], ['f5', 'jtg', 'mkc', 'mkc']);
  const rec = async (sub, org) => (await brandForRecord((re) => (re.test('subbranchjtg') ? sub : re.test('branch') ? org : ''), rows)).slug;
  assert.deepEqual([await rec('F5', 'JTG'), await rec('', 'JTG'), await rec('', 'JTG, MCO'), await rec('', '')], ['f5', 'jtg', 'mkc', 'mkc']);
});

test('Message: goes from the record’s brand with that account’s key, replies to its inbox, and is kept on the record', async () => {
  const { b, clickup } = world();
  await runMirror({});
  const d = await go('messages', '/api/messages?record=lead1', { cookie: as('mgr') });
  assert.equal(d.body.brand, 'f5');
  assert.deepEqual(d.body.brands.map((x) => [x.slug, x.ready]), [['f5', true], ['jtg', false], ['mkc', true]]);
  assert.ok(!JSON.stringify(d.body).includes('re_a'), 'never a key');
  const r = await post('mgr', mail());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const sent = b.sent.emails.at(-1);
  assert.deepEqual([sent.from, sent.reply_to, sent.to, sent.headers], ['Pia at Fortune 5 <pia@befortune5.com>', ['pia@inbox.test'], ['lead1@client.test'], undefined]);
  assert.equal(b.sent.emailKeys.at(-1), 're_a');
  const m = b.db['core.messages'].at(-1);
  assert.deepEqual([m.status, m.brand, m.from_addr, m.provider_id, m.purpose], ['sent', 'f5', 'pia@befortune5.com', 're-mail-1', 'personal']);
  assert.ok(clickup.comments.some((c) => c.taskId === 'lead1' && /From: pia@befortune5\.com\nTo: lead1@client\.test\nSubject: Your plan/.test(c.text)), 'who, from, subject on the record');
  // A brand whose domain can't send refuses; it never goes from another address.
  const n = b.sent.emails.length;
  const no = await post('mgr', mail({ brand: 'jtg' }));
  assert.equal(no.status, 400);
  assert.match(no.body.error, /Jump Tech Group can’t send yet: RESEND_API_KEY_B isn’t set/);
  assert.equal(b.sent.emails.length, n);
});

test('While a brand has no inbox, replies go to whoever sent or approved the email, never to the sender address', async () => {
  const { b } = world();
  await runMirror({});
  b.db['core.brand_senders'].find((x) => x.slug === 'f5').reply_to = null;
  const email = (id) => b.db['core.people'].find((p) => p.id === id).email;
  const d = await go('messages', '/api/messages?record=lead1', { cookie: as('mgr') });
  assert.equal(d.body.brands.find((x) => x.slug === 'f5').reply_to, email(P.mgr));
  assert.equal((await post('mgr', mail())).status, 200);
  assert.deepEqual(b.sent.emails.at(-1).reply_to, [email(P.mgr)]);
  // An assistant's: the super admin who says yes, and the card says so first.
  const id = 'dddddddd-0000-4000-8000-000000000009';
  b.db['core.messages'].push({ id, clickup_id: 'lead1', person_id: null, sender_name: 'Pia at Fortune 5', channel: 'email', to_addr: 'lead1@client.test', from_addr: 'pia@befortune5.com', reply_to: null, subject: 'Photos', body: 'Hi Robin', label: 'Written by an assistant', status: 'draft', brand: 'f5', purpose: 'personal', drafted_by: 'ea', send_at: future(), created_at: new Date().toISOString() });
  const card = (await go('work', '/api/work?view=asks', { cookie: as('boss') })).body.asks.find((a) => a.id === id);
  assert.equal(card.email.reply_to, email(P.boss));
  assert.equal((await post('boss', { op: 'email-decide', id, action: 'send' })).status, 200);
  assert.deepEqual(b.sent.emails.at(-1).reply_to, [email(P.boss)]);
});

test('Marketing: only with a recorded yes and a mailing address, always with a way out; unsubscribing sticks', async () => {
  const { b } = world();
  await runMirror({});
  const promo = mail({ purpose: 'marketing', subject: 'January offer' });
  assert.match((await post('mgr', promo)).body.error, /no recorded yes/);
  assert.equal((await post('mgr', { op: 'consent', email: 'lead1@client.test', brand: 'f5', state: 'yes', how: '' })).status, 400, 'how they agreed is needed');
  assert.equal((await post('mgr', { op: 'consent', email: 'lead1@client.test', brand: 'f5', state: 'yes', how: 'Ticked the box on the quiz' })).body.state, 'yes');
  assert.match((await post('mgr', { ...promo, brand: 'mkc' })).body.error, /mailing address/);
  assert.equal((await post('mgr', promo)).status, 200);
  const sent = b.sent.emails.at(-1);
  assert.match(sent.text, /Stop these emails: https:\/\/manager\.test\/api\/unsubscribe\?t=[\w-]{32}\nFortune 5 Agency, 1 Main St, Atlanta$/);
  assert.equal(sent.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  const link = /<(.+)>/.exec(sent.headers['List-Unsubscribe'])[1].replace('https://manager.test', '');
  const out = (await import('../api/unsubscribe.js')).default;
  // Opening the link changes nothing: mail scanners open links.
  assert.match(await (await call(out, link)).text(), /Stop emails from Fortune 5 Agency\?/);
  assert.equal(b.db['core.email_consents'][0].state, 'yes');
  assert.match(await (await call(out, link, { method: 'POST' })).text(), /unsubscribed/);
  assert.equal(b.db['core.email_consents'][0].state, 'no');
  assert.match((await post('mgr', promo)).body.error, /asked not to/);
  assert.equal((await post('mgr', mail())).status, 200, 'a personal email is still fine');
  assert.equal((await post('mgr', { op: 'consent', email: 'lead1@client.test', brand: 'f5', state: 'yes', how: 'I think it is ok' })).status, 409, 'a no isn’t quietly turned back');
  assert.equal((await call(out, `/api/unsubscribe?t=${'x'.repeat(32)}`)).status, 404);
});

test('An assistant’s email waits in Needs Input: only a super admin sends it, once, with their changes; or says no', async () => {
  const { b } = world({ resendFails: 1 });
  await runMirror({});
  const draft = (id, extra = {}) => ({ id: `dddddddd-0000-4000-8000-00000000000${id}`, clickup_id: 'lead1', person_id: null, sender_name: 'Pia at Fortune 5', channel: 'email', to_addr: 'lead1@client.test', from_addr: 'pia@befortune5.com', reply_to: 'pia@inbox.test', subject: 'Photos ready', body: 'Hi Robin, they are ready.', label: 'Written by an assistant', status: 'draft', brand: 'f5', purpose: 'personal', drafted_by: 'ea', send_at: future(), created_at: new Date().toISOString(), ...extra });
  b.db['core.messages'].push(draft(1), draft(2), draft(3, { body: 'Hi [first name]' }));
  // The timer never sends a draft.
  const { tick } = await import('../lib/messages.js');
  await tick();
  assert.equal(b.sent.emails.length, 0);
  const { asks } = (await go('work', '/api/work?view=asks', { cookie: as('boss') })).body;
  const [card] = asks.filter((a) => a.kind === 'email');
  assert.deepEqual([card.by.name, card.question, card.email.from, card.email.to], ['Sloane', 'Send this email to Robin Vale?', 'Pia at Fortune 5 <pia@befortune5.com>', 'lead1@client.test']);
  assert.equal((await go('work', '/api/work?view=asks', { cookie: as('mgr') })).body.asks.length, 0, 'not for managers');
  const decide = (who, id, body) => post(who, { op: 'email-decide', id: draft(id).id, ...body });
  assert.equal((await decide('mgr', 1, { action: 'send' })).status, 403);
  // Resend trouble: it goes back to waiting, with the reason.
  const failed = await decide('boss', 1, { action: 'send' });
  assert.deepEqual([failed.status, b.db['core.messages'].find((m) => m.id === draft(1).id).status], [502, 'draft']);
  const ok = await decide('boss', 1, { action: 'send', subject: 'Your photos', body: 'Hi Robin, your photos are ready.' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual([b.sent.emails.at(-1).subject, b.sent.emails.at(-1).text], ['Your photos', 'Hi Robin, your photos are ready.']);
  assert.equal((await decide('boss', 1, { action: 'send' })).status, 409, 'once');
  const m = b.db['core.messages'].find((x) => x.id === draft(1).id);
  assert.deepEqual([m.status, m.approved_by, m.drafted_by], ['sent', P.boss, 'ea']);
  assert.equal((await decide('boss', 3, { action: 'send' })).status, 400, 'unfilled brackets');
  await decide('boss', 2, { action: 'decline', note: 'Too soon' });
  const no = b.db['core.messages'].find((x) => x.id === draft(2).id);
  assert.deepEqual([no.status, no.error], ['declined', 'Too soon']);
  assert.deepEqual(b.db['core.audit_log'].filter((a) => /^message\.(approve|decline)/.test(a.action)).map((a) => a.action), ['message.approve', 'message.approve', 'message.decline']);
});

test('Keys & Domains: super admins set brand senders; one default, one sender for each brand', async () => {
  const { b } = world();
  const save = (body) => go('keys', '/api/keys', { method: 'POST', cookie: as('boss'), body: { op: 'brand-save', ...body } });
  assert.equal((await go('keys', '/api/keys', { cookie: as('mgr') })).status, 403);
  let r = await save({ name: 'Optimum Tax', fromName: 'Pia <x>', fromEmail: 'Pia@Example-Tax.com', isDefault: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const row = b.db['core.brand_senders'].find((x) => x.slug === 'optimum-tax');
  assert.deepEqual([row.from_name, row.from_email], ['Pia x', 'pia@example-tax.com']);
  assert.deepEqual(b.db['core.brand_senders'].filter((x) => x.is_default).map((x) => x.slug), ['optimum-tax']);
  assert.deepEqual(r.body.brands.rows.find((x) => x.slug === 'optimum-tax').ready, false);
  assert.match((await save({ name: 'Second JTG', fromEmail: 'a@b.com', organizationId: ORG_IDS.jtg })).body.error, /Jump Tech Group already sends/);
  assert.equal((await save({ name: 'Bad', fromEmail: 'not an address' })).status, 400);
  r = await go('keys', '/api/keys', { method: 'POST', cookie: as('boss'), body: { op: 'brand-delete', slug: 'optimum-tax' } });
  assert.ok(!r.body.brands.rows.some((x) => x.slug === 'optimum-tax'));
});
