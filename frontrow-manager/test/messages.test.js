// MKC Core: Message (lib/messages.js) — the CRM's CRM Actions, templates, AI drafts and Schedule Send, from a Sales record.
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
const as = (who) => `__Host-frontrow_mgr_sid=${who}-token`;
const L = { leads: '901710477809', contacts: '901710477009', pipeline: '901710326878' };
const ST = {
  [L.leads]: [{ id: 'sl1', status: 'nurturing', type: 'open' }],
  [L.contacts]: [{ id: 'sc1', status: 'listed', type: 'open' }],
  [L.pipeline]: [{ id: 'sp1', status: 'opportunity', type: 'open' }]
};
const TICK_KEY = `mkc_${'ab12'.repeat(12)}`;

function world() {
  const crm = (id, name) => ({ id, name, statuses: ST[id], folder: { id: 'f-crm', name: 'Sales Pipeline Mgmt' }, space: { id: 's-crm', name: 'CRM & Operations' } });
  const task = (id, name, list, fields = []) => ({ id, name, list: { id: list }, status: { ...ST[list][0] }, date_updated: String(Date.now() - 864e5), _comments: [], custom_fields: fields });
  const clickup = fakeClickUp({
    lists: [crm(L.leads, 'Leads'), crm(L.contacts, 'Contacts'), crm(L.pipeline, 'Pipeline')],
    tasks: [
      task('lead1', 'Robin Vale', L.leads, [
        { id: 'f-email', name: 'Primary Contact Email', type: 'email', value: 'robin@vale.test' },
        { id: 'f-phone', name: 'Phone', type: 'phone', value: '(470) 555-0142' },
        { id: 'f-opt', name: 'Recent Opt-in Action', type: 'short_text', value: 'the brand quiz' }
      ]),
      task('lead2', 'Nobody Reachable', L.leads)
    ]
  });
  const b = fakeBackend({
    sqlPath: SQL,
    clickup,
    seed: {
      'core.people': [{ id: P.boss, email: 'boss@mkc.test', full_name: 'Bea Boss', active: true }],
      'core.sessions': [{ token_hash: sha('boss-token'), email: 'boss@mkc.test', person_id: P.boss, expires_at: future() }],
      'core.person_profiles': [{ person_id: P.boss, known_as: 'Bea', status: 'active', theme: 'sky', intro_call_link: 'https://book.mkc.test/bea' }],
      'core.message_templates': [
        { id: 'invite_intro_call', kind: 'lead', group_name: 'Appointments', label: 'Invite to Intro Call', body: "Hi {{firstName}}, it's {{senderFirstName}}. {{recentOptIn}} caught my eye. Grab a time: {{introCallLink}}", sort: 10, active: true },
        { id: 'nurture_insight', kind: 'lead', group_name: 'Nurture', label: 'Nurture — Share an Insight', body: 'Hi {{firstName}} — [insert the specific insight]. {{walkthroughCallLink}}', sort: 20, active: true },
        { id: 'reminder_1', kind: 'deal', group_name: 'Sales Follow-Up', label: 'Reminder 1', body: 'Hi {{firstName}}', sort: 30, active: true }
      ],
      'core.api_keys': [{ id: 'cccccccc-0000-4000-8000-0000000000ab', purpose: 'core-tick', label: 'Timer', key_hash: sha(TICK_KEY), key_hint: 'ab12', created_at: new Date().toISOString() }]
    },
    gemini: async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '"Hi Robin, following up on the brand quiz. Free for a call Thursday?"' }] } }] }), { status: 200 })
  });
  install(b, { PORTAL_ADMIN_EMAILS: 'boss@mkc.test', CLICKUP_API_TOKEN: 'pk_test', SITE_URL: 'https://manager.test', GEMINI_API_KEY: 'g-test', GEMINI_PAUSED: '', CORE_CLICKUP_PACE_MS: '0', QUO_API_KEY: 'quo-test', CLIENT_FROM_EMAIL: 'MKC Team <team@mkc.test>' });
  forgetReady();
  return { b, clickup };
}
const api = async () => (await import('../api/messages.js')).default;
const send = async (path, opts) => { const r = await call(await api(), path, opts); return { status: r.status, body: await r.json() }; };
const post = (body) => ({ method: 'POST', cookie: as('boss'), body });

