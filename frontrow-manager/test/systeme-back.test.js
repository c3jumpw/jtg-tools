// MKC Core: what happens in Systeme.io comes back (lib/systeme-hook.js, lib/funnels.js, api/systeme-webhook.js, api/funnels.js). Everyone here is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fakeBackend, install, call, seedOrganizations } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key', SITE_URL: 'https://core.mkcworkspace.com' });
const door = (await import('../api/systeme-webhook.js')).default;
const page = (await import('../api/funnels.js')).default;
const setup = (await import('../api/setup.js')).default;
const { OURS, clearOld, hookRows, kindOf, factsOf, openDoor, orderState, pageKey, shutDoor, signedBy, work, workLeft } = await import('../lib/systeme-hook.js');
const { checkAccount, funnelAction, funnelsPage, isNight, kept, nightly } = await import('../lib/funnels.js');
const { BRANDS, catalog, consentSlug, ownTag, systemeAccountOf } = await import('../lib/forms-catalog.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001', mgr: 'aaaaaaaa-0000-4000-8000-000000000002', am: 'aaaaaaaa-0000-4000-8000-000000000003' };
const boss = { personId: P.boss, email: 'boss@mkc.test', fullName: 'Bea Boss', role: 'super_admin', realRole: 'super_admin' };
const NEWF = { pages: [], sign_up_tag: null, page_address: null, systeme_funnel_id: null, live_at: null };
const F = { ceo: 'bbbbbbbb-0000-4000-8000-000000000001', craft: 'bbbbbbbb-0000-4000-8000-000000000002', rrt: 'bbbbbbbb-0000-4000-8000-000000000003', agency: 'bbbbbbbb-0000-4000-8000-000000000004' };
const ENV = { SITE_URL: 'https://core.mkcworkspace.com', SYSTEME_API_KEY_JTG: 'key-jtg', SYSTEME_API_KEY_MAMBAYCO: 'key-mco', SYSTEME_API_KEY_UNYWEBS: 'key-uny' };
const DAY = 864e5, T0 = Date.parse('2026-12-20T15:00:00Z');
const at = (days) => new Date(T0 + days * DAY).toISOString();

/** Systeme.io, faked: its webhooks, contacts, tags and funnels, and every call it got. */
function systeme(over = {}) {
  const s = { calls: [], hooks: [], contacts: [], tags: [], funnels: [], busy: 0, refuse: null, maxPage: 100, ...over };
  s.handle = async (href, init) => {
    const u = new URL(href), method = init.method || 'GET', path = u.pathname.replace('/api', '');
    s.calls.push({ method, path: path + u.search, key: init.headers['X-API-Key'], body: init.body ? JSON.parse(init.body) : null });
    if (s.busy > 0) { s.busy--; return new Response('{}', { status: 429, headers: { 'retry-after': '7' } }); }
    if (s.refuse && s.refuse(method, path)) return Response.json({ detail: 'No.' }, { status: s.refuse(method, path) });
    if (path === '/webhooks' && method === 'POST') { const h = { id: 900 + s.hooks.length, ...JSON.parse(init.body) }; if (s.hooks.some((x) => x.name === h.name)) return Response.json({ violations: [{ message: 'This value is already used' }] }, { status: 422 }); s.hooks.push(h); return Response.json({ id: h.id }, { status: 201 }); }
    if (path.startsWith('/webhooks/') && method === 'DELETE') { s.hooks = s.hooks.filter((h) => String(h.id) !== path.split('/')[2]); return new Response(null, { status: 204 }); }
    const size = Number(u.searchParams.get('limit'));
    if (size > s.maxPage) return Response.json({ violations: [{ propertyPath: 'pagination.limit', message: 'pagination.limit is too big' }] }, { status: 422 });
    const list = path === '/tags' ? s.tags : path === '/funnels' ? s.funnels : path === '/contacts' ? s.contacts.filter((c) => (u.searchParams.get('unsubscribed') !== 'true' || c.unsubscribed) && (!u.searchParams.get('tags') || (c.tags || []).some((t) => String(t.id) === u.searchParams.get('tags'))) && (!u.searchParams.get('registeredAfter') || c.registeredAt > u.searchParams.get('registeredAfter'))) : null;
    if (!list) return Response.json({}, { status: 404 });
    const from = u.searchParams.get('startingAfter') ? list.findIndex((x) => String(x.id) === u.searchParams.get('startingAfter')) + 1 : 0;
    return Response.json({ items: list.slice(from, from + size), hasMore: from + size < list.length });
  };
  return s;
}

