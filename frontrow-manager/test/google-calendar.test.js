/* Google Calendar both ways (lib/google.js, lib/calendars.js, lib/calendar-sync.js,
 * lib/events.js, sql/042), against the fake PostgREST and a fake Google.
 * Every name, address and event is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, install, call } from './fake-postgrest.js';
import { fakeGoogle, EVENTS_SCOPE } from './fake-google.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { tickCalendars, plain, nyMidnight, nyDay, meetingOf, fromGoogle, routeFor, madeId } = await import('../lib/calendar-sync.js');
const { guess } = await import('../lib/calendars.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const P = { boss: 'b1b1b1b1-0000-4000-8000-000000000001', mgr: 'b1b1b1b1-0000-4000-8000-000000000002' };
const S = { home: 'c1c1c1c1-0000-4000-8000-000000000001', jtg: 'c1c1c1c1-0000-4000-8000-000000000002', mkc: 'c1c1c1c1-0000-4000-8000-000000000003' };
const LIST = 'd1d1d1d1-0000-4000-8000-000000000001', CLIENT = 'e1e1e1e1-0000-4000-8000-000000000001';
const CALS = { me: 'boss@mkc.test', personal: 'personal-cal@group.test', pro: 'pro-cal@group.test', crm: 'crm-cal@group.test', team: 'team-cal@group.test', days: 'en.usa#holiday@group.v.calendar.google.com' };
const DAY = 864e5;
const at = (days, hour = 15) => new Date(Math.floor(Date.now() / DAY) * DAY + days * DAY + hour * 36e5).toISOString();
const timed = (days, hour = 15, len = 1) => ({ start: { dateTime: at(days, hour) }, end: { dateTime: at(days, hour + len) } });
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const HOST = 'core.mkcworkspace.com';
const get = (path, who = 'boss', cookie = '') => async () => call((await import('../api/google.js')).default, path, { cookie: `${as(who)}${cookie}`, host: HOST });
const post = async (body, who = 'boss') => { const r = await call((await import('../api/google.js')).default, '/api/google', { method: 'POST', cookie: as(who), body, host: HOST }); return { status: r.status, body: await r.json() }; };
const events = async (method, path, body, who = 'boss') => { const r = await call((await import('../api/events.js')).default, `/api/events${path}`, { method, cookie: as(who), body, host: HOST }); return { status: r.status, body: await r.json() }; };

function world({ google = {}, seed = {}, env = {} } = {}) {
  const g = fakeGoogle({ calendars: [
    { id: CALS.me, name: 'Boss Outside Calendars', primary: true }, { id: CALS.personal, name: 'Boss Personal' }, { id: CALS.pro, name: 'Boss - Professional', color: '#16a765' },
    { id: CALS.crm, name: 'CRM' }, { id: CALS.team, name: 'JTG Team', role: 'reader' }, { id: CALS.days, name: 'Holidays in the United States', role: 'reader' }], ...google });
  const vault = new Map();
  const b = fakeBackend({
    sqlPath: SQL, other: g.handle,
    rpc: {
      'core.calendar_home': () => S.home,
      'core.google_key_save': ({ p_person, p_email, p_key, p_scopes }, db) => {
        let a = db['core.google_accounts'].find((x) => x.person_id === p_person && !x.revoked_at);
        if (!a) { a = { id: 'aaaaaaaa-0000-4000-8000-000000000001', person_id: p_person, email: p_email, secret_name: 's1', scopes: p_scopes, connected_at: new Date().toISOString(), started_at: null, syncing_until: null, last_sync_at: null, last_counts: null, last_error: null, revoked_at: null }; db['core.google_accounts'].push(a); }
        vault.set(a.id, p_key); a.last_error = null;
        return a.id;
      },
      'core.google_key': ({ p_account }) => vault.get(p_account) || null,
      'core.google_key_drop': ({ p_account }, db) => { vault.delete(p_account); Object.assign(db['core.google_accounts'].find((a) => a.id === p_account), { revoked_at: new Date().toISOString(), started_at: null }); db['core.calendars'] = []; for (const l of db['core.calendar_links']) l.person_id = null; return null; }
    },
    seed: {
      'core.people': [{ id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true }, { id: P.mgr, email: 'mgr@mkc.test', full_name: 'Morgan Manager', active: true }],
      'core.tool_access': [{ person_id: P.mgr, tool: 'frontrow', role: 'manager' }],
      'core.sessions': ['boss', 'mgr'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: at(1) })),
      'core.work_spaces': [
        { id: S.home, slug: 'home', name: 'Bea’s Space', private: true, members_only: true, sort: 0, archived: false },
        { id: S.jtg, slug: 'jtg', name: 'JTG', private: false, members_only: false, sort: 1, archived: false },
        { id: S.mkc, slug: 'super-admin', name: 'Super Admin', private: true, members_only: false, sort: 2, archived: false }],
      'core.work_space_members': [{ space_id: S.home, person_id: P.boss }],
      'core.hub_places': [{ key: 'personal', space_id: S.home }, { key: 'jtg', space_id: S.jtg }, { key: 'mkc', space_id: S.mkc }],
      'core.work_projects': [{ id: LIST, space_id: S.jtg, name: 'To Dos', kind: 'tasks', statuses: [], archived: false }],
      ...seed
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', GOOGLE_CLIENT_ID: 'test-google-id', GOOGLE_CLIENT_SECRET: 'test-google-secret', ...env });
  return { b, g, db: b.db, vault };
}
/** Signs in with Google as the page does, and answers where it lands. */
async function signIn(query = 'code=good-code') {
  const go = await get('/api/google?op=connect')();
  const to = new URL(go.headers.get('location')), cookie = go.headers.get('set-cookie').split(';')[0];
  const r = await get(`/api/google?${query}&state=${to.searchParams.get('state')}`, 'boss', `; ${cookie}`)();
  return { to, where: r.headers.get('location'), clears: r.headers.get('set-cookie') };
}
async function running(opts) { const w = world(opts); await signIn(); const r = await post({ op: 'start' }); assert.equal(r.status, 200); w.g.writes(); return w; }
const event = (id, f = {}) => ({ id: `a1a1a1a1-0000-4000-8000-${String(id).padStart(12, '0')}`, space_id: S.home, kind: 'event', title: `Event ${id}`, notes: '', starts_at: at(3), ends_at: at(3, 16), all_day: false, remind_at: null, reminded_at: null, place: null, link: null, guests: [], tags: [], owner_person_id: P.boss, client_company_id: null, calendar_id: null, status: 'on', came_from: 'hub', came_ref: null, ...f });
const task = (id, f = {}) => ({ id: `f1f1f1f1-0000-4000-8000-${String(id).padStart(12, '0')}`, project_id: LIST, title: `Task ${id}`, tags: [], due_at: at(2, 14), due_has_time: true, remind_at: null, closed: false, archived: false, ...f });
const linkOf = (db, id) => db['core.calendar_links'].find((l) => l.event_id === id || l.item_id === id);

