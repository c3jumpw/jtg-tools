// MKC Core: the message offered when a deal, lead, contact or account changes status (lib/status-messages.js, js/status-message.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fakeBackend, fakeClickUp, install, call } from './fake-postgrest.js';
import { closeKind, offerFor, putReason, swapReason, asSentence, REASONS, SUBJECTS, CLOSE_MESSAGES } from '../js/status-message.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { runMirror } = await import('../lib/mirror.js');
const { forgetReady } = await import('../lib/outbox.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
// The drafts exactly as the migration adds them.
const SEED = [...readFileSync(new URL('../sql/063_core_close_messages.sql', import.meta.url), 'utf8').matchAll(/\('(\w+)', 'deal', '([^']+)', '([^']+)',\s*'([^']+)', (\d+)\)/g)]
  .map(([, id, group_name, label, body, sort]) => ({ id, kind: 'deal', group_name, label, body, sort: Number(sort), active: true }));
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001', manager: 'aaaaaaaa-0000-4000-8000-000000000002' };
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const post = (body, who = 'boss') => ({ method: 'POST', cookie: as(who), body });
const L = { leads: '901710477809', contacts: '901710477009', accounts: '901710481777', pipeline: '901710326878' };
const ST = {
  [L.leads]: [{ id: 'sl1', status: 'nurturing', type: 'open' }, { id: 'sl2', status: 'churned/disqualified', type: 'done' }],
  [L.contacts]: [{ id: 'sc1', status: 'listed', type: 'open' }, { id: 'sc2', status: 'archived', type: 'closed' }],
  [L.accounts]: [{ id: 'sa1', status: 'listed', type: 'open' }, { id: 'sa2', status: 'complete', type: 'closed' }],
  [L.pipeline]: [{ id: 'sp1', status: 'opportunity', type: 'open' }, { id: 'sp2', status: 'closed / won', type: 'done' }, { id: 'sp3', status: 'closed / lost', type: 'done' }, { id: 'sp4', status: 'archived', type: 'closed' }]
};
const email = (v) => ({ id: 'f-email', name: 'Primary Contact Email', type: 'email', value: v });

function world() {
  const crm = (id, name) => ({ id, name, statuses: ST[id], folder: { id: 'f-crm', name: 'Sales Pipeline Mgmt' }, space: { id: 's-crm', name: 'CRM & Operations' } });
  const task = (id, name, list, fields = []) => ({ id, name, list: { id: list }, status: { ...ST[list][0] }, date_updated: String(Date.now() - 864e5), _comments: [], custom_fields: fields });
  const clickup = fakeClickUp({
    lists: [crm(L.leads, 'Leads'), crm(L.contacts, 'Contacts'), crm(L.accounts, 'Companies & Accounts'), crm(L.pipeline, 'Pipeline')],
    tasks: [
      task('cont1', 'Robin Vale', L.contacts, [email('robin@vale.test')]),
      task('acct1', 'Vale Garden Co', L.accounts),
      task('deal1', 'Garden site rebuild', L.pipeline, [{ id: 'f-main', name: 'Main Contact', type: 'list_relationship', value: [{ id: 'cont1' }] }]),
      task('deal2', 'Exclusive Hedge Site', L.pipeline)
    ]
  });
  const b = fakeBackend({ sqlPath: SQL, clickup, seed: {
    'core.people': [{ id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true }, { id: P.manager, email: 'mo@mkc.test', full_name: 'Mo Manager', active: true }],
    'core.tool_access': [{ person_id: P.manager, tool: 'frontrow', role: 'manager' }],
    'core.sessions': [['boss', P.boss, 'boss@mkc.test'], ['manager', P.manager, 'mo@mkc.test']].map(([w, id, e]) => ({ token_hash: sha(`${w}-token`), email: e, person_id: id, expires_at: future() })),
    'core.person_profiles': [{ person_id: P.boss, known_as: 'Bea', status: 'active', theme: 'sky', quo_line: '+14045550100' }],
    'core.message_templates': SEED.map((t) => ({ ...t }))
  } });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: 'pk_test', SITE_URL: 'https://manager.test', GEMINI_API_KEY: '', CORE_CLICKUP_PACE_MS: '0', QUO_API_KEY: 'quo-test', CLIENT_FROM_EMAIL: 'MKC Team <team@mkc.test>', RESEND_API_KEY: 're_test' });
  forgetReady();
  return b;
}
const on = async (name, path, opts) => { const r = await call((await import(`../api/${name}.js`)).default, path, opts); return { status: r.status, body: await r.json() }; };
const quiet = (b) => assert.deepEqual([b.sent.texts.length, b.sent.emails.length, (b.db['core.messages'] || []).length], [0, 0, 0], 'nobody was messaged');

