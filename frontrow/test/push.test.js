/* Client push notifications and Settings (api/push.js, api/me.js; lib/client-push.js is shared with MKC Core and tested there too). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, install, call, seedOrganizations, ORG_IDS } from './fake-postgrest.js';

const SQL = new URL('../../frontrow-manager/sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const PAT = 'bbbbbbbb-0000-4000-8000-000000000001', NIA = 'bbbbbbbb-0000-4000-8000-000000000005', ACME = 'cccccccc-0000-4000-8000-000000000001';
const as = (who) => `__Host-frontrow_sid=${who}-token`;
const sub = (n) => ({ endpoint: `https://web.push.apple.com/device-${n}`, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } });

function world() {
  const pushed = [];
  const b = fakeBackend({
    sqlPath: SQL,
    other: async (href, init) => { if (!href.startsWith('https://web.push.apple.com/')) return undefined; pushed.push({ href, init }); return new Response(null, { status: 201 }); },
    seed: {
      ...seedOrganizations(),
      'frontrow.companies': [{ id: ACME, name: 'Acme', organization_id: ORG_IDS.jtg, active: true, branding: {}, source: 'clickup', clickup_account_id: 'acc1' }],
      'frontrow.contacts': [{ id: PAT, email: 'pat@acme.test', full_name: 'Pat Client', active: true }, { id: NIA, email: 'nia@acme.test', full_name: 'Nia New', active: true }],
      'frontrow.contact_companies': [PAT, NIA].map((contact_id) => ({ contact_id, company_id: ACME, role: 'member', source: 'clickup' })),
      'frontrow.accounts': [PAT, NIA].map((contact_id) => ({ contact_id, password_hash: 'x', status: 'active', failed_attempts: 0 })),
      'frontrow.client_sessions': [['pat', PAT], ['pat2', PAT], ['nia', NIA]].map(([w, contact_id]) => ({ token_hash: sha(`${w}-token`), contact_id, created_at: new Date().toISOString(), expires_at: future(), user_agent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36' }))
    }
  });
  install(b, {});
  return { b, pushed };
}
const go = async (name, path, opts) => { const r = await call((await import(`../api/${name}.js`)).default, path, opts); return { status: r.status, body: await r.json() }; };
const push = (who, body) => go('push', '/api/push', { method: 'POST', cookie: as(who), body });

test('a client turns a phone on, tests it, and the phone is told what to show, with their organization’s name and page', async () => {
  const { b, pushed } = world();
  assert.equal((await go('push', '/api/push')).status, 401);
  assert.match((await go('push', '/api/push?op=key', { cookie: as('pat') })).body.publicKey, /^B[A-Za-z0-9_-]{86}$/);
  assert.equal((await push('pat', { op: 'subscribe', subscription: { ...sub(1), endpoint: 'https://evil.test/x' } })).status, 400);
  assert.equal((await push('pat', { op: 'subscribe', subscription: sub(1), label: 'JTG app on iPhone' })).status, 200);
  const t = await push('pat', { op: 'test' });
  assert.deepEqual([t.body.told, t.body.pushed], [1, 1]);
  assert.equal(pushed[0].init.body, undefined);
  const { tellCompany } = await import('../lib/client-push.js');
  b.db['frontrow.push_subscriptions'][0].last_shown_at = new Date(Date.now() - 60000).toISOString();
  await tellCompany({ id: ACME, organization_id: ORG_IDS.jtg }, { kind: 'updates', title: 'October results', body: 'Leads up 32%', path: '#/u/1' });
  const n = await push('pat', { op: 'next', endpoint: sub(1).endpoint });
  assert.deepEqual(n.body.notifications.map((x) => [x.title, x.body, x.url]).slice(-1), [['October results', 'Leads up 32%', '/jtg#/u/1']]);
  assert.match(n.body.notifications[0].icon, /^\/assets\/.+\/icon-192\.png$/);
  assert.equal(n.body.home, '/jtg#/');
  assert.deepEqual((await push('nia', { op: 'next', endpoint: sub(1).endpoint })).body.notifications, [], 'only their own, whatever address they name');
  const d = await go('push', '/api/push', { cookie: as('pat') });
  assert.deepEqual(d.body.kinds.map((k) => k.kind), ['updates', 'replies', 'portfolio']);
  assert.deepEqual(d.body.devices.map((x) => x.label), ['JTG app on iPhone']);
});

test('choices save one at a time and leave the email choice alone; private previews hide the words', async () => {
  const { b } = world();
  await go('me', '/api/me', { method: 'PATCH', cookie: as('pat'), body: { emailMode: 'weekly' } });
  await push('pat', { op: 'choices', notify: { portfolio: false } });
  const r = await push('pat', { op: 'choices', details: false });
  assert.deepEqual([r.body.kinds.map((k) => k.on), r.body.details], [[true, true, false], false]);
  assert.equal((await go('me', '/api/me', { cookie: as('pat') })).body.emailMode, 'weekly');
  assert.equal(b.db['frontrow.notification_prefs'].length, 1);
  await push('pat', { op: 'subscribe', subscription: sub(1), label: 'Phone' });
  b.db['frontrow.push_subscriptions'][0].last_shown_at = new Date(Date.now() - 60000).toISOString();
  const { tellClients } = await import('../lib/client-push.js');
  await tellClients([PAT], { kind: 'replies', title: 'Sam replied', body: 'About your invoice', path: '#/u/1', organizationId: ORG_IDS.jtg });
  const [n] = (await push('pat', { op: 'next', endpoint: sub(1).endpoint })).body.notifications;
  assert.deepEqual([n.title, n.body, n.url], ['Your team replied', '', '/jtg#/u/1']);
});

test('signing out everywhere else ends the other sign-ins and their notifications, never this one or anyone else’s', async () => {
  const { b } = world();
  await push('pat', { op: 'subscribe', subscription: sub(1), label: 'This phone' });
  await push('pat2', { op: 'subscribe', subscription: sub(2), label: 'Old laptop' });
  await push('nia', { op: 'subscribe', subscription: sub(3), label: 'Nia' });
  assert.deepEqual((await go('me', '/api/me?view=sessions', { cookie: as('pat') })).body.sessions.map((s) => s.here), [true, false]);
  const r = await go('me', '/api/me?action=signout-others', { method: 'POST', cookie: as('pat'), body: { endpoint: sub(1).endpoint } });
  assert.deepEqual(r.body.sessions.map((s) => s.here), [true]);
  assert.equal((await go('me', '/api/me', { cookie: as('pat2') })).body.authenticated, false);
  assert.equal((await go('me', '/api/me', { cookie: as('nia') })).body.authenticated, true);
  assert.deepEqual(b.db['frontrow.push_subscriptions'].map((s) => s.label).sort(), ['Nia', 'This phone']);
});