test('days are New York’s, and a description comes in as plain text', () => {
  assert.equal(nyMidnight('2026-12-23'), '2026-12-23T05:00:00.000Z');
  // The clocks change on March 14 and November 7, 2027.
  assert.equal(nyMidnight('2027-03-14'), '2027-03-14T05:00:00.000Z');
  assert.equal(nyMidnight('2027-03-15'), '2027-03-15T04:00:00.000Z');
  assert.equal(nyDay('2026-12-24T04:59:59Z'), '2026-12-23');
  assert.equal(plain('Bring:<ul><li>Badge</li><li>Laptop</li></ul>See <a href="https://x.test/map">the map</a> &amp; park'), 'Bring:\n• Badge\n\n• Laptop\n\nSee the map (https://x.test/map) & park');
  assert.equal(plain('3 < 5 and 7 > 2'), '3 < 5 and 7 > 2', 'plain text stays as it is');
  assert.equal(meetingOf({ location: 'https://us02web.zoom.us/j/123?pwd=x' }), 'https://us02web.zoom.us/j/123?pwd=x');
  const all = fromGoogle({ summary: '', start: { date: '2026-12-24' }, end: { date: '2026-12-26' } });
  assert.deepEqual([all.title, all.all_day, all.starts_at, all.ends_at], ['(No title)', true, '2026-12-24T05:00:00.000Z', '2026-12-26T05:00:00.000Z']);
});