test('Close message: won and lost offer one; everything else, a void included, stays quiet until someone chooses', async () => {
  const b = world();
  await runMirror({});
  const list = await on('sales', '/api/sales?view=list&key=pipeline', { cookie: as('boss') });
  assert.deepEqual(list.body.offers, { 'closed / won': 'deal_won_start', 'closed / lost': 'deal_lost' });
  assert.equal(offerFor(list.body.offers, 'Closed / Won'), 'deal_won_start');
  assert.equal(offerFor(list.body.offers, 'archived'), '');
  for (const key of ['leads', 'contacts', 'companies']) assert.deepEqual((await on('sales', `/api/sales?view=list&key=${key}`, { cookie: as('boss') })).body.offers, {});
  assert.deepEqual((await on('sales', '/api/sales?view=record&id=deal1', { cookie: as('boss') })).body.offers, list.body.offers);
  quiet(b);
});

test('Close message: closing or voiding a deal sends nothing by itself; a void is logged and archived', async () => {
  const b = world();
  await runMirror({});
  let r = await on('sales', '/api/sales', post({ op: 'close', id: 'deal1', outcome: 'won', invoice: 'Paid' }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await on('sales', '/api/sales', post({ op: 'close', id: 'deal2', outcome: 'void', reason: 'Small job, never invoiced' }));
  assert.deepEqual([r.status, r.body.status, r.body.outcome], [200, 'archived', 'void'], JSON.stringify(r.body));
  assert.ok(b.db['core.task_comments'].some((c) => /^\[LOG\] Voided — Bea Boss \| /.test(c.body) && /\nReason: Small job, never invoiced$/.test(c.body) && c.is_log));
  quiet(b);
  assert.equal((await on('sales', '/api/sales', post({ op: 'close', id: 'deal2', outcome: 'maybe' }))).status, 400);
});

test('Close message: the draft greets the linked contact, never the deal’s name, and takes a reason', async () => {
  world();
  await runMirror({});
  const one = (await on('messages', '/api/messages?record=deal1', { cookie: as('boss') })).body;
  assert.deepEqual(one.recipients.map((x) => x.to), ['robin@vale.test']);
  const raw = one.templates.find((t) => t.id === 'deal_won_done').text;
  const waived = REASONS.won.find((x) => x.id === 'waived').text;
  assert.equal(putReason(raw, waived), 'Hi Robin, it’s Bea. Your project is finished and closed out on our side. We’ve waived the cost, so there’s nothing for you to pay. Thank you for trusting us with it. If you need anything else, just reply here.');
  assert.equal(putReason(raw, ''), 'Hi Robin, it’s Bea. Your project is finished and closed out on our side. Thank you for trusting us with it. If you need anything else, just reply here.');
  // Nobody linked: a gap to fill in, not "Hi Exclusive".
  const two = (await on('messages', '/api/messages?record=deal2', { cookie: as('boss') })).body;
  assert.match(two.templates.find((t) => t.id === 'deal_lost').text, /^\[First Name\], this is Bea\./);
  const acct = (await on('messages', '/api/messages?record=acct1', { cookie: as('boss') })).body;
  assert.match(acct.templates.find((t) => t.id === 'deal_void').text, /^Hi \[First Name\],/);
});

test('Close message: it goes only on Send, to the address chosen, and is logged on the deal', async () => {
  const b = world();
  await runMirror({});
  const left = await on('messages', '/api/messages', post({ op: 'send', record: 'deal1', channel: 'email', to: 'robin@vale.test', subject: 'x', body: 'Hi Robin. {{closeReason}}' }));
  assert.equal(left.status, 400, 'a field left in never reaches a client');
  quiet(b);
  const sent = await on('messages', '/api/messages', post({ op: 'send', record: 'deal1', channel: 'email', to: 'robin@vale.test', subject: SUBJECTS.deal_won_done, body: 'Hi Robin, all done.', template: 'deal_won_done' }));
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual([b.sent.emails.length, b.sent.emails[0].to, b.sent.emails[0].subject], [1, ['robin@vale.test'], 'Your project is finished']);
  assert.ok(b.db['core.task_comments'].some((c) => /^\[LOG\] Email sent: Deal Won: The Work Is Finished — Bea Boss/.test(c.body)));
  // A number typed for a deal with nobody on it.
  const text = await on('messages', '/api/messages', post({ op: 'send', record: 'deal2', channel: 'text', to: '(470) 555-0142', body: 'Hi Sam, closing this out.' }));
  assert.equal(text.status, 200, JSON.stringify(text.body));
  assert.deepEqual(b.sent.texts.at(-1).body.to, ['+14705550142']);
});

test('Close message: super admins choose each status, for deals, leads, contacts and accounts; others can’t', async () => {
  const b = world();
  await runMirror({});
  const set = (list, status, template, who) => on('messages', '/api/messages', post({ op: 'status-message', list, status, template }, who));
  assert.equal((await set('pipeline', 'archived', 'deal_void', 'manager')).status, 403);
  assert.equal((await set('pipeline', 'no such status', '')).status, 400);
  assert.equal((await set('leads', 'nurturing', 'deal_lost')).status, 400, 'a deal template isn’t offered on a lead');
  assert.equal((await set('tasks', 'to do', 'own')).status, 400);
  for (const [l, s, t] of [['pipeline', 'archived', 'deal_void'], ['pipeline', 'closed / lost', ''], ['leads', 'nurturing', 'own'], ['contacts', 'listed', 'own'], ['companies', 'complete', 'deal_won_done']]) {
    assert.equal((await set(l, s, t)).status, 200, `${l} ${s}`);
  }
  const offers = async (key) => (await on('sales', `/api/sales?view=list&key=${key}`, { cookie: as('boss') })).body.offers;
  assert.deepEqual(await offers('pipeline'), { 'closed / won': 'deal_won_start', archived: 'deal_void' }, 'an empty choice beats the default');
  assert.deepEqual([await offers('leads'), await offers('contacts'), await offers('companies')], [{ nurturing: 'own' }, { listed: 'own' }, { complete: 'deal_won_done' }]);
  const d = (await on('messages', '/api/messages?op=templates', { cookie: as('boss') })).body;
  assert.deepEqual(d.statuses.map((l) => l.key), ['pipeline', 'leads', 'contacts', 'companies']);
  assert.equal(d.statuses[0].statuses.find((s) => s.name === 'closed / lost').template, '');
  assert.ok(d.fields.includes('closeReason'));
  assert.deepEqual((await on('messages', '/api/messages?op=templates', { cookie: as('manager') })).body.statuses, []);
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'message.status'));
  quiet(b);
});

