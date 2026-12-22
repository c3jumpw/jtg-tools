import { select, insert, patch, remove, json, clean, UUID_RE } from './core.js';
import { can, loadVisibleCompany } from './access.js';
import { sendEmail, portfolioEmail, staffEmail, undeliverable } from './mail.js';
import { orgsByIds, portalBase } from './directory.js';
import { companyPeople, companyStaff, managerUrl } from './notify.js';
import { notify } from './push.js';
import { canSeeSpace } from './work.js';
import { selectIn, selectAll } from './paging.js';
import { KINDS, KIND_IDS, GROUPS, BUCKET, STORAGE, signPaths, shapeItem, monthsOf, nyDay, monthOf, monthLabel, countWords, clientPortfolio } from './portfolio-view.js';

/* Frontrow Manager — every account's portfolio (sql/030_frontrow_portfolio.sql).
 *
 * MK, Dec 21, 2026: a page for every account showing the work done for it,
 * month by month, for the client and the account manager, refreshed weekly;
 * and "not all work for clients is design… cleverly position even things like
 * strategies, so that it can be comprehensive of value of work". So every
 * piece has a kind grouped by value (Strategy & planning, Creative, Campaigns
 * & content, Systems & setup, Reports & meetings; lib/portfolio-view.js) and
 * an impact line: what it did for the client.
 *
 * Where pieces come from, all as drafts:
 *   work       a Work item finishing in a list that belongs to the account
 *              (work_projects.client_company_id), or linked to the account;
 *              members-only spaces never count
 *   assistant  a strategy, playbook, report or deliverable the digital team
 *              saved for the client (core.agent_files, matched by name)
 *   github     a public GitHub folder of the account's media
 *              (frontrow.portfolio_sources): each picture, PDF, video and
 *              email; pictures an email uses become parts of it
 *   manual     added on the account's Portfolio tab, with a picture or file
 *              uploaded to the private bucket "portfolio", or a link
 *
 * Publishing works as it does for updates: anyone who can publish updates
 * publishes; on an account that needs review (companies.requires_review)
 * account managers send pieces for approval (in_review) and managers or super
 * admins approve (MK, Dec 22: "super admins should also be able to push and
 * approve"). Each Monday the daily job publishes drafts for accounts set to
 * publish automatically, and reminds the team of the others.
 *
 * Clients are emailed only while the account is active (not a demo), and
 * only the account's active contacts (MK, Dec 22: emails "contingent of
 * client/account being active and associated with at least one contact").
 * Who chose an email for every update gets one per publish (at most one a
 * day); weekly-summary clients get it in their summary; "off" gets nothing. Each month's recap is counted
 * through the first week of the next month, then frozen.
 *
 * Every function takes optional deps ({ db, env, fetchImpl, storage, now }) so tests can pass fakes.
 */

const DB = { select, insert, patch, remove };
const bad = (msg, status = 400) => json(status, { error: msg });
const MAX_BYTES = 50 * 1024 * 1024;
const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf', 'video/mp4': 'mp4', 'text/html': 'html' };
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const PATH_RE = /^companies\/([0-9a-f-]{36})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-([a-z0-9][a-z0-9.-]{0,79})\.(png|jpg|gif|webp|pdf|mp4|html)$/;
const ITEM_COLS = 'id,company_id,kind,title,impact,note,done_on,status,image_path,file_path,file_type,image_url,file_url,link_url,source,source_ref,part_of,work_item_id,sort,created_by,published_at,published_by,created_at,updated_at';
const DAY = 86400000;
const httpsOk = (v) => { try { const u = new URL(String(v)); return u.protocol === 'https:' && String(v).length <= 1000; } catch { return false; } };

/* ---------- guessing what a piece is ---------- */

/** A kind from a title (and the list it came from): what reads as a deliverable, else a task done. */
export function guessKind(text, { fallback = 'duty', ext = '' } = {}) {
  const t = ` ${String(text || '').toLowerCase().replace(/[-_]+/g, ' ')} `;
  if (ext === 'html' || ext === 'htm') return 'email';
  if (ext === 'mp4' || ext === 'mov') return 'video';
  const has = (re) => re.test(t);
  if (has(/\b(strategy|strategies|positioning|go to market|gtm)\b/)) return 'strategy';
  if (has(/\b(plan|roadmap|calendar|playbook|blueprint|proposal)\b/)) return 'plan';
  if (has(/\b(research|audit|analysis|competitor|survey|benchmark)\b/)) return 'research';
  if (has(/\b(email|newsletter|e ?blast)\b/)) return 'email';
  if (has(/\b(post|story|social|instagram|facebook|tiktok|linkedin|caption)\b/)) return 'social';
  if (has(/\b(campaign|launch|promo|promotion|specials?|deals?)\b/) && !ext) return 'campaign';
  if (has(/\b(copy|copywriting|blog|article|script|press release)\b/)) return 'copy';
  if (has(/\b(flyer|card|hanger|poster|brochure|banner|signage|menu|print)\b/)) return 'print';
  if (has(/\b(website|site|landing|web ?page|homepage)\b/)) return 'web';
  if (has(/\b(video|reel|animation|intro)\b/)) return 'video';
  if (has(/\b(setup|set up|automation|automate|integration|integrate|crm|workflow|configure|onboarding flow|zap)\b/)) return 'setup';
  if (has(/\b(training|train|walkthrough|tutorial|sop)\b/)) return 'training';
  if (has(/\b(report|recap|results|metrics)\b/)) return 'report';
  if (has(/\b(meeting|call|workshop|session|consult)\b/)) return 'meeting';
  if (has(/\b(design|logo|brand|mockup|graphic|ad|creative)\b/) || ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) return 'design';
  if (ext === 'pdf') return 'document';
  return fallback;
}

/** "airpark-flyer-commercial-front.jpg" → "Airpark flyer commercial front"; names with capitals keep them. */
export function titleFromFile(path) {
  const name = String(path || '').split('/').pop().replace(/\.[a-z0-9]{2,5}$/i, '');
  // A name with spaces already reads as words ("In-Store Specials"): only underscores go.
  let t = (/\s/.test(name) ? name.replace(/_+/g, ' ') : name.replace(/[-_]+/g, ' ')).replace(/\s+/g, ' ').trim();
  if (t && t === t.toLowerCase()) t = t[0].toUpperCase() + t.slice(1);
  return clean(t, 160) || 'Untitled';
}

/** The day a file found today counts for: its folder's month (…/2026/12/…) if that month is over, else today.
 *  Never a day still to come: next month's campaign, made this month, is this month's work. */
export function dayForPath(path, today) {
  const m = /(?:^|\/)(20\d\d)\/(0[1-9]|1[0-2])(?:\/|$)/.exec(String(path || ''));
  if (!m) return today;
  const last = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).toISOString().slice(0, 10);
  return today > last ? last : today;
}