test('the first guess reads each calendar’s name, and leaves holidays off', () => {
  const { calendars, routes } = guess([
    { google_id: 'a', name: 'Outside', role: 'owner', is_primary: true }, { google_id: 'b', name: 'My Personal', role: 'owner' }, { google_id: 'c', name: 'Mine - Professional', role: 'owner' }, { google_id: 'd', name: 'MKC CRM', role: 'owner' },
    { google_id: 'e', name: 'Accounting', role: 'owner' }, { google_id: 'f', name: 'JTG Team', role: 'owner' }, { google_id: 'x#holiday@g', name: 'Holidays', role: 'reader' }], { home: 'H', places: { jtg: 'J', mkc: 'M' } });
  assert.deepEqual(calendars.map((c) => [c.name, c.mode, c.space_id]), [['Outside', 'both', 'H'], ['My Personal', 'both', 'H'], ['Mine - Professional', 'both', 'H'], ['MKC CRM', 'both', 'M'], ['Accounting', 'both', 'H'], ['JTG Team', 'in', 'J'], ['Holidays', 'off', 'H']]);
  assert.deepEqual(routes, { personal: 'b', client: 'd', else: 'c', 'tag:birthday': null, 'tag:accounting': 'e', 'tag:public-event': null });
  const plainOne = guess([{ google_id: 'a', name: 'someone@x.test', role: 'owner', is_primary: true }], { home: 'H' });
  assert.equal(plainOne.calendars[0].mode, 'both');
  assert.equal(plainOne.routes.personal, 'a');
  const r = [{ kind: 'tag', key: 'birthday', calendar_id: 1 }, { kind: 'space', key: 'H', calendar_id: 2 }, { kind: 'client', key: '', calendar_id: 3 }, { kind: 'else', key: '', calendar_id: 4 }];
  assert.deepEqual([routeFor(r, { tags: ['birthday'], spaceId: 'H' }), routeFor(r, { spaceId: 'H', clientId: 'c' }), routeFor(r, { spaceId: 'J', clientId: 'c' }), routeFor(r, { spaceId: 'J' }), routeFor(r, { chosen: 9, spaceId: 'H' })], [1, 2, 3, 4, 9]);
});

test('connecting: one address, a state that must match, and nothing moves until it is started', async () => {
  const { g, db, vault } = world();
  g.put(CALS.pro, { summary: 'Budget call', ...timed(2) });
  const { to, where, clears } = await signIn();
  assert.equal(to.searchParams.get('redirect_uri'), 'https://core.mkcworkspace.com/api/google');
  assert.equal(to.searchParams.get('access_type'), 'offline');
  assert.equal(to.searchParams.get('code_challenge_method'), 'S256');
  assert.deepEqual(to.searchParams.get('scope').split(' ').map((s) => s.split('/').pop()), ['openid', 'email', 'calendar.events', 'calendar.calendarlist.readonly']);
  assert.equal(where, '/#/profile/settings/calendars/ok');
  assert.match(clears, /Max-Age=0/);
  assert.equal(vault.size, 1);
  assert.deepEqual(await tickCalendars(), { accounts: 0 , runs: [] });
  assert.equal(db['core.events'].length, 0);
  const st = await (await get('/api/google')()).json();
  assert.equal(st.account.started, false);
  assert.equal(st.calendars.find((c) => c.name === 'JTG Team').space_id, S.jtg);
  assert.ok(!JSON.stringify(st).includes('refresh-1') && !JSON.stringify(st).includes('secret'), 'the key is never answered');
  // Someone else's link can't connect their account to this person.
  const bad = await get('/api/google?code=good-code&state=other', 'boss', '; core_google=abc.def')();
  assert.equal(bad.headers.get('location'), '/#/profile/settings/calendars/state');
  const signedOut = await call((await import('../api/google.js')).default, '/api/google?code=good-code&state=x', { host: HOST });
  assert.equal(signedOut.status, 302);
});

test('connecting: not for managers, said no, a permission left unticked, another account', async () => {
  world();
  assert.equal((await post({ op: 'start' }, 'mgr')).status, 403);
  assert.deepEqual(await (await get('/api/google', 'mgr')()).json().then((s) => [s.allowed, s.account]), [false, undefined]);
  assert.equal((await signIn('error=access_denied')).where, '/#/profile/settings/calendars/denied');
  world({ google: { scope: `openid email ${EVENTS_SCOPE}` } });
  assert.equal((await signIn()).where, '/#/profile/settings/calendars/scopes');
  world({ seed: { 'core.google_accounts': [{ id: 'x', person_id: P.boss, email: 'first@mkc.test', secret_name: 's', revoked_at: null }] } });
  assert.equal((await signIn()).where, '/#/profile/settings/calendars/other');
  world({ env: { GOOGLE_CLIENT_SECRET: '' } });
  assert.equal((await get('/api/google?op=connect')()).headers.get('location'), '/#/profile/settings/calendars/notready');
  // The older address sends them to the one Google knows.
  world();
  const old = await call((await import('../api/google.js')).default, '/api/google?op=connect', { cookie: as('boss'), host: 'frontrow-manager.mkcworkspace.com' });
  assert.equal(old.headers.get('location'), 'https://core.mkcworkspace.com/#/profile/settings/calendars');
});

