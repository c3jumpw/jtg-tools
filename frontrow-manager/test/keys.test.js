// MKC Core: Admin Console → Keys & Domains (lib/keys.js, lib/senders.js, api/keys.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fakeBackend, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { SETTINGS, settingsReport, systemeReport } = await import('../lib/keys.js');
const { resendKeyFor, clearSenderCache, accounts } = await import('../lib/senders.js');
const { SYSTEME_ACCOUNTS } = await import('../lib/systeme.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const ROOT = new URL('..', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001', mgr: 'aaaaaaaa-0000-4000-8000-000000000002', am: 'aaaaaaaa-0000-4000-8000-000000000003' };
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const registered = (name) => SETTINGS.some((s) => (s.family ? s.family.test(name) : s.name === name || (s.alt || []).includes(name)));

function world({ domains = {}, env = {} } = {}) {
  const b = fakeBackend({
    sqlPath: SQL,
    resend: async (init, href) => {
      if (href && href.endsWith('/domains')) {
        const key = String(init.headers.Authorization).replace(/^Bearer /, '');
        return domains[key] === 'sending-only' ? new Response('{}', { status: 401 }) : new Response(JSON.stringify({ data: (domains[key] || []).map((name) => ({ name, status: 'verified' })) }), { status: 200 });
      }
      return new Response('{"id":"x"}', { status: 200 });
    },
    seed: {
      'core.people': [
        { id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true },
        { id: P.mgr, email: 'mgr@mkc.test', full_name: 'Morgan Lee', active: true },
        { id: P.am, email: 'am@mkc.test', full_name: 'Avery Stone', active: true }
      ],
      'core.person_profiles': [{ person_id: P.mgr, send_from_email: 'morgan@befortune5.com' }, { person_id: P.am, send_from_email: 'avery@elsewhere.test' }],
      'core.tool_access': [{ person_id: P.boss, tool: 'frontrow', role: 'super_admin' }, { person_id: P.mgr, tool: 'frontrow', role: 'manager' }, { person_id: P.am, tool: 'frontrow', role: 'account_manager' }],
      'core.sessions': ['boss', 'mgr', 'am'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: future() }))
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', SITE_URL: 'https://manager.test', FROM_EMAIL: 'MKC Core <team@mkc.test>', RESEND_API_KEY: 're_core', ...env });
  clearSenderCache();
  return b;
}
const keysRoute = async () => (await import('../api/keys.js')).default;
const send = async (path, opts) => { const r = await call(await keysRoute(), path, opts); return { status: r.status, body: await r.json() }; };

test('every server setting the code reads is described on Keys & Domains', () => {
  const files = ['lib', 'api'].flatMap((d) => readdirSync(ROOT + d).filter((f) => f.endsWith('.js')).map((f) => `${ROOT}${d}/${f}`));
  const missing = new Set();
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\benv\.([A-Z][A-Z0-9_]+)/g)) if (!registered(m[1])) missing.add(m[1]);
    // Names built from a prefix (RESEND_API_KEY_${letter}, GEMINI_MODEL_${level}) need a family.
    for (const m of src.matchAll(/`([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_)\$\{/g)) if (!registered(`${m[1]}A`)) missing.add(`${m[1]}…`);
  }
  for (const a of Object.values(SYSTEME_ACCOUNTS)) for (const v of a.vars) if (!registered(v)) missing.add(v);
  assert.deepEqual([...missing], [], 'add these to SETTINGS in lib/keys.js');
  const names = SETTINGS.map((s) => s.name);
  assert.equal(new Set(names).size, names.length, 'each setting once');
  for (const s of SETTINGS) assert.ok(s.what && s.where && s.group && ['required', 'optional', 'cutover'].includes(s.need), s.name);
});

test('the settings list says set or not, and never carries a value', () => {
  const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'sk-very-secret', RESEND_API_KEY_A: 're_aaa', RESEND_API_KEY_C: 're_ccc', SYSTEME_API_KEY_UNYWEBS: 'sys_u', GEMINI_API_KEY: '  ' };
  const r = settingsReport(env);
  const text = JSON.stringify(r);
  for (const v of ['sk-very-secret', 're_aaa', 're_ccc', 'sys_u', 'x.supabase.co']) assert.ok(!text.includes(v), v);
  assert.equal(r.find((s) => s.name === 'SUPABASE_SERVICE_ROLE_KEY').set, true);
  assert.equal(r.find((s) => s.name === 'GEMINI_API_KEY').set, false, 'blank is not set');
  assert.deepEqual(r.find((s) => s.name === 'RESEND_API_KEY_<letter>').members, ['RESEND_API_KEY_A', 'RESEND_API_KEY_C']);
  assert.deepEqual(r.find((s) => s.name === 'SYSTEME_API_KEY_<SUB-ACCOUNT>').members, ['SYSTEME_API_KEY_UNYWEBS']);
  // The Jump Tech Group key under either name: SYSTEME_API_KEY_JTG, or the CRM's SYSTEME_API_KEY.
  assert.deepEqual([r.find((s) => s.name === 'SYSTEME_API_KEY_JTG').set, settingsReport({ SYSTEME_API_KEY_JTG: 'j' }).find((s) => s.name === 'SYSTEME_API_KEY_JTG').set], [false, true]);
  assert.equal(settingsReport({ SYSTEME_API_KEY: 'j' }).find((s) => s.name === 'SYSTEME_API_KEY_JTG').as, 'SYSTEME_API_KEY');
  assert.deepEqual(systemeReport({ SYSTEME_API_KEY: 'j' }).map((x) => [x.variable, x.set])[0], ['SYSTEME_API_KEY', true]);
  assert.deepEqual(systemeReport({ SYSTEME_API_KEY_JTG: 'j' }).map((x) => [x.variable, x.set])[0], ['SYSTEME_API_KEY_JTG', true]);
  const sys = systemeReport({ SYSTEME_API_KEY_MAMBAYCO: 'k' });
  assert.deepEqual(sys.map((x) => [x.id, x.set]), [['JTG', false], ['UNYWEBS', false], ['MAMBAYCO', true]]);
  assert.ok(sys.every((x) => !/unybase/i.test(x.name)), 'no main-account key');
});

test('Resend accounts: only super admins; the CRM’s list until edited; Resend’s own answer shown beside it', async () => {
  world({ domains: { re_a: ['mkcworkspace.com', 'befortune5.com', 'extra.mkc.test'], re_f: 'sending-only' }, env: { RESEND_API_KEY_A: 're_a', RESEND_API_KEY_F: 're_f' } });
  assert.equal((await send('/api/keys', { cookie: as('mgr') })).status, 403);
  assert.equal((await send('/api/keys', { method: 'POST', cookie: as('am'), body: { op: 'sender-save', letter: 'F', domains: ['x.test'] } })).status, 403);
  const r = await send('/api/keys', { cookie: as('boss') });
  assert.equal(r.status, 200);
  assert.ok(!JSON.stringify(r.body).includes('re_a') && !JSON.stringify(r.body).includes('re_core'), 'never a key');
  const A = r.body.senders.accounts.find((a) => a.letter === 'A');
  assert.equal(A.keySet, true);
  assert.equal(A.check, 'checked');
  assert.deepEqual(A.notVerified, ['buildmystart-up.com']);
  assert.deepEqual(A.notListed, ['extra.mkc.test']);
  assert.deepEqual(A.people, [{ name: 'Morgan Lee', email: 'morgan@befortune5.com' }]);
  const F = r.body.senders.accounts.find((a) => a.letter === 'F');
  assert.deepEqual([F.listed, F.keySet, F.check], [false, true, 'sending-only'], 'a key with no list row still shows, to be given its domains');
  assert.equal(r.body.senders.accounts.find((a) => a.letter === 'B').check, 'no-key');
  assert.deepEqual(r.body.senders.unmatched, [{ name: 'Avery Stone', email: 'avery@elsewhere.test' }]);
  assert.deepEqual(r.body.resendKeys, ['A', 'F']);
  assert.deepEqual(r.body.senders.own, { keySet: true, domains: [{ domain: 'mkc.test', account: null }] }, 'MKC Core’s own key and where it sends from');
  // Match Resend: account A's list becomes what Resend has verified there; a sending-only key can't.
  const matched = await send('/api/keys', { method: 'POST', cookie: as('boss'), body: { op: 'sender-match', letter: 'A' } });
  const A2 = matched.body.senders.accounts.find((a) => a.letter === 'A');
  assert.deepEqual([A2.domains, A2.notVerified, A2.notListed], [['mkcworkspace.com', 'befortune5.com', 'extra.mkc.test'], [], []]);
  assert.equal((await send('/api/keys', { method: 'POST', cookie: as('boss'), body: { op: 'sender-match', letter: 'F' } })).status, 409);
  assert.equal((await send('/api/keys', { method: 'POST', cookie: as('boss'), body: { op: 'sender-match', letter: 'B' } })).status, 400);
});

test('Resend accounts: add and change domains on the page; one account per domain; sending follows the page', async () => {
  const b = world({ env: { RESEND_API_KEY_F: 're_f', RESEND_API_KEY_B: 're_b' }, domains: { re_f: 'sending-only', re_b: 'sending-only' } });
  const save = (body) => send('/api/keys', { method: 'POST', cookie: as('boss'), body: { op: 'sender-save', ...body } });
  assert.equal((await save({ letter: 'F', domains: ['not a domain'] })).status, 400);
  assert.match((await save({ letter: 'F', domains: ['j-tgroup.com'] })).body.error, /already on account B/);
  assert.equal((await save({ letter: '1', domains: ['x.test'] })).status, 400);
  let r = await save({ letter: 'f', label: 'Resend · New brand', domains: ['NewBrand.com', '@shop.newbrand.com', 'newbrand.com', ''], notes: 'MK’s second login' });
  assert.equal(r.status, 200);
  assert.deepEqual(b.db['core.email_senders'].map((x) => x.letter).sort(), ['A', 'B', 'C', 'D', 'E', 'F'], 'the first edit keeps the CRM’s accounts as rows');
  const F = r.body.senders.accounts.find((a) => a.letter === 'F');
  assert.deepEqual([F.label, F.domains, F.notes, F.listed], ['Resend · New brand', ['newbrand.com', 'shop.newbrand.com'], 'MK’s second login', true]);
  assert.deepEqual(await resendKeyFor('mk@shop.newbrand.com', { RESEND_API_KEY_F: 're_f' }), { ok: true, key: 're_f', account: 'F', variable: 'RESEND_API_KEY_F', domain: 'shop.newbrand.com', how: 'list' });
  // Moving a domain: take it off one account, then add it to another.
  await save({ letter: 'B', domains: ['mkholdinco.com', 'wearepartydesigners.com'] });
  assert.equal((await save({ letter: 'F', domains: ['newbrand.com', 'shop.newbrand.com', 'j-tgroup.com'] })).status, 200);
  r = await send('/api/keys', { method: 'POST', cookie: as('boss'), body: { op: 'sender-test', email: 'kim@j-tgroup.com' } });
  assert.deepEqual(r.body, { ok: true, account: 'F', variable: 'RESEND_API_KEY_F', domain: 'j-tgroup.com', how: 'list' });
  r = await send('/api/keys', { method: 'POST', cookie: as('boss'), body: { op: 'sender-test', email: 'kim@nowhere.test' } });
  assert.equal(r.body.ok, false);
  assert.ok(!JSON.stringify(r.body).includes('re_'), 'the test never shows a key');
  r = await send('/api/keys', { method: 'POST', cookie: as('boss'), body: { op: 'sender-delete', letter: 'F' } });
  assert.ok(!r.body.senders.accounts.find((a) => a.letter === 'F').listed, 'off the list; its key still shows as set');
  assert.equal((await resendKeyFor('mk@newbrand.com', { RESEND_API_KEY_F: 're_f' })).ok, false);
  assert.ok(['email_sender.save', 'email_sender.delete'].every((a) => b.db['core.audit_log'].some((x) => x.action === a)));
  assert.equal(Object.keys(await accounts()).length, 5);
});
