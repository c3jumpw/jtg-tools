// MKC Core: push notifications (lib/push.js), profile change requests (lib/people.js),
// sending email as yourself (lib/senders.js) and the time zone helper (js/people.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify, generateKeyPairSync } from 'node:crypto';
import { fakeBackend, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { vapidHeader, notify } = await import('../lib/push.js');
const { resendKeyFor, clearSenderCache } = await import('../lib/senders.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001', mgr: 'aaaaaaaa-0000-4000-8000-000000000002', am: 'aaaaaaaa-0000-4000-8000-000000000003' };
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

function world({ pushAnswer = 201, domains = {} } = {}) {
  const pushed = [];
  const b = fakeBackend({
    sqlPath: SQL,
    other: async (href, init) => {
      if (!/^https:\/\/(fcm\.googleapis\.com|web\.push\.apple\.com)\//.test(href)) return undefined;
      pushed.push({ href, init });
      return new Response(null, { status: typeof pushAnswer === 'function' ? pushAnswer(href) : pushAnswer });
    },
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
      'core.tool_access': [{ person_id: P.boss, tool: 'frontrow', role: 'super_admin' }, { person_id: P.mgr, tool: 'frontrow', role: 'manager' }, { person_id: P.am, tool: 'frontrow', role: 'account_manager' }],
      'core.sessions': ['boss', 'mgr', 'am'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: future() }))
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', SITE_URL: 'https://manager.test', FROM_EMAIL: 'MKC Core <team@mkc.test>', RESEND_API_KEY: 're_core' });
  clearSenderCache();
  return { b, pushed };
}
const route = async (name) => (await import(`../api/${name}.js`)).default;
const send = async (name, path, opts) => { const r = await call(await route(name), path, opts); return { status: r.status, body: await r.json() }; };
const sub = (n, host = 'fcm.googleapis.com') => ({ endpoint: `https://${host}/fcm/send/device-${n}`, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } });

test('VAPID: MKC Core signs each push with its own key, which browsers can check', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const keys = { public_key: b64url(Buffer.concat([Buffer.from([4]), fromB64url(jwk.x), fromB64url(jwk.y)])), private_jwk: privateKey.export({ format: 'jwk' }) };
  const header = vapidHeader('https://fcm.googleapis.com/fcm/send/abc', keys, 'mailto:team@mkc.test', Date.UTC(2027, 0, 1));
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
  assert.ok(m);
  assert.deepEqual(JSON.parse(fromB64url(m[2])), { aud: 'https://fcm.googleapis.com', exp: Date.UTC(2027, 0, 1) / 1000 + 43200, sub: 'mailto:team@mkc.test' });
  assert.equal(m[4], keys.public_key);
  const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, format: 'jwk' });
  assert.ok(verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key: pub, dsaEncoding: 'ieee-p1363' }, fromB64url(m[3])));
});

test('Push: devices turn on, get an empty signed push, then fetch what to show; gone devices are let go', async () => {
  const { b, pushed } = world({ pushAnswer: (href) => (href.endsWith('device-2') ? 410 : 201) });
  const key = await send('push', '/api/push?op=key', { cookie: as('mgr') });
  assert.match(key.body.publicKey, /^B[A-Za-z0-9_-]{86}$/, 'a P-256 public key');
  assert.equal((await send('push', '/api/push?op=key', { cookie: as('am') })).body.publicKey, key.body.publicKey, 'made once');
  assert.ok(!JSON.stringify(key.body).includes('"d"'), 'never the private key');
  assert.equal((await send('push', '/api/push', { method: 'POST', cookie: as('mgr'), body: { op: 'subscribe', subscription: { ...sub(9), endpoint: 'https://evil.test/collect' } } })).status, 400, 'only real push services');
  assert.equal((await send('push', '/api/push', { method: 'POST', cookie: as('mgr'), body: { op: 'subscribe', subscription: sub(1), label: 'Chrome on Windows' } })).status, 200);
  assert.equal((await send('push', '/api/push', { method: 'POST', cookie: as('mgr'), body: { op: 'subscribe', subscription: sub(2, 'web.push.apple.com'), label: 'Safari on iPhone' } })).status, 200);
  const t = await send('push', '/api/push', { method: 'POST', cookie: as('mgr'), body: { op: 'test' } });
  assert.deepEqual([t.body.told, t.body.pushed, t.body.failed], [1, 1, 1]);
  assert.equal(pushed.length, 2);
  assert.equal(pushed[0].init.headers['Content-Length'], '0', 'no text in the push');
  assert.equal(pushed[0].init.body, undefined);
  assert.match(pushed[0].init.headers.Authorization, /^vapid t=.+, k=B/);
  const left = await send('push', '/api/push', { cookie: as('mgr') });
  assert.deepEqual(left.body.devices.map((d) => d.label), ['Chrome on Windows'], 'the 410 device is removed');
  const next = await ask('mgr', sub(1).endpoint);
  assert.deepEqual(next.notifications.map((n) => [n.kind, n.title]), [['test', 'It works']]);
  assert.deepEqual((await ask('am')).notifications, [], 'only your own');
  assert.equal(b.db['core.notifications'].length, 1);
});