test('coming in: what is left out, what goes where, and a second pass changes nothing', async () => {
  const { g, db } = await running();
  g.put(CALS.pro, { id: 'one', iCalUID: 'meet@x', summary: 'Kickoff', location: 'Suite 4', ...timed(2), hangoutLink: 'https://meet.google.com/aaa-bbbb-ccc', attendees: [{ email: 'boss@mkc.test', self: true, responseStatus: 'accepted' }, { email: 'Dana@client.test', displayName: 'Dana', responseStatus: 'tentative' }] });
  g.put(CALS.me, { id: 'one-copy', iCalUID: 'meet@x', summary: 'Kickoff', ...timed(2), organizer: { email: CALS.pro } });
  g.put(CALS.pro, { summary: 'From ClickUp', description: 'https://app.clickup.com/t/86abc', ...timed(3) });
  g.put(CALS.me, { summary: 'No thanks', ...timed(3), attendees: [{ email: 'boss@mkc.test', self: true, responseStatus: 'declined' }] });
  g.put(CALS.me, { summary: 'At the office', eventType: 'workingLocation', ...timed(3) });
  g.put(CALS.team, { summary: 'Team standup', ...timed(1) });
  g.put(CALS.team, { summary: 'Doctor', visibility: 'private', ...timed(1) });
  g.put(CALS.days, { summary: 'New Year’s Day', start: { date: '2027-01-01' }, end: { date: '2027-01-02' } });
  g.put(CALS.personal, { summary: 'Far off', ...timed(200) });
  await tickCalendars();
  const by = (t) => db['core.events'].filter((e) => e.title === t);
  assert.deepEqual(db['core.events'].map((e) => e.title).sort(), ['Doctor', 'Kickoff', 'Team standup']);
  assert.deepEqual([by('Kickoff')[0].space_id, by('Team standup')[0].space_id, by('Doctor')[0].space_id], [S.home, S.jtg, S.home], 'private in Google stays in their own space');
  assert.deepEqual([by('Kickoff')[0].place, by('Kickoff')[0].link, by('Kickoff')[0].guests], ['Suite 4', 'https://meet.google.com/aaa-bbbb-ccc', [{ email: 'dana@client.test', name: 'Dana', answer: 'maybe' }]]);
  assert.equal(linkOf(db, by('Team standup')[0].id).locked, true);
  const before = JSON.stringify([db['core.events'], db['core.calendar_links']]);
  const r = await tickCalendars();
  assert.equal(JSON.stringify([db['core.events'], db['core.calendar_links']]), before);
  assert.deepEqual([r.runs[0].in, r.runs[0].out, r.runs[0].failed], [0, 0, 0]);
  assert.deepEqual(g.writes(), [], 'nothing is written to Google');
});

