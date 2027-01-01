import { select, insert, patch, remove, rpc, json, clean, cleanBlock, rateLimited, UUID_RE } from './core.js';
import { canUseSales, salesRecordRow, logOnRecord, lookup, salesLists, showField, RELATIONSHIP_TYPES, KEY_OF } from './sales.js';
import { logStamp } from './mirror.js';
import { askGemini } from './gemini.js';
import { e164, sendText, quoLineFor } from './people.js';
import { sendEmail, clientFrom } from './mail.js';
import { resendKeyFor } from './senders.js';
import { audit } from './pipeline.js';
import { release as releaseTeam } from './push.js';
import { clientPush } from './client-push.js';
import { isEditLine } from './edit-line.js';
import { brands, brandForRecord, senderReady, sendAsBrand, consentFor, recordConsent } from './brand-mail.js';
import { statusChoices, saveStatusChoice } from './status-messages.js';

/* MKC Core — Message (MK, Dec 15, 2026): the MKC CRM's CRM Actions, Message
 * Templates, Follow Up Based on Last Activity, Write Custom Message and
 * Schedule Send, as one Message button on a Sales record.
 *
 *   messageSetup(session, id)   who to send to, the templates filled in for this record, what was sent
 *   draftMessage(session, b)    AI: a new message ("about", or a follow-up on recent activity), or a template tailored
 *   sendMessage(session, b)     sends now (text from the sender's Quo line, or email) or schedules it
 *   cancelMessage(session, id)  stops a scheduled message
 *   decideEmail(session, b)     an email an assistant wrote (sql/039 hub_email): MK sends it, with or without changes, or not
 *   consent(session, b)         reads or records someone's yes or no to marketing email
 *   tick()                      the timer (sql/023, every 5 minutes) sends what is due, and pushes that waited (lib/web-push.js)
 *   templatesFor / saveTemplate / deleteTemplate   Templates & Prompts → Message Templates
 *   setStatusMessage(session, b)   which status changes offer a message (lib/status-messages.js)
 *
 * A sent message is logged on the record, as the CRM did: "[LOG] Text sent:
 * <template> — <sender> | <when>", then who it went to and the message.
 * Templates keep the CRM's {{fields}}; a field with no value shows as
 * [Its Name] and the message can't go until those brackets are filled in. */

const DB = { select, insert, patch, remove, rpc };
const BRACKET = /\[[^\]\n]{2,80}\]/;
const FIELD_LEFT = /\{\{\s*[a-zA-Z]+\s*\}\}/;
const MAX_BODY = 1600;
const MAX_EMAIL = 6000;

const isSuper = (session) => session.realRole === 'super_admin' && !session.previewing;
function requireSales(session) {
  if (!canUseSales(session)) throw json(403, { error: 'Sales is open to managers and super admins for now.' });
}
const bad = (error) => json(400, { error });

/** Which templates fit a record: Leads and Contacts take lead templates, the Pipeline and Accounts deal ones. */
const KIND_OF = { crm_leads: 'lead', crm_contacts: 'lead', crm_pipeline: 'deal', crm_accounts: 'deal' };

/* ---------- what a record says about the person ---------- */

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const firstWord = (s) => String(s || '').trim().split(/[\s:,]+/)[0] || '';

/** The record's fields as shown text, by name, plus its people: { fields, people, refs }. */
async function recordContext(row, db) {
  const lists = await salesLists(db);
  const relIds = (row.custom_fields || []).filter((f) => RELATIONSHIP_TYPES.includes(f.type)).flatMap((f) => (Array.isArray(f.value) ? f.value : []));
  const refs = await lookup(relIds, lists, db);
  const fields = (row.custom_fields || []).map((f) => ({ ...showField(f, refs), raw: f.value }));
  const field = (re) => { const f = fields.find((x) => re.test(norm(x.name)) && x.text); return f ? f.text : ''; };
  // People linked to this record (a deal's main contact, an account's contacts).
  const linked = relIds.length ? await db.select('core', 'tasks', `select=id,clickup_id,name,custom_fields,list_id&gone=eq.false&clickup_id=in.(${[...new Set(relIds.map(String))].map((v) => encodeURIComponent(`"${v}"`)).join(',')})`) || [] : [];
  const kindOf = new Map(lists.map((l) => [l.id, l.kind]));
  const people = linked.filter((r) => ['crm_contacts', 'crm_leads'].includes(kindOf.get(r.list_id)));
  return { fields, field, people };
}

