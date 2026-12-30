// MKC Core: Inbox (lib/inbox.js), Capture (lib/capture.js) and Sales in My Work (lib/followups.js),
// the MKC CRM's Activity Inbox, Smart Triage, assistant, Quick Capture and Action Hub, folded into Core.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { fakeBackend, fakeClickUp, install, call } from './fake-postgrest.js';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { runMirror } = await import('../lib/mirror.js');
const { forgetReady } = await import('../lib/outbox.js');
const { verifyQuo } = await import('../lib/inbox.js');

const SQL = new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const future = () => new Date(Date.now() + 86400000).toISOString();
const P = { boss: 'aaaaaaaa-0000-4000-8000-000000000001', mgr: 'aaaaaaaa-0000-4000-8000-000000000002' };
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const L = { leads: '901710477809', contacts: '901710477009', pipeline: '901710326878', tasks: '901714539764' };
const ST = {
  [L.leads]: [{ id: 'sl1', status: 'nurturing', type: 'open' }],
  [L.contacts]: [{ id: 'sc1', status: 'listed', type: 'open' }],
  [L.pipeline]: [{ id: 'sp1', status: 'opportunity', type: 'open' }],
  [L.tasks]: [{ id: 'st1', status: 'to do', type: 'open' }, { id: 'st2', status: 'complete', type: 'closed' }]
};
const FIELD_DEFS = {
  [L.leads]: [{ id: 'f-email', name: 'Primary Contact Email', type: 'email' }, { id: 'f-phone', name: 'Phone', type: 'phone' }, { id: 'f-nad', name: 'Next Action Date', type: 'date' }, { id: 'f-na', name: 'Next Action', type: 'short_text' }],
  [L.contacts]: [{ id: 'f-email', name: 'Primary Contact Email', type: 'email' }, { id: 'f-phone', name: 'Phone', type: 'phone' }],
  [L.tasks]: [{ id: 'f-rel', name: 'Related Contact', type: 'list_relationship', type_config: { subcategory_id: L.leads } }, { id: 'f-rel-id', name: 'Related Lead/Contact ID', type: 'short_text' }]
};
const KEY = `whsec_${randomBytes(24).toString('base64')}`;
const DAY = 864e5;
const MORGAN = { id: 901, username: 'Morgan Lee', email: 'mgr@mkc.test' };

/** What Gemini says, by which prompt it was given. */
let AI = {};
function gemini(href, init) {
  const prompt = JSON.parse(init.body).contents[0].parts[0].text;
  const say = prompt.includes('sort a business phone inbox') ? AI.suggest : prompt.includes('quick notes into changes') ? AI.capture : prompt.includes('Catch a sales team member up') ? AI.recap : null;
  if (!say) return new Response('{}', { status: 500 });
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: typeof say === 'string' ? say : JSON.stringify(say) }] } }] }), { status: 200 });
}

