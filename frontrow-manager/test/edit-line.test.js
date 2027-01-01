// What a change to a Sales record says in its activity (lib/edit-line.js). Every record here is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fakeBackend, fakeClickUp, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'k' });
const { describeEdit, isEditLine, changesFor } = await import('../lib/edit-line.js');
const { parseLog, runMirror } = await import('../lib/mirror.js');
const { forgetReady } = await import('../lib/outbox.js');

const NOW = new Date('2027-01-02T15:00:00Z');
const line = (list, one = 'deal') => describeEdit(one, list, NOW).what;
const amount = (from, to, name = 'Opportunity') => ({ name, type: 'currency', from, to });
const date = (from, to, name = 'Next Action Date') => ({ name, type: 'date', from, to });
const f = (name, type = 'short_text') => ({ name, type, from: 'a', to: 'b' });
const PHONE = f('Primary Contact Phone', 'phone'), EMAIL = f('Primary Contact Email', 'email');

test('Amounts, dates and statuses are always spelled out, old to new; the rest is grouped with a count', () => {
  assert.equal(line([date('2027-01-04', '2027-01-08'), amount('$500', '$750')]), 'Opportunity $500 → $750 · Next action Jan 4 → Jan 8');
  assert.equal(line([amount('$500', '$750'), PHONE, EMAIL, f('Location')]), 'Opportunity $500 → $750 · Contact info updated (3 fields)');
  assert.equal(line([PHONE, EMAIL]), 'Contact info updated (phone, email)');
  assert.equal(line([amount('$100', '$200', 'Deposit Amount')]), 'Deposit $100 → $200');
  assert.equal(line([amount('$400', '$300', 'Remaining Balance')]), 'Remaining balance $400 → $300');
  assert.equal(line([date('2027-02-01', '2027-02-09', 'Close Date')]), 'Close date Feb 1 → Feb 9');
  for (const [name, says] of [['Invoice Status', 'Invoice status'], ['Deal Status Label', 'Deal status'], ['Account Status', 'Account status']]) assert.equal(line([{ name, type: 'drop_down', from: 'Sent', to: 'Paid' }]), `${says} Sent → Paid`);
  assert.equal(line([f('Plan', 'labels'), f('Industry', 'drop_down')]), 'Deal info updated (plan, industry)');
  assert.equal(line([f('Plan', 'labels'), f('Next Action', 'drop_down'), PHONE], 'lead'), 'Lead info updated (plan) · Next steps updated (next action) · Contact info updated (phone)');
  assert.equal(line([f('Name'), f('Sub-Branch (JTG)', 'drop_down')], 'contact'), 'Profile updated (name, sub-branch)');
  assert.equal(line([f('Name'), f('Plan'), f('Industry'), f('Branch')]), 'Deal info updated (4 fields)', 'four small edits are counted, not listed');
});

test('An empty value reads “not set”, a cleared one “cleared”; a year shows when it isn’t this one', () => {
  assert.equal(line([amount('', '$750')]), 'Opportunity not set → $750');
  assert.equal(line([amount('$750', '')]), 'Opportunity $750 → cleared');
  assert.equal(line([date('2026-12-28', '2027-01-08')]), 'Next action Dec 28, 2026 → Jan 8, 2027');
  assert.equal(line([date('', '2027-01-08')]), 'Next action not set → Jan 8');
  assert.equal(line([amount('$500', '$500')]), '', 'the same amount isn’t a change');
});

test('At most three are spelled out; the rest is behind “+2 more”, and long text is never repeated', () => {
  const five = [amount('$1', '$2'), amount('$3', '$4', 'Deposit'), amount('$5', '$6', 'Remaining balance'), date('2027-01-04', '2027-01-08'), { name: 'Invoice Status', type: 'drop_down', from: 'Sent', to: 'Paid' }];
  assert.equal(line(five), 'Opportunity $1 → $2 · Deposit $3 → $4 · Remaining balance $5 → $6 · +2 more');
  assert.equal(line([...five.slice(0, 3), PHONE, EMAIL, f('Plan'), { name: 'Details', type: 'details', long: true }]), 'Opportunity $1 → $2 · Deposit $3 → $4 · Remaining balance $5 → $6 · Contact info updated (2 fields) · +2 more');
  const r = describeEdit('deal', [amount('$500', '$750'), { name: 'Details', type: 'details', long: true }, { name: 'Lead Source Notes', type: 'text', from: 'SECRET '.repeat(40), to: 'x' }], NOW);
  assert.equal(r.what, 'Opportunity $500 → $750 · Deal info updated (1 field) · Details edited');
  assert.deepEqual(r.changes, [{ field: 'Opportunity', type: 'currency', from: '$500', to: '$750' }, { field: 'Details', long: true }, { field: 'Lead Source Notes', long: true }]);
});

