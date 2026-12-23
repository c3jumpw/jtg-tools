// MKC Core: Admin Console → Set Up (lib/setup.js, api/setup.js): domains, Resend accounts and Systeme.io sub-accounts, checked where they live. All data is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, install, call, seedOrganizations, ORG_IDS } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { setupHome, setupAction, recordName } = await import('../lib/setup.js');
const { clearSenderCache } = await import('../lib/senders.js');
const { allSystemeAccounts, accountForBrand, systemeKey } = await import('../lib/systeme.js');
const { BRANDS } = await import('../lib/forms-catalog.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001', mgr: 'aaaaaaaa-0000-4000-8000-000000000002' };
const boss = { personId: P.boss, email: 'boss@mkc.test', fullName: 'Bea Boss', role: 'super_admin', realRole: 'super_admin' };
const mgr = { ...boss, personId: P.mgr, role: 'manager', realRole: 'manager' };
const DKIM = 'p=MIGfMA0GCSq';
const none = async () => { throw new Error('ENOTFOUND'); };

function world({ domains = [], systeme = 200, limit = 3 } = {}) {
  clearSenderCache();
  const calls = [];
  const live = new Map(domains.map((d, n) => [d.name, { id: `d${n}`, ...d }]));
  const records = [{ record: 'SPF', name: 'send', type: 'MX', value: 'feedback-smtp.us-east-1.amazonses.com', priority: 10, status: 'not_started' }, { record: 'SPF', name: 'send', type: 'TXT', value: '"v=spf1 include:amazonses.com ~all"', status: 'not_started' }, { record: 'DKIM', name: 'resend._domainkey', type: 'TXT', value: DKIM, status: 'not_started' }];
  const b = fakeBackend({
    sqlPath: SQL,
    resend: async (init, href) => {
      const key = String(init.headers.Authorization).replace(/^Bearer /, ''), path = href.replace('https://api.resend.com', ''), method = init.method || 'GET';
      calls.push(`${method} ${path}`);
      if (path === '/emails') return Response.json({ id: 're-1' });
      if (key === 're_send') return Response.json({ statusCode: 401, name: 'restricted_api_key', message: 'This API key is restricted to only send emails' }, { status: 401 });
      if (key === 're_wrong') return Response.json({ statusCode: 400, name: 'validation_error', message: 'API key is invalid' }, { status: 400 });
      if (path === '/domains' && method === 'GET') return Response.json({ data: [...live.values()].map(({ id, name, status }) => ({ id, name, status })) });
      if (path === '/domains') { const { name } = JSON.parse(init.body); if (live.size >= limit) return Response.json({ message: 'You have reached your domain limit.' }, { status: 403 }); live.set(name, { id: `d${live.size}`, name, status: 'not_started' }); return Response.json({ id: live.get(name).id, name, status: 'not_started', records }, { status: 201 }); }
      const d = [...live.values()].find((x) => path.startsWith(`/domains/${x.id}`));
      if (path.endsWith('/verify')) { d.status = d.after || 'pending'; return Response.json({ id: d.id }); }
      return Response.json({ id: d.id, name: d.name, status: d.status, records: d.records || records });
    },
    other: async (href, init) => { calls.push(href); assert.ok(href.startsWith('https://api.systeme.io/api/tags')); return Response.json({ items: [] }, { status: systeme }); },
    seed: {
      'core.people': [{ id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true }, { id: P.mgr, email: 'mgr@mkc.test', full_name: 'Morgan Lee', active: true }],
      'core.tool_access': [{ person_id: P.boss, tool: 'frontrow', role: 'super_admin' }, { person_id: P.mgr, tool: 'frontrow', role: 'manager' }],
      'core.sessions': ['boss', 'mgr'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: new Date(Date.now() + 864e5).toISOString() })),
      'core.email_senders': [{ letter: 'A', label: 'Main', domains: ['one.test'], notes: null }, { letter: 'B', label: '', domains: ['typo.test'], notes: null }, { letter: 'C', label: '', domains: ['send.test'], notes: null }],
      'core.brand_senders': [{ slug: 'one', name: 'One', organization_id: ORG_IDS.jtg, branch_id: null, from_name: 'Pia at One', from_email: 'pia@one.test', reply_to: null, mailing_address: '', is_default: true, active: true }]
    }
  });
  install(b);
  seedOrganizations(b);
  const env = { ...process.env, RESEND_API_KEY_A: 're_a', RESEND_API_KEY_C: 're_send' };
  return { b, calls, env, live };
}
const dnsOf = (zone, { ns = ['ns01.domaincontrol.com'], txt = {}, mx = {} } = {}) => ({ resolveNs: async (n) => (n === zone ? ns : none()), resolveTxt: async (n) => (txt[n] ? txt[n].map((v) => [v]) : none()), resolveMx: async (n) => (mx[n] ? [{ exchange: mx[n], priority: 10 }] : none()), resolveCname: none });
const refused = async (p, status, re) => { const e = await p.then(() => null, (x) => x); assert.ok(e instanceof Response, `refused: ${re}`); assert.equal(e.status, status); assert.match((await e.json()).error, re); };

