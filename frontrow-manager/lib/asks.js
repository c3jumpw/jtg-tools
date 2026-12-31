import { createHash, randomBytes } from 'node:crypto';
import { select, insert, patch, rpc, json, clean, cleanBlock, UUID_RE } from './core.js';
import { loadItem, canSeeSpace } from './work.js';
import { filesFor } from './work-files.js';
import { notify } from './push.js';
import { brands } from './brand-mail.js';
import { gateAsks } from './office-gate.js';
import { requestAsks } from './site-requests.js';

/* Questions that need someone's input (sql/037_core_asks.sql).
 *
 * A question is a comment on a Work item (kind question or approval, state
 * open). It waits on MK when nothing is said, on a person on the team
 * (ask_person_id), or on someone outside (ask_name). An older item marked
 * waiting-on-mk with no question written down counts as one too; its id is
 * the item's.
 *
 *   openAsks    what waits on this person (questions, emails the assistants wrote and, for MK, go-live asks from the
 *               office's gate, lib/office-gate.js), what they passed on, and what was
 *               answered in the last two days (an answer can be taken back
 *               until it has been acted on)
 *   answer, reopen, ask
 *               'mine' takes it on: a task for whoever says it, on the same list (sql/040 ask_take)
 *               'later' puts it off until a day; nobody is told, it only comes back
 *   makeLink    a private link for someone outside, with the words they see
 *   readLink, replyLink   what that link opens: no sign-in, only those words
 *   useReply    the team takes an outside reply as the answer
 *
 * An outside reply never answers a question by itself: it is shown to the
 * team, who use it or not. Words from outside are information, and an
 * assistant acts on answers.
 *
 * Every function takes an optional db so tests can pass a fake.
 */

const DB = { select, insert, patch, rpc };
const bad = (message, status = 400) => json(status, { error: message });
const COLS = 'id,item_id,author_person_id,author_name,kind,bot,headline,bullets,about,deadline,state,options,ask_person_id,ask_name,created_at,answer,answered_by,answered_at,acted_at,body,taken_item_id,snoozed_until';
const LINK_COLS = 'id,comment_id,to_name,question,details,options,from_name,created_by,created_at,expires_at,opened_at,replied_at,reply,revoked_at';
const ACTIONS = ['answer', 'approve', 'deny', 'skip', 'resolve', 'mine', 'later'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const nyDay = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(t));
const TAG = 'waiting-on-mk';
const hashOf = (token) => createHash('sha256').update(token).digest('hex');
const inList = (ids) => `in.(${[...new Set(ids)].join(',')})`;
const listOf = (v, max, len) => (Array.isArray(v) ? v : []).map((s) => clean(s, len)).filter(Boolean).slice(0, max);

async function mkId(db) {
  try { return await db.rpc('core', 'hub_mk', {}) || null; } catch (e) { console.error('hub_mk failed', e && e.message); return null; }
}

/** The assistants by code, for their names: ea is Sloane. */
export async function agentNames(codes, db = DB) {
  const want = [...new Set(codes.filter((c) => /^[a-z0-9_]{2,24}$/.test(String(c || ''))))];
  if (!want.length) return {};
  try { return Object.fromEntries((await db.select('core', 'agents', `select=code,name,title&code=in.(${want.join(',')})`) || []).map((a) => [a.code, { name: a.name, title: a.title || '' }])); }
  catch (e) { console.error('agent names failed', e && e.message); return {}; }
}
/** Which assistant wrote a comment: its bot, or the code in "EA (AI assistant)". */
export const botOf = (c) => c.bot || (/^([A-Z0-9_]{2,24}) \(AI assistant\)$/.exec(c.author_name || '') || [])[1]?.toLowerCase() || null;