async function world({ sys = systeme(), connect = ['JTG', 'MAMBAYCO'], seed = {}, clickup } = {}) {
  const vault = new Map();
  const rpc = {
    // sql/061, as the database does it.
    'core.systeme_hook_open': ({ p_workspace: w, p_by, p_how }, db) => {
      const h = db['core.systeme_hooks'].find((x) => x.workspace === w);
      if (h && !h.disconnected_at) throw new Error(`systeme: ${w} is connected already`);
      const knock = randomBytes(32).toString('hex'), secret = randomBytes(32).toString('hex');
      vault.set(w, secret);
      const next = { workspace: w, door: sha(knock), how: p_how, connected_at: new Date().toISOString(), connected_by: p_by, webhook_id: null, signed: false, disconnected_at: null, checked_at: null, check_note: '' };
      if (h) Object.assign(h, next); else db['core.systeme_hooks'].push({ last_event_at: null, funnels: [], ...next });
      return { knock, secret };
    },
    'core.systeme_hook_secret': ({ p_workspace: w }, db) => (db['core.systeme_hooks'].some((h) => h.workspace === w && !h.disconnected_at) ? vault.get(w) || null : null),
    'core.systeme_hook_close': ({ p_workspace: w }, db) => { const h = db['core.systeme_hooks'].find((x) => x.workspace === w); Object.assign(h, { disconnected_at: new Date().toISOString(), door: null, webhook_id: null }); vault.delete(w); return null; }
  };
  const b = fakeBackend({
    sqlPath: SQL, rpc, clickup, other: (href, init) => (href.startsWith('https://api.systeme.io/') ? sys.handle(href, init) : undefined),
    seed: {
      'core.people': [{ id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true }, { id: P.mgr, email: 'mgr@mkc.test', full_name: 'Morgan Lee', active: true }, { id: P.am, email: 'am@mkc.test', full_name: 'Ari Moss', active: true }],
      'core.tool_access': [{ person_id: P.boss, tool: 'frontrow', role: 'super_admin' }, { person_id: P.mgr, tool: 'frontrow', role: 'manager' }, { person_id: P.am, tool: 'frontrow', role: 'account_manager' }],
      'core.sessions': ['boss', 'mgr', 'am'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: new Date(Date.now() + DAY).toISOString() })),
      'core.funnels': [
        { id: F.ceo, name: 'CEO community', brand: 'F5CEO', workspace: 'JTG', sign_up_tag: 'F5CEO-Subscriber', page_address: 'ceo.sample.test/join', state: 'live', systeme_funnel_id: '41', created_at: at(-60), live_at: at(-60) },
        { id: F.agency, name: 'Agency list', brand: 'F5', workspace: 'JTG', sign_up_tag: 'F5-List', page_address: 'agency.sample.test/list', state: 'live', created_at: at(-60), live_at: at(-60) },
        { id: F.craft, name: 'Craftsman newsletter', brand: 'CRAFT', workspace: 'MAMBAYCO', sign_up_tag: 'BCN-Subscriber', state: 'building', created_at: at(-60) },
        { id: F.rrt, name: 'Readiness Test', brand: null, workspace: 'MAMBAYCO', sign_up_tag: 'RRT-Registered', page_address: 'test.sample.test/start', state: 'building', created_at: at(-60) }
      ].map((f) => ({ ...NEWF, ...f })),
      ...seed
    }
  });
  install(b, ENV);
  seedOrganizations(b);
  const doors = {};
  for (const w of connect) { const r = await openDoor(boss, w, { byHand: true }); doors[w] = { url: r.byHand.url, secret: r.byHand.secret }; }
  let n = 0;
  /** Systeme.io delivers: event, body, and how it's signed. Answers the status. */
  const send = async (w, event, body, { when = T0, id = `m${++n}`, secret = doors[w].secret, url = doors[w].url, signed = true, raw = JSON.stringify(body), headers = {} } = {}) => {
    const h = { 'content-type': 'application/json', ...(event ? { 'x-webhook-event': event } : {}), ...(id ? { 'x-webhook-message-id': id } : {}), ...(when ? { 'x-webhook-event-timestamp': new Date(when).toISOString() } : {}), ...(signed ? { 'x-webhook-signature': createHmac('sha256', secret).update(raw).digest('hex') } : {}), ...headers };
    return (await door.fetch(new Request(url, { method: 'POST', headers: h, body: raw }))).status;
  };
  const t = (name) => b.db[`core.${name}`];
  return { b, sys, doors, send, t, rows: (name, cols) => t(name).map((r) => cols.map((c) => r[c])) };
}
const contact = (email, { page: from = 'https://ceo.sample.test/join', first = 'Sam', last = 'Sample', tags = [], ...more } = {}) => ({ id: 1, email, registeredAt: at(0), sourceURL: from, unsubscribed: false, fields: [{ slug: 'first_name', value: first }, { slug: 'surname', value: last }], tags, ...more });
const optIn = (email, over) => ({ contact: contact(email, over) });
const tagged = (email, name, over) => ({ contact: contact(email, over), tag: { id: 5, name } });
const sale = (order, { item = 1, email = 'buyer@sample.test', amount = 4900, product = 'Playbook', funnel = { id: 41, name: 'CEO community' }, type = 'one_shot', total } = {}) => ({ customer: { id: 3, contactId: 1, email, fields: {}, sourceUrl: 'x' }, funnelStep: { id: 7, name: 'Checkout', type: 'sales', funnel }, order: { id: order, createdAt: at(0), ...(total ? { totalPrice: total } : {}) }, orderItem: { id: item, createdAt: at(0), resources: [{ course: { id: 1, name: product } }] }, pricePlan: { id: 9, name: product, type, amount, currency: 'usd', innerName: product } });
const refused = async (p, status, re) => { const e = await p.then(() => null, (x) => x); assert.ok(e instanceof Response, `refused: ${re}`); assert.equal(e.status, status); assert.match((await e.json()).error, re); };
const OPT = 'CONTACT_OPT_IN', TAG = 'CONTACT_TAG_ADDED', NEW = 'CONTACT_CREATED', SOLD = 'SALE_NEW', OFF = 'SALE_CANCELED';

/* ---------- MK's list ---------- */

test('The same delivery five times gives one sign-up', async () => {
  const { send, t } = await world();
  for (let i = 0; i < 5; i++) assert.equal(await send('JTG', OPT, optIn('sam@sample.test'), { id: 'same-1' }), 200);
  assert.equal(t('systeme_events').length, 1);
  assert.deepEqual(t('funnel_signups').map((s) => [s.email, s.brand, s.times, s.status, s.via]), [['sam@sample.test', 'F5CEO', 1, 'active', 'opt-in']]);
  assert.equal(t('email_consents').length, 1);
  // Without Systeme.io's own id, the same words are the same delivery.
  for (let i = 0; i < 3; i++) await send('JTG', OPT, optIn('kim@sample.test'), { id: '' });
  assert.equal(t('systeme_events').length, 2);
  // Worked on again by the timer: still once.
  await work(t('systeme_events')[0].id); t('systeme_events')[0].status = 'new'; await work(t('systeme_events')[0].id);
  assert.equal(t('funnel_signups')[0].times, 1);
  // Signing up a second time, for real, is the same person twice.
  await send('JTG', OPT, optIn('SAM@sample.test'), { when: T0 + DAY });
  assert.deepEqual([t('funnel_signups').length, t('funnel_signups')[0].times, t('funnel_signups')[0].latest_at], [2, 2, at(1)]);
});

test('Opt-in, contact and tag for one person give one sign-up, in whatever order they come', async () => {
  for (const order of [[0, 1, 2], [2, 1, 0], [1, 2, 0]]) {
    const { send, t } = await world();
    const all = [[NEW, optIn('sam@sample.test')], [OPT, optIn('sam@sample.test')], [TAG, tagged('sam@sample.test', 'F5CEO-Subscriber')]];
    for (const i of order) assert.equal(await send('JTG', ...all[i], { when: T0 + i * 1000 }), 200);
    assert.deepEqual(t('funnel_signups').map((s) => [s.brand, s.times, s.via, s.funnel_id]), [['F5CEO', 1, 'opt-in', F.ceo]], `order ${order}`);
    assert.deepEqual(t('email_consents').map((c) => [c.email, c.brand, c.state, c.how]), [['sam@sample.test', 'f5ceo', 'yes', 'Signed up on CEO community, Dec 20, 2026']]);
    assert.equal(t('systeme_events').length, 3);
  }
  // A tag with no opt-in counts, and records no yes. Another tag, or one taken off, counts for nothing.
  const { send, t } = await world();
  await send('JTG', TAG, tagged('kim@sample.test', 'f5ceo-subscriber'));
  await send('JTG', TAG, tagged('lee@sample.test', 'Some other tag'));
  await send('JTG', 'CONTACT_TAG_REMOVED', tagged('kim@sample.test', 'F5CEO-Subscriber'));
  assert.deepEqual([t('funnel_signups').map((s) => [s.email, s.via, s.status]), t('email_consents').length], [[['kim@sample.test', 'tag', 'active']], 0]);
});

