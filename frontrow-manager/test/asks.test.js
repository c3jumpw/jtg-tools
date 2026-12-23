/* What needs input: the notes made quick to read (js/notes.js), the questions
 * and the private links (lib/asks.js, api/ask-link.js, sql/037). All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeBackend, install } from './fake-postgrest.js';
import { soundsMine, quickDays, dayWords } from '../js/asks.js';
import { sentences, parts, tidy, isWall, readNote, needOf, foldLog, readAsk, plainTitle, whenText, waited, dueText } from '../js/notes.js';

test('sentences and lists are cut where a person would', () => {
  assert.deepEqual(sentences('Sam vs. Santa is ready. It runs 18.5 s. See Ep. 1 on Dec. 15 at 3:27 pm. "Yes." Next.'), ['Sam vs. Santa is ready.', 'It runs 18.5 s.', 'See Ep. 1 on Dec. 15 at 3:27 pm.', '"Yes."', 'Next.']);
  assert.deepEqual(parts('which cover, the price vs. "ask, at the counter", where (print, web) it runs, and a photo.'), ['which cover', 'the price vs. "ask, at the counter"', 'where (print, web) it runs', 'a photo']);
});

test('a plain block becomes short lines, in the same words and order; formatted or short text is left alone', () => {
  const wall = 'Brief: https://example.com/a. Sent the owner three concepts built from the shop’s own footage. Explained why the film clips need a license first.\nWaiting on MK for: which concept to build, the price, and where it runs. Build the wide one first.';
  assert.ok(isWall(wall));
  assert.equal(tidy(wall), '- Brief: https://example.com/a.\n- Sent the owner three concepts built from the shop’s own footage.\n- Explained why the film clips need a license first.\n\n**Waiting on MK for**\n- Which concept to build\n- The price\n- Where it runs\n\n- Build the wide one first.');
  const words = (s) => s.toLowerCase().replace(/[^a-z0-9/:.’]+/g, ' ').split(' ').map((w) => w.replace(/[.:]+$/, '')).filter((w) => w && w !== 'and');
  assert.deepEqual(words(tidy(wall)), words(wall), 'no word is lost, added or moved');
  for (const s of ['Short.', `## Plan\n${'word '.repeat(60)}`, `- one\n- two ${'word '.repeat(60)}`]) assert.equal(tidy(s), s);
});

test('a note says its first sentence and its next step; reminders are known', () => {
  assert.deepEqual(readNote('HELPER chase, 3:27 pm Fri Dec 18: waiting since Tue 10:54 am, owner Bea. No reply yet. Next step: pick a cover; if the date moved, tell Kit. Nothing was sent.'),
    { chase: true, lead: 'Waiting since Tue 10:54 am, owner Bea.', next: 'Pick a cover; if the date moved, tell Kit', more: true });
  assert.equal(readNote('HELPER chase 2 (3:30 pm ET Tue Dec 22): 1 decision open.').lead, '1 decision open.');
  assert.deepEqual(readNote('Dec 15, 12:20: built the reel.'), { chase: false, lead: 'Built the reel.', next: null, more: false });
  assert.equal(readNote('Looks good, go ahead.').more, false);
  assert.equal(readNote('# Weekly report\n\n- one\n- two').lead, 'Weekly report');
  assert.equal(needOf([{ body: 'Filed.' }, { body: 'Waiting on MK for: the headline and a photo.' }]), 'The headline and a photo');
  assert.equal(needOf([{ body: 'Filed.' }]), null);
});

test('the log folds repeated reminders behind the newest, and loses nothing', () => {
  const c = (id, who, body, extra) => ({ id, who, body, ...extra });
  const log = [c(5, 'a', 'A chase: still waiting.'), c(4, 'b', 'Built it.'), c(3, 'a', 'A chase: waiting.'), c(2, 'a', 'Filed the report.'), c(1, 'a', 'A chase: waiting.')].map((x) => ({ ...x, body: x.body.replace(/^A chase/, 'HELPER chase') }));
  const out = foldLog(log, (x) => x.who);
  assert.deepEqual(out.map((e) => [e.note.id, e.earlier.map((x) => x.id)]), [[5, [3, 1]], [4, []], [2, []]]);
  assert.equal(out.reduce((n, e) => n + 1 + e.earlier.length, 0), log.length);
});

test('questions and titles lose their filing codes, and long ones split into the ask and why', () => {
  assert.deepEqual(readAsk('DECISION 2 of 3 · Rosa: reply to her texts'), { ask: 'Rosa: reply to her texts', why: [] });
  assert.deepEqual(readAsk('C7 (Juno): set a next date on the five new leads so they show up in follow-ups. The first is due Monday; the others are due Wednesday.').why, ['The first is due Monday; the others are due Wednesday.']);
  assert.equal(plainTitle('DESIGN · Spring flyer'), 'Spring flyer');
  assert.equal(plainTitle('Spring flyer · v2'), 'Spring flyer · v2');
  const now = new Date(2026, 11, 22, 15, 0);
  assert.equal(whenText(new Date(2026, 11, 21, 9, 5).toISOString(), now), 'Yesterday, 9:05 AM');
  assert.equal(waited(new Date(2026, 11, 16, 15, 0).toISOString(), now), '6 days');
  assert.deepEqual(dueText(new Date(2026, 11, 18, 7, 0).toISOString(), now), { text: '4 days late', late: true });
  assert.equal(dueText(new Date(2026, 11, 23, 7, 0).toISOString(), now).text, 'Due tomorrow');
});

/* ---------- the questions ---------- */