/** The items behind some asks, with whether this person may open each. */
async function itemsOf(session, ids, db) {
  if (!ids.length) return new Map();
  const items = await db.select('core', 'work_items', `select=id,title,project_id,due_at,closed,archived,tags,fields,created_at&id=${inList(ids)}`) || [];
  const projects = items.length ? await db.select('core', 'work_projects', `select=id,name,space_id,archived&id=${inList(items.map((i) => i.project_id))}`) || [] : [];
  const spaces = projects.length ? await db.select('core', 'work_spaces', `select=*&id=${inList(projects.map((p) => p.space_id))}`) || [] : [];
  return new Map(items.map((i) => {
    const p = projects.find((x) => x.id === i.project_id);
    const s = p && spaces.find((x) => x.id === p.space_id);
    return [i.id, { ...i, project: p, live: Boolean(p) && !p.archived && !i.archived, sees: Boolean(s) && canSeeSpace(session, s) }];
  }));
}

const linkShape = (l) => ({ id: l.id, to: l.to_name, sent_at: l.created_at, expires_at: l.expires_at, opened_at: l.opened_at, replied_at: l.replied_at, reply: l.reply, over: Boolean(l.revoked_at) || Date.parse(l.expires_at) <= Date.now() });

async function linksOf(ids, db) {
  if (!ids.length) return [];
  try { return await db.select('core', 'ask_links', `select=${LINK_COLS}&comment_id=${inList(ids)}&order=created_at.desc`) || []; }
  catch (e) { console.error('ask links failed', e && e.message); return []; }
}

/** The newest link of a question that still says something: a reply, or one still open. */
const lastLink = (links, id) => { const mine = links.filter((l) => l.comment_id === id && !l.revoked_at); const l = mine.find((x) => x.replied_at) || mine[0]; return l ? linkShape(l) : null; };

function shape(c, it, agents, links, names) {
  const code = botOf(c);
  return {
    id: c.id, kind: c.kind, question: c.headline || clean(c.body, 300), why: listOf(c.bullets, 3, 200), about: c.about || null,
    options: listOf(c.options, 6, 80), deadline: c.deadline || null, asked_at: c.created_at,
    by: code && agents[code] ? { code, ...agents[code], ai: true } : { name: code ? c.author_name.replace(/ \(AI assistant\)$/, '') : c.author_name || 'Someone', title: '', ai: Boolean(code) },
    item: it && it.sees ? { id: it.id, title: it.title, project_id: it.project_id, project: it.project.name, due_at: it.due_at } : null,
    waits_on: c.ask_name ? { name: c.ask_name, outside: true } : c.ask_person_id ? { id: c.ask_person_id, name: names.get(c.ask_person_id) || 'Someone on the team' } : { name: 'MK' },
    link: lastLink(links, c.id), until: c.snoozed_until && Date.parse(c.snoozed_until) > Date.now() ? c.snoozed_until : null
  };
}

/** Emails the assistants wrote, waiting for a super admin's OK (sql/039 hub_email): cards like any other question. */
async function draftEmails(sa, session, db) {
  if (!sa) return [];
  let rows = [];
  try { rows = await db.select('core', 'messages', 'select=id,to_addr,from_addr,sender_name,reply_to,subject,body,brand,purpose,drafted_by,about,clickup_id,created_at,error&status=eq.draft&channel=eq.email&order=created_at.asc&limit=100') || []; }
  catch (e) { console.error('draft emails failed', e && e.message); return []; }
  if (!rows.length) return [];
  const [agents, senders] = await Promise.all([agentNames(rows.map((r) => r.drafted_by), db), brands(db)]);
  // Where replies will go, as lib/brand-mail.js sends it: the brand's inbox now, else whoever says yes.
  const replies = (r) => (senders.find((b) => b.slug === r.brand) || {}).reply_to || r.reply_to || session.email || '';
  const ids = [...new Set(rows.map((r) => r.clickup_id).filter(Boolean))];
  const records = ids.length ? await db.select('core', 'tasks', `select=clickup_id,name&clickup_id=in.(${ids.map(encodeURIComponent).join(',')})`) || [] : [];
  return rows.map((r) => {
    const who = (records.find((t) => t.clickup_id === r.clickup_id) || {}).name || '';
    return {
      id: r.id, kind: 'email', question: `Send this email to ${who || r.to_addr}?`, why: [], about: r.about || null, options: [], deadline: null, asked_at: r.created_at,
      by: agents[r.drafted_by] ? { code: r.drafted_by, ...agents[r.drafted_by], ai: true } : { name: 'An assistant', title: '', ai: true },
      item: null, waits_on: { name: 'MK' }, link: null,
      email: { from: `${r.sender_name} <${r.from_addr}>`, to: r.to_addr, reply_to: replies(r), subject: r.subject, body: r.body, marketing: r.purpose === 'marketing', trouble: r.error || '' }
    };
  });
}

