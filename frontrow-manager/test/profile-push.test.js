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
  const next = await send('push', '/api/push?op=next', { cookie: as('mgr') });
  assert.deepEqual(next.body.notifications.map((n) => [n.kind, n.title]), [['test', 'MKC Core notifications are on']]);
  assert.deepEqual((await send('push', '/api/push?op=next', { cookie: as('mgr') })).body.notifications, [], 'shown once');
  assert.deepEqual((await send('push', '/api/push?op=next', { cookie: as('am') })).body.notifications, [], 'only your own');

  // Kinds: switching Inbox off means no Inbox notifications for them.
  await send('push', '/api/push', { method: 'POST', cookie: as('mgr'), body: { op: 'kinds', notify: { inbox: false } } });
  const r = await notify([P.mgr, P.boss], { kind: 'inbox', title: 'Text from Robin', url: '/#/inbox' });
  assert.equal(r.told, 1);
  assert.ok(!b.db['core.notifications'].some((n) => n.person_id === P.mgr && n.kind === 'inbox'));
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
