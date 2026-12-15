/* My Work as a calendar feed (lib/calendar-feed.js, api/calendar.js, sql/019),
 * against the fake PostgREST. All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { nyToday } = await import('../lib/mywork.js');
const { icsText, fold, icsFor } = await import('../lib/calendar-feed.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'b1b1b1b1-0000-4000-8000-000000000001', mgr: 'b1b1b1b1-0000-4000-8000-000000000002' };
const S = 'c1c1c1c1-0000-4000-8000-000000000001';
const PR = 'd1d1d1d1-0000-4000-8000-000000000001';
const I = (n) => `a1a1a1a1-0000-4000-8000-${String(n).padStart(12, '0')}`;
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const post = (who, body) => ({ method: 'POST', cookie: as(who), body });
const TODAY = nyToday();
const dayAt = (n) => new Date(Date.parse(`${TODAY}T17:00:00Z`) + n * 864e5).toISOString();
const statuses = [{ name: 'to do', type: 'open' }, { name: 'done', type: 'closed' }];

function world() {
  const item = (n, title, extra = {}) => ({ id: I(n), project_id: PR, parent_id: null, title, body: '', status: 'to do', status_type: 'open', closed: false, priority: null, due_at: null, due_has_time: false, start_at: null, tags: [], fields: {}, recurrence: null, sort: n, source: 'native', clickup_id: null, archived: false, created_by: P.boss, completed_at: null, ...extra });
  const b = fakeBackend({
    sqlPath: SQL,
    seed: {
      'core.people': [{ id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true }, { id: P.mgr, email: 'mgr@mkc.test', full_name: 'Morgan Manager', active: true }],
      'core.tool_access': [{ person_id: P.mgr, tool: 'frontrow', role: 'manager' }],
      'core.sessions': ['boss', 'mgr'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: future() })),
      'core.work_spaces': [{ id: S, slug: 'jtg', name: 'JTG', team_id: null, private: false, sort: 0, archived: false }],
      'core.work_projects': [{ id: PR, space_id: S, name: 'Admin Tasks', kind: 'tasks', statuses, description: '', fields: [], clickup_list_id: null, sort: 0, archived: false }],
      'core.work_items': [
        item(1, 'Send the Vale, Co. proposal; then call', { due_at: dayAt(2) }),
        item(2, 'No date yet'),
        item(3, 'Shipped', { due_at: dayAt(-1), closed: true, status: 'done', status_type: 'closed' }),
        item(4, 'Morgan’s own', { due_at: dayAt(1) })
      ],
      'core.work_assignees': [{ item_id: I(1), person_id: P.mgr }, { item_id: I(2), person_id: P.mgr }, { item_id: I(3), person_id: P.mgr }, { item_id: I(4), person_id: P.boss }]
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', MANAGER_URL: 'https://core.mkc.test', SITE_URL: 'https://core.mkc.test' });
  return b;
}
const api = async () => (await import('../api/calendar.js')).default;
const fetchFeed = async (h, url) => { const u = new URL(url); const r = await call(h, `${u.pathname}${u.search}`, {}); return { status: r.status, type: r.headers.get('content-type'), text: await r.text() }; };

test('calendar text: escaped, folded at 75 bytes, all-day events, Someday and undated left out', () => {
  assert.equal(icsText('a,b;c\\d\ne'), 'a\\,b\;c\\\\d\\ne');
  const long = `SUMMARY:${'é'.repeat(60)}`;
  const lines = fold(long).split('\r\n');
  assert.ok(lines.every((l) => Buffer.byteLength(l) <= 75), lines.map((l) => Buffer.byteLength(l)).join(','));
  assert.equal(lines.map((l, i) => (i ? l.slice(1) : l)).join(''), long);
  const ics = icsFor([
    { source: 'work', id: 'x1', title: 'Pay the venue', where: 'JTG › Admin', status: 'to do', due_day: '2026-12-31' },
    { source: 'crm', id: 'x2', title: 'Call back', where: 'Leads · next action', due_day: '2026-12-20', record: { key: 'leads', id: '86abc' } },
    { source: 'work', id: 'x3', title: 'Later', due_day: '2026-12-22', someday: true },
    { source: 'work', id: 'x4', title: 'Whenever', due_day: '' }
  ], { base: 'https://core.mkc.test', now: new Date('2026-12-15T07:00:00Z') });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 2);
  assert.match(ics, /DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101\r\n/);
  assert.match(ics, /URL:https:\/\/core\.mkc\.test\/#\/leads\/86abc\r\n/);
  assert.match(ics, /DTSTAMP:20261215T070000Z/);
});

test('links use the MKC address the person is on, never one a request makes up', async () => {
  const { baseFor } = await import('../lib/calendar-feed.js');
  const env = { MANAGER_URL: 'https://frontrow-manager.mkcworkspace.com' };
  assert.equal(baseFor('https://core.mkcworkspace.com', env), 'https://core.mkcworkspace.com');
  assert.equal(baseFor('https://frontrow-manager.mkcworkspace.com', env), 'https://frontrow-manager.mkcworkspace.com');
  assert.equal(baseFor('https://evil.example.com', env), 'https://frontrow-manager.mkcworkspace.com');
  assert.equal(baseFor('https://core.mkcworkspace.com.evil.example', env), 'https://frontrow-manager.mkcworkspace.com');
  assert.equal(baseFor('http://core.mkcworkspace.com', env), 'https://frontrow-manager.mkcworkspace.com');
});

test('a person makes a private link, shown once; a calendar reads their own open dated items; a new link or Stop ends the old one', async () => {
  const b = world();
  const h = await api();
  let res = await call(h, '/api/calendar', { cookie: as('mgr') });
  assert.deepEqual(await res.json(), { ready: true, live: null });
  res = await call(h, '/api/calendar', post('mgr', { op: 'make' }));
  const made = await res.json();
  assert.match(made.url, /^https:\/\/core\.mkc\.test\/api\/calendar\?t=cal_[0-9a-f]{40}$/);
  assert.match(made.webcal, /^webcal:\/\/core\.mkc\.test\//);
  const token = new URL(made.url).searchParams.get('t');
  assert.ok(!JSON.stringify(b.db['core.calendar_feeds']).includes(token), 'only the hash is kept');
  res = await call(h, '/api/calendar', { cookie: as('mgr') });
  const st = await res.json();
  assert.equal(st.live.hint, token.slice(-4));
  assert.ok(!JSON.stringify(st).includes(token), 'never shown again');

  let feed = await fetchFeed(h, made.url);
  assert.equal(feed.status, 200, feed.text);
  assert.match(feed.type, /^text\/calendar/);
  assert.equal((feed.text.match(/BEGIN:VEVENT/g) || []).length, 1, 'open and dated only, and only Morgan’s');
  assert.match(feed.text, /SUMMARY:Send the Vale\\, Co\. proposal\; then call/);
  assert.match(feed.text, new RegExp(`URL:https://core\\.mkc\\.test/#/work/i/${I(1)}`));
  assert.ok(b.db['core.calendar_feeds'][0].last_used_at, 'last read recorded');

  // A new link: the old one stops.
  res = await call(h, '/api/calendar', post('mgr', { op: 'make' }));
  const again = await res.json();
  assert.equal((await fetchFeed(h, made.url)).status, 404);
  assert.equal((await fetchFeed(h, again.url)).status, 200);
  // Removed from MKC Core: nothing, even with a live link.
  const access = b.db['core.tool_access'].splice(0, 1);
  assert.equal((await fetchFeed(h, again.url)).status, 404);
  b.db['core.tool_access'].push(...access);
  // Stop.
  res = await call(h, '/api/calendar', post('mgr', { op: 'stop' }));
  assert.equal(res.status, 200);
  assert.equal((await fetchFeed(h, again.url)).status, 404);
  assert.equal((await fetchFeed(h, 'https://core.mkc.test/api/calendar?t=cal_nope')).status, 404);
  assert.deepEqual(b.db['core.audit_log'].map((a) => a.action).filter((a) => a.startsWith('core.calendar')), ['core.calendar_make', 'core.calendar_make', 'core.calendar_stop']);
});
