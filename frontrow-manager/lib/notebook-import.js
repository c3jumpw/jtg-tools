import { randomUUID } from 'node:crypto';
import { select, insert, patch, remove, json, clean } from './core.js';
import { cu, clickupAvailable } from './clickup.js';
import { mirrorConfig } from './mirror.js';
import { STORAGE } from './portfolio-view.js';
import { safeBase } from './agent-files.js';
import { loadEntry, createNotebook } from './notebooks.js';
import { BUCKET, MAX_BYTES } from './notebook-files.js';
import { isBlank } from '../js/notebook-kinds.js';

/* MKC Core — an old ClickUp notebook, brought into its record's Notebook
 * (MK, Dec 24, 2026: "maybe if possible even importing some of the notebooks
 * into the entries").
 *
 * The old CRM kept a ClickUp Doc per record, tied to it by its Notebook Link
 * field. This reads that Doc and puts what was written into the record's shared
 * notebook here:
 *
 *   Meeting & Workshops › year › month › a meeting   a Meeting page, with its
 *                        transcript page kept as its transcript
 *   Project Files › Ideas / In-Progress / Completed  pages under Project Files,
 *                        marked Idea, In Progress or Done
 *   anything else        a page of its own, with the pages under it
 *
 * Pages nobody wrote on (the Doc template's [placeholders], empty logs) are left
 * out. Text keeps its headings, lists, tables and links; pictures and files in it
 * are copied to MKC Core's own storage. It only reads ClickUp, and never changes
 * a page already in the notebook. Once a Doc is in, its old link is no longer
 * shown (lib/notebooks.js).
 *
 *   oldDocOf(row)           the Doc a record's Notebook Link points at, or null
 *   bringOld(session, ref)  Bring It In on the Notebook tab: this record's, now
 *   tickImports()           the timer (sql/044): the ones waiting in core.notebook_imports
 *
 * Its counts are kept, never what the pages say. */

const DB = { select, insert, patch, remove };
const MAX_TRIES = 4;
const LEASE = 5 * 60000;
const ATTACHMENT = /https:\/\/(?:[a-z0-9-]+\.)*clickup-attachments\.com\/[^\s)<>"]+|https:\/\/attachments\.clickup\.com\/[^\s)<>"]+/gi;