/** A person's first name; a deal or account with nobody linked has none, since its own name isn't a person's. */
function firstNameOf(row, isPerson = true) {
  const fs = row.custom_fields || [];
  const get = (n) => { const f = fs.find((x) => norm(x.name) === n && typeof x.value === 'string' && x.value.trim()); return f ? f.value.trim() : ''; };
  return get('knownas') || get('firstname') || (isPerson ? firstWord(row.name) : '');
}

/** Phone numbers and emails on a record: [{ label, channel, to }]. */
function contactsOf(row, who) {
  const out = [];
  for (const f of row.custom_fields || []) {
    if (f.type === 'phone' || (/phone/i.test(f.name) && typeof f.value === 'string')) {
      const n = e164(f.value);
      if (n) out.push({ label: `${who} · ${f.name}`, channel: 'text', to: n });
    }
    if (f.type === 'email' || (/email/i.test(f.name) && typeof f.value === 'string')) {
      const e = String(f.value || '').trim().toLowerCase();
      if (/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(e)) out.push({ label: `${who} · ${f.name}`, channel: 'email', to: e });
    }
  }
  return out;
}

const FIELD_LABEL = (k) => k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()).trim();

/** The values a template's {{fields}} take for this record and sender. */
async function varsFor(session, row, list, ctx, db) {
  const [prof] = session.personId ? await db.select('core', 'person_profiles', `select=known_as,intro_call_link,discovery_call_link,walkthrough_call_link&person_id=eq.${session.personId}`) || [] : [];
  const p = prof || {};
  // A deal or an account isn't a person: its message greets the contact linked to it.
  const deal = list.kind === 'crm_pipeline', org = deal || list.kind === 'crm_accounts';
  const person = org && ctx.people[0] ? ctx.people[0] : row;
  const name = String(session.fullName || '').includes('@') ? '' : String(session.fullName || '');
  return {
    firstName: firstNameOf(person, !org || person !== row),
    senderFirstName: p.known_as || firstWord(name),
    senderName: name,
    recentOptIn: ctx.field(/^recentoptin/),
    leadSource: ctx.field(/^leadsource$/),
    plan: ctx.field(/^plan$/),
    opportunity: ctx.field(/^opportunity$/),
    nextActionDate: ctx.field(/^nextactiondate$/),
    nextActionLink: ctx.field(/^nextactionlink$/),
    companyName: ctx.field(/^companyaccountname$/) || (org ? String(row.name || '').split(':')[0].trim() : ''),
    introCallLink: p.intro_call_link || '',
    discoveryCallLink: p.discovery_call_link || '',
    walkthroughCallLink: p.walkthrough_call_link || '',
    // Filled in by the pop-up from the reason picked there, or taken out (js/status-message.js).
    closeReason: '{{closeReason}}'
  };
}

/** A template with its {{fields}} filled in; a field with no value becomes [Its Name]. */
export function fillTemplate(body, vars) {
  const missing = [];
  const text = String(body || '').replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (m, k) => {
    const v = Object.hasOwn(vars, k) ? String(vars[k] || '').trim() : '';
    if (v) return v;
    missing.push(k);
    return `[${FIELD_LABEL(k)}]`;
  });
  return { text, missing: [...new Set(missing)] };
}

