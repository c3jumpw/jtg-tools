import { rpc, insert, json, cleanBlock } from './core.js';

/* The office's go-live asks, answered in MKC Core (sql/055).
 *
 * A bot asks at the office's gate before anything hard to undo: a release, a
 * change of access, a database change. The asks and their rules live in the
 * office's own database (Supabase project mkp-tools, migration
 * office_gate_core). MKC Core reads what waits, shows it in Needs Input, and
 * writes the answer back, where the bot that asked reads it.
 *
 * Only MK: signed in here as MK, not another super admin and not someone
 * looking at MKC Core as MK would see it. The key is in Supabase Vault and only
 * the server reads it. A slow or closed office never stops the other questions:
 * gateAsks says it couldn't look, and the page says so.
 */

const DB = { rpc, insert };
// The office's address and publishable key: public by design, it opens nothing without the door's key.
const OFFICE = 'https://gnhrdsndmjswkmcmoamr.supabase.co/rest/v1/rpc/';
const OFFICE_KEY = 'sb_publishable_4152AaKgN3Q_jrKcD-I4Tg_0_sUKNvr';
const bad = (message, status = 400) => json(status, { error: message });
const text = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

/** Whether this is MK, signed in as MK. */
export async function isMk(session, db = DB) {
  if (!session || !session.personId || session.previewing || (session.realRole || session.role) !== 'super_admin') return false;
  try { return session.personId === await db.rpc('core', 'hub_mk', {}); } catch (e) { console.error('hub_mk failed', e && e.message); return false; }
}

/** The door's key, or null while it isn't set up. */
export async function doorKey(db) {
  try { return await db.rpc('core', 'office_gate_key', {}) || null; } catch { return null; }
}

export async function office(fn, args, fetchImpl) {
  const r = await fetchImpl(OFFICE + fn, {
    method: 'POST', headers: { apikey: OFFICE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(4000)
  });
  // The body may repeat what was sent, so only the status goes further.
  if (!r.ok) throw Object.assign(new Error(`the office answered ${r.status}`), { status: r.status });
  return r.json();
}

const card = (g) => ({
  id: `gate:${g.id}`, kind: 'gate', question: text(g.action, 200), why: [], about: text(g.target, 120) || null, options: [], deadline: g.expires_at, asked_at: g.created_at,
  by: { code: g.bot, name: text(g.name, 60) || 'An assistant', title: text(g.title, 120), ai: true }, item: null, waits_on: { name: 'MK' }, link: null, until: null,
  gate: { detail: text(g.detail, 2000), proof: /^https:\/\/[^\s"'<>]+$/.test(g.proof || '') ? g.proof : '', risk: ['low', 'normal', 'high'].includes(g.risk) ? g.risk : 'high', note: text(g.note, 300) }
});

/** What bots ask MK before they go ahead: { asks, down }. down: the office couldn't be read just now. */
export async function gateAsks(session, { db = DB, fetchImpl = fetch } = {}) {
  if (!(await isMk(session, db))) return { asks: [], down: false };
  const key = await doorKey(db);
  if (!key) return { asks: [], down: false };
  try {
    const rows = await office('office_core_gates', { p_key: key }, fetchImpl);
    return { asks: (Array.isArray(rows) ? rows : []).filter((g) => g && Number.isInteger(g.id) && g.action).map(card), down: false };
  } catch (e) { console.error('office gate not read', e && e.message); return { asks: [], down: true }; }
}

const SAID = {
  gone: 'The office doesn’t have that request any more.', expired: 'That request ran out before you answered. The assistant has to ask again.', decided: 'That was answered already.'
};

/** MK's yes or no to one ask. body: { id: 'gate:12', action: approve | deny, note?, sure? } */
export async function answerGate(session, body, { db = DB, fetchImpl = fetch } = {}) {
  if (!(await isMk(session, db))) throw bad('Only MK can answer this one, signed in as MK.', 403);
  const id = Number((/^gate:(\d{1,12})$/.exec(String(body.id || '')) || [])[1]);
  if (!id) throw bad('Which request?');
  const decision = { approve: 'approved', deny: 'denied' }[String(body.action || '')];
  if (!decision) throw bad('Say yes or no.');
  const key = await doorKey(db);
  if (!key) throw bad('Answering the office from here isn’t set up yet. Answer it in the office.', 503);
  const note = cleanBlock(String(body.note || ''), 300).trim();
  let out;
  try { out = await office('office_core_gate_answer', { p_key: key, p_gate: id, p_decision: decision, p_note: note, p_sure: body.sure === true }, fetchImpl); }
  // It may have landed all the same, so nobody is told it didn't.
  catch (e) { console.error('office gate not answered', e && e.message); throw bad('The office didn’t confirm your answer. Refresh to see whether it’s still waiting.', 502); }
  if (out && out.why === 'sure') throw bad('This one is hard to undo. Tap Yes again to confirm.', 409);
  if (!out || !out.ok) return { done: false, already: Boolean(out && out.why === 'decided'), state: (out && out.state) || null, id: `gate:${id}`, message: SAID[out && out.why] || 'The office didn’t take the answer. Try again.' };
  await db.insert('core', 'audit_log', { actor_person_id: session.personId, tool: 'work', action: `gate.${decision}`, entity: 'office_gate', entity_id: String(id), detail: { bot: out.bot, sure: body.sure === true, note: Boolean(note) } })
    .catch((e) => console.error('gate audit failed', e && e.message));
  return { done: true, already: false, state: decision, id: `gate:${id}`, message: '' };
}