/** What waits on this person; what they (or, for a super admin, the team) asked of others; and what was just answered. */
export async function openAsks(session, { db = DB, now = Date.now(), gates = gateAsks } = {}) {
  const sa = session.role === 'super_admin';
  // Another database, so it's read beside the rest and never holds it up for long.
  const gate = gates(session).catch(() => ({ asks: [], down: true }));
  const me = session.personId || '00000000-0000-0000-0000-000000000000';
  const open = (await db.select('core', 'work_comments', `select=${COLS}&state=eq.open&kind=in.(question,approval)&order=created_at.asc&limit=500`) || []);
  const forMe = (c) => (c.ask_person_id ? c.ask_person_id === me : !c.ask_name && sa);
  const putOff = (c) => Boolean(c.snoozed_until) && Date.parse(c.snoozed_until) > now;
  const mine = open.filter((c) => forMe(c) && !putOff(c));
  const later = open.filter((c) => forMe(c) && putOff(c));
  const others = open.filter((c) => !forMe(c) && (c.ask_name || c.ask_person_id) && (sa || c.author_person_id === me));
  const since = new Date(now - 2 * 864e5).toISOString();
  const done = (await db.select('core', 'work_comments', `select=${COLS}&kind=in.(question,approval)&answered_at=gte.${encodeURIComponent(since)}&order=answered_at.desc&limit=30`) || []).filter(forMe);
  // Marked as waiting on MK, with nothing written down to answer.
  const tagged = sa ? (await db.select('core', 'work_items', `select=id,title,tags,fields,created_at,due_at,closed,archived,project_id&closed=eq.false&archived=eq.false&tags=cs.{${TAG}}&order=created_at.asc&limit=100`) || []).filter((i) => (i.tags || []).includes(TAG) && !open.some((c) => c.item_id === i.id)) : [];
  const items = await itemsOf(session, [...open, ...done].map((c) => c.item_id).concat(tagged.map((i) => i.id)), db);
  const live = (c) => { const it = items.get(c.item_id); return Boolean(it && it.live); };
  const links = await linksOf([...mine, ...others].map((c) => c.id), db);
  const notes = tagged.length ? await db.select('core', 'work_comments', `select=item_id,author_name,bot,body,headline,kind,created_at&item_id=${inList(tagged.map((i) => i.id))}&order=created_at.desc&limit=400`) || [] : [];
  const agents = await agentNames([...open, ...done].map(botOf).concat(tagged.map((i) => i.fields && i.fields.office_bot)), db);
  const people = [...new Set(others.map((c) => c.ask_person_id).filter(Boolean))];
  const names = new Map((people.length ? await db.select('core', 'people', `select=id,full_name&id=${inList(people)}`) || [] : []).map((p) => [p.id, p.full_name]));
  const card = (c) => shape(c, items.get(c.item_id), agents, links, names);
  const older = tagged.filter((i) => live({ item_id: i.id })).map((i) => {
    const code = (i.fields && i.fields.office_bot) || null;
    return {
      id: i.id, kind: 'waiting', question: i.title, why: [], about: null, options: [], deadline: i.due_at, asked_at: i.created_at,
      by: code && agents[code] ? { code, ...agents[code], ai: true } : { name: 'The team', title: '', ai: true },
      item: { id: i.id, title: i.title, project_id: i.project_id, project: items.get(i.id).project.name, due_at: i.due_at },
      waits_on: { name: 'MK' }, link: null, notes: notes.filter((n) => n.item_id === i.id).slice(0, 6).map((n) => ({ body: n.body, created_at: n.created_at }))
    };
  });
  // Client site requests that need MK's yes: to start, or to go live (lib/site-requests.js).
  const [emails, office, sites] = await Promise.all([draftEmails(sa, session, db), gate, sa ? requestAsks(session, { db: db.rpc ? db : { ...db, rpc } }).catch((e) => { console.error('site requests not read', e && e.message); return []; }) : []]);
  // Replies from outside first, then what has a date, soonest first, then the oldest.
  const when = (a) => (a.link && a.link.replied_at ? 0 : a.deadline ? Date.parse(a.deadline) : 8e15 + Date.parse(a.asked_at));
  return {
    office_down: office.down,
    asks: [...mine.filter(live).map(card), ...older, ...emails, ...office.asks, ...sites].sort((a, b) => when(a) - when(b)),
    later: later.filter(live).map(card).sort((a, b) => Date.parse(a.until) - Date.parse(b.until)),
    others: others.filter(live).map(card).sort((a, b) => when(a) - when(b)),
    recent: done.filter(live).slice(0, 12).map((c) => ({ ...card(c), state: c.state, answer: c.answer, answered_by: c.answered_by, answered_at: c.answered_at, taken: c.taken_item_id || null, can_change: !c.acted_at }))
  };
}