async function loadRecord(session, id, db) {
  requireSales(session);
  const { row, list } = await salesRecordRow(id, db);
  if (!row) throw json(404, { error: 'That record isn’t in MKC Core.' });
  return { row, list };
}

const shownMessage = (m) => ({
  id: m.id, channel: m.channel, to: m.to_addr, label: m.label, status: m.status, send_at: m.send_at, sent_at: m.sent_at,
  sender: m.sender_name, error: m.error || null, body: String(m.body || '').slice(0, 400)
});

/** Everything the Message dialog needs for one record. */
export async function messageSetup(session, id, db = DB, env = process.env) {
  const { row, list } = await loadRecord(session, id, db);
  const ctx = await recordContext(row, db);
  const kind = KIND_OF[list.kind] || null;
  const recipients = [...contactsOf(row, row.name || 'This record'), ...ctx.people.flatMap((p) => contactsOf(p, p.name || 'Contact'))];
  const seen = new Set();
  const uniq = recipients.filter((r) => (seen.has(r.to) ? false : seen.add(r.to)));
  const vars = await varsFor(session, row, list, ctx, db);
  const rows = kind ? await db.select('core', 'message_templates', `select=id,group_name,label,body,sort&kind=eq.${kind}&active=eq.true&order=sort.asc`) || [] : [];
  const line = await quoLineFor(session.personId, db);
  // Who the client sees it from: their brand, when its domain can send (lib/brand-mail.js).
  const all = (await brands(db)).filter((b) => b.active);
  const brand = all.length ? await brandForRecord(ctx.field, all, db) : null;
  const from = await Promise.all(all.map(async (b) => { const r = await senderReady(b, env, fetch, db); return { slug: b.slug, name: b.name, from: `${b.from_name} <${b.from_email}>`, reply_to: b.reply_to || session.email || '', ready: r.ok, why: r.why || '', marketing: Boolean(b.mailing_address) }; }));
  const history = await db.select('core', 'messages', `select=*&clickup_id=eq.${encodeURIComponent(row.clickup_id)}&order=created_at.desc&limit=20`) || [];
  return {
    record: { id: row.clickup_id, name: row.name, key: KEY_OF[list.kind] || null },
    recipients: uniq,
    can_text: Boolean(line && env.QUO_API_KEY), quo_line: line,
    can_email: Boolean(env.RESEND_API_KEY && clientFrom(env)) || from.some((b) => b.ready),
    brands: from, brand: brand ? brand.slug : null,
    templates: rows.map((t) => ({ id: t.id, group: t.group_name, label: t.label, ...fillTemplate(t.body, vars) })),
    scheduled: history.filter((m) => m.status === 'scheduled').map(shownMessage),
    sent: history.filter((m) => m.status !== 'scheduled').slice(0, 10).map(shownMessage)
  };
}

/* ---------- AI drafts ---------- */