function world() {
  AI = {};
  const crm = (id, name) => ({ id, name, statuses: ST[id], folder: { id: 'f-crm', name: 'Sales Pipeline Mgmt' }, space: { id: 's-crm', name: 'CRM & Operations' } });
  const task = (id, name, list, fields = [], extra = {}) => ({ id, name, list: { id: list }, status: { ...ST[list][0] }, date_updated: String(Date.now() - DAY), _comments: [], custom_fields: fields, ...extra });
  const clickup = fakeClickUp({
    lists: [crm(L.leads, 'Leads'), crm(L.contacts, 'Contacts'), crm(L.pipeline, 'Pipeline'), crm(L.tasks, 'Master CRM Tasks')],
    fieldDefs: FIELD_DEFS,
    tasks: [
      task('lead1', 'Robin Vale', L.leads, [
        { id: 'f-phone', name: 'Phone', type: 'phone', value: '(470) 555-0142' },
        { id: 'f-nad', name: 'Next Action Date', type: 'date', value: String(Date.now() - 2 * DAY) },
        { id: 'f-na', name: 'Next Action', type: 'short_text', value: 'Send the proposal' }
      ], { assignees: [MORGAN] }),
      task('lead2', 'Sam Unassigned', L.leads, [{ id: 'f-nad', name: 'Next Action Date', type: 'date', value: String(Date.now() - DAY) }]),
      task('contact1', 'Dana Ortiz', L.contacts, [{ id: 'f-email', name: 'Primary Contact Email', type: 'email', value: 'dana@brightside.test' }]),
      task('task1', 'Call Robin back', L.tasks, [], { assignees: [MORGAN], due_date: String(Date.now() + DAY) }),
      task('task2', 'Someday task', L.tasks, [], { assignees: [MORGAN], due_date: String(Date.now() + 30 * DAY) })
    ]
  });
  const b = fakeBackend({
    sqlPath: SQL,
    clickup,
    gemini,
    quo: async (href, init) => {
      if (/\/webhooks$/.test(href) && init.method === 'POST') return new Response(JSON.stringify({ data: { id: 'WH1', key: KEY } }), { status: 201 });
      if (/\/webhooks\/WH1$/.test(href)) return new Response(null, { status: 204 });
      if (href.includes('/events/test')) return new Response('{}', { status: 202 });
      if (href.includes('/v1/phone-numbers')) return new Response(JSON.stringify({ data: [{ id: 'PN1', number: '+14045550100', name: 'Main line' }, { id: 'PN2', number: '+14045550101', name: 'Morgan' }] }), { status: 200 });
      return new Response('{"data":{"id":"AC1"}}', { status: 202 });
    },
    seed: {
      'core.people': [{ id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true }, { id: P.mgr, email: 'mgr@mkc.test', full_name: 'Morgan Lee', active: true }],
      'core.tool_access': [{ person_id: P.boss, tool: 'frontrow', role: 'super_admin' }, { person_id: P.mgr, tool: 'frontrow', role: 'manager' }],
      'core.sessions': ['boss', 'mgr'].map((w) => ({ token_hash: sha(`${w}-token`), email: `${w}@mkc.test`, person_id: P[w], expires_at: future() }))
    }
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: 'pk_test', SITE_URL: 'https://manager.test', GEMINI_API_KEY: 'g-test', GEMINI_PAUSED: '', CORE_CLICKUP_PACE_MS: '0', QUO_API_KEY: 'quo-test' });
  forgetReady();
  return { b, clickup };
}

const route = async (name) => (await import(`../api/${name}.js`)).default;
const send = async (name, path, opts) => { const r = await call(await route(name), path, opts); return { status: r.status, body: await r.json() }; };
const post = (who, body) => ({ method: 'POST', cookie: as(who), body });
const get = (who) => ({ cookie: as(who) });

/** A delivery from Quo, signed the Standard Webhooks way. */
function signed(event, { key = KEY, at = Math.floor(Date.now() / 1000) } = {}) {
  const id = `msg_${randomBytes(6).toString('hex')}`;
  const raw = JSON.stringify(event);
  const sig = createHmac('sha256', Buffer.from(key.replace(/^whsec_/, ''), 'base64')).update(`${id}.${at}.${raw}`).digest('base64');
  return { method: 'POST', body: event, headers: { 'webhook-id': id, 'webhook-timestamp': String(at), 'webhook-signature': `v1,${sig}` } };
}
const ev = (type, resource, context = {}) => ({ id: `EV${randomBytes(4).toString('hex')}`, apiVersion: '2026-03-30', createdAt: new Date().toISOString(), type, data: { resource, context } });
const text = (id, from, to, body, phoneNumberId = 'PN1') => ev('message.received', { id, direction: 'incoming', text: body, media: [], status: 'received', createdAt: new Date().toISOString() }, { phoneNumberId, senderIdentifier: from, recipientIdentifiers: [to] });

async function connected() {
  const w = world();
  await runMirror({});
  const c = await send('inbox', '/api/inbox', post('boss', { op: 'connect' }));
  assert.equal(c.status, 200, JSON.stringify(c.body));
  return w;
}

