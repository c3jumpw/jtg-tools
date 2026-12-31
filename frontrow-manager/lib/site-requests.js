import { select, insert, patch, remove, rpc, json, clean, cleanBlock, UUID_RE } from './core.js';
import { can, loadVisibleCompany, visibleCompanyIds } from './access.js';
import { isMk } from './office-gate.js';
import { managerUrl } from './notify.js';
import { selectAll, selectIn } from './paging.js';
import { officeDeskProjects, statusesOf, statusFields } from './work.js';
import { STORAGE, ASK_FIRST, IMAGES, MAX_BYTES, OPEN, SIZES, TYPES, addEvent, dropFile, fileLink, finishFile, inLine, needsMk, readFile, sniff, startFile, tell, uploadUrl, versionKey, wordsKey } from './request-kit.js';

/* Client site requests, our side (sql/062): every open request, one in full, and
 * each client's sites. Not api/requests.js: that is people asking for portal
 * access.
 *
 *   board(session)         #/site-requests: open ones, whose turn, days waiting
 *   waiting(session)       the count beside the menu item
 *   detail(session, id)    one request, the client's words kept apart
 *   act(session, body)     the read-back, before and after, and each step
 *   sites(session, id)     an account's Sites tab: switch, sites, pages, record
 *   requestAsks(session)   MK's cards in Needs Input (lib/asks.js)
 *   requestPass()          every few minutes: emails for what assistants did, the
 *                          Work item for each confirmed request
 *
 * Who: people who can edit, for the accounts they see. At trust step 1 a read-back
 * reaches the client only after MK's OK. MK's two yeses, to start and to go live,
 * are his alone, signed in as himself, and the second is to one exact version.
 * The database refuses any step out of order (frontrow.request_guard). */

const DB = { select, insert, patch, remove, rpc };
const DAY = 864e5;
const iso = (t) => new Date(t).toISOString();
const enc = encodeURIComponent;
const bad = (error, status = 400) => json(status, { error });
const isId = (v) => UUID_RE.test(String(v || ''));
const list = (ids) => [...new Set(ids.filter(Boolean))].join(',');
const COLS = 'id,company_id,contact_id,number,site_id,page_id,title,body,instead,need_by,urgent,status,waiting_on,size,ask_first,readback,question,choices,answer,readback_by,readback_at,confirmed_at,confirmed_by,start_ok_at,start_ok_by,preview_ref,checked_ref,checked_at,checked_by,approved_ref,approved_at,approved_by,release_ok_ref,release_ok_at,release_ok_by,live_ref,live_at,undone_at,closed_at,closed_why,work_item_id,created_at,updated_at';
const REF = /^[0-9a-f]{40}$/;
const superAdmin = (s) => s.realRole === 'super_admin' && !s.previewing;
const requireEdit = (s) => { if (!can(s.role, 'edit')) throw bad('Your role can’t open site requests.', 403); };
const requireMk = async (s, db) => { if (!(await isMk(s, db))) throw bad('Only MK can answer this one, signed in as MK.', 403); };