/** A message drafted by AI: mode 'new' (from "about", or a follow-up on the recent activity) or 'tailor' (rework the text given). */
export async function draftMessage(session, b, db = DB, env = process.env, fetchImpl = fetch) {
  const { row, list } = await loadRecord(session, b.record, db);
  if (rateLimited(`message-ai:${session.email}`, 40, 3600_000)) throw json(429, { error: 'That’s 40 drafts in an hour. Try again later.' });
  const channel = b.channel === 'email' ? 'email' : 'text';
  const ctx = await recordContext(row, db);
  const vars = await varsFor(session, row, list, ctx, db);
  const comments = await db.select('core', 'task_comments', `select=body,posted_at,author_name&task_id=eq.${row.id}&order=posted_at.desc&limit=30`) || [];
  const facts = ['Lead Source', 'Recent Opt-in Action', 'Lead/Contact Type', 'Next Action', 'Next Action Date', 'Plan', 'Opportunity', 'Industry', 'Company/Account Name']
    .map((n) => { const f = ctx.fields.find((x) => norm(x.name) === norm(n) && x.text); return f ? `${n}: ${f.text}` : null; }).filter(Boolean);
  // What a field used to be (an old price, a changed number) is ours, not something to write to a client about.
  const history = comments.filter((c) => !isEditLine(c.body)).slice(0, 10).reverse().map((c) => `- ${String(c.posted_at || '').slice(0, 10)} ${String(c.body || '').replace(/\s+/g, ' ').slice(0, 300)}`).join('\n');
  const about = clean(b.about, 400);
  const given = cleanBlock(b.text, MAX_BODY);
  if (b.mode === 'tailor' && !given.trim()) throw bad('Choose a template or write something to tailor first.');
  const rules = channel === 'text'
    ? 'It is a text message: under 320 characters, warm and plain, no subject line, no emoji, no hashtags, signed with nothing.'
    : 'It is a short email body: 3 to 6 sentences, warm and plain, no subject line, no sign-off name (the email adds it).';
  const task = b.mode === 'tailor'
    ? `Rework this message so it fits this person and what has happened with them. Keep its purpose, every link and every [bracketed] part exactly as written:\n<message>\n${given}\n</message>`
    : about
      ? `Write a message for this situation: ${about}`
      : 'Write a follow-up based on the most recent activity below: pick up where things were left and suggest one clear next step.';
  const prompt = [
    `You write messages for ${vars.senderName || 'a team member'} at MKC, a business services agency, to send as themselves.`,
    rules,
    'Never invent facts, prices, dates or links. Where something is needed but unknown, write it as [what is needed] in square brackets.',
    `Greet the person as ${vars.firstName || 'them'}.`,
    '',
    task,
    '',
    `About the person (${list.name}): ${row.name}`,
    facts.length ? facts.join('\n') : '',
    history ? `Recent activity, oldest first:\n${history}` : 'No recent activity is recorded.',
    '',
    'Reply with the message only.'
  ].filter((x) => x !== null).join('\n');
  const r = await askGemini(prompt, { env, fetchImpl, maxOutputTokens: 600 });
  if (!r.ok) throw json(r.paused ? 503 : 502, { error: r.message });
  const text = r.text.replace(/^["“]|["”]$/g, '').trim().slice(0, MAX_BODY);
  return { text };
}

/* ---------- sending ---------- */

const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The address part of a "Name <address>" sender. */
const addressOf = (from) => { const m = /<([^>]+)>/.exec(String(from || '')); return (m ? m[1] : String(from || '')).trim(); };