// What a woken device asks (sw.js).
const ask = async (who, endpoint = '') => (await send('push', '/api/push', { method: 'POST', cookie: as(who), body: { op: 'next', endpoint } })).body;
const choose = (who, body) => send('push', '/api/push', { method: 'POST', cookie: as(who), body: { op: 'choices', ...body } });
const turnOn = (who, n) => send('push', '/api/push', { method: 'POST', cookie: as(who), body: { op: 'subscribe', subscription: sub(n), label: `Device ${n}` } });

test('Push: a phone and a computer both show it, two pushes close together never say something vague, and many become a few', async () => {
  const { b } = world();
  await turnOn('mgr', 1); await turnOn('mgr', 2);
  b.db['core.push_subscriptions'].forEach((s) => { s.last_shown_at = new Date(Date.now() - 60000).toISOString(); });
  await notify([P.mgr], { kind: 'inbox', title: 'Text from Robin', body: 'Running late', url: '/#/inbox' });
  assert.deepEqual((await ask('mgr', sub(1).endpoint)).notifications.map((n) => n.title), ['Text from Robin']);
  assert.deepEqual((await ask('mgr', sub(2).endpoint)).notifications.map((n) => n.title), ['Text from Robin'], 'the second device too');
  const again = (await ask('mgr', sub(1).endpoint)).notifications;
  assert.deepEqual(again.map((n) => n.title), ['Text from Robin'], 'asked again with nothing new: the same one, which replaces itself');
  for (let i = 1; i <= 7; i++) await notify([P.mgr], { kind: 'work', title: `Assigned to you: ${i}`, url: '/#/work' });
  const many = (await ask('mgr', sub(1).endpoint)).notifications;
  assert.deepEqual(many.map((n) => n.title), ['3 more while you were away', 'Assigned to you: 4', 'Assigned to you: 5', 'Assigned to you: 6', 'Assigned to you: 7']);
  assert.equal(many[0].url, '/#/profile/settings');
  // Written a moment before the device last asked, and saved a moment after: still new to it.
  await new Promise((r) => setTimeout(r, 5));
  const just = new Date(Date.now() - 2).toISOString();
  await ask('mgr', sub(1).endpoint);
  b.db['core.notifications'].push({ ...b.db['core.notifications'].at(-1), id: 'n-late', title: 'Saved late', ready_at: just, shown_at: null });
  assert.deepEqual((await ask('mgr', sub(1).endpoint)).notifications.map((n) => n.title), ['Saved late']);
  // Three or more questions are one notification.
  for (let i = 1; i <= 3; i++) await notify([P.mgr], { kind: 'input', title: 'Sam needs your input', body: `Question ${i}`, url: '/#/work/i/1' });
  const asked = (await ask('mgr', sub(1).endpoint)).notifications;
  assert.deepEqual([asked.length, asked[0].title, asked[0].body, asked[0].url], [1, '3 questions are waiting on you', 'Question 1 · Question 2', '/#/work/t/input']);
});

