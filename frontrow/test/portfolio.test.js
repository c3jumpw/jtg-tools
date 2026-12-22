/* The client's Portfolio page (api/portfolio.js, lib/portfolio-view.js) against the fake PostgREST.
 * All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, install, call, seedOrganizations, ORG_IDS } from './fake-postgrest.js';

const SQL = new URL('../../frontrow-manager/sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const K = { pat: 'bbbbbbbb-0000-4000-8000-000000000001', lou: 'bbbbbbbb-0000-4000-8000-000000000002' };
const C = { mine: 'cccccccc-0000-4000-8000-000000000001', theirs: 'cccccccc-0000-4000-8000-000000000002' };
const I = { email: 'dddddddd-0000-4000-8000-000000000001', draft: 'dddddddd-0000-4000-8000-000000000002', part: 'dddddddd-0000-4000-8000-000000000003', theirs: 'dddddddd-0000-4000-8000-000000000004', plan: 'dddddddd-0000-4000-8000-000000000005' };
const row = (over) => ({ company_id: C.mine, kind: 'design', title: 'Piece', impact: null, note: null, done_on: '2026-12-10', status: 'published', image_path: null, file_path: null, file_type: null, image_url: null, file_url: null, link_url: null, source: 'manual', source_ref: null, part_of: null, work_item_id: null, sort: 0, published_at: '2026-12-11T15:00:00Z', created_at: '2026-12-10T15:00:00Z', ...over });

function world() {
  const b = fakeBackend({
    sqlPath: SQL,
    other: async (href) => {
      if (href.startsWith('https://fake.supabase.test/storage/v1/object/sign/portfolio')) return Response.json([]);
      if (href.startsWith('https://cdn.jsdelivr.net/gh/sample/media@')) return new Response('<html><body><h1>Holiday hours</h1><script>steal()</script><img src="https://cdn.jsdelivr.net/gh/sample/media@1/a.jpg"></body></html>', { status: 200 });
      return undefined;
    },
    seed: {
      ...seedOrganizations(),
      'frontrow.companies': [
        { id: C.mine, name: 'Pat’s Shop', organization_id: ORG_IDS.jtg, branch_id: null, active: true, branding: {}, source: 'manual' },
        { id: C.theirs, name: 'Someone Else', organization_id: ORG_IDS.jtg, branch_id: null, active: true, branding: {}, source: 'manual' }
      ],
      'frontrow.contacts': [{ id: K.pat, email: 'pat@shop.test', full_name: 'Pat Client', active: true }, { id: K.lou, email: 'lou@else.test', full_name: 'Lou Else', active: true }],
      'frontrow.accounts': [{ contact_id: K.pat, status: 'active' }, { contact_id: K.lou, status: 'active' }],
      'frontrow.contact_companies': [{ contact_id: K.pat, company_id: C.mine, role: 'owner', source: 'manual' }, { contact_id: K.lou, company_id: C.theirs, role: 'owner', source: 'manual' }],
      'frontrow.client_sessions': [{ token_hash: sha('pat-sid'), contact_id: K.pat, expires_at: future() }, { token_hash: sha('lou-sid'), contact_id: K.lou, expires_at: future() }],
      'frontrow.portfolio_items': [
        row({ id: I.email, kind: 'email', title: 'Holiday email', impact: 'Told every customer the new hours', file_type: 'text/html', file_url: 'https://cdn.jsdelivr.net/gh/sample/media@1/holiday.html', image_url: 'https://cdn.jsdelivr.net/gh/sample/media@1/a.jpg' }),
        row({ id: I.part, title: 'Product shot', part_of: I.email, image_url: 'https://cdn.jsdelivr.net/gh/sample/media@1/a.jpg' }),
        row({ id: I.plan, kind: 'plan', title: '2027 marketing plan', impact: 'A month-by-month calendar the team can run', done_on: '2026-11-20' }),
        row({ id: I.draft, title: 'Not yet', status: 'draft', published_at: null }),
        row({ id: I.theirs, company_id: C.theirs, title: 'Their flyer' })
      ],
      'frontrow.updates': [{ id: 'eeeeeeee-0000-4000-8000-000000000001', company_id: C.mine, type: 'update', title: 'u', status: 'published', published_at: '2026-12-05T15:00:00Z' }]
    }
  });
  install(b, { SITE_URL: 'https://portal.test' });
  return b;
}
const route = async () => (await import('../api/portfolio.js')).default;
const cookie = (who) => `__Host-frontrow_sid=${who}-sid`;
const get = async (path, who) => { const r = await call(await route(), path, who ? { cookie: cookie(who) } : {}); const text = await r.text(); let body; try { body = JSON.parse(text); } catch { body = text; } return { status: r.status, body, headers: r.headers }; };

test('a client sees their own company’s published work, by month and by kind of value', async () => {
  const b = world();
  assert.equal((await get(`/api/portfolio?companyId=${C.mine}`)).status, 401);
  assert.equal((await get(`/api/portfolio?companyId=${C.theirs}`, 'pat')).status, 404, 'another company’s portfolio');
  const r = await get(`/api/portfolio?companyId=${C.mine}`, 'pat');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.months.map((m) => m.label), ['December 2026', 'November 2026']);
  const dec = r.body.months[0];
  assert.deepEqual(dec.gallery.map((i) => i.title), ['Holiday email'], 'no drafts, no parts on their own, no other company’s work');
  assert.equal(dec.gallery[0].parts.length, 1);
  assert.equal(dec.gallery[0].fileUrl, `/api/portfolio?view=${I.email}`);
  assert.equal(dec.updates, 1);
  assert.deepEqual(r.body.months[1].groups.map((g) => [g.label, g.items[0].impact]), [['Strategy & planning', 'A month-by-month calendar the team can run']]);
  assert.deepEqual(r.body.totals, { deliverables: 2, duties: 0, updates: 1 });
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'portfolio.view'));
});

test('an email piece opens cleaned and sandboxed, for its own client only', async () => {
  world();
  const ok = await get(`/api/portfolio?view=${I.email}`, 'pat');
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-security-policy'), /sandbox/);
  assert.match(ok.body, /Holiday hours/);
  assert.ok(!/<script|steal\(\)/.test(ok.body));
  assert.equal((await get(`/api/portfolio?view=${I.email}`, 'lou')).status, 404, 'someone else’s client');
  assert.equal((await get(`/api/portfolio?view=${I.email}`)).status, 401);
  assert.equal((await get(`/api/portfolio?view=${I.draft}`, 'pat')).status, 404, 'not an email, and a draft');
  assert.equal((await get('/api/portfolio?view=not-an-id', 'pat')).status, 404);
});