test('Quo signatures: right key and time only', () => {
  const event = { type: 'message.received' };
  const { headers } = signed(event);
  const raw = JSON.stringify(event);
  assert.equal(verifyQuo(raw, headers, KEY), true);
  assert.equal(verifyQuo(`${raw} `, headers, KEY), false, 'body changed');
  assert.equal(verifyQuo(raw, headers, `whsec_${randomBytes(24).toString('base64')}`), false, 'another key');
  const stale = signed(event, { at: Math.floor(Date.now() / 1000) - 900 });
  assert.equal(verifyQuo(raw, stale.headers, KEY), false, 'too old');
  assert.equal(verifyQuo(raw, {}, KEY), false);
});

test('Inbox: a super admin connects Quo; signed texts, calls, summaries and voicemails come in, matched by phone', async () => {
  const { b } = await connected();
  const hook = b.sent.texts.find((t) => /\/webhooks$/.test(t.url));
  assert.equal(hook.body.url, 'https://manager.test/api/quo-webhook');
  assert.deepEqual(hook.body.events, ['message.received', 'message.delivered', 'call.completed', 'call.missed', 'call.summary.completed', 'call.voicemail.completed']);
  assert.deepEqual(b.db['core.inbox_lines'].map((l) => l.number).sort(), ['+14045550100', '+14045550101']);
  assert.equal(b.db['core.inbox_settings'][0].webhook_id, 'WH1');
  assert.equal((await send('inbox', '/api/inbox', post('mgr', { op: 'connect' }))).status, 403, 'super admins only');
  assert.equal((await send('inbox', '/api/inbox?op=settings', get('mgr'))).status, 403);

  const first = text('MSG1', '+14705550142', '+14045550100', 'Hi, can I get a quote?');
  assert.equal((await send('quo-webhook', '/api/quo-webhook', { method: 'POST', body: first })).status, 401, 'unsigned');
  assert.equal((await send('quo-webhook', '/api/quo-webhook', signed(first, { key: `whsec_${randomBytes(24).toString('base64')}` }))).status, 401, 'wrong key');
  let r = await send('quo-webhook', '/api/quo-webhook', signed(first));
  assert.deepEqual([r.status, r.body.stored, r.body.matched], [200, true, true]);
  r = await send('quo-webhook', '/api/quo-webhook', signed(first));
  assert.equal(r.body.duplicate, true, 'Quo retries are ignored');
  r = await send('quo-webhook', '/api/quo-webhook', signed(text('MSG2', '+14705550142', '+19995550000', 'Not ours', 'PNX')));
  assert.equal(r.body.stored, false, 'a number that isn’t one of our lines');

  await send('quo-webhook', '/api/quo-webhook', signed(ev('call.completed', { id: 'AC9', direction: 'incoming', status: 'completed', duration: 185, completedAt: new Date().toISOString() }, { phoneNumberId: 'PN1', participants: { workspace: ['+14045550100'], external: ['+14705550142'] } })));
  await send('quo-webhook', '/api/quo-webhook', signed(ev('call.summary.completed', { callId: 'AC9', summary: ['Robin wants a quote for three sites.'], nextSteps: ['Send the quote by Friday'] })));
  await send('quo-webhook', '/api/quo-webhook', signed(ev('call.voicemail.completed', { id: 'VM1', from: '+14045550177', to: '+14045550100', transcript: 'Hi, this is Sam about payroll.', duration: 40, createdAt: new Date().toISOString() }, { phoneNumberId: 'PN1' })));

  const items = b.db['core.inbox_items'];
  assert.equal(items.length, 3);
  const call = items.find((i) => i.quo_id === 'AC9');
  assert.deepEqual([call.kind, call.clickup_id, call.matched_by, call.body], ['call', 'lead1', 'phone', 'Incoming call · completed · 3 min']);
  assert.equal(call.summary, 'Robin wants a quote for three sites.\nNext steps: Send the quote by Friday');
  const vm = items.find((i) => i.quo_id === 'VM1');
  assert.deepEqual([vm.kind, vm.clickup_id ?? null, vm.state, vm.summary], ['voicemail', null, 'new', 'Voicemail: Hi, this is Sam about payroll.']);
  assert.ok(b.db['core.inbox_settings'][0].last_event_at);

  // A text sent with Message is already on the record, so its copy from Quo isn't offered for logging again.
  b.db['core.messages'] = [{ id: 'dddddddd-0000-4000-8000-000000000001', clickup_id: 'lead1', channel: 'text', to_addr: '+14705550142', from_addr: '+14045550100', body: 'Quote coming Friday.', status: 'sent', sent_at: new Date().toISOString() }];
  const delivered = (id, body) => ev('message.delivered', { id, direction: 'outgoing', text: body, status: 'delivered', createdAt: new Date().toISOString() }, { phoneNumberId: 'PN1', senderIdentifier: '+14045550100', recipientIdentifiers: ['+14705550142'] });
  await send('quo-webhook', '/api/quo-webhook', signed(delivered('MSG7', 'Quote coming Friday.')));
  await send('quo-webhook', '/api/quo-webhook', signed(delivered('MSG8', 'Sent from the Quo app')));
  const [m7, m8] = ['MSG7', 'MSG8'].map((q) => b.db['core.inbox_items'].find((i) => i.quo_id === q));
  assert.deepEqual([m7.direction, m7.state, Boolean(m7.logged_at), Boolean(m8.logged_at)], ['out', 'done', true, false]);
});