/** The Doc behind a ClickUp link: "https://app.clickup.com/123/docs/ab1cd-20317/…" or "/v/dc/…" → "ab1cd-20317". */
export function docId(link) {
  const m = /^https:\/\/app\.clickup\.com\/\d+\/(?:docs|v\/dc)\/([a-z0-9]{2,16}-\d{1,12})(?:[/?#]|$)/i.exec(String(link || '').trim());
  return m ? m[1].toLowerCase() : null;
}
export function oldDocOf(row) {
  const f = ((row && row.custom_fields) || []).find((x) => /notebook/i.test((x && x.name) || '') && docId(x.value));
  return f ? docId(f.value) : null;
}

/* ---------- ClickUp's Markdown → ours ---------- */

/** ClickUp's Markdown as MKC Core writes it: "-" bullets two spaces a level, "---" rules, no needless backslashes. */
export function tidy(md) {
  let fenced = false;
  const out = String(md || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').split('\n').map((l) => {
    if (/^\s*```/.test(l)) { fenced = !fenced; return l; }
    if (fenced) return l;
    if (/^\s*(\*\s*){3,}$/.test(l) || /^\s*(-\s*){3,}$/.test(l)) return '---';
    const item = /^(\s*)(?:[*+-]|(\d{1,4})[.)])\s+(.*)$/.exec(l);
    if (item) {
      const depth = Math.round(item[1].replace(/\t/g, '    ').length / 4);
      // "*   \-Call them": a dash typed inside a bullet.
      const rest = item[3].replace(/^\\-\s*/, '');
      return `${'   '.repeat(depth)}${item[2] ? `${item[2]}.` : '-'} ${rest}`;
    }
    const head = /^(#{1,6})\s*(.*)$/.exec(l);
    if (head) return head[2].trim() ? `${head[1]} ${head[2].trim()}` : '';
    return l.replace(/^(\s*)\\-\s+/, '$1- ').trimEnd();
  });
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Whether anyone wrote anything: a table with only its headings doesn't count. */
export function written(md) {
  const rest = String(md || '').replace(/^\s*\|.*\|\s*\n\s*\|[\s|:-]+\|\s*(?:\n\s*\|[\s|]*\|\s*)*$/gm, '');
  return !isBlank({ kind: 'page', body: rest });
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const two = (n) => String(n).padStart(2, '0');
/** The day a title starts or ends with ("7/17/26 - Kickoff", "Kickoff, July 17 2026"), as YYYY-MM-DD, or null. */
export function dayIn(title) {
  const t = String(title || '');
  const good = (y, m, d) => { const s = `${y}-${two(m)}-${two(d)}`; return m >= 1 && m <= 12 && d >= 1 && d <= 31 && !Number.isNaN(Date.parse(s)) ? s : null; };
  let m = /\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/.exec(t);
  if (m) return good(m[1], Number(m[2]), Number(m[3]));
  m = /\b(\d{1,2})[/.](\d{1,2})[/.](20\d{2}|\d{2})\b/.exec(t);
  if (m) return good(m[3].length === 2 ? `20${m[3]}` : m[3], Number(m[1]), Number(m[2]));
  m = /\b([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/i.exec(t);
  const n = m ? MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) : -1;
  return n >= 0 ? good(m[3], n + 1, Number(m[2])) : null;
}

/* ---------- a Doc's pages → a plan ---------- */

const SECTION = { meetings: /^meetings?\s*(?:&|and)\s*workshops?$|^meetings?$/i, files: /^project files$/i };
const STATE = [[/^ideas?\b|not started/i, 'idea'], [/^in[\s-]?progress/i, 'doing'], [/^completed\b|^archived?\b|^done$/i, 'done']];
const FOLDER = /^(20\d{2}|\[.*\]|january|february|march|april|may|june|july|august|september|october|november|december|\d{1,2})$/i;
const COVER = /^(?:project|deal|account|lead|client|contact|task)\s+notebook\b/i;
const TRANSCRIPT = /^transcript\b\s*[:–-]?\s*/i;
const iso = (v) => { const n = Number(v); return n > 0 ? new Date(n).toISOString() : null; };

/**
 * What to make from a Doc's pages (as ClickUp nests them):
 * { meetings: [page], files: [page], top: [page] }, each page
 * { title, kind, state, met_on, body, transcript, created, edited, pages }.
 */
export function planDoc(pages) {
  const out = { meetings: [], files: [], top: [] };
  const live = (list) => (list || []).filter((p) => p && !p.deleted && !p.archived);
  const shape = (p, more = {}) => ({ title: clean(p.name, 200).replace(/\s+/g, ' ').trim() || 'Untitled', kind: 'page', state: null, met_on: null, body: tidy(p.content), transcript: '', created: iso(p.date_created), edited: iso(p.date_edited || p.date_updated), pages: [], ...more });
  const keep = (x) => written(x.body) || x.transcript || x.pages.length;
  const plain = (p, state = null) => { const x = shape(p, { state }); x.pages = live(p.pages).map((k) => plain(k)).filter(keep); return x; };

  const meetings = (list) => {
    for (const p of live(list)) {
      const x = shape(p, { kind: 'meeting', met_on: dayIn(p.name) });
      const kids = live(p.pages);
      const said = kids.filter((k) => TRANSCRIPT.test(k.name || ''));
      if (FOLDER.test(x.title) && !written(x.body) && !said.length) { meetings(kids); continue; }
      if (TRANSCRIPT.test(x.title)) { // a transcript on its own
        if (written(x.body)) out.meetings.push({ ...x, title: x.title.replace(TRANSCRIPT, '') || 'Meeting', transcript: x.body, body: '' });
        meetings(kids);
        continue;
      }
      x.transcript = said.map((k) => tidy(k.content)).filter(written).join('\n\n');
      x.pages = kids.filter((k) => !said.includes(k)).map((k) => plain(k)).filter(keep);
      if (keep(x)) out.meetings.push(x);
    }
  };
  const files = (list, state = null) => {
    for (const p of live(list)) {
      const s = STATE.find(([test]) => test.test(String(p.name || '').trim()));
      const x = plain(p, state);
      if (s && !written(x.body)) files(p.pages, s[1]);
      else if (keep(x)) out.files.push(x);
    }
  };
  for (const p of live(pages)) {
    const name = String(p.name || '').trim();
    const own = written(tidy(p.content));
    if (SECTION.meetings.test(name)) { if (own) out.top.push({ ...shape(p), pages: [] }); meetings(p.pages); continue; }
    if (SECTION.files.test(name)) { if (own) out.top.push({ ...shape(p), pages: [] }); files(p.pages); continue; }
    const x = plain(p);
    // The Doc's cover sheet, and names that are only [placeholders]: what's under them moves up.
    if ((COVER.test(name) || FOLDER.test(name)) && !own) { out.top.push(...x.pages); continue; }
    if (keep(x)) out.top.push(x);
  }
  return out;
}
const sizeOf = (list) => list.reduce((n, p) => n + 1 + sizeOf(p.pages), 0);

/** Pages go three levels deep: what's further in moves up beside its parent. */
function flatten(list, left) {
  if (left > 1) return list.map((p) => ({ ...p, pages: flatten(p.pages, left - 1) }));
  return list.flatMap((p) => [{ ...p, pages: [] }, ...flatten(p.pages, 1)]);
}
/** A page longer than a page holds carries on in the next. */
function split(p, max = 190000) {
  if (p.body.length <= max) return [p];
  const cut = Math.max(p.body.lastIndexOf('\n\n', max), max / 2);
  return [{ ...p, body: p.body.slice(0, cut).trimEnd() }, ...split({ ...p, title: `${p.title.replace(/ \(continued\)$/, '')} (continued)`.slice(0, 200), body: p.body.slice(cut).trim(), transcript: '', pages: [] }, max)];
}

/* ---------- pictures and files ---------- */

const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', mp4: 'video/mp4', mov: 'video/quicktime', mp3: 'audio/mpeg', m4a: 'audio/mp4', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain' };
const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');

/** Copies one ClickUp attachment into a notebook. Returns its id here. Throws when it can't be fetched or is too big. */
async function copyFile(url, label, bookId, { db, storage, fetchImpl }) {
  const res = await fetchImpl(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`attachment ${res.status}`);
  if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new Error('attachment too big');
  const bytes = Buffer.from(await res.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_BYTES) throw new Error('attachment empty or too big');
  let base = 'file';
  try { base = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'file'); } catch { /* keep the plain name */ }
  const ext = ((/\.([a-z0-9]{1,10})$/i.exec(base) || [])[1] || '').toLowerCase();
  const said = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const type = TYPES[ext] || (/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(said) ? said : 'application/octet-stream');
  const id = randomUUID();
  const name = clean(label || base, 200).replace(/[\\/\n\r[\]]/g, ' ').trim() || base.slice(0, 200) || 'File';
  const path = `notebooks/${bookId}/${id}-${safeBase(base.replace(/\.[a-z0-9]{1,10}$/i, '')).slice(0, 60)}${ext ? `.${ext}` : ''}`;
  const put = await storage(`/object/${BUCKET}/${encodePath(path)}`, { method: 'POST', headers: { 'Content-Type': type }, body: bytes });
  if (!put.ok) throw new Error(`Storage ${put.status}`);
  await db.insert('core', 'notebook_files', [{ id, notebook_id: bookId, name, type, size_bytes: bytes.length, path, created_by: null, uploaded_at: new Date().toISOString() }]);
  return id;
}

/** Text with its ClickUp attachments copied and pointed here. One that can't be copied keeps its link. */
async function withFiles(text, bookId, seen, count, deps) {
  const urls = [...new Set(String(text || '').match(ATTACHMENT) || [])];
  let out = text;
  for (const url of urls) {
    if (!seen.has(url)) {
      const label = (new RegExp(`\\[([^\\]]*)\\]\\(<?${url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).exec(text) || [])[1] || '';
      try { seen.set(url, await copyFile(url, label, bookId, deps)); count.files += 1; } catch (e) { console.error('notebook import: a file stayed behind', e && e.message); seen.set(url, null); count.left += 1; }
    }
    const id = seen.get(url);
    if (!id) continue;
    // A link or a picture becomes the file here; a bare address becomes one too.
    out = out.split(`(<${url}>)`).join(`(file:${id})`).split(`(${url})`).join(`(file:${id})`).split(url).join(`[File](file:${id})`);
  }
  return out;
}

/* ---------- putting it in ---------- */

/** Reads one Doc and puts it in the record's shared notebook. Returns { notebook, pages, files, left }. */
async function takeDoc(session, ref, doc, { db = DB, env = process.env, storage = STORAGE, fetchImpl = fetch } = {}) {
  const read = await cu(`/workspaces/${encodeURIComponent(mirrorConfig(env).workspace)}/docs/${encodeURIComponent(doc)}/pages?max_page_depth=-1&content_format=${encodeURIComponent('text/md')}`, { env, fetchImpl, v3: true, wait: 30 });
  const plan = planDoc(Array.isArray(read) ? read : (read && read.pages) || []);
  if (!sizeOf(plan.top) && !sizeOf(plan.meetings) && !sizeOf(plan.files)) return { notebook: null, pages: 0, files: 0, left: 0 };

  const entry = await loadEntry(session, 'record', ref, db);
  let [book] = await db.select('core', 'notebooks', `select=id&entry_kind=eq.record&entry_id=eq.${entry.id}&main=eq.true&archived_at=is.null`) || [];
  if (!book) book = { id: (await createNotebook(session, { kind: 'record', ref }, db)).id };
  const have = await db.select('core', 'notebook_pages', `select=id,parent_id,title,sort,adds&notebook_id=eq.${book.id}&archived_at=is.null&limit=1000`) || [];
  const tops = have.filter((p) => !p.parent_id);
  const last = (parent) => Math.max(0, ...have.filter((p) => (p.parent_id || null) === parent).map((p) => Number(p.sort) || 0));

  const made = [];
  const count = { files: 0, left: 0 };
  const seen = new Map();
  const deps = { db, storage, fetchImpl };
  const put = async (list, parent, from) => {
    let sort = from;
    for (const p of list.flatMap((x) => split(x))) {
      const body = await withFiles(p.body, book.id, seen, count, deps);
      const transcript = (await withFiles(p.transcript, book.id, seen, count, deps)).slice(0, 600000);
      sort += 1;
      const at = new Date().toISOString();
      const [row] = await db.insert('core', 'notebook_pages', [{
        notebook_id: book.id, parent_id: parent, title: p.title, body, kind: p.kind, blank: isBlank({ kind: p.kind, body, transcript }), adds: null, state: p.state, pinned: false, hint: '', met_on: p.met_on, transcript,
        version: 1, sort, archived_at: null, created_by: null, updated_by: null, recorded_by: null, created_at: p.created || at, updated_at: p.edited || at
      }]);
      made.push(row.id);
      if (p.pages.length) await put(p.pages, row.id, 0);
    }
  };
  /** The section these go under: the one there already, else a new one at the end. */
  const section = async (test, title, adds, hint) => {
    const s = tops.find((p) => test(p));
    if (s) return s.id;
    const at = new Date().toISOString();
    const [row] = await db.insert('core', 'notebook_pages', [{ notebook_id: book.id, parent_id: null, title, body: '', kind: 'page', blank: true, adds, state: null, pinned: false, hint, met_on: null, transcript: '', version: 1, sort: last(null) + 1, archived_at: null, created_by: null, updated_by: null, recorded_by: null, created_at: at, updated_at: at }]);
    made.push(row.id);
    have.push(row); tops.push(row);
    return row.id;
  };
  try {
    if (plan.meetings.length) {
      const id = await section((p) => p.adds === 'meeting' || SECTION.meetings.test(p.title), 'Meetings', 'meeting', 'Meeting notes, kept as a reference for this record. Add one with +.');
      // Newest first, as meetings read.
      await put(flatten([...plan.meetings].sort((a, b) => String(b.met_on || b.edited || '').localeCompare(String(a.met_on || a.edited || ''))), 2), id, last(id));
    }
    if (plan.files.length) {
      const id = await section((p) => SECTION.files.test(p.title), 'Project Files', 'page', 'Drafts and deliverables. Mark each page Idea, In Progress or Done.');
      await put(flatten(plan.files, 2), id, last(id));
    }
    if (plan.top.length) await put(flatten(plan.top, 3), null, last(null));
  } catch (e) {
    // All of it or none of it, so trying again doesn't double anything.
    for (const id of made.reverse()) await db.remove('core', 'notebook_pages', `id=eq.${id}`).catch(() => null);
    throw e;
  }
  await db.patch('core', 'notebooks', `id=eq.${book.id}`, { updated_at: new Date().toISOString() });
  return { notebook: book.id, pages: sizeOf(plan.top) + sizeOf(plan.meetings) + sizeOf(plan.files), files: count.files, left: count.left };
}

const plainError = (e) => (e && e.status === 404 ? 'The old notebook isn’t there any more.' : e && e.status === 401 ? 'MKC Core isn’t allowed to open the old notebook.' : e && e.status === 429 ? 'ClickUp is busy.' : 'It couldn’t be read just now.');

/** Works on one line of core.notebook_imports. Returns it as it stands after. */
async function runOne(job, session, ref, deps = {}) {
  const db = deps.db || DB;
  await db.patch('core', 'notebook_imports', `id=eq.${job.id}`, { status: 'running', lease_until: new Date(Date.now() + LEASE).toISOString(), tries: (job.tries || 0) + 1 });
  let set;
  try {
    const r = await takeDoc(session, ref, job.doc_id, deps);
    set = { status: r.pages ? 'done' : 'empty', notebook_id: r.notebook, pages: r.pages, files: r.files, files_left: r.left, error: null };
  } catch (e) {
    console.error('notebook import failed', job.id, (e && e.message) || (e instanceof Response && e.status));
    const gone = e instanceof Response || (e && [401, 404].includes(e.status));
    set = { status: gone || (job.tries || 0) + 1 >= MAX_TRIES ? 'failed' : 'queued', error: plainError(e) };
  }
  await db.patch('core', 'notebook_imports', `id=eq.${job.id}`, { ...set, lease_until: null, ...(set.status === 'queued' ? {} : { finished_at: new Date().toISOString() }) });
  return { ...job, ...set };
}

/** Bring It In on a record's Notebook tab. body: { ref }. Anyone who can open the record. */
export async function bringOld(session, body, deps = {}) {
  const db = deps.db || DB;
  const entry = await loadEntry(session, 'record', body.ref, db);
  const doc = oldDocOf(entry.row);
  if (!doc) throw json(404, { error: 'This record has no old notebook.' });
  if (!clickupAvailable(deps.env || process.env)) throw json(503, { error: 'MKC Core can’t read the old notebooks right now.' });
  let [job] = await db.select('core', 'notebook_imports', `select=*&task_id=eq.${entry.id}&doc_id=eq.${doc}`) || [];
  if (job && (job.status === 'done' || job.status === 'empty')) return { status: job.status, pages: job.pages, already: true };
  if (job && job.status === 'running' && Date.parse(job.lease_until || 0) > Date.now()) return { status: 'running' };
  if (!job) [job] = await db.insert('core', 'notebook_imports', [{ task_id: entry.id, doc_id: doc, status: 'queued', tries: 0, asked_by: session.personId || null, created_at: new Date().toISOString() }]);
  const r = await runOne({ ...job, tries: 0 }, session, entry.ref, deps);
  if (r.status !== 'done' && r.status !== 'empty') throw json(502, { error: `${r.error} Try again in a minute.` });
  await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'notebooks', action: 'bring_old', entity: 'notebook', entity_id: r.notebook_id || null, detail: { entry: `record:${entry.id}`, pages: r.pages, files: r.files, files_left: r.files_left } });
  return { status: r.status, pages: r.pages, files: r.files, files_left: r.files_left };
}