/* ---------- reading ---------- */

const ROLE = (session) => session.role;
function requireEdit(session) {
  if (!session || !can(ROLE(session), 'edit')) throw bad('Only the account’s team can change its portfolio.', 403);
}
function requirePublish(session) {
  if (!session || !can(ROLE(session), 'publish')) throw bad('Only the account’s team can publish its portfolio.', 403);
}
// Approving: managers and super admins, as for updates.
const canApprove = (session) => Boolean(session) && can(ROLE(session), 'manageClients');
const WAITING = ['draft', 'in_review'];

const shapeStaff = (i, signed) => ({
  ...shapeItem(i, signed, '/api/portfolio?view='),
  source: i.source, sourceRef: i.source_ref || null, partOf: i.part_of || null, workItemId: i.work_item_id || null,
  publishedAt: i.published_at || null, submittedAt: i.submitted_at || null, createdAt: i.created_at,
  // What the team edits: stored paths stay on the server, external links show as they are.
  stored: Boolean(i.image_path || i.file_path), imageLink: i.image_url || '', fileLink: i.file_url || ''
});

/** The account's Portfolio tab: drafts to review, what is published (by month), hidden pieces, sources and linked Work lists. */
export async function staffPortfolio(session, companyId, { db = DB, storage = STORAGE } = {}) {
  const company = await loadVisibleCompany(session, companyId, db);
  const items = await selectAll(db, 'frontrow', 'portfolio_items', `select=${ITEM_COLS}&company_id=eq.${company.id}&order=done_on.desc,id.asc`, { max: 20000 });
  const signed = await signPaths(items.flatMap((i) => [i.image_path, i.file_type === 'text/html' ? null : i.file_path]), storage);
  const byId = new Map(items.map((i) => [i.id, i]));
  const partsOf = (id) => items.filter((p) => p.part_of === id).map((p) => shapeStaff(p, signed));
  const withParts = (i) => ({ ...shapeStaff(i, signed), parts: partsOf(i.id) });
  const top = items.filter((i) => !i.part_of || !byId.has(i.part_of));
  const updates = await selectAll(db, 'frontrow', 'updates', `select=id,published_at&company_id=eq.${company.id}&status=eq.published&published_at=not.is.null&order=id.asc`);
  const recaps = await db.select('frontrow', 'portfolio_recaps', `select=month,counts,items,duties,updates,note,frozen_at&company_id=eq.${company.id}&order=month.desc&limit=36`) || [];
  const published = monthsOf(items.filter((i) => i.status === 'published'), updates, recaps, { signed, viewBase: '/api/portfolio?view=' });
  const sources = await db.select('frontrow', 'portfolio_sources', `select=id,repo,branch,path,skip,last_run_at,last_counts,last_error,created_at&company_id=eq.${company.id}&order=created_at.asc`) || [];
  const lists = await workListsFor(session, company.id, db);
  const people = await companyPeople(company.id, db);
  const [setting] = await db.select('frontrow', 'companies', `select=portfolio_auto&id=eq.${company.id}`) || [];
  return {
    company: { id: company.id, name: company.name, portfolioAuto: Boolean(setting && setting.portfolio_auto), requiresReview: Boolean(company.requires_review), active: company.active !== false },
    // To review: drafts, and pieces sent for approval.
    drafts: top.filter((i) => WAITING.includes(i.status)).sort((a, b) => (a.status === 'in_review' ? 0 : 1) - (b.status === 'in_review' ? 0 : 1)).map(withParts),
    hidden: top.filter((i) => i.status === 'hidden').map(withParts),
    months: published,
    counts: { drafts: top.filter((i) => WAITING.includes(i.status)).length, waiting: top.filter((i) => i.status === 'in_review').length, published: top.filter((i) => i.status === 'published').length, hidden: top.filter((i) => i.status === 'hidden').length },
    sources, lists,
    clients: { total: people.length, emailed: people.filter((p) => p.emailMode === 'each').length, weekly: people.filter((p) => p.emailMode === 'weekly').length, emailing: company.active !== false && !company.demo },
    kinds: KINDS, groups: GROUPS,
    canEdit: can(ROLE(session), 'edit'),
    // Can publish straight away: on a review account, only those who approve.
    canPublish: can(ROLE(session), 'publish') && (!company.requires_review || canApprove(session)),
    canSubmit: can(ROLE(session), 'edit') && Boolean(company.requires_review) && !canApprove(session),
    canApprove: canApprove(session),
    canSettings: can(ROLE(session), 'manageClients')
  };
}

/** The client's view, for the team's preview. */
export async function clientPreview(session, companyId, { db = DB, storage = STORAGE } = {}) {
  const company = await loadVisibleCompany(session, companyId, db);
  return { company: { id: company.id, name: company.name }, ...(await clientPortfolio(company.id, { db, storage, viewBase: '/api/portfolio?view=' })) };
}

/** Work lists this person can see, and which belong to the account. Members-only spaces are left out. */
async function workListsFor(session, companyId, db) {
  let spaces;
  try { spaces = (await db.select('core', 'work_spaces', 'select=*&archived=eq.false') || []).filter((s) => !s.members_only && canSeeSpace(session, s)); }
  catch { return { linked: [], available: [] }; }
  if (!spaces.length) return { linked: [], available: [] };
  let projects;
  try { projects = await selectIn(db, 'core', 'work_projects', 'select=id,space_id,name,client_company_id,archived&archived=eq.false', 'space_id', spaces.map((s) => s.id), { order: 'id.asc' }); }
  catch { return { linked: [], available: [] }; }
  const space = new Map(spaces.map((s) => [s.id, s]));
  const row = (p) => ({ id: p.id, name: p.name, space: space.get(p.space_id).name, otherAccount: p.client_company_id && p.client_company_id !== companyId ? p.client_company_id : null });
  const sorted = projects.sort((a, b) => `${space.get(a.space_id).name} ${a.name}`.localeCompare(`${space.get(b.space_id).name} ${b.name}`));
  return { linked: sorted.filter((p) => p.client_company_id === companyId).map(row), available: sorted.filter((p) => p.client_company_id !== companyId).map(row) };
}

/* ---------- changing ---------- */

async function audit(db, session, action, companyId, detail) {
  try { await db.insert('core', 'audit_log', { actor_person_id: (session && session.personId) || null, tool: 'frontrow', action, entity: 'portfolio', entity_id: companyId ? String(companyId) : null, detail: detail || {} }); }
  catch (e) { console.error('portfolio audit failed', action, e && e.message); }
}