test('going out: each to its calendar, once, free of doubles, and never emailing guests', async () => {
  const { g, db } = await running();
  db['core.events'].push(event(1, { title: 'Dinner' }), event(2, { title: 'Site visit', space_id: S.jtg, place: '12 Main St' }), event(3, { title: 'Renewal call', space_id: S.jtg, client_company_id: CLIENT }), event(4, { title: 'A note', kind: 'note' }), event(5, { title: 'Theirs', owner_person_id: P.mgr }), event(6, { title: 'Trip', kind: 'trip', all_day: true, starts_at: nyMidnight('2027-01-10'), ends_at: nyMidnight('2027-01-13') }));
  db['core.work_items'].push(task(1, { title: 'Call the bank' }), task(2, { title: 'No time', due_has_time: false }), task(3, { title: 'Remind me', due_at: null, due_has_time: false, remind_at: at(4) }), task(4, { title: 'Not mine' }));
  db['core.work_assignees'].push(...[1, 2, 3].map((n) => ({ item_id: task(n).id, person_id: P.boss })), { item_id: task(4).id, person_id: P.mgr });
  await tickCalendars();
  const names = (c) => g.on(c).map((e) => e.summary).sort();
  assert.deepEqual([names(CALS.personal), names(CALS.crm), names(CALS.pro)], [['Dinner', 'Trip'], ['Renewal call'], ['Call the bank', 'Remind me', 'Site visit']]);
  const trip = g.on(CALS.personal).find((e) => e.summary === 'Trip'), call1 = g.on(CALS.pro).find((e) => e.summary === 'Call the bank');
  assert.deepEqual([trip.start, trip.end], [{ date: '2027-01-10' }, { date: '2027-01-13' }]);
  assert.deepEqual([call1.transparency, Date.parse(call1.end.dateTime) - Date.parse(call1.start.dateTime)], ['transparent', 18e5]);
  assert.match(call1.description, /\/#\/work\/i\/f1f1f1f1/);
  const w = g.writes();
  assert.ok(w.every((c) => c[3].sendUpdates === 'none'));
  await tickCalendars();
  assert.deepEqual(g.writes(), []);
  // The links lost (a run cut short after Google answered): found again by id, not made twice.
  db['core.calendar_links'] = [];
  await tickCalendars();
  assert.deepEqual([names(CALS.personal), names(CALS.crm), names(CALS.pro)], [['Dinner', 'Trip'], ['Renewal call'], ['Call the bank', 'Remind me', 'Site visit']]);
  assert.equal(db['core.events'].length, 6);
  assert.equal(db['core.calendar_links'].length, 6);
});

test('one side changes, the other follows; both change, Core wins and Google’s is kept', async () => {
  const { g, db } = await running();
  g.put(CALS.pro, { id: 'evt01', summary: 'Review', description: '<b>Bring</b> the deck', location: 'Room 1', ...timed(2) });
  await tickCalendars();
  const e = db['core.events'][0];
  g.edit(CALS.pro, 'evt01', { ...timed(4) });
  await tickCalendars();
  assert.equal(e.starts_at, at(4));
  assert.deepEqual(g.writes(), []);
  Object.assign(e, { title: 'Design review' });
  await tickCalendars();
  const [w] = g.writes();
  assert.deepEqual([w[0], w[2]], ['PATCH', { summary: 'Design review' }], 'only what changed is sent, so Google’s formatting stays');
  assert.equal(g.get(CALS.pro, 'evt01').description, '<b>Bring</b> the deck');
  Object.assign(e, { place: 'Room 9' });
  g.edit(CALS.pro, 'evt01', { summary: 'Google’s name' });
  await tickCalendars();
  assert.deepEqual([g.get(CALS.pro, 'evt01').summary, g.get(CALS.pro, 'evt01').location], ['Design review', 'Room 9']);
  assert.equal(db['core.audit_log'].find((a) => a.action === 'calendar.core_won').detail.google.title, 'Google’s name');
  g.writes();
  await tickCalendars();
  assert.deepEqual(g.writes(), [], 'settled');
  // To all-day and back.
  Object.assign(e, { all_day: true, starts_at: nyMidnight('2027-01-05'), ends_at: nyMidnight('2027-01-06') });
  await tickCalendars();
  assert.deepEqual(g.get(CALS.pro, 'evt01').start, { date: '2027-01-05' });
  Object.assign(e, { all_day: false, starts_at: at(5), ends_at: at(5, 16) });
  await tickCalendars();
  assert.equal(g.get(CALS.pro, 'evt01').start.dateTime, at(5));
  assert.equal(g.get(CALS.pro, 'evt01').start.date, undefined);
});

test('a meeting link never comes back as a place, and a guest’s answer comes in', async () => {
  const { g, db } = await running();
  g.put(CALS.pro, { id: 'zoom1', summary: 'Demo', location: 'https://us02web.zoom.us/j/99', ...timed(2), attendees: [{ email: 'dana@client.test', responseStatus: 'needsAction' }] });
  await tickCalendars();
  const e = db['core.events'][0];
  assert.deepEqual([e.link, e.place], ['https://us02web.zoom.us/j/99', null]);
  e.title = 'Demo for Dana';
  await tickCalendars();
  assert.equal(g.get(CALS.pro, 'zoom1').location, 'https://us02web.zoom.us/j/99');
  g.writes();
  g.edit(CALS.pro, 'zoom1', { attendees: [{ email: 'dana@client.test', responseStatus: 'accepted' }] });
  await tickCalendars();
  assert.equal(e.guests[0].answer, 'yes');
  assert.deepEqual(g.writes(), []);
});

test('someone else’s meeting is Google’s to change', async () => {
  const { g, db } = await running();
  g.put(CALS.me, { id: 'inv01', summary: 'Their meeting', organizer: { email: 'dana@client.test' }, ...timed(2) });
  g.put(CALS.pro, { id: 'inv02', summary: 'Their other meeting', organizer: { email: 'dana@client.test' }, ...timed(2) });
  await tickCalendars();
  const e = db['core.events'].find((x) => x.title === 'Their other meeting');
  e.title = 'Renamed here';
  await tickCalendars();
  assert.equal(e.title, 'Their other meeting');
  assert.deepEqual(g.writes(), []);
  assert.equal(db['core.audit_log'].at(-1).action, 'calendar.google_kept');
  const r = await events('POST', '', { op: 'save', id: e.id, title: 'No', remind_at: at(1) });
  assert.deepEqual([r.status, r.body.event.title, r.body.event.remind_at], [200, 'Their other meeting', at(1)]);
  assert.equal((await events('POST', '', { op: 'cancel', id: e.id })).status, 409);
});

test('cancelled or gone on either side', async () => {
  const { g, db } = await running();
  for (const id of ['cxl01', 'cxl02', 'cxl03']) g.put(CALS.pro, { id, summary: id, ...timed(2) });
  await tickCalendars();
  const e = (t) => db['core.events'].find((x) => x.title === t);
  g.edit(CALS.pro, 'cxl01', { status: 'cancelled' });
  g.drop(CALS.pro, 'cxl02');
  e('cxl03').status = 'cancelled';
  await tickCalendars();
  assert.deepEqual(db['core.events'].map((x) => x.status), ['cancelled', 'cancelled', 'cancelled'], 'cancelled here, never deleted');
  assert.equal(g.get(CALS.pro, 'cxl03').status, 'cancelled');
  g.writes();
  await tickCalendars();
  assert.deepEqual(g.writes(), []);
  // Put back in Core: back in Google.
  await events('POST', '', { op: 'restore', id: e('cxl03').id });
  assert.equal(g.get(CALS.pro, 'cxl03').status, 'confirmed');
});

test('a task: done, moved, renamed, deleted in Google, given a new time', async () => {
  const { g, db } = await running();
  db['core.work_items'].push(task(1), task(2), task(3));
  db['core.work_assignees'].push(...[1, 2, 3].map((n) => ({ item_id: task(n).id, person_id: P.boss })));
  await tickCalendars();
  const [one, two, three] = db['core.work_items'], id = (i) => madeId(i.id, true);
  one.closed = true;
  g.edit(CALS.pro, id(two), { summary: 'Better words', ...timed(5, 18, 0.5) });
  g.edit(CALS.pro, id(three), { status: 'cancelled' });
  await tickCalendars();
  assert.equal(g.get(CALS.pro, id(one)).status, 'cancelled');
  assert.equal(linkOf(db, one.id), undefined);
  assert.deepEqual([two.title, two.due_at], ['Better words', at(5, 18)]);
  assert.deepEqual([three.closed, linkOf(db, three.id).state], [false, 'gone'], 'still a task');
  g.writes();
  await tickCalendars();
  assert.deepEqual(g.writes(), []);
  three.due_at = at(6, 14);
  await tickCalendars();
  assert.equal(g.get(CALS.pro, id(three)).status, 'confirmed');
  assert.equal(g.get(CALS.pro, id(three)).start.dateTime, at(6, 14));
});

test('moved to another calendar in Google: the same event, seen by who that calendar is for', async () => {
  const { g, db } = await running();
  const x = g.put(CALS.personal, { id: 'mvd01', summary: 'Lunch', ...timed(2) });
  await tickCalendars();
  g.edit(CALS.personal, 'mvd01', { status: 'cancelled' });
  g.put(CALS.crm, { ...x, status: 'confirmed', organizer: { email: CALS.crm, self: true } });
  await tickCalendars();
  assert.deepEqual(db['core.events'].map((e) => [e.title, e.status, e.space_id]), [['Lunch', 'on', S.mkc]]);
  assert.equal(db['core.calendar_links'][0].google_calendar, CALS.crm);
});

test('recorded by hand in both places before: joined, and linked ones keep Google’s words', async () => {
  const w = world({ seed: { 'core.events': [event(1, { title: 'Venue walk', starts_at: at(2), ends_at: at(2, 16), notes: 'Ask about parking' }), event(2, { title: 'Old words', starts_at: at(3) })], 'core.calendar_links': [{ id: 'l1', google_calendar: CALS.pro, google_event: 'hand1', event_id: event(2).id, item_id: null, person_id: null, state: 'linked' }] } });
  w.g.put(CALS.pro, { id: 'walk1', summary: 'venue walk', ...timed(2) });
  w.g.put(CALS.pro, { id: 'hand1', summary: 'Newer words', ...timed(3) });
  await signIn();
  await post({ op: 'start' });
  assert.equal(w.db['core.events'].length, 2);
  assert.equal(w.db['core.events'][1].title, 'Newer words');
  assert.equal(w.db['core.events'][0].notes, 'Ask about parking');
  await tickCalendars();
  assert.equal(w.g.get(CALS.pro, 'walk1').description, 'Ask about parking', 'what only Core had goes out');
});

test('one entry Google refuses doesn’t stop the rest; a dead connection says so', async () => {
  const { g, db } = await running();
  db['core.events'].push(event(1, { title: 'Refused' }), event(2, { title: 'Fine' }));
  g.state.refuse = (m, c, id, b) => b && b.summary === 'Refused';
  let r = await tickCalendars();
  assert.deepEqual([r.runs[0].out, r.runs[0].failed], [1, 1]);
  g.state.alive = false;
  r = await tickCalendars();
  assert.match(r.runs[0].error, /Connect it again/);
  const a = db['core.google_accounts'][0];
  assert.match(a.last_error, /Connect it again/);
  assert.equal(a.syncing_until, null, 'the next run isn’t held up');
  a.last_sync_at = new Date(Date.now() - 2 * 36e5).toISOString();
  const list = await events('GET', `?from=${nyDay(Date.now())}&to=${nyDay(Date.now() + 9 * DAY)}`);
  assert.equal(list.body.google.state, 'stuck');
});

test('two runs never overlap', async () => {
  const { db } = await running();
  db['core.google_accounts'][0].syncing_until = new Date(Date.now() + 60_000).toISOString();
  assert.deepEqual((await tickCalendars()).runs, [{ busy: true }]);
});

test('someone saves while a run is on: nothing is doubled, and their words stay', async () => {
  const { g, db } = await running();
  g.put(CALS.pro, { id: 'race1', summary: 'Before', ...timed(2) });
  await tickCalendars();
  const e = db['core.events'][0];
  g.edit(CALS.pro, 'race1', { location: 'New room' });
  // While the run reads Google, one is made in Core and the other is renamed there.
  let once = true;
  const web = globalThis.fetch;
  globalThis.fetch = async (href, init) => {
    if (once && String(href).includes('/events?')) { once = false; await events('POST', '', { op: 'save', title: 'Made meanwhile', starts_at: at(3), ends_at: at(3, 16) }); Object.assign(e, { title: 'Renamed meanwhile', updated_at: new Date(Date.now() + 5000).toISOString() }); }
    return web(href, init);
  };
  try { const r = await tickCalendars(); assert.equal(r.runs[0].failed, 0); } finally { globalThis.fetch = web; }
  assert.deepEqual(db['core.events'].map((x) => x.title), ['Renamed meanwhile', 'Made meanwhile']);
  await tickCalendars();
  assert.equal(g.get(CALS.pro, 'race1').summary, 'Renamed meanwhile');
  assert.equal(db['core.events'].length, 2);
  assert.equal(g.on(CALS.personal).length, 1);
});

test('saving in Core goes to Google at once; a Meet link and telling guests only when asked', async () => {
  const { g, db } = await running();
  const made = await events('POST', '', { op: 'save', title: 'Planning', starts_at: at(2), ends_at: at(2, 16), meet: true });
  assert.equal(made.status, 200);
  assert.equal(made.body.google.calendar, 'Boss Personal');
  assert.equal(made.body.event.link, 'https://meet.google.com/abc-defg-hij');
  assert.equal(made.body.event.google.meet, true);
  assert.equal(g.writes()[0][3].sendUpdates, 'none');
  // Another calendar: it moves, it isn't made again.
  const pro = db['core.calendars'].find((c) => c.google_id === CALS.pro);
  const moved = await events('POST', '', { op: 'save', id: made.body.event.id, title: 'Planning day', all_day: true, first_day: '2027-01-08', last_day: '2027-01-09', calendar_id: pro.id, tell: true });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.google.calendar, 'Boss - Professional');
  assert.deepEqual([g.on(CALS.personal).length, g.on(CALS.pro)[0].summary, g.on(CALS.pro)[0].end], [0, 'Planning day', { date: '2027-01-10' }]);
  assert.equal(g.writes().at(-1)[3].sendUpdates, 'all');
  assert.deepEqual([moved.body.event.day, moved.body.event.last_day], ['2027-01-08', '2027-01-09']);
  await tickCalendars();
  assert.deepEqual(g.writes(), []);
  await events('POST', '', { op: 'cancel', id: made.body.event.id });
  assert.equal(g.on(CALS.pro).length, 0);
  // Google down: kept here, and it follows.
  g.state.down = true;
  const later = await events('POST', '', { op: 'save', title: 'While it was down', starts_at: at(3), ends_at: at(3, 16) });
  assert.match(later.body.google.later, /few minutes/);
  g.state.down = false;
  await tickCalendars();
  assert.deepEqual(g.on(CALS.personal).map((e) => e.summary), ['While it was down']);
});