/** The timer: the old notebooks waiting to come in, one after another while there's time. Counts only. */
export async function tickImports(deps = {}) {
  const db = deps.db || DB;
  const deadline = deps.deadline || Date.now() + 200_000;
  const out = { done: 0, empty: 0, failed: 0, waiting: 0 };
  if (!clickupAvailable(deps.env || process.env)) return { ...out, off: true };
  const jobs = await db.select('core', 'notebook_imports', 'select=*&status=in.(queued,running)&order=created_at.asc&limit=100') || [];
  for (const job of jobs) {
    if (job.status === 'running' && Date.parse(job.lease_until || 0) > Date.now()) continue;
    if (Date.now() > deadline) { out.waiting += 1; continue; }
    const [task] = await db.select('core', 'tasks', `select=clickup_id,gone&id=eq.${job.task_id}`) || [];
    // Asked for by a super admin; the timer opens the record as one.
    const r = task && !task.gone ? await runOne(job, { role: 'super_admin', personId: job.asked_by || null, email: '', fullName: 'MKC Core' }, task.clickup_id, deps)
      : (await db.patch('core', 'notebook_imports', `id=eq.${job.id}`, { status: 'failed', error: 'The record is gone.', finished_at: new Date().toISOString() }), { status: 'failed' });
    if (r.status in out) out[r.status] += 1; else out.waiting += 1;
  }
  return out;
}