test('Set Up is for super admins, and never shows a key', async () => {
  const { env } = world({ domains: [{ name: 'one.test', status: 'verified' }] });
  await refused(setupHome(mgr, { env }), 403, /super admins/);
  await refused(setupAction(mgr, { op: 'domain', domain: 'one.test' }, { env }), 403, /super admins/);
  const d = await setupHome(boss, { env });
  assert.ok(!/re_a|re_send/.test(JSON.stringify(d)));
  assert.deepEqual(d.accounts.map((a) => [a.letter, a.key, a.used]), [['A', 'full', 1], ['B', 'none', 1], ['C', 'sending', 1]]);
  assert.deepEqual(d.next, { letter: 'D', variable: 'RESEND_API_KEY_D' });
  assert.deepEqual(d.domains.map((x) => [x.name, x.status, x.senders]), [['one.test', 'verified', ['One']], ['send.test', 'listed', []], ['typo.test', 'listed', []]]);
  assert.deepEqual((await setupHome(boss, { env: { ...env, RESEND_API_KEY_B: 're_a', RESEND_API_KEY_C: 're_wrong' } })).accounts.map((a) => [a.key, a.missing]), [['full', []], ['full', ['typo.test']], ['wrong', []]], 'a listed domain Resend doesn’t have is pointed out');
  assert.equal((await call((await import('../api/setup.js')).default, '/api/setup')).status, 401);
});

test('A record’s name is written as the DNS page wants it, for a domain or a part of one', () => {
  assert.deepEqual(recordName('send', 'one.test', 'one.test'), { full: 'send.one.test', short: 'send' });
  assert.deepEqual(recordName('send.bcm', 'bcm.one.test', 'one.test'), { full: 'send.bcm.one.test', short: 'send.bcm' });
  assert.deepEqual(recordName('send', 'bcm.one.test', 'one.test'), { full: 'send.bcm.one.test', short: 'send.bcm' });
  assert.deepEqual(recordName('resend._domainkey.one.test.', 'one.test', 'one.test'), { full: 'resend._domainkey.one.test', short: 'resend._domainkey' });
  assert.equal(recordName('_dmarc', 'one.test', 'one.test').short, '_dmarc');
});

test('A domain: added to an account with room, its records found one by one in DNS, then verified', async () => {
  const { b, env, live, calls } = world({ domains: [{ name: 'one.test', status: 'verified' }] });
  const go = (body, dns = dnsOf('new.test')) => setupAction(boss, body, { env, dns });
  await refused(go({ op: 'domain-add', domain: 'not a domain', letter: 'A' }), 400, /befortune5/);
  await refused(go({ op: 'domain-add', domain: 'nowhere.test', letter: 'A' }), 400, /Nothing answers/);
  await refused(go({ op: 'domain-add', domain: 'new.test', letter: 'B' }), 409, /RESEND_API_KEY_B isn’t set/);
  await refused(go({ op: 'domain-add', domain: 'new.test', letter: 'C' }), 409, /Full access/);
  let s = await go({ op: 'domain-add', domain: 'https://www.New.test/about', letter: 'a' });
  assert.deepEqual([s.domain, s.account.letter, s.status, s.dns.host, s.records.length, s.records.some((r) => r.seen)], ['new.test', 'A', 'not_started', 'GoDaddy', 4, false]);
  assert.deepEqual(s.records.map((r) => [r.type, r.short, r.priority]), [['MX', 'send', 10], ['TXT', 'send', null], ['TXT', 'resend._domainkey', null], ['TXT', '_dmarc', null]]);
  assert.equal(s.records[1].value, 'v=spf1 include:amazonses.com ~all', 'without the quotes');
  assert.deepEqual(b.db['core.email_senders'].find((r) => r.letter === 'A').domains, ['one.test', 'new.test'], 'and it sends from that account from now on');
  const some = dnsOf('new.test', { txt: { 'send.new.test': ['v=spf1 include:amazonses.com ~all'], 'resend._domainkey.new.test': ['p=other'] }, mx: { 'send.new.test': 'feedback-smtp.us-east-1.amazonses.com' } });
  s = await go({ op: 'domain-check', domain: 'new.test' }, some);
  assert.deepEqual([s.status, s.records.map((r) => r.seen)], ['pending', [true, true, false, false]]);
  live.get('new.test').after = 'verified';
  s = await go({ op: 'domain-check', domain: 'new.test' }, some);
  assert.equal(s.status, 'verified');
  const before = calls.filter((c) => c.endsWith('/verify')).length;
  await go({ op: 'domain-check', domain: 'new.test' }, some);
  assert.equal(calls.filter((c) => c.endsWith('/verify')).length, before, 'a ready domain isn’t asked about again');
  // Adding it twice only shows it.
  assert.equal((await go({ op: 'domain-add', domain: 'new.test', letter: 'A' })).status, 'verified');
  assert.equal(calls.filter((c) => c === 'POST /domains').length, 1);
});