test('who sees an event, and what a form can’t say', async () => {
  const { db } = world({ seed: { 'core.events': [event(1, { title: 'Private dinner' }), event(2, { title: 'Office visit', space_id: S.jtg }), event(3, { title: 'Deal call', space_id: S.mkc }), event(4, { title: 'Over', status: 'cancelled', space_id: S.jtg })] } });
  const range = `?from=${nyDay(Date.now())}&to=${nyDay(Date.now() + 9 * DAY)}`;
  assert.deepEqual((await events('GET', range)).body.events.map((e) => e.title), ['Private dinner', 'Office visit', 'Deal call']);
  const mgr = (await events('GET', range, undefined, 'mgr')).body;
  assert.deepEqual(mgr.events.map((e) => [e.title, e.mine, e.owner]), [['Office visit', false, 'Bea Boss']]);
  assert.equal(mgr.google, null);
  assert.equal((await events('POST', '', { op: 'save', id: event(1).id, title: 'x' }, 'mgr')).status, 404);
  assert.equal((await events('POST', '', { op: 'cancel', id: event(3).id }, 'mgr')).status, 404);
  assert.equal((await events('POST', '', { op: 'save', title: 'x', starts_at: at(1), ends_at: at(2), space_id: S.home }, 'mgr')).status, 403);
  for (const [f, says] of [[{ title: '' }, /title/], [{ title: 'x' }, /starts/], [{ title: 'x', starts_at: at(3), ends_at: at(2) }, /before it starts/], [{ title: 'x', starts_at: at(1), ends_at: at(2), link: 'javascript:alert(1)' }, /https/], [{ title: 'x', starts_at: at(1), ends_at: at(2), calendar_id: P.mgr }, /calendar/]]) {
    const r = await events('POST', '', { op: 'save', ...f });
    assert.equal(r.status, 400); assert.match(r.body.error, says);
  }
  assert.equal(db['core.events'].length, 4);
});