/** Sends one stored message; updates its row and logs it on the record. Returns the row's new status. */
async function deliver(m, db, env, fetchImpl) {
  let failed = '';
  if (m.channel === 'text') {
    failed = await sendText({ from: m.from_addr, to: m.to_addr, content: m.body }, env, fetchImpl);
  } else if (m.brand) {
    const r = await sendAsBrand(m, { db, env, fetchImpl });
    failed = r.error || '';
    if (r.id) await db.patch('core', 'messages', `id=eq.${m.id}`, { provider_id: r.id });
  } else {
    const name = clean(String(m.sender_name || 'MKC').replace(/[<>"@]/g, ''), 80) || 'MKC';
    const [p] = m.person_id ? await db.select('core', 'people', `select=email&id=eq.${m.person_id}`) || [] : [];
    const [prof] = m.person_id ? await db.select('core', 'person_profiles', `select=send_from_email&person_id=eq.${m.person_id}`) || [] : [];
    // As the person's own address when one of MKC's Resend accounts sends from its domain (the CRM's way);
    // otherwise MKC Core's sender with their name, replies still to them.
    const own = prof && prof.send_from_email ? await resendKeyFor(prof.send_from_email, env, fetchImpl, db) : { ok: false };
    const mail = {
      to: m.to_addr, subject: m.subject || `A note from ${name}`,
      text: m.body, html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55">${escapeHtml(m.body).replace(/\n/g, '<br>')}</div>`,
      key: `message-${m.id}`
    };
    failed = own.ok
      ? await sendEmail({ ...mail, from: `${name} <${prof.send_from_email}>`, apiKey: own.key }, env, fetchImpl) || ''
      : await sendEmail({ ...mail, from: `${name} <${addressOf(clientFrom(env))}>`, replyTo: p && p.email ? p.email : undefined }, env, fetchImpl) || '';
  }
  const now = new Date().toISOString();
  if (failed) {
    await db.patch('core', 'messages', `id=eq.${m.id}`, { status: 'failed', error: String(failed).slice(0, 400) });
    return 'failed';
  }
  await db.patch('core', 'messages', `id=eq.${m.id}`, { status: 'sent', sent_at: now, error: null });
  const what = `${m.channel === 'text' ? 'Text' : 'Email'} sent: ${m.label || 'Custom message'}`;
  const line = `[LOG] ${what} — ${clean(String(m.sender_name || 'MKC Core').replace(/[|—\n]/g, ' '), 60)} | ${logStamp()}\n\n${m.brand ? `From: ${m.from_addr}\n` : ''}To: ${m.to_addr}${m.subject ? `\nSubject: ${m.subject}` : ''}\n\n${m.body}`;
  if (m.clickup_id) try { await logOnRecord({ personId: m.person_id, fullName: m.sender_name, email: null }, m.clickup_id, line, db); } catch (e) { console.error('message log failed', e && e.message); }
  return 'sent';
}

/** Sends now or schedules: { record, to, channel, subject?, body, template?, label?, send_at? }. */
export async function sendMessage(session, b, db = DB, env = process.env, fetchImpl = fetch) {
  const { row } = await loadRecord(session, b.record, db);
  const channel = b.channel === 'email' ? 'email' : b.channel === 'text' ? 'text' : '';
  if (!channel) throw bad('Choose text or email.');
  const most = channel === 'email' ? MAX_EMAIL : MAX_BODY;
  const body = cleanBlock(b.body, most + 1).trim();
  if (!body) throw bad('Write the message first.');
  if (body.length > most) throw bad(`Keep it under ${most} characters.`);
  if (BRACKET.test(body)) throw bad('Fill in the [bracketed] parts first.');
  if (FIELD_LEFT.test(body)) throw bad('Fill in or take out the {{ }} parts first.');
  let to, from = '';
  if (channel === 'text') {
    to = e164(b.to);
    if (!to) throw bad('Choose a phone number to text.');
    from = await quoLineFor(session.personId, db);
    if (!from) throw bad('You don’t have a Quo line yet. A super admin sets it on your Team page.');
    if (!env.QUO_API_KEY) throw json(503, { error: 'Texting isn’t set up here (no Quo key).' });
  } else {
    to = String(b.to || '').trim().toLowerCase();
    if (!EMAIL_RE.test(to) || to.length > 200) throw bad('Choose an email address.');
    if (!b.brand && (!env.RESEND_API_KEY || !clientFrom(env))) throw json(503, { error: 'Email isn’t set up here.' });
  }
  const subject = channel === 'email' ? clean(b.subject, 200) : '';
  const purpose = b.purpose === 'marketing' ? 'marketing' : 'personal';
  let brand = null;
  if (channel === 'email' && b.brand) {
    brand = (await brands(db)).find((x) => x.slug === b.brand && x.active);
    if (!brand) throw bad('Choose who it’s from.');
    if (!subject) throw bad('Write a subject.');
    const ready = await senderReady(brand, env, fetchImpl, db);
    if (!ready.ok) throw bad(`${brand.name} can’t send yet: ${ready.why}`);
  }
  if (channel === 'email' && purpose === 'marketing') {
    if (!brand) throw bad('Marketing email goes from a brand. Choose one under From.');
    if (!brand.mailing_address) throw bad(`Marketing email has to carry a mailing address. A super admin adds one for ${brand.name} in Keys & Domains.`);
    const said = await consentFor(to, brand.slug, db);
    if (said.state !== 'yes') throw bad(said.state === 'no' ? 'They asked not to get marketing email.' : 'There’s no recorded yes to marketing email from them. Record it first.');
  }
  let sendAt = null;
  if (b.send_at) {
    const t = Date.parse(b.send_at);
    if (Number.isNaN(t)) throw bad('Choose when to send it.');
    if (t > Date.now() + 60 * 86400000) throw bad('Schedule it within 60 days.');
    if (t > Date.now() + 60_000) sendAt = new Date(t).toISOString();
  }
  if (rateLimited(`message:${session.email}`, 40, 3600_000)) throw json(429, { error: 'That’s 40 messages in an hour. Try again later.' });
  let label = clean(b.label, 80);
  let templateId = null;
  if (b.template) {
    const [t] = await db.select('core', 'message_templates', `select=id,label&id=eq.${encodeURIComponent(String(b.template))}`) || [];
    if (t) { templateId = t.id; label = t.label; }
  }
  const name = String(session.fullName || '').includes('@') ? '' : clean(session.fullName, 120);
  const [m] = await db.insert('core', 'messages', {
    task_id: row.id, clickup_id: row.clickup_id, person_id: session.personId || null, sender_name: name || 'MKC Core',
    channel, to_addr: to, from_addr: brand ? brand.from_email : from, ...(brand ? { brand: brand.slug, reply_to: brand.reply_to || session.email || null, purpose } : {}), subject, body, template_id: templateId, label: label || '',
    status: sendAt ? 'scheduled' : 'sending', send_at: sendAt || new Date().toISOString()
  });
  await audit(session, sendAt ? 'message.schedule' : 'message.send', row.clickup_id, { channel, to, template: templateId, send_at: sendAt, ...(brand ? { brand: brand.slug, purpose } : {}) }, db);
  if (sendAt) return { status: 'scheduled', id: m.id, send_at: sendAt };
  const status = await deliver(m, db, env, fetchImpl);
  if (status === 'failed') {
    const [again] = await db.select('core', 'messages', `select=error&id=eq.${m.id}`) || [];
    throw json(502, { error: `It didn’t go: ${(again && again.error) || 'unknown reason'}` });
  }
  return { status, id: m.id };
}

/** Someone's yes or no to marketing email from a brand: { email, brand }, with state and how to record one. */
export async function consent(session, b, db = DB) {
  requireSales(session);
  const email = String(b.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw bad('Choose an email address.');
  if (!b.state) return consentFor(email, clean(b.brand, 24) || 'all', db);
  const r = await recordConsent(session, { ...b, email }, db);
  await audit(session, 'message.consent', null, { brand: b.brand || 'all', state: r.state }, db);
  return r;
}

/** An email an assistant wrote waits for a super admin: { id, action: 'send' | 'decline', subject?, body?, note? }. */
export async function decideEmail(session, b, db = DB, env = process.env, fetchImpl = fetch) {
  if (!isSuper(session)) throw json(403, { error: 'Emails the assistants write wait for a super admin.' });
  if (!UUID_RE.test(String(b.id || ''))) throw bad('Choose an email.');
  const [m] = await db.select('core', 'messages', `select=*&id=eq.${b.id}`) || [];
  if (!m || !m.drafted_by) throw json(404, { error: 'That email isn’t here.' });
  if (m.status !== 'draft') throw json(409, { error: m.status === 'sent' ? 'It was already sent.' : 'It was already decided.' });
  const at = new Date().toISOString();
  if (b.action === 'decline') {
    const rows = await db.patch('core', 'messages', `id=eq.${m.id}&status=eq.draft`, { status: 'declined', error: clean(b.note, 300) || null, approved_by: session.personId || null, approved_at: at }) || [];
    if (!rows.length) throw json(409, { error: 'It was already decided.' });
    await audit(session, 'message.decline', m.clickup_id, { id: m.id, by: m.drafted_by }, db);
    return { status: 'declined' };
  }
  if (b.action !== 'send') throw bad('Send it, or don’t.');
  const subject = 'subject' in b ? clean(b.subject, 200) : m.subject;
  const body = 'body' in b ? cleanBlock(b.body, MAX_EMAIL + 1).trim() : m.body;
  if (!subject) throw bad('Write a subject.');
  if (!body || body.length > MAX_EMAIL) throw bad(`The message is 1 to ${MAX_EMAIL} characters.`);
  if (BRACKET.test(body)) throw bad('Fill in the [bracketed] parts first.');
  // Claimed first, so two taps never send it twice.
  const [taken] = await db.patch('core', 'messages', `id=eq.${m.id}&status=eq.draft`, { status: 'sending', subject, body, reply_to: m.reply_to || session.email || null, approved_by: session.personId || null, approved_at: at, person_id: session.personId || null }) || [];
  if (!taken) throw json(409, { error: 'It was already decided.' });
  await audit(session, 'message.approve', m.clickup_id, { id: m.id, by: m.drafted_by, brand: m.brand, purpose: m.purpose, changed: subject !== m.subject || body !== m.body }, db);
  const status = await deliver(taken, db, env, fetchImpl);
  if (status === 'failed') {
    const [again] = await db.select('core', 'messages', `select=error&id=eq.${m.id}`) || [];
    // Back to waiting, so it isn't lost: the reason is shown, and it can be sent once that's fixed.
    await db.patch('core', 'messages', `id=eq.${m.id}`, { status: 'draft', approved_by: null, approved_at: null, person_id: null, reply_to: m.reply_to || null });
    throw json(502, { error: `It didn’t go. ${(again && again.error) || 'Try again in a minute.'}` });
  }
  return { status };
}

/** Stops a scheduled message (its sender, or a super admin). */
export async function cancelMessage(session, id, db = DB) {
  requireSales(session);
  if (!UUID_RE.test(String(id || ''))) throw bad('Choose a message.');
  const [m] = await db.select('core', 'messages', `select=id,person_id,status,clickup_id&id=eq.${id}`) || [];
  if (!m) throw json(404, { error: 'That message isn’t here.' });
  if (m.person_id !== session.personId && !isSuper(session)) throw json(403, { error: 'Only its sender or a super admin can cancel it.' });
  if (m.status !== 'scheduled') throw bad('It isn’t waiting to be sent any more.');
  const rows = await db.patch('core', 'messages', `id=eq.${id}&status=eq.scheduled`, { status: 'cancelled' }) || [];
  if (!rows.length) throw bad('It’s already being sent.');
  await audit(session, 'message.cancel', m.clickup_id, { id }, db);
  return { status: 'cancelled' };
}

/** The timer: sends every scheduled message whose time has come (at most 20 a run). */
export async function tick(db = DB, env = process.env, fetchImpl = fetch) {
  const due = await db.select('core', 'messages', `select=*&status=eq.scheduled&send_at=lte.${encodeURIComponent(new Date().toISOString())}&order=send_at.asc&limit=20`) || [];
  let sent = 0, failed = 0;
  for (const m of due) {
    // Claim it first, so two timers never send the same message.
    const claimed = await db.patch('core', 'messages', `id=eq.${m.id}&status=eq.scheduled`, { status: 'sending' }) || [];
    if (!claimed.length) continue;
    const status = await deliver(m, db, env, fetchImpl);
    if (status === 'sent') sent += 1; else failed += 1;
  }
  // Reminders at their time, and each person's morning line (sql/040): written down here, sent just below.
  let reminded = null;
  try { if (db.rpc) reminded = await db.rpc('core', 'remind_due', {}); } catch (e) { console.error('reminders failed', e && e.message); }
  // Push notifications that waited for quiet hours to end, or that the database wrote down: the team's and clients'.
  const pushed = {};
  for (const [who, go] of [['team', releaseTeam], ['clients', clientPush.release]]) {
    try { pushed[who] = await go({ db, env, fetchImpl }); } catch (e) { console.error('push release failed', who, e && e.message); }
  }
  return { due: due.length, sent, failed, reminded, pushed };
}

/* ---------- templates (Templates & Prompts) ---------- */

export async function templatesFor(session, db = DB) {
  requireSales(session);
  const rows = await db.select('core', 'message_templates', 'select=*&order=kind.desc,sort.asc') || [];
  return {
    can_edit: isSuper(session),
    fields: templatesFieldNames,
    // Which status changes offer one of these (lib/status-messages.js).
    statuses: isSuper(session) ? await statusChoices(db) : [],
    templates: rows.filter((t) => t.active || isSuper(session)).map((t) => ({ id: t.id, kind: t.kind, group: t.group_name, label: t.label, body: t.body, active: t.active, sort: t.sort }))
  };
}

export async function saveTemplate(session, b, db = DB) {
  if (!isSuper(session)) throw json(403, { error: 'Only super admins change message templates.' });
  const kind = b.kind === 'deal' ? 'deal' : b.kind === 'lead' ? 'lead' : '';
  if (!kind) throw bad('Choose Leads and Contacts, or Pipeline.');
  const label = clean(b.label, 80);
  const body = cleanBlock(b.body, MAX_BODY + 1).trim();
  const group = clean(b.group, 60) || 'Other';
  if (!label) throw bad('Name the template.');
  if (!body || body.length > MAX_BODY) throw bad(`Write the message (up to ${MAX_BODY} characters).`);
  const unknown = [...body.matchAll(/\{\{\s*([a-zA-Z]+)\s*\}\}/g)].map((m) => m[1]).filter((k) => !(templatesFieldNames.includes(k)));
  if (unknown.length) throw bad(`Unknown field: {{${unknown[0]}}}. Use one of the fields listed.`);
  const id = b.id ? String(b.id) : `${kind}_${label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40)}_${Date.now().toString(36)}`;
  if (!/^[a-z0-9_]{3,60}$/.test(id)) throw bad('That template can’t be saved.');
  const row = { id, kind, group_name: group, label, body, active: b.active !== false, sort: Number.isFinite(Number(b.sort)) ? Math.round(Number(b.sort)) : 900, updated_at: new Date().toISOString(), updated_by: session.personId || null };
  await db.insert('core', 'message_templates', row, { onConflict: 'id' });
  await audit(session, 'message.template', id, { label, kind, active: row.active }, db);
  return { id };
}

export async function deleteTemplate(session, id, db = DB) {
  if (!isSuper(session)) throw json(403, { error: 'Only super admins change message templates.' });
  if (!/^[a-z0-9_]{3,60}$/.test(String(id || ''))) throw bad('Choose a template.');
  await db.remove('core', 'message_templates', `id=eq.${id}`);
  await audit(session, 'message.template_delete', id, {}, db);
  return { ok: true };
}

/** One status of a Sales list: offer a template, an empty message ('own'), or stay quiet (''). */
export async function setStatusMessage(session, b, db = DB) {
  if (!isSuper(session)) throw json(403, { error: 'Only super admins choose which status changes offer a message.' });
  const r = await saveStatusChoice(session, b, db);
  await audit(session, 'message.status', null, r, db);
  return r;
}

const templatesFieldNames = ['firstName', 'senderFirstName', 'senderName', 'companyName', 'leadSource', 'recentOptIn', 'plan', 'opportunity', 'nextActionDate', 'nextActionLink', 'introCallLink', 'discoveryCallLink', 'walkthroughCallLink', 'closeReason'];