test('The CRM still reads the line, whatever a choice is called; and it knows these lines from a note', () => {
  const odd = line([{ name: 'Invoice Status', type: 'drop_down', from: 'Sent — by mail | late', to: 'Paid · in full' }, EMAIL]);
  const whole = `[LOG] ${odd} — Ana One | 01/02/2027 | 9:00 AM`;
  assert.deepEqual(parseLog(whole), { what: odd, who: 'Ana One', ai: false, when: '01/02/2027 | 9:00 AM' });
  assert.ok(isEditLine(whole));
  for (const w of ['Profile updated', 'Opportunity $500 → $750 · Next action Jan 4 → Jan 8', 'Contact info updated (phone, email)', 'Status Opportunity → Proposal Sent', 'Details edited', 'Deposit not set → $5 · +2 more']) assert.ok(isEditLine(`[LOG] ${w} — Ana | 01/02/2027 | 9:00 AM`), w);
  for (const w of ['[LOG] Custom Message (Outgoing, text) — Ana | x\n\nOpportunity $5 → $6', '[LOG] Closed/Won — Ana | x', '#call Opportunity $5 → $6 — Ana | x', '[LOG] Linked account: Opportunity → Farm (Deals) — Ana | x', 'Contact info updated (phone)']) assert.ok(!isEditLine(w), w);
});

test('The saved values find their line after ClickUp gives it a new id; two alike go to the nearest', () => {
  const c = (at, body) => ({ body, posted_at: at }), s = (at, l, to) => ({ at, detail: { line: l, changes: [{ field: 'Next Action Date', type: 'date', from: '', to }] } });
  const L1 = '[LOG] Next action not set → Jan 8 — Ana | 01/02/2027 | 9:00 AM', a = c('2027-01-02T14:00:10Z', `${L1}\n`), b = c('2027-01-02T14:00:40Z', L1), old = c('2026-12-01T14:00:00Z', '[LOG] Profile updated — Ana | 12/01/2026 | 9:00 AM');
  const m = changesFor([b, a, old], [s('2027-01-02T14:00:41Z', L1, '2027-01-08'), s('2027-01-02T14:00:09Z', L1, '2027-01-09'), { at: '2026-12-01T14:00:00Z', detail: { changed: ['Opportunity'] } }]);
  assert.deepEqual([m.get(a)[0].to, m.get(b)[0].to, m.get(old)], ['Jan 9, 2027', 'Jan 8, 2027', undefined], 'an older line stays as it was');
  assert.equal(m.get(a)[0].from, 'not set');
});

/* ---------- saving, through the app ---------- */

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const P = { mgr: 'aaaaaaaa-0000-4000-8000-000000000001', am: 'aaaaaaaa-0000-4000-8000-000000000002' };
const LIST = '901710326878', ms = (d) => String(Date.parse(`${d}T09:00:00Z`)), year = new Date().getFullYear();
const INVOICE = { options: [{ id: 'o1', name: 'Not sent', orderindex: 0 }, { id: 'o2', name: 'Paid', orderindex: 1 }] };
const DEFS = [['f-opp', 'Opportunity', 'currency'], ['f-next', 'Next Action Date', 'date'], ['f-email', 'Primary Contact Email', 'email'], ['f-phone', 'Primary Contact Phone', 'phone'], ['f-inv', 'Invoice Status', 'drop_down', INVOICE]].map(([id, name, type, type_config]) => ({ id, name, type, ...(type_config ? { type_config } : {}) }));