function readPiece(b, { partial = false } = {}) {
  const out = {};
  if (!partial || 'kind' in b) { if (!KIND_IDS.includes(b.kind)) throw bad('Choose what kind of work it is.'); out.kind = b.kind; }
  if (!partial || 'title' in b) { const t = clean(b.title, 161); if (!t) throw bad('Give it a title.'); if (t.length > 160) throw bad('Keep the title under 160 characters.'); out.title = t; }
  if ('impact' in b) { const v = clean(b.impact, 301); if (v.length > 300) throw bad('Keep what it did for them to one line (300 characters).'); out.impact = v || null; }
  if ('note' in b) { const v = String(b.note || '').trim().slice(0, 1001); if (v.length > 1000) throw bad('Keep the note under 1,000 characters.'); out.note = v || null; }
  if (!partial || 'doneOn' in b) { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.doneOn || '')) || Number.isNaN(Date.parse(b.doneOn))) throw bad('Give the day it was done.'); out.done_on = b.doneOn; }
  for (const [key, col] of [['linkUrl', 'link_url'], ['imageUrl', 'image_url'], ['fileUrl', 'file_url']]) {
    if (!(key in b)) continue;
    const v = String(b[key] || '').trim();
    if (v && !httpsOk(v)) throw bad('Links must start with https://.');
    out[col] = v || null;
  }
  return out;
}

/** Adds a piece by hand (a draft), or changes one: { companyId, id?, kind, title, impact, note, doneOn, linkUrl, imageUrl, fileUrl, image?, file? }.
 *  image and file are { path, type } from a finished upload. */
export async function savePiece(session, b, { db = DB, storage = STORAGE } = {}) {
  requireEdit(session);
  const company = await loadVisibleCompany(session, b.companyId, db);
  const fields = readPiece(b, { partial: Boolean(b.id) });
  for (const [key, col, typeCol] of [['image', 'image_path', null], ['file', 'file_path', 'file_type']]) {
    if (!b[key]) continue;
    if (b[key] === 'remove') { fields[col] = null; if (typeCol) fields[typeCol] = null; continue; }
    const path = await checkStored(storage, company.id, b[key].path);
    if (key === 'image' && !IMAGE_TYPES.includes(path.type)) throw bad('The picture must be a PNG, JPG, GIF or WebP.');
    fields[col] = path.path;
    if (typeCol) fields[typeCol] = path.type;
  }
  if (fields.file_url && !fields.file_path && !('file_type' in fields)) fields.file_type = null;
  if (b.id) {
    if (!UUID_RE.test(String(b.id))) throw bad('Choose a piece.');
    const [have] = await db.select('frontrow', 'portfolio_items', `select=id,company_id&id=eq.${b.id}`) || [];
    if (!have || have.company_id !== company.id) throw bad('Piece not found.', 404);
    const [row] = await db.patch('frontrow', 'portfolio_items', `id=eq.${b.id}`, fields) || [];
    await audit(db, session, 'portfolio.edit', company.id, { id: b.id });
    return { piece: row };
  }
  const [row] = await db.insert('frontrow', 'portfolio_items', { company_id: company.id, status: 'draft', source: 'manual', created_by: session.personId || null, ...fields }) || [];
  await audit(db, session, 'portfolio.add', company.id, { id: row && row.id, kind: fields.kind });
  return { piece: row };
}

/** Publishes, sends for approval, hides or returns pieces to drafts ({ companyId, ids, status }). Parts follow their piece. */
export async function setStatus(session, b, { db = DB, env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  const status = String(b.status || '');
  if (!['published', 'in_review', 'hidden', 'draft'].includes(status)) throw bad('Publish, send for approval, hide or return to drafts.');
  if (status === 'published') requirePublish(session); else requireEdit(session);
  const company = await loadVisibleCompany(session, b.companyId, db);
  if (status === 'published' && company.requires_review && !canApprove(session)) {
    throw bad(`${company.name}’s portfolio needs a manager’s approval, as its updates do. Use Send for Approval.`, 409);
  }
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(String))].filter((id) => UUID_RE.test(id));
  if (!ids.length || ids.length > 2000) throw bad('Choose the pieces.');
  const out = await changeStatus(company, ids, status, { db, env, fetchImpl, now, by: session.personId || null });
  if (status === 'in_review' && out.changed) await askApproval(company, out.changed, session, { db, env, fetchImpl });
  await audit(db, session, `portfolio.${status}`, company.id, { count: out.changed });
  return out;
}

/** Tells managers and super admins that pieces wait for approval. Never throws. */
async function askApproval(company, n, session, { db, env, fetchImpl }) {
  try {
    const access = await db.select('core', 'tool_access', 'select=person_id&tool=eq.frontrow&role=in.(manager,super_admin)') || [];
    const ids = [...new Set(access.map((a) => a.person_id))].filter((id) => id !== session.personId);
    if (!ids.length) return;
    await notify(ids, { kind: 'work', title: `Portfolio pieces to approve: ${company.name}`, body: `${session.fullName || 'The account’s team'} sent ${n} piece${n === 1 ? '' : 's'} for approval.`, url: `/#/clients/${company.id}/portfolio` }, { db, env, fetchImpl });
  } catch (e) { console.error('portfolio approval notice failed', e && e.message); }
}

async function changeStatus(company, ids, status, { db, env, fetchImpl, now, by }) {
  const mine = await selectIn(db, 'frontrow', 'portfolio_items', 'select=id,status,title,kind,part_of&company_id=eq.' + company.id, 'id', ids);
  const parts = await selectIn(db, 'frontrow', 'portfolio_items', 'select=id,status,part_of&company_id=eq.' + company.id, 'part_of', mine.map((i) => i.id), { order: 'id.asc' });
  const all = [...mine, ...parts].filter((i) => i.status !== status);
  const at = new Date(now).toISOString();
  const change = status === 'published' ? { status, published_at: at, published_by: by }
    : status === 'in_review' ? { status, submitted_at: at, submitted_by: by }
    : { status, ...(status === 'draft' ? { published_at: null, published_by: null, submitted_at: null, submitted_by: null } : {}) };
  for (let i = 0; i < all.length; i += 100) {
    await db.patch('frontrow', 'portfolio_items', `id=in.(${all.slice(i, i + 100).map((x) => x.id).join(',')})`, change);
  }
  const fresh = mine.filter((i) => i.status !== status && !i.part_of);
  let emailed = { sent: 0 };
  if (status === 'published' && fresh.length) emailed = await tellClients(company, fresh, { db, env, fetchImpl, now });
  return { changed: all.length, emailed: emailed.sent };
}