test('changing a calendar: its events follow it to a space, leave when it’s off, and come back', async () => {
  const { g, db } = await running();
  g.put(CALS.pro, { summary: 'Ahead', ...timed(3) });
  g.put(CALS.pro, { summary: 'Been', ...timed(-2) });
  await tickCalendars();
  db['core.events'].push(event(9, { title: 'Made here', space_id: S.jtg }));
  await tickCalendars();
  const pro = db['core.calendars'].find((c) => c.google_id === CALS.pro), team = db['core.calendars'].find((c) => c.google_id === CALS.team);
  await post({ op: 'save', calendars: [{ id: pro.id, space_id: S.mkc }] });
  assert.deepEqual(db['core.events'].map((e) => [e.title, e.space_id]), [['Been', S.mkc], ['Ahead', S.mkc], ['Made here', S.jtg]].sort((a, b) => db['core.events'].findIndex((e) => e.title === a[0]) - db['core.events'].findIndex((e) => e.title === b[0])));
  assert.equal((await post({ op: 'save', calendars: [{ id: team.id, mode: 'both' }] })).status, 400, 'Google says read only');
  assert.equal((await post({ op: 'save', routes: { else: team.id } })).status, 400);
  g.writes();
  await post({ op: 'save', calendars: [{ id: pro.id, mode: 'off' }] });
  assert.deepEqual(db['core.events'].map((e) => e.title).sort(), ['Been', 'Made here']);
  assert.deepEqual(g.writes(), [], 'Google keeps everything');
  db['core.calendar_links'] = db['core.calendar_links'].filter((l) => db['core.events'].some((e) => e.id === l.event_id));
  await post({ op: 'save', calendars: [{ id: pro.id, mode: 'both' }] });
  await tickCalendars();
  assert.deepEqual(db['core.events'].map((e) => e.title).sort(), ['Ahead', 'Been', 'Made here']);
});

test('disconnecting: the key goes, events stay, and connecting again makes no doubles', async () => {
  const { g, db, vault } = await running();
  g.put(CALS.pro, { id: 'stay1', summary: 'Stays', ...timed(3) });
  await tickCalendars();
  const r = await post({ op: 'disconnect' });
  assert.equal(r.body.account, null);
  assert.equal(vault.size, 0);
  assert.deepEqual(g.calls.at(-1), ['token', 'revoke']);
  assert.deepEqual(await tickCalendars(), { accounts: 0, runs: [] });
  g.state.alive = true;
  await signIn();
  await post({ op: 'start' });
  assert.equal(db['core.events'].length, 1);
  assert.equal(g.on(CALS.pro).length, 1);
});

test('the timer needs its key', async () => {
  world();
  const r = await call((await import('../api/google.js')).default, '/api/google?op=tick', { method: 'POST', body: {}, host: HOST });
  assert.equal(r.status, 401);
});
