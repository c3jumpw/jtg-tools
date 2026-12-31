import { select, insert, patch, rpc, json, clean, cleanBlock, UUID_RE } from './core.js';
import { activeCompaniesFor } from './directory.js';
import { auditClient } from './audit.js';
import { STORAGE, MAX_FILES, addEvent, inLine, isId, needsMk, readFile, readMarks, saveBoard, sniff, startFile, finishFile, tell, versionKey, wordsKey } from './request-kit.js';

/* Site requests, the client's side (sql/062). One person, several accounts: the
 * list, the pages to pick from and the "three at a time" all count across every
 * company they belong to that has requests switched on.
 *
 * The server takes the company from the page they picked. The browser never
 * says which company something is for. Whatever isn't theirs, is gone, is made
 * up or is switched off gets one and the same answer: not available.
 *
 * Only owners and members ask, confirm and approve; a viewer reads. A yes
 * carries the words or the version that was on screen. If that has changed, the
 * new one comes back and they are asked again.
 *
 * What leaves here: never the code's address or folder, an exact version, who
 * on the team said what to whom, a price or a monthly count. */

const DB = { select, insert, patch, rpc };
const DAY = 864e5;
const iso = (t) => new Date(t).toISOString();
const enc = encodeURIComponent;
const bad = (error, status = 400) => json(status, { error });
export const gone = () => json(404, { error: 'That isn’t available.' });
const COLS = 'id,company_id,contact_id,number,site_id,page_id,title,body,instead,need_by,urgent,status,waiting_on,size,ask_first,readback,question,choices,answer,readback_at,confirmed_at,preview_ref,checked_ref,approved_ref,release_ok_ref,live_ref,live_at,closed_why,created_at,updated_at';

/** The person's companies with requests on, or the one answer for everything else. */
export async function requestCompanies(client, db = DB) {
  const mine = await activeCompaniesFor(client.contactId, {}, db);
  if (!mine.length) throw gone();
  const on = await db.select('frontrow', 'companies', `select=id,name,organization_id,max_open&id=in.(${mine.map((c) => c.id).join(',')})&requests_on=eq.true&active=eq.true`) || [];
  if (!on.length) throw gone();
  return on.map((c) => ({ ...c, role: mine.find((m) => m.id === c.id).role })).sort((a, b) => a.name.localeCompare(b.name));
}
const canAct = (c) => ['owner', 'member'].includes(c.role);
const mayAct = (c) => { if (!canAct(c)) throw bad('You can read this request. Someone who owns this account can answer it.', 403); };