test('Message: the record’s numbers and emails, and the CRM templates filled in from the record and the sender', async () => {
  world();
  await runMirror({});
  const res = await send('/api/messages?record=lead1', { cookie: as('boss') });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.recipients.map((r) => [r.channel, r.to]), [['email', 'robin@vale.test'], ['text', '+14705550142']]);
  const intro = res.body.templates.find((t) => t.id === 'invite_intro_call');
  assert.equal(intro.text, "Hi Robin, it's Bea. the brand quiz caught my eye. Grab a time: https://book.mkc.test/bea");
  const nurture = res.body.templates.find((t) => t.id === 'nurture_insight');
  assert.match(nurture.text, /\[Walkthrough Call Link\]/);
  assert.deepEqual(nurture.missing, ['walkthroughCallLink']);
  assert.ok(!res.body.templates.some((t) => t.id === 'reminder_1'), 'deal templates are for the Pipeline');
  assert.equal(res.body.can_text, false, 'no Quo line yet');
});

test('Message: a text goes from the sender’s Quo line and is logged on the record; brackets must be filled first', async () => {
  const { b, clickup } = world();
  await runMirror({});
  assert.equal((await send('/api/messages', post({ op: 'send', record: 'lead1', channel: 'text', to: '+14705550142', body: 'Hi Robin' }))).status, 400, 'no Quo line');
  b.db['core.person_profiles'][0].quo_line = '+14703001898';
  assert.equal((await send('/api/messages', post({ op: 'send', record: 'lead1', channel: 'text', to: '+14705550142', body: 'Hi Robin — [insert the insight]' }))).status, 400);
  const ok = await send('/api/messages', post({ op: 'send', record: 'lead1', channel: 'text', to: '(470) 555-0142', body: 'Hi Robin, free Thursday?', template: 'invite_intro_call', label: 'ignored' }));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const text = b.sent.texts.at(-1);
  assert.deepEqual([text.body.from, text.body.to, text.body.content], ['+14703001898', ['+14705550142'], 'Hi Robin, free Thursday?']);
  const m = b.db['core.messages'].at(-1);
  assert.deepEqual([m.status, m.label, m.template_id], ['sent', 'Invite to Intro Call', 'invite_intro_call']);
  assert.ok(clickup.comments.some((c) => c.taskId === 'lead1' && /^\[LOG\] Text sent: Invite to Intro Call — Bea Boss \| .*\n\nTo: \+14705550142\n\nHi Robin, free Thursday\?$/s.test(c.text)), 'logged on the record');
  assert.ok(b.db['core.audit_log'].some((a) => a.action === 'message.send'));
});

test('Message: an email goes with the sender’s name, replies to their email', async () => {
  const { b } = world();
  await runMirror({});
  const ok = await send('/api/messages', post({ op: 'send', record: 'lead1', channel: 'email', to: 'robin@vale.test', subject: 'Quick idea', body: 'Hi Robin,\nA quick idea.' }));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const mail = b.sent.emails.at(-1);
  assert.deepEqual([mail.from, mail.to, mail.subject, mail.reply_to], ['Bea Boss <team@mkc.test>', ['robin@vale.test'], 'Quick idea', ['boss@mkc.test']]);
  assert.match(mail.html, /Hi Robin,<br>A quick idea\./);
});