/** How many questions wait on this person: for the count in the menu. */
export async function askCount(session, opts) { return (await openAsks(session, opts)).asks.length; }

/** One item's open questions, as cards, with whether this person may answer each; and the names of the assistants who wrote on it. */
export async function asksOnItem(session, item, comments, { db = DB } = {}) {
  let open = [];
  try { open = await db.select('core', 'work_comments', `select=${COLS}&item_id=eq.${item.id}&state=eq.open&kind=in.(question,approval)&order=created_at.asc&limit=50`) || []; }
  catch (e) { console.error('asks failed', e && e.message); }
  const codes = comments.map(botOf).concat(item.fields && item.fields.office_bot, item.recorded_by);
  const agents = await agentNames(codes, db);
  const links = await linksOf(open.map((c) => c.id), db);
  const people = open.map((c) => c.ask_person_id).filter(Boolean);
  const names = new Map((people.length ? await db.select('core', 'people', `select=id,full_name&id=${inList(people)}`) || [] : []).map((p) => [p.id, p.full_name]));
  const cards = open.map((c) => ({ ...shape(c, null, agents, links, names), can_answer: mayAnswer(session, c) }));
  if (!cards.length && (item.tags || []).includes(TAG) && !item.closed) {
    const code = item.fields && item.fields.office_bot;
    cards.push({
      id: item.id, kind: 'waiting', question: item.title, why: [], about: null, options: [], deadline: item.due_at, asked_at: item.created_at,
      by: code && agents[code] ? { code, ...agents[code], ai: true } : { name: 'The team', title: '', ai: true }, item: null, waits_on: { name: 'MK' }, link: null,
      notes: comments.slice().sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 6).map((n) => ({ body: n.body, created_at: n.created_at })),
      can_answer: session.role === 'super_admin'
    });
  }
  return { asks: cards, agents };
}