const id = (n, k) => `${k}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P = { mk: id(1, 'd'), ann: id(2, 'd'), bo: id(3, 'd') };
const who = (personId, role, fullName) => ({ personId, role, fullName, email: `${fullName.toLowerCase()}@mkc.test`, workSpaceIds: new Set() });
const mk = who(P.mk, 'super_admin', 'Moe'); const admin = who(id(9, 'd'), 'super_admin', 'Ada'); const ann = who(P.ann, 'manager', 'Ann'); const bo = who(P.bo, 'manager', 'Bo');
const Q = { mk: id(1, 'f'), ann: id(2, 'f'), out: id(3, 'f'), locked: id(4, 'f') };
const IT = { open: id(1, 'c'), older: id(2, 'c'), locked: id(3, 'c') };

async function setup() {
  const calls = [];
  const item = (iid, n, extra = {}) => ({ id: iid, project_id: id(n, 'b'), title: 'DESIGN · Poster', body: '', archived: false, closed: false, status: 'to do', status_type: 'open', sort: 0, tags: [], fields: {}, created_at: '2026-12-15T00:00:00Z', due_at: null, ...extra });
  const q = (qid, item_id, headline, extra = {}) => ({ id: qid, item_id, author_person_id: null, author_name: 'DESIGN (AI assistant)', body: headline, is_log: false, kind: 'question', bot: 'design', headline, bullets: [], state: 'open', created_at: '2026-12-16T00:00:00Z', options: null, ask_person_id: null, ask_name: null, answered_at: null, acted_at: null, deadline: null, about: null, ...extra });
  const backend = fakeBackend({
    sqlPath: new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname,
    rpc: { 'core.hub_mk': () => P.mk, 'core.ask_answer': (a, db) => { calls.push(a); const c = db['core.work_comments'].find((x) => x.id === a.p_id); if (c) Object.assign(c, { state: 'answered', answer: a.p_answer }); return { ok: true, id: a.p_id, state: 'answered', answer: a.p_answer }; }, 'core.ask_take': (a) => { calls.push(a); return { ok: true, id: a.p_id, state: 'answered', answer: 'I’ll do this myself.', task: id(99, 'c'), prep: a.p_prep }; } },
    seed: {
      'core.people': [{ id: P.mk, full_name: 'Moe', email: 'moe@mkc.test', active: true }, { id: P.ann, full_name: 'Ann', email: 'ann@mkc.test', active: true }, { id: P.bo, full_name: 'Bo', email: 'bo@mkc.test', active: true }, { id: id(8, 'd'), full_name: 'Kit', email: 'design@assistants.mkc.invalid', active: true }],
      'core.agents': [{ id: id(1, '6'), code: 'design', name: 'Kit', title: 'Designer', status: 'active' }],
      'core.work_spaces': [{ id: id(1, 'a'), slug: 'jtg', name: 'JTG', private: false, members_only: false, archived: false }, { id: id(2, 'a'), slug: 'locked', name: 'Locked', private: true, members_only: true, archived: false }],
      'core.work_projects': [1, 2].map((n) => ({ id: id(n, 'b'), space_id: id(n, 'a'), name: 'List', kind: 'tasks', statuses: [], fields: [], archived: false, sort: 0 })),
      'core.work_items': [item(IT.open, 1), item(IT.older, 1, { tags: ['waiting-on-mk'], fields: { office_bot: 'design' }, title: 'DESIGN · Flyer' }), item(IT.locked, 2)],
      'core.work_comments': [
        q(Q.mk, IT.open, 'Which cover?', { options: ['A', 'B'], deadline: '2026-12-30T00:00:00Z' }),
        q(Q.ann, IT.open, 'Is Saturday fine?', { ask_person_id: P.ann, kind: 'approval' }),
        q(Q.out, IT.open, 'What size is the window?', { ask_name: 'Rosa Diaz', author_person_id: P.ann, author_name: 'Ann', bot: null }),
        q(Q.locked, IT.locked, 'A private question', { ask_person_id: P.ann })
      ]
    }
  });
  install(backend);
  return { backend, calls, lib: await import('../lib/asks.js') };
}
const says = async (p, status, re) => { const e = await p.then(() => null, (x) => x); assert.ok(e instanceof Response, 'it was refused'); assert.equal(e.status, status); assert.match((await e.json()).error, re); };

test('asks: each person sees what waits on them, by name, soonest first', async () => {
  const { lib } = await setup();
  const m = await lib.openAsks(mk);
  assert.deepEqual(m.asks.map((a) => [a.question, a.by.name, a.kind]), [['Which cover?', 'Kit', 'question'], ['DESIGN · Flyer', 'Kit', 'waiting']]);
  assert.deepEqual(m.asks[0].options, ['A', 'B']);
  assert.deepEqual(m.others.map((a) => a.waits_on.name).sort(), ['Ann', 'Ann', 'Rosa Diaz']);
  const a = await lib.openAsks(ann);
  assert.deepEqual(a.asks.map((x) => x.question), ['Is Saturday fine?', 'A private question']);
  assert.equal(a.asks[1].item, null, 'a task she can’t open isn’t named');
  assert.deepEqual(a.others.map((x) => x.question), ['What size is the window?'], 'what she asked of someone outside');
  assert.deepEqual((await lib.openAsks(bo)).asks, []);
});

test('asks: answered only by the person it waits on or a super admin, under their own name', async () => {
  const { lib, calls } = await setup();
  await says(lib.answer(bo, { id: Q.ann, action: 'approve' }), 403, /waiting on someone else/);
  await says(lib.answer(ann, { id: Q.mk, text: 'A' }), 403, /waiting on someone else/);
  await says(lib.answer(mk, { id: Q.mk, text: '  ' }), 400, /Write the answer/);
  await says(lib.answer(mk, { id: Q.mk, action: 'shout', text: 'x' }), 400, /approve/);
  await lib.answer(ann, { id: Q.ann, action: 'approve' });
  await lib.answer(mk, { id: Q.mk, text: 'A' });
  await lib.answer(admin, { id: IT.older, text: 'Use the blue one' });
  assert.deepEqual(calls.map((c) => [c.p_name, c.p_action, c.p_answer, c.p_source]), [['Ann', 'approve', null, 'core'], ['MK', 'answer', 'A', 'core'], ['Ada', 'answer', 'Use the blue one', 'core']]);
});

test('I’ll do it: the question becomes a task of whoever says so, by name, day and note; never for a task they can’t open', async () => {
  const { lib, calls } = await setup();
  const day = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  await says(lib.answer(mk, { id: Q.mk, action: 'mine', due: 'Friday' }), 400, /day again/);
  await says(lib.answer(mk, { id: Q.mk, action: 'mine', due: '2026-01-01' }), 400, /passed/);
  await says(lib.answer(bo, { id: Q.ann, action: 'mine' }), 403, /someone else/);
  await says(lib.answer(ann, { id: Q.locked, action: 'mine' }), 404, /./);
  const r = await lib.answer(mk, { id: Q.mk, action: 'mine', title: 'Pick the cover', due: day, text: 'tonight', prep: true });
  assert.deepEqual([r.done, r.task, r.prep], [true, id(99, 'c'), true]);
  await lib.answer(ann, { id: Q.out, action: 'mine', prep: false });
  assert.deepEqual(calls.map((c) => [c.p_id, c.p_person, c.p_name, c.p_title, c.p_due, c.p_note, c.p_prep, c.p_source]), [[Q.mk, P.mk, 'MK', 'Pick the cover', day, 'tonight', true, 'core'], [Q.out, P.ann, 'Ann', null, null, null, false, 'core']]);
});

test('Not now: a question leaves the list until its day, and can be brought back', async () => {
  const { lib, calls } = await setup();
  const day = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
  await says(lib.answer(mk, { id: Q.mk, action: 'later', until: '2026-01-01' }), 400, /tomorrow/);
  await says(lib.answer(mk, { id: IT.older, action: 'later', until: day }), 400, /can’t be put off/);
  await lib.answer(mk, { id: Q.mk, action: 'later', until: day });
  let m = await lib.openAsks(mk);
  assert.deepEqual([m.asks.map((a) => a.question), m.later.map((a) => [a.question, a.until.slice(0, 10)])], [['DESIGN · Flyer'], [['Which cover?', day]]]);
  assert.deepEqual((await lib.openAsks(mk, { now: Date.parse(`${day}T14:00:00Z`) })).asks.map((a) => a.question), ['Which cover?', 'DESIGN · Flyer'], 'back that morning');
  await lib.answer(mk, { id: Q.mk, action: 'later', until: '' });
  m = await lib.openAsks(mk);
  assert.deepEqual([m.asks.length, m.later.length, calls.length], [2, 0, 0]);
});

test('an answer that promises to do it is noticed; the days offered are the next ones', () => {
  for (const s of ['I’ll send it tonight', "Yes, I'll send the draft", 'No, I will paste the note', 'Leave it to me', 'ok let me handle it']) assert.ok(soundsMine(s), s);
  for (const s of ['Use the blue one', 'I’ll take cover A', 'Let me know when it ships', 'Will they send it?', '']) assert.ok(!soundsMine(s), s);
  assert.deepEqual(quickDays(new Date(2026, 11, 23, 15)).map((d) => [d.day, d.label]), [['2026-12-23', 'Today'], ['2026-12-24', 'Tomorrow'], ['2026-12-25', 'Friday'], ['2026-12-28', 'Monday']]);
  assert.deepEqual(quickDays(new Date(2026, 11, 24), { today: false }).map((d) => d.label), ['Tomorrow', 'Monday'], 'Friday is tomorrow');
  const now = new Date(2026, 11, 23, 15);
  assert.deepEqual(['2026-12-23', '2026-12-24T13:00:00Z', '2026-12-28', '2027-01-06'].map((d) => dayWords(d, now)), ['today', 'tomorrow', 'Monday', 'Jan 6']);
});

test('asks: a person asks someone on the team or outside; assistants aren’t asked this way', async () => {
  const { lib, backend } = await setup();
  await says(lib.ask(ann, { item: IT.open, question: '', person: P.bo }), 400, /question/);
  await says(lib.ask(ann, { item: IT.open, question: 'x', person: P.bo, options: ['one'] }), 400, /two choices/);
  await says(lib.ask(ann, { item: IT.open, question: 'x', person: id(8, 'd') }), 400, /on the team/);
  await says(lib.ask(ann, { item: IT.locked, question: 'x', person: P.bo }), 404, /./);
  const toBo = await lib.ask(ann, { item: IT.open, question: 'Ready to print?', person: P.bo, kind: 'approval', why: '- Friday is the cut-off\nBoth cost the same', deadline: '2026-12-24' });
  const row = backend.db['core.work_comments'].find((c) => c.id === toBo.id);
  assert.deepEqual([row.ask_person_id, row.kind, row.author_name, row.bot ?? null], [P.bo, 'approval', 'Ann', null]);
  assert.equal(backend.db['core.notifications'].filter((n) => n.person_id === P.bo).length, 1, 'Bo is told');
  const toMk = await lib.ask(ann, { item: IT.open, question: 'Ship it?', person: P.mk });
  assert.equal(backend.db['core.work_comments'].find((c) => c.id === toMk.id).ask_person_id, null, 'MK’s own queue is the one with nobody named');
});

test('links: show only the words written, take one reply, and never settle the question alone', async () => {
  const { lib, backend, calls } = await setup();
  await says(lib.makeLink(bo, { id: Q.out, to: 'Rosa', question: 'x' }), 403, /someone else/);
  await says(lib.makeLink(mk, { id: IT.older, to: 'Rosa', question: 'x' }), 400, /Write the question first/);
  const first = await lib.makeLink(ann, { id: Q.out, to: 'Rosa Diaz', question: 'How big is your window?', details: 'For the **poster**.', options: ['Small', 'Large'], from: 'Ann' });
  const { token } = await lib.makeLink(ann, { id: Q.out, to: 'Rosa Diaz', question: 'How big is your window?', details: 'For the **poster**.', options: ['Small', 'Large'], from: 'Ann' });
  await says(lib.readLink(first.token), 404, /ended/);
  assert.ok(!JSON.stringify(backend.db['core.ask_links']).includes(token), 'the key itself isn’t kept');
  const seen = await lib.readLink(token);
  assert.deepEqual(Object.keys(seen).sort(), ['closed', 'details', 'files', 'from', 'options', 'question', 'reply', 'to']);
  assert.ok(!/Poster|DESIGN|JTG|What size/.test(JSON.stringify(seen)), 'nothing about the task or the team’s own wording');
  await says(lib.replyLink(token, { choice: 'Huge' }), 400, /Pick one/);
  await lib.replyLink(token, { choice: 'Large', text: 'About 5 feet.' });
  await says(lib.replyLink(token, { choice: 'Small' }), 409, /already in/);
  const q = backend.db['core.work_comments'].find((c) => c.id === Q.out);
  assert.equal(q.state, 'open'); assert.equal(calls.length, 0);
  assert.ok(backend.db['core.work_comments'].some((c) => c.author_name === 'Rosa Diaz (by private link)' && /Large\n\nAbout 5 feet\./.test(c.body)), 'it is in the log');
  const [card] = (await lib.openAsks(ann)).others;
  assert.equal(card.link.reply, 'Large\n\nAbout 5 feet.');
  await lib.useReply(ann, { link: card.link.id });
  assert.deepEqual([calls[0].p_name, calls[0].p_source, calls[0].p_answer], ['Rosa Diaz, passed on by Ann', 'link', 'Large\n\nAbout 5 feet.']);
});

test('links: an ended, expired or wrong one opens nothing', async () => {
  const { lib } = await setup();
  const { token, link } = await lib.makeLink(ann, { id: Q.out, to: 'Rosa', question: 'x', days: 3 });
  await says(lib.readLink(token, { now: Date.now() + 4 * 864e5 }), 404, /ended/);
  await lib.endLink(ann, { link: link.id });
  await says(lib.readLink(token), 404, /ended/);
  for (const bad of ['', 'x', `${token}x`, null]) await says(lib.readLink(bad), 404, /ended/);
  const { default: api } = await import('../api/ask-link.js');
  assert.equal((await api.fetch(new Request('https://core.test/api/ask-link'))).status, 405);
  assert.equal((await api.fetch(new Request('https://core.test/api/ask-link', { method: 'POST', body: '{"key":"nope"}', headers: { 'Content-Type': 'application/json' } }))).status, 404);
});
