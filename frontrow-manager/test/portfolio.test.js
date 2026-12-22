/* Every account's portfolio (lib/portfolio.js, lib/portfolio-view.js, api/portfolio.js, sql/030),
 * against the fake PostgREST, a fake Storage, a fake GitHub and jsDelivr. All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, install, call, seedOrganizations, ORG_IDS } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { guessKind, titleFromFile, dayForPath, captureWork, captureAssistantFiles, runGithubSource, weeklyPass, recapPass } = await import('../lib/portfolio.js');
const { ensureRepos, repoNameFor } = await import('../lib/portfolio-github.js');
const { visualFileName } = await import('../lib/portfolio-visual.js');
const { monthsOf, countWords, clientPortfolio } = await import('../lib/portfolio-view.js');
const { ensureCompanies } = await import('../lib/sync.js');
const { sendDigests } = await import('../lib/daily.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const iso = (d) => new Date(d).toISOString();
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001', am: 'aaaaaaaa-0000-4000-8000-000000000002', am2: 'aaaaaaaa-0000-4000-8000-000000000003', sup: 'aaaaaaaa-0000-4000-8000-000000000004', mgr: 'aaaaaaaa-0000-4000-8000-000000000005' };
const C = { shop: 'cccccccc-0000-4000-8000-000000000001', other: 'cccccccc-0000-4000-8000-000000000002', auto: 'cccccccc-0000-4000-8000-000000000003' };
const K = { each: 'bbbbbbbb-0000-4000-8000-000000000001', weekly: 'bbbbbbbb-0000-4000-8000-000000000002', off: 'bbbbbbbb-0000-4000-8000-000000000003' };
const S = { open: 'eeeeeeee-0000-4000-8000-000000000001', closed: 'eeeeeeee-0000-4000-8000-000000000002' };
const L = { work: 'ffffffff-0000-4000-8000-000000000001', secret: 'ffffffff-0000-4000-8000-000000000002', loose: 'ffffffff-0000-4000-8000-000000000003' };
const REPO = 'sample-owner/sample-media';
const SHA = 'a'.repeat(40);
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;

/* Storage: one bucket, files put by "uploading" to a signed address. */
function fakeStorage() {
  const stored = new Map();
  const handle = async (href, init = {}) => {
    if (!href.startsWith('https://fake.supabase.test/storage/v1/')) return undefined;
    const path = decodeURIComponent(href.slice('https://fake.supabase.test/storage/v1'.length).split('?')[0]);
    let body = {};
    if (typeof init.body === 'string') { try { body = JSON.parse(init.body); } catch { body = {}; } }
    // A file the server copies in (a private repository's).
    if (path.startsWith('/object/portfolio/') && init.method === 'POST') {
      const bytes = typeof init.body === 'string' ? Buffer.from(init.body) : Buffer.from(init.body);
      stored.set(path.slice('/object/portfolio/'.length), { size: bytes.length, type: (init.headers || {})['Content-Type'], text: bytes.toString('utf8') });
      return Response.json({ Key: path });
    }
    if (path === '/object/sign/portfolio') return Response.json(body.paths.map((p) => ({ path: p, signedURL: `/object/sign/portfolio/${p}?token=t` })));
    if (path.startsWith('/object/upload/sign/portfolio/')) return Response.json({ url: `${path}?token=u` });
    if (path === '/object/list/portfolio') {
      return Response.json([...stored].filter(([p]) => p.startsWith(`${body.prefix}/`) && p.endsWith(body.search)).map(([p, f]) => ({ name: p.split('/').pop(), metadata: { size: f.size, mimetype: f.type } })));
    }
    if (path === '/object/portfolio' && init.method === 'DELETE') { for (const p of body.prefixes) stored.delete(p); return Response.json([]); }
    if (path.startsWith('/object/portfolio/')) { const f = stored.get(path.slice('/object/portfolio/'.length)); return f ? new Response(f.text || '', { status: 200 }) : new Response('{}', { status: 404 }); }
    return new Response('{}', { status: 404 });
  };
  return { stored, handle };
}

/* GitHub: one repository; jsDelivr serves its files. */
const EMAIL = (pics) => `<!doctype html><html><head><style>p{color:red}</style><script>alert(1)</script></head><body><h1>January specials</h1>${pics.map((p) => `<img src="https://cdn.jsdelivr.net/gh/${REPO}@main/${p.split('/').map(encodeURIComponent).join('/')}">`).join('')}<p onclick="x()">Shop now</p></body></html>`;
function fakeGithub({ files, busy = false } = {}) {
  const calls = [];
  const handle = async (href) => {
    calls.push(href);
    if (href === `https://api.github.com/repos/${REPO}`) return busy ? new Response('{}', { status: 403 }) : Response.json({ full_name: REPO, private: false, default_branch: 'main' });
    if (href === `https://api.github.com/repos/${REPO}/commits/main`) return busy ? new Response('{}', { status: 403 }) : Response.json({ sha: SHA });
    if (href === `https://api.github.com/repos/${REPO}/git/trees/${SHA}?recursive=1`) return Response.json({ tree: files.map((f) => ({ type: 'blob', path: f.path, size: f.size || 1000, ...(f.hash ? { sha: f.hash } : {}) })) });
    if (href.startsWith(`https://data.jsdelivr.com/v1/packages/gh/${REPO}@main`)) return Response.json({ files: files.map((f) => ({ name: `/${f.path}`, size: f.size || 1000, ...(f.hash ? { hash: f.hash } : {}) })) });
    if (href.startsWith(`https://cdn.jsdelivr.net/gh/${REPO}@`)) {
      const path = decodeURIComponent(href.split('@')[1].split('/').slice(1).join('/'));
      const f = files.find((x) => x.path === path);
      return f ? new Response(f.text || 'binary', { status: 200 }) : new Response('nope', { status: 404 });
    }
    if (href.startsWith('https://api.github.com/repos/nobody/')) return new Response('{}', { status: 404 });
    return undefined;
  };
  return { calls, handle };
}
const FILES = [
  { path: '2026/12/Shop January email.html', text: EMAIL(['2026/12/jan-product-a.jpg', '2026/12/jan-product-b.jpg']) },
  { path: '2026/12/jan-product-a.jpg' }, { path: '2026/12/jan-product-b.jpg' },
  { path: '2026/12/shop-flyer-front.jpg' }, { path: '2026/12/shop-flyer.pdf' }, { path: '2026/12/logo-intro.mp4', size: 5_000_000 },
  { path: '2026/12/index.html', text: '<p>gallery</p>' }, { path: 'README.md' }, { path: '2026/12/notes.txt' },
  { path: '2026/12/other-client/their-card.jpg' }, { path: '2026/12/huge.mp4', size: 30_000_000 }
];