async function findAsk(session, id, db) {
  if (!UUID_RE.test(String(id || ''))) throw bad('Which question?');
  const [c] = await db.select('core', 'work_comments', `select=${COLS}&id=eq.${id}`) || [];
  if (c) {
    if (!['question', 'approval'].includes(c.kind)) throw bad('That isn’t a question.');
    return c;
  }
  const { item } = await loadItem(session, id, db);
  if (!(item.tags || []).includes(TAG)) throw bad('Nothing on that task is waiting for an answer.', 404);
  return { id: item.id, item_id: item.id, older: true, ask_person_id: null, ask_name: null, author_person_id: null };
}
/** Who may answer: the person it waits on, or a super admin; for someone outside, also whoever asked. */
function mayAnswer(session, c) {
  if (session.role === 'super_admin') return true;
  if (c.ask_person_id) return c.ask_person_id === session.personId;
  return Boolean(c.ask_name) && c.author_person_id === session.personId;
}
const nameOf = async (session, db) => (session.personId && session.personId === await mkId(db) ? 'MK' : clean(session.fullName || session.email, 80) || 'Someone');
const said = (e, fallback) => { const m = String((e && (e.body || e.message)) || '').match(/(?:office|hub): ([^"\\]+)/); return bad(m ? m[1].trim() : fallback); };

export async function answer(session, body, { db = DB } = {}) {
  const c = await findAsk(session, body.id, db);
  if (!mayAnswer(session, c)) throw bad('This one is waiting on someone else.', 403);
  const action = String(body.action || 'answer').toLowerCase();
  if (!ACTIONS.includes(action)) throw bad('Answer it, approve it, say no, skip it, put it off, take it on or resolve it.');
  if (action === 'later') return putOffTo(session, c, body, db);
  if (action === 'mine') return take(session, c, body, db);
  const text = cleanBlock(String(body.text || ''), 4000).trim();
  if (action === 'answer' && !text) throw bad('Write the answer first.');
  let out;
  try { out = await db.rpc('core', 'ask_answer', { p_id: c.id, p_answer: text || null, p_source: 'core', p_action: action, p_name: await nameOf(session, db), p_person: session.personId || null }); }
  catch (e) { throw said(e, 'MKC Core did not take the answer. Try again.'); }
  if (out && out.ok && c.author_person_id && c.author_person_id !== session.personId) {
    await notify([c.author_person_id], { kind: 'work', title: `${session.fullName || 'Someone'} answered`, body: `${c.headline || ''}: ${out.answer || ''}`, url: `/#/work/i/${c.item_id}` }, { db }).catch(() => null);
  }
  return { done: Boolean(out && out.ok), already: Boolean(out && out.already), state: (out && out.state) || null, id: (out && out.id) || c.id };
}

/** Puts a question off: it leaves their list until 8 that morning (New York). An empty day brings it back now. */
async function putOffTo(session, c, body, db, now = Date.now()) {
  if (c.older) throw bad('This one can’t be put off. Answer it, or say nothing is needed.');
  if (c.state !== 'open') return { done: false, already: true, state: c.state, id: c.id };
  const day = String(body.until || '');
  if (day && (!DAY.test(day) || Number.isNaN(Date.parse(day)) || day <= nyDay(now) || Date.parse(day) > now + 90 * 864e5)) throw bad('Choose a day from tomorrow on, within three months.');
  // 13:00 UTC is 8 or 9 in the morning in New York.
  const until = day ? `${day}T13:00:00Z` : null;
  await db.patch('core', 'work_comments', `id=eq.${c.id}&state=eq.open`, { snoozed_until: until });
  return { done: true, already: false, state: 'open', id: c.id, until };
}

/** "I'll do it": answers the question and makes the task, both or neither (core.ask_take). */
async function take(session, c, body, db) {
  if (!session.personId) throw bad('Your profile isn’t set up yet. Sign out and back in.');
  const { item } = await loadItem(session, c.item_id, db);
  const due = String(body.due || '');
  if (due && (!DAY.test(due) || Number.isNaN(Date.parse(due)))) throw bad('Choose the day again.');
  if (due && due < nyDay(Date.now())) throw bad('That day has passed. Choose today or later.');
  let out;
  try {
    out = await db.rpc('core', 'ask_take', {
      p_id: c.id, p_title: clean(body.title, 300) || null, p_due: due || null, p_note: cleanBlock(String(body.text || ''), 2000).trim() || null,
      p_prep: body.prep !== false, p_name: await nameOf(session, db), p_person: session.personId, p_source: 'core'
    });
  } catch (e) { throw said(e, 'MKC Core couldn’t make your task. Try again.'); }
  if (out && out.ok && c.author_person_id && c.author_person_id !== session.personId) {
    await notify([c.author_person_id], { kind: 'work', title: `${session.fullName || 'Someone'} is doing it`, body: `${c.headline || item.title}${due ? `: by ${new Date(`${due}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })}` : ''}`, url: `/#/work/i/${c.item_id}` }, { db }).catch(() => null);
  }
  return { done: Boolean(out && out.ok), already: Boolean(out && out.already), state: (out && out.state) || null, id: (out && out.id) || c.id, task: (out && out.task) || null, answer: (out && out.answer) || '', prep: Boolean(out && out.prep) };
}

export async function reopen(session, body, { db = DB } = {}) {
  const c = await findAsk(session, body.id, db);
  if (!mayAnswer(session, c)) throw bad('This one is waiting on someone else.', 403);
  try { await db.rpc('core', 'ask_reopen', { p_id: c.id, p_name: await nameOf(session, db), p_person: session.personId || null }); }
  catch (e) { throw said(e, 'MKC Core could not take the answer back.'); }
  return { done: true };
}

/** A person asks for input on an item: of MK, of someone on the team, or of someone outside. */
export async function ask(session, body, { db = DB } = {}) {
  const { item } = await loadItem(session, body.item, db);
  const question = clean(body.question, 160);
  if (!question) throw bad('Write the question first.');
  const options = listOf(body.options, 6, 80);
  if (options.length === 1) throw bad('Give at least two choices, or none.');
  const outside = clean(body.outside, 80);
  let person = null;
  if (!outside) {
    if (!UUID_RE.test(String(body.person || ''))) throw bad('Choose who you need it from.');
    const [p] = await db.select('core', 'people', `select=id,full_name,email,active&id=eq.${body.person}`) || [];
    if (!p || !p.active || /@assistants\.mkc\.invalid$/i.test(p.email || '')) throw bad('Choose someone on the team.');
    person = p.id;
  }
  const why = listOf(String(body.why || '').split('\n'), 3, 200);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(body.deadline || '')) ? `${body.deadline}T22:00:00Z` : null;
  const [row] = await db.insert('core', 'work_comments', {
    item_id: item.id, author_person_id: session.personId || null, author_name: clean(session.fullName || session.email, 120),
    body: [question, ...why.map((w) => `• ${w}`)].join('\n'), kind: body.kind === 'approval' ? 'approval' : 'question', headline: question, bullets: why,
    state: 'open', options: options.length ? options : null, deadline: day, ask_person_id: person && person !== await mkId(db) ? person : null, ask_name: outside || null
  });
  await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'work', action: 'ask', entity: 'work_item', entity_id: item.id, detail: { question: row && row.id, outside: Boolean(outside) } });
  if (person && person !== session.personId) await notify([person], { kind: 'input', title: `${session.fullName || 'Someone'} needs your input`, body: question, url: `/#/work/i/${item.id}` }, { db }).catch(() => null);
  return { id: row && row.id };
}

/* ---------- someone outside ---------- */

/** A private link to one question. The words are the sender's own; the item, its title and its log never leave. */
export async function makeLink(session, body, { db = DB, now = Date.now() } = {}) {
  const c = await findAsk(session, body.id, db);
  if (c.older) throw bad('Write the question first: use Ask for Input on the task.');
  if (!mayAnswer(session, c)) throw bad('This one is waiting on someone else.', 403);
  if (c.state !== 'open') throw bad('That question has been answered already.');
  const to = clean(body.to, 80);
  const question = clean(body.question, 300);
  if (!to) throw bad('Who is it for?');
  if (!question) throw bad('Write what they’ll be asked.');
  const options = listOf(body.options, 6, 80);
  if (options.length === 1) throw bad('Give at least two choices, or none.');
  const days = Math.min(Math.max(Number(body.days) || 14, 1), 60);
  const token = randomBytes(24).toString('base64url');
  // One link at a time: a new one ends the one before, unless it has a reply to read.
  await db.patch('core', 'ask_links', `comment_id=eq.${c.id}&revoked_at=is.null&replied_at=is.null`, { revoked_at: new Date(now).toISOString() });
  const [row] = await db.insert('core', 'ask_links', {
    comment_id: c.id, to_name: to, question, details: cleanBlock(String(body.details || ''), 4000).trim(), options,
    from_name: clean(body.from, 80) || clean(session.fullName || '', 80), token_hash: hashOf(token), created_by: session.personId || null, expires_at: new Date(now + days * 864e5).toISOString()
  });
  await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'work', action: 'ask_link', entity: 'work_item', entity_id: c.item_id, detail: { question: c.id, to, days } });
  return { token, link: linkShape(row) };
}

export async function endLink(session, body, { db = DB } = {}) {
  const [l] = UUID_RE.test(String(body.link || '')) ? await db.select('core', 'ask_links', `select=${LINK_COLS}&id=eq.${body.link}`) || [] : [];
  if (!l) throw bad('That link wasn’t found.', 404);
  if (!mayAnswer(session, await findAsk(session, l.comment_id, db))) throw bad('This one is waiting on someone else.', 403);
  await db.patch('core', 'ask_links', `id=eq.${l.id}`, { revoked_at: new Date().toISOString() });
  return { done: true };
}

/** The team takes an outside reply as the answer. */
export async function useReply(session, body, { db = DB } = {}) {
  const [l] = UUID_RE.test(String(body.link || '')) ? await db.select('core', 'ask_links', `select=${LINK_COLS}&id=eq.${body.link}`) || [] : [];
  if (!l || !l.reply) throw bad('There’s no reply to use yet.', 404);
  const c = await findAsk(session, l.comment_id, db);
  if (!mayAnswer(session, c)) throw bad('This one is waiting on someone else.', 403);
  let out;
  try { out = await db.rpc('core', 'ask_answer', { p_id: c.id, p_answer: l.reply, p_source: 'link', p_action: 'answer', p_name: clean(`${l.to_name}, passed on by ${await nameOf(session, db)}`, 80), p_person: session.personId || null }); }
  catch (e) { throw said(e, 'MKC Core did not take the answer. Try again.'); }
  return { done: Boolean(out && out.ok), already: Boolean(out && out.already) };
}

async function byToken(token, db, now) {
  const gone = () => bad('This link has ended. Ask whoever sent it for a new one.', 404);
  if (!/^[A-Za-z0-9_-]{32}$/.test(String(token || ''))) throw gone();
  const [l] = await db.select('core', 'ask_links', `select=${LINK_COLS}&token_hash=eq.${hashOf(token)}`) || [];
  if (!l || l.revoked_at || Date.parse(l.expires_at) <= now) throw gone();
  const [c] = await db.select('core', 'work_comments', `select=id,item_id,state,headline,author_person_id&id=eq.${l.comment_id}`) || [];
  if (!c) throw gone();
  return { l, c };
}

/** What the link opens: the words written for them, and their own reply once it's in. Nothing else about the work. */
export async function readLink(token, { db = DB, storage, now = Date.now() } = {}) {
  const { l, c } = await byToken(token, db, now);
  if (!l.opened_at) await db.patch('core', 'ask_links', `id=eq.${l.id}`, { opened_at: new Date(now).toISOString() });
  const files = await filesFor({ role: 'none', personId: null }, { id: c.item_id }, [l.details], { db, ...(storage ? { storage } : {}) });
  return { to: l.to_name, from: l.from_name, question: l.question, details: l.details, options: listOf(l.options, 6, 80), files, reply: l.reply || null, closed: !l.reply && c.state !== 'open' };
}

export async function replyLink(token, body, { db = DB, now = Date.now() } = {}) {
  const { l, c } = await byToken(token, db, now);
  if (l.reply) throw bad('Your answer is already in. Thank you.', 409);
  if (c.state !== 'open') throw bad('This has been settled already. Thank you.', 409);
  const options = listOf(l.options, 6, 80);
  const choice = options.includes(body.choice) ? body.choice : '';
  const text = cleanBlock(String(body.text || ''), 3000).trim();
  if (!choice && !text) throw bad(options.length ? 'Pick one, or write your answer.' : 'Write your answer first.');
  const reply = [choice, text].filter(Boolean).join('\n\n');
  const took = await db.patch('core', 'ask_links', `id=eq.${l.id}&replied_at=is.null`, { reply, replied_at: new Date(now).toISOString() });
  if (Array.isArray(took) && !took.length) throw bad('Your answer is already in. Thank you.', 409);
  await db.insert('core', 'work_comments', { item_id: c.item_id, author_name: `${l.to_name} (by private link)`, body: `${l.question}\n\n${reply}` });
  const tell = [l.created_by, c.author_person_id].filter(Boolean);
  if (tell.length) await notify(tell, { kind: 'input', title: `${l.to_name} replied`, body: `${l.question}: ${choice || text}`, url: `/#/work/i/${c.item_id}` }, { db }).catch(() => null);
  return { done: true };
}
