/* Project statements for the team (lib/statements.js, api/statements.js, sql/047) against the
 * fake PostgREST. All data, prices included, is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, install, call, seedOrganizations, ORG_IDS } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { readCents, readRows, hasStatements, staffStatements, dealProjects, dealCompanies } = await import('../lib/statements.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001', am: 'aaaaaaaa-0000-4000-8000-000000000002', am2: 'aaaaaaaa-0000-4000-8000-000000000003', sup: 'aaaaaaaa-0000-4000-8000-000000000004', mgr: 'aaaaaaaa-0000-4000-8000-000000000005' };
const C = { shop: 'cccccccc-0000-4000-8000-000000000001', other: 'cccccccc-0000-4000-8000-000000000002' };
const L = { pipe: 'ffffffff-0000-4000-8000-000000000001', leads: 'ffffffff-0000-4000-8000-000000000002' };
const D = { won: 'dddddddd-0000-4000-8000-000000000001', open: 'dddddddd-0000-4000-8000-000000000002', lead: 'dddddddd-0000-4000-8000-000000000003' };
const deal = (id, n, name, status, fields, list_id = L.pipe) => ({ id, clickup_id: `deal${n}`, list_id, name, status, custom_fields: fields, gone: false, trashed_at: null });

function world() {
  const b = fakeBackend({
    sqlPath: SQL,
    seed: {
      ...seedOrganizations(),
      'core.people': [['boss', 'Bea Boss'], ['am', 'Avery Account'], ['am2', 'Andy Elsewhere'], ['sup', 'Sam Supervisor'], ['mgr', 'Morgan Manager']].map(([w, full_name]) => ({ id: P[w], email: `${w}@mkc.test`, full_name, active: true })),
      'core.tool_access': [['am', 'account_manager'], ['am2', 'account_manager'], ['sup', 'supervisor'], ['mgr', 'manager']].map(([w, role]) => ({ person_id: P[w], tool: 'frontrow', role })),
      'core.sessions': Object.keys(P).map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: future() })),
      'frontrow.companies': [
        { id: C.shop, name: 'Sample Shop', organization_id: ORG_IDS.jtg, branch_id: null, active: true, branding: {}, source: 'clickup', clickup_account_id: 'acc1', statements_on: false },
        { id: C.other, name: 'Other Co', organization_id: ORG_IDS.mco, branch_id: null, active: true, branding: {}, source: 'manual', statements_on: false }
      ],
      'frontrow.staff_company_assignments': [{ person_id: P.am, company_id: C.shop, is_primary: true, source: 'manual' }, { person_id: P.sup, company_id: C.shop, is_primary: false, source: 'manual' }, { person_id: P.am2, company_id: C.other, is_primary: true, source: 'manual' }],
      'frontrow.staff_org_assignments': [{ person_id: P.mgr, organization_id: ORG_IDS.jtg }],
      'core.lists': [{ id: L.pipe, clickup_id: 'l1', name: 'Pipeline', kind: 'crm_pipeline', active: true }, { id: L.leads, clickup_id: 'l2', name: 'Leads', kind: 'crm_leads', active: true }],
      'core.tasks': [
        deal(D.won, 1, 'Sample Shop: website', 'closed / won', [{ name: 'Opportunity', type: 'currency', value: '3000' }, { name: 'Deposit Amount', type: 'currency', value: '1000' }, { name: 'Close Date', type: 'date', value: String(Date.UTC(2026, 10, 2, 15)) }]),
        deal(D.open, 2, 'Another deal', 'proposal sent', [{ name: 'Opportunity', type: 'currency', value: '500' }]),
        deal(D.lead, 3, 'A lead', 'nurturing', [], L.leads)
      ],
      'core.task_links': [{ from_task_id: D.won, to_clickup_id: 'acc1', field_name: 'Associated Account' }],
      'frontrow.portfolio_items': [['Flyer', 'published', '2026-12-10'], ['Email', 'draft', '2026-12-12'], ['Old logo', 'hidden', '2026-01-02']].map(([title, status, done_on], n) => ({ id: `99999999-0000-4000-8000-00000000000${n}`, company_id: C.shop, kind: 'design', title, impact: 'Did a thing', done_on, status, part_of: null, sort: 0 }))
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', SITE_URL: 'https://manager.test', FRONTROW_URL: 'https://portal.test' });
  return b;
}
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const send = async (path, opts) => { const r = await call((await import('../api/statements.js')).default, path, opts); return { status: r.status, body: await r.json() }; };
const post = (who, body) => send('/api/statements', { method: 'POST', cookie: as(who), body: { companyId: C.shop, ...body } });
const read = async (who, q = '', companyId = C.shop) => send(`/api/statements?companyId=${companyId}${q}`, { cookie: as(who) });
const ok = async (who, body) => { const r = await post(who, body); assert.equal(r.status, 200, JSON.stringify([body.op, r.body])); return r.body; };
const no = async (who, body, status, like) => { const r = await post(who, body); assert.equal(r.status, status, JSON.stringify([body.op, r.body])); if (like) assert.match(r.body.error, like); };
const start = async (type, over = {}) => (await ok('mgr', { op: 'project', name: 'Project', type, ...over })).project.id;

test('who may do what: the team adds, managers handle money and sharing, nobody reaches another account', async () => {
  world();
  assert.equal((await send(`/api/statements?companyId=${C.shop}`, {})).status, 401);
  assert.equal((await read('am2')).status, 404, 'not on their accounts');
  for (const who of ['am', 'sup']) {
    await no(who, { op: 'switch', on: true }, 403);
    await no(who, { op: 'project', name: 'X', type: 'courtesy' }, 403);
  }
  const p = await start('as_you_go');
  await no('sup', { op: 'item', projectId: p, title: 'X', doneOn: '2026-12-01' }, 403);
  const { item } = await ok('am', { op: 'item', projectId: p, title: 'Home page', doneOn: '2026-12-01' });
  assert.deepEqual([item.status, item.billing], ['draft', 'unpriced']);
  await no('am', { op: 'item', projectId: p, id: item.id, billing: 'agreed', amount: '100', agreedOn: '2026-12-01' }, 403, /managers/);
  await no('am', { op: 'item-status', projectId: p, ids: [item.id], status: 'published' }, 403);
  await ok('am', { op: 'item-status', projectId: p, ids: [item.id], status: 'in_review' });
  for (const body of [{ op: 'charge', kind: 'extra', label: 'x', amount: 1 }, { op: 'charge-state', ids: [item.id], to: 'publish' }, { op: 'item-billing', ids: [item.id], billing: 'paid' }, { op: 'project-state', to: 'share' }]) await no('am', { projectId: p, ...body }, 403);
  await ok('mgr', { op: 'item-status', projectId: p, ids: [item.id], status: 'published' });
  await no('am', { op: 'item', projectId: p, id: item.id, title: 'Changed' }, 403, /already see/);
  await no('am', { op: 'item-status', projectId: p, ids: [item.id], status: 'draft' }, 403);
  // A project of one account can't be reached through another.
  await no('am2', { op: 'item', companyId: C.other, projectId: p, title: 'X', doneOn: '2026-12-01' }, 404);
  assert.equal((await read('am2', `&preview=${p}`, C.other)).status, 404);
  await no('mgr', { op: 'nope' }, 400);
  await no('mgr', { op: 'constructor' }, 400);
});

test('a lump sum from its deal brings the deposit and the rest in as drafts to check', async () => {
  const b = world();
  const r = await ok('mgr', { op: 'project', name: 'Website', type: 'lump_sum', dealId: D.won, fromDeal: true });
  assert.equal(r.lines, 2);
  const d = (await read('mgr')).body, p = d.projects[0];
  assert.deepEqual(p.charges.map((c) => [c.kind, c.amount, c.agreedOn, c.status]), [['deposit', 100000, '2026-11-02', 'draft'], ['final', 200000, '2026-11-02', 'draft']]);
  assert.equal(p.totals.agreed, 0, 'drafts count for nothing');
  assert.deepEqual(p.heads, [], 'the lines match the deal');
  assert.equal(p.deal.name, 'Sample Shop: website');
  assert.equal(d.deals[0].mine, true, 'the account’s own deals first');
  assert.ok(!d.deals.some((x) => x.id === D.lead), 'only Pipeline deals');
  await no('mgr', { op: 'project', name: 'X', type: 'lump_sum', dealId: D.lead }, 404);
  // The amounts then drift from the deal: the team is told.
  await ok('mgr', { op: 'charge', projectId: p.id, kind: 'milestone', label: 'More', amount: '10', agreedOn: '2026-12-01' });
  assert.match((await read('mgr')).body.projects[0].heads.join(), /\$3,010\.00.*\$3,000\.00/);
  // Account managers see the project and never the deal.
  const am = (await read('am')).body;
  assert.equal(am.projects[0].deal, null);
  assert.deepEqual(am.deals, []);
  assert.ok(!JSON.stringify(am).includes('Sample Shop: website'));
  assert.equal(b.db['frontrow.statement_projects'][0].deal_id, D.won);
});

test('what the client has seen stays true', async () => {
  world();
  const p = await start('lump_sum');
  const { charge } = await ok('mgr', { op: 'charge', projectId: p, kind: 'price', label: 'Project price', amount: '$1,200' });
  assert.equal(charge.amount, 120000);
  await no('mgr', { op: 'charge-state', projectId: p, ids: [charge.id], to: 'publish' }, 409, /agreed/);
  await no('mgr', { op: 'charge-state', projectId: p, ids: [charge.id], to: 'billed' }, 409, /Publish/);
  await ok('mgr', { op: 'charge', projectId: p, id: charge.id, agreedOn: '2026-12-01' });
  await ok('mgr', { op: 'charge-state', projectId: p, ids: [charge.id], to: 'publish' });
  await no('mgr', { op: 'charge', projectId: p, id: charge.id, amount: '1500' }, 409, /credit if it was too high/);
  await ok('mgr', { op: 'charge', projectId: p, id: charge.id, note: 'Half now' });
  await ok('mgr', { op: 'charge-state', projectId: p, ids: [charge.id], to: 'billed', on: '2026-12-02', invoiceRef: 'S-1', invoiceUrl: 'https://pay.example/1' });
  await no('mgr', { op: 'charge-state', projectId: p, ids: [charge.id], to: 'draft' }, 409);
  await no('mgr', { op: 'charge-state', projectId: p, ids: [charge.id], to: 'delete' }, 409);
  await ok('mgr', { op: 'charge-state', projectId: p, ids: [charge.id], to: 'paid', on: '2026-12-05' });
  // Included work, once shown, is never charged for, even after it is taken back.
  const { item } = await ok('mgr', { op: 'item', projectId: p, title: 'Home page', doneOn: '2026-12-03', amount: '400' });
  assert.deepEqual([item.billing, item.amount], ['included', 40000]);
  await ok('mgr', { op: 'item-status', projectId: p, ids: [item.id], status: 'published' });
  const sell = { op: 'item', projectId: p, id: item.id, billing: 'agreed', amount: '400', agreedOn: '2026-12-04' };
  await no('mgr', sell, 409, /can’t be charged/);
  await ok('mgr', { op: 'item-status', projectId: p, ids: [item.id], status: 'draft' });
  await no('mgr', sell, 409, /can’t be charged/);
  // An extra has a price and the day it was agreed, or it isn't an extra.
  const x = { op: 'item', projectId: p, title: 'Extra page', doneOn: '2026-12-04', billing: 'agreed' };
  await no('mgr', x, 400, /price/);
  await no('mgr', { ...x, amount: '250' }, 400, /agreed/);
  const extra = (await ok('mgr', { ...x, amount: '250', agreedOn: '2026-12-03' })).item;
  await ok('mgr', { op: 'item-status', projectId: p, ids: [extra.id], status: 'published' });
  await no('mgr', { op: 'item', projectId: p, id: extra.id, billing: 'agreed', amount: '300', agreedOn: '2026-12-03' }, 409);
  await ok('mgr', { op: 'item-billing', projectId: p, ids: [extra.id], billing: 'billed' });
  await no('mgr', { op: 'item-status', projectId: p, ids: [extra.id], status: 'hidden' }, 409);
  // Work taken out of scope comes off as a credit.
  const credit = (await ok('mgr', { op: 'charge', projectId: p, kind: 'credit', label: 'Blog taken out', amount: '200', agreedOn: '2026-12-06' })).charge;
  assert.equal(credit.amount, -20000);
  await ok('mgr', { op: 'charge-state', projectId: p, ids: [credit.id], to: 'publish' });
  const t = (await read('mgr')).body.projects[0].totals;
  assert.deepEqual([t.agreed, t.billed, t.paid, t.due, t.toBill], [125000, 145000, 120000, 25000, -20000]);
  // The arrangement is settled; paid work after it is another project.
  await no('mgr', { op: 'project', projectId: p, type: 'courtesy' }, 409, /another project/);
  await no('mgr', { op: 'project-state', projectId: p, to: 'delete' }, 409);
});

test('a price that was shown can’t change by going through drafts, and what was shown is never deleted', async () => {
  const b = world();
  const p = await start('as_you_go');
  const { item } = await ok('mgr', { op: 'item', projectId: p, title: 'Booking page', doneOn: '2026-12-01', billing: 'agreed', amount: '100', agreedOn: '2026-12-01' });
  const { charge } = await ok('mgr', { op: 'charge', projectId: p, kind: 'extra', label: 'Rush', amount: '50', agreedOn: '2026-12-01' });
  // Never published: change it, or delete it, freely.
  await ok('mgr', { op: 'item', projectId: p, id: item.id, billing: 'agreed', amount: '120', agreedOn: '2026-12-01' });
  await ok('mgr', { op: 'charge', projectId: p, id: charge.id, amount: '60' });
  for (const [op, to] of [['item-status', { status: 'published' }], ['charge-state', { to: 'publish' }]]) await ok('mgr', { op, projectId: p, ids: [op === 'item-status' ? item.id : charge.id], ...to });
  const row = (t) => b.db[`frontrow.${t}`][0];
  const firstShown = row('statement_charges').published_at;
  for (const status of ['draft', 'in_review', 'hidden', 'draft']) {
    await ok('mgr', { op: 'item-status', projectId: p, ids: [item.id], status });
    assert.ok(row('statement_items').published_at, `${status} keeps the day it was shown`);
    await no('mgr', { op: 'item', projectId: p, id: item.id, billing: 'agreed', amount: '999', agreedOn: '2026-12-01' }, 409, /credit if it was too high/);
    await no('mgr', { op: 'item', projectId: p, id: item.id, billing: 'unpriced' }, 409);
    await no('mgr', { op: 'item-delete', projectId: p, ids: [item.id] }, 409, /stays on record/);
  }
  await ok('mgr', { op: 'charge-state', projectId: p, ids: [charge.id], to: 'draft' });
  assert.equal(row('statement_charges').published_at, firstShown);
  await no('mgr', { op: 'charge', projectId: p, id: charge.id, amount: '999' }, 409, /credit if it was too high/);
  await no('mgr', { op: 'charge', projectId: p, id: charge.id, kind: 'milestone' }, 409);
  await no('mgr', { op: 'charge-state', projectId: p, ids: [charge.id], to: 'delete' }, 409, /stays on record/);
  await no('mgr', { op: 'project-state', projectId: p, to: 'delete' }, 409, /never had anything published/);
  const d = (await read('mgr')).body.projects[0];
  assert.deepEqual([Boolean(d.items[0].publishedAt), Boolean(d.charges[0].publishedAt), d.typeLocked, d.totals.agreed], [true, true, true, 0]);
  // The words can still be fixed, and it goes back up with the same amount.
  await ok('mgr', { op: 'item', projectId: p, id: item.id, title: 'Booking page and form' });
  await ok('mgr', { op: 'item-status', projectId: p, ids: [item.id], status: 'published' });
  await ok('mgr', { op: 'charge-state', projectId: p, ids: [charge.id], to: 'publish' });
  assert.deepEqual([row('statement_items').amount_cents, row('statement_charges').amount_cents], [12000, 6000]);
  // A wrong amount is corrected in the open.
  const { charge: credit } = await ok('mgr', { op: 'charge', projectId: p, kind: 'credit', label: 'Correction: booking page', amount: '20', agreedOn: '2026-12-02' });
  await ok('mgr', { op: 'charge-state', projectId: p, ids: [credit.id], to: 'publish' });
  assert.equal((await read('mgr')).body.projects[0].totals.agreed, 16000);
});

test('courtesy projects never charge; monthly ones take each month once', async () => {
  world();
  const c = await start('courtesy');
  await no('mgr', { op: 'charge', projectId: c, kind: 'extra', label: 'x', amount: 1 }, 409, /another project/);
  await no('mgr', { op: 'item', projectId: c, title: 'x', doneOn: '2026-12-01', billing: 'agreed', amount: 1, agreedOn: '2026-12-01' }, 409);
  assert.equal((await ok('mgr', { op: 'paste', projectId: c, text: 'Dec 9 2026 | Website | Home page | Design and copy | 450\nDec 11, 2026 | Website | Contact form\n\nTraining call' })).added, 3);
  const items = (await read('mgr')).body.projects[0].items;
  assert.deepEqual(items.filter((i) => i.section).map((i) => [i.title, i.doneOn, i.billing, i.amount]), [['Contact form', '2026-12-11', 'courtesy', null], ['Home page', '2026-12-09', 'courtesy', 45000]]);
  await no('am', { op: 'paste', projectId: c, text: 'a | b | c | 9' }, 403);
  const m = await start('monthly');
  const month = { op: 'charge', projectId: m, kind: 'monthly', label: 'January', month: '2027-01', amount: 500, agreedOn: '2026-12-20' };
  assert.equal((await ok('mgr', month)).charge.month, '2027-01-01');
  await no('mgr', month, 409, /already/);
  await no('mgr', { ...month, month: '2027-13' }, 400);
  const y = await start('as_you_go');
  await no('mgr', { ...month, projectId: y }, 400);
  await no('mgr', { op: 'paste', projectId: y, text: 'a | b | c | 9' }, 400, /courtesy projects only/);
});

test('sharing, the switch, the client view and closing', async () => {
  world();
  const p = await start('lump_sum');
  assert.equal(await hasStatements(C.shop), true);
  assert.equal(await hasStatements(C.other), false);
  const a = (await ok('am', { op: 'item', projectId: p, title: 'Shown', doneOn: '2026-12-01' })).item;
  await ok('am', { op: 'item', projectId: p, title: 'Not yet', doneOn: '2026-12-02' });
  await ok('mgr', { op: 'item-status', projectId: p, ids: [a.id], status: 'published' });
  assert.deepEqual((await read('am', `&preview=${p}`)).body.items.map((i) => i.title), ['Shown']);
  await ok('mgr', { op: 'switch', on: true });
  await ok('mgr', { op: 'project-state', projectId: p, to: 'share' });
  let d = (await read('mgr')).body;
  assert.deepEqual([d.company.on, d.projects[0].published], [true, true]);
  assert.match(d.projects[0].link, new RegExp(`#/statement/${p}$`));
  await ok('mgr', { op: 'project-state', projectId: p, to: 'close', on: '2026-12-20' });
  await ok('mgr', { op: 'project-state', projectId: p, to: 'unshare' });
  d = (await read('mgr')).body;
  assert.deepEqual([d.projects[0].closedOn, d.projects[0].published], ['2026-12-20', false]);
  const empty = await start('courtesy');
  await ok('mgr', { op: 'project-state', projectId: empty, to: 'delete' });
  assert.equal((await read('mgr')).body.projects.length, 1);
});

test('portfolio pieces come in once, as drafts', async () => {
  world();
  const p = await start('courtesy');
  const { pieces } = (await read('am', `&pieces=${p}`)).body;
  assert.deepEqual(pieces.map((x) => x.title), ['Email', 'Flyer'], 'hidden ones stay out');
  assert.equal((await ok('am', { op: 'pieces', projectId: p, ids: pieces.map((x) => x.id) })).added, 2);
  assert.deepEqual((await read('am', `&pieces=${p}`)).body.pieces, []);
  await no('am', { op: 'pieces', projectId: p, ids: pieces.map((x) => x.id) }, 400);
  assert.ok((await read('am')).body.projects[0].items.every((i) => i.status === 'draft'));
});

test('a deal’s page shows the project it became, and which account it could start one for', async () => {
  world();
  const id = await start('lump_sum', { dealId: D.won, fromDeal: true });
  const r = await dealProjects(D.won);
  assert.deepEqual(r.projects.map((p) => [p.id, p.company, p.totals.agreed]), [[id, 'Sample Shop', 0]]);
  assert.deepEqual((await dealProjects(D.open)).projects, []);
  assert.deepEqual(await dealCompanies(['acc1', 'nope']), [{ id: C.shop, name: 'Sample Shop' }]);
  assert.deepEqual(await dealCompanies([]), []);
});

test('an assistant’s draft shows who proposed it; its note is for managers, and none of it reaches the client', async () => {
  const b = world();
  const id = await start('as_you_go');
  b.db['core.agents'] = [{ id: 'eeeeeeee-0000-4000-8000-000000000001', code: 'dev', name: 'Ada' }];
  await ok('am', { op: 'item', projectId: id, title: 'Booking page', doneOn: '2026-12-01' });
  Object.assign(b.db['frontrow.statement_items'][0], { drafted_by: 'dev', team_note: 'Agreed at 450 on the deal', source_ref: 'sample@1' });
  const item = async (who) => (await read(who)).body.projects[0].items[0];
  assert.deepEqual([(await item('mgr')).draftedBy, (await item('mgr')).teamNote], ['Ada', 'Agreed at 450 on the deal']);
  assert.deepEqual([(await item('am')).draftedBy, (await item('am')).teamNote], ['Ada', '']);
  assert.equal((await item('mgr')).amount, null, 'a note is never a price');
  await ok('mgr', { op: 'item-status', projectId: id, ids: [(await item('mgr')).id], status: 'published' });
  const seen = JSON.stringify((await read('mgr', `&preview=${id}`)).body);
  assert.match(seen, /Booking page/);
  assert.doesNotMatch(seen, /450|Ada|sample@1|team_note|drafted/);
});

test('typed amounts and pasted lines', () => {
  assert.deepEqual(['1,250.50', '$40', 0.1, '', null].map((v) => readCents(v)), [125050, 4000, 10, null, null]);
  assert.equal(readCents('19.99', { negative: true }), -1999);
  for (const v of ['0', 'free', '1.234', '1e5', '12abc']) assert.throws(() => readCents(v), (e) => e.status === 400, v);
  assert.deepEqual(readRows('2026-12-09\tWeb\tHome\tCopy', { day: 'x' })[0], { done_on: '2026-12-09', section: 'Web', title: 'Home', detail: 'Copy', amount_cents: null });
  assert.throws(() => readRows('  \n', { day: 'x' }));
  assert.throws(() => readRows('a | b | c | d | e', { day: 'x' }));
});

test('before migration 047 the tab says so and nothing else breaks', async () => {
  world();
  const real = globalThis.fetch;
  globalThis.fetch = async (href, init) => (/statement/.test(`${href} ${(init && init.body) || ''}`) ? new Response(JSON.stringify({ code: '42703', message: 'column companies.statements_on does not exist' }), { status: 400 }) : real(href, init));
  assert.equal((await read('mgr')).body.ready, false);
  await no('mgr', { op: 'switch', on: true }, 409, /047/);
  assert.equal(await hasStatements(C.shop), false);
  assert.deepEqual(await dealProjects(D.won), { ready: false, projects: [] });
});