async function world() {
  const statuses = [{ status: 'opportunity', type: 'open' }, { status: 'proposal sent', type: 'custom' }, { status: 'closed / won', type: 'closed' }];
  const clickup = fakeClickUp({
    lists: [{ id: LIST, name: 'Pipeline', statuses, folder: { id: 'f-crm', name: 'Sales Pipeline Mgmt' }, space: { id: 's-crm', name: 'CRM & Operations' } }],
    fieldDefs: { [LIST]: DEFS }, listFields: { [LIST]: ['f-next'] }, fields: { 'f-next': 'date' },
    tasks: [{ id: 'deal1', name: 'Garden shop site', list: { id: LIST }, status: { status: 'opportunity', type: 'open' }, date_updated: String(Date.now() - 864e5), _comments: [],
      custom_fields: [{ ...DEFS[0], value: '500' }, { ...DEFS[1], value: ms(`${year}-01-04`) }, { ...DEFS[2], value: 'old@garden.test' }] }]
  });
  const b = fakeBackend({ sqlPath: SQL, clickup, seed: {
    'core.people': [{ id: P.mgr, email: 'mgr@team.test', full_name: 'Morgan Lee', active: true }, { id: P.am, email: 'am@team.test', full_name: 'Avery Stone', active: true }],
    'core.tool_access': [{ person_id: P.mgr, tool: 'frontrow', role: 'manager' }, { person_id: P.am, tool: 'frontrow', role: 'account_manager' }],
    'core.sessions': ['mgr', 'am'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@team.test`, person_id: P[w], expires_at: new Date(Date.now() + 864e5).toISOString() }))
  } });
  install(b, { CLICKUP_API_TOKEN: 'pk_test', SITE_URL: 'https://core.test', GEMINI_API_KEY: '', CORE_CLICKUP_PACE_MS: '0' });
  forgetReady();
  await runMirror({});
  const sales = (await import('../api/sales.js')).default;
  const go = async (path, who, body) => { const r = await call(sales, `/api/sales${path}`, { cookie: `__Host-frontrow_mgr_sid=${who}-token`, ...(body ? { method: 'POST', body } : {}) }); return { status: r.status, body: await r.json() }; };
  return { b, clickup, edit: (fields, more = {}) => go('', 'mgr', { op: 'edit', id: 'deal1', fields, ...more }), post: (body) => go('', 'mgr', { id: 'deal1', ...body }), read: async (who = 'mgr') => go('?view=record&id=deal1', who) };
}
const sent = (w) => w.clickup.comments.map((c) => c.text.split(' — ')[0]);

test('Saving a deal: the short line goes to ClickUp, every old and new value stays in Core, and opens on the record', async () => {
  const w = await world();
  // The Edit window sends every field; only what changed is said. ClickUp keeps amounts as text.
  const all = { 'f-opp': '500', 'f-next': `${year}-01-04`, 'f-email': 'old@garden.test', 'f-phone': null, 'f-inv': null };
  assert.deepEqual((await w.edit(all, { name: 'Garden shop site' })).body.changed, [], 'saving without a change is nothing');
  const r = await w.edit({ ...all, 'f-opp': '750', 'f-next': `${year}-01-08`, 'f-email': 'new@garden.test', 'f-phone': '(404) 555-0144' }, { description: 'PRIVATE WORDS' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(sent(w), ['[LOG] Opportunity $500 → $750 · Next action Jan 4 → Jan 8 · Contact info updated (2 fields) · Details edited']);
  assert.doesNotMatch(JSON.stringify(w.clickup.comments), /garden\.test|555-0144|PRIVATE/, 'no phone, email or long text in the line');
  const want = [['Opportunity', '$500', '$750', undefined], ['Next Action Date', `Jan 4, ${year}`, `Jan 8, ${year}`, undefined], ['Primary Contact Email', 'old@garden.test', 'new@garden.test', undefined], ['Primary Contact Phone', 'not set', '(404) 555-0144', undefined], ['Details', undefined, undefined, true]];
  const open = async () => (await w.read()).body.activity[0].changes.map((c) => [c.field, c.from, c.to, c.long]);
  assert.deepEqual(await open(), want);
  assert.doesNotMatch(JSON.stringify(w.b.db['core.audit_log']), /PRIVATE WORDS/);
  await runMirror({});
  assert.deepEqual(await open(), want, 'also once the line has come back from ClickUp');
  assert.equal((await w.read('am')).status, 403, 'only for people who can open the record');
  await w.edit({ 'f-opp': null, 'f-inv': 'Paid' });
  assert.equal(sent(w)[1], '[LOG] Opportunity $750 → cleared · Invoice status not set → Paid');
});

test('The page’s own status and next action date say old to new too; a date set with a note stays with the note', async () => {
  const w = await world();
  await w.post({ op: 'update', change: 'status', value: 'proposal sent' });
  await w.post({ op: 'update', change: 'next_action', value: `${year}-01-08` });
  await w.post({ op: 'update', change: 'next_action', value: `${year}-01-08` });
  assert.deepEqual(sent(w), ['[LOG] Status Opportunity → Proposal Sent', '[LOG] Next action Jan 4 → Jan 8'], 'the same date again says nothing');
  await w.post({ op: 'note', tag: '#call', text: 'They’ll decide Friday' });
  await w.post({ op: 'update', change: 'next_action', value: `${year}-01-15`, with_note: true });
  assert.equal(sent(w).length, 3, 'one save, one line');
  const [note] = (await w.read()).body.activity;
  assert.deepEqual([note.log, note.changes], [false, [{ field: 'Next Action Date', from: `Jan 8, ${year}`, to: `Jan 15, ${year}` }]]);
});

test('Nothing on the clients’ side reads a record’s activity, and what’s drafted for a client leaves these lines out', () => {
  for (const d of ['lib', 'api']) for (const n of readdirSync(new URL(`../../frontrow/${d}/`, import.meta.url)).filter((x) => x.endsWith('.js'))) assert.doesNotMatch(readFileSync(new URL(`../../frontrow/${d}/${n}`, import.meta.url), 'utf8'), /select\([^)]*(task_comments|audit_log)|sales\.edit/, n);
  for (const n of ['activity', 'messages']) assert.match(readFileSync(new URL(`../lib/${n}.js`, import.meta.url), 'utf8'), /!isEditLine\(c\.(text|body)\)/, n);
});