test('Push choices: each kind on its own, private previews, the icon’s number, and bad quiet hours refused', async () => {
  const { b, pushed } = world();
  await turnOn('mgr', 1);
  // Switching one off, then another, keeps both off.
  await choose('mgr', { notify: { inbox: false } });
  let r = await choose('mgr', { notify: { requests: false } });
  assert.deepEqual(r.body.kinds.map((k) => [k.kind, k.on]), [['input', true], ['work', true], ['due', true], ['meeting', true], ['inbox', false], ['requests', false], ['chat', true]]);
  assert.equal((await notify([P.mgr, P.boss], { kind: 'inbox', title: 'Text from Robin', url: '/#/inbox' })).told, 1);
  assert.ok(!b.db['core.notifications'].some((n) => n.person_id === P.mgr && n.kind === 'inbox'));
  assert.equal(pushed.length, 0);
  r = await choose('mgr', { details: false, badge: false });
  assert.deepEqual([r.body.details, r.body.badge, r.body.kinds.find((k) => k.kind === 'inbox').on], [false, false, false]);
  await notify([P.mgr], { kind: 'work', title: 'Assigned to you: Payroll', body: 'Secret name', url: '/#/work/i/1' });
  const n = await ask('mgr', sub(1).endpoint);
  assert.deepEqual([n.notifications[0].title, n.notifications[0].body, n.notifications[0].url, 'badge' in n], ['Something new in Work', '', '/#/work/i/1', false]);
  assert.equal((await ask('boss')).badge, 0, 'the number for the icon, when it is wanted');
  assert.equal((await choose('mgr', { quiet: { on: true, from: '9pm', to: '07:00' } })).status, 400);
  assert.equal((await choose('mgr', { quiet: { on: true, from: '08:00', to: '08:00' } })).status, 400);
  assert.deepEqual((await send('push', '/api/push', { cookie: as('mgr') })).body.recent.map((x) => x.title), ['Assigned to you: Payroll']);
});

test('Quiet hours: nothing is sent until they end, then the timer sends it; what the database wrote down goes too', async () => {
  const { b, pushed } = world();
  const { quietUntil } = await import('../lib/web-push.js');
  const { release } = await import('../lib/push.js');
  const night = { on: true, from: '21:00', to: '07:00', tz: 'America/New_York' };
  assert.equal(quietUntil(night, Date.parse('2026-12-23T04:30:00Z')), '2026-12-23T12:00:00.000Z', '11:30 PM waits until 7 AM');
  assert.equal(quietUntil(night, Date.parse('2026-12-23T12:00:00Z')), null, '7 AM is over');
  assert.equal(quietUntil({ ...night, on: false }, Date.parse('2026-12-23T04:30:00Z')), null);
  assert.equal(quietUntil({ on: true, from: '12:00', to: '13:30', tz: 'America/New_York' }, Date.parse('2026-12-23T18:00:00Z')), '2026-12-23T18:30:00.000Z');

  await turnOn('mgr', 1);
  await choose('mgr', { quiet: night });
  const late = Date.parse('2026-12-23T04:30:00Z');
  const out = await notify([P.mgr], { kind: 'work', title: 'Assigned to you: Later', url: '/#/work' }, { now: late });
  assert.deepEqual([out.told, out.held, out.pushed], [1, 1, 0]);
  assert.equal(pushed.length, 0);
  assert.deepEqual(await release({ now: late + 3600_000 }), { released: 0 }, 'still quiet');
  const morning = Date.parse('2026-12-23T12:02:00Z');
  assert.deepEqual(await release({ now: morning }), { released: 1, pushed: 1, failed: 0 });
  assert.equal(pushed.length, 1);
  assert.deepEqual(await release({ now: morning + 300_000 }), { released: 0 }, 'once');

  // An assistant's question, written down by the database (sql/038 ask_tell), waiting for the timer.
  const row = (id, extra = {}) => ({ id, person_id: P.mgr, kind: 'input', title: 'Sam needs your input', body: 'Which one?', url: '/#/work/i/1', created_at: new Date(late).toISOString(), ready_at: new Date(late).toISOString(), sent_at: null, shown_at: null, ...extra });
  b.db['core.notifications'].push(row('aaaaaaaa-1111-4000-8000-000000000001'));
  assert.deepEqual(await release({ now: late + 60_000 }), { released: 0, held: 1 }, 'their quiet hours count for it too');
  assert.deepEqual((await release({ now: morning + 600_000 })).pushed, 1);
  await choose('mgr', { notify: { input: false } });
  b.db['core.notifications'].push(row('aaaaaaaa-1111-4000-8000-000000000002'));
  assert.equal((await release({ now: morning + 900_000 })).released, 0, 'a kind they switched off stays quiet');
  assert.equal(pushed.length, 2);
});