test('Inbox: a missed call alerts as missed, an answered one not at all', async () => {
  const { b } = await connected();
  b.db['core.person_profiles'] = [{ person_id: P.mgr, quo_line: '+14045550100' }];
  const people = (from) => ({ phoneNumberId: 'PN1', participants: { workspace: ['+14045550100'], external: [from] } });
  const SAM = '+14045550177';
  const quo = async (type, resource, context = people(SAM)) => {
    const had = (b.db['core.notifications'] || []).length;
    const r = await send('quo-webhook', '/api/quo-webhook', signed(ev(type, resource, context)));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return (b.db['core.notifications'] || []).slice(had).map((n) => [n.title, n.body]);
  };
  const ended = (id, status, duration, extra = {}) => quo('call.completed', { id, direction: 'incoming', status, duration, completedAt: new Date().toISOString(), ...extra });
  const from = (word) => `${word} from (404) 555-0177`;

  // Answered: no alert, and still in the Inbox.
  assert.deepEqual(await ended('A1', 'answered', 142), []);
  assert.deepEqual(await ended('A2', 'completed', 142), []);
  assert.deepEqual(['A1', 'A2'].map((q) => { const i = b.db['core.inbox_items'].find((x) => x.quo_id === q); return [i.body, i.state]; }), [['Incoming call · answered · 2 min', 'new'], ['Incoming call · completed · 2 min', 'new']]);
  // Taken by someone or something else, or not known: a plain call.
  assert.deepEqual(await ended('A3', 'forwarded', 60), [[from('Call'), 'Incoming call · forwarded · 1 min']]);
  assert.deepEqual(await ended('A4', 'ai-handled', 60), [[from('Call'), 'Incoming call · ai-handled · 1 min']]);
  assert.deepEqual(await ended('A5', 'unknown', null), [[from('Call'), 'Incoming call · unknown']], 'not called missed on a guess');

  // Missed: Quo's own event for it, and each way a finished call says so.
  assert.deepEqual(await quo('call.missed', { id: 'M1', createdAt: '2026-12-29T17:00:00.000Z', updatedAt: '2026-12-29T17:00:35.000Z' }), [[from('Missed call'), 'Incoming call · missed']]);
  const m1 = b.db['core.inbox_items'].find((i) => i.quo_id === 'M1');
  assert.deepEqual([m1.kind, m1.direction, m1.line, m1.contact, m1.call_status, m1.state, m1.occurred_at], ['call', 'in', '+14045550100', SAM, 'missed', 'new', '2026-12-29T17:00:00.000Z']);
  assert.deepEqual(await ended('M1', 'unanswered', null), [], 'the same call told twice alerts once');
  for (const s of ['unanswered', 'abandoned', 'failed']) assert.deepEqual((await ended(`M-${s}`, s, null))[0][0], from('Missed call'), s);
  assert.equal((await ended('M5', 'completed', 0))[0][0], from('Missed call'), 'finished with no length: nobody answered');

  // A missed call with a voicemail: the call becomes the voicemail, and says so.
  assert.deepEqual(await quo('call.voicemail.completed', { id: 'VM1', callId: 'M1', from: SAM, to: '+14045550100', transcript: 'It’s Sam about payroll.', duration: 40 }), [[from('Voicemail'), 'It’s Sam about payroll.']]);
  assert.equal(b.db['core.inbox_items'].filter((i) => i.contact === SAM && i.kind === 'voicemail').length, 1);

  // A text is a text, and a call MKC made alerts nobody.
  assert.deepEqual(await quo('message.received', { id: 'T1', direction: 'incoming', text: 'Running late', media: [], createdAt: new Date().toISOString() }, { phoneNumberId: 'PN1', senderIdentifier: SAM, recipientIdentifiers: ['+14045550100'] }), [[from('Text'), 'Running late']]);
  for (const s of ['answered', 'unanswered']) assert.deepEqual(await quo('call.completed', { id: `O-${s}`, direction: 'outgoing', status: s, duration: s === 'answered' ? 90 : null }), [], `outgoing ${s}`);
});

