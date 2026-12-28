import { select, insert, patch, remove, json, clean, cleanBlock, rateLimited } from './core.js';
import { canUseSales, salesLists, salesRecordRow, addNote, updateRecord, nyDayOf, showField, lookup, RELATIONSHIP_TYPES, KEY_OF, NOTE_TAGS } from './sales.js';
import { createRecord, fieldsFromCopy } from './sales-new.js';
import { askFor } from './gemini.js';
import { parseJson } from './inbox.js';

/* MKC Core — Capture (MK, Dec 15, 2026): the MKC CRM's assistant, Quick
 * Capture, CRM Dictation Reader and Catch Up, as one box. Say, type or paste
 * what happened; AI reads it into proposed changes (a note on a record, a CRM
 * task, a next action date, a new lead, or a recap); each shows the record it
 * matched and nothing is saved until the person confirms.
 *
 *   readCapture(session, { text })    proposals, each with the records it could be about
 *   applyCapture(session, { items })  saves the confirmed ones, one by one
 *   recap(session, { record })        a plain-language catch-up on one record (Summarize) */

const DB = { select, insert, patch, remove };
const bad = (error) => json(400, { error });
const TYPES = ['note', 'task', 'next_action', 'lead', 'recap'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PEOPLE_KINDS = ['crm_leads', 'crm_contacts', 'crm_pipeline', 'crm_accounts'];
const digits = (s) => String(s || '').replace(/\D/g, '').slice(-10);
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

function requireCapture(session) {
  if (!canUseSales(session)) throw json(403, { error: 'Capture is open to managers and super admins for now.' });
}

/** Records a name, phone or email could be: the best three, best first. */
async function candidatesFor(session, hint, db, cache) {
  if (!cache.rows) {
    const lists = (await salesLists(db, session)).filter((l) => PEOPLE_KINDS.includes(l.kind));
    const rows = lists.length ? await db.select('core', 'tasks', `select=id,clickup_id,name,custom_fields,list_id,closed&list_id=in.(${lists.map((l) => l.id).join(',')})&gone=eq.false&archived=eq.false&limit=10000`) || [] : [];
    const kind = new Map(lists.map((l) => [l.id, l.kind]));
    cache.rows = rows.map((r) => {
      const vals = (r.custom_fields || []).filter((f) => typeof f.value === 'string');
      return {
        id: r.clickup_id, name: r.name, key: KEY_OF[kind.get(r.list_id)] || null, closed: r.closed, kind: kind.get(r.list_id),
        n: norm(r.name),
        phones: vals.filter((f) => f.type === 'phone' || /phone/i.test(f.name)).map((f) => digits(f.value)).filter((d) => d.length === 10),
        emails: vals.filter((f) => f.type === 'email' || /email/i.test(f.name)).map((f) => f.value.trim().toLowerCase()),
        aka: vals.filter((f) => /^(known as|first name|last name|company\/account name)$/i.test(f.name)).map((f) => norm(f.value)).join(' ')
      };
    });
  }
  const name = norm(hint.who), phone = digits(hint.phone), email = String(hint.email || '').trim().toLowerCase();
  const tokens = name.split(' ').filter((t) => t.length > 1);
  const scored = cache.rows.map((r) => {
    let score = 0, why = '';
    if (phone.length === 10 && r.phones.includes(phone)) { score = 100; why = 'same phone'; }
    else if (email && r.emails.includes(email)) { score = 100; why = 'same email'; }
    else if (tokens.length) {
      const hay = `${r.n} ${r.aka}`;
      const hits = tokens.filter((t) => hay.split(' ').includes(t)).length;
      if (hits === tokens.length) { score = r.n === name ? 60 : 40 + hits; why = 'name'; }
      else if (hits) { score = 10 + hits; why = 'part of the name'; }
    }
    if (score && !r.closed) score += 2;
    if (score && (r.kind === 'crm_leads' || r.kind === 'crm_contacts')) score += 1;
    return { r, score, why };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 3);
  return scored.map((x) => ({ id: x.r.id, name: x.r.name, key: x.r.key, why: x.why, sure: x.score >= 40 }));
}

/** Reads what happened into proposals. */
export async function readCapture(session, b, db = DB, env = process.env, fetchImpl = fetch) {
  requireCapture(session);
  const text = cleanBlock(b.text || '', 6000).trim();
  if (!text) throw bad('Say or type what happened first.');
  if (rateLimited(`capture:${session.email}`, 60, 3600_000)) throw json(429, { error: 'That’s 60 in an hour. Try again later.' });
  const today = nyDayOf(Date.now());
  const weekday = new Date(`${today}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  const prompt = [
    `You turn a sales team member's quick notes into changes for their CRM. Today is ${weekday}, ${today} (New York time).`,
    'Reply with JSON only: {"items": [ ... ]}. Each item is one of:',
    '{"type":"note","who":"<person or company>","phone":null,"email":null,"tag":"#note|#call|#email|#meeting|#follow-up","text":"<what happened, in their words, tidied>"}',
    '{"type":"task","who":"<person or company>","title":"<short task>","due":"YYYY-MM-DD or null"}',
    '{"type":"next_action","who":"<person or company>","date":"YYYY-MM-DD"}',
    '{"type":"lead","who":"<new person\'s name>","phone":"<or null>","email":"<or null>","text":"<where they came from and what they want>"}',
    '{"type":"recap","who":"<person or company>"}   (when they ask to be caught up on someone)',
    'Rules: one note per conversation; a task only for something someone must do; a next_action when they say when to follow up; a lead only for someone new.',
    'Work out dates from today ("Thursday" = the coming Thursday). Never invent names, numbers, prices or dates. Keep their meaning; fix only spelling.',
    '',
    'Their notes:',
    text
  ].join('\n');
  const r = await askFor(session, prompt, { env, fetchImpl, maxOutputTokens: 1400 });
  if (!r.ok) throw json(r.paused ? 503 : 502, { error: r.message });
  const j = parseJson(r.text) || {};
  const raw = Array.isArray(j.items) ? j.items.slice(0, 12) : [];
  if (!raw.length) return { items: [], said: 'Nothing to save was found in that. Try saying who it was about and what happened.' };
  const cache = {};
  const items = [];
  for (const [n, it] of raw.entries()) {
    const type = TYPES.includes(it.type) ? it.type : null;
    if (!type) continue;
    const out = {
      n, type, who: clean(it.who || '', 120), phone: clean(it.phone || '', 40) || null, email: clean(it.email || '', 200) || null,
      tag: NOTE_TAGS.includes(it.tag) ? it.tag : '#note', text: cleanBlock(it.text || '', 3000).trim(),
      title: clean(it.title || '', 200), due: DAY.test(String(it.due || '')) ? it.due : null, date: DAY.test(String(it.date || '')) ? it.date : null
    };
    out.candidates = type === 'lead' ? (await candidatesFor(session, out, db, cache)).filter((c) => c.sure) : await candidatesFor(session, out, db, cache);
    out.record = type !== 'lead' && out.candidates[0] && out.candidates[0].sure ? out.candidates[0].id : null;
    if (type === 'recap') {
      out.recap = out.record ? (await recap(session, { record: out.record }, db, env, fetchImpl)).text : null;
    }
    if (type === 'note' && !out.text) continue;
    if (type === 'task' && !out.title) continue;
    if (type === 'next_action' && !out.date) continue;
    items.push(out);
  }
  return { items, today };
}

/** Saves the confirmed proposals. Each one stands alone: one failing doesn't stop the rest. */
export async function applyCapture(session, b, db = DB, env = process.env) {
  requireCapture(session);
  const list = Array.isArray(b.items) ? b.items.slice(0, 12) : [];
  if (!list.length) throw bad('Choose at least one thing to save.');
  const results = [];
  for (const it of list) {
    try {
      const record = String(it.record || '');
      if (it.type === 'note') {
        if (!record) throw bad('Choose the record this note is about.');
        await addNote(session, { id: record, tag: NOTE_TAGS.includes(it.tag) ? it.tag : '#note', text: cleanBlock(it.text || '', 3000) }, db);
        results.push({ n: it.n, ok: true, record });
      } else if (it.type === 'task') {
        const made = await createRecord(session, { key: 'crm-tasks', name: clean(it.title, 200), due: DAY.test(String(it.due || '')) ? it.due : null, link: record || null }, db, env);
        results.push({ n: it.n, ok: true, record: made.id, key: 'crm-tasks' });
      } else if (it.type === 'next_action') {
        if (!record) throw bad('Choose the record to set the date on.');
        if (!DAY.test(String(it.date || ''))) throw bad('Choose the follow-up date.');
        await updateRecord(session, { id: record, change: 'next_action', value: it.date }, db);
        results.push({ n: it.n, ok: true, record });
      } else if (it.type === 'lead') {
        const name = clean(it.who || it.name, 120);
        if (!name) throw bad('Give the lead a name.');
        const leads = (await salesLists(db, session)).find((l) => l.kind === 'crm_leads');
        if (!leads) throw json(409, { error: 'There’s no Leads list in MKC Core.' });
        const fields = await fieldsFromCopy(leads, db);
        const set = {};
        const phone = fields.find((f) => f.type === 'phone' && /^phone$/i.test(f.name)) || fields.find((f) => f.type === 'phone');
        const email = fields.find((f) => f.type === 'email' && /primary contact email/i.test(f.name)) || fields.find((f) => f.type === 'email');
        if (phone && it.phone) set[phone.id] = it.phone;
        if (email && it.email) set[email.id] = it.email;
        const made = await createRecord(session, { key: 'leads', name, description: cleanBlock(it.text || '', 4000), fields: set }, db, env);
        results.push({ n: it.n, ok: true, record: made.id, key: 'leads' });
      } else {
        results.push({ n: it.n, ok: false, error: 'Nothing to save for this one.' });
      }
    } catch (e) {
      let error = 'It didn’t save.';
      if (e instanceof Response) { try { error = (await e.clone().json()).error || error; } catch { /* keep */ } } else if (e && e.message) error = e.message;
      results.push({ n: it.n, ok: false, error });
    }
  }
  return { results, saved: results.filter((r) => r.ok).length };
}

/** A plain-language catch-up on one record: where things stand, the last contact, what's next. */
export async function recap(session, b, db = DB, env = process.env, fetchImpl = fetch) {
  requireCapture(session);
  const { row, list } = await salesRecordRow(session, String(b.record || ''), db);
  if (!row) throw json(404, { error: 'That record isn’t in MKC Core.' });
  if (rateLimited(`recap:${session.email}`, 60, 3600_000)) throw json(429, { error: 'That’s 60 recaps in an hour. Try again later.' });
  const lists = await salesLists(db, session);
  const relIds = (row.custom_fields || []).filter((f) => RELATIONSHIP_TYPES.includes(f.type)).flatMap((f) => (Array.isArray(f.value) ? f.value : []));
  const refs = await lookup(relIds, lists, db);
  const facts = (row.custom_fields || []).map((f) => showField(f, refs)).filter((f) => f.text && !/notebook|mkc id/i.test(f.name)).slice(0, 30).map((f) => `${f.name}: ${f.text}`);
  const comments = (await db.select('core', 'task_comments', `select=body,posted_at&task_id=eq.${row.id}&order=posted_at.desc&limit=25`) || []).reverse();
  const prompt = [
    'Catch a sales team member up on this record in plain language. 3 to 6 short lines, each starting with "- ":',
    'where things stand, the last contact and what was said, anything promised, and the next step with its date if there is one.',
    'Use only what is below. Never invent. If there is little history, say so in one line.',
    '',
    `${list.name}: ${row.name} (status: ${row.status || 'none'})`,
    facts.join('\n'),
    '',
    'History, oldest first:',
    comments.map((c) => `${String(c.posted_at || '').slice(0, 10)} ${String(c.body || '').replace(/\s+/g, ' ').slice(0, 400)}`).join('\n') || '(none)'
  ].join('\n');
  const r = await askFor(session, prompt, { env, fetchImpl, maxOutputTokens: 600 });
  if (!r.ok) throw json(r.paused ? 503 : 502, { error: r.message });
  return { text: r.text.trim().slice(0, 3000), record: row.clickup_id, name: row.name };
}