test('Settings: theme, clock, week and start page save at once and come back at sign-in; nothing else is accepted', async () => {
  world();
  const save = (body) => send('profile', '/api/profile', { method: 'PATCH', cookie: as('am'), body });
  let r = await save({ theme: 'auto', prefs: { clock: '24' } });
  assert.deepEqual([r.body.person.theme, r.body.person.prefs, r.body.request], ['auto', { clock: '24' }, null]);
  r = await save({ prefs: { week: 'mon', start: 'work/t/input' } });
  assert.deepEqual(r.body.person.prefs, { clock: '24', week: 'mon', start: 'work/t/input' }, 'one at a time, keeping the others');
  await choose('am', { quiet: { on: true, from: '21:00', to: '07:00', tz: 'America/New_York' } });
  await save({ timezone: 'America/Chicago' });
  assert.equal((await send('push', '/api/push', { cookie: as('am') })).body.quiet.tz, 'America/Chicago', 'quiet hours follow the time zone');
  assert.equal((await save({ prefs: { start: 'https://evil.test' } })).status, 400);
  assert.equal((await save({ theme: 'neon' })).status, 400);
  const me = (await send('auth-me', '/api/auth-me', { cookie: as('am') })).body;
  assert.deepEqual([me.theme, me.prefs.start, me.badge], ['auto', 'work/t/input', true]);
});