function world({ github = fakeGithub({ files: FILES }), storage = fakeStorage(), extra = {} } = {}) {
  const b = fakeBackend({
    sqlPath: SQL,
    other: async (href, init) => (await storage.handle(href, init)) || (await github.handle(href, init)),
    seed: {
      ...seedOrganizations(),
      'core.people': [
        { id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true },
        { id: P.am, email: 'am@mkc.test', full_name: 'Avery Account', active: true },
        { id: P.am2, email: 'am2@mkc.test', full_name: 'Andy Elsewhere', active: true },
        { id: P.sup, email: 'sup@mkc.test', full_name: 'Sam Supervisor', active: true },
        { id: P.mgr, email: 'mgr@mkc.test', full_name: 'Morgan Manager', active: true }
      ],
      'core.tool_access': [
        { person_id: P.am, tool: 'frontrow', role: 'account_manager' }, { person_id: P.am2, tool: 'frontrow', role: 'account_manager' },
        { person_id: P.sup, tool: 'frontrow', role: 'supervisor' }, { person_id: P.mgr, tool: 'frontrow', role: 'manager' }
      ],
      'core.sessions': ['boss', 'am', 'am2', 'sup', 'mgr'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: future() })),
      'frontrow.companies': [
        { id: C.shop, name: 'Sample Shop', organization_id: ORG_IDS.jtg, branch_id: null, active: true, branding: {}, source: 'clickup', clickup_account_id: 'acc1', clickup_status: 'active', demo: false, cadence: 'none', requires_review: false, monthly_report: false, portfolio_auto: false },
        { id: C.other, name: 'Other Co', organization_id: ORG_IDS.mco, branch_id: null, active: true, branding: {}, source: 'manual', demo: false, cadence: 'none', requires_review: false, monthly_report: false, portfolio_auto: false },
        { id: C.auto, name: 'Auto Co', organization_id: ORG_IDS.jtg, branch_id: null, active: true, branding: {}, source: 'manual', demo: false, cadence: 'none', requires_review: false, monthly_report: false, portfolio_auto: true }
      ],
      'frontrow.staff_company_assignments': [{ person_id: P.am, company_id: C.shop, is_primary: true, source: 'manual' }, { person_id: P.sup, company_id: C.shop, is_primary: false, source: 'manual' }, { person_id: P.am2, company_id: C.other, is_primary: true, source: 'manual' }, { person_id: P.am, company_id: C.auto, is_primary: true, source: 'manual' }],
      'frontrow.contacts': [
        { id: K.each, email: 'each@shop.test', full_name: 'Eve Each', active: true }, { id: K.weekly, email: 'week@shop.test', full_name: 'Wes Weekly', active: true },
        { id: K.off, email: 'off@shop.test', full_name: 'Oli Off', active: true }
      ],
      'frontrow.contact_companies': [K.each, K.weekly, K.off].map((contact_id) => ({ contact_id, company_id: C.shop, role: 'member', source: 'manual' })).concat([{ contact_id: K.each, company_id: C.auto, role: 'member', source: 'manual' }]),
      'frontrow.notification_prefs': [{ contact_id: K.weekly, email_enabled: true, email_mode: 'weekly' }, { contact_id: K.off, email_enabled: false, email_mode: 'each' }],
      'core.work_spaces': [
        { id: S.open, slug: 'jtg', name: 'JTG', private: false, members_only: false, sort: 1, archived: false, team_id: null },
        { id: S.closed, slug: 'board', name: 'Board', private: true, members_only: true, sort: 2, archived: false, team_id: null }
      ],
      'core.work_projects': [
        { id: L.work, space_id: S.open, name: 'Sample Shop work', kind: 'tasks', statuses: [], fields: [], sort: 0, archived: false, client_company_id: C.shop },
        { id: L.secret, space_id: S.closed, name: 'Board notes', kind: 'tasks', statuses: [], fields: [], sort: 0, archived: false, client_company_id: C.shop },
        { id: L.loose, space_id: S.open, name: 'Odds and ends', kind: 'tasks', statuses: [], fields: [], sort: 1, archived: false, client_company_id: null }
      ],
      ...extra
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', SITE_URL: 'https://manager.test', FRONTROW_URL: 'https://portal.test', FROM_EMAIL: 'Team <team@mkc.test>', RESEND_API_KEY: 're_test' });
  return { b, storage, github };
}
const route = async () => (await import('../api/portfolio.js')).default;
const send = async (path, opts) => { const r = await call(await route(), path, opts); const text = await r.text(); let body; try { body = JSON.parse(text); } catch { body = text; } return { status: r.status, body, headers: r.headers }; };
const post = (who, body) => send('/api/portfolio', { method: 'POST', cookie: as(who), body });
const item = (over) => ({ id: crypto.randomUUID(), company_id: C.shop, kind: 'design', title: 'A piece', impact: null, note: null, done_on: '2026-12-10', status: 'published', image_path: null, file_path: null, file_type: null, image_url: null, file_url: null, link_url: null, source: 'manual', source_ref: null, part_of: null, work_item_id: null, sort: 0, created_by: null, published_at: '2026-12-11T15:00:00Z', published_by: null, created_at: '2026-12-10T15:00:00Z', updated_at: '2026-12-10T15:00:00Z', ...over });

test('guessing what a piece is, its title and its month', () => {
  assert.equal(guessKind('Q1 positioning strategy'), 'strategy');
  assert.equal(guessKind('2027 content calendar'), 'plan');
  assert.equal(guessKind('Competitor audit'), 'research');
  assert.equal(guessKind('Set up the booking automation'), 'setup');
  assert.equal(guessKind('January specials email'), 'email');
  assert.equal(guessKind('Holiday promo'), 'campaign');
  assert.equal(guessKind('Monthly results report'), 'report');
  assert.equal(guessKind('Kickoff call'), 'meeting');
  assert.equal(guessKind('Rename a column'), 'duty', 'plain tasks are tasks done');
  assert.equal(guessKind('shop-flyer-front', { ext: 'jpg' }), 'print');
  assert.equal(guessKind('anything', { ext: 'html' }), 'email');
  assert.equal(guessKind('team-photo', { ext: 'jpg', fallback: 'design' }), 'design');
  assert.equal(titleFromFile('2026/12/shop-flyer-front.jpg'), 'Shop flyer front');
  assert.equal(titleFromFile('2026/12/Shop In-Store Specials email.html'), 'Shop In-Store Specials email');
  assert.equal(dayForPath('2026/12/a.jpg', '2026-12-21'), '2026-12-21');
  assert.equal(dayForPath('2027/01/a.jpg', '2026-12-21'), '2026-12-21', 'next month’s campaign, made now, is this month’s work: never a day to come');
  assert.equal(dayForPath('2026/11/a.jpg', '2026-12-21'), '2026-11-30');
  assert.equal(dayForPath('loose.jpg', '2026-12-21'), '2026-12-21');
  assert.equal(countWords({ strategy: 1, design: 3, duty: 2 }), '1 strategy, 3 designs and 2 tasks done');
});

test('the client view: published only, by month, grouped by value, parts inside their piece, counts and frozen recaps', () => {
  const email = item({ kind: 'email', title: 'January email', file_type: 'text/html', file_url: 'https://cdn.jsdelivr.net/gh/x/y@1/e.html', image_url: 'https://cdn.jsdelivr.net/gh/x/y@1/a.jpg' });
  const rows = [
    item({ kind: 'strategy', title: 'Spring strategy', impact: 'One plan for three stores', done_on: '2026-12-02' }),
    email,
    item({ kind: 'design', title: 'Product shot', part_of: email.id, image_url: 'https://cdn.jsdelivr.net/gh/x/y@1/a.jpg' }),
    item({ kind: 'duty', title: 'Updated store hours', done_on: '2026-12-05' }),
    item({ kind: 'setup', title: 'Booking automation', done_on: '2026-11-20', image_path: `companies/${C.shop}/11111111-1111-4111-8111-111111111111-shot.png` })
  ];
  const signed = new Map([[rows[4].image_path, 'https://fake.supabase.test/storage/v1/object/sign/portfolio/x?token=t']]);
  const months = monthsOf(rows, [{ published_at: '2026-12-01T03:00:00Z' }, { published_at: '2026-12-15T15:00:00Z' }], [{ month: '2026-11-01', counts: { setup: 1, report: 2 }, updates: 4, frozen_at: '2026-12-08T12:00:00Z', note: 'A busy month' }], { signed, viewBase: '/v?view=' });
  assert.deepEqual(months.map((m) => m.month), ['2026-12', '2026-11']);
  const dec = months[0];
  assert.deepEqual(dec.groups.map((g) => g.id), ['strategy', 'content'], 'thinking first, then content');
  assert.equal(dec.gallery.find((i) => i.title === 'January email').parts.length, 1);
  assert.equal(dec.gallery.find((i) => i.title === 'January email').fileUrl, `/v?view=${email.id}`, 'an email opens in the viewer');
  assert.ok(!dec.gallery.some((i) => i.title === 'Product shot'), 'a part is not a piece of its own');
  assert.deepEqual(dec.duties.map((d) => d.title), ['Updated store hours']);
  assert.deepEqual([dec.deliverables, dec.dutiesDone, dec.updates, dec.summary], [2, 1, 1, '1 strategy, 1 email and 1 task done'], 'an update late on Nov 30 in New York counts in November');
  const nov = months[1];
  assert.deepEqual([nov.frozen, nov.updates, nov.summary, nov.note], [true, 4, '1 setup and 2 reports', 'A busy month']);
  assert.equal(nov.gallery[0].imageUrl, 'https://fake.supabase.test/storage/v1/object/sign/portfolio/x?token=t');
  assert.equal(nov.gallery[0].groupLabel, 'Systems & setup');
});

test('the team adds, publishes, hides and removes pieces; clients are emailed as they chose', async () => {
  const { b, storage } = world();
  // Who may do what.
  assert.equal((await send(`/api/portfolio?companyId=${C.shop}`, { cookie: as('am2') })).status, 404, 'not their account');
  const sup = await send(`/api/portfolio?companyId=${C.shop}`, { cookie: as('sup') });
  assert.equal(sup.status, 200);
  assert.deepEqual([sup.body.canEdit, sup.body.canPublish], [false, false]);
  assert.equal((await post('sup', { op: 'save', companyId: C.shop, kind: 'design', title: 'x', doneOn: '2026-12-01' })).status, 403);
  // Adding.
  assert.match((await post('am', { op: 'save', companyId: C.shop, kind: 'poster', title: 'x', doneOn: '2026-12-01' })).body.error, /kind of work/);
  assert.match((await post('am', { op: 'save', companyId: C.shop, kind: 'design', title: 'x', doneOn: '2026-12-01', linkUrl: 'http://plain.test' })).body.error, /https/);
  const strat = (await post('am', { op: 'save', companyId: C.shop, kind: 'strategy', title: 'Spring strategy', impact: 'One message across email, flyer and store', note: 'Three phases.', doneOn: '2026-12-03', linkUrl: 'https://docs.example.test/spring' })).body.piece;
  assert.deepEqual([strat.status, strat.source, strat.created_by], ['draft', 'manual', P.am]);
  // Uploading a picture: an address to PUT to, then the piece points at the stored file.
  const up = (await post('am', { op: 'upload', companyId: C.shop, name: 'Shop Flyer.PNG', type: 'image/png', size: 2048 })).body;
  assert.match(up.path, new RegExp(`^companies/${C.shop}/[0-9a-f-]{36}-shop-flyer\\.png$`));
  assert.match(up.uploadUrl, /^https:\/\/fake\.supabase\.test\/storage\/v1\/object\/upload\/sign\/portfolio\//);
  assert.equal((await post('am', { op: 'upload', companyId: C.shop, name: 'a.exe', type: 'application/x-msdownload', size: 10 })).status, 400);
  assert.match((await post('am', { op: 'save', companyId: C.shop, kind: 'print', title: 'Flyer', doneOn: '2026-12-04', image: { path: up.path, type: 'image/png' } })).body.error, /didn’t reach storage/);
  storage.stored.set(up.path, { size: 2048, type: 'image/png' });
  assert.match((await post('am', { op: 'save', companyId: C.other, kind: 'print', title: 'Flyer', doneOn: '2026-12-04', image: { path: up.path, type: 'image/png' } })).body.error, /not found|doesn’t belong/i);
  const flyer = (await post('am', { op: 'save', companyId: C.shop, kind: 'print', title: 'Flyer', doneOn: '2026-12-04', image: { path: up.path, type: 'image/png' } })).body.piece;
  assert.equal(flyer.image_path, up.path);
  let tab = (await send(`/api/portfolio?companyId=${C.shop}`, { cookie: as('am') })).body;
  assert.equal(tab.counts.drafts, 2);
  assert.match(tab.drafts.find((d) => d.title === 'Flyer').imageUrl, /object\/sign\/portfolio\//, 'stored pictures go out as signed links');
  assert.deepEqual([tab.clients.total, tab.clients.emailed, tab.clients.weekly], [3, 1, 1]);
  // Publishing emails the client who chose every update, once a day.
  const pub = (await post('am', { op: 'status', companyId: C.shop, ids: [strat.id, flyer.id], status: 'published' })).body;
  assert.deepEqual([pub.changed, pub.emailed], [2, 1]);
  const mail = b.sent.emails.at(-1);
  assert.deepEqual([].concat(mail.to), ['each@shop.test']);
  assert.match(mail.subject, /New in your portfolio: 2 pieces of work for Sample Shop/);
  assert.match(mail.text, /Strategy: Spring strategy/);
  assert.match(mail.text, /#\/portfolio/);
  // The client view, from the team's side.
  const view = (await send(`/api/portfolio?client=${C.shop}`, { cookie: as('am') })).body;
  assert.deepEqual(view.months[0].groups.map((g) => g.label), ['Strategy & planning', 'Creative']);
  assert.equal(view.totals.deliverables, 2);
  // Hide, back to drafts, delete.
  await post('am', { op: 'status', companyId: C.shop, ids: [flyer.id], status: 'hidden' });
  tab = (await send(`/api/portfolio?companyId=${C.shop}`, { cookie: as('am') })).body;
  assert.deepEqual([tab.counts.published, tab.counts.hidden], [1, 1]);
  assert.equal((await post('am', { op: 'delete', companyId: C.shop, id: flyer.id })).status, 200);
  assert.ok(!storage.stored.has(up.path), 'its file goes too');
  b.db['frontrow.portfolio_items'].push(item({ source: 'work', source_ref: 'x', status: 'draft' }));
  assert.match((await post('am', { op: 'delete', companyId: C.shop, id: b.db['frontrow.portfolio_items'].at(-1).id })).body.error, /Hide it instead/);
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'portfolio.published'));
});

test('accounts that need review: account managers send for approval, managers and super admins approve; inactive accounts email nobody', async () => {
  const { b } = world();
  b.db['frontrow.companies'].find((c) => c.id === C.shop).requires_review = true;
  const one = (await post('am', { op: 'save', companyId: C.shop, kind: 'strategy', title: 'Spring strategy', doneOn: '2026-12-03' })).body.piece;
  let tab = (await send(`/api/portfolio?companyId=${C.shop}`, { cookie: as('am') })).body;
  assert.deepEqual([tab.canPublish, tab.canSubmit, tab.canApprove], [false, true, false]);
  assert.match((await post('am', { op: 'status', companyId: C.shop, ids: [one.id], status: 'published' })).body.error, /needs a manager’s approval/);
  assert.equal((await post('am', { op: 'status', companyId: C.shop, ids: [one.id], status: 'in_review' })).status, 200);
  const row = () => b.db['frontrow.portfolio_items'].find((x) => x.id === one.id);
  assert.deepEqual([row().status, row().submitted_by], ['in_review', P.am]);
  assert.ok(b.db['core.notifications'].some((n) => n.person_id === P.mgr && /to approve: Sample Shop/.test(n.title)), 'managers are told');
  tab = (await send(`/api/portfolio?companyId=${C.shop}`, { cookie: as('boss') })).body;
  assert.deepEqual([tab.canPublish, tab.canApprove, tab.counts.waiting, tab.drafts[0].status], [true, true, 1, 'in_review']);
  // A super admin approves: published, and the client is told.
  const r = (await post('boss', { op: 'status', companyId: C.shop, ids: [one.id], status: 'published' })).body;
  assert.deepEqual([row().status, row().published_by, r.emailed], ['published', P.boss, 1]);
  // An account that isn't active: published, but nobody is emailed.
  b.db['frontrow.companies'].find((c) => c.id === C.shop).active = false;
  const two = (await post('mgr', { op: 'save', companyId: C.shop, kind: 'report', title: 'December results', doneOn: '2026-12-20' })).body.piece;
  const sentBefore = b.sent.emails.length;
  assert.equal((await post('mgr', { op: 'status', companyId: C.shop, ids: [two.id], status: 'published' })).body.emailed, 0);
  assert.equal(b.sent.emails.length, sentBefore);
  tab = (await send(`/api/portfolio?companyId=${C.shop}`, { cookie: as('mgr') })).body;
  assert.equal(tab.clients.emailing, false);
});

test('finished Work becomes drafts: the account’s lists and linked items, never a members-only space, never twice', async () => {
  const now = Date.parse('2026-12-21T17:00:00Z');
  const done = (id, list, title, at = '2026-12-18T20:00:00Z') => ({ id, project_id: list, parent_id: null, title, body: '', status: 'complete', status_type: 'closed', closed: true, archived: false, completed_at: at, tags: [], fields: {}, sort: 0, source: 'work', created_at: at, updated_at: at });
  const I = (n) => `99999999-0000-4000-8000-00000000000${n}`;
  const { b } = world({ extra: {
    'core.work_items': [
      done(I(1), L.work, 'Q1 positioning strategy'), done(I(2), L.work, 'Rename a column'), done(I(3), L.secret, 'Board pay review'),
      done(I(4), L.loose, 'Set up the booking automation'), done(I(5), L.loose, 'Unrelated chore'), done(I(6), L.work, 'Old thing', '2026-09-01T12:00:00Z'),
      { ...done(I(7), L.work, 'Still open'), closed: false, completed_at: null }
    ],
    'core.work_links': [{ id: '12121212-0000-4000-8000-000000000001', item_id: I(4), company_id: C.shop, core_task_id: null, other_item_id: null, relation: 'related', created_at: '2026-12-01T00:00:00Z' }]
  } });
  const r = await captureWork({ now });
  assert.deepEqual(r, { found: 3, added: 3 });
  const rows = b.db['frontrow.portfolio_items'];
  assert.deepEqual(rows.map((x) => [x.title, x.kind, x.status, x.done_on]).sort(), [
    ['Q1 positioning strategy', 'strategy', 'draft', '2026-12-18'], ['Rename a column', 'duty', 'draft', '2026-12-18'], ['Set up the booking automation', 'setup', 'draft', '2026-12-18']
  ]);
  assert.ok(!rows.some((x) => x.title === 'Board pay review'), 'members-only spaces never count');
  assert.deepEqual(await captureWork({ now }), { found: 3, added: 0 }, 'never twice');
  // Choosing the lists: members-only spaces aren't offered.
  const tab = (await send(`/api/portfolio?companyId=${C.shop}`, { cookie: as('boss') })).body;
  assert.deepEqual(tab.lists.linked.map((l) => l.name), ['Sample Shop work']);
  assert.ok(!tab.lists.available.some((l) => l.name === 'Board notes'));
  assert.equal((await post('boss', { op: 'lists', companyId: C.shop, lists: [L.secret] })).status, 400);
  assert.deepEqual((await post('boss', { op: 'lists', companyId: C.shop, lists: [L.loose] })).body, { done: true, on: 1, off: 1 });
  assert.equal(b.db['core.work_projects'].find((p) => p.id === L.work).client_company_id, null);
  assert.equal(b.db['core.work_projects'].find((p) => p.id === L.loose).client_company_id, C.shop);
});

test('the assistants’ strategies and reports for a client come in as drafts', async () => {
  const A = 'abababab-0000-4000-8000-000000000001';
  const { b } = world({ extra: {
    'core.agent_files': [
      { id: 501, agent_id: A, client: 'Sample Shop GA', title: '2027 growth strategy', kind: 'strategy', current_version: 1, archived: false, created_at: '2026-12-15T15:00:00Z' },
      { id: 502, agent_id: A, client: 'Sample Shop', title: 'December results', kind: 'report', current_version: 1, archived: false, created_at: '2026-12-20T15:00:00Z' },
      { id: 503, agent_id: A, client: 'Sample Shop', title: 'Scratch notes', kind: 'draft', current_version: 1, archived: false, created_at: '2026-12-20T15:00:00Z' },
      { id: 504, agent_id: A, client: 'Somebody Else', title: 'Their plan', kind: 'playbook', current_version: 1, archived: false, created_at: '2026-12-20T15:00:00Z' }
    ],
    'core.agent_file_versions': [{ id: 1, file_id: 501, version: 1, body: null, storage_path: null, link: 'https://docs.example.test/growth', note: null, created_at: '2026-12-15T15:00:00Z' }]
  } });
  assert.deepEqual(await captureAssistantFiles({}), { found: 2, added: 2 });
  const rows = b.db['frontrow.portfolio_items'];
  assert.deepEqual(rows.map((x) => [x.title, x.kind, x.source, x.link_url, x.done_on]).sort(), [
    ['2027 growth strategy', 'strategy', 'assistant', 'https://docs.example.test/growth', '2026-12-15'], ['December results', 'report', 'assistant', null, '2026-12-20']
  ]);
  assert.deepEqual(await captureAssistantFiles({}), { found: 2, added: 0 });
});

test('a GitHub folder: emails with their pictures inside, files linked by commit, folders left out, never twice', async () => {
  const { b, github } = world();
  const saved = await post('am', { op: 'source', companyId: C.shop, repo: `https://github.com/${REPO}/tree/main/2026`, skip: ['2026/12/other-client'] });
  assert.equal(saved.status, 200);
  const src = saved.body.source;
  assert.deepEqual([src.repo, src.branch, src.path, src.skip], [REPO, 'main', '2026', ['2026/12/other-client']]);
  assert.match((await post('am', { op: 'source', companyId: C.shop, repo: REPO, path: '2026' })).body.error, /already set up/);
  assert.match((await post('am', { op: 'source', companyId: C.shop, repo: 'not a repo' })).body.error, /owner\/repository/);
  const r = await runGithubSource(src, { now: Date.parse('2026-12-21T17:00:00Z') });
  assert.deepEqual([r.files, r.added, r.parts], [6, 6, 2], 'index.html, text, other folders and videos over 20 MB stay out');
  const rows = b.db['frontrow.portfolio_items'];
  const email = rows.find((x) => x.file_type === 'text/html');
  assert.deepEqual([email.title, email.kind, email.done_on], ['Shop January email', 'email', '2026-12-21']);
  assert.equal(email.image_url, `https://cdn.jsdelivr.net/gh/${REPO}@${SHA}/2026/12/jan-product-a.jpg`, 'its first picture is its cover');
  assert.deepEqual(rows.filter((x) => x.part_of === email.id).map((x) => x.title).sort(), ['Jan product a', 'Jan product b']);
  assert.deepEqual(rows.filter((x) => !x.part_of && x.id !== email.id).map((x) => [x.title, x.kind, Boolean(x.image_url), x.file_type]).sort(), [
    ['Logo intro', 'video', false, 'video/mp4'], ['Shop flyer front', 'print', true, null], ['Shop flyer', 'print', false, 'application/pdf']
  ]);
  assert.ok(rows.every((x) => x.status === 'draft' && x.source === 'github'));
  assert.equal(b.db['frontrow.portfolio_sources'][0].last_sha, SHA);
  // Publishing the email publishes its pictures with it.
  await post('am', { op: 'status', companyId: C.shop, ids: [email.id], status: 'published' });
  assert.ok(rows.filter((x) => x.part_of === email.id).every((x) => x.status === 'published'));
  // The email opens cleaned, in the sandbox.
  const page = await send(`/api/portfolio?view=${email.id}`, { cookie: as('am') });
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /sandbox/);
  assert.match(page.body, /January specials/);
  assert.ok(!/<script|onclick|alert\(1\)/i.test(page.body), 'no scripts or handlers');
  assert.equal((await send(`/api/portfolio?view=${email.id}`, { cookie: as('am2') })).status, 404, 'another account’s team can’t open it');
  // Again: nothing new. GitHub busy: jsDelivr answers.
  assert.equal((await runGithubSource(src, {})).added, 0);
  const busy = world({ github: fakeGithub({ files: FILES, busy: true }) });
  const s2 = (await post('am', { op: 'source', companyId: C.shop, repo: REPO, path: '2026', skip: '2026/12/other-client' })).body.source;
  assert.equal((await runGithubSource(s2, {})).added, 6);
  assert.ok(busy.b.db['frontrow.portfolio_items'].find((x) => x.file_type === 'text/html').file_url.includes(`${REPO}@main/`), 'unpinned when only jsDelivr answered');
  // A repository that isn't there: the folder says so.
  const s3 = (await post('am', { op: 'source', companyId: C.shop, repo: 'nobody/nothing' })).body.source;
  assert.match((await runGithubSource(s3, {})).error, /can’t find that repository/);
  assert.match(busy.b.db['frontrow.portfolio_sources'].find((x) => x.id === s3.id).last_error, /can’t find/);
  void github;
});

test('a GitHub folder with copies: one piece each, flyers stay pieces with the email’s preview as cover, names keep their capitals', async () => {
  const cdnOf = (p) => `https://cdn.jsdelivr.net/gh/${REPO}@main/${p.split('/').map(encodeURIComponent).join('/')}`;
  const mail = `<html><body><img src="${cdnOf('2027/01/shop-github-images/jan27-shop-logo.png')}"><img src="${cdnOf('2027/01/shop-github-images/jan27-hat.jpg')}">`
    + `<a href="${cdnOf('2027/01/shop-ga-january-2027-in-store-specials-flyer.pdf')}"><img src="${cdnOf('2027/01/shop-github-images/jan27-flyer-preview.jpg')}"></a></body></html>`;
  const files = [
    { path: '2026/12/Shop GA January 2027 In-Store Specials email.html', hash: 'e1', text: mail },
    { path: '2027/01/Shop GA January 2027 In-Store Specials email.html', hash: 'e1', text: mail },
    { path: '2027/01/shop-github-images/jan27-shop-logo.png', hash: 'l1', size: 500 }, { path: '2027/01/shop-logo.png', hash: 'l1', size: 500 },
    { path: '2027/01/shop-github-images/jan27-hat.jpg', hash: 'h1', size: 3000 }, { path: '2027/01/jan27-hat.jpg', hash: 'h1', size: 3000 },
    { path: '2027/01/shop-github-images/jan27-flyer-preview.jpg', hash: 'p1', size: 2000 },
    { path: '2027/01/shop-ga-january-2027-in-store-specials-flyer.pdf', hash: 'f1' },
    { path: '2026/12/shop-logo.png', hash: 'w1' }, { path: '2026/12/shop-logo.webp', hash: 'w1' }
  ];
  const { b } = world({ github: fakeGithub({ files }) });
  const src = (await post('am', { op: 'source', companyId: C.shop, repo: REPO })).body.source;
  const r = await runGithubSource(src, { now: Date.parse('2026-12-21T17:00:00Z') });
  assert.deepEqual([r.files, r.added, r.parts, r.copies], [10, 6, 3, 4]);
  const rows = b.db['frontrow.portfolio_items'];
  const at = (x) => x.source_ref.split(':')[1];
  const email = rows.find((x) => x.kind === 'email');
  assert.equal(at(email), '2027/01/Shop GA January 2027 In-Store Specials email.html', 'the copy in the newest month folder');
  assert.equal(email.image_url, `https://cdn.jsdelivr.net/gh/${REPO}@${SHA}/2027/01/shop-github-images/jan27-flyer-preview.jpg`, 'the preview, not the logo, is its cover');
  assert.deepEqual(rows.filter((x) => x.part_of === email.id).map(at).sort(), ['2027/01/shop-github-images/jan27-flyer-preview.jpg', '2027/01/shop-github-images/jan27-hat.jpg', '2027/01/shop-github-images/jan27-shop-logo.png'], 'the copies the email shows');
  const flyer = rows.find((x) => x.file_type === 'application/pdf');
  assert.deepEqual([flyer.part_of || null, flyer.kind, flyer.title, flyer.image_url.endsWith('/jan27-flyer-preview.jpg'), flyer.done_on], [null, 'print', 'Shop GA January 2027 In-Store Specials flyer', true, '2026-12-21']);
  assert.deepEqual(rows.filter((x) => !x.part_of && x.kind === 'design').map((x) => [at(x), x.title]), [['2026/12/shop-logo.png', 'Shop logo']]);
  assert.ok(rows.every((x) => x.done_on === '2026-12-21'), 'nothing dated in January yet');
  // A new copy of something already in, and nothing new: still nothing to add.
  files.push({ path: '2027/02/jan27-hat.jpg', hash: 'h1', size: 3000 });
  assert.deepEqual([(await runGithubSource(src, {})).added, rows.length], [0, 6]);
});

/* GitHub with several repositories, private ones too, and repository creation, for sample-owner. */
function fakeGithubHost(repos = {}) {
  const made = [];
  const readmes = new Map();
  const authed = (init) => Boolean(init && init.headers && init.headers.Authorization);
  const handle = async (href, init = {}) => {
    if (!href.startsWith('https://api.github.com/')) return undefined;
    const u = new URL(href);
    const method = (init.method || 'GET').toUpperCase();
    if (u.pathname === '/user') return authed(init) ? Response.json({ login: 'sample-owner' }) : new Response('{}', { status: 401 });
    if (u.pathname === '/user/repos' && method === 'POST') {
      const b = JSON.parse(init.body);
      const full = `sample-owner/${b.name}`;
      if (repos[full]) return new Response('{}', { status: 422 });
      repos[full] = { private: b.private, description: b.description, files: [] };
      made.push(b);
      return Response.json({ full_name: full, default_branch: 'main', private: b.private }, { status: 201 });
    }
    const m = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(u.pathname);
    const r = m && repos[m[1]];
    if (!r || (r.private && !authed(init))) return new Response('{}', { status: 404 });
    const rest = m[2] || '';
    if (!rest) return Response.json({ full_name: m[1], private: Boolean(r.private), description: r.description || '', default_branch: 'main' });
    if (rest === '/contents/README.md' && method === 'PUT') { readmes.set(m[1], Buffer.from(JSON.parse(init.body).content, 'base64').toString('utf8')); return Response.json({}, { status: 201 }); }
    if (rest === '/commits/main') return r.files.length ? Response.json({ sha: SHA }) : new Response('{}', { status: 409 });
    if (rest === `/git/trees/${SHA}`) return Response.json({ tree: r.files.map((f) => ({ type: 'blob', path: f.path, size: f.size || 1000, sha: f.hash || null })) });
    if (rest.startsWith('/contents/')) {
      const path = decodeURIComponent(rest.slice('/contents/'.length));
      const f = r.files.find((x) => x.path === path);
      return f ? new Response(f.text || `bytes of ${path}`, { status: 200 }) : new Response('{}', { status: 404 });
    }
    return new Response('{}', { status: 404 });
  };
  return { repos, made, readmes, handle: async (href, init) => (href.startsWith('https://cdn.jsdelivr.net/gh/') ? cdnFor(repos, href) : handle(href, init)) };
}
function cdnFor(repos, href) {
  const [repo, rest] = href.slice('https://cdn.jsdelivr.net/gh/'.length).split('@');
  const r = repos[repo];
  if (!r || r.private) return new Response('nope', { status: 404 });
  const path = decodeURIComponent(rest.split('/').slice(1).join('/'));
  const f = r.files.find((x) => x.path === path);
  return f ? new Response(f.text || 'binary', { status: 200 }) : new Response('nope', { status: 404 });
}

test('a folder inside a month is one project with its pictures; a video’s poster is its cover', async () => {
  const files = [
    { path: '2026/12/brand-kit/brand-card-front.jpg', size: 2000 }, { path: '2026/12/brand-kit/brand-mockup-set.jpg', size: 5000 },
    { path: '2026/12/brand-kit/brand-logo.png', size: 300 }, { path: '2026/12/brand-kit/logo-intro.mp4', size: 3_000_000 },
    { path: '2026/12/brand-kit/logo-intro-poster.jpg', size: 900 }, { path: '2026/12/loose-photo.jpg' }, { path: '2026/12/one-pic/only.jpg' }
  ];
  const host = fakeGithubHost({ [REPO]: { private: false, files } });
  const { b } = world({ github: host });
  const src = (await post('am', { op: 'source', companyId: C.shop, repo: REPO })).body.source;
  const r = await runGithubSource(src, { now: Date.parse('2026-12-21T17:00:00Z') });
  assert.deepEqual([r.files, r.added, r.parts], [7, 8, 4]);
  const rows = b.db['frontrow.portfolio_items'];
  const at = (x) => x.source_ref.split(':')[1];
  const project = rows.find((x) => at(x) === '2026/12/brand-kit/');
  assert.deepEqual([project.title, project.kind, project.image_url.endsWith('/brand-mockup-set.jpg'), project.file_url], ['Brand kit', 'design', true, null], 'the mockup is the cover');
  assert.deepEqual(rows.filter((x) => x.part_of === project.id).map(at).sort(), ['2026/12/brand-kit/brand-card-front.jpg', '2026/12/brand-kit/brand-logo.png', '2026/12/brand-kit/brand-mockup-set.jpg']);
  const video = rows.find((x) => x.file_type === 'video/mp4');
  assert.ok(video.image_url.endsWith('/logo-intro-poster.jpg'), 'the poster is the video’s cover');
  assert.deepEqual(rows.filter((x) => x.part_of === video.id).map(at), ['2026/12/brand-kit/logo-intro-poster.jpg']);
  assert.deepEqual(rows.filter((x) => !x.part_of && x.id !== project.id && x.id !== video.id).map(at).sort(), ['2026/12/loose-photo.jpg', '2026/12/one-pic/only.jpg'], 'one picture in a folder is just a piece');
  // A picture added to the folder later goes inside the project, as published as it is.
  await post('am', { op: 'status', companyId: C.shop, ids: [project.id], status: 'published' });
  files.push({ path: '2026/12/brand-kit/brand-card-back.jpg' });
  const again = await runGithubSource(src, {});
  assert.deepEqual([again.added, again.parts], [1, 1]);
  const back = rows.find((x) => at(x) === '2026/12/brand-kit/brand-card-back.jpg');
  assert.deepEqual([back.part_of, back.status], [project.id, 'published']);
});

test('each account’s own private repository: made once, its files copied into Storage, its email’s pictures shown from the copies', async () => {
  const host = fakeGithubHost({ 'sample-owner/client-other-co': { private: true, description: 'Someone else’s', files: [] } });
  const { b, storage } = world({ github: host });
  delete process.env.GITHUB_REPOS_TOKEN;
  assert.equal((await post('am', { op: 'repo', companyId: C.shop })).status, 403, 'managers and super admins only');
  const none = await post('mgr', { op: 'repo', companyId: C.shop });
  assert.equal(none.status, 409);
  assert.match(none.body.error, /GITHUB_REPOS_TOKEN/);
  assert.deepEqual(await ensureRepos({}), { skipped: 'GITHUB_REPOS_TOKEN is not set.' });
  assert.equal(repoNameFor('Chef Rhi’s Neighborhood Food Kitchen'), 'client-chef-rhis-neighborhood-food-kitchen');
  process.env.GITHUB_REPOS_TOKEN = 'ghp-sample';
  try {
    assert.equal((await send(`/api/portfolio?companyId=${C.shop}`, { cookie: as('mgr') })).body.repos.canCreate, true);
    assert.equal((await send(`/api/portfolio?companyId=${C.shop}`, { cookie: as('am') })).body.repos.canCreate, false, 'account managers don’t create repositories');
    // The daily job: one for each active account without one of ours, even one that brings its own; a name someone else has is skipped.
    b.db['frontrow.portfolio_sources'].push({ id: 'eeeeeeee-0000-4000-8000-0000000000e1', company_id: C.auto, kind: 'github', repo: 'their-own/media', branch: 'main', path: '', skip: [], private: false, managed: false, created_at: new Date().toISOString() });
    const made = await ensureRepos({ now: Date.parse('2026-12-21T17:00:00Z') });
    assert.deepEqual([made.created, made.errors], [3, 0]);
    assert.deepEqual(host.made.map((m) => [m.name, m.private]).sort(), [['client-auto-co', true], ['client-other-co-2', true], ['client-sample-shop', true]]);
    assert.match(host.readmes.get('sample-owner/client-sample-shop'), /# Sample Shop: work and media[\s\S]*2026\/12\//);
    const sources = b.db['frontrow.portfolio_sources'];
    assert.ok(sources.filter((x) => x.repo !== 'their-own/media').every((x) => x.private && x.managed && x.branch === 'main'));
    assert.equal(sources.filter((x) => x.company_id === C.auto).length, 2, 'its own and ours');
    assert.deepEqual((await ensureRepos({})).created, 0, 'never twice');
    assert.equal((await post('mgr', { op: 'repo', companyId: C.shop })).status, 409, 'it has one');
    // Files land in it; the first run copies what fits, the next the rest.
    const repo = host.repos['sample-owner/client-sample-shop'];
    repo.files.push(
      { path: '2026/12/Shop December email.html', text: '<html><body><img src="images/hero.jpg"><img src="images/item.jpg"><p>December</p></body></html>' },
      { path: '2026/12/images/hero.jpg', size: 4000 }, { path: '2026/12/images/item.jpg', size: 3000 },
      { path: '2026/12/menu.pdf' }, { path: '2026/12/photo.jpg' }
    );
    const src = sources.find((x) => x.repo === 'sample-owner/client-sample-shop');
    const first = await runGithubSource(src, { now: Date.parse('2026-12-21T17:00:00Z'), budget: { files: 3, bytes: 10_000_000 } });
    assert.deepEqual([first.added, first.parts, first.copied, first.later], [3, 2, 3, 2]);
    const rows = b.db['frontrow.portfolio_items'];
    const email = rows.find((x) => x.file_type === 'text/html');
    assert.match(email.file_path, new RegExp(`^companies/${C.shop}/[0-9a-f-]{36}-shop-december-email\\.html$`));
    assert.match(email.image_path, /-hero\.jpg$/, 'the hero is the cover');
    assert.ok(rows.every((x) => !x.image_url && !x.file_url), 'nothing links to the private repository');
    assert.equal(storage.stored.size, 3);
    const second = await runGithubSource(src, { now: Date.parse('2026-12-21T17:00:00Z'), budget: { files: 3, bytes: 10_000_000 } });
    assert.deepEqual([second.added, second.later], [2, 0]);
    assert.ok(rows.find((x) => x.file_type === 'application/pdf').file_path.endsWith('-menu.pdf'));
    // The email opens with its pictures from the copies.
    const page = await send(`/api/portfolio?view=${email.id}`, { cookie: as('am') });
    assert.equal(page.status, 200);
    assert.match(page.body, /https:\/\/fake\.supabase\.test\/storage\/v1\/object\/sign\/portfolio\/companies\/[^"]+-hero\.jpg\?token=t/);
    assert.ok(!/src="images\//.test(page.body));
  } finally { delete process.env.GITHUB_REPOS_TOKEN; }
});

test('needs a visual: a Work task on the creative assistant’s desk, done when the picture comes', async () => {
  const IRIS = 'aaaaaaaa-0000-4000-8000-0000000000a1';
  const DESK = 'ffffffff-0000-4000-8000-0000000000d1';
  const { b, storage } = world({ extra: {
    'core.work_projects': [
      { id: L.work, space_id: S.open, name: 'Sample Shop work', kind: 'tasks', statuses: [], fields: [], sort: 0, archived: false, client_company_id: C.shop },
      { id: DESK, space_id: S.open, name: 'Staff · Iris (creative)', kind: 'tasks', statuses: [], fields: [], sort: 2, archived: false, client_company_id: null }
    ],
    'core.agents': [{ id: 'dddddddd-0000-4000-8000-000000000001', code: 'creative', name: 'Iris', team: 'digital', status: 'active', person_id: IRIS }],
    'core.office_places': [{ key: 'home:creative', project_id: DESK }]
  } });
  b.db['core.people'].push({ id: IRIS, email: 'iris@mkc.test', full_name: 'Iris', active: true });
  const add = async (title) => (await post('am', { op: 'save', companyId: C.shop, kind: 'strategy', title, impact: 'One plan for the year', doneOn: '2026-12-15' })).body.piece;
  const plan = await add('2027 growth strategy');
  const r = await post('am', { op: 'visual', companyId: C.shop, id: plan.id, on: true });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.to, r.body.list], ['Iris', 'Staff · Iris (creative)']);
  const task = b.db['core.work_items'].find((x) => x.id === r.body.item);
  assert.deepEqual([task.project_id, task.title, task.status, task.closed, task.tags], [DESK, 'Visual for Sample Shop: 2027 growth strategy', 'to do', false, ['portfolio', 'visual']]);
  assert.match(task.body, /One plan for the year[\s\S]*#\/clients\/cccccccc-0000-4000-8000-000000000001\/portfolio/);
  assert.deepEqual(b.db['core.work_assignees'].filter((a) => a.item_id === task.id).map((a) => a.person_id), [IRIS]);
  assert.equal((await post('am', { op: 'visual', companyId: C.shop, id: plan.id, on: true })).body.already, true, 'asked once');
  assert.equal(b.db['core.work_items'].length, 1);
  const tab = (await send(`/api/portfolio?companyId=${C.shop}`, { cookie: as('am') })).body;
  assert.equal(tab.drafts.find((x) => x.id === plan.id).needsVisual, true);
  // The picture arrives: the ask is answered and the task done.
  const up = (await post('am', { op: 'upload', companyId: C.shop, name: 'plan.png', type: 'image/png', size: 2048 })).body;
  storage.stored.set(up.path, { size: 2048, type: 'image/png' });
  assert.equal((await post('am', { op: 'save', companyId: C.shop, id: plan.id, image: { path: up.path, type: 'image/png' } })).status, 200);
  const row = b.db['frontrow.portfolio_items'].find((x) => x.id === plan.id);
  assert.deepEqual([row.needs_visual, Boolean(row.image_path)], [false, true]);
  assert.deepEqual([task.status, task.closed, Boolean(task.completed_at)], ['done', true, true]);
  // Taken back: the task is archived.
  const audit = await add('Q1 audit');
  const r2 = await post('am', { op: 'visual', companyId: C.shop, id: audit.id, on: true });
  await post('am', { op: 'visual', companyId: C.shop, id: audit.id, on: false });
  assert.equal(b.db['core.work_items'].find((x) => x.id === r2.body.item).archived, true);
  assert.deepEqual([b.db['frontrow.portfolio_items'].find((x) => x.id === audit.id).needs_visual, b.db['frontrow.portfolio_items'].find((x) => x.id === audit.id).visual_item_id], [false, null]);
  assert.equal((await post('sup', { op: 'visual', companyId: C.shop, id: audit.id, on: true })).status, 403, 'advisors look, they don’t ask');
  // No desk in the office: it says so.
  b.db['core.office_places'].length = 0;
  const none = await post('am', { op: 'visual', companyId: C.shop, id: audit.id, on: true });
  assert.equal(none.status, 409);
  assert.match(none.body.error, /Office/);
});

test('a visual saved in the account’s repository goes onto the piece that asked for it', async () => {
  const IRIS = 'aaaaaaaa-0000-4000-8000-0000000000a1';
  const DESK = 'ffffffff-0000-4000-8000-0000000000d1';
  const host = fakeGithubHost({ [REPO]: { private: false, files: [{ path: '2026/12/photo.jpg' }] } });
  const { b } = world({ github: host, extra: {
    'core.work_projects': [{ id: DESK, space_id: S.open, name: 'Staff · Iris (creative)', kind: 'tasks', statuses: [], fields: [], sort: 2, archived: false, client_company_id: null }],
    'core.agents': [{ id: 'dddddddd-0000-4000-8000-000000000001', code: 'creative', name: 'Iris', team: 'digital', status: 'active', person_id: IRIS }],
    'core.office_places': [{ key: 'home:creative', project_id: DESK }]
  } });
  b.db['core.people'].push({ id: IRIS, email: 'iris@mkc.test', full_name: 'Iris', active: true });
  b.db['frontrow.portfolio_sources'].push({ id: 'eeeeeeee-0000-4000-8000-0000000000e2', company_id: C.shop, kind: 'github', repo: REPO, branch: 'main', path: '', skip: [], private: false, managed: true, created_at: new Date().toISOString() });
  const src = b.db['frontrow.portfolio_sources'][b.db['frontrow.portfolio_sources'].length - 1];
  await runGithubSource(src, { now: Date.parse('2026-12-21T17:00:00Z') });
  const plan = (await post('am', { op: 'save', companyId: C.shop, kind: 'strategy', title: '2027 Growth Strategy', doneOn: '2026-12-15' })).body.piece;
  const asked = (await post('am', { op: 'visual', companyId: C.shop, id: plan.id, on: true })).body;
  const task = b.db['core.work_items'].find((x) => x.id === asked.item);
  const name = visualFileName(plan);
  assert.equal(name, `2027-growth-strategy-visual-${plan.id.slice(0, 8)}`);
  assert.ok(task.body.includes(`repository (${REPO}) as visuals/${name}.png`), 'the task says where to save it');
  // Iris saves it in the repository; a picture named for no piece is just a piece.
  host.repos[REPO].files.push({ path: `visuals/${name}.png` }, { path: 'visuals/old-visual-deadbeef.png' });
  const r = await runGithubSource(src, { now: Date.parse('2026-12-22T17:00:00Z') });
  assert.deepEqual([r.visuals, r.added], [1, 1]);
  const row = b.db['frontrow.portfolio_items'].find((x) => x.id === plan.id);
  assert.deepEqual([row.image_url, row.needs_visual, row.visual_ref], [`https://cdn.jsdelivr.net/gh/${REPO}@${SHA}/visuals/${name}.png`, false, `${REPO}:visuals/${name}.png`]);
  assert.deepEqual([task.status, task.closed], ['done', true]);
  assert.ok(b.db['frontrow.portfolio_items'].some((x) => x.source_ref === `${REPO}:visuals/old-visual-deadbeef.png`));
  const again = await runGithubSource(src, {});
  assert.deepEqual([again.added, again.visuals || 0], [0, 0], 'never twice');
});

test('Mondays: auto-publishing accounts publish and email; the others’ teams are reminded', async () => {
  const { b } = world({ extra: {
    'frontrow.portfolio_items': [
      item({ company_id: C.auto, status: 'draft', title: 'Auto piece', done_on: '2026-12-18', published_at: null }),
      item({ company_id: C.auto, status: 'draft', title: 'Next month', done_on: '2027-01-01', published_at: null }),
      item({ company_id: C.shop, status: 'draft', title: 'Waiting 1', published_at: null }), item({ company_id: C.shop, status: 'draft', title: 'Waiting 2', published_at: null })
    ]
  } });
  const now = Date.parse('2026-12-21T17:00:00Z');
  const r = await weeklyPass({ now });
  assert.deepEqual([r.published, r.accounts, r.reminded], [1, 1, 2], 'Avery (on both) and Sam are told about Sample Shop');
  const rows = b.db['frontrow.portfolio_items'];
  assert.equal(rows.find((x) => x.title === 'Auto piece').status, 'published');
  assert.equal(rows.find((x) => x.title === 'Next month').status, 'draft', 'not before its day');
  assert.ok(b.sent.emails.some((m) => [].concat(m.to).includes('each@shop.test') && /Auto Co/.test(m.subject)));
  const reminder = b.sent.emails.find((m) => [].concat(m.to).includes('am@mkc.test'));
  assert.match(reminder.subject, /Portfolio pieces to publish: 2/);
  assert.match(reminder.text, /Sample Shop: 2 pieces/);
  assert.ok(b.db['core.notifications'].some((n) => n.person_id === P.am && n.kind === 'work' && n.url === `/#/clients/${C.shop}/portfolio`));
});

test('the monthly recap: counted through the first week, then frozen; updates counted by New York day', async () => {
  const { b } = world({ extra: {
    'frontrow.portfolio_items': [
      item({ kind: 'strategy', done_on: '2026-11-03' }), item({ kind: 'design', done_on: '2026-11-20' }), item({ kind: 'duty', done_on: '2026-11-21' }),
      item({ kind: 'design', done_on: '2026-11-22', status: 'draft' }), item({ kind: 'design', done_on: '2026-12-01' })
    ],
    'frontrow.updates': [
      { id: '13131313-0000-4000-8000-000000000001', company_id: C.shop, type: 'update', title: 'u1', status: 'published', published_at: '2026-12-01T03:00:00Z' },
      { id: '13131313-0000-4000-8000-000000000002', company_id: C.shop, type: 'update', title: 'u2', status: 'published', published_at: '2026-11-10T15:00:00Z' }
    ]
  } });
  await recapPass({ now: Date.parse('2026-12-03T17:00:00Z') });
  let [rec] = b.db['frontrow.portfolio_recaps'];
  assert.deepEqual([rec.month, rec.counts, rec.items, rec.duties, rec.updates, rec.frozen_at ?? null], ['2026-11-01', { strategy: 1, design: 1, duty: 1 }, 2, 1, 2, null]);
  b.db['frontrow.portfolio_items'].push(item({ kind: 'report', done_on: '2026-11-30' }));
  await recapPass({ now: Date.parse('2026-12-08T17:00:00Z') });
  [rec] = b.db['frontrow.portfolio_recaps'];
  assert.deepEqual([rec.items, Boolean(rec.frozen_at)], [3, true], 'late publishing in the first week still counts; then it’s final');
  b.db['frontrow.portfolio_items'].push(item({ kind: 'report', done_on: '2026-11-29' }));
  await recapPass({ now: Date.parse('2026-12-09T17:00:00Z') });
  assert.equal(b.db['frontrow.portfolio_recaps'][0].items, 3, 'frozen stays frozen');
});

test('every account gets a Frontrow page; the weekly summary mentions new portfolio work', async () => {
  const lists = { 'core.lists': [{ id: '14141414-0000-4000-8000-000000000001', clickup_list_id: '901', name: 'Accounts', kind: 'crm_accounts', active: true }] };
  const t = (id, name, fields) => ({ id: crypto.randomUUID(), list_id: '14141414-0000-4000-8000-000000000001', clickup_id: id, name, gone: false, archived: false, custom_fields: fields });
  const { b } = world({ extra: { ...lists, 'core.tasks': [
    t('acc1', 'Sample Shop', []),
    t('acc7', 'New Prospect', [{ id: 'f1', name: 'Account Status', type: 'drop_down', value: 'Pre-Deal' }]),
    t('acc8', 'Branch Co', [{ id: 'f2', name: 'Branch', type: 'labels', value: ['MCO'] }, { id: 'f1', name: 'Account Status', type: 'drop_down', value: 'Active' }])
  ] } });
  assert.deepEqual(await ensureCompanies({}), { accounts: 3, added: 2 });
  const co = (id) => b.db['frontrow.companies'].find((c) => c.clickup_account_id === id);
  assert.deepEqual([co('acc7').organization_id, co('acc7').active, co('acc7').name], [ORG_IDS.mkc, false, 'New Prospect'], 'no Branch: under MKC, not active yet, but it has a page');
  assert.deepEqual([co('acc8').organization_id, co('acc8').active], [ORG_IDS.mco, true]);
  assert.deepEqual(await ensureCompanies({}), { accounts: 3, added: 0 });
  // The weekly summary.
  b.db['frontrow.portfolio_items'].push(item({ published_at: new Date().toISOString() }), item({ published_at: new Date().toISOString() }));
  const r = await sendDigests({ now: Date.now() });
  assert.equal(r.emails, 1);
  const mail = b.sent.emails.find((m) => [].concat(m.to).includes('week@shop.test'));
  assert.match(mail.text, /New in your portfolio: 2 pieces of work/);
});

test('the client portfolio reader: only published, only this account', async () => {
  world({ extra: { 'frontrow.portfolio_items': [item({ title: 'Seen' }), item({ title: 'Draft', status: 'draft' }), item({ title: 'Hidden', status: 'hidden' }), item({ title: 'Theirs', company_id: C.other })] } });
  const out = await clientPortfolio(C.shop);
  assert.deepEqual(out.months.flatMap((m) => m.gallery.map((i) => i.title)), ['Seen']);
  assert.deepEqual((await clientPortfolio('nope')).months, []);
  void iso;
});
