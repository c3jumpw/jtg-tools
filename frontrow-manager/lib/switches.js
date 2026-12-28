import { select, insert, remove, json, UUID_RE } from './core.js';
import { TOOL, bootstrapEmails } from './auth.js';
import { requirePower } from './access.js';
import { audit } from './pipeline.js';
import { switchChat } from './chat.js';
import { partsOf } from './parts.js';
import { SWITCHES } from '../js/parts.js';

/* Changing the access switches (sql/058), for the Team page.
 *
 *   setParts(session, personId, wanted)   some or all of a person's or an assistant's switches
 *   startParts(session, personId, wanted) the first ones, for someone just added: nothing unless chosen
 *   dropParts(personId)                   they go with someone who is removed
 *   assistantsList()                      the assistants, with theirs
 *
 * Super admins only, nobody their own, and never another super admin's: they
 * open everything. Every change is in the audit log, with what it was. */

const DB = { select, insert, remove };
const bad = (error, status = 400) => json(status, { error });
const isBot = (email) => /@assistants\.mkc\.invalid$/i.test(email || '');

/** { tasks: true, … } from what the page sent; anything that isn't a plain yes or no is refused. */
function wantedOf(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw bad('Choose what to switch on.');
  const out = {};
  for (const [k, v] of Object.entries(b)) {
    if ((k !== 'chat' && !SWITCHES.includes(k)) || typeof v !== 'boolean') throw bad('That isn’t a part of MKC Core.');
    out[k] = v;
  }
  if (!Object.keys(out).length) throw bad('Choose what to switch on.');
  return out;
}

async function save(session, personId, was, wanted, db) {
  const next = Object.fromEntries(SWITCHES.map((p) => [p, p in wanted ? wanted[p] : was[p]]));
  await db.insert('core', 'access_parts', { person_id: personId, ...next, set_by: session.personId || null, set_at: new Date().toISOString() }, { onConflict: 'person_id' });
  return next;
}

export async function setParts(session, personId, body, db = DB) {
  requirePower(session, 'manageTeam', 'Only super admins change what someone opens.');
  if (!UUID_RE.test(String(personId || ''))) throw bad('Choose a team member.');
  const wanted = wantedOf(body);
  if (personId === session.personId) throw bad('You can’t change your own access. Ask another super admin.');
  const [person] = await db.select('core', 'people', `select=id,email,active&id=eq.${personId}`) || [];
  if (!person) throw bad('Team member not found.', 404);
  const bot = isBot(person.email);
  const rows = await db.select('core', 'tool_access', `select=tool,role&person_id=eq.${personId}`) || [];
  const role = (rows.find((r) => r.tool === TOOL) || {}).role || null;
  const chatWas = rows.some((r) => r.tool === 'chat');
  if (role === 'super_admin' || bootstrapEmails().includes(String(person.email).toLowerCase())) throw bad('Super admins open everything. Change their role first.');
  const more = SWITCHES.some((p) => wanted[p]);
  if (!role && !bot && more) throw bad('Give them a role first: without one they open Team Chat alone.', 409);
  if (bot && wanted.gemini) throw bad('Assistants don’t use Gemini in MKC Core.');
  const now = await partsOf([personId], db);
  if (!now.ready) throw json(409, { error: 'The switches need MKC Core’s sql/058.', code: 'not_ready' });
  const was = now.of(personId);
  const touches = SWITCHES.some((p) => p in wanted && wanted[p] !== was[p]);
  const parts = touches ? await save(session, personId, was, wanted, db) : was;
  if (touches) await audit(session, 'access.switches', personId, { from: was, to: parts }, db);
  let chat = chatWas;
  if ('chat' in wanted && wanted.chat !== chatWas) chat = await switchChat(session, personId, wanted.chat);
  return { parts, chat };
}

export async function startParts(session, personId, body, db = DB) {
  const wanted = body === undefined ? {} : wantedOf(body);
  const now = await partsOf([personId], db);
  if (!now.ready) return;
  const parts = await save(session, personId, now.of(personId), wanted, db);
  await audit(session, 'access.switches', personId, { from: null, to: parts }, db);
}

export async function dropParts(personId, db = DB) {
  if ((await partsOf([personId], db)).ready) await db.remove('core', 'access_parts', `person_id=eq.${personId}`);
}

/** Every assistant that isn't retired, with its switches and whether the chat is on. */
export async function assistantsList(db = DB) {
  const agents = (await db.select('core', 'agents', 'select=code,name,title,status,platform,person_id&order=name.asc') || []).filter((a) => a.status !== 'retired' && a.person_id);
  const ids = agents.map((a) => a.person_id);
  const now = await partsOf(ids, db);
  const chat = new Set((ids.length ? await db.select('core', 'tool_access', `select=person_id&tool=eq.chat&person_id=in.(${ids.join(',')})`) || [] : []).map((r) => r.person_id));
  return agents.map((a) => ({
    personId: a.person_id, code: a.code, name: a.name, title: a.title || '', status: a.status,
    // Outside Claude: a key is its only way in, and the key says what it opens (lib/api-keys.js).
    byKey: a.platform === 'grok', parts: a.platform === 'grok' ? null : { ...now.of(a.person_id), gemini: false }, chat: chat.has(a.person_id)
  }));
}

