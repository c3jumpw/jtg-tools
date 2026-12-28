// MKC Core: the digital team calling MK to a meeting (core.office_call, sql/045): what his phone
// shows, his switch, quiet hours and private previews, the Join page, and what a tap may open (sw.js).
// The function itself was run on a real Postgres; here its file is checked against the rest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fakeBackend, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { KINDS, release } = await import('../lib/push.js');
const file = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const SQL = file('../sql/045_core_office_call.sql');
const CHAT_SQL = file('../sql/051_core_team_chat.sql');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001', mgr: 'aaaaaaaa-0000-4000-8000-000000000002' };
const OFFICE = 'https://mkp-office.mkcworkspace.com';
const CALL = 'cccccccc-0000-4000-8000-000000000001';
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const at = (min) => new Date(Date.now() + min * 60000).toISOString();

function world({ note = {}, notify = {} } = {}) {
  const pushed = [];
  const b = fakeBackend({
    sqlPath: new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname,
    other: async (href) => { if (!href.startsWith('https://web.push.apple.com/')) return undefined; pushed.push(href); return new Response(null, { status: 201 }); },
    seed: {
      'core.people': [{ id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true }, { id: P.mgr, email: 'mgr@mkc.test', full_name: 'Morgan Lee', active: true }],
      'core.tool_access': [{ person_id: P.boss, tool: 'frontrow', role: 'super_admin' }, { person_id: P.mgr, tool: 'frontrow', role: 'manager' }],
      'core.sessions': ['boss', 'mgr'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: at(1440) })),
      'core.person_profiles': [{ person_id: P.boss, notify }],
      'core.push_subscriptions': [{ id: 's1', person_id: P.boss, endpoint: 'https://web.push.apple.com/boss-phone', p256dh: 'B'.repeat(87), auth: 'a'.repeat(22), failures: 0, created_at: at(-600), last_shown_at: at(-60) }],
      // As core.office_call writes it.
      'core.notifications': [{ id: CALL, person_id: P.boss, kind: 'meeting', title: 'Pat and Sam are meeting', body: 'Morning check-in', url: `${OFFICE}/#/meet/1`, from_code: 'pa', called_for: at(-1), created_at: at(-900), ready_at: at(-1), sent_at: null, shown_at: null, ...note }]
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', SITE_URL: 'https://manager.test' });
  return { b, pushed };
}
const send = async (path, opts) => { const r = await call((await import('../api/push.js')).default, path, opts); return { status: r.status, body: await r.json() }; };
const next = async (who) => (await send('/api/push', { method: 'POST', cookie: as(who), body: { op: 'next', endpoint: 'https://web.push.apple.com/boss-phone' } })).body.notifications;

test('Office call: the kinds match the database, and the function keeps the office functions’ permissions', () => {
  const kinds = /check \(kind in \(([^)]+)\)\)/.exec(SQL)[1].split(',').map((k) => k.trim().replace(/'/g, ''));
  // sql/051 adds "chat" to the same check, and drops none of them.
  assert.match(CHAT_SQL, /replace\(d, '''test''::text', '''test''::text, ''chat''::text'\)/);
  for (const k of Object.keys(KINDS)) assert.ok(k === 'chat' || kinds.includes(k), `${k} is allowed in core.notifications`);
  assert.equal(KINDS.meeting, 'Team meetings');
  assert.match(SQL, /security definer set search_path = ''/);
  assert.match(SQL, /revoke all on function core\.office_call\(text, text, text, text, timestamptz\) from public, anon, authenticated;/);
  assert.match(SQL, /grant execute on function core\.office_call\(text, text, text, text, timestamptz\) to service_role;/);
  assert.match(SQL, /a\.status = 'active'/);
});

test('Office call: the timer sends it, the phone shows it with the office’s link, and it’s on by default', async () => {
  const { pushed } = world();
  assert.deepEqual((await send('/api/push', { cookie: as('boss') })).body.kinds.find((k) => k.kind === 'meeting'), { kind: 'meeting', label: 'Team meetings', on: true });
  assert.equal((await release()).released, 1);
  assert.equal(pushed.length, 1);
  assert.deepEqual((await next('boss')).map((n) => [n.kind, n.title, n.body, n.url, n.page]), [['meeting', 'Pat and Sam are meeting', 'Morning check-in', `${OFFICE}/#/meet/1`, `/#/meeting/${CALL}`]]);
  assert.equal((await send('/api/push', { cookie: as('boss') })).body.recent[0].url, `/#/meeting/${CALL}`, 'the list in Settings goes by the Join page');
});

test('Office call: not before its time, held by quiet hours, dropped when switched off, private when asked', async () => {
  let w = world({ note: { ready_at: at(20), called_for: at(20) } });
  assert.equal((await release()).released, 0);
  assert.equal(w.pushed.length, 0);
  const ny = (min) => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(Date.now() + min * 60000));
  w = world({ notify: { quiet: { on: true, from: ny(-60), to: ny(60), tz: 'America/New_York' } } });
  assert.deepEqual(await release(), { released: 0, held: 1 });
  assert.ok(Date.parse(w.b.db['core.notifications'][0].ready_at) > Date.now(), 'it waits for them to end');
  assert.equal(w.pushed.length, 0);
  w = world({ notify: { meeting: false } });
  assert.equal((await release()).released, 0);
  assert.equal(w.pushed.length, 0);
  world({ notify: { details: false } });
  await release();
  assert.deepEqual((await next('boss')).map((n) => [n.title, n.body]), [['A team meeting is starting', '']]);
});

test('Office call: the Join page is for the person called, and only ever links to the office', async () => {
  world();
  const r = await send(`/api/push?op=meeting&id=${CALL}`, { cookie: as('boss') });
  assert.deepEqual([r.status, r.body.title, r.body.url], [200, 'Pat and Sam are meeting', `${OFFICE}/#/meet/1`]);
  assert.equal((await send(`/api/push?op=meeting&id=${CALL}`, { cookie: as('mgr') })).status, 404);
  assert.equal((await send('/api/push?op=meeting&id=nope', { cookie: as('boss') })).status, 404);
  for (const url of ['https://evil.test/', `${OFFICE}.evil.test/`, 'https://mkp-office.mkcworkspace.com@evil.test/', 'javascript:alert(1)', 'http://mkp-office.mkcworkspace.com/']) {
    world({ note: { url } });
    assert.equal((await send(`/api/push?op=meeting&id=${CALL}`, { cookie: as('boss') })).body.url, '', url);
    assert.equal((await next('boss'))[0].url, `/#/meeting/${CALL}`, `${url} never reaches the phone`);
  }
});

/** Runs sw.js with a fake browser; answers what a tap on this notification opened. */
async function tap(data, { ua = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', wins = [], blocks = false } = {}) {
  const on = {}; const opened = []; const waits = [];
  const self = {
    location: { href: 'https://core.test/sw.js?name=MKC%20Core', origin: 'https://core.test' }, navigator: { userAgent: ua }, registration: {}, skipWaiting() {},
    addEventListener: (k, f) => { on[k] = f; },
    clients: { claim() {}, matchAll: async () => wins, openWindow: async (u) => { if (blocks && !u.startsWith('https://core.test')) throw new Error('not allowed'); opened.push(u); return null; } }
  };
  vm.runInNewContext(file('../sw.js'), { self, URL, setTimeout, clearTimeout, MessageChannel: Channel, fetch: null });
  on.notificationclick({ notification: { data, close() {} }, waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  return opened;
}
// The browser's own keeps a test running for ever.
class Channel { constructor() { this.port1 = {}; this.port2 = { postMessage: (d) => this.port1.onmessage && this.port1.onmessage({ data: d }) }; } }
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

test('A tap opens the office and no other site; an iPhone goes by the Join page', async () => {
  const data = { url: `${OFFICE}/#/meet/1`, page: `/#/meeting/${CALL}` };
  assert.deepEqual(await tap(data), [`${OFFICE}/#/meet/1`]);
  assert.deepEqual(await tap(data, { ua: IPHONE }), [`https://core.test/#/meeting/${CALL}`]);
  assert.deepEqual(await tap(data, { blocks: true }), [`https://core.test/#/meeting/${CALL}`], 'a browser that refuses falls back to it too');
  for (const url of ['https://evil.test/', `${OFFICE}.evil.test/`, 'https://mkp-office.mkcworkspace.com@evil.test/', 'https://mkcworkspace.com/', 'https://core.mkcworkspace.com/', 'http://mkp-office.mkcworkspace.com/', 'https://mkp-office.mkcworkspace.com:8443/', 'javascript:alert(1)', '//evil.test/x']) {
    assert.deepEqual(await tap({ url, page: 'https://evil.test/' }), [], url);
  }
  assert.deepEqual(await tap({ url: `${OFFICE}/`, page: 'https://evil.test/' }, { ua: IPHONE }), ['https://core.test/'], 'the page is always this app’s own');
});

test('A tap on anything else still opens the app at its page', async () => {
  assert.deepEqual(await tap({ url: '/#/work/i/1' }), ['https://core.test/#/work/i/1']);
  assert.deepEqual(await tap({ url: '#/inbox' }, { ua: IPHONE }), ['https://core.test/#/inbox']);
  assert.deepEqual(await tap(undefined), ['https://core.test/']);
  const went = [];
  const win = { url: 'https://core.test/', focused: true, focus: async () => {}, postMessage: (m, [port]) => { went.push(m.url); port.postMessage('ok'); } };
  assert.deepEqual(await tap({ url: `${OFFICE}/#/meet/1`, page: `/#/meeting/${CALL}` }, { ua: IPHONE, wins: [win] }), []);
  assert.deepEqual(went, [`/#/meeting/${CALL}`], 'in the window that is already open');
});
