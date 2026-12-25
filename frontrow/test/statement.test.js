/* The client's Statement page (api/statement.js, api/me.js, lib/statement-view.js, sql/047)
 * against the fake PostgREST. All data, prices included, is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, install, call, seedOrganizations, ORG_IDS } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { totalsOf, companiesWithStatements, statementCompany } = await import('../lib/statement-view.js');

const SQL = new URL('../../frontrow-manager/sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const K = { pat: 'bbbbbbbb-0000-4000-8000-000000000001', lou: 'bbbbbbbb-0000-4000-8000-000000000002', ned: 'bbbbbbbb-0000-4000-8000-000000000003' };
const C = { mine: 'cccccccc-0000-4000-8000-000000000001', theirs: 'cccccccc-0000-4000-8000-000000000002', off: 'cccccccc-0000-4000-8000-000000000003' };
const S = { lump: 'dddddddd-0000-4000-8000-000000000001', draft: 'dddddddd-0000-4000-8000-000000000002', theirs: 'dddddddd-0000-4000-8000-000000000003', off: 'dddddddd-0000-4000-8000-000000000004', done: 'dddddddd-0000-4000-8000-000000000005' };
const DEAL = 'eeeeeeee-0000-4000-8000-000000000001';
const id = () => crypto.randomUUID();
const project = (over) => ({ id: id(), company_id: C.mine, deal_id: null, name: 'Project', intro: null, deal_type: 'lump_sum', started_on: '2026-11-01', closed_on: null, published_at: '2026-11-02T15:00:00Z', published_by: null, created_by: null, created_at: '2026-11-01T15:00:00Z', updated_at: '2026-11-02T15:00:00Z', ...over });
const item = (over) => ({ id: id(), project_id: S.lump, company_id: C.mine, section: '', title: 'Item', detail: null, done_on: '2026-11-10', billing: 'included', amount_cents: null, agreed_on: null, billed_on: null, paid_on: null, invoice_ref: null, invoice_url: null, status: 'published', portfolio_item_id: null, sort: 0, created_by: null, published_at: '2026-11-11T15:00:00Z', created_at: '2026-11-10T15:00:00Z', updated_at: '2026-11-11T15:00:00Z', ...over });
const charge = (over) => ({ id: id(), project_id: S.lump, company_id: C.mine, kind: 'price', label: 'Line', note: null, month: null, amount_cents: 100, agreed_on: '2026-11-01', due_on: null, state: 'agreed', billed_on: null, paid_on: null, invoice_ref: null, invoice_url: null, status: 'published', sort: 0, published_at: '2026-11-02T15:00:00Z', created_at: '2026-11-01T15:00:00Z', updated_at: '2026-11-02T15:00:00Z', ...over });

function world(change = () => {}) {
  const seed = {
    ...seedOrganizations(),
    'frontrow.companies': [[C.mine, 'Pat’s Shop', true], [C.theirs, 'Someone Else', true], [C.off, 'Switched Off Co', false]].map(([cid, name, statements_on]) => ({ id: cid, name, statements_on, organization_id: ORG_IDS.jtg, branch_id: null, active: true, branding: {}, source: 'manual' })),
    'frontrow.contacts': [{ id: K.pat, email: 'pat@shop.test', full_name: 'Pat Client', active: true }, { id: K.lou, email: 'lou@else.test', full_name: 'Lou Else', active: true }, { id: K.ned, email: 'ned@off.test', full_name: 'Ned Off', active: true }],
    'frontrow.accounts': [K.pat, K.lou, K.ned].map((contact_id) => ({ contact_id, status: 'active' })),
    'frontrow.contact_companies': [[K.pat, C.mine], [K.lou, C.theirs], [K.ned, C.off]].map(([contact_id, company_id]) => ({ contact_id, company_id, role: 'owner', source: 'manual' })),
    'frontrow.client_sessions': [['pat', K.pat], ['lou', K.lou], ['ned', K.ned]].map(([w, contact_id]) => ({ token_hash: sha(`${w}-sid`), contact_id, expires_at: future() })),
    'frontrow.statement_projects': [
      project({ id: S.lump, name: 'New website', deal_id: DEAL }),
      project({ id: S.draft, name: 'SECRET not shared yet', published_at: null }),
      project({ id: S.done, name: 'Launch help', deal_type: 'courtesy', closed_on: '2026-10-30', created_at: '2026-10-01T15:00:00Z' }),
      project({ id: S.theirs, company_id: C.theirs, name: 'Their project' }),
      project({ id: S.off, company_id: C.off, name: 'Off project' })
    ],
    'frontrow.statement_items': [
      item({ title: 'Home page', done_on: '2026-11-20', amount_cents: 77701 }), item({ title: 'Contact form' }),
      item({ title: 'Extra page', billing: 'billed', amount_cents: 25000, agreed_on: '2026-11-12', billed_on: '2026-11-15', invoice_ref: 'S-9', invoice_url: 'https://pay.example/s-9' }),
      item({ title: 'Unpriced extra', billing: 'unpriced' }),
      item({ title: 'SECRET draft', status: 'draft' }), item({ title: 'SECRET in review', status: 'in_review' }), item({ title: 'SECRET hidden', status: 'hidden' }),
      item({ project_id: S.done, title: 'Set-up call', billing: 'courtesy', amount_cents: 15000 }), item({ project_id: S.done, title: 'Second call', billing: 'courtesy' }),
      item({ project_id: S.theirs, company_id: C.theirs, title: 'THEIRS item' }), item({ project_id: S.off, company_id: C.off, title: 'OFF item' })
    ],
    'frontrow.statement_charges': [
      charge({ kind: 'deposit', label: 'Deposit', amount_cents: 100000, state: 'paid', billed_on: '2026-11-01', paid_on: '2026-11-03', due_on: '2026-11-05' }),
      charge({ kind: 'final', label: 'Final payment', amount_cents: 200000, due_on: '2026-12-20', invoice_ref: 'NOT-YET' }),
      charge({ kind: 'credit', label: 'Blog taken out', amount_cents: -50000 }),
      charge({ kind: 'extra', label: 'SECRET extra', amount_cents: 999900, status: 'draft', agreed_on: null }),
      charge({ project_id: S.theirs, company_id: C.theirs, label: 'THEIRS price', amount_cents: 1 })
    ]
  };
  change(seed);
  const b = fakeBackend({ sqlPath: SQL, seed });
  install(b, { SITE_URL: 'https://portal.test' });
  return b;
}
const get = async (path, who, file = 'statement') => {
  const r = await call((await import(`../api/${file}.js`)).default, path, who ? { cookie: `__Host-frontrow_sid=${who}-sid` } : {});
  return { status: r.status, body: await r.json() };
};

test('a client opens their own statement: published lines only, with totals that add up', async () => {
  const b = world();
  assert.equal((await get(`/api/statement?id=${S.lump}`)).status, 401);
  const r = await get(`/api/statement?id=${S.lump}`, 'pat');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.items.map((i) => i.title).sort(), ['Contact form', 'Extra page', 'Home page', 'Unpriced extra']);
  assert.equal(r.body.items[0].title, 'Home page', 'latest first');
  assert.deepEqual(r.body.charges.map((c) => c.label), ['Deposit', 'Final payment', 'Blog taken out']);
  const t = r.body.totals;
  assert.deepEqual([t.agreed, t.billed, t.paid, t.due, t.toBill, t.unpriced], [275000, 125000, 100000, 25000, 150000, 1]);
  assert.equal(t.agreed, t.billed + t.toBill);
  assert.equal(t.billed, t.paid + t.due);
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'statement.view' && a.entity_id === S.lump));
});

test('nothing private leaves: drafts, the deal, the team, estimates on included work, an invoice not sent yet', async () => {
  world();
  for (const path of [`/api/statement?id=${S.lump}`, `/api/statement?companyId=${C.mine}`]) {
    const text = JSON.stringify((await get(path, 'pat')).body);
    assert.ok(!/SECRET|THEIRS|OFF item|77701|777\.01|deal_id|dealId|published_by|created_by|portfolio_item/.test(text), path);
    assert.ok(!text.includes(DEAL) && !text.includes('NOT-YET'), path);
  }
  const r = await get(`/api/statement?id=${S.lump}`, 'pat');
  assert.deepEqual(r.body.items.find((i) => i.title === 'Extra page').invoice, { ref: 'S-9', url: 'https://pay.example/s-9' });
  assert.equal(r.body.items.find((i) => i.title === 'Home page').amount, null);
});

test('another company’s, unshared, switched-off and made-up statements all give the same answer', async () => {
  world();
  const made = await get('/api/statement?id=dddddddd-0000-4000-8000-00000000ffff', 'pat');
  assert.equal(made.status, 404);
  for (const [sid, who] of [[S.theirs, 'pat'], [S.draft, 'pat'], [S.off, 'pat'], [S.off, 'ned'], [S.lump, 'lou'], ['not-an-id', 'pat'], [`${S.lump}&company_id=eq.${C.mine}`, 'lou']]) {
    const r = await get(`/api/statement?id=${sid}`, who);
    assert.deepEqual([r.status, r.body], [404, made.body], `${sid} as ${who}`);
  }
  assert.equal((await get(`/api/statement?companyId=${C.theirs}`, 'pat')).status, 404);
  assert.equal((await get(`/api/statement?companyId=${C.mine}`, 'lou')).status, 404);
  assert.deepEqual((await get(`/api/statement?companyId=${C.off}`, 'ned')).body, { statements: [] });
});

test('the list shows open projects first; courtesy work shows its worth and nothing to pay', async () => {
  world();
  const r = await get(`/api/statement?companyId=${C.mine}`, 'pat');
  assert.deepEqual(r.body.statements.map((s) => [s.name, s.open]), [['New website', true], ['Launch help', false]]);
  const c = await get(`/api/statement?id=${S.done}`, 'pat');
  assert.deepEqual([c.body.totals.worth, c.body.totals.credit, c.body.totals.agreed, c.body.totals.due, c.body.totals.priced], [15000, -15000, 0, 0, 1]);
  assert.equal(c.body.project.closedOn, '2026-10-30', 'a closed project stays readable');
});

test('the portal shows the Statement tab only to accounts that have one', async () => {
  world();
  const tab = async (who) => (await get('/api/me', who, 'me')).body.companies.map((c) => c.statement);
  assert.deepEqual([await tab('pat'), await tab('lou'), await tab('ned')], [[true], [true], [false]]);
  world((s) => { s['frontrow.companies'][0].statements_on = false; });
  assert.deepEqual(await tab('pat'), [false]);
});

test('money: only agreed amounts count, credits come off, and an account whose access ended sees nothing', async () => {
  assert.deepEqual(totalsOf([{ billing: 'unpriced', amount_cents: null }, { billing: 'included', amount_cents: 500 }, { billing: 'courtesy', amount_cents: 700 }], []).agreed, 0);
  const t = totalsOf([], [{ state: 'paid', amount_cents: 90000 }, { state: 'paid', amount_cents: -30000 }, { state: 'agreed', amount_cents: 10000 }]);
  assert.deepEqual([t.agreed, t.paid, t.due, t.toBill], [70000, 60000, 0, 10000]);
  world((s) => { s['frontrow.companies'][0].active = false; });
  assert.notEqual((await get(`/api/statement?id=${S.lump}`, 'pat')).status, 200);
});

test('before migration 047 the portal works as it did', async () => {
  const db = { select: async () => { throw Object.assign(new Error('x'), { status: 400, body: 'column companies.statements_on does not exist (42703)' }); } };
  assert.equal((await companiesWithStatements([C.mine], db)).size, 0);
  assert.equal(await statementCompany(S.lump, db), null);
  await assert.rejects(companiesWithStatements([C.mine], { select: async () => { throw Object.assign(new Error('down'), { status: 500, body: 'down' }); } }));
});