const inList = (rows, key) => [...new Set(rows.map((r) => r[key]).filter(Boolean))].join(',');
async function places(companies, db) {
  const sites = await db.select('frontrow', 'sites', `select=id,company_id,name,url,active,sort&company_id=in.(${companies.map((c) => c.id).join(',')})&order=sort.asc,name.asc`) || [];
  const pages = sites.length ? await db.select('frontrow', 'site_pages', `select=id,site_id,title,path,always_ask,shot_path,active,sort&site_id=in.(${inList(sites, 'id')})&order=sort.asc,title.asc`) || [] : [];
  return { sites, pages };
}
const address = (s, p) => `${s.url.replace(/\/+$/, '')}${p.path}`.replace(/^https:\/\//, '').replace(/\/$/, '');

/** Every open request a person has, for who is in line. */
const openOf = (contactId, db) => db.select('frontrow', 'requests', `select=id,company_id,contact_id,status,urgent,size,created_at&contact_id=eq.${contactId}&status=not.in.(live,closed)&limit=1000`);
async function lineFor(requests, companies, db) {
  const ids = [...new Set(requests.map((r) => r.contact_id).filter(Boolean))];
  const max = new Map(companies.map((c) => [c.id, c.max_open])), out = new Set();
  for (const id of ids) for (const r of inLine(await openOf(id, db) || [], (x) => max.get(x.company_id) ?? 3)) out.add(r);
  return out;
}

/** Whose turn it is, in the client's words. */
const turnOf = (r) => (r.status === 'received' && r.waiting_on === 'client' && r.readback_at ? 'readback' : r.status === 'ready' && r.waiting_on === 'client' ? 'review' : null);
const nameOf = (r) => r.title || clean(String(r.body).replace(/\s+/g, ' '), 70);

function shape(r, { company, site, page, line }) {
  return {
    id: r.id, number: r.number, title: nameOf(r), company: company.name, page: page ? page.title : '', address: site && page ? address(site, page) : '',
    status: r.status, turn: turnOf(r), approved: Boolean(r.status === 'ready' && r.approved_ref), inLine: line.has(r.id), urgent: r.urgent, at: r.created_at, liveAt: r.live_at
  };
}

/** The Requests tab: where a change can be asked for, and every request of theirs in one list. */
export async function overview(client, { db = DB } = {}) {
  const companies = await requestCompanies(client, db);
  const { sites, pages } = await places(companies, db);
  const rows = await db.select('frontrow', 'requests', `select=${COLS}&company_id=in.(${companies.map((c) => c.id).join(',')})&order=created_at.desc&limit=300`) || [];
  const line = await lineFor(rows, companies, db);
  const asks = companies.filter(canAct);
  const mine = (await openOf(client.contactId, db) || []).filter((r) => companies.some((c) => c.id === r.company_id));
  return {
    canAsk: asks.length > 0, open: mine.length, atOnce: Math.max(...companies.map((c) => c.max_open)),
    sites: sites.filter((s) => s.active && asks.some((c) => c.id === s.company_id)).map((s) => ({
      id: s.id, name: s.name, company: companies.find((c) => c.id === s.company_id).name,
      pages: pages.filter((p) => p.site_id === s.id && p.active).map((p) => ({ id: p.id, title: p.title, address: address(s, p), picture: Boolean(p.shot_path) }))
    })).filter((s) => s.pages.length),
    requests: rows.map((r) => shape(r, { company: companies.find((c) => c.id === r.company_id), site: sites.find((s) => s.id === r.site_id), page: pages.find((p) => p.id === r.page_id), line }))
  };
}

/** One request this person may see, with its company; else the one answer. */
async function load(client, id, db) {
  if (!isId(id)) throw gone();
  const companies = await requestCompanies(client, db);
  const [r] = await db.select('frontrow', 'requests', `select=${COLS}&id=eq.${id}&company_id=in.(${companies.map((c) => c.id).join(',')})`) || [];
  if (!r) throw gone();
  return { r, company: companies.find((c) => c.id === r.company_id), companies };
}
const filesOf = (id, db) => db.select('frontrow', 'files', `select=id,kind,name,type,marks,created_at&request_id=eq.${id}&state=eq.ready&removed_at=is.null&order=created_at.asc`);

/** What happened, in words for the client. Ours to them, and theirs to us; nothing internal. */
const LINES = { sent: 'You sent this request', confirmed: 'You said yes', approved: 'You approved it', live: 'It went live', readback: 'We read it back to you', undone: 'We put the old version back' };
function lineOf(e, who) {
  const own = e.contact_id ? who.get(e.contact_id) || 'Someone on your side' : null;
  if (e.kind === 'message') return { text: e.body, from: own || 'Your team', message: true };
  if (e.kind === 'change_asked') return { text: e.body, from: own, message: true, lead: 'Asked for a change' };
  if (e.kind === 'answer') return { text: e.body, from: own, message: true, lead: 'Corrected the read-back' };
  if (e.kind === 'status') return e.to_status === 'in_progress' ? { text: 'We started' } : e.to_status === 'ready' ? { text: 'Before and after are ready' } : null;
  if (e.kind === 'closed') return { text: `Closed: ${e.body}` };
  return LINES[e.kind] ? { text: own && own !== 'You' ? LINES[e.kind].replace(/^You /, `${own} `) : LINES[e.kind] } : null;
}

export async function detail(client, id, { db = DB } = {}) {
  const { r, company, companies } = await load(client, id, db);
  const { sites, pages } = await places([company], db);
  const site = sites.find((s) => s.id === r.site_id), page = pages.find((p) => p.id === r.page_id);
  const [files, events, line] = await Promise.all([
    filesOf(r.id, db),
    db.select('frontrow', 'request_events', `select=id,kind,to_status,body,contact_id,client_sees,at&request_id=eq.${r.id}&order=id.asc&limit=500`),
    lineFor([r], companies, db)
  ]);
  const shown = (events || []).filter((e) => e.client_sees || e.contact_id);
  const ids = inList(shown, 'contact_id');
  const names = new Map((ids ? await db.select('frontrow', 'contacts', `select=id,full_name&id=in.(${ids})`) || [] : []).map((c) => [c.id, c.id === client.contactId ? 'You' : c.full_name || 'Someone on your side']));
  const turn = turnOf(r), reviewable = ['ready', 'live'].includes(r.status);
  const pick = (kind) => { const f = (files || []).filter((x) => x.kind === kind).at(-1); return f ? { id: f.id } : null; };
  return {
    ...shape(r, { company, site, page, line }), pageId: r.page_id, canAct: canAct(company), what: r.body, instead: r.instead, needBy: r.need_by, closedWhy: r.closed_why, answer: r.answer,
    // Only once we've shown it to them. words: exactly what is on their screen.
    readback: r.readback_at ? { text: r.readback, question: r.question, choices: r.choices || [], words: wordsKey(r) } : null,
    review: reviewable && pick('before') && pick('after') ? { before: pick('before'), after: pick('after'), version: versionKey(r) } : null,
    files: (files || []).filter((f) => ['upload', 'board'].includes(f.kind)).map((f) => ({ id: f.id, kind: f.kind, name: f.kind === 'board' ? 'Your marks' : f.name, pdf: f.type === 'application/pdf', notes: f.kind === 'board' ? (f.marks || []).filter((m) => m.k === 'note' && m.text).map((m) => m.text) : [] })),
    turn, log: shown.map((e) => { const l = lineOf(e, names); return l && { ...l, at: e.at }; }).filter(Boolean)
  };
}

/* ---------- what a client does ---------- */

const day = (v) => { const s = String(v || ''); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && iso(Date.parse(`${s}T12:00:00Z`)).slice(0, 10) === s ? s : null; };

async function send(client, b, { db, now }) {
  const companies = await requestCompanies(client, db);
  // The page decides whose request this is.
  const [page] = isId(b.pageId) ? await db.select('frontrow', 'site_pages', `select=id,site_id,title,active,always_ask&id=eq.${b.pageId}&active=eq.true`) || [] : [];
  const [site] = page ? await db.select('frontrow', 'sites', `select=id,company_id,active&id=eq.${page.site_id}&active=eq.true`) || [] : [];
  const company = site && companies.find((c) => c.id === site.company_id);
  if (!company) throw gone();
  mayAct(company);
  const what = cleanBlock(b.what, 5001).trim(), instead = cleanBlock(b.instead, 5001).trim();
  if (!what) throw bad('Tell us what should change.');
  if (what.length > 5000 || instead.length > 5000) throw bad('Keep each answer under 5,000 characters. You can add files too.');
  const need = b.needBy ? day(b.needBy) : null;
  if (b.needBy && !need) throw bad('Choose a day for “By when?”, or No rush.');
  const lately = await db.select('frontrow', 'requests', `select=id&contact_id=eq.${client.contactId}&created_at=gte.${enc(iso(now - DAY))}&limit=11`) || [];
  if (lately.length >= 10) throw bad('That’s ten requests in a day. Please send the rest tomorrow, or put them in a message on one you’ve sent.', 429);
  const [r] = await db.insert('frontrow', 'requests', [{ company_id: company.id, contact_id: client.contactId, site_id: site.id, page_id: page.id, body: what, instead, need_by: need, urgent: b.urgent === true, waiting_on: 'team' }]);
  await addEvent(db, { request_id: r.id, kind: 'sent', to_status: 'received', contact_id: client.contactId, client_sees: true });
  await auditClient(client, 'request.sent', r.id, { company_id: company.id, urgent: b.urgent === true }, db);
  return r;
}

const changed = (id) => json(409, { error: 'This has changed since you opened it. Here’s the new version.', changed: true, id });
/** Writes only if nothing happened to the request since it was read. */
async function move(db, r, changes, where = '') {
  const [row] = await db.patch('frontrow', 'requests', `id=eq.${r.id}&status=eq.${r.status}&updated_at=eq.${enc(r.updated_at)}${where}`, changes) || [];
  if (!row) throw changed(r.id);
  return row;
}

async function messagesLately(client, db, now) {
  const rows = await db.select('frontrow', 'request_events', `select=id&contact_id=eq.${client.contactId}&kind=in.(message,change_asked,answer)&at=gte.${enc(iso(now - 36e5))}&limit=31`) || [];
  if (rows.length >= 30) throw bad('That’s a lot of messages in an hour. Please wait a little.', 429);
}
const noteText = (v, ask) => { const t = cleanBlock(v, 5001).trim(); if (!t) throw bad(ask); if (t.length > 5000) throw bad('Messages are limited to 5,000 characters.'); return t; };

export async function act(client, b, { db = DB, storage = STORAGE, env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  const refuse = (m) => bad(m), opts = { db, storage, refuse };
  if (b.op === 'send') {
    const r = await send(client, b, { db, now });
    await tell({ requestId: r.id }, { db, env, fetchImpl });
    return { id: r.id };
  }
  const { r, company } = await load(client, b.id, db);
  mayAct(company);
  const by = { request_id: r.id, contact_id: client.contactId, client_sees: true };
  const done = async (action, more = {}) => { await auditClient(client, `request.${action}`, r.id, { company_id: company.id, ...more }, db); await tell({ requestId: r.id }, { db, env, fetchImpl }); return detail(client, r.id, { db }); };
  const open = () => { if (['live', 'closed'].includes(r.status)) throw bad('This request is finished. Send a new one and we’ll look at it.', 409); };

  if (b.op === 'file-start') {
    open();
    const have = await db.select('frontrow', 'files', `select=id&request_id=eq.${r.id}&kind=eq.upload&state=in.(pending,ready)&removed_at=is.null`) || [];
    // Room for the picture their marks go on, beside the five.
    if (have.length >= MAX_FILES + (b.forBoard === true ? 1 : 0)) throw bad('Five files is the most for one request.');
    return startFile({ row: { company_id: company.id, request_id: r.id, kind: 'upload', uploaded_by_contact_id: client.contactId }, name: b.name, type: b.type, size: b.size }, opts);
  }
  if (b.op === 'file-done') {
    const [f] = isId(b.fileId) ? await db.select('frontrow', 'files', `select=id,storage_path,type,state&id=eq.${b.fileId}&request_id=eq.${r.id}&kind=eq.upload&uploaded_by_contact_id=eq.${client.contactId}`) || [] : [];
    if (!f) throw gone();
    await finishFile(f, opts);
    return { done: true };
  }
  if (b.op === 'board') {
    if (r.status !== 'received') throw bad('We’re working from what you confirmed. Send a message instead.', 409);
    const marks = readMarks(b.marks);
    if (!marks) throw bad('Those marks couldn’t be saved. Use up to 40, and keep each note under 300 characters.');
    // Our picture of the page they picked, or a screenshot they added to this request.
    let path = null;
    if (b.picture === 'page') path = ((await db.select('frontrow', 'site_pages', `select=shot_path&id=eq.${r.page_id}`) || [])[0] || {}).shot_path;
    else if (isId(b.picture)) path = ((await db.select('frontrow', 'files', `select=storage_path&id=eq.${b.picture}&request_id=eq.${r.id}&kind=eq.upload&state=eq.ready&removed_at=is.null`) || [])[0] || {}).storage_path;
    const picture = path ? await readFile(path, storage) : null;
    if (!picture) throw gone();
    await saveBoard({ request: r, picture, type: sniff(picture), marks, by: client.contactId }, opts);
    return { done: true };
  }
  if (b.op === 'yes') {
    if (turnOf(r) !== 'readback' || b.words !== wordsKey(r)) throw changed(r.id);
    let answer = '';
    if (r.question) {
      answer = clean(b.answer, 500);
      if (!answer || ((r.choices || []).length && !r.choices.includes(answer))) throw bad('Answer the question first.');
    }
    const [page] = await db.select('frontrow', 'site_pages', `select=always_ask&id=eq.${r.page_id}`) || [];
    await move(db, r, { status: 'confirmed', confirmed_at: iso(now), confirmed_by: client.contactId, answer, waiting_on: needsMk(r, page) ? 'mk' : 'team' });
    // The record keeps the exact words they said yes to.
    await addEvent(db, { ...by, kind: 'confirmed', from_status: 'received', to_status: 'confirmed', body: clean([r.readback, r.question && `${r.question} ${answer}`].filter(Boolean).join('\n'), 5000) });
    return done('confirmed');
  }
  if (b.op === 'not-quite') {
    if (turnOf(r) !== 'readback' || b.words !== wordsKey(r)) throw changed(r.id);
    const text = noteText(b.text, 'Tell us what to fix.');
    await messagesLately(client, db, now);
    await move(db, r, { waiting_on: 'team', readback_at: null });
    await addEvent(db, { ...by, kind: 'answer', body: text });
    return done('corrected');
  }
  if (b.op === 'good') {
    if (turnOf(r) !== 'review' || !b.version || b.version !== versionKey(r)) throw changed(r.id);
    await move(db, r, { approved_ref: r.preview_ref, approved_at: iso(now), approved_by: client.contactId, waiting_on: 'mk' }, `&preview_ref=eq.${r.preview_ref}`);
    await addEvent(db, { ...by, kind: 'approved', body: r.preview_ref });
    return done('approved', { ref: r.preview_ref });
  }
  if (b.op === 'change') {
    if (turnOf(r) !== 'review' || !b.version || b.version !== versionKey(r)) throw changed(r.id);
    const text = noteText(b.text, 'Tell us what should be different.');
    await messagesLately(client, db, now);
    await move(db, r, { status: 'in_progress', waiting_on: 'team' });
    await addEvent(db, { ...by, kind: 'change_asked', from_status: 'ready', to_status: 'in_progress', body: text });
    return done('change_asked');
  }
  if (b.op === 'message') {
    const text = noteText(b.text, 'Write your message first.');
    await messagesLately(client, db, now);
    await addEvent(db, { ...by, kind: 'message', body: text });
    return done('message', { chars: text.length });
  }
  if (b.op === 'withdraw') {
    open();
    await move(db, r, { status: 'closed', waiting_on: null, closed_at: iso(now), closed_why: 'Withdrawn by the client' });
    await addEvent(db, { ...by, kind: 'closed', from_status: r.status, to_status: 'closed', body: 'Withdrawn by the client' });
    return done('withdrawn');
  }
  throw bad('Unknown action.');
}

/** A file this person may open: one of a request they can see, or our picture of a page they can pick. Its row, or null. */
export async function fileFor(client, { id, pageId }, { db = DB } = {}) {
  let companies;
  try { companies = await requestCompanies(client, db); } catch (e) { if (e instanceof Response) return null; throw e; }
  const mine = companies.map((c) => c.id).join(',');
  if (UUID_RE.test(String(pageId || ''))) {
    const [p] = await db.select('frontrow', 'site_pages', `select=site_id,shot_path&id=eq.${pageId}&active=eq.true`) || [];
    const [s] = p && p.shot_path ? await db.select('frontrow', 'sites', `select=id&id=eq.${p.site_id}&company_id=in.(${mine})&active=eq.true`) || [] : [];
    return s ? { path: p.shot_path, type: 'image/jpeg', name: '' } : null;
  }
  if (!UUID_RE.test(String(id || ''))) return null;
  const [f] = await db.select('frontrow', 'files', `select=id,request_id,kind,storage_path,type,name&id=eq.${id}&company_id=in.(${mine})&request_id=not.is.null&state=eq.ready&removed_at=is.null`) || [];
  if (!f) return null;
  if (['before', 'after'].includes(f.kind)) {
    const [r] = await db.select('frontrow', 'requests', `select=status&id=eq.${f.request_id}`) || [];
    if (!r || !['ready', 'live'].includes(r.status)) return null;
  }
  return { path: f.storage_path, type: f.type, name: f.name };
}
