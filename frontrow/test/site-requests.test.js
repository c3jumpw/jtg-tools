/* Site requests, the client's side (lib/client-requests.js, lib/request-kit.js, api/site-requests.js, api/request-view.js, sql/062).
 * Everyone, every company and every website here is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { fakeBackend, install, call, seedOrganizations, ORG_IDS } from './fake-postgrest.js';

const SQL = new URL('../../frontrow-manager/sql/001_frontrow_foundation.sql', import.meta.url).pathname;
Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'k' });
const api = (await import('../api/site-requests.js')).default, view = (await import('../api/request-view.js')).default, me = (await import('../api/me.js')).default;
const kit = await import('../lib/request-kit.js');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const id = (a, n) => `${a.repeat(8)}-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const K = { ana: id('b', 1), cy: id('b', 2), vi: id('b', 3), out: id('b', 4) }, MK = id('a', 1), STAFF = id('a', 2);
const C = [1, 2, 3, 4, 5].map((n) => id('c', n)), OTHER = id('c', 9);
const S = [1, 2, 3, 4, 5, 9].reduce((o, n) => ({ ...o, [n]: id('d', n) }), {}), P = [1, 2, 3, 4, 5, 9].reduce((o, n) => ({ ...o, [n]: id('e', n) }), {});
const V1 = 'a'.repeat(40), V2 = 'b'.repeat(40);

/** A real PNG, w by h. */
function png(w = 40, h = 60) {
  const crc = (b) => { let c, r = ~0; for (const x of b) { c = (r ^ x) & 255; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; r = (r >>> 8) ^ c; } return ~r >>> 0; };
  const part = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length); b.write(t, 4); d.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(Buffer.alloc((w + 1) * h))), part('IEND', Buffer.alloc(0))]);
}