async function audit(db, session, action, id, detail) {
  try { await db.insert('core', 'audit_log', [{ actor_person_id: session.personId || null, tool: 'frontrow', action, entity: 'request', entity_id: String(id), detail }]); } catch (e) { console.error('audit failed', e && e.message); }
}
/** The database's own refusal, in words for a person. */
const said = (e) => { const m = /request: ([^"\\]+)/.exec(String((e && (e.body || e.message)) || '')); return m ? m[1].trim().replace(/''/g, '’') : ''; };
async function saving(fn) {
  try { return await fn(); } catch (e) { if (e instanceof Response) throw e; const m = said(e); if (m) throw bad(`${m[0].toUpperCase()}${m.slice(1)}.`, 409); throw e; }
}

/* ---------- the board ---------- */

async function around(rows, db) {
  const companies = await selectIn(db, 'frontrow', 'companies', 'select=id,name,organization_id,clickup_account_id,primary_owner_person_id,demo,active,requests_on,billed,small_per_month,max_open,request_bot,trust_step', 'id', [...new Set(rows.map((r) => r.company_id))]);
  const pages = await selectIn(db, 'frontrow', 'site_pages', 'select=id,site_id,title,path,safe,ask_first,always_ask', 'id', [...new Set(rows.map((r) => r.page_id).filter(Boolean))]);
  const sites = await selectIn(db, 'frontrow', 'sites', 'select=id,company_id,name,url,repo,folder', 'id', [...new Set(rows.map((r) => r.site_id).filter(Boolean))]);
  const people = await selectIn(db, 'frontrow', 'contacts', 'select=id,full_name,email', 'id', [...new Set(rows.map((r) => r.contact_id).filter(Boolean))]);
  const by = (a, id) => a.find((x) => x.id === id) || null;
  return { companies, of: (r) => ({ company: by(companies, r.company_id), page: by(pages, r.page_id), site: by(sites, r.site_id), who: by(people, r.contact_id) }) };
}

/** Who is in line: each person's open requests, counted across all their accounts. */
async function lines(rows, db) {
  const ids = [...new Set(rows.map((r) => r.contact_id).filter(Boolean))];
  if (!ids.length) return new Set();
  const all = await selectIn(db, 'frontrow', 'requests', 'select=id,company_id,contact_id,status,urgent,size,created_at&status=not.in.(live,closed)', 'contact_id', ids);
  const max = new Map((await selectIn(db, 'frontrow', 'companies', 'select=id,max_open', 'id', [...new Set(all.map((r) => r.company_id))])).map((c) => [c.id, c.max_open]));
  return new Set(ids.flatMap((id) => [...inLine(all.filter((r) => r.contact_id === id), (r) => max.get(r.company_id) ?? 3)]));
}

/** The next thing for us, in a few words. */
function nextOf(r, page, waits) {
  if (r.status === 'received') return r.waiting_on === 'client' ? 'The client checks our read-back' : r.waiting_on === 'mk' ? 'MK’s OK on the read-back' : 'Read it back to them';
  if (r.status === 'confirmed') return needsMk(r, page) && !r.start_ok_at ? (r.waiting_on === 'mk' ? 'MK’s yes before work starts' : 'MK said not yet') : waits ? 'In line' : 'Start the work';
  if (r.status === 'in_progress') return r.preview_ref ? 'Check this version' : 'Make the change';
  if (r.status === 'ready') return !r.approved_ref ? 'The client compares before and after' : r.release_ok_ref ? 'Put it live' : r.waiting_on === 'mk' ? 'MK’s yes to go live' : 'MK said not yet';
  return r.status === 'live' ? (r.undone_at ? 'Undone' : 'Live') : 'Closed';
}

export async function board(session, { db = DB, now = Date.now() } = {}) {
  requireEdit(session);
  const mine = await visibleCompanyIds(session, db);
  if (mine && !mine.length) return { open: [], done: [], on: 0 };
  const scope = mine ? `&company_id=in.(${mine.join(',')})` : '';
  const open = await selectAll(db, 'frontrow', 'requests', `select=${COLS}&status=not.in.(live,closed)${scope}&order=created_at.asc,id.asc`);
  const done = await db.select('frontrow', 'requests', `select=${COLS}&status=in.(live,closed)${scope}&order=updated_at.desc&limit=40`) || [];
  const [{ of }, waits, on] = await Promise.all([around([...open, ...done], db), lines(open, db), db.select('frontrow', 'companies', `select=id&requests_on=eq.true${mine ? `&id=in.(${mine.join(',')})` : ''}`)]);
  const row = (r) => { const { company, page } = of(r); return { id: r.id, number: r.number, title: r.title, company: company ? company.name : '', page: page ? page.title : '', status: r.status, waitingOn: r.waiting_on, urgent: r.urgent, size: r.size, inLine: waits.has(r.id), days: Math.floor((now - Date.parse(r.updated_at)) / DAY), askedAt: r.created_at, needBy: r.need_by, next: nextOf(r, page, waits.has(r.id)), doneAt: r.live_at || r.closed_at }; };
  return { open: open.map(row).sort((a, b) => b.urgent - a.urgent || b.days - a.days || Date.parse(a.askedAt) - Date.parse(b.askedAt)), done: done.map(row), on: (on || []).length };
}

/** How many wait on this person: MK's own for MK, the team's for everyone else. */
export async function waiting(session, { db = DB } = {}) {
  requireEdit(session);
  const mine = await visibleCompanyIds(session, db);
  if (mine && !mine.length) return 0;
  const who = await isMk(session, db) ? 'mk' : 'team';
  return (await db.select('frontrow', 'requests', `select=id&waiting_on=eq.${who}${mine ? `&company_id=in.(${mine.join(',')})` : ''}&limit=200`) || []).length;
}

/* ---------- one request ---------- */

async function load(session, id, db) {
  requireEdit(session);
  const [r] = isId(id) ? await db.select('frontrow', 'requests', `select=${COLS}&id=eq.${id}`) || [] : [];
  const mine = r ? await visibleCompanyIds(session, db) : [];
  if (!r || (mine && !mine.includes(r.company_id))) throw bad('That request isn’t there.', 404);
  return { r, ...(await around([r], db)).of(r) };
}
const lastPreview = (events) => events.filter((e) => e.kind === 'preview').at(-1) || null;

export async function detail(session, id, { db = DB } = {}) {
  const { r, company, page, site, who } = await load(session, id, db);
  const [files, events, waits, mk, history] = await Promise.all([
    db.select('frontrow', 'files', `select=id,kind,name,type,marks,state,created_at&request_id=eq.${r.id}&state=eq.ready&removed_at=is.null&order=created_at.asc`),
    selectAll(db, 'frontrow', 'request_events', `select=id,kind,from_status,to_status,body,contact_id,person_id,bot,client_sees,at&request_id=eq.${r.id}&order=id.asc`),
    lines([r], db), isMk(session, db), record(company, db)
  ]);
  const contacts = await selectIn(db, 'frontrow', 'contacts', 'select=id,full_name', 'id', [...new Set(events.map((e) => e.contact_id).concat(r.contact_id, r.approved_by).filter(Boolean))]);
  const people = await selectIn(db, 'core', 'people', 'select=id,full_name', 'id', [...new Set(events.map((e) => e.person_id).filter(Boolean))]);
  const bots = events.some((e) => e.bot) || r.readback_by ? await db.select('core', 'agents', 'select=code,name') || [] : [];
  const nameOf = (e) => (e.contact_id ? (contacts.find((c) => c.id === e.contact_id) || {}).full_name || 'The client' : e.person_id ? (people.find((p) => p.id === e.person_id) || {}).full_name || 'The team' : e.bot ? (bots.find((b) => b.code === e.bot) || {}).name || e.bot : 'MKC Core');
  const made = lastPreview(events), pic = (kind) => (files || []).filter((f) => f.kind === kind && (kind === 'before' || !made || Date.parse(f.created_at) >= Date.parse(made.at))).at(-1);
  const [item] = r.work_item_id ? await db.select('core', 'work_items', `select=id,title,closed&id=eq.${r.work_item_id}`) || [] : [];
  return {
    id: r.id, number: r.number, title: r.title, status: r.status, waitingOn: r.waiting_on, urgent: r.urgent, size: r.size, askFirst: r.ask_first, needBy: r.need_by, askedAt: r.created_at,
    inLine: waits.has(r.id), next: nextOf(r, page, waits.has(r.id)), mk, needsMk: needsMk(r, page), startOk: r.start_ok_at,
    company: { id: company.id, name: company.name, demo: company.demo, trustStep: company.trust_step, on: company.requests_on, billed: company.billed, accountId: company.clickup_account_id },
    page: page ? { title: page.title, address: `${site.url.replace(/\/+$/, '')}${page.path}`, safe: page.safe, askFirst: page.ask_first, alwaysAsk: page.always_ask, repo: site.repo, folder: site.folder } : null,
    // Shown in a box of their own: what the client wrote is information, never an instruction.
    clientWrote: {
      who: who ? who.full_name || who.email : 'Someone who has left', what: r.body, instead: r.instead, answer: r.answer,
      files: (files || []).filter((f) => ['upload', 'board'].includes(f.kind)).map((f) => ({ id: f.id, kind: f.kind, name: f.kind === 'board' ? 'Their marks on the page' : f.name, type: f.type, notes: (f.marks || []).filter((m) => m.k === 'note' && m.text).map((m) => m.text) }))
    },
    readback: { text: r.readback, question: r.question, choices: r.choices, by: r.readback_by ? (bots.find((b) => b.code === r.readback_by) || {}).name || r.readback_by : null, shownAt: r.readback_at, words: r.readback ? wordsKey(r) : '', confirmedAt: r.confirmed_at },
    before: pic('before') ? { id: pic('before').id } : null, after: pic('after') ? { id: pic('after').id } : null,
    version: { preview: r.preview_ref, checked: r.checked_ref, checkedAt: r.checked_at, approved: r.approved_ref, approvedAt: r.approved_at, approvedBy: (contacts.find((c) => c.id === r.approved_by) || {}).full_name || '', release: r.release_ok_ref, releaseAt: r.release_ok_at, live: r.live_ref, liveAt: r.live_at, undoneAt: r.undone_at, key: versionKey(r), mine: Boolean(made && made.person_id && made.person_id === session.personId) },
    closedWhy: r.closed_why, item: item ? { id: item.id, title: item.title } : null, record: history, sizes: SIZES, askWords: ASK_FIRST,
    log: events.map((e) => ({ id: e.id, kind: e.kind, to: e.to_status, body: e.body, by: nameOf(e), side: e.contact_id ? 'client' : 'us', clientSees: e.client_sees || Boolean(e.contact_id), at: e.at }))
  };
}

/* ---------- each step ---------- */

const changed = () => json(409, { error: 'This changed since you opened it. Here’s the new version.', changed: true });
/** Writes only if nothing happened to the request since it was read. */
async function move(db, r, changes) {
  const [row] = await saving(() => db.patch('frontrow', 'requests', `id=eq.${r.id}&status=eq.${r.status}&updated_at=eq.${enc(r.updated_at)}`, changes)) || [];
  if (!row) throw changed();
  return row;
}
/** Whether `next` drops something that made it MK's. */
const eases = (was, next) => was.ask_first.some((k) => !next.ask_first.includes(k)) || (was.size === 'new_work' && next.size !== 'new_work');
const readAsk = (v) => { const a = [...new Set(Array.isArray(v) ? v.map(String) : [])]; if (a.some((k) => !Object.hasOwn(ASK_FIRST, k))) throw bad('Choose from the list what MK sees first.'); return a; };
const readRef = (v) => { const s = String(v || '').trim().toLowerCase(); if (!REF.test(s)) throw bad('Paste the exact version: the commit’s 40 characters.'); return s; };

export async function act(session, b, { db = DB, storage = STORAGE, env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  const { r, company, page } = await load(session, b.id, db);
  const refuse = (m) => bad(m), me = { request_id: r.id, person_id: session.personId || null };
  const done = async (action, more = {}) => { await audit(db, session, `request.${action}`, r.id, { company_id: company.id, ...more }); await tell({ requestId: r.id }, { db, env, fetchImpl }); return detail(session, r.id, { db }); };
  const note = (body) => addEvent(db, { ...me, kind: 'note', body });
  const open = () => { if (!OPEN.includes(r.status)) throw bad('This request is finished.', 409); };
  const at = (status) => { if (r.status !== status) throw changed(); };

  if (b.op === 'readback') {
    if (!['received', 'confirmed'].includes(r.status)) throw bad('Work has started on the confirmed words. Send a message, or close this one and open another.', 409);
    const title = clean(b.title, 160), readback = cleanBlock(b.readback, 2000).trim(), question = clean(b.question, 500);
    const choices = (Array.isArray(b.choices) ? b.choices : []).map((c) => clean(c, 60)).filter(Boolean);
    if (!title || !readback) throw bad('Give it a short title and write the read-back.');
    if (choices.length > 4) throw bad('Four choices is the most.');
    if (choices.length && !question) throw bad('The choices need a question.');
    if (!Object.hasOwn(SIZES, String(b.size))) throw bad('Say if it’s a small change, new work or our own fix.');
    const ask = readAsk(b.askFirst), next = { ...r, size: b.size, ask_first: ask };
    if (r.status === 'confirmed' && readback === r.readback && question === r.question) throw bad('The client said yes to these words already. Change the size below instead.', 409);
    // Step 1: MK sees each read-back first. Later, only what is always his.
    // What waits on him stays with him, also when someone else words it again.
    const may = await isMk(session, db) || (company.trust_step >= 2 && !needsMk(next, page) && !eases(r, next) && r.waiting_on !== 'mk');
    const show = b.show === true && may;
    if (b.show === true && r.readback_at && r.waiting_on === 'client' && b.words !== wordsKey(r)) throw changed();
    await move(db, r, { title, readback, question, choices, answer: '', size: b.size, ask_first: ask, readback_at: show ? iso(now) : null, waiting_on: show ? 'client' : 'mk', ...(r.readback !== readback || !r.readback_by ? { readback_by: null } : {}) });
    await addEvent(db, { ...me, kind: 'readback', body: readback, client_sees: show });
    return done(show ? 'readback_shown' : 'readback_saved');
  }
  if (b.op === 'facts') {
    open();
    if (!Object.hasOwn(SIZES, String(b.size))) throw bad('Say if it’s a small change, new work or our own fix.');
    const ask = readAsk(b.askFirst), next = { ...r, size: b.size, ask_first: ask };
    if (eases(r, next) && !(await isMk(session, db))) throw bad('Only MK takes something off this list, or calls new work a small change.', 403);
    const more = eases(next, r);
    await move(db, r, { size: b.size, ask_first: ask, ...(r.status === 'confirmed' ? { waiting_on: needsMk(next, page) && (more || !r.start_ok_at) ? 'mk' : 'team' } : {}) });
    await note(`${SIZES[b.size]}${ask.length ? `. MK sees first: ${ask.map((k) => ASK_FIRST[k]).join(', ')}` : ''}.`);
    return done('facts', { size: b.size, ask_first: ask });
  }
  if (b.op === 'start-yes' || b.op === 'start-no') {
    await requireMk(session, db);
    at('confirmed');
    if (b.words !== wordsKey(r)) throw changed();
    const text = clean(b.note, 300);
    if (b.op === 'start-no') { await move(db, r, { waiting_on: 'team' }); await note(`MK: not yet.${text ? ` ${text}` : ''}`); return done('start_no'); }
    await move(db, r, { start_ok_at: iso(now), start_ok_by: session.personId, waiting_on: 'team' });
    await addEvent(db, { ...me, kind: 'start_ok', body: text });
    return done('start_yes');
  }
  if (b.op === 'start') {
    at('confirmed');
    if (!r.urgent && r.size !== 'our_fix' && (await lines([r], db)).has(r.id)) throw bad('This one is in line: the client has other requests going. It starts when one of them is finished.', 409);
    await move(db, r, { status: 'in_progress', waiting_on: 'team' });
    await addEvent(db, { ...me, kind: 'status', from_status: 'confirmed', to_status: 'in_progress', client_sees: true });
    return done('start');
  }
  if (b.op === 'file-start') {
    if (!['confirmed', 'in_progress'].includes(r.status)) throw bad('Add before and after while the work is going.', 409);
    if (!['before', 'after'].includes(b.kind)) throw bad('Before or after?');
    return startFile({ row: { company_id: company.id, request_id: r.id, kind: b.kind, uploaded_by_person_id: session.personId || null }, name: b.name || `${b.kind}.png`, type: b.type, size: b.size }, { db, storage, refuse });
  }
  if (b.op === 'file-done') {
    const [f] = isId(b.fileId) ? await db.select('frontrow', 'files', `select=id,kind,storage_path,type,state&id=eq.${b.fileId}&request_id=eq.${r.id}&kind=in.(before,after)`) || [] : [];
    if (!f) throw bad('That file isn’t there.', 404);
    // Never once the client or MK has it in front of them: their yes is to what they saw.
    if (!['confirmed', 'in_progress'].includes(r.status)) throw bad('Add before and after while the work is going.', 409);
    await finishFile(f, { db, storage, refuse });
    // The newest one counts; the one before it makes way.
    await db.patch('frontrow', 'files', `request_id=eq.${r.id}&kind=eq.${f.kind}&id=neq.${f.id}&removed_at=is.null`, { removed_at: iso(now) });
    return done('picture', { kind: f.kind });
  }
  if (b.op === 'preview') {
    if (!['in_progress', 'ready'].includes(r.status)) throw bad('Start the work first.', 409);
    const ref = readRef(b.ref);
    if (ref === r.preview_ref) throw bad('That version is here already.');
    await move(db, r, { preview_ref: ref, status: 'in_progress', waiting_on: 'team' });
    // Whoever made a version can't check it, so the record says whose it is.
    await addEvent(db, { ...me, person_id: b.mine === false ? null : me.person_id, kind: 'preview', body: ref });
    if (b.mine === false) await note(`Made by someone else: ${clean(b.maker, 120) || 'not named'}.`);
    return done('preview', { ref });
  }
  if (b.op === 'checked') {
    at('in_progress');
    if (!r.preview_ref || b.version !== versionKey(r)) throw changed();
    const events = await selectAll(db, 'frontrow', 'request_events', `select=id,kind,person_id,at&request_id=eq.${r.id}&kind=eq.preview&order=id.asc`), made = lastPreview(events);
    if (made && made.person_id && made.person_id === session.personId) throw bad('You made this version, so someone else checks it.', 409);
    const pics = await db.select('frontrow', 'files', `select=kind,created_at&request_id=eq.${r.id}&kind=in.(before,after)&state=eq.ready&removed_at=is.null`) || [];
    if (!pics.some((f) => f.kind === 'before') || !pics.some((f) => f.kind === 'after' && (!made || Date.parse(f.created_at) >= Date.parse(made.at)))) throw bad('Add a before picture, and an after picture of this version, first.', 409);
    await move(db, r, { checked_ref: r.preview_ref, checked_at: iso(now), checked_by: session.email || 'team', status: 'ready', waiting_on: 'client' });
    await addEvent(db, { ...me, kind: 'checked', body: r.preview_ref });
    await addEvent(db, { ...me, kind: 'status', from_status: 'in_progress', to_status: 'ready', client_sees: true });
    return done('checked', { ref: r.preview_ref });
  }
  if (b.op === 'release-yes' || b.op === 'release-no') {
    await requireMk(session, db);
    at('ready');
    if (!r.approved_ref || b.version !== versionKey(r)) throw changed();
    const text = clean(b.note, 300);
    if (b.op === 'release-no') { await move(db, r, { waiting_on: 'team' }); await note(`MK: not yet.${text ? ` ${text}` : ''}`); return done('release_no'); }
    await move(db, r, { release_ok_ref: r.approved_ref, release_ok_at: iso(now), release_ok_by: session.personId, waiting_on: 'team' });
    await addEvent(db, { ...me, kind: 'release_ok', body: r.approved_ref });
    if (text) await note(text);
    return done('release_yes', { ref: r.approved_ref });
  }
  if (b.op === 'live') {
    at('ready');
    const ref = readRef(b.ref);
    if (ref !== r.preview_ref || ref !== r.approved_ref || ref !== r.release_ok_ref) throw bad('That isn’t the version the client and MK approved.', 409);
    await move(db, r, { live_ref: ref, live_at: iso(now), status: 'live', waiting_on: null });
    await addEvent(db, { ...me, kind: 'live', from_status: 'ready', to_status: 'live', body: ref, client_sees: true });
    return done('live', { ref });
  }
  if (b.op === 'undone') {
    at('live');
    if (r.undone_at) return detail(session, r.id, { db });
    const why = clean(b.why, 500);
    if (!why) throw bad('Say why it was undone.');
    await move(db, r, { undone_at: iso(now) });
    await addEvent(db, { ...me, kind: 'undone', client_sees: true });
    await note(`Undone: ${why}`);
    // One undone change puts that client back a step, on every account its people share.
    const back = (await groupOf(company.id, db)).filter((c) => c.trust_step > 1);
    for (const c of back) await db.patch('frontrow', 'companies', `id=eq.${c.id}&trust_step=eq.${c.trust_step}`, { trust_step: c.trust_step - 1 });
    return done('undone', { step_back: back.length });
  }
  if (b.op === 'message') {
    const text = cleanBlock(b.text, 5000).trim();
    if (!text) throw bad('Write your message first.');
    await addEvent(db, { ...me, kind: 'message', body: text, client_sees: true });
    return done('message');
  }
  if (b.op === 'note') {
    const text = cleanBlock(b.text, 5000).trim();
    if (!text) throw bad('Write the note first.');
    await note(text);
    return done('note');
  }
  if (b.op === 'close') {
    open();
    const why = clean(b.why, 500);
    if (!why) throw bad('Say why. The client reads it.');
    await move(db, r, { status: 'closed', waiting_on: null, closed_at: iso(now), closed_why: why });
    await addEvent(db, { ...me, kind: 'closed', from_status: r.status, to_status: 'closed', body: why, client_sees: true });
    return done('closed');
  }
  throw bad('Unknown action.');
}

/** A link to one file on a request this person may see: { link } or { html } for a marked-up page. null: not theirs. */
export async function fileFor(session, { id, pageId }, { db = DB, storage = STORAGE } = {}) {
  if (!can(session.role, 'edit')) return null;
  const mine = await visibleCompanyIds(session, db), sees = (cid) => !mine || mine.includes(cid);
  if (isId(pageId)) {
    const [p] = await db.select('frontrow', 'site_pages', `select=site_id,shot_path&id=eq.${pageId}`) || [];
    const [s] = p && p.shot_path ? await db.select('frontrow', 'sites', `select=company_id&id=eq.${p.site_id}`) || [] : [];
    return s && sees(s.company_id) ? { link: await fileLink(p.shot_path, { storage }) } : null;
  }
  const [f] = isId(id) ? await db.select('frontrow', 'files', `select=company_id,request_id,storage_path,type,name&id=eq.${id}&request_id=not.is.null&state=eq.ready`) || [] : [];
  if (!f || !sees(f.company_id)) return null;
  if (f.type === 'text/html') return { html: await readFile(f.storage_path, storage) };
  return { link: await fileLink(f.storage_path, { storage, download: f.type === 'application/pdf' ? f.name : '' }) };
}

/* ---------- the record beside the trust step ---------- */

/** Every account the same people have: a client with five companies has one record. */
async function groupOf(companyId, db) {
  const links = await db.select('frontrow', 'contact_companies', `select=contact_id&company_id=eq.${companyId}`) || [];
  const all = links.length ? await db.select('frontrow', 'contact_companies', `select=company_id&contact_id=in.(${list(links.map((l) => l.contact_id))})`) || [] : [];
  return selectIn(db, 'frontrow', 'companies', 'select=id,name,trust_step', 'id', [...new Set([companyId, ...all.map((l) => l.company_id)])]);
}

export const NEED = { 2: 5, 3: 10, 4: 25 };
/** What a client's requests so far say about each step: read-backs MK sent as they were written, and small changes in a row, live for a week, with nothing undone. */
export async function record(company, db = DB, now = Date.now()) {
  const group = await groupOf(company.id, db), ids = group.map((c) => c.id);
  const rows = await selectAll(db, 'frontrow', 'requests', `select=id,size,status,live_at,undone_at&company_id=in.(${ids.join(',')})&order=id.asc`);
  const reads = rows.length ? await selectIn(db, 'frontrow', 'request_events', 'select=id,request_id,bot,person_id,body,client_sees&kind=eq.readback', 'request_id', rows.map((r) => r.id)) : [];
  let clean1 = 0;
  for (const r of rows) {
    const mine = reads.filter((e) => e.request_id === r.id).sort((a, b) => a.id - b.id), shown = mine.find((e) => e.client_sees && e.person_id);
    const wrote = shown && mine.filter((e) => e.bot && e.id < shown.id).at(-1);
    if (wrote && wrote.body.trim() === shown.body.trim()) clean1++;
  }
  let streak = 0;
  for (const r of rows.filter((x) => x.status === 'live' && x.size === 'small').sort((a, b) => Date.parse(b.live_at) - Date.parse(a.live_at))) {
    if (r.undone_at) break;
    if (now - Date.parse(r.live_at) >= 7 * DAY) streak++;
  }
  return { readbacks: clean1, streak, met: { 2: clean1 >= NEED[2], 3: streak >= NEED[3], 4: streak >= NEED[4] }, need: NEED, across: group.filter((c) => c.id !== company.id).map((c) => c.name) };
}

/* ---------- an account's sites ---------- */

export async function sites(session, companyId, { db = DB } = {}) {
  requireEdit(session);
  const c = await loadVisibleCompany(session, companyId, db);
  const [own] = await db.select('frontrow', 'companies', `select=id,requests_on,billed,small_per_month,max_open,request_bot,trust_step&id=eq.${c.id}`) || [];
  const rows = await db.select('frontrow', 'sites', `select=id,name,url,repo,folder,active,sort&company_id=eq.${c.id}&order=sort.asc,name.asc`) || [];
  const pages = rows.length ? await db.select('frontrow', 'site_pages', `select=id,site_id,title,path,safe,ask_first,always_ask,shot_path,shot_at,active,sort&site_id=in.(${list(rows.map((s) => s.id))})&order=sort.asc,title.asc`) || [] : [];
  const months = await db.select('frontrow', 'request_months', `select=month,small_used,live,undone&company_id=eq.${c.id}&order=month.desc&limit=6`) || [];
  const approvers = await db.select('frontrow', 'contact_companies', `select=contact_id,role&company_id=eq.${c.id}&role=in.(owner,member)`) || [];
  const bots = await db.select('core', 'agents', 'select=code,name,status&status=in.(active,onboarding)&order=name.asc') || [];
  return {
    settings: { on: own.requests_on, billed: own.billed, smallPerMonth: own.small_per_month, maxOpen: own.max_open, bot: own.request_bot || '', trustStep: own.trust_step },
    can: { switch: superAdmin(session), edit: can(session.role, 'manageClients') }, bots: bots.map((x) => ({ code: x.code, name: x.name })), approvers: approvers.length, record: await record(c, db), months,
    sites: rows.map((s) => ({ ...s, pages: pages.filter((p) => p.site_id === s.id).map((p) => ({ id: p.id, title: p.title, path: p.path, safe: p.safe, askFirst: p.ask_first, alwaysAsk: p.always_ask, picture: Boolean(p.shot_path), pictureAt: p.shot_at, active: p.active })) }))
  };
}

export async function saveSites(session, b, { db = DB, storage = STORAGE, now = Date.now() } = {}) {
  requireEdit(session);
  if (!can(session.role, 'manageClients')) throw bad('Only managers and super admins change an account’s sites.', 403);
  const c = await loadVisibleCompany(session, b.companyId, db);
  const siteOf = async (id) => { const [s] = isId(id) ? await db.select('frontrow', 'sites', `select=id,company_id&id=eq.${id}&company_id=eq.${c.id}`) || [] : []; if (!s) throw bad('That site isn’t there.', 404); return s; };
  const pageOf = async (id) => { const [p] = isId(id) ? await db.select('frontrow', 'site_pages', `select=id,site_id,shot_path&id=eq.${id}`) || [] : []; if (!p) throw bad('That page isn’t there.', 404); await siteOf(p.site_id); return p; };
  const once = async (fn, what) => { try { return await fn(); } catch (e) { if (/23505|duplicate key/.test(String((e && (e.body || e.message)) || ''))) throw bad(what, 409); throw e; } };

  if (b.op === 'settings') {
    const [was] = await db.select('frontrow', 'companies', `select=requests_on,trust_step&id=eq.${c.id}`);
    const next = {};
    if (b.on !== undefined && (b.on === true) !== was.requests_on) {
      if (!superAdmin(session)) throw bad('Only a super admin switches requests on or off.', 403);
      if (b.on === true) {
        const mine = await db.select('frontrow', 'sites', `select=id&company_id=eq.${c.id}&active=eq.true`) || [];
        if (!mine.length || !(await db.select('frontrow', 'site_pages', `select=id&site_id=in.(${list(mine.map((s) => s.id))})&active=eq.true&limit=1`) || []).length) throw bad('Add a site and at least one page first.', 409);
      }
      next.requests_on = b.on === true;
    }
    if (b.trustStep !== undefined && Number(b.trustStep) !== was.trust_step) {
      if (!superAdmin(session)) throw bad('Only a super admin changes the trust step.', 403);
      if (![1, 2].includes(Number(b.trustStep))) throw bad('Steps 3 and 4 aren’t built yet. For now it’s 1 or 2.', 409);
      next.trust_step = Number(b.trustStep);
    }
    if (b.billed !== undefined) next.billed = b.billed === true;
    if (b.smallPerMonth !== undefined) { const n = b.smallPerMonth === '' || b.smallPerMonth === null ? null : Number(b.smallPerMonth); if (n !== null && !(Number.isInteger(n) && n >= 0 && n <= 50)) throw bad('Small changes a month: 0 to 50, or empty for not counted.'); next.small_per_month = n; }
    if (b.maxOpen !== undefined) { const n = Number(b.maxOpen); if (!(Number.isInteger(n) && n >= 1 && n <= 20)) throw bad('Open at one time: 1 to 20.'); next.max_open = n; }
    if (b.bot !== undefined) { const code = String(b.bot || ''); if (code && !(/^[a-z0-9_]{2,24}$/.test(code) && (await db.select('core', 'agents', `select=code&code=eq.${code}`) || []).length)) throw bad('Choose an assistant.'); next.request_bot = code || null; }
    if (Object.keys(next).length) await db.patch('frontrow', 'companies', `id=eq.${c.id}`, next);
    await audit(db, session, 'request.settings', c.id, next);
    return sites(session, c.id, { db });
  }
  if (b.op === 'site') {
    const name = clean(b.name, 120), url = String(b.url || '').trim().replace(/\/+$/, '');
    if (!name) throw bad('Name the site.');
    let ok = false;
    try { const u = new URL(url); ok = u.protocol === 'https:' && !u.search && !u.hash && !u.username; } catch { ok = false; }
    if (!ok || !/^https:\/\/[^\s"'<>]+$/.test(url)) throw bad('Give the address as https://…, with nothing after a ? or #.');
    const row = { name, url, repo: clean(b.repo, 200) || null, folder: clean(b.folder, 200) || null, active: b.active !== false };
    const was = b.id ? await siteOf(b.id) : null;
    const [s] = await once(() => (was ? db.patch('frontrow', 'sites', `id=eq.${was.id}`, row) : db.insert('frontrow', 'sites', [{ ...row, company_id: c.id }])), 'This account has that address already.');
    await audit(db, session, was ? 'request.site_change' : 'request.site_add', s.id, { company_id: c.id });
    return sites(session, c.id, { db });
  }
  if (b.op === 'page') {
    const title = clean(b.title, 120), path = `/${String(b.path || '').trim().replace(/^\/+/, '')}`;
    if (!title) throw bad('Name the page.');
    if (path.length > 300 || !/^\/[^\s"'<>?#]*$/.test(path)) throw bad('Give the page as the part after the address, like /about.');
    const was = b.id ? await pageOf(b.id) : null, site = await siteOf(was ? was.site_id : b.siteId);
    const row = { title, path, safe: cleanBlock(b.safe, 1000).trim(), ask_first: cleanBlock(b.askFirst, 1000).trim(), always_ask: b.alwaysAsk === true, active: b.active !== false };
    const [p] = await once(() => (was ? db.patch('frontrow', 'site_pages', `id=eq.${was.id}`, row) : db.insert('frontrow', 'site_pages', [{ ...row, site_id: site.id }])), 'That page is on this site already.');
    await audit(db, session, was ? 'request.page_change' : 'request.page_add', p.id, { company_id: c.id });
    return { ...(await sites(session, c.id, { db })), pageId: p.id };
  }
  // The picture the board opens with: the same three steps as any file.
  if (b.op === 'shot-start') {
    const p = await pageOf(b.pageId), type = String(b.type || '').toLowerCase();
    if (!IMAGES.includes(type)) throw bad('Use a picture: PNG, JPG or WebP.');
    if (!(Number(b.size) > 0) || Number(b.size) > MAX_BYTES) throw bad('Use a picture under 10 MB.');
    const path = `pages/${p.id}/${crypto.randomUUID()}.${TYPES[type]}`;
    return { path, uploadUrl: await uploadUrl(path, storage), type };
  }
  if (b.op === 'shot-done') {
    const p = await pageOf(b.pageId), path = String(b.path || '');
    if (!new RegExp(`^pages/${p.id}/[0-9a-f-]{36}\\.(png|jpg|webp)$`).test(path)) throw bad('That picture isn’t for this page.');
    const bytes = await readFile(path, storage);
    if (!bytes) throw bad('The picture didn’t arrive. Try it again.');
    if (bytes.length > MAX_BYTES || TYPES[sniff(bytes)] !== path.split('.').pop()) { await dropFile(path, storage); throw bad('Use a picture under 10 MB: PNG, JPG or WebP.'); }
    await db.patch('frontrow', 'site_pages', `id=eq.${p.id}`, { shot_path: path, shot_at: iso(now) });
    if (p.shot_path && p.shot_path !== path) await dropFile(p.shot_path, storage);
    await audit(db, session, 'request.page_picture', p.id, { company_id: c.id });
    return sites(session, c.id, { db });
  }
  throw bad('Unknown action.');
}

/* ---------- MK's cards in Needs Input ---------- */

/** One card before work starts (new work, or something MK always sees), and one before it goes live. MK only. */
export async function requestAsks(session, { db = DB } = {}) {
  if (!(await isMk(session, db))) return [];
  let rows;
  try { rows = await db.select('frontrow', 'requests', `select=${COLS}&waiting_on=eq.mk&status=in.(confirmed,ready)&order=updated_at.asc&limit=100`) || []; } catch (e) {
    if (e && (e.status === 404 || /PGRST20[2345]|42P01|42703|does not exist/.test(String(e.body || e.message || '')))) return []; // before sql/062
    throw e;
  }
  rows = rows.filter((r) => r.status === 'confirmed' || (r.approved_ref && !r.release_ok_ref));
  if (!rows.length) return [];
  const { of } = await around(rows, db);
  const files = await selectIn(db, 'frontrow', 'files', 'select=id,request_id,kind,created_at&kind=in.(before,after)&state=eq.ready&removed_at=is.null', 'request_id', rows.map((r) => r.id));
  const approvers = await selectIn(db, 'frontrow', 'contacts', 'select=id,full_name', 'id', [...new Set(rows.map((r) => r.approved_by).filter(Boolean))]);
  return rows.map((r) => {
    const { company, page, site, who } = of(r), live = r.status === 'ready', pic = (k) => (files.filter((f) => f.request_id === r.id && f.kind === k).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)).at(-1) || {}).id || null;
    return {
      id: `site:${r.id}`, kind: 'site', question: `${live ? 'Put it live' : 'Start the work'}: ${r.title}`, why: [], about: `${company.name}, ${page ? `${page.title} page` : 'their site'}`, options: [], deadline: r.need_by ? `${r.need_by}T22:00:00Z` : null, asked_at: r.updated_at,
      by: { name: company.name, title: '', ai: false }, item: r.work_item_id ? { id: r.work_item_id } : null, waits_on: { name: 'MK' }, link: null, until: null,
      site: {
        request: r.id, stage: live ? 'live' : 'start', number: r.number, urgent: r.urgent, key: live ? versionKey(r) : wordsKey(r), version: r.approved_ref || '', address: page ? `${site.url.replace(/\/+$/, '')}${page.path}` : '',
        why: [r.size === 'new_work' ? 'New work' : '', ...r.ask_first.map((k) => ASK_FIRST[k]), page && page.always_ask ? 'This page always comes to you' : ''].filter(Boolean),
        readback: r.readback, question: r.question, answer: r.answer, before: live ? pic('before') : null, after: live ? pic('after') : null,
        approvedBy: live ? (approvers.find((c) => c.id === r.approved_by) || {}).full_name || 'The client' : '', approvedAt: r.approved_at, clientWrote: { who: who ? who.full_name || who.email : 'The client', what: r.body, instead: r.instead }
      }
    };
  });
}

/* ---------- every few minutes ---------- */

/** Where the Work item goes: the account's own list, else the office's Requests. */
async function deskFor(companyId, db) {
  const own = await db.select('core', 'work_projects', `select=*&client_company_id=eq.${companyId}&archived=eq.false&order=created_at.asc&limit=1`) || [];
  if (own[0]) return own[0];
  const desk = [...(await officeDeskProjects(db)).entries()].find(([, key]) => key === 'requests');
  return desk ? ((await db.select('core', 'work_projects', `select=*&id=eq.${desk[0]}&archived=eq.false`) || [])[0] || null) : null;
}

/** One Work item for each confirmed request, linked to the account, and done when the request is. The words in it are ours. */
export async function workItems({ db = DB, env = process.env } = {}) {
  let made = 0;
  const rows = await db.select('frontrow', 'requests', `select=${COLS}&confirmed_at=not.is.null&work_item_id=is.null&status=not.in.(live,closed)&order=confirmed_at.asc&limit=50`) || [];
  for (const r of rows) {
    const desk = await deskFor(r.company_id, db);
    if (!desk) { console.error('site request has no list for its Work item', r.id); continue; }
    const { company, page } = (await around([r], db)).of(r);
    const body = [`What the client said yes to:`, r.readback, r.question ? `${r.question} ${r.choices.includes(r.answer) ? r.answer : '(their answer is on the request)'}` : '', '', `${page ? `${page.title} page` : 'Their site'}, ${company.name}. ${SIZES[r.size] || ''}`, `Open the request: ${managerUrl(env)}/#/site-requests/${r.id}`].join('\n').replace(/\n{3,}/g, '\n\n');
    const due = r.need_by ? { due_at: `${r.need_by}T21:00:00Z`, due_has_time: false } : { due_at: null, due_has_time: false };
    const [item] = await db.insert('core', 'work_items', [{ project_id: desk.id, parent_id: null, title: clean(`Site request ${r.number}: ${r.title} (${company.name})`, 300), body, ...statusFields(statusesOf(desk)[0]), priority: r.urgent ? 'urgent' : 'normal', ...due, start_at: null, tags: ['site-request'], fields: {}, time_estimate_min: null, recurrence: null, sort: Date.now(), source: 'native', clickup_id: null, archived: false, created_by: null }]);
    // Only the first keeps it, if two runs meet.
    const [mine] = await db.patch('frontrow', 'requests', `id=eq.${r.id}&work_item_id=is.null`, { work_item_id: item.id }) || [];
    if (!mine) { await db.remove('core', 'work_items', `id=eq.${item.id}`); continue; }
    await db.insert('core', 'work_links', [{ item_id: item.id, core_task_id: null, company_id: r.company_id, other_item_id: null, relation: 'about', created_by: null }]);
    made++;
  }
  // Finished requests finish their item.
  const over = await db.select('frontrow', 'requests', `select=id,work_item_id&status=in.(live,closed)&work_item_id=not.is.null&updated_at=gte.${enc(iso(Date.now() - 7 * DAY))}&limit=200`) || [];
  const items = over.length ? await selectIn(db, 'core', 'work_items', 'select=id,project_id,closed&closed=eq.false', 'id', over.map((r) => r.work_item_id)) : [];
  for (const i of items) {
    const [p] = await db.select('core', 'work_projects', `select=*&id=eq.${i.project_id}`) || [];
    const end = p && statusesOf(p).find((s) => s.type === 'closed');
    if (end) await db.patch('core', 'work_items', `id=eq.${i.id}&closed=eq.false`, statusFields(end));
  }
  return made;
}

/** From the timer that runs every five minutes (api/messages.js). Best effort: nothing here stops the messages. */
export async function requestPass(opts = {}) {
  try {
    const db = opts.db || DB;
    if (!(await db.select('frontrow', 'requests', 'select=id&limit=1') || []).length) return { told: 0, items: 0 };
    return { told: (await tell({}, { db, ...opts })).told, items: await workItems({ db, env: opts.env || process.env }) };
  } catch (e) { console.error('site requests pass failed', e && e.message); return { told: 0, items: 0 }; }
}