/** Takes a piece out for good. Pieces from Work, assistants or GitHub would only come back: hide those. */
export async function deletePiece(session, b, { db = DB, storage = STORAGE } = {}) {
  requireEdit(session);
  const company = await loadVisibleCompany(session, b.companyId, db);
  if (!UUID_RE.test(String(b.id || ''))) throw bad('Choose a piece.');
  const [row] = await db.select('frontrow', 'portfolio_items', `select=id,company_id,source,image_path,file_path&id=eq.${b.id}`) || [];
  if (!row || row.company_id !== company.id) throw bad('Piece not found.', 404);
  if (!['manual', 'office'].includes(row.source)) throw bad('This piece came in from Work, an assistant or GitHub and would come back. Hide it instead.');
  await db.remove('frontrow', 'portfolio_items', `id=eq.${row.id}`);
  for (const p of [row.image_path, row.file_path].filter(Boolean)) {
    try { await storage(`/object/${BUCKET}`, { method: 'DELETE', body: JSON.stringify({ prefixes: [p] }) }); } catch (e) { console.error('portfolio file cleanup failed', e && e.message); }
  }
  await audit(db, session, 'portfolio.delete', company.id, { id: row.id });
  return { done: true };
}

/* ---------- uploads (straight from the browser to Storage, as for the assistants' files) ---------- */

const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');
async function storageJson(storage, path, body) {
  const res = await storage(path, { method: 'POST', body: JSON.stringify(body || {}) });
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(`Storage ${res.status}: ${text.slice(0, 300)}`), { status: res.status });
  return text ? JSON.parse(text) : null;
}

/** Step 1: checks type and size, and answers a one-time address to PUT the file to. */
export async function startUpload(session, b, { db = DB, storage = STORAGE } = {}) {
  requireEdit(session);
  const company = await loadVisibleCompany(session, b.companyId, db);
  const type = clean(b.type, 60).toLowerCase();
  const size = Number(b.size);
  if (!TYPES[type]) throw bad('Upload a picture (PNG, JPG, GIF, WebP), a PDF, an MP4 video or an email’s HTML.');
  if (!Number.isFinite(size) || size <= 0) throw bad('That file is empty.');
  if (size > MAX_BYTES) throw bad('That file is over 50 MB.');
  const base = clean(b.name, 200).toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '').normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'file';
  const path = `companies/${company.id}/${crypto.randomUUID()}-${base}.${TYPES[type]}`;
  const signed = await storageJson(storage, `/object/upload/sign/${BUCKET}/${encodePath(path)}`, {});
  if (!signed || typeof signed.url !== 'string' || !signed.url.startsWith(`/object/upload/sign/${BUCKET}/`)) throw new Error('Storage gave no upload address.');
  return { path, contentType: type, uploadUrl: `${process.env.SUPABASE_URL}/storage/v1${signed.url}` };
}

/** Step 3 (in savePiece): the file is there, under this account, with an allowed type and size. */
async function checkStored(storage, companyId, path) {
  const m = PATH_RE.exec(String(path || ''));
  if (!m || m[1] !== companyId) throw bad('That upload doesn’t belong to this account. Upload it again.');
  const dir = path.slice(0, path.lastIndexOf('/'));
  const name = path.slice(path.lastIndexOf('/') + 1);
  const found = await storageJson(storage, `/object/list/${BUCKET}`, { prefix: dir, search: name, limit: 5, offset: 0 });
  const obj = Array.isArray(found) ? found.find((o) => o && o.name === name) : null;
  if (!obj) throw bad('The file didn’t reach storage. Try the upload again.');
  const size = Number(obj.metadata && (obj.metadata.size ?? obj.metadata.contentLength));
  const type = String((obj.metadata && obj.metadata.mimetype) || '').toLowerCase().split(';')[0];
  if (!(size > 0 && size <= MAX_BYTES) || TYPES[type] !== m[4]) throw bad(size > MAX_BYTES ? 'That file is over 50 MB.' : 'That file isn’t the type it said it was. Upload it again.');
  return { path, type };
}

/* ---------- settings: auto-publish, Work lists, GitHub folders ---------- */

export async function saveSettings(session, b, { db = DB } = {}) {
  if (!can(ROLE(session), 'manageClients')) throw bad('Only managers and super admins change how an account’s portfolio publishes.', 403);
  const company = await loadVisibleCompany(session, b.companyId, db);
  await db.patch('frontrow', 'companies', `id=eq.${company.id}`, { portfolio_auto: b.portfolioAuto === true });
  await audit(db, session, 'portfolio.settings', company.id, { portfolioAuto: b.portfolioAuto === true });
  return { done: true };
}

/** Which Work lists belong to the account ({ companyId, lists: [project ids] }): what finishes there becomes a draft. */
export async function linkLists(session, b, { db = DB } = {}) {
  requireEdit(session);
  const company = await loadVisibleCompany(session, b.companyId, db);
  const want = new Set((Array.isArray(b.lists) ? b.lists : []).map(String).filter((id) => UUID_RE.test(id)));
  if (want.size > 200) throw bad('That’s too many lists for one account.');
  const { linked, available } = await workListsFor(session, company.id, db);
  const allowed = new Set([...linked, ...available].map((p) => p.id));
  if ([...want].some((id) => !allowed.has(id))) throw bad('Choose lists you can see, outside members-only spaces.');
  const off = linked.filter((p) => !want.has(p.id)).map((p) => p.id);
  const on = [...want].filter((id) => !linked.some((p) => p.id === id));
  if (off.length) await db.patch('core', 'work_projects', `id=in.(${off.join(',')})&client_company_id=eq.${company.id}`, { client_company_id: null });
  if (on.length) await db.patch('core', 'work_projects', `id=in.(${on.join(',')})`, { client_company_id: company.id });
  await audit(db, session, 'portfolio.lists', company.id, { on: on.length, off: off.length });
  return { done: true, on: on.length, off: off.length };
}