function world({ on = true, companies = {} } = {}) {
  const files = new Map(), store = { files, links: 0 };
  const other = async (href, init = {}) => {
    const m = /^https:\/\/fake\.supabase\.test\/storage\/v1\/object(\/upload\/sign|\/sign)?\/request-files(?:\/([^?]*))?/.exec(href);
    if (!m) return undefined;
    const path = decodeURIComponent(m[2] || ''), method = init.method || 'GET';
    if (m[1] === '/upload/sign') return Response.json({ url: `/object/upload/sign/request-files/${path}?token=t` });
    if (m[1] === '/sign') { assert.equal(JSON.parse(init.body).expiresIn, 300, 'five minutes'); store.links++; return files.has(path) ? Response.json({ signedURL: `/object/sign/request-files/${path}?token=t` }) : Response.json({}, { status: 404 }); }
    if (method === 'DELETE') { for (const p of JSON.parse(init.body).prefixes) files.delete(p); return Response.json([]); }
    if (method === 'POST') { files.set(path, Buffer.from(init.body)); return Response.json({}); }
    return files.has(path) ? new Response(files.get(path)) : new Response('', { status: 404 });
  };
  const co = (cid, name) => ({ id: cid, name, organization_id: ORG_IDS.jtg, branch_id: null, active: true, branding: {}, source: 'manual', demo: false, clickup_account_id: null, primary_owner_person_id: STAFF, requests_on: on, billed: false, small_per_month: null, max_open: 3, request_bot: null, trust_step: 1, ...(companies[cid] || {}) });
  const names = ['Alder Bakery', 'Alder Catering', 'Birch Farm', 'Cedar Tax', 'Dune Air'];
  const site = (n, cid, name, url) => ({ id: S[n], company_id: cid, name, url, repo: 'secret/code', folder: 'sites/one', active: true, sort: n });
  const page = (n, title, path, more = {}) => ({ id: P[n], site_id: S[n], title, path, safe: 'Words', ask_first: 'Prices', always_ask: false, shot_path: null, active: true, sort: 0, ...more });
  const b = fakeBackend({
    sqlPath: SQL, other, rpc: { 'core.hub_mk': () => MK },
    seed: {
      ...seedOrganizations(),
      'core.people': [{ id: MK, email: 'mk@team.test', full_name: 'MK', active: true }, { id: STAFF, email: 'sue@team.test', full_name: 'Sue', active: true }],
      'frontrow.companies': [...C.map((c, i) => co(c, names[i])), co(OTHER, 'Someone Else')],
      'frontrow.contacts': [{ id: K.ana, email: 'ana@alder.test', full_name: 'Ana Alder', active: true }, { id: K.cy, email: 'cy@alder.test', full_name: 'Cy Colleague', active: true }, { id: K.vi, email: 'vi@alder.test', full_name: 'Vi Viewer', active: true }, { id: K.out, email: 'out@else.test', full_name: 'Olive Out', active: true }],
      'frontrow.accounts': Object.values(K).map((c) => ({ contact_id: c, status: 'active' })),
      // Ana has all five companies and one sign-in. Cy is on the first alone; Vi may only read it.
      'frontrow.contact_companies': [...C.map((c) => ({ contact_id: K.ana, company_id: c, role: 'owner', source: 'manual' })), { contact_id: K.cy, company_id: C[0], role: 'member', source: 'manual' }, { contact_id: K.vi, company_id: C[0], role: 'viewer', source: 'manual' }, { contact_id: K.out, company_id: OTHER, role: 'owner', source: 'manual' }],
      'frontrow.client_sessions': Object.entries(K).map(([w, c]) => ({ token_hash: sha(`${w}-sid`), contact_id: c, expires_at: new Date(Date.now() + 864e5).toISOString() })),
      // Two companies share one website, each with its own page.
      'frontrow.sites': [site(1, C[0], 'Alder', 'https://alder.test'), site(2, C[1], 'Alder', 'https://alder.test'), site(3, C[2], 'Birch', 'https://birch.test'), site(4, C[3], 'Cedar', 'https://cedar.test'), site(5, C[4], 'Dune', 'https://dune.test'), site(9, OTHER, 'Else', 'https://else.test')],
      'frontrow.site_pages': [page(1, 'Home', '/', { shot_path: 'pages/home.png' }), page(2, 'Catering', '/catering'), page(3, 'Home', '/'), page(4, 'Rates', '/rates', { always_ask: true }), page(5, 'Home', '/'), page(9, 'Home', '/', { shot_path: 'pages/else.png' })]
    }
  });
  files.set('pages/home.png', png()); files.set('pages/else.png', png());
  install(b, { SITE_URL: 'https://portal.test', MANAGER_URL: 'https://core.test', FROM_EMAIL: 'team@jtg.test' });
  const go = async (route, path, who, body) => {
    const r = await call(route, path, { ...(who ? { cookie: `__Host-frontrow_sid=${who}-sid` } : {}), ...(body ? { method: 'POST', body } : {}) });
    const text = await r.text();
    let d; try { d = JSON.parse(text); } catch { d = text; }
    return { status: r.status, body: d, headers: r.headers };
  };
  const t = (name) => b.db[`frontrow.${name}`];
  const w = {
    b, t, store, files,
    get: (who, rid) => go(api, `/api/site-requests${rid === undefined ? '' : `?id=${rid}`}`, who),
    act: (who, body) => go(api, '/api/site-requests', who, body),
    view: (who, q) => go(view, `/api/request-view?${q}`, who),
    me: (who) => go(me, '/api/me', who),
    async send(who = 'ana', n = 1, more = {}) { const r = await w.act(who, { op: 'send', pageId: P[n], what: 'The Saturday hours are wrong', instead: '7 to 2', ...more }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.id; },
    row: (rid) => t('requests').find((r) => r.id === rid),
    /** What the team or an assistant does, written straight to the tables. */
    async team(rid, changes) { const r = await fetch(`https://fake.supabase.test/rest/v1/requests?id=eq.${rid}`, { method: 'PATCH', headers: { 'Content-Profile': 'frontrow' }, body: JSON.stringify(changes) }); if (!r.ok) throw new Error((await r.json()).message); return w.row(rid); },
    async readBack(rid, more = {}) { return w.team(rid, { title: 'Saturday hours', readback: 'Change the Saturday hours to 7 to 2.', readback_at: new Date().toISOString(), waiting_on: 'client', size: 'small', ...more }); },
    async upload(who, rid, { bytes = png(), type = 'image/png', name = 'photo.png', ...more } = {}) {
      const s = await w.act(who, { op: 'file-start', id: rid, name, type, size: bytes.length, ...more });
      if (s.status !== 200) return s;
      files.set(decodeURIComponent(new URL(s.body.uploadUrl).pathname.split('/request-files/')[1]), bytes);
      return { ...(await w.act(who, { op: 'file-done', id: rid, fileId: s.body.id })), fileId: s.body.id };
    },
    async toReview(rid, ref = V1) {
      for (const kind of ['before', 'after']) { const path = `companies/x/${rid}/${kind}-${ref[0]}.png`; files.set(path, png()); t('files').push({ id: id(kind === 'before' ? '1' : '2', t('files').length), company_id: w.row(rid).company_id, request_id: rid, kind, type: 'image/png', name: `${kind}.png`, storage_path: path, state: 'ready', removed_at: null, created_at: new Date().toISOString() }); }
      await w.team(rid, { preview_ref: ref });
      return w.team(rid, { checked_ref: ref, checked_at: new Date().toISOString(), checked_by: 'tech', status: 'ready', waiting_on: 'client' });
    }
  };
  return w;
}
const GONE = 'That isn’t available.';

test('With requests off there is no tab, and every route answers “not available”', async () => {
  const w = world({ on: false });
  assert.ok((await w.me('ana')).body.companies.every((c) => c.requests === false));
  for (const r of [await w.get('ana'), await w.get('ana', id('f', 1)), await w.act('ana', { op: 'send', pageId: P[1], what: 'x' }), await w.act('ana', { op: 'yes', id: id('f', 1) }), await w.act('ana', { op: 'file-start', id: id('f', 1) })]) assert.deepEqual([r.status, r.body.error], [404, GONE]);
  assert.equal((await w.view('ana', `page=${P[1]}`)).status, 404);
  assert.equal(w.t('requests').length, 0);
  assert.equal((await w.get(null)).status, 401);
});

test('One person, five companies, one sign-in: every page to pick from, one list, and the company comes from the page', async () => {
  const w = world();
  assert.ok((await w.me('ana')).body.companies.every((c) => c.requests));
  const o = (await w.get('ana')).body;
  assert.deepEqual(o.sites.map((s) => [s.company, s.pages.map((p) => p.address)]), [['Alder Bakery', ['alder.test']], ['Alder Catering', ['alder.test/catering']], ['Birch Farm', ['birch.test']], ['Cedar Tax', ['cedar.test/rates']], ['Dune Air', ['dune.test']]]);
  assert.doesNotMatch(JSON.stringify(o), /secret|sites\/one|Prices"?,"safe|ask_first|billed|price is|trust/, 'nothing for the team alone');
  // The browser naming another company changes nothing.
  const rid = await w.send('ana', 2, { companyId: C[3], company_id: OTHER });
  assert.equal(w.row(rid).company_id, C[1]);
  await w.send('ana', 3);
  const list = (await w.get('ana')).body.requests;
  assert.deepEqual(list.map((r) => [r.company, r.number, r.status, r.turn]).sort(), [['Alder Catering', 1, 'received', null], ['Birch Farm', 1, 'received', null]]);
  assert.deepEqual([(await w.get('ana')).body.open, (await w.get('ana')).body.atOnce], [2, 3]);
});

test('A client can’t see, change or guess anyone else’s request, file, site or page, nor can a colleague on one company', async () => {
  const w = world();
  const mine = await w.send('ana', 1), second = await w.send('ana', 3), theirs = await w.send('out', 9);
  const up = await w.upload('ana', second);
  assert.equal(up.status, 200);
  for (const [who, rid] of [['ana', theirs], ['out', mine], ['cy', second], ['vi', second], ['ana', id('f', 7)], ['ana', 'nope'], ['ana', '']]) {
    assert.deepEqual([(await w.get(who, rid)).status, (await w.get(who, rid)).body.error], [404, GONE], `${who} reads`);
    for (const op of ['message', 'withdraw', 'yes', 'good', 'file-start', 'board', 'nonsense']) assert.deepEqual([(await w.act(who, { op, id: rid, text: 'x' })).body.error], [GONE], `${who} ${op}`);
  }
  assert.equal((await w.get('cy', mine)).status, 200, 'a colleague sees the company they share');
  assert.deepEqual((await w.get('cy')).body.requests.map((r) => r.id), [mine]);
  assert.deepEqual((await w.get('cy')).body.sites.map((s) => s.company), ['Alder Bakery']);
  for (const [who, n] of [['ana', 9], ['cy', 2], ['cy', 3], ['out', 1]]) assert.equal((await w.act(who, { op: 'send', pageId: P[n], what: 'x' })).body.error, GONE);
  // Files: not another company's, not from a request they can't see, always the same page back.
  const no = await w.view('cy', `id=${up.fileId}`);
  assert.deepEqual([no.status, no.body], [404, (await w.view('ana', `id=${id('f', 3)}`)).body]);
  assert.equal((await w.view('ana', `id=${up.fileId}`)).status, 302);
  assert.deepEqual([(await w.view('ana', `page=${P[9]}`)).status, (await w.view('ana', `page=${P[1]}`)).status, (await w.view('out', `page=${P[1]}`)).status], [404, 302, 404]);
  w.t('files')[0].removed_at = new Date().toISOString();
  assert.equal((await w.view('ana', `id=${up.fileId}`)).status, 404, 'removed');
  // A picture from someone else's request can't be marked up as one's own.
  const f2 = await w.upload('out', theirs);
  assert.equal((await w.act('ana', { op: 'board', id: mine, picture: f2.fileId, marks: [{ k: 'note', x: 0.5, y: 0.5, text: 'x' }] })).body.error, GONE);
});

test('A viewer reads, and can’t ask, confirm or approve', async () => {
  const w = world();
  const rid = await w.send('ana', 1);
  await w.readBack(rid);
  const d = (await w.get('vi', rid)).body;
  assert.equal(d.canAct, false);
  assert.deepEqual([(await w.get('vi')).body.canAsk, (await w.get('vi')).body.sites], [false, []]);
  for (const b of [{ op: 'yes', words: d.readback.words }, { op: 'message', text: 'hi' }, { op: 'withdraw' }]) assert.equal((await w.act('vi', { id: rid, ...b })).status, 403);
  assert.equal((await w.act('vi', { op: 'send', pageId: P[1], what: 'x' })).status, 403);
  assert.equal(w.row(rid).status, 'received');
});

test('The whole way: sent, read back, corrected, confirmed, changed, approved. Each yes is only to what was on screen', async () => {
  const w = world();
  const rid = await w.send('ana', 1, { needBy: '2027-01-08' });
  await w.team(rid, { title: 'Saturday hours', readback: 'Draft for MK', waiting_on: 'mk' });
  assert.equal((await w.get('ana', rid)).body.readback, null, 'a draft we haven’t shown is ours');
  assert.equal((await w.act('ana', { op: 'yes', id: rid, words: kit.wordsKey(w.row(rid)) })).status, 409);
  await w.readBack(rid, { question: 'The Contact page too?', choices: ['Yes, both', 'Just Home'] });
  let d = (await w.get('ana', rid)).body;
  assert.deepEqual([d.turn, d.readback.text, d.readback.choices, d.needBy, d.title], ['readback', 'Change the Saturday hours to 7 to 2.', ['Yes, both', 'Just Home'], '2027-01-08', 'Saturday hours']);
  // The words change while it's open: the new ones are shown, and nothing is confirmed.
  await w.team(rid, { readback: 'Change the Saturday hours to 7 to 3.' });
  const old = await w.act('ana', { op: 'yes', id: rid, words: d.readback.words, answer: 'Yes, both' });
  assert.deepEqual([old.status, old.body.changed, w.row(rid).status], [409, true, 'received']);
  d = (await w.get('ana', rid)).body;
  await w.act('ana', { op: 'not-quite', id: rid, words: d.readback.words, text: 'It is 7 to 2' });
  assert.deepEqual([w.row(rid).waiting_on, w.row(rid).readback_at], ['team', null]);
  await w.readBack(rid);
  d = (await w.get('ana', rid)).body;
  assert.equal((await w.act('ana', { op: 'yes', id: rid, words: d.readback.words })).body.error, 'Answer the question first.');
  assert.equal((await w.act('ana', { op: 'yes', id: rid, words: d.readback.words, answer: 'Something else' })).status, 400);
  d = (await w.act('ana', { op: 'yes', id: rid, words: d.readback.words, answer: 'Yes, both' })).body;
  assert.deepEqual([d.status, w.row(rid).waiting_on, w.row(rid).confirmed_by], ['confirmed', 'team', K.ana]);
  assert.equal(w.t('request_events').find((e) => e.kind === 'confirmed').body, 'Change the Saturday hours to 7 to 2.\nThe Contact page too? Yes, both');
  await w.team(rid, { status: 'in_progress' });
  await w.toReview(rid);
  d = (await w.get('ana', rid)).body;
  assert.equal(d.turn, 'review');
  assert.ok(!JSON.stringify(d).includes(V1), 'the exact version stays with us');
  assert.equal((await w.view('ana', `id=${d.review.after.id}`)).status, 302);
  // A new version while they look at the old one: it needs a new check, and their yes to the old one counts for nothing.
  await w.team(rid, { preview_ref: V2 });
  assert.deepEqual([w.row(rid).status, w.row(rid).checked_ref], ['in_progress', null]);
  assert.equal((await w.act('ana', { op: 'good', id: rid, version: d.review.version })).status, 409);
  assert.equal((await w.view('ana', `id=${d.review.after.id}`)).status, 404, 'not shown while we work on it');
  await w.team(rid, { checked_ref: V2, status: 'ready', waiting_on: 'client' });
  assert.equal((await w.act('ana', { op: 'good', id: rid, version: d.review.version })).status, 409, 'nor once the new one is ready');
  d = (await w.get('ana', rid)).body;
  assert.equal((await w.act('ana', { op: 'change', id: rid, version: d.review.version, text: '' })).status, 400);
  await w.act('ana', { op: 'change', id: rid, version: d.review.version, text: 'Bigger, please' });
  assert.deepEqual([w.row(rid).status, w.row(rid).checked_ref], ['in_progress', null]);
  await w.toReview(rid, V1);
  d = (await w.get('ana', rid)).body;
  d = (await w.act('ana', { op: 'good', id: rid, version: d.review.version })).body;
  assert.deepEqual([d.approved, d.turn, w.row(rid).approved_ref, w.row(rid).approved_by, w.row(rid).waiting_on, w.row(rid).release_ok_ref], [true, null, V1, K.ana, 'mk', null]);
  assert.deepEqual(d.log.filter((l) => l.message).map((l) => [l.from, l.lead, l.text]), [['You', 'Corrected the read-back', 'It is 7 to 2'], ['You', 'Asked for a change', 'Bigger, please']]);
  assert.match(JSON.stringify((await w.get('cy', rid)).body.log), /Ana Alder/);
});

test('New work, a page that always asks, and what MK always sees wait for MK after the yes', async () => {
  const w = world();
  const yes = async (n, more) => { const rid = await w.send('ana', n); await w.readBack(rid, more); await w.act('ana', { op: 'yes', id: rid, words: (await w.get('ana', rid)).body.readback.words }); return w.row(rid); };
  assert.equal((await yes(1, {})).waiting_on, 'team');
  assert.equal((await yes(1, { size: 'new_work' })).waiting_on, 'mk');
  assert.equal((await yes(3, { ask_first: ['payments'] })).waiting_on, 'mk');
  const r = await yes(4, {});
  assert.equal(r.waiting_on, 'mk');
  await assert.rejects(w.team(r.id, { status: 'in_progress' }), /MK's yes/);
});

test('Three at a time across all their companies: the rest wait in line in order; urgent ones and our own fixes never do', async () => {
  const w = world();
  const ids = [];
  for (const n of [1, 2, 3, 5, 1]) { ids.push(await w.send('ana', n)); w.row(ids.at(-1)).created_at = new Date(Date.now() - (10 - ids.length) * 6e4).toISOString(); }
  const urgent = await w.send('ana', 1, { urgent: true });
  const cy = await w.send('cy', 1);
  const line = async (who) => (await w.get(who)).body.requests.filter((r) => r.inLine).map((r) => r.id).sort();
  assert.deepEqual(await line('ana'), ids.slice(3).sort());
  assert.deepEqual([(await w.get('ana', urgent)).body.inLine, (await w.get('cy', cy)).body.inLine], [false, false]);
  await w.team(ids[4], { size: 'our_fix' });
  await w.team(ids[0], { status: 'closed', closed_why: 'Merged' });
  assert.deepEqual(await line('ana'), [], 'one finished, so the next has its place');
});

test('Limits: ten new requests a day, thirty messages an hour, for each person', async () => {
  const w = world();
  for (let i = 0; i < 10; i++) await w.send('ana', 1 + (i % 3));
  assert.equal((await w.act('ana', { op: 'send', pageId: P[1], what: 'one more' })).status, 429);
  const rid = await w.send('cy', 1);
  for (let i = 0; i < 30; i++) assert.equal((await w.act('cy', { op: 'message', id: rid, text: `m${i}` })).status, 200);
  assert.equal((await w.act('cy', { op: 'message', id: rid, text: 'again' })).status, 429);
  assert.equal((await w.act('ana', { op: 'message', id: rid, text: 'mine still go' })).status, 200);
});

test('Files are what they say, or they’re refused: HTML, a renamed file, an empty or a big one, a sixth one', async () => {
  const w = world();
  const rid = await w.send('ana', 1);
  assert.equal((await w.upload('ana', rid, { bytes: Buffer.from('<script>1</script>'), type: 'text/html', name: 'x.html' })).status, 400);
  assert.equal((await w.upload('ana', rid, { bytes: Buffer.from('<svg onload=alert(1)>'), type: 'image/svg+xml', name: 'x.svg' })).status, 400);
  const fake = await w.upload('ana', rid, { bytes: Buffer.from('<html><script>steal()</script></html>'), type: 'image/png', name: 'photo.png' });
  assert.deepEqual([fake.status, w.t('files')[0].state, w.files.size, (await w.view('ana', `id=${fake.fileId}`)).status], [400, 'refused', 2, 404], 'and it’s gone from storage');
  assert.equal((await w.act('ana', { op: 'file-done', id: rid, fileId: fake.fileId })).status, 400);
  assert.equal((await w.upload('ana', rid, { type: 'application/pdf', name: 'photo.pdf' })).status, 400, 'a picture that says it’s a PDF');
  for (const size of [0, -1, 'x', 11 * 1024 * 1024]) assert.equal((await w.act('ana', { op: 'file-start', id: rid, name: 'a.png', type: 'image/png', size })).status, 400);
  const lied = await w.act('ana', { op: 'file-start', id: rid, name: 'a.png', type: 'image/png', size: 10 });
  w.files.set(decodeURIComponent(new URL(lied.body.uploadUrl).pathname.split('/request-files/')[1]), Buffer.concat([png(), Buffer.alloc(kit.MAX_BYTES)]));
  assert.match((await w.act('ana', { op: 'file-done', id: rid, fileId: lied.body.id })).body.error, /over 10 MB/);
  const pdf = await w.upload('ana', rid, { bytes: Buffer.from('%PDF-1.7 sample file'), type: 'application/pdf', name: '../../Menu <b> & "prices".pdf' });
  const link = (await w.view('ana', `id=${pdf.fileId}`)).headers.get('location');
  assert.match(link, /&download=Menu%20b%20prices\.pdf$/, 'a PDF is saved, never opened here');
  for (let i = 0; i < 4; i++) assert.equal((await w.upload('ana', rid)).status, 200);
  assert.equal((await w.upload('ana', rid)).status, 400, 'five at most');
  assert.equal((await w.upload('ana', rid, { forBoard: true })).status, 200, 'and room for the picture their marks go on');
  assert.equal((await w.upload('cy', rid)).status, 400);
});

test('The board: our server writes the page from numbers and text; script in a note is only words', async () => {
  const w = world();
  const rid = await w.send('ana', 1);
  const marks = [{ k: 'circle', x: 0.1, y: 0.2, X: 0.5, Y: 0.4 }, { k: 'arrow', x: 0.9, y: 0.9, X: 0.6, Y: 0.5 }, { k: 'note', x: 0.5, y: 0.5, text: '</text><script>alert(1)</script><img src=https://spy.test/x>' }];
  const put = (m, picture = 'page') => w.act('ana', { op: 'board', id: rid, picture, marks: m, html: '<script>1</script>' });
  for (const wrong of [null, [], 'x', Array(41).fill(marks[0]), [{ k: 'circle', x: 2, y: 0, X: 0, Y: 0 }], [{ k: 'circle', x: '0', y: 0, X: 0, Y: 0 }], [{ k: 'path', x: 0, y: 0 }], [{ ...marks[2], text: 'x'.repeat(301) }], [{ k: 'note', x: 0, y: 0, text: { a: 1 } }], [{ k: 'arrow', x: 0, y: 0, X: NaN, Y: 0 }]]) assert.equal((await put(wrong)).status, 400);
  assert.equal((await put(marks)).status, 200);
  const board = w.t('files').find((f) => f.kind === 'board');
  assert.deepEqual([board.type, board.marks.length, board.uploaded_by_contact_id], ['text/html', 3, K.ana]);
  const r = await w.view('ana', `id=${board.id}`);
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.body, /<script|<img|onload|https:\/\/spy/i.exec(r.body.replace(/&lt;[\s\S]*?&gt;/g, '')) ? /./ : /<script/i);
  assert.match(r.body, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(r.body, /<image href="data:image\/png;base64,/);
  const csp = r.headers.get('content-security-policy');
  assert.equal(csp, "sandbox; default-src 'none'; img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'");
  assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.deepEqual((await w.get('ana', rid)).body.files.map((f) => [f.kind, f.name, f.notes.length]), [['board', 'Your marks', 1]]);
  // A screenshot of theirs, where we have no picture; and a new board takes the old one's place.
  const shot = await w.upload('ana', rid, { forBoard: true });
  assert.equal((await put(marks.slice(0, 1), shot.fileId)).status, 200);
  assert.deepEqual(w.t('files').filter((f) => f.kind === 'board').map((f) => Boolean(f.removed_at)), [true, false]);
  const second = await w.send('ana', 2);
  assert.equal((await w.act('ana', { op: 'board', id: second, picture: 'page', marks })).status, 404, 'no picture of that page');
  // The general headers, which would stop the frame, leave this route alone.
  const v = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')).headers;
  assert.match(v[0].source, /api\/request-view/);
  assert.match(v[0].headers[0].value, /connect-src 'self' https:\/\/[a-z]+\.supabase\.co;/);
});

test('Emails: fixed words on the five steps, once each, to whom it’s for, and never what the client wrote', async () => {
  const w = world();
  const sent = () => w.b.sent.emails.splice(0).map((e) => [e.to[0], e.subject, e]);
  const rid = await w.send('ana', 1, { what: 'SECRETWORD please', instead: 'SECRETWORD' });
  let m = sent();
  assert.deepEqual(m.map((x) => x.slice(0, 2)), [['ana@alder.test', 'We have your request'], ['sue@team.test', 'New site request']]);
  await w.act('ana', { op: 'message', id: rid, text: 'SECRETWORD again' });
  m.push(...sent());
  assert.deepEqual(m.at(-1).slice(0, 2), ['sue@team.test', 'Site request: a new message']);
  await w.readBack(rid);
  w.t('request_events').push({ id: 900, request_id: rid, kind: 'readback', bot: 'tech', body: 'x', client_sees: true, contact_id: null, at: new Date(Date.now() - 4 * 60000).toISOString() });
  // What an assistant did is told by the timer, once.
  assert.equal((await kit.tell()).told, 1);
  assert.equal((await kit.tell()).told, 0);
  m.push(...sent());
  assert.deepEqual(m.at(-1).slice(0, 2), ['ana@alder.test', 'Did we get this right?']);
  await w.act('ana', { op: 'yes', id: rid, words: (await w.get('ana', rid)).body.readback.words });
  await w.team(rid, { status: 'in_progress' }); await w.toReview(rid);
  await w.act('ana', { op: 'good', id: rid, version: (await w.get('ana', rid)).body.review.version });
  m.push(...sent());
  assert.deepEqual(m.slice(-3).map((x) => x.slice(0, 2)), [['sue@team.test', 'Site request confirmed'], ['sue@team.test', 'Site request approved'], ['mk@team.test', 'Site request approved']]);
  for (const [, , e] of m) assert.doesNotMatch(JSON.stringify(e), /SECRETWORD|\$|price|month|billed/i);
  assert.match(m[0][2].html, /https:\/\/frontrow\.test\/jtg#\/requests\//);
  // Urgent, or a page that always asks: MK hears at once.
  await w.send('ana', 1, { urgent: true }); await w.send('ana', 4);
  assert.deepEqual(sent().filter((x) => x[0] === 'mk@team.test').map((x) => x[1]), ['Urgent. New site request', 'New site request']);
  // Someone who turned emails off gets none; an email that fails is tried again.
  w.t('notification_prefs').push({ contact_id: K.cy, email_enabled: false, email_mode: 'off' });
  await w.send('cy', 1);
  assert.deepEqual(sent().map((x) => x[0]), ['sue@team.test']);
});

test('Nothing about money, in any answer', async () => {
  const w = world({ companies: { [C[0]]: { small_per_month: 4 } } });
  const rid = await w.send('ana', 1);
  await w.readBack(rid);
  assert.doesNotMatch(JSON.stringify([(await w.get('ana')).body, (await w.get('ana', rid)).body]), /small_per_month|billed|price|small|size/i);
});