test('Where you’re signed in: your own devices only; sign one or all the others out, and their notifications stop', async () => {
  const { b } = world();
  const extra = (n, who = 'mgr') => ({ token_hash: sha(`${who}-extra-${n}`), email: `${who}@mkc.test`, person_id: P[who], expires_at: future(), user_agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', created_at: new Date().toISOString() });
  b.db['core.sessions'].push(extra(1), extra(2), extra(3, 'boss'), { ...extra(4), expires_at: new Date(0).toISOString() });
  await turnOn('mgr', 1); await turnOn('mgr', 2); await turnOn('boss', 3);
  let r = await send('profile', '/api/profile?op=sessions', { cookie: as('mgr') });
  assert.deepEqual(r.body.sessions.map((s) => s.here), [true, false, false]);
  assert.ok(!JSON.stringify(r.body).includes(sha('mgr-extra-1')), 'never the whole fingerprint');
  assert.equal((await send('profile', '/api/profile', { method: 'POST', cookie: as('mgr'), body: { op: 'signout', id: r.body.sessions[0].id } })).status, 400, 'not this device');
  await send('profile', '/api/profile', { method: 'POST', cookie: as('mgr'), body: { op: 'signout', id: sha('boss-extra-3').slice(0, 16) } });
  assert.ok(Date.parse(b.db['core.sessions'].find((s) => s.token_hash === sha('boss-extra-3')).expires_at) > Date.now(), 'never someone else’s');
  r = await send('profile', '/api/profile', { method: 'POST', cookie: as('mgr'), body: { op: 'signout', id: sha('mgr-extra-1').slice(0, 16) } });
  assert.equal(r.body.sessions.length, 2);
  r = await send('profile', '/api/profile', { method: 'POST', cookie: as('mgr'), body: { op: 'signout-others', endpoint: sub(1).endpoint } });
  assert.deepEqual([r.body.ended, r.body.sessions.length, r.body.sessions[0].here], [1, 1, true]);
  assert.deepEqual(b.db['core.push_subscriptions'].map((s) => s.label).sort(), ['Device 1', 'Device 3']);
  assert.equal((await send('profile', '/api/profile', { cookie: as('boss') })).status, 200);
});

test('Sign-in code: works once, five tries, only the newest, and the link and its code end together', async () => {
  const { b } = world();
  let ip = 0;
  const request = async (email) => { const r = await send('auth-request', '/api/auth-request', { method: 'POST', headers: { 'x-forwarded-for': `10.9.0.${++ip}` }, body: { email } }); return r.body; };
  const letter = () => b.sent.emails[b.sent.emails.length - 1];
  const codeIn = (mail) => /signing in: (\d{8})/.exec(mail.text)[1];
  const enter = (email, code) => send('auth-callback', '/api/auth-callback', { method: 'POST', headers: { 'x-forwarded-for': `10.9.1.${++ip}` }, body: { email, code } });
  const said = await request('mgr@mkc.test');
  assert.deepEqual(await request('stranger@mkc.test'), said, 'the same answer for anyone');
  assert.equal(b.sent.emails.length, 1);
  const first = codeIn(letter());
  assert.ok(letter().html.includes(first) && !letter().subject.includes(first), 'in the email, not in its subject');
  assert.ok(!JSON.stringify(b.db['core.signin_codes']).includes(first), 'only a fingerprint is kept');
  await request('mgr@mkc.test');
  const code = codeIn(letter());
  if (first !== code) assert.equal((await enter('mgr@mkc.test', first)).body.code, 'badcode', 'an older code');
  assert.equal((await enter('boss@mkc.test', code)).body.code, 'codegone', 'someone else’s address');
  const ok = await enter('mgr@mkc.test', `${code.slice(0, 4)} ${code.slice(4)}`);
  assert.deepEqual([ok.status, ok.body.ok], [200, true]);
  assert.equal((await enter('mgr@mkc.test', code)).body.code, 'codegone', 'once');
  const link = /#signin=([A-Za-z0-9_-]+)/.exec(letter().text)[1];
  assert.equal((await send('auth-callback', '/api/auth-callback', { method: 'POST', body: { t: link } })).body.code, 'used', 'its link is over too');
  // And the other way round.
  await request('am@mkc.test');
  const am = letter();
  assert.equal((await send('auth-callback', '/api/auth-callback', { method: 'POST', body: { t: /#signin=([A-Za-z0-9_-]+)/.exec(am.text)[1] } })).status, 200);
  assert.equal((await enter('am@mkc.test', codeIn(am))).body.code, 'codegone');
  // Five wrong tries end a code, even for the right one.
  await request('boss@mkc.test');
  const right = codeIn(letter());
  const wrong = right === '00000000' ? '11111111' : '00000000';
  const tries = [];
  for (let i = 0; i < 5; i++) tries.push((await enter('boss@mkc.test', wrong)).body.code);
  assert.deepEqual(tries, ['badcode', 'badcode', 'badcode', 'badcode', 'codegone']);
  assert.equal((await enter('boss@mkc.test', right)).body.code, 'codegone');
});

test('Clients hear on their phones: a published update, a reply and portfolio pieces, only with a device on and only what they want', async () => {
  const { tellCompany, clientPush, portalUrl } = await import('../lib/client-push.js');
  const { b, pushed } = world();
  const ORG = '99999999-0000-4000-8000-000000000001', CO = '99999999-0000-4000-8000-000000000002';
  const K = ['a', 'b', 'c'].map((_, i) => `99999999-0000-4000-8000-00000000001${i}`);
  b.db['frontrow.contacts'].push(...K.map((id, i) => ({ id, email: `k${i}@client.test`, full_name: `Client ${i}`, active: i !== 2 })));
  b.db['frontrow.contact_companies'].push(...K.map((id) => ({ contact_id: id, company_id: CO, role: 'member' })));
  const company = { id: CO, name: 'Acme', organization_id: ORG };
  await clientPush.subscribe(K[0], { subscription: sub(1), label: 'Phone' });
  await clientPush.subscribe(K[2], { subscription: sub(3), label: 'Left' });
  let r = await tellCompany(company, { kind: 'updates', title: 'October results', body: 'Leads up', path: '#/u/1' });
  assert.deepEqual([r.told, r.pushed], [1, 1], 'one has a device; one has none; one is switched off');
  assert.deepEqual(b.db['frontrow.notifications'].map((n) => [n.contact_id, n.organization_id, n.url]), [[K[0], ORG, '#/u/1']]);
  assert.equal(pushed[0].init.body, undefined, 'no text in the push');
  await clientPush.save(K[0], { notify: { replies: false } });
  assert.equal((await tellCompany(company, { kind: 'replies', title: 'Sam replied' })).told, 0);
  assert.equal((await tellCompany(company, { kind: 'portfolio', title: 'New in your portfolio', path: '#/portfolio' }, { quietly: 6 })).told, 1);
  assert.equal((await tellCompany(company, { kind: 'portfolio', title: 'New in your portfolio', path: '#/portfolio' }, { quietly: 6 })).told, 0, 'not again within six hours');
  assert.equal(portalUrl({ slug: 'acme' }, 'frontrow.test', '#/u/1'), '/acme#/u/1');
  assert.equal(portalUrl({ slug: 'acme', custom_domain: 'clients.acme.test' }, 'clients.acme.test:443', '#/u/1'), '/#/u/1');
  assert.equal(portalUrl({ slug: 'acme' }, 'x', 'https://evil.test'), '/acme#/');
});

test('Clock and weeks: 24-hour times and Monday weeks where chosen', async () => {
  const { applyClock, applyTimeZone } = await import('../js/look.js');
  const { monthWeeks } = await import('../js/calendar.js');
  const at = new Date('2027-01-12T20:05:00Z');
  applyTimeZone('America/New_York');
  assert.equal(at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' '), '3:05 PM');
  applyClock('24');
  assert.equal(at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }), '15:05');
  assert.equal(at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), 'Jan 12', 'dates stay dates');
  applyClock('12'); applyTimeZone('');
  assert.equal(monthWeeks(2027, 0, 0)[0][0].key, '2026-12-27');
  assert.equal(monthWeeks(2027, 0, 1)[0][0].key, '2026-12-28');
  assert.equal(monthWeeks(2026, 1, 1)[0][0].key, '2026-01-26', 'a month starting on Sunday');
});

test('Profile changes: managers and team members ask, super admins approve or decline; preferences save at once', async () => {
  const { b } = world();
  // A super admin's own changes save at once.
  let r = await send('profile', '/api/profile', { method: 'PATCH', cookie: as('boss'), body: { knownAs: 'Bea', phone: '(404) 555-0100' } });
  assert.deepEqual([r.status, r.body.request, r.body.person.knownAs, r.body.person.phone], [200, null, 'Bea', '(404) 555-0100']);

  r = await send('profile', '/api/profile', { method: 'PATCH', cookie: as('mgr'), body: { timezone: 'America/Chicago', phone: '(470) 555-0199', links: { intro: 'https://book.test/mo' } } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.person.timezone, r.body.person.phone, r.body.person.links.intro], ['America/Chicago', '', ''], 'the time zone saves, the rest waits');
  assert.deepEqual(r.body.request.diff.map((d) => d.label), ['Intro call link', 'Work phone']);
  // Asking again adds to the same request.
  r = await send('profile', '/api/profile', { method: 'PATCH', cookie: as('mgr'), body: { sendFrom: 'morgan@befortune5.com' } });
  assert.deepEqual(r.body.request.diff.map((d) => d.label).sort(), ['Intro call link', 'Sends email as', 'Work phone']);
  assert.equal(b.db['core.profile_requests'].filter((q) => q.status === 'pending').length, 1);
  assert.equal((await send('profile', '/api/profile', { method: 'PATCH', cookie: as('mgr'), body: { links: { intro: 'ftp://nope' } } })).status, 400);
  // Super admins hear about it: in their notifications and by email.
  assert.ok(b.db['core.notifications'].some((n) => n.person_id === P.boss && n.kind === 'requests' && n.title === 'Profile change to review: Morgan Lee'));
  assert.ok(b.sent.emails.some((e) => e.to[0] === 'boss@mkc.test' && /Profile change to review: Morgan Lee/.test(e.subject)));

  const list = await send('team', '/api/team?op=requests', { cookie: as('boss') });
  assert.equal(list.body.requests.length, 1);
  const id = list.body.requests[0].id;
  assert.equal((await send('team', '/api/team?op=decide', { method: 'POST', cookie: as('mgr'), body: { id, decision: 'approve' } })).status, 403);
  r = await send('team', '/api/team?op=decide', { method: 'POST', cookie: as('boss'), body: { id, decision: 'approve' } });
  assert.deepEqual(r.body, { done: true, status: 'approved' });
  const mine = (await send('profile', '/api/profile', { cookie: as('mgr') })).body.person;
  assert.deepEqual([mine.phone, mine.links.intro, mine.sendFrom, mine.request], ['(470) 555-0199', 'https://book.test/mo', 'morgan@befortune5.com', null]);
  assert.equal((await send('team', '/api/team?op=decide', { method: 'POST', cookie: as('boss'), body: { id, decision: 'decline' } })).status, 409, 'decided already');

  // Declined, with a note; and taken back.
  await send('profile', '/api/profile', { method: 'PATCH', cookie: as('am'), body: { personalPhone: '(470) 555-0123' } });
  const [q] = (await send('team', '/api/team?op=requests', { cookie: as('boss') })).body.requests;
  await send('team', '/api/team?op=decide', { method: 'POST', cookie: as('boss'), body: { id: q.id, decision: 'decline', note: 'Use your work phone' } });
  assert.equal((await send('profile', '/api/profile', { cookie: as('am') })).body.person.personalPhone, '');
  assert.ok(b.db['core.notifications'].some((n) => n.person_id === P.am && n.body === 'Not saved: Personal phone. Note: Use your work phone'));
  await send('profile', '/api/profile', { method: 'PATCH', cookie: as('am'), body: { knownAs: 'Ave' } });
  r = await send('profile', '/api/profile?op=request', { method: 'DELETE', cookie: as('am') });
  assert.equal(r.body.person.request, null);
  assert.equal((await send('profile', '/api/profile', { method: 'PATCH', cookie: as('am'), body: { knownAs: '' } })).status, 400, 'nothing changed');
  assert.ok(['profile.request', 'profile.request_approved', 'profile.request_declined'].every((a) => b.db['core.audit_log'].some((x) => x.action === a)));
});

test('Sending as yourself: the Resend account that has the domain, from its list or Resend’s own answer; never MKC Core’s key', async () => {
  world({ domains: { re_f: ['newbrand.com'], re_a: 'sending-only' } });
  const env = { RESEND_API_KEY: 're_core', RESEND_API_KEY_A: 're_a', RESEND_API_KEY_F: 're_f' };
  assert.deepEqual(await resendKeyFor('mk@newbrand.com', env), { ok: true, key: 're_f', account: 'F', variable: 'RESEND_API_KEY_F', domain: 'newbrand.com', how: 'resend' });
  assert.deepEqual(await resendKeyFor('mk@befortune5.com', env), { ok: true, key: 're_a', account: 'A', variable: 'RESEND_API_KEY_A', domain: 'befortune5.com', how: 'list' });
  assert.equal((await resendKeyFor('mk@j-tgroup.com', env)).error, 'RESEND_API_KEY_B isn’t set on MKC Core (it sends for j-tgroup.com).');
  assert.equal((await resendKeyFor('mk@unknown.test', env)).ok, false);
});

test('Time zone: a picked time is read in the person’s zone, across the clock change', async () => {
  const { zonedToIso } = await import('../js/people.js');
  assert.equal(zonedToIso('2027-01-12T09:30', 'America/New_York'), '2027-01-12T14:30:00.000Z');
  assert.equal(zonedToIso('2027-07-12T09:30', 'America/New_York'), '2027-07-12T13:30:00.000Z');
  assert.equal(zonedToIso('2027-01-12T09:30', 'America/Los_Angeles'), '2027-01-12T17:30:00.000Z');
  assert.equal(zonedToIso('2027-01-12T09:30', 'Africa/Lagos'), '2027-01-12T08:30:00.000Z');
  assert.equal(zonedToIso('not a time'), null);
});