test('Message: with a sending address and its Resend account’s key, the email goes as the person’s own address', async () => {
  const { b } = world();
  await runMirror({});
  const { clearSenderCache } = await import('../lib/senders.js');
  clearSenderCache();
  b.db['core.person_profiles'][0].send_from_email = 'bea@befortune5.com';
  process.env.RESEND_API_KEY_A = 're_account_a';
  try {
    const ok = await send('/api/messages', post({ op: 'send', record: 'lead1', channel: 'email', to: 'robin@vale.test', subject: 'Quick idea', body: 'Hi Robin' }));
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const mail = b.sent.emails.at(-1);
    assert.deepEqual([mail.from, mail.reply_to], ['Bea Boss <bea@befortune5.com>', undefined]);
    assert.equal(b.sent.emailKeys.at(-1), 're_account_a', 'sent with that account’s key');
    // No key for the domain: MKC Core's sender with their name, as before.
    b.db['core.person_profiles'][0].send_from_email = 'bea@j-tgroup.com';
    await send('/api/messages', post({ op: 'send', record: 'lead1', channel: 'email', to: 'robin@vale.test', subject: 'Again', body: 'Hi again' }));
    assert.equal(b.sent.emails.at(-1).from, 'Bea Boss <team@mkc.test>');
  } finally { delete process.env.RESEND_API_KEY_A; }
});

test('Message: scheduled messages wait for the timer, which needs its key; a scheduled one can be cancelled', async () => {
  const { b } = world();
  await runMirror({});
  b.db['core.person_profiles'][0].quo_line = '+14703001898';
  const later = new Date(Date.now() + 3600_000).toISOString();
  const s = await send('/api/messages', post({ op: 'send', record: 'lead1', channel: 'text', to: '+14705550142', body: 'Morning, Robin', send_at: later }));
  assert.deepEqual([s.status, s.body.status], [200, 'scheduled']);
  const texts = b.sent.texts.length;
  const tickApi = await api();
  assert.equal((await call(tickApi, '/api/messages?op=tick', { method: 'POST' })).status, 401);
  let t = await (await call(tickApi, '/api/messages?op=tick', { method: 'POST', headers: { authorization: `Bearer ${TICK_KEY}` } })).json();
  assert.deepEqual([t.due, b.sent.texts.length], [0, texts], 'not due yet');
  b.db['core.messages'].at(-1).send_at = new Date(Date.now() - 1000).toISOString();
  t = await (await call(tickApi, '/api/messages?op=tick', { method: 'POST', headers: { authorization: `Bearer ${TICK_KEY}` } })).json();
  assert.deepEqual([t.sent, b.sent.texts.length, b.db['core.messages'].at(-1).status], [1, texts + 1, 'sent']);

  const s2 = await send('/api/messages', post({ op: 'send', record: 'lead1', channel: 'text', to: '+14705550142', body: 'Later', send_at: later }));
  assert.equal((await send('/api/messages', post({ op: 'cancel', id: s2.body.id }))).body.status, 'cancelled');
  assert.equal((await send('/api/messages', post({ op: 'cancel', id: s2.body.id }))).status, 400);
});

test('Message: AI drafts a follow-up; super admins edit templates, with known fields only', async () => {
  const { b } = world();
  await runMirror({});
  const d = await send('/api/messages', post({ op: 'draft', record: 'lead1', mode: 'new', channel: 'text' }));
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.equal(d.body.text, 'Hi Robin, following up on the brand quiz. Free for a call Thursday?');
  assert.equal((await send('/api/messages', post({ op: 'draft', record: 'lead1', mode: 'tailor', text: '' }))).status, 400);

  const list = await send('/api/messages?op=templates', { cookie: as('boss') });
  assert.equal(list.body.can_edit, true);
  assert.equal((await send('/api/messages', post({ op: 'template-save', kind: 'lead', label: 'Odd', body: 'Hi {{favouriteColour}}' }))).status, 400);
  const saved = await send('/api/messages', post({ op: 'template-save', kind: 'deal', group: 'Sales Follow-Up', label: 'Deposit nudge', body: 'Hi {{firstName}}, here is the deposit link: {{nextActionLink}}' }));
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.ok(b.db['core.message_templates'].some((t) => t.id === saved.body.id && t.kind === 'deal'));
  assert.equal((await send('/api/messages', post({ op: 'template-delete', id: saved.body.id }))).status, 200);
  assert.equal((await send('/api/messages?record=lead2', { cookie: as('boss') })).body.recipients.length, 0);
});