test('Close message: words', () => {
  assert.deepEqual(['closed / won', 'Closed/Lost', 'archived', 'disqualified', 'churned/disqualified', 'negotiation', ''].map(closeKind), ['won', 'lost', 'void', null, null, null, null]);
  // Changing the reason keeps your own edits.
  assert.equal(swapReason('Hi Robin. Old reason. My own line.', 'Old reason.', 'New reason.'), 'Hi Robin. New reason. My own line.');
  assert.equal(swapReason('Hi Robin. Old reason. My own line.', 'Old reason.', ''), 'Hi Robin. My own line.');
  assert.equal(swapReason('Hi Robin, I rewrote this.', 'Old reason.', 'New reason.'), 'Hi Robin, I rewrote this. New reason.');
  assert.equal(swapReason('Mine.', '', ''), 'Mine.');
  assert.equal(putReason('Line one.\n\n{{closeReason}}\n\nLine two.', ''), 'Line one.\n\nLine two.');
  assert.deepEqual(['  it was  on us ', 'Done!', ''].map(asSentence), ['it was on us.', 'Done!', '']);
  assert.equal(SEED.length, 7);
  for (const t of SEED) { assert.ok(SUBJECTS[t.id], `${t.id} has a subject`); assert.doesNotMatch(t.body, /[—–]/); }
  for (const [id] of Object.values(CLOSE_MESSAGES).flat()) assert.match((SEED.find((t) => t.id === id) || {}).body || '', /\{\{closeReason\}\}/, `${id} can carry a reason`);
});
