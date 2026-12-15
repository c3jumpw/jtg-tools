// MKC Core: linking Sales records (lib/sales-link.js), as the CRM's relationship fields link them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, fakeClickUp, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { runMirror } = await import('../lib/mirror.js');
const { forgetReady } = await import('../lib/outbox.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001' };
const post = (body) => ({ method: 'POST', cookie: '__Host-frontrow_mgr_sid=boss-token', body });
const L = { leads: '901710477809', contacts: '901710477009', pipeline: '901710326878' };
const ST = {
  [L.leads]: [{ id: 'sl1', status: 'nurturing', type: 'open' }],
  [L.contacts]: [{ id: 'sc1', status: 'listed', type: 'open' }],
  [L.pipeline]: [{ id: 'sp1', status: 'opportunity', type: 'open' }]
};
const FIELD_DEFS = {
  [L.pipeline]: [{ id: 'f-main', name: 'Main Contact', type: 'list_relationship', type_config: { subcategory_id: L.contacts } }],
  [L.contacts]: [{ id: 'f-email', name: 'Primary Contact Email', type: 'email' }],
  [L.leads]: [{ id: 'f-email', name: 'Primary Contact Email', type: 'email' }]
};

function world() {
  const crm = (id, name) => ({ id, name, statuses: ST[id], folder: { id: 'f-crm', name: 'Sales Pipeline Mgmt' }, space: { id: 's-crm', name: 'CRM & Operations' } });
  const task = (id, name, list) => ({ id, name, list: { id: list }, status: { ...ST[list][0] }, date_updated: String(Date.now() - 864e5), _comments: [], custom_fields: [] });
  const clickup = fakeClickUp({
    lists: [crm(L.leads, 'Leads'), crm(L.contacts, 'Contacts'), crm(L.pipeline, 'Pipeline')],
    fieldDefs: FIELD_DEFS,
    tasks: [task('contact1', 'Dana Ortiz', L.contacts), task('deal1', 'Brightside retainer', L.pipeline), task('lead1', 'Robin Vale', L.leads)]
  });
  const b = fakeBackend({
    sqlPath: SQL, clickup,
    seed: {
      'core.people': [{ id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true }],
      'core.sessions': [{ token_hash: sha('boss-token'), email: 'boss@mkc.test', person_id: P.boss, expires_at: future() }]
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: 'pk_test', SITE_URL: 'https://manager.test', GEMINI_API_KEY: '', CORE_CLICKUP_PACE_MS: '0' });
  forgetReady();
  return { b, clickup };
}
const sales = async () => (await import('../api/sales.js')).default;
const send = async (path, opts) => { const r = await call(await sales(), path, opts); return { status: r.status, body: await r.json() }; };
const ids = (t, name) => ((t.custom_fields || []).find((f) => f.name === name) || { value: [] }).value.map((v) => String(v && typeof v === 'object' ? v.id : v));

test('Link a Record: a contact and a deal are joined through the deal’s Main Contact, Core first, then ClickUp; logged; both show it', async () => {
  const { b, clickup } = world();
  await runMirror({});
  // Asked from the contact's page: the field is on the deal, so the deal holds the link.
  const res = await send('/api/sales', post({ op: 'link', id: 'contact1', to: 'deal1' }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.field, res.body.on], ['Main Contact', 'deal1']);
  const deal = b.db['core.tasks'].find((t) => t.clickup_id === 'deal1');
  assert.deepEqual(ids(deal, 'Main Contact'), ['contact1']);
  assert.ok(b.db['core.task_links'].some((l) => l.from_task_id === deal.id && l.to_clickup_id === 'contact1' && l.field_name === 'Main Contact'));
  assert.deepEqual(clickup.relations.find((r) => r.taskId === 'deal1').value, { add: ['contact1'], rem: [] }, 'ClickUp takes the difference');
  assert.ok(clickup.comments.some((c) => c.taskId === 'deal1' && /^\[LOG\] Linked Contact: Dana Ortiz \(Main Contact\) — Bea Boss \| /.test(c.text)));
  const contact = await send('/api/sales?view=record&id=contact1', { cookie: '__Host-frontrow_mgr_sid=boss-token' });
  assert.ok(contact.body.related.some((r) => r.id === 'deal1'), 'the contact shows its deal');

  assert.equal((await send('/api/sales', post({ op: 'link', id: 'deal1', to: 'contact1' }))).status, 400, 'already linked');
  assert.equal((await send('/api/sales', post({ op: 'link', id: 'deal1', to: 'deal1' }))).status, 400);
  const none = await send('/api/sales', post({ op: 'link', id: 'lead1', to: 'contact1' }));
  assert.deepEqual([none.status, none.body.error], [400, 'A lead and a contact aren’t linked in the CRM.']);

  const off = await send('/api/sales', post({ op: 'unlink', id: 'contact1', to: 'deal1' }));
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.deepEqual(clickup.relations.at(-1).value, { add: [], rem: ['contact1'] });
  assert.deepEqual(ids(b.db['core.tasks'].find((t) => t.clickup_id === 'deal1'), 'Main Contact'), []);
  assert.ok(!b.db['core.task_links'].some((l) => l.to_clickup_id === 'contact1'));
  assert.equal((await send('/api/sales', post({ op: 'unlink', id: 'contact1', to: 'deal1' }))).status, 400);
  assert.deepEqual(b.db['core.audit_log'].filter((a) => /^sales\.(un)?link$/.test(a.action)).map((a) => a.action), ['sales.link', 'sales.unlink']);
});
