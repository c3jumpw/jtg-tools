/* Go-live asks from the office's gate, answered in MKC Core (lib/office-gate.js, sql/055). All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gateAsks, answerGate } from '../lib/office-gate.js';

const MK = '10000000-0000-4000-8000-000000000001';
const mk = { personId: MK, role: 'super_admin', realRole: 'super_admin', previewing: false };
const ada = { ...mk, personId: '10000000-0000-4000-8000-000000000002' };
const KEY = `mkcg_${'a'.repeat(64)}`;
const row = { id: 12, bot: 'dev', name: 'Juno', title: 'Builder', job: 'x', action: 'Put the booking page live', target: 'studio.example', detail: 'A new page.', proof: 'https://preview.example/', risk: 'high', note: '', created_at: '2026-12-28T10:00:00Z', expires_at: '2026-12-30T10:00:00Z' };

function setup({ key = KEY, reply = () => Response.json([row]) } = {}) {
  const calls = [], audit = [];
  const db = {
    rpc: async (s, fn) => { if (fn === 'hub_mk') return MK; if (fn === 'office_gate_key') { if (key instanceof Error) throw key; return key; } throw new Error(fn); },
    insert: async (s, t, r) => { audit.push(r); return [r]; }
  };
  const fetchImpl = async (url, init) => { const a = JSON.parse(init.body); calls.push({ fn: url.split('/').pop(), ...a }); return reply(a); };
  return { calls, audit, opts: { db, fetchImpl } };
}
const says = async (p, status, re) => { const e = await p.then(() => null, (x) => x); assert.ok(e instanceof Response, 'it was refused'); assert.equal(e.status, status); assert.match((await e.json()).error, re); };

test('gate: MK sees what waits, as a card that says what changes; the key goes nowhere but the office', async () => {
  const { opts, calls } = setup();
  const { asks, down } = await gateAsks(mk, opts);
  assert.equal(down, false);
  assert.deepEqual([asks[0].id, asks[0].kind, asks[0].question, asks[0].by.name, asks[0].deadline, asks[0].gate.risk], ['gate:12', 'gate', 'Put the booking page live', 'Juno', row.expires_at, 'high']);
  assert.ok(!JSON.stringify(asks).includes(KEY));
  assert.equal(calls[0].fn, 'office_core_gates');
});

test('gate: nobody but MK, signed in as MK: not another super admin, not a preview, not a manager', async () => {
  for (const s of [ada, { ...mk, previewing: true }, { ...mk, role: 'manager', realRole: 'manager' }, { ...mk, personId: null }, null]) {
    const { opts, calls } = setup();
    assert.deepEqual(await gateAsks(s, opts), { asks: [], down: false });
    await says(answerGate(s, { id: 'gate:12', action: 'approve', sure: true }, opts), 403, /Only MK/);
    assert.equal(calls.length, 0, 'the office isn’t called at all');
  }
});

test('gate: before the key is set up nothing shows and nothing breaks; a closed office is said', async () => {
  for (const key of [null, new Error('no such function')]) {
    const { opts } = setup({ key });
    assert.deepEqual(await gateAsks(mk, opts), { asks: [], down: false });
    await says(answerGate(mk, { id: 'gate:12', action: 'deny' }, opts), 503, /isn’t set up/);
  }
  const closed = setup({ reply: () => new Response('{}', { status: 500 }) });
  assert.deepEqual(await gateAsks(mk, closed.opts), { asks: [], down: true });
  await says(answerGate(mk, { id: 'gate:12', action: 'deny' }, closed.opts), 502, /didn’t confirm/);
  assert.equal(closed.audit.length, 0);
});

test('gate: an unknown risk counts as hard to undo, and only an https preview is linked', async () => {
  const { opts } = setup({ reply: () => Response.json([{ ...row, risk: 'odd', proof: 'javascript:alert(1)' }]) });
  const { asks: [a] } = await gateAsks(mk, opts);
  assert.deepEqual([a.gate.risk, a.gate.proof], ['high', '']);
});

test('gate: a yes and a no reach the office once, with MK’s note, and are logged', async () => {
  const { opts, calls, audit } = setup({ reply: (a) => Response.json({ ok: true, id: 12, bot: 'dev', state: a.p_decision }) });
  assert.equal((await answerGate(mk, { id: 'gate:12', action: 'approve', sure: true, note: ' go ' }, opts)).state, 'approved');
  assert.equal((await answerGate(mk, { id: 'gate:12', action: 'deny' }, opts)).state, 'denied');
  assert.deepEqual(calls.map((c) => [c.fn, c.p_gate, c.p_decision, c.p_note, c.p_sure]), [['office_core_gate_answer', 12, 'approved', 'go', true], ['office_core_gate_answer', 12, 'denied', '', false]]);
  assert.deepEqual(audit.map((r) => [r.action, r.entity_id, r.actor_person_id]), [['gate.approved', '12', MK], ['gate.denied', '12', MK]]);
  assert.ok(!JSON.stringify(audit).includes(KEY));
});

test('gate: hard to undo needs the second yes; what ran out or was answered is said, not hidden', async () => {
  const why = (w, more = {}) => setup({ reply: () => Response.json({ ok: false, why: w, ...more }) }).opts;
  await says(answerGate(mk, { id: 'gate:12', action: 'approve' }, why('sure')), 409, /hard to undo/);
  assert.match((await answerGate(mk, { id: 'gate:12', action: 'approve', sure: true }, why('expired'))).message, /ran out/);
  assert.deepEqual((({ done, already, state }) => ({ done, already, state }))(await answerGate(mk, { id: 'gate:12', action: 'approve', sure: true }, why('decided', { state: 'denied' }))), { done: false, already: true, state: 'denied' });
  for (const bad of [{ id: '12' }, { id: 'gate:x' }, { id: 'gate:12; drop' }]) await says(answerGate(mk, { ...bad, action: 'approve' }, why('gone')), 400, /Which request/);
  await says(answerGate(mk, { id: 'gate:12', action: 'skip' }, why('gone')), 400, /yes or no/);
});

test('gate: the vault key’s function is the server’s alone', () => {
  const sql = readFileSync(new URL('../sql/055_core_office_gate.sql', import.meta.url), 'utf8');
  for (const fn of ['office_gate_key', 'office_gate_print']) assert.match(sql, new RegExp(`revoke all on function core\\.${fn}\\(\\) from public, anon, authenticated`));
});