test('Inbox: each person sees their lines and their records; logging, replying, AI and new leads', async () => {
  const { b, clickup } = await connected();
  await send('quo-webhook', '/api/quo-webhook', signed(text('MSG1', '+14705550142', '+14045550100', 'Hi, can I get a quote?')));
  await send('quo-webhook', '/api/quo-webhook', signed(ev('call.completed', { id: 'AC9', direction: 'incoming', status: 'completed', duration: 40 }, { phoneNumberId: 'PN1', participants: { workspace: ['+14045550100'], external: ['+14705550142'] } })));
  await send('quo-webhook', '/api/quo-webhook', signed(ev('call.voicemail.completed', { id: 'VM1', from: '+14045550177', to: '+14045550100', transcript: 'Hi, this is Sam about payroll.' }, { phoneNumberId: 'PN1' })));

  const all = await send('inbox', '/api/inbox', get('boss'));
  assert.equal(all.body.threads.length, 2, 'super admins see every line');
  assert.equal((await send('inbox', '/api/inbox?op=count', get('boss'))).body.new, 3);
  const robin = all.body.threads.find((t) => t.record);
  assert.deepEqual([robin.record.name, robin.new_count, robin.unlogged], ['Robin Vale', 2, 2]);
  const sam = all.body.threads.find((t) => !t.record);

  // Morgan: no line of his own yet, but Robin is assigned to him, so Robin's thread is his.
  let mine = await send('inbox', '/api/inbox', get('mgr'));
  assert.deepEqual(mine.body.threads.map((t) => t.key), [robin.key]);
  assert.equal((await send('inbox', `/api/inbox?thread=${sam.key}`, get('mgr'))).status, 404, 'not his line, not his record');
  let th = await send('inbox', `/api/inbox?thread=${robin.key}`, get('mgr'));
  assert.equal(th.body.can_reply, false, 'can’t reply from a line that isn’t his');
  assert.equal((await send('inbox', '/api/inbox', post('mgr', { key: robin.key, op: 'reply', text: 'Hi Robin' }))).status, 403);

  // Log it on the record, with a line of summary, as the CRM logged activity.
  const log = await send('inbox', '/api/inbox', post('mgr', { key: robin.key, op: 'log', summary: 'Wants a quote for three sites.' }));
  assert.equal(log.status, 200, JSON.stringify(log.body));
  assert.ok(clickup.comments.some((c) => c.taskId === 'lead1' && /^\[LOG\] Inbox: 1 text, 1 call with \+14705550142 — Morgan Lee \| .*\n\nWants a quote for three sites\.\n\n← .* · Hi, can I get a quote\?\n← .* · Incoming call · completed · 40 sec$/s.test(c.text)), JSON.stringify(clickup.comments.at(-1)));
  assert.ok(b.db['core.inbox_items'].filter((i) => i.clickup_id === 'lead1').every((i) => i.logged_at && i.state === 'done'));
  assert.equal((await send('inbox', '/api/inbox', post('mgr', { key: robin.key, op: 'log' }))).status, 400, 'already logged');
  const onRecord = await send('inbox', '/api/inbox?record=lead1', get('mgr'));
  assert.deepEqual(onRecord.body.conversations.map((c) => [c.key, c.count, c.new_count, c.unlogged]), [[robin.key, 2, 0, 0]], 'the record’s page lists it');
  assert.deepEqual((await send('inbox', '/api/inbox?record=lead2', get('mgr'))).body.conversations, []);

  // Share the main line with Morgan: now he sees Sam's voicemail and can reply from it.
  assert.equal((await send('inbox', '/api/inbox', post('boss', { op: 'line-people', number: '+14045550100', people: [P.mgr] }))).status, 200);
  mine = await send('inbox', '/api/inbox?filter=all', get('mgr'));
  assert.equal(mine.body.threads.length, 2);
  th = await send('inbox', `/api/inbox?thread=${robin.key}`, get('mgr'));
  assert.equal(th.body.can_reply, true);
  assert.equal((await send('inbox', '/api/inbox', post('mgr', { key: robin.key, op: 'reply', text: 'Hi Robin, [price]' }))).status, 400, 'brackets first');
  const reply = await send('inbox', '/api/inbox', post('mgr', { key: robin.key, op: 'reply', text: 'Hi Robin, quote coming Friday.' }));
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  const out = b.sent.texts.at(-1);
  assert.deepEqual([out.url, out.body.from, out.body.to, out.body.content], ['https://api.quo.com/v1/messages', '+14045550100', ['+14705550142'], 'Hi Robin, quote coming Friday.']);

  // AI looks at Sam's voicemail; nothing happens until a person acts.
  AI.suggest = { business: true, action: 'lead', record: null, lead_name: 'Sam (payroll)', summary: 'Sam called about payroll; wants a call back.' };
  const s = await send('inbox', '/api/inbox', post('boss', { key: sam.key, op: 'suggest' }));
  assert.deepEqual([s.status, s.body.action, s.body.lead_name], [200, 'lead', 'Sam (payroll)']);
  assert.equal(b.db['core.inbox_items'].find((i) => i.quo_id === 'VM1').state, 'new', 'a suggestion changes nothing');

  const lead = await send('inbox', '/api/inbox', post('boss', { key: sam.key, op: 'lead', name: 'Sam Payroll' }));
  assert.equal(lead.status, 200, JSON.stringify(lead.body));
  const made = clickup.created.find((t) => t.name === 'Sam Payroll');
  assert.ok(made, 'a lead in ClickUp');
  assert.equal(made.custom_fields.find((f) => f.id === 'f-phone').value, '+14045550177');
  assert.equal(b.db['core.inbox_items'].find((i) => i.quo_id === 'VM1').matched_by, 'person');

  assert.equal((await send('inbox', '/api/inbox', post('boss', { key: sam.key, op: 'archive' }))).status, 200);
  assert.equal((await send('inbox', '/api/inbox?filter=archived', get('boss'))).body.threads.length, 1);
  assert.equal((await send('inbox', '/api/inbox?op=count', get('boss'))).body.new, 0);
  const st = await send('inbox', '/api/inbox?op=settings', get('boss'));
  assert.deepEqual(st.body.lines.find((l) => l.number === '+14045550100').people, [P.mgr]);
  assert.deepEqual(st.body.people.map((p) => p.name), ['Bea Boss', 'Morgan Lee']);
  assert.ok(['inbox.connect', 'inbox.log', 'inbox.reply', 'inbox.lead', 'inbox.archive', 'inbox.line_people'].every((a) => b.db['core.audit_log'].some((x) => x.action === a)));
});