test('One person in two brands gives two sign-ups and two separate consents', async () => {
  const { send, t } = await world();
  await send('JTG', OPT, optIn('sam@sample.test'));
  await send('JTG', OPT, optIn('sam@sample.test', { page: 'https://www.agency.sample.test/list/?utm=x#top' }));
  assert.deepEqual(t('funnel_signups').map((s) => s.brand).sort(), ['F5', 'F5CEO']);
  assert.deepEqual(t('email_consents').map((c) => [c.brand, c.state]).sort(), [['f5', 'yes'], ['f5ceo', 'yes']]);
});

test('A body that names another workspace changes nothing', async () => {
  const { send, t, doors } = await world();
  // The Mambay Co door, with a body that claims to be Jump Tech Group's.
  await send('MAMBAYCO', OPT, { workspace: 'JTG', account: { id: 'JTG' }, w: 'JTG', ...optIn('sam@sample.test') });
  assert.deepEqual(t('systeme_events').map((e) => [e.workspace, e.status]), [['MAMBAYCO', 'question']]);
  assert.equal(t('funnel_signups').length + t('email_consents').length, 0);
  // One account's key on another's address, or its secret, opens nothing.
  assert.equal(await send('JTG', OPT, optIn('sam@sample.test'), { url: doors.JTG.url.replace('w=JTG', 'w=MAMBAYCO') }), 401);
  assert.equal(await send('JTG', OPT, optIn('sam@sample.test'), { secret: doors.MAMBAYCO.secret }), 401);
  assert.equal(t('systeme_events').length, 1);
});

test('An unknown funnel is kept, not counted, and worked on once a brand is chosen', async () => {
  const { send, t } = await world();
  const from = 'https://new.sample.test/offer?x=1';
  await send('JTG', OPT, optIn('sam@sample.test', { page: from }));
  await send('JTG', OPT, optIn('kim@sample.test', { page: 'http://new.sample.test/offer/' }), { when: T0 + 5000 });
  await send('MAMBAYCO', OPT, optIn('lee@sample.test', { page: 'https://test.sample.test/start' })); // the funnel is known, its brand isn't
  await send('MAMBAYCO', TAG, tagged('lee@sample.test', 'RRT-Registered'));
  assert.equal(t('funnel_signups').length + t('email_consents').length, 0);
  const d = await funnelsPage(boss, { now: T0 + DAY });
  assert.deepEqual(d.questions.map((q) => [q.workspace, q.place, q.name, q.signUps]), [['JTG', 'page:new.sample.test/offer', 'new.sample.test/offer', 2], ['MAMBAYCO', `funnel:${F.rrt}`, 'Readiness Test', 2]]);
  await refused(funnelAction(boss, { op: 'answer', workspace: 'JTG', place: 'page:new.sample.test/offer', name: 'Offer' }), 400, /Choose a brand/);
  await refused(funnelAction({ ...boss, role: 'manager', realRole: 'manager' }, { op: 'answer', workspace: 'JTG', place: 'page:new.sample.test/offer', name: 'Offer', brand: 'BMS' }), 403, /super admins/);
  assert.equal((await funnelAction(boss, { op: 'answer', workspace: 'JTG', place: 'page:new.sample.test/offer', name: 'Offer', brand: 'BMS' })).worked, 2);
  assert.equal((await funnelAction(boss, { op: 'answer', workspace: 'MAMBAYCO', place: `funnel:${F.rrt}`, brand: 'ANVIL' })).worked, 2);
  assert.deepEqual(t('funnel_signups').map((s) => [s.email, s.brand, s.times]), [['sam@sample.test', 'BMS', 1], ['kim@sample.test', 'BMS', 1], ['lee@sample.test', 'ANVIL', 1]]);
  assert.deepEqual(t('email_consents').map((c) => c.brand), ['bms', 'bms', 'anvil']);
  assert.ok(t('systeme_events').every((e) => e.status === 'done'));
  // From then on it's known.
  await send('JTG', OPT, optIn('ana@sample.test', { page: from }));
  assert.equal(t('funnel_signups').length, 4);
  // Or the page belongs to a funnel that's there already; or it isn't to be counted at all.
  await send('JTG', OPT, optIn('bo@sample.test', { page: 'https://ceo.sample.test/join-2' }));
  await funnelAction(boss, { op: 'answer', workspace: 'JTG', place: 'page:ceo.sample.test/join-2', funnelId: F.ceo });
  assert.deepEqual([t('funnels').find((f) => f.id === F.ceo).pages, t('funnel_signups').at(-1).brand], [['ceo.sample.test/join-2'], 'F5CEO']);
  await send('JTG', OPT, optIn('cy@sample.test', { page: '' }));
  assert.equal((await funnelsPage(boss)).questions[0].place, 'page:');
  await funnelAction(boss, { op: 'answer', workspace: 'JTG', place: 'page:', funnelId: F.agency });
  assert.deepEqual([t('funnel_signups').at(-1).email, t('funnel_signups').at(-1).brand, t('funnels').find((f) => f.id === F.agency).pages], ['cy@sample.test', 'F5', []], 'with no page to remember');
  await send('JTG', OPT, optIn('di@sample.test', { page: 'https://old.sample.test/x' }));
  assert.equal((await funnelAction(boss, { op: 'aside', workspace: 'JTG', place: 'page:old.sample.test/x' })).set, 1);
  assert.deepEqual([(await funnelsPage(boss)).questions, t('funnel_signups').some((s) => s.email === 'di@sample.test')], [[], false]);
});

test('A no stays a no after an older or repeated opt-in; a new one is for a super admin to decide', async () => {
  const no = (brand, email = 'sam@sample.test') => ({ id: `n-${brand}-${email}`, email, brand, state: 'no', how: 'Used the unsubscribe link', recorded_at: at(2) });
  const { send, t } = await world({ seed: { 'core.email_consents': [no('f5ceo'), no('all', 'kim@sample.test')] } });
  const state = () => t('email_consents').map((c) => [c.email, c.brand, c.state]);
  await send('JTG', OPT, optIn('sam@sample.test'), { id: 'old', when: T0 }); // before the no, arriving late
  await send('JTG', OPT, optIn('sam@sample.test'), { id: 'old', when: T0 });
  assert.deepEqual([state(), t('funnel_signups')[0].status, t('funnel_signups')[0].asked_again_at], [[['sam@sample.test', 'f5ceo', 'no'], ['kim@sample.test', 'all', 'no']], 'unsubscribed', null]);
  assert.equal((await funnelsPage(boss)).again.length, 0);
  // Signing up after the no.
  await send('JTG', OPT, optIn('sam@sample.test'), { when: T0 + 3 * DAY });
  await send('JTG', OPT, optIn('kim@sample.test'), { when: T0 + 3 * DAY });
  assert.deepEqual(state().map((s) => s[2]), ['no', 'no']);
  const again = (await funnelsPage(boss)).again;
  assert.deepEqual(again.map((a) => [a.email, a.brand, a.funnel, a.at]), [['sam@sample.test', 'The Fortune 5 CEO', 'CEO community', at(3)], ['kim@sample.test', 'The Fortune 5 CEO', 'CEO community', at(3)]].map((r) => [r[0], BRANDS.F5CEO.name, r[2], r[3]]));
  // No to everything isn't lifted by one brand's form.
  await refused(funnelAction(boss, { op: 'again', id: again[1].id, yes: true }), 409, /all of MKC’s email/);
  await funnelAction(boss, { op: 'again', id: again[1].id, yes: false });
  await funnelAction(boss, { op: 'again', id: again[0].id, yes: true });
  assert.deepEqual([t('email_consents')[0].state, t('email_consents')[0].how, t('email_consents')[1].state], ['yes', 'Said no, then signed up again on CEO community, Dec 23, 2026; Bea Boss said yes', 'no']);
  assert.deepEqual([(await funnelsPage(boss)).again.length, t('funnel_signups').map((s) => s.status)], [0, ['active', 'unsubscribed']]);
});