test('A full account says so in Resend’s words; a domain not in Resend starts from the beginning', async () => {
  const { env } = world({ domains: ['one.test', 'two.test', 'three.test'].map((name) => ({ name, status: 'verified' })) });
  await refused(setupAction(boss, { op: 'domain-add', domain: 'new.test', letter: 'A' }, { env, dns: dnsOf('new.test') }), 409, /reached your domain limit\. Its free plan holds 3 domains, and account A has 3/);
  const s = await setupAction(boss, { op: 'domain', domain: 'new.test' }, { env, dns: dnsOf('elsewhere.test') });
  assert.deepEqual([s.status, s.account, s.dns, s.records], ['none', null, null, []]);
});

test('A test email goes from the brand’s sender to the person’s own sign-in email, and only when it can', async () => {
  const { b, env } = world({ domains: [{ name: 'one.test', status: 'pending' }] });
  await refused(setupAction(boss, { op: 'domain-test', slug: 'one' }, { env }), 409, /can’t send yet/);
  await refused(setupAction(boss, { op: 'domain-test', slug: 'nope' }, { env }), 400, /Save the sender/);
  const w = world({ domains: [{ name: 'one.test', status: 'verified' }] });
  assert.deepEqual(await setupAction(boss, { op: 'domain-test', slug: 'one' }, { env: w.env }), { sent: 'boss@mkc.test' });
  const sent = w.b.sent.emails.at(-1);
  assert.deepEqual([sent.from, sent.to, sent.reply_to], ['Pia at One <pia@one.test>', ['boss@mkc.test'], ['boss@mkc.test']]);
  assert.ok(b);
});

test('Systeme.io: a new sub-account takes the brands ticked, with its own key; the others stay', async () => {
  const { b, env } = world();
  const go = (body, e = env) => setupAction(boss, body, { env: e });
  await refused(go({ op: 'systeme-save', name: 'Jtg' }), 409, /Jump Tech Group is there already/);
  const r = await go({ op: 'systeme-save', name: 'Party Co 2', brands: ['PD', 'nope'] });
  assert.equal(r.id, 'PARTYCO');
  const row = r.rows.find((x) => x.id === 'PARTYCO');
  assert.deepEqual([row.variable, row.set, row.brands.map((x) => x.key), row.custom], ['SYSTEME_API_KEY_PARTYCO', false, ['PD'], true]);
  const all = await allSystemeAccounts({ select: async () => b.db['core.systeme_accounts'] });
  assert.deepEqual([accountForBrand(BRANDS.PD, all), accountForBrand(BRANDS.F5, all), accountForBrand(BRANDS.PD)], ['PARTYCO', 'JTG', 'JTG']);
  assert.equal(systemeKey('PARTYCO', { SYSTEME_API_KEY_PARTYCO: ' k ' }, all), 'k');
  await refused(go({ op: 'systeme-save', name: 'Other', brands: ['PD'] }), 400, /goes to Party Co 2/);
  assert.match((await go({ op: 'systeme-check', id: 'PARTYCO' })).why, /SYSTEME_API_KEY_PARTYCO isn’t set/);
  assert.deepEqual(await go({ op: 'systeme-check', id: 'PARTYCO' }, { ...env, SYSTEME_API_KEY_PARTYCO: 'k' }), { ok: true });
  assert.ok((await go({ op: 'systeme-delete', id: 'PARTYCO' })).systeme.every((x) => x.id !== 'PARTYCO'));
  const w = world({ systeme: 401 });
  assert.match((await setupAction(boss, { op: 'systeme-check', id: 'JTG' }, { env: { ...w.env, SYSTEME_API_KEY_JTG: 'k' } })).why, /not the main account/);
});