/** Adds or changes a GitHub folder ({ companyId, id?, repo, branch, path, skip }). Accepts a github.com address too. */
export async function saveSource(session, b, { db = DB } = {}) {
  requireEdit(session);
  const company = await loadVisibleCompany(session, b.companyId, db);
  let repo = String(b.repo || '').trim().replace(/\.git$/, '');
  let path = String(b.path || '').trim();
  let branch = String(b.branch || '').trim() || 'main';
  const gh = /^https:\/\/github\.com\/([^/]+\/[^/]+)(?:\/tree\/([^/]+)\/?(.*))?$/.exec(repo);
  if (gh) { repo = gh[1]; if (gh[2]) branch = gh[2]; if (gh[3] && !path) path = decodeURIComponent(gh[3]); }
  if (!/^[A-Za-z0-9_.-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/.test(repo)) throw bad('Give the GitHub folder as owner/repository, or its github.com address.');
  if (!/^[A-Za-z0-9_./-]{1,100}$/.test(branch)) throw bad('That branch name won’t work.');
  path = path.replace(/^\/+|\/+$/g, '');
  if (path.length > 300 || /\.\./.test(path)) throw bad('That folder path won’t work.');
  const skip = (Array.isArray(b.skip) ? b.skip : String(b.skip || '').split(/[\n,]+/)).map((s) => String(s).trim().replace(/^\/+|\/+$/g, '')).filter(Boolean).slice(0, 50);
  if (skip.some((s) => s.length > 300 || /\.\./.test(s))) throw bad('A folder to leave out won’t work.');
  const row = { company_id: company.id, kind: 'github', repo, branch, path, skip };
  let saved;
  try {
    if (b.id) {
      if (!UUID_RE.test(String(b.id))) throw bad('Choose a folder.');
      [saved] = await db.patch('frontrow', 'portfolio_sources', `id=eq.${b.id}&company_id=eq.${company.id}`, row) || [];
      if (!saved) throw bad('Folder not found.', 404);
    } else [saved] = await db.insert('frontrow', 'portfolio_sources', { ...row, created_by: session.personId || null }) || [];
  } catch (e) {
    if (e && /23505|duplicate/.test(String(e.body || e.message || ''))) throw bad('That folder is already set up for this account.');
    throw e;
  }
  await audit(db, session, 'portfolio.source', company.id, { repo, path });
  return { source: saved };
}

export async function deleteSource(session, b, { db = DB } = {}) {
  requireEdit(session);
  const company = await loadVisibleCompany(session, b.companyId, db);
  if (!UUID_RE.test(String(b.id || ''))) throw bad('Choose a folder.');
  await db.remove('frontrow', 'portfolio_sources', `id=eq.${b.id}&company_id=eq.${company.id}`);
  await audit(db, session, 'portfolio.source_delete', company.id, { id: b.id });
  return { done: true };
}

/** "Check now" on the tab: finished Work, the assistants' files and the account's GitHub folders. */
export async function checkNow(session, b, deps = {}) {
  requireEdit(session);
  const db = deps.db || DB;
  const company = await loadVisibleCompany(session, b.companyId, db);
  const work = await captureWork({ ...deps, db, companyId: company.id });
  const assistants = await captureAssistantFiles({ ...deps, db, companyId: company.id });
  const sources = await db.select('frontrow', 'portfolio_sources', `select=*&company_id=eq.${company.id}`) || [];
  const github = [];
  for (const s of sources) github.push(await runGithubSource(s, { ...deps, db }));
  return { work, assistants, github };
}

/* ---------- where drafts come from ---------- */

async function existingRefs(db, companyIds, source) {
  const have = new Set();
  for (const cid of companyIds) {
    for (const r of await selectAll(db, 'frontrow', 'portfolio_items', `select=company_id,source_ref&company_id=eq.${cid}&source=eq.${source}&source_ref=not.is.null&order=id.asc`, { max: 50000 })) have.add(`${r.company_id}|${r.source_ref}`);
  }
  return have;
}

/** Drafts from Work items finished in the last `days` days, in lists that belong to an account or linked to one. */
export async function captureWork({ db = DB, now = Date.now(), days = 40, companyId = null } = {}) {
  const out = { found: 0, added: 0 };
  const since = new Date(now - days * DAY).toISOString();
  let projects;
  try { projects = await selectAll(db, 'core', 'work_projects', `select=id,space_id,name,client_company_id&client_company_id=not.is.null${companyId ? `&client_company_id=eq.${companyId}` : ''}&archived=eq.false&order=id.asc`); }
  catch { return { ...out, skipped: 'sql/030 is not applied.' }; }
  const links = await selectAll(db, 'core', 'work_links', `select=item_id,company_id&company_id=not.is.null${companyId ? `&company_id=eq.${companyId}` : ''}&order=id.asc`);
  const candidates = [];
  for (let i = 0; i < projects.length; i += 60) {
    candidates.push(...await selectAll(db, 'core', 'work_items', `select=id,project_id,title,completed_at,archived&closed=eq.true&archived=eq.false&completed_at=gte.${since}&project_id=in.(${projects.slice(i, i + 60).map((p) => p.id).join(',')})&order=id.asc`));
  }
  candidates.push(...(await selectIn(db, 'core', 'work_items', `select=id,project_id,title,completed_at,archived&closed=eq.true&archived=eq.false&completed_at=gte.${since}`, 'id', [...new Set(links.map((l) => l.item_id))])));
  if (!candidates.length) return out;
  // Never from a members-only space, and only from lists still there.
  const allProjects = await selectIn(db, 'core', 'work_projects', 'select=id,space_id,name,client_company_id,archived', 'id', [...new Set(candidates.map((c) => c.project_id))]);
  const spaces = await selectIn(db, 'core', 'work_spaces', 'select=id,members_only,archived', 'id', [...new Set(allProjects.map((p) => p.space_id))]);
  const proj = new Map(allProjects.map((p) => [p.id, p]));
  const open = new Set(spaces.filter((s) => !s.members_only && !s.archived).map((s) => s.id));
  const companiesOf = (item) => {
    const p = proj.get(item.project_id);
    if (!p || p.archived || !open.has(p.space_id)) return [];
    const set = new Set(links.filter((l) => l.item_id === item.id).map((l) => l.company_id));
    if (p.client_company_id) set.add(p.client_company_id);
    return [...set].filter((c) => !companyId || c === companyId);
  };
  const rows = [];
  const seen = new Set();
  for (const item of candidates) {
    for (const cid of companiesOf(item)) {
      if (seen.has(`${cid}|${item.id}`)) continue;
      seen.add(`${cid}|${item.id}`);
      rows.push({ company_id: cid, item });
    }
  }
  out.found = rows.length;
  const have = await existingRefs(db, [...new Set(rows.map((r) => r.company_id))], 'work');
  const fresh = rows.filter((r) => !have.has(`${r.company_id}|${r.item.id}`)).map(({ company_id, item }) => ({
    company_id, status: 'draft', source: 'work', source_ref: item.id, work_item_id: item.id,
    kind: guessKind(`${item.title} ${(proj.get(item.project_id) || {}).name || ''}`), title: clean(item.title, 160) || 'Work done',
    done_on: nyDay(item.completed_at)
  }));
  for (let i = 0; i < fresh.length; i += 200) await db.insert('frontrow', 'portfolio_items', fresh.slice(i, i + 200));
  out.added = fresh.length;
  return out;
}

const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();
const AGENT_KIND = { strategy: 'strategy', playbook: 'plan', report: 'report', deliverable: 'document' };

/** Drafts from what the digital team saved for a client: strategies, playbooks, reports and deliverables. */
export async function captureAssistantFiles({ db = DB, companyId = null } = {}) {
  const out = { found: 0, added: 0 };
  let files;
  try { files = await selectAll(db, 'core', 'agent_files', 'select=id,client,title,kind,created_at,archived&archived=eq.false&client=not.is.null&kind=in.(strategy,playbook,report,deliverable)&order=id.asc'); }
  catch { return out; }
  if (!files.length) return out;
  const companies = await db.select('frontrow', 'companies', `select=id,name&demo=eq.false${companyId ? `&id=eq.${companyId}` : ''}`) || [];
  // "Sample Shop GA" belongs to Sample Shop: the longest account name the client starts with.
  const match = (client) => {
    const c = slug(client);
    return companies.filter((x) => slug(x.name) && (c === slug(x.name) || c.startsWith(`${slug(x.name)} `))).sort((a, b) => slug(b.name).length - slug(a.name).length)[0] || null;
  };
  const rows = files.map((f) => ({ f, company: match(f.client) })).filter((r) => r.company);
  out.found = rows.length;
  if (!rows.length) return out;
  const have = await existingRefs(db, [...new Set(rows.map((r) => r.company.id))], 'assistant');
  const versions = await selectIn(db, 'core', 'agent_file_versions', 'select=file_id,version,link', 'file_id', rows.map((r) => r.f.id), { order: 'file_id.asc,version.desc' });
  const linkOf = (id) => { const v = versions.find((x) => x.file_id === id && x.link && httpsOk(x.link)); return v ? v.link : null; };
  const fresh = rows.filter((r) => !have.has(`${r.company.id}|${r.f.id}`)).map(({ f, company }) => ({
    company_id: company.id, status: 'draft', source: 'assistant', source_ref: String(f.id),
    kind: AGENT_KIND[f.kind] || guessKind(f.title, { fallback: 'document' }), title: clean(f.title, 160) || 'Document',
    link_url: linkOf(f.id), done_on: nyDay(f.created_at)
  }));
  for (let i = 0; i < fresh.length; i += 200) await db.insert('frontrow', 'portfolio_items', fresh.slice(i, i + 200));
  out.added = fresh.length;
  return out;
}

/* ---------- a GitHub folder ---------- */

const MEDIA = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', mp4: 'video/mp4', html: 'text/html', htm: 'text/html' };
const cdn = (repo, sha, path) => `https://cdn.jsdelivr.net/gh/${repo}@${sha}/${String(path).split('/').map(encodeURIComponent).join('/')}`;

/** The repository's newest commit and its files, from GitHub (or jsDelivr when GitHub is busy). */
export async function githubFiles(repo, branch, { env = process.env, fetchImpl = fetch } = {}) {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'mkc-core-portfolio', ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}) };
  const c = await fetchImpl(`https://api.github.com/repos/${repo}/commits/${encodeURIComponent(branch)}`, { headers });
  if (c.ok) {
    const sha = String((await c.json()).sha || '');
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('GitHub gave no commit.');
    const t = await fetchImpl(`https://api.github.com/repos/${repo}/git/trees/${sha}?recursive=1`, { headers });
    if (!t.ok) throw new Error(`GitHub ${t.status} listing the folder.`);
    const tree = await t.json();
    return { sha, files: (tree.tree || []).filter((x) => x.type === 'blob').map((x) => ({ path: x.path, size: Number(x.size) || 0, hash: x.sha || null })) };
  }
  if (c.status === 404) throw new Error('GitHub can’t find that repository or branch. It must be public.');
  // Rate limited (GitHub allows 60 calls an hour without a key): ask jsDelivr, which mirrors public repositories.
  const r = await fetchImpl(`https://data.jsdelivr.com/v1/packages/gh/${repo}@${encodeURIComponent(branch)}?structure=flat`);
  if (!r.ok) throw new Error(`GitHub ${c.status} and jsDelivr ${r.status}: try again later.`);
  const d = await r.json();
  return { sha: branch, files: (d.files || []).map((f) => ({ path: String(f.name || '').replace(/^\//, ''), size: Number(f.size) || 0, hash: f.hash || null })) };
}

/** The repository's pictures an email uses, by path. */
function pathsInEmail(html, repo) {
  const [owner, name] = repo.split('/');
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:cdn\\.jsdelivr\\.net/gh/${esc(owner)}/${esc(name)}@[^/"'\\s]+/|raw\\.githubusercontent\\.com/${esc(owner)}/${esc(name)}/[^/"'\\s]+/|github\\.com/${esc(owner)}/${esc(name)}/(?:raw|blob)/[^/"'\\s]+/|${esc(owner)}\\.github\\.io/${esc(name)}/)([^"'\\s)?#]+)`, 'gi');
  const out = [];
  for (const m of String(html).matchAll(re)) { try { out.push(decodeURIComponent(m[1])); } catch { out.push(m[1]); } }
  return [...new Set(out)];
}

/** A month folder's key (2027/01 → "2027-01"), for choosing between copies. */
const monthKey = (path) => { const m = /(?:^|\/)(20\d\d)\/(0[1-9]|1[0-2])(?:\/|$)/.exec(path); return m ? `${m[1]}-${m[2]}` : ''; };
/** Of several copies of one file, the one to keep: the newest month folder, then the shortest path. */
const keeperOf = (copies) => [...copies].sort((a, b) => monthKey(b.path).localeCompare(monthKey(a.path)) || a.path.length - b.path.length || a.path.localeCompare(b.path))[0];
const COVER_WORDS = /hero|banner|header|preview|cover|feature/i;
const extOf = (path) => (path.split('.').pop() || '').toLowerCase();
const nameOf = (path) => path.split('/').pop();

/** Capitals from the folder's own names ("AmChar GA …") for titles made from lower-case file names ("amchar-ga-…"). */
function casingFrom(paths) {
  const known = new Map();
  const joined = new Map(); // "in store" → "In-Store"
  for (const p of paths) {
    const name = nameOf(p).replace(/\.[a-z0-9]{2,5}$/i, '');
    if (!/[A-Z]/.test(name)) continue;
    for (const w of name.split(/[^A-Za-z0-9-]+/)) {
      if (/^[A-Za-z0-9]+(-[A-Za-z0-9]+)+$/.test(w) && /[A-Z]/.test(w)) joined.set(w.toLowerCase().replace(/-/g, ' '), w);
      for (const part of w.split('-')) if (/[A-Z]/.test(part) && /[a-z]/i.test(part) && !known.has(part.toLowerCase())) known.set(part.toLowerCase(), part);
    }
  }
  return (title, path) => {
    const name = nameOf(path).replace(/\.[a-z0-9]{2,5}$/i, '');
    if (/[A-Z\s]/.test(name)) return title; // the file was named with care: leave it
    let t = ` ${title} `;
    for (const [words, as] of joined) t = t.replace(new RegExp(` ${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} `, 'gi'), ` ${as} `);
    t = t.trim().split(' ').map((w) => (w.includes('-') ? w : known.get(w.toLowerCase()) || w)).join(' ');
    return t[0].toUpperCase() + t.slice(1);
  };
}

/** Brings new files of a GitHub folder in as drafts. Files seen before are left alone, whatever was done with them.
 *  A file kept in two places (the same bytes) is one piece. Pictures an email shows go inside it; a flyer (PDF)
 *  or video it links to stays a piece of its own, with the email's preview picture as its cover. */
export async function runGithubSource(source, { db = DB, env = process.env, fetchImpl = fetch, now = Date.now(), max = 300 } = {}) {
  const counts = { files: 0, added: 0, parts: 0, copies: 0 };
  try {
    const { sha, files } = await githubFiles(source.repo, source.branch, { env, fetchImpl });
    const prefix = source.path ? `${source.path}/` : '';
    const skip = (source.skip || []).map((s) => `${s.replace(/\/+$/, '')}/`);
    const media = files.filter((f) => {
      const ext = extOf(f.path);
      const name = nameOf(f.path).toLowerCase();
      return MEDIA[ext] && (!prefix || f.path.startsWith(prefix)) && !skip.some((s) => f.path.startsWith(s) || f.path === s.slice(0, -1))
        && name !== 'index.html' && !(ext !== 'mp4' && f.size > 25 * 1024 * 1024) && !(ext === 'mp4' && f.size > 20 * 1024 * 1024);
    });
    counts.files = media.length;
    const ref = (path) => `${source.repo}:${path}`;
    const have = new Map((await selectAll(db, 'frontrow', 'portfolio_items', `select=id,source_ref,status&company_id=eq.${source.company_id}&source=eq.github&order=id.asc`, { max: 50000 })).map((r) => [r.source_ref, r]));
    const size = new Map(media.map((f) => [f.path, f.size]));
    // Copies: one piece per file's bytes. A copy already brought in settles the rest.
    const groups = new Map();
    for (const f of media) { const k = f.hash ? `hash|${f.hash}` : `path|${f.path}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); }
    const fresh = [...groups.values()].filter((g) => !g.some((f) => have.has(ref(f.path))));
    const kind = (f) => MEDIA[extOf(f.path)];
    const today = nyDay(now);
    // Emails first, so their pictures can go inside them.
    const emailGroups = fresh.filter((g) => kind(g[0]) === 'text/html').slice(0, max);
    const emails = emailGroups.map(keeperOf);
    counts.copies += emailGroups.reduce((n, g) => n + g.length - 1, 0);
    const shows = new Map(); // email path → paths it uses, in order
    const partOf = new Map(); // picture path → email path
    for (const e of emails.slice(0, 40)) {
      try {
        const res = await fetchImpl(cdn(source.repo, sha, e.path));
        if (!res.ok) continue;
        const used = pathsInEmail((await res.text()).slice(0, 2_000_000), source.repo).filter((p) => size.has(p));
        shows.set(e.path, used);
        for (const p of used) if (IMAGE_TYPES.includes(MEDIA[extOf(p)]) && !partOf.has(p)) partOf.set(p, e.path);
      } catch (err) { console.error('portfolio email read failed', e.path, err && err.message); }
    }
    const pictures = (emailPath) => (shows.get(emailPath) || []).filter((p) => IMAGE_TYPES.includes(MEDIA[extOf(p)]));
    // An email's cover: its hero or preview picture, else its biggest one that isn't a logo.
    const coverOf = (emailPath) => {
      const pics = pictures(emailPath);
      return pics.find((p) => COVER_WORDS.test(nameOf(p))) || [...pics].filter((p) => !/logo|icon/i.test(nameOf(p))).sort((a, b) => size.get(b) - size.get(a))[0] || pics[0] || null;
    };
    // A flyer or video an email links to: the email's preview picture is its cover (else the email's own cover).
    const linkedCover = new Map();
    for (const e of emails) for (const p of shows.get(e.path) || []) if (!IMAGE_TYPES.includes(MEDIA[extOf(p)]) && !linkedCover.has(p)) {
      const preview = pictures(e.path).find((x) => /preview|cover|thumb/i.test(nameOf(x))) || coverOf(e.path);
      if (preview) linkedCover.set(p, preview);
    }
    const titled = casingFrom(media.map((f) => f.path));
    const row = (f, extra = {}) => {
      const type = MEDIA[extOf(f.path)];
      const image = IMAGE_TYPES.includes(type);
      const cover = type === 'text/html' ? coverOf(f.path) : linkedCover.get(f.path) || null;
      return {
        company_id: source.company_id, status: 'draft', source: 'github', source_ref: ref(f.path),
        kind: guessKind(nameOf(f.path), { ext: extOf(f.path), fallback: 'design' }), title: clean(titled(titleFromFile(f.path), f.path), 160) || 'Untitled', done_on: dayForPath(f.path, today),
        image_url: image ? cdn(source.repo, sha, f.path) : cover ? cdn(source.repo, sha, cover) : null,
        file_url: image ? null : cdn(source.repo, sha, f.path), file_type: image ? null : type, ...extra
      };
    };
    const savedEmails = [];
    for (let i = 0; i < emails.length; i += 100) savedEmails.push(...(await db.insert('frontrow', 'portfolio_items', emails.slice(i, i + 100).map((f) => row(f))) || []));
    const emailId = new Map([...savedEmails.map((s) => [s.source_ref, s.id]), ...[...have].map(([k, v]) => [k, v.id])]);
    const others = [];
    for (const g of fresh.filter((x) => kind(x[0]) !== 'text/html').slice(0, Math.max(0, max - emails.length))) {
      // Keep the copy an email shows, if one does: that is the one the client saw.
      const shown = g.find((f) => partOf.has(f.path));
      const keep = shown || keeperOf(g);
      counts.copies += g.length - 1;
      const owner = shown && partOf.get(shown.path);
      const id = owner && emailId.get(ref(owner));
      if (id) counts.parts++;
      others.push(row(keep, id ? { part_of: id, status: (have.get(ref(owner)) || {}).status || 'draft' } : {}));
    }
    for (let i = 0; i < others.length; i += 100) await db.insert('frontrow', 'portfolio_items', others.slice(i, i + 100));
    counts.added = emails.length + others.length;
    await db.patch('frontrow', 'portfolio_sources', `id=eq.${source.id}`, { last_run_at: new Date(now).toISOString(), last_sha: String(sha).slice(0, 100), last_counts: counts, last_error: null });
    return { id: source.id, ...counts };
  } catch (e) {
    const error = clean(String((e && e.message) || e), 300);
    console.error('portfolio github failed', source.repo, error);
    try { await db.patch('frontrow', 'portfolio_sources', `id=eq.${source.id}`, { last_run_at: new Date(now).toISOString(), last_error: error }); } catch { /* the row may be gone */ }
    return { id: source.id, ...counts, error };
  }
}

/* ---------- telling clients ---------- */

/** One email per client who chose "every update", at most one a day per account. */
async function tellClients(company, items, { db, env, fetchImpl, now }) {
  const out = { sent: 0, skipped: 0 };
  // Only while the account is active, and never for the demo.
  if (company.demo || company.active === false) return out;
  const [org] = await orgsByIds([company.organization_id], db);
  if (!org) return out;
  const portalUrl = `${portalBase(org, env)}#/portfolio`;
  const day = nyDay(now);
  for (const person of await companyPeople(company.id, db)) {
    if (person.emailMode !== 'each' || undeliverable(person.email)) { out.skipped++; continue; }
    const mail = portfolioEmail({ org, companyName: company.name, items: items.map((i) => ({ title: i.title, kind: i.kind })), portalUrl, kinds: KINDS }, env);
    const err = await sendEmail({ to: person.email, ...mail, key: `portfolio-${company.id}-${person.id}-${day}` }, env, fetchImpl);
    if (err) console.error('portfolio email failed', company.id, err); else out.sent++;
  }
  return out;
}

/* ---------- the daily job's part ---------- */

/** Mondays: publish drafts of accounts set to publish automatically; remind the team of the rest. */
export async function weeklyPass({ db = DB, env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  const out = { published: 0, accounts: 0, reminded: 0 };
  const today = nyDay(now);
  const drafts = await selectAll(db, 'frontrow', 'portfolio_items', 'select=id,company_id,done_on,part_of,status&status=in.(draft,in_review)&order=id.asc', { max: 50000 });
  const top = drafts.filter((d) => !d.part_of);
  if (!top.length) return out;
  const companies = await selectIn(db, 'frontrow', 'companies', 'select=id,name,organization_id,portfolio_auto,requires_review,primary_owner_person_id,demo,active&active=eq.true&demo=eq.false', 'id', [...new Set(top.map((d) => d.company_id))]);
  const byPerson = new Map();
  for (const c of companies) {
    const mine = top.filter((d) => d.company_id === c.id);
    if (c.portfolio_auto) {
      const ready = mine.filter((d) => d.done_on <= today).map((d) => d.id);
      if (!ready.length) continue;
      await changeStatus(c, ready, 'published', { db, env, fetchImpl, now, by: null });
      out.published += ready.length;
      out.accounts++;
      continue;
    }
    for (const p of await companyStaff(c, db)) {
      if (!byPerson.has(p.id)) byPerson.set(p.id, { person: p, lines: [] });
      byPerson.get(p.id).lines.push({ name: c.name, n: mine.length, id: c.id });
    }
  }
  for (const { person, lines } of byPerson.values()) {
    const total = lines.reduce((s, l) => s + l.n, 0);
    const text = lines.map((l) => `${l.name}: ${l.n} piece${l.n === 1 ? '' : 's'}`);
    await notify([person.id], { kind: 'work', title: `Portfolio pieces to publish: ${total}`, body: text.join(' · ').slice(0, 280), url: lines.length === 1 ? `/#/clients/${lines[0].id}/portfolio` : '/#/clients' }, { db, env, fetchImpl });
    const mail = staffEmail({ title: `Portfolio pieces to publish: ${total}`, intro: 'Work finished last week is waiting in these accounts’ portfolios. Look it over, add what it did for the client, and publish:', lines: text, url: `${managerUrl(env)}/#/clients${lines.length === 1 ? `/${lines[0].id}/portfolio` : ''}`, label: 'Open MKC Core' }, env);
    if (!(await sendEmail({ to: person.email, ...mail, from: env.STAFF_FROM_EMAIL || env.FROM_EMAIL, key: `portfolio-remind-${person.id}-${today}` }, env, fetchImpl))) out.reminded++;
  }
  return out;
}

/** Last month's recap for every account with anything in it: counted until the 8th (New York), then frozen. */
export async function recapPass({ db = DB, now = Date.now() } = {}) {
  const out = { counted: 0, frozen: 0 };
  const today = nyDay(now);
  const [y, m, d] = today.split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
  const next = `${today.slice(0, 7)}-01`;
  const freeze = d >= 8;
  let items;
  try { items = await selectAll(db, 'frontrow', 'portfolio_items', `select=company_id,kind,part_of&status=eq.published&done_on=gte.${prev}&done_on=lt.${next}&order=id.asc`, { max: 50000 }); }
  catch { return { ...out, skipped: 'sql/030 is not applied.' }; }
  // Updates by New York day; a day's margin either side, then each counted where it falls.
  const updates = (await selectAll(db, 'frontrow', 'updates', `select=company_id,published_at&status=eq.published&published_at=gte.${new Date(Date.parse(prev) - DAY).toISOString()}&published_at=lt.${new Date(Date.parse(next) + DAY).toISOString()}&order=id.asc`, { max: 50000 }))
    .filter((u) => monthOf(nyDay(u.published_at)) === prev.slice(0, 7));
  const recaps = await db.select('frontrow', 'portfolio_recaps', `select=company_id,frozen_at&month=eq.${prev}`) || [];
  const companies = new Set([...items.map((i) => i.company_id), ...updates.map((u) => u.company_id), ...recaps.map((r) => r.company_id)]);
  for (const cid of companies) {
    const r = recaps.find((x) => x.company_id === cid);
    if (r && r.frozen_at) continue;
    const counts = {};
    for (const i of items.filter((x) => x.company_id === cid && !x.part_of)) counts[i.kind] = (counts[i.kind] || 0) + 1;
    const row = {
      company_id: cid, month: prev, counts,
      items: Object.entries(counts).filter(([k]) => k !== 'duty').reduce((s, [, n]) => s + n, 0), duties: counts.duty || 0,
      updates: updates.filter((u) => u.company_id === cid).length, ...(freeze ? { frozen_at: new Date(now).toISOString() } : {})
    };
    await db.insert('frontrow', 'portfolio_recaps', row, { onConflict: 'company_id,month' });
    out.counted++;
    if (freeze) out.frozen++;
  }
  return out;
}

/** The portfolio part of the daily job: drafts from Work, assistants and GitHub; Monday's run; the monthly recap. */
export async function portfolioDaily({ db = DB, env = process.env, fetchImpl = fetch, now = Date.now(), deadline = Date.now() + 120_000 } = {}) {
  const out = {};
  const step = async (name, fn) => { try { out[name] = await fn(); } catch (e) { console.error(`portfolio ${name} failed`, e); out[name] = { error: e.message }; } };
  await step('work', () => captureWork({ db, now }));
  await step('assistants', () => captureAssistantFiles({ db }));
  await step('github', async () => {
    let sources = [];
    try { sources = await db.select('frontrow', 'portfolio_sources', 'select=*&order=last_run_at.asc.nullsfirst&limit=50') || []; } catch { return { skipped: 'sql/030 is not applied.' }; }
    const res = [];
    for (const s of sources) { if (Date.now() > deadline) break; res.push(await runGithubSource(s, { db, env, fetchImpl, now })); }
    return { sources: res.length, added: res.reduce((n, r) => n + (r.added || 0), 0), errors: res.filter((r) => r.error).length };
  });
  const weekday = new Date(`${nyDay(now)}T12:00:00Z`).getUTCDay();
  if (weekday === 1) await step('weekly', () => weeklyPass({ db, env, fetchImpl, now }));
  await step('recap', () => recapPass({ db, now }));
  return out;
}

export { monthLabel, countWords };