test('A wrong secret stores nothing, nor does anything else that shouldn’t come in', async () => {
  const { send, t, doors } = await world();
  const url = doors.JTG.url, body = optIn('sam@sample.test');
  assert.equal(await send('JTG', OPT, body, { secret: 'f'.repeat(64) }), 401);
  assert.equal(await send('JTG', OPT, body, { headers: { 'x-webhook-signature': 'nonsense' } }), 401);
  for (const bad of [url.replace(/k=.*/, `k=${'0'.repeat(64)}`), url.replace(/k=.*/, 'k='), url.replace(/&k=.*/, ''), url.replace('w=JTG', 'w=NOPE'), url.replace('w=JTG', 'w=UNYWEBS'), url.replace('w=JTG', 'w=__proto__')]) assert.equal(await send('JTG', OPT, body, { url: bad }), 401, bad.replace(/k=.*/, ''));
  assert.equal(await send('JTG', OPT, { pad: 'x'.repeat(260 * 1024) }), 413);
  assert.equal((await door.fetch(new Request(url))).status, 405);
  assert.equal(t('systeme_events').length, 0);
  // Unsigned is let in by the address alone until the first signed one; from then on it's refused.
  assert.equal(await send('JTG', OPT, body, { signed: false }), 200);
  assert.equal(await send('JTG', OPT, optIn('kim@sample.test')), 200);
  assert.equal(await send('JTG', OPT, optIn('lee@sample.test'), { signed: false }), 401);
  assert.equal(t('systeme_events').length, 2);
  // Signed over the same words spelled PHP's way (slashes and accents escaped).
  const plain = JSON.stringify(optIn('zoe@sample.test', { first: 'Zoé' }));
  const php = plain.replace(/\//g, '\\/').replace(/é/g, '\\u00e9');
  assert.equal(await send('JTG', OPT, null, { raw: plain, headers: { 'x-webhook-signature': createHmac('sha256', doors.JTG.secret).update(php).digest('hex') } }), 200);
  assert.equal(signedBy('{}', '', 'k'), false);
  assert.equal(signedBy('{}', createHmac('sha256', '').update('{}').digest('hex'), ''), false, 'no secret, no pass');
});

test('A refund changes the sale and doesn’t add a second; one that comes first waits for its sale', async () => {
  const { send, t } = await world();
  await send('JTG', SOLD, sale(501));
  await send('JTG', SOLD, sale(501));
  assert.deepEqual(t('funnel_sales').map((s) => [s.order_ref, s.email, s.product, s.amount_minor, s.currency, s.status, s.funnel_id]), [['501', 'buyer@sample.test', 'Playbook', 4900, 'USD', 'paid', F.ceo]]);
  await send('JTG', OFF, sale(501), { when: T0 + DAY });
  await send('JTG', SOLD, sale(501), { when: T0 }); // told again, late
  assert.deepEqual(t('funnel_sales').map((s) => [s.status, s.changed_at]), [['refunded', at(1)]]);
  // Before its sale.
  await send('JTG', OFF, sale(502, { type: 'subscription' }), { when: T0 + 2 * DAY });
  assert.deepEqual([t('funnel_sales').length, t('systeme_events').at(-1).status], [1, 'waiting']);
  await send('JTG', SOLD, sale(502, { type: 'subscription' }), { when: T0 + DAY });
  assert.deepEqual([t('funnel_sales').length, t('funnel_sales')[1].status, t('systeme_events').some((e) => e.status === 'waiting')], [2, 'canceled', false]);
  // Two things in one order are one sale; taking one back leaves the other.
  await send('JTG', SOLD, sale(503, { item: 1, amount: 1000, product: 'One' }));
  await send('JTG', SOLD, sale(503, { item: 2, amount: 2500, product: 'Two' }));
  await send('JTG', OFF, sale(503, { item: 1, amount: 1000, product: 'One' }), { when: T0 + DAY });
  const s = t('funnel_sales')[2];
  assert.deepEqual([t('funnel_sales').length, s.status, s.product, s.amount_minor, kept(s)], [3, 'part refunded', 'One + Two', 3500, 2500]);
  assert.equal(t('funnel_signups').length, 0, 'buying isn’t signing up');
});

test('Core’s own tag coming back does nothing, nor UnyBase’s', async () => {
  const { send, t } = await world({ seed: { 'core.funnels': [{ id: F.ceo, name: 'Odd one', brand: 'JTG', workspace: 'JTG', sign_up_tag: 'JTG · Updates sign-up', state: 'live', created_at: at(-9) }] } });
  for (const { tag } of catalog()) assert.ok(ownTag(tag), tag);
  await send('JTG', TAG, tagged('sam@sample.test', 'JTG · Updates sign-up'));
  await send('JTG', TAG, tagged('sam@sample.test', 'unybase-pro'));
  await send('JTG', TAG, tagged('sam@sample.test', 'UnyBase-trial'));
  assert.deepEqual([t('funnel_signups').length, t('email_consents').length, t('systeme_events').map((e) => e.status)], [0, 0, ['noted', 'noted', 'noted']]);
  assert.ok(!ownTag('F5CEO-Subscriber'));
});

test('It all works while the CRM lists are still in ClickUp: a match is found, nothing is made or written there', async () => {
  const list = (kind, n) => ({ id: `cccccccc-0000-4000-8000-00000000000${n}`, clickup_list_id: `90${n}`, kind, name: kind, home: 'clickup', active: true });
  const rec = (id, listN, email) => ({ id: `dddddddd-0000-4000-8000-00000000000${id}`, clickup_id: `t${id}`, list_id: `cccccccc-0000-4000-8000-00000000000${listN}`, name: 'Sam', gone: false, archived: false, trashed_at: null, custom_fields: [{ id: 'f', name: 'Email', value: email }] });
  const { send, t, b } = await world({ seed: { 'core.lists': [list('crm_leads', 1), list('crm_contacts', 2)], 'core.tasks': [rec(1, 1, 'Sam@sample.test'), rec(2, 2, 'sam@sample.test'), rec(3, 1, 'kim@sample.test')] } });
  await send('JTG', OPT, optIn('sam@sample.test'));
  await send('JTG', SOLD, sale(501, { email: 'KIM@sample.test' }));
  await send('JTG', OPT, optIn('nobody@sample.test'));
  assert.deepEqual([t('funnel_signups').map((s) => s.person_task_id), t('funnel_sales')[0].person_task_id], [['dddddddd-0000-4000-8000-000000000002', null], 'dddddddd-0000-4000-8000-000000000003'], 'a contact before a lead');
  assert.deepEqual([t('tasks').length, t('outbox').length, b.sent.emails.length, b.sent.texts.length, t('notifications').length, t('messages').length], [3, 0, 0, 0, 0, 0]);
});

test('Disconnect stops new events and keeps the old ones', async () => {
  const sys = systeme();
  const { send, t, b } = await world({ sys, connect: [] });
  const go = (body) => call(setup, '/api/setup', { method: 'POST', cookie: '__Host-frontrow_mgr_sid=boss-token', body });
  const on = await (await go({ op: 'systeme-connect', id: 'MAMBAYCO' })).json();
  // By its key: Core makes the webhook, and nothing secret comes back to the page.
  const hook = sys.hooks[0];
  assert.deepEqual([on.connected, hook.name, hook.subscriptions.length, sys.calls.map((c) => [c.method, c.path, c.key])], [true, 'MKC Core', 6, [['POST', '/webhooks', 'key-mco']]]);
  assert.ok(hook.url.startsWith('https://core.mkcworkspace.com/api/systeme-webhook?w=MAMBAYCO&k=') && /^[0-9a-f]{64}$/.test(hook.secret));
  assert.ok(!JSON.stringify(on).includes(hook.secret) && !JSON.stringify(on).includes(hook.url.split('k=')[1]));
  assert.ok(!JSON.stringify(b.db['core.systeme_hooks']).includes(hook.url.split('k=')[1]), 'only a fingerprint is kept');
  assert.equal((await go({ op: 'systeme-connect', id: 'MAMBAYCO' })).status, 409);
  const o = { url: hook.url, secret: hook.secret };
  assert.equal(await send('MAMBAYCO', TAG, tagged('sam@sample.test', 'BCN-Subscriber'), o), 200);
  const off = await (await go({ op: 'systeme-disconnect', id: 'MAMBAYCO' })).json();
  assert.deepEqual([off.disconnected, off.left, sys.hooks.length, off.back.find((r) => r.id === 'MAMBAYCO').on], [true, false, 0, false]);
  assert.equal(await send('MAMBAYCO', TAG, tagged('kim@sample.test', 'BCN-Subscriber'), o), 401);
  assert.deepEqual([t('systeme_events').length, t('funnel_signups').length], [1, 1]);
  // Connected again: a new address, and the old one stays shut.
  await go({ op: 'systeme-connect', id: 'MAMBAYCO' });
  assert.notEqual(sys.hooks[0].url, o.url);
  assert.equal(await send('MAMBAYCO', TAG, tagged('kim@sample.test', 'BCN-Subscriber'), o), 401);
});

/* ---------- the rest of the rules ---------- */

test('Connect: only MKC’s own accounts, only super admins, and a refusal leaves no door open', async () => {
  const sys = systeme();
  const { t } = await world({ sys, connect: [], seed: { 'core.systeme_accounts': [{ id: 'CLIENTCO', name: 'Client Co', brands: [], notes: '' }] } });
  await refused(openDoor(boss, 'CLIENTCO', { env: { ...ENV, SYSTEME_API_KEY_CLIENTCO: 'k' } }), 403, /MKC’s own/);
  for (const odd of ['constructor', '__proto__', '', 'jtg']) await refused(openDoor(boss, odd, { env: ENV, byHand: true }), 403, /MKC’s own/);
  await refused(openDoor(boss, 'MAIN', { env: ENV }), 409, /SYSTEME_API_KEY_MAIN isn’t set/);
  assert.equal((await call(setup, '/api/setup', { method: 'POST', cookie: '__Host-frontrow_mgr_sid=mgr-token', body: { op: 'systeme-connect', id: 'JTG' } })).status, 403);
  sys.refuse = (m, p) => (p === '/webhooks' ? 401 : 0);
  await refused(openDoor(boss, 'JTG', { env: ENV }), 409, /doesn’t accept that key/);
  sys.refuse = null; sys.hooks.push({ id: 1, name: 'MKC Core' });
  await refused(openDoor(boss, 'JTG', { env: ENV }), 409, /already has a webhook named MKC Core/);
  assert.ok(t('systeme_hooks').every((h) => h.disconnected_at && !h.door));
  assert.deepEqual((await hookRows(ENV)).map((r) => [r.id, r.key, r.on]), [['JTG', true, false], ['UNYWEBS', true, false], ['MAMBAYCO', true, false], ['MAIN', false, false]]);
  // Nothing added in Set Up can take the main account's name, and with it its key.
  assert.equal((await call(setup, '/api/setup', { method: 'POST', cookie: '__Host-frontrow_mgr_sid=boss-token', body: { op: 'systeme-save', name: 'Main', brands: ['PD'] } })).status, 409);
  // By hand, for the account with no key: shown once, and taking it off says it's still listed there.
  const r = await openDoor(boss, 'MAIN', { env: ENV, byHand: true });
  assert.ok(r.byHand.url.includes('w=MAIN') && r.byHand.secret.length === 64);
  assert.deepEqual(await shutDoor(boss, 'MAIN', { env: ENV }), { disconnected: true, left: true });
  assert.ok(t('audit_log').every((a) => !/[0-9a-f]{64}/.test(JSON.stringify(a))));
});

test('The main account: UnyBase’s sales are shown, and nothing is done with any of it', async () => {
  const { send, t } = await world({ connect: ['MAIN'] });
  await send('MAIN', SOLD, sale(1, { product: 'UnyBase Pro (monthly)', type: 'subscription', funnel: { id: 9, name: 'UnyBase' } }));
  await send('MAIN', SOLD, sale(2, { product: 'Something else', funnel: { id: 10, name: 'Other' } }));
  await send('MAIN', OPT, optIn('sam@sample.test', { page: 'https://unybase.sample.test/start' }));
  await send('MAIN', TAG, tagged('sam@sample.test', 'F5CEO-Subscriber'));
  await send('MAIN', OFF, sale(2, { product: 'Something else', funnel: { id: 10, name: 'Other' } }), { when: T0 + DAY });
  assert.deepEqual([t('funnel_sales').map((s) => s.order_ref), t('funnel_signups').length, t('email_consents').length, t('systeme_events').map((e) => e.status)], [['1'], 0, 0, ['done', 'noted', 'noted', 'noted', 'noted']]);
  const d = await funnelsPage(boss);
  assert.deepEqual([d.unybase.sales, d.unybase.amounts, d.questions, d.unlinked], [1, [{ currency: 'USD', minor: 4900 }], [], 0]);
  await refused(funnelAction(boss, { op: 'save', name: 'X', workspace: 'MAIN', state: 'live' }), 400, /account/);
});

test('A sale from a funnel nobody has named is kept, and linked once it’s answered', async () => {
  const { send, t } = await world();
  await send('JTG', SOLD, sale(601, { funnel: { id: 77, name: 'Holiday <b>offer</b>' } }));
  assert.deepEqual([t('funnel_sales')[0].funnel_id, t('systeme_events')[0].status], [null, 'question']);
  const [q] = (await funnelsPage(boss)).questions;
  assert.deepEqual([q.place, q.name, q.sales], ['sale:77', 'Holiday <b>offer</b>', 1]);
  await refused(funnelAction(boss, { op: 'answer', workspace: 'JTG', place: 'sale:77', funnelId: F.ceo }), 409, /another funnel in Systeme\.io/);
  await funnelAction(boss, { op: 'answer', workspace: 'JTG', place: 'sale:77', funnelId: F.agency });
  assert.deepEqual([t('funnel_sales').length, t('funnel_sales')[0].funnel_id, t('funnels').find((f) => f.id === F.agency).systeme_funnel_id, t('systeme_events')[0].status], [1, F.agency, '77', 'done']);
});

test('Form robots are kept aside, uncounted and with no consent; a super admin can say one is real', async () => {
  const { send, t } = await world({ seed: { 'core.blocked_senders': [{ id: 'eeeeeeee-0000-4000-8000-000000000001', kind: 'email', value: 'known@sample.test', shown: 'known@sample.test', hits: 0 }] } });
  await send('JTG', OPT, optIn('a.bc.d.e.12@gmail.com'));
  await send('JTG', OPT, optIn('known@sample.test'));
  await send('JTG', OPT, optIn('x1@sample.test', { first: 'www.buy-now.test', last: 'Shop' }));
  assert.deepEqual([t('funnel_signups').map((s) => s.status), t('email_consents').length, t('blocked_senders')[0].hits], [['suspect', 'suspect', 'suspect'], 0, 1]);
  // A crowd with only a first name that isn't in the address: once the tenth is here, the nine before it go too.
  for (let i = 0; i < 9; i++) await send('JTG', OPT, optIn(`box${i}q@sample.test`, { first: 'Hanna', last: '' }), { when: T0 + i * 60000 });
  assert.deepEqual([t('email_consents').length, t('funnel_signups').filter((s) => s.status === 'active').length], [9, 9]);
  await send('JTG', OPT, optIn('jo.real@sample.test', { first: 'Jo', last: 'Real' }), { when: T0 + 9 * 60000 });
  await send('JTG', OPT, optIn('box9q@sample.test', { first: 'Hanna', last: '' }), { when: T0 + 10 * 60000 });
  assert.deepEqual([t('email_consents').map((c) => c.email), t('funnel_signups').filter((s) => s.status === 'active').map((s) => s.email)], [['jo.real@sample.test'], ['jo.real@sample.test']]);
  const d = await funnelsPage(boss, { now: T0 + DAY });
  assert.deepEqual([d.suspects.length, d.funnels.find((f) => f.id === F.ceo).total], [13, 1]);
  const one = d.suspects.find((s) => s.email === 'box3q@sample.test');
  await funnelAction(boss, { op: 'real', id: one.id });
  assert.deepEqual(t('email_consents').map((c) => [c.email, c.brand, c.state]), [['jo.real@sample.test', 'f5ceo', 'yes'], ['box3q@sample.test', 'f5ceo', 'yes']]);
  assert.match(t('email_consents')[1].how, /checked by Bea Boss/);
});

test('A busy day with real people isn’t taken for robots', async () => {
  const { send, t } = await world();
  // Forty sign-ups on one page in a day: twelve left a first name their address doesn't have.
  for (let i = 0; i < 40; i++) await send('JTG', OPT, i % 10 < 3 ? optIn(`mail${i}q@sample.test`, { first: 'Hanna', last: '' }) : optIn(`guest${i}@sample.test`), { when: T0 + (39 - i) * 60000 });
  assert.deepEqual([t('funnel_signups').filter((s) => s.nameless).length, t('funnel_signups').filter((s) => s.status === 'active').length, t('email_consents').length], [12, 40, 40]);
});

test('Stored first: a failure to store answers 500; a failure to work on it is tried again by the timer', async () => {
  const { send, t, b } = await world();
  const real = globalThis.fetch;
  globalThis.fetch = async (u, i) => (String(u).includes('/systeme_events') && i.method === 'POST' ? new Response('{"message":"down"}', { status: 503 }) : real(u, i));
  assert.equal(await send('JTG', OPT, optIn('sam@sample.test'), { id: 'x1' }), 500);
  globalThis.fetch = async (u, i) => (String(u).includes('/funnel_signups') ? new Response('{"message":"down"}', { status: 503 }) : real(u, i));
  assert.equal(await send('JTG', OPT, optIn('sam@sample.test'), { id: 'x1' }), 200);
  globalThis.fetch = b.fetch;
  assert.deepEqual([t('systeme_events').map((e) => [e.status, e.tries]), t('funnel_signups').length], [[['failed', 1]], 0]);
  assert.equal((await workLeft({ now: Date.now() })).worked, 0, 'not at once');
  assert.equal((await workLeft({ now: Date.now() + 5 * 60000 })).worked, 1);
  assert.deepEqual([t('systeme_events')[0].status, t('funnel_signups').length, t('email_consents').length], ['done', 1, 1]);
  // Raw bodies go after 90 days, and nothing else does.
  t('systeme_events')[0].received_at = new Date(Date.now() - 91 * DAY).toISOString();
  await send('JTG', OPT, optIn('kim@sample.test', { page: 'https://q.sample.test/' }));
  assert.equal(await clearOld(), 1);
  assert.deepEqual(t('systeme_events').map((e) => [e.body === null, e.status]), [[true, 'done'], [false, 'question']]);
  t('systeme_events')[1].received_at = new Date(Date.now() - 91 * DAY).toISOString();
  await clearOld();
  assert.deepEqual([t('systeme_events')[1].status, t('systeme_events').length, t('funnel_signups').length], ['aside', 2, 1]);
});

test('Two deliveries for one person at the same moment make one row, with both counted', async () => {
  const { send, t } = await world();
  await Promise.all([1, 2, 3, 4].map((i) => send('JTG', OPT, optIn('sam@sample.test'), { when: T0 + i * 1000 })));
  assert.deepEqual([t('funnel_signups').length, t('funnel_signups')[0].times, t('email_consents').length], [1, 4, 1]);
  await Promise.all([1, 2, 3].map((item) => send('JTG', SOLD, sale(700, { item, amount: 100, product: `P${item}` }))));
  assert.deepEqual([t('funnel_sales').length, t('funnel_sales')[0].amount_minor, Object.keys(t('funnel_sales')[0].items).length], [1, 300, 3]);
});

test('What a delivery says is read as data, whatever its shape', () => {
  assert.deepEqual(['CONTACT_OPT_IN', 'contact.optin.completed', 'NEW_SALE', 'customer.sale.completed', 'Sale canceled', 'contact_tag_added', 'surprise', ''].map((h) => kindOf(h, {})), ['opt-in', 'opt-in', 'sale', 'sale', 'canceled', 'tag', 'other', 'other']);
  assert.equal(kindOf('', { type: 'contact.optin.completed' }), 'opt-in');
  assert.equal(kindOf('', sale(1)), 'other', 'a sale and its cancellation look alike, so neither is guessed');
  assert.deepEqual([pageKey('HTTPS://WWW.One.test/Join/?a=1#x'), pageKey('one.test'), pageKey('javascript:alert(1)'), pageKey('nope'), pageKey(null)], ['one.test/Join', 'one.test', '', '', '']);
  for (const odd of [null, 7, 'x', [], { contact: null }, { contact: [] }, { contact: { fields: 'x', tags: 5, email: { a: 1 } } }, { orderItem: { resources: 'x' } }]) assert.equal(factsOf(odd).email, '');
  assert.equal(factsOf({ data: { contact: { contact: { email: ' Sam@Sample.test ' } } } }).email, 'sam@sample.test');
  assert.equal(factsOf({ sale: sale(9) }).order, '9');
  assert.equal(orderState({ 1: { sold: at(0), amount: null } }).amount_minor, null, 'an amount that isn’t known isn’t made up');
  assert.equal(factsOf(optIn('sam@sample.test', { first: `${'a'.repeat(199)}😀` })).first.length, 199, 'half a character is never kept');
});

/* ---------- the nightly check ---------- */

test('The nightly check: names, unsubscribes and missed sign-ups, read only, waiting when it’s told to', async () => {
  const c = (id, email, more = {}) => ({ ...contact(email, more), id });
  const ceo = { id: 5, name: 'F5CEO-Subscriber' };
  const sys = systeme({ busy: 2, maxPage: 50, tags: [{ id: 4, name: 'x' }, ceo], funnels: [{ id: 41, name: 'CEO community v2' }], contacts: [
    ...Array.from({ length: 55 }, (_, i) => c(1000 - i, `left${i}@sample.test`, { unsubscribed: true, page: 'https://else.sample.test/' })),
    c(3, 'missed@sample.test', { tags: [ceo], page: 'https://else.sample.test/' }), c(2, 'paged@sample.test'), c(1, 'sam@sample.test', { tags: [ceo] })
  ] });
  const { send, t } = await world({ sys, connect: ['JTG'], seed: { 'core.email_consents': [{ id: 'k1', email: 'left0@sample.test', brand: 'f5', state: 'yes', how: 'Form', recorded_at: at(-5) }, { id: 'k2', email: 'left1@sample.test', brand: 'f5', state: 'no', how: 'Asked to stop', recorded_at: at(-5) }] } });
  await send('JTG', OPT, optIn('sam@sample.test'));
  await send('JTG', OPT, optIn('left2@sample.test'));
  const waits = [];
  const o = { env: ENV, wait: async (ms) => { waits.push(ms); } };
  const r = await nightly(o);
  assert.deepEqual([waits, r.JTG], [[7000, 7000], '55 newly unsubscribed. 2 missed sign-ups added.']);
  assert.ok(sys.calls.every((x) => x.method === 'GET'), 'it never writes to Systeme.io');
  assert.deepEqual([...new Set(sys.calls.map((x) => x.key))], ['key-jtg'], 'by that account’s own key');
  // A no for every brand that writes from that account, over a yes too, and no other account's.
  const of = (email) => t('email_consents').filter((x) => x.email === email).map((x) => `${x.brand} ${x.state}`).sort();
  const jtg = Object.keys(BRANDS).filter((k) => systemeAccountOf(BRANDS[k]) === 'JTG').map((k) => `${consentSlug(k)} no`).sort();
  assert.deepEqual([of('left0@sample.test'), of('left2@sample.test')], [jtg, jtg]);
  assert.ok(!jtg.some((x) => /anvil|craftsman|uny/.test(x)));
  assert.equal(t('email_consents').find((x) => x.id === 'k2').how, 'Asked to stop', 'a no from before stays as it was');
  assert.deepEqual(t('funnel_signups').map((s) => [s.email, s.via, s.status]), [['sam@sample.test', 'opt-in', 'active'], ['left2@sample.test', 'opt-in', 'unsubscribed'], ['missed@sample.test', 'check', 'active'], ['paged@sample.test', 'check', 'active']]);
  assert.deepEqual(of('missed@sample.test'), [], 'no yes without an opt-in');
  assert.equal(t('funnels').find((f) => f.id === F.ceo).systeme_name, 'CEO community v2');
  // Not twice in a night.
  const n = sys.calls.length;
  assert.deepEqual([await nightly(o), sys.calls.length], [{}, n]);
  // The next night changes nothing that's in step.
  const before = JSON.stringify([t('email_consents'), t('funnel_signups')]);
  assert.equal((await nightly({ ...o, now: Date.now() + DAY })).JTG, 'All in step.');
  assert.equal(JSON.stringify([t('email_consents'), t('funnel_signups')]), before);
});

test('The nightly check says what it couldn’t do and does the rest; it’s only at night', async () => {
  const sys = systeme({ refuse: (m, p) => (p === '/funnels' ? 404 : 0), contacts: [{ ...contact('gone@sample.test', { unsubscribed: true, page: 'https://else.sample.test/' }), id: 9 }] });
  const { t } = await world({ sys });
  const r = await checkAccount('JTG', { env: ENV });
  assert.equal(r.note, '1 newly unsubscribed. Funnel names not read: Systeme.io answered 404.');
  assert.ok(t('email_consents').length);
  const n = sys.calls.length;
  await checkAccount('MAMBAYCO', { env: ENV });
  assert.ok(sys.calls.slice(n).every((x) => x.key === 'key-mco'));
  assert.deepEqual(['anvil', 'craftsman'].map((b) => t('email_consents').some((c) => c.brand === b)), [true, true], 'and that account’s brands');
  assert.match((await checkAccount('JTG', { env: {} })).note, /isn’t set/);
  sys.busy = 1;
  assert.match((await checkAccount('JTG', { env: ENV, deadline: Date.now() + 3000 })).note, /wait longer/);
  assert.deepEqual(['2026-12-29T07:30:00Z', '2026-12-29T18:00:00Z', '2026-12-29T05:30:00Z'].map((x) => isNight(Date.parse(x))), [true, false, false]);
  // The timer needs its key.
  assert.equal((await call(page, '/api/funnels?op=tick', { method: 'POST', body: {} })).status, 401);
});

/* ---------- the page ---------- */

test('The Funnels page: counts for managers, amounts and decisions only for super admins', async () => {
  const { send, t } = await world();
  await send('JTG', OPT, optIn('sam@sample.test'), { when: T0 });
  await send('JTG', OPT, optIn('kim@sample.test'), { when: T0 + 9 * DAY });
  await send('JTG', SOLD, sale(501), { when: T0 + DAY });
  await send('JTG', SOLD, sale(502), { when: T0 + DAY });
  await send('JTG', OFF, sale(502), { when: T0 + 2 * DAY });
  await send('JTG', OPT, optIn('who@sample.test', { page: 'https://q.sample.test' }));
  const get = async (who) => { const r = await call(page, '/api/funnels', { cookie: `__Host-frontrow_mgr_sid=${who}-token` }); return [r.status, await r.json()]; };
  assert.equal((await get('am'))[0], 403);
  assert.equal((await call(page, '/api/funnels')).status, 401);
  const [, m] = await get('mgr');
  assert.deepEqual(Object.keys(m).sort(), ['brands', 'funnels', 'me', 'ready']);
  assert.ok(!/sample\.test|amount|minor|"set"/.test(JSON.stringify(m)), 'no address, amount or page for a manager');
  const d = await funnelsPage(boss, { now: T0 + 10 * DAY });
  const f = d.funnels.find((x) => x.id === F.ceo);
  assert.deepEqual([f.week, f.total, f.last, f.sales, f.refunded, f.amounts, f.check], [1, 2, at(9), 2, 1, [{ currency: 'USD', minor: 4900 }], false]);
  // Live and silent for 14 days, from its last sign-up, sale or going live.
  const later = await funnelsPage(boss, { now: T0 + 24 * DAY });
  assert.deepEqual(later.funnels.map((x) => [x.name, x.check]), [['CEO community', true], ['Craftsman newsletter', false], ['Readiness Test', false], ['Agency list', true]]);
  assert.equal((await funnelsPage(boss, { now: T0 + 22 * DAY })).funnels[0].check, false);
  // Previewing as a manager shows a manager's page, and decides nothing.
  const seen = { ...boss, role: 'manager', previewing: true };
  assert.equal((await funnelsPage(seen)).questions, undefined);
  await refused(funnelAction(seen, { op: 'retry' }), 403, /super admins/);
  assert.equal(t('funnels').length, 4, 'and nothing adds a funnel by itself');
});

test('A funnel’s details: checked, unique in its account, and its brand stays once people signed up', async () => {
  const { send, t } = await world();
  const save = (b) => funnelAction(boss, { op: 'save', state: 'building', workspace: 'JTG', ...b });
  await refused(save({}), 400, /Name/);
  await refused(save({ name: 'A', brand: 'NOPE' }), 400, /brand/);
  await refused(save({ name: 'A', page: 'not a page' }), 400, /page address/);
  await refused(save({ name: 'A', tag: 'f5ceo-subscriber' }), 409, /CEO community has that/);
  await refused(save({ name: 'A', page: 'http://ceo.sample.test/join?x' }), 409, /CEO community has that/);
  await refused(save({ name: 'A', workItemId: 'nope' }), 400, /Work item/);
  await send('JTG', OPT, optIn('sam@sample.test', { page: 'https://waits.sample.test/a' }));
  const r = await save({ name: 'Waits', brand: 'BMS', page: 'https://waits.sample.test/a', state: 'live', ownerId: P.mgr });
  assert.deepEqual([r.worked, t('funnel_signups').map((s) => s.brand)], [1, ['BMS']], 'what waited for that page is worked on');
  assert.ok(t('funnels').at(-1).live_at);
  await refused(save({ id: r.id, name: 'Waits', brand: 'F5', state: 'live' }), 409, /signed up under its brand/);
  await save({ id: r.id, name: 'Waits no more', brand: 'BMS', state: 'paused', workspace: 'MAMBAYCO' });
  assert.deepEqual([t('funnels').at(-1).name, t('funnels').at(-1).state, t('funnels').at(-1).workspace], ['Waits no more', 'paused', 'JTG'], 'an account doesn’t change');
});

/* ---------- brands, and the database file ---------- */

test('Brand Craftsman and Unywebs are in the catalog, and every brand has a consent of its own', () => {
  assert.deepEqual([systemeAccountOf(BRANDS.CRAFT), systemeAccountOf(BRANDS.UNY)], ['MAMBAYCO', 'UNYWEBS']);
  const slugs = Object.keys(BRANDS).map(consentSlug);
  assert.equal(new Set(slugs).size, slugs.length);
  assert.ok(slugs.every((s) => /^[a-z0-9]{2,24}$/.test(s) && !['all', 'mkc', 'mco'].includes(s)));
  assert.deepEqual(['F5', 'F5CEO', 'BMS', 'PD', 'JTG', 'UNY'].map(consentSlug), ['f5', 'f5ceo', 'bms', 'pd', 'jtg', 'uny']);
  assert.deepEqual([consentSlug('NOPE'), consentSlug('constructor')], [null, null]);
});

test('sql/061: for the server alone, the three funnels to start with, and one of each thing', () => {
  const sql = readFileSync(new URL('../sql/061_core_systeme_back.sql', import.meta.url), 'utf8');
  assert.doesNotMatch(sql.replace(/--.*$/gm, ''), /\bdrop\b|\btruncate\b|alter table (?!core\.%I enable)/i, 'add only');
  for (const [t, cols] of [['systeme_events', 'workspace, message_key'], ['funnel_signups', 'email, brand'], ['funnel_sales', 'workspace, order_ref']]) assert.match(sql, new RegExp(`create unique index if not exists \\w+ on core\\.${t} \\(${cols}\\)`));
  assert.match(sql, /'Fortune 5 CEO community', 'F5CEO', 'JTG', 'F5CEO-Subscriber', 'building'/);
  assert.match(sql, /'Brand Craftsman newsletter', 'CRAFT', 'MAMBAYCO', 'BCN-Subscriber', 'building'/);
  assert.match(sql, /'Revenue Readiness Test', null, 'MAMBAYCO', 'RRT-Registered', 'building'/);
  assert.equal(Object.keys(OURS).join(), 'JTG,UNYWEBS,MAMBAYCO,MAIN');
});