test('Capture: AI reads notes into proposals matched to records; only what is confirmed is saved, one by one', async () => {
  const { b, clickup } = world();
  await runMirror({});
  AI.capture = { items: [
    { type: 'note', who: 'Robin Vale', tag: '#call', text: 'Called Robin. Wants a quote for three sites.' },
    { type: 'next_action', who: 'Robin', date: '2027-01-14' },
    { type: 'task', who: 'Robin Vale', title: 'Send Robin the quote', due: '2027-01-12' },
    { type: 'lead', who: 'Pat Lin', phone: '404-555-0199', text: 'Met at the expo; payroll.' },
    { type: 'lead', who: 'Dana Ortiz', email: 'dana@brightside.test', text: 'Already a contact' },
    { type: 'recap', who: 'Robin Vale' },
    { type: 'wish', who: 'nobody' }
  ] };
  AI.recap = '- Robin wants a quote.\n- Next step: send it by Thursday.';
  assert.equal((await send('capture', '/api/capture', post('boss', { op: 'read', text: '' }))).status, 400);
  const read = await send('capture', '/api/capture', post('boss', { op: 'read', text: 'Called Robin Vale, wants a quote for three sites...' }));
  assert.equal(read.status, 200, JSON.stringify(read.body));
  const [note, next, task, pat, dana, recap] = read.body.items;
  assert.equal(read.body.items.length, 6, 'unknown types are dropped');
  assert.deepEqual([note.record, next.record, task.record], ['lead1', 'lead1', 'lead1']);
  assert.deepEqual([pat.candidates.length, dana.candidates.map((c) => c.id)], [0, ['contact1']], 'a lead who is already a contact is flagged');
  assert.equal(recap.recap, AI.recap);

  const apply = await send('capture', '/api/capture', post('boss', { op: 'apply', items: [
    { ...note, record: 'lead1' }, { ...next, record: 'lead1' }, { ...task, record: 'lead1' }, { ...pat }, { type: 'note', n: 9, text: 'No record' }
  ] }));
  assert.equal(apply.status, 200, JSON.stringify(apply.body));
  assert.equal(apply.body.saved, 4);
  assert.deepEqual(apply.body.results.find((r) => r.n === 9), { n: 9, ok: false, error: 'Choose the record this note is about.' });
  assert.ok(clickup.comments.some((c) => c.taskId === 'lead1' && /Called Robin\. Wants a quote for three sites\./.test(c.text)), 'the note');
  const nad = b.db['core.tasks'].find((t) => t.clickup_id === 'lead1').custom_fields.find((f) => f.name === 'Next Action Date');
  assert.equal(new Date(Number(nad.value)).toISOString().slice(0, 10), '2027-01-14');
  assert.ok(clickup.created.some((t) => t.name === 'Send Robin the quote' && t.list.id === L.tasks), 'the CRM task');
  const patTask = clickup.created.find((t) => t.name === 'Pat Lin');
  assert.equal(patTask.custom_fields.find((f) => f.id === 'f-phone').value, '404-555-0199');

  const sum = await send('capture', '/api/capture', post('boss', { op: 'recap', record: 'lead1' }));
  assert.deepEqual([sum.status, sum.body.text], [200, AI.recap]);
  assert.equal((await send('capture', '/api/capture', post('boss', { op: 'recap', record: 'nope' }))).status, 404);
});

test('My Work: Sales follow-ups whose date has come and CRM tasks due this week; super admins also see the unassigned', async () => {
  world();
  await runMirror({});
  const mine = await send('work', '/api/work?view=today', get('mgr'));
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assert.deepEqual(mine.body.sales.followups.map((f) => [f.id, f.overdue, f.next_action]), [['lead1', true, 'Send the proposal']]);
  assert.deepEqual(mine.body.sales.tasks.map((t) => t.id), ['task1'], 'due within a week only');
  const boss = await send('work', '/api/work?view=today', get('boss'));
  assert.deepEqual(boss.body.sales.followups.map((f) => [f.id, f.unassigned]), [['lead2', true]], 'Robin is Morgan’s, not Bea’s; Sam is nobody’s');
  assert.deepEqual(boss.body.sales.tasks, [], 'the CRM tasks are Morgan’s');
});
