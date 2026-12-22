import { select, UUID_RE, esc } from './core.js';
import { sanitizeHtml, asDocument, VIEW_HEADERS } from './sanitize.js';

/* Frontrow — an account's portfolio as its client sees it (sql/030).
 * Shared by Frontrow (the client's Portfolio page) and Frontrow Manager (its
 * "Client view" preview); copied, and a test keeps the copies identical.
 *
 * Only published entries show. Each month (New York time, newest first) has
 *   gallery   deliverables with a picture or file, in the order they were done
 *   duties    work done without a deliverable (kind 'duty'), as a list
 *   counts    deliverables by kind, duties done and updates posted
 * A month whose recap is frozen (frontrow.portfolio_recaps) keeps the recap's
 * numbers; the others are counted from what is published now.
 *
 * Pictures and files uploaded by the team, or copied from an account's
 * private repository, are in the private Storage bucket "portfolio" and go
 * out as signed links good for an hour; ones from a public GitHub folder are
 * linked as they are. Emails open in the same sandboxed viewer as update
 * pages (emailPage), their pictures pointed at those copies. */

export const BUCKET = 'portfolio';
const SIGN_SECONDS = 3600;
const MAX_HTML = 2_000_000;
// Where a deliverable's email HTML may be fetched from when it isn't in Storage.
const HTML_HOSTS = ['cdn.jsdelivr.net', 'raw.githubusercontent.com'];

/* Every kind of work, grouped by the value it brings (MK, Dec 21: "not all work
 * for clients is design… cleverly position even things like strategies"). The
 * groups order the page: thinking first, then making, then running. */
export const GROUPS = [
  { id: 'strategy', label: 'Strategy & planning', color: '#4F46E5' },
  { id: 'creative', label: 'Creative', color: '#DB2777' },
  { id: 'content', label: 'Campaigns & content', color: '#EA580C' },
  { id: 'systems', label: 'Systems & setup', color: '#0D9488' },
  { id: 'reporting', label: 'Reports & meetings', color: '#2563EB' },
  { id: 'other', label: 'Other work', color: '#64748B' },
  { id: 'duty', label: 'Tasks done', color: '#475569' }
];
export const KINDS = [
  { id: 'strategy', group: 'strategy', label: 'Strategy', plural: 'strategies' },
  { id: 'plan', group: 'strategy', label: 'Plan', plural: 'plans' },
  { id: 'research', group: 'strategy', label: 'Research', plural: 'research pieces' },
  { id: 'design', group: 'creative', label: 'Design', plural: 'designs' },
  { id: 'print', group: 'creative', label: 'Print', plural: 'print pieces' },
  { id: 'web', group: 'creative', label: 'Web page', plural: 'web pages' },
  { id: 'video', group: 'creative', label: 'Video', plural: 'videos' },
  { id: 'campaign', group: 'content', label: 'Campaign', plural: 'campaigns' },
  { id: 'email', group: 'content', label: 'Email', plural: 'emails' },
  { id: 'social', group: 'content', label: 'Social post', plural: 'social posts' },
  { id: 'copy', group: 'content', label: 'Copywriting', plural: 'pieces of copy' },
  { id: 'setup', group: 'systems', label: 'Setup', plural: 'setups' },
  { id: 'training', group: 'systems', label: 'Training', plural: 'trainings' },
  { id: 'report', group: 'reporting', label: 'Report', plural: 'reports' },
  { id: 'meeting', group: 'reporting', label: 'Meeting', plural: 'meetings' },
  { id: 'document', group: 'other', label: 'Document', plural: 'documents' },
  { id: 'other', group: 'other', label: 'Other', plural: 'other pieces' },
  { id: 'duty', group: 'duty', label: 'Task done', plural: 'tasks done' }
];
export const KIND_IDS = KINDS.map((k) => k.id);
const kindOf = (id) => KINDS.find((k) => k.id === id) || KINDS.find((k) => k.id === 'other');
const label = (id) => kindOf(id).label;
export const groupOf = (id) => GROUPS.find((g) => g.id === kindOf(id).group);

const NY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
/** The New York calendar day of a moment, YYYY-MM-DD. */
export const nyDay = (t = Date.now()) => NY.format(new Date(t));
export const monthOf = (day) => String(day || '').slice(0, 7);
export function monthLabel(month) {
  const [y, m] = String(month).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** "3 designs, 2 emails and 4 tasks done", from counts by kind. */
export function countWords(counts) {
  const parts = KINDS.filter((k) => counts[k.id] > 0).map((k) => `${counts[k.id]} ${counts[k.id] === 1 ? k.label.toLowerCase() : k.plural}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] || '';
}

function storageFetch(path, init = {}) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Storage is not configured (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY).');
  return fetch(`${url}/storage/v1${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
}
export const STORAGE = storageFetch;
const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');

/** Signed links for stored files: Map(path → https link). A path Storage can't sign is left out. */
export async function signPaths(paths, storage = storageFetch) {
  const out = new Map();
  const want = [...new Set(paths.filter(Boolean))];
  for (let i = 0; i < want.length; i += 100) {
    try {
      const res = await storage(`/object/sign/${BUCKET}`, { method: 'POST', body: JSON.stringify({ expiresIn: SIGN_SECONDS, paths: want.slice(i, i + 100) }) });
      if (!res.ok) { console.error('portfolio sign failed', res.status); continue; }
      for (const r of await res.json() || []) {
        const rel = r && (r.signedURL || r.signedUrl);
        if (r && r.path && typeof rel === 'string' && rel.startsWith('/object/sign/')) out.set(r.path, `${process.env.SUPABASE_URL}/storage/v1${rel}`);
      }
    } catch (e) { console.error('portfolio sign failed', e && e.message); }
  }
  return out;
}

async function allRows(db, schema, table, query) {
  const out = [];
  for (let off = 0; off < 10000; off += 1000) {
    const rows = await db.select(schema, table, `${query}&limit=1000&offset=${off}`) || [];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

const ITEM_COLS = 'id,kind,title,impact,note,done_on,status,image_path,file_path,file_type,image_url,file_url,link_url,source,source_ref,part_of,work_item_id,sort,published_at,created_at';

/** One entry for a page: links signed, emails pointed at the viewer. */
export function shapeItem(i, signed, viewBase) {
  const img = i.image_path ? signed.get(i.image_path) || null : i.image_url || null;
  const file = i.file_path ? signed.get(i.file_path) || null : i.file_url || null;
  const isEmail = i.file_type === 'text/html';
  return {
    id: i.id, kind: i.kind, kindLabel: label(i.kind), group: groupOf(i.kind).id, groupLabel: groupOf(i.kind).label, color: groupOf(i.kind).color,
    title: i.title, impact: i.impact || '', note: i.note || '', doneOn: i.done_on, status: i.status,
    imageUrl: img,
    // An email opens in the sandboxed viewer, never as a raw file.
    fileUrl: isEmail ? `${viewBase}${i.id}` : file,
    fileType: i.file_type || null, isEmail,
    linkUrl: i.link_url || null
  };
}

/** Builds the months of a portfolio from its entries, updates and recaps. */
export function monthsOf(items, updates, recaps, { signed = new Map(), viewBase = '' } = {}) {
  const parts = new Map();
  for (const p of items.filter((x) => x.part_of)) {
    if (!parts.has(p.part_of)) parts.set(p.part_of, []);
    parts.get(p.part_of).push(p);
  }
  const months = new Map();
  const month = (m) => {
    if (!months.has(m)) months.set(m, { month: m, label: monthLabel(m), gallery: [], duties: [], groups: [], counts: {}, deliverables: 0, dutiesDone: 0, updates: 0, frozen: false, note: '' });
    return months.get(m);
  };
  for (const i of items.filter((x) => !x.part_of)) {
    const m = month(monthOf(i.done_on));
    const shaped = { ...shapeItem(i, signed, viewBase), parts: (parts.get(i.id) || []).map((p) => shapeItem(p, signed, viewBase)) };
    if (i.kind === 'duty') m.duties.push(shaped); else m.gallery.push(shaped);
    m.counts[i.kind] = (m.counts[i.kind] || 0) + 1;
  }
  for (const u of updates) month(monthOf(nyDay(u.published_at))).updates++;
  for (const r of recaps) {
    const m = month(String(r.month).slice(0, 7));
    m.note = r.note || '';
    if (r.frozen_at) { m.frozen = true; m.counts = { ...(r.counts || {}) }; m.updates = r.updates || 0; }
  }
  const out = [...months.values()].sort((a, b) => b.month.localeCompare(a.month));
  const groupRank = (g) => GROUPS.findIndex((x) => x.id === g);
  for (const m of out) {
    // Strategy first, then creative, content, systems, reports; newest first in each.
    m.gallery.sort((a, b) => groupRank(a.group) - groupRank(b.group) || String(b.doneOn).localeCompare(String(a.doneOn)));
    m.groups = GROUPS.filter((g) => g.id !== 'duty').map((g) => ({ id: g.id, label: g.label, color: g.color, items: m.gallery.filter((i) => i.group === g.id) })).filter((g) => g.items.length);
    m.duties.sort((a, b) => String(b.doneOn).localeCompare(String(a.doneOn)));
    m.dutiesDone = m.counts.duty || 0;
    m.deliverables = Object.entries(m.counts).filter(([k]) => k !== 'duty').reduce((s, [, n]) => s + n, 0);
    m.summary = countWords(m.counts);
  }
  return out.filter((m) => m.gallery.length || m.duties.length || m.updates || m.deliverables || m.dutiesDone).slice(0, 36);
}

/** What the client sees: the published portfolio of one account. viewBase is where emails open (…?view=). */
export async function clientPortfolio(companyId, { db = { select }, storage = storageFetch, viewBase = '/api/portfolio?view=' } = {}) {
  if (!UUID_RE.test(String(companyId || ''))) return { months: [], totals: { deliverables: 0, duties: 0, updates: 0 } };
  const items = await allRows(db, 'frontrow', 'portfolio_items', `select=${ITEM_COLS}&company_id=eq.${companyId}&status=eq.published&order=done_on.desc,sort.asc,id.asc`);
  const updates = await allRows(db, 'frontrow', 'updates', `select=id,published_at&company_id=eq.${companyId}&status=eq.published&published_at=not.is.null&order=published_at.desc,id.asc`);
  const recaps = await db.select('frontrow', 'portfolio_recaps', `select=month,counts,items,duties,updates,note,frozen_at&company_id=eq.${companyId}&order=month.desc&limit=36`) || [];
  // Only links for what is shown: a part's picture shows with its deliverable.
  const signed = await signPaths(items.flatMap((i) => [i.image_path, i.file_type === 'text/html' ? null : i.file_path]), storage);
  const months = monthsOf(items, updates, recaps, { signed, viewBase });
  return {
    months,
    totals: {
      deliverables: months.reduce((s, m) => s + m.deliverables, 0),
      duties: months.reduce((s, m) => s + m.dutiesDone, 0),
      updates: months.reduce((s, m) => s + m.updates, 0)
    }
  };
}

function page(status, title, message) {
  return new Response(asDocument(`<h1 style="font-size:20px;color:#15161D">${esc(title)}</h1><p>${esc(message)}</p>`, title), { status, headers: VIEW_HEADERS });
}

/** An email deliverable as a page, cleaned and served like an update page. `allowed(item)` says who may see it. */
export async function emailPage(id, allowed, { db = { select }, storage = storageFetch, fetchImpl = fetch } = {}) {
  const notFound = () => page(404, 'Not available', 'This piece isn’t available. It may have been taken down, or it belongs to another account.');
  if (!UUID_RE.test(String(id || ''))) return notFound();
  const [item] = await db.select('frontrow', 'portfolio_items', `select=${ITEM_COLS},company_id&id=eq.${id}`) || [];
  if (!item || item.file_type !== 'text/html' || !(await allowed(item))) return notFound();
  let html = '';
  try {
    let res;
    if (item.file_path) res = await storage(`/object/${BUCKET}/${encodePath(item.file_path)}`, { method: 'GET' });
    else {
      const u = new URL(String(item.file_url || ''));
      if (u.protocol !== 'https:' || !HTML_HOSTS.includes(u.hostname)) return notFound();
      res = await fetchImpl(u.href, { redirect: 'error' });
    }
    if (!res.ok) return page(502, 'Not available right now', 'This email couldn’t be loaded just now. Try again in a minute.');
    html = await res.text();
  } catch (e) {
    console.error('portfolio email failed', id, e && e.message);
    return page(502, 'Not available right now', 'This email couldn’t be loaded just now. Try again in a minute.');
  }
  if (html.length > MAX_HTML) html = html.slice(0, MAX_HTML);
  try { html = await pointPictures(html, item, { db, storage }); } catch (e) { console.error('portfolio email pictures failed', id, e && e.message); }
  return new Response(asDocument(sanitizeHtml(html) || `<p>${esc(item.title)}</p>`, item.title), { status: 200, headers: VIEW_HEADERS });
}

/** An email from a GitHub folder: its pictures, linked into the repository or by a path next to the email, are
 *  pointed at the copies brought in with it (signed links for a private repository's), and other relative links
 *  at the public folder. Everything else is left as it is. */
async function pointPictures(html, item, { db, storage }) {
  if (item.source !== 'github' || !item.source_ref || !String(item.source_ref).includes(':')) return html;
  const at = String(item.source_ref).indexOf(':');
  const repo = item.source_ref.slice(0, at);
  const emailPath = item.source_ref.slice(at + 1);
  const [owner, name] = repo.split('/');
  if (!owner || !name) return html;
  const parts = await db.select('frontrow', 'portfolio_items', `select=source_ref,image_path,image_url&part_of=eq.${item.id}&limit=500`) || [];
  const signed = await signPaths(parts.map((p) => p.image_path), storage);
  const to = new Map();
  for (const p of parts) {
    const path = String(p.source_ref || '').startsWith(`${repo}:`) ? p.source_ref.slice(repo.length + 1) : '';
    const link = p.image_path ? signed.get(p.image_path) : p.image_url;
    if (path && link) to.set(path, link);
  }
  const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const inRepo = new RegExp(`^https?://(?:cdn\\.jsdelivr\\.net/gh/${rx(owner)}/${rx(name)}@[^/]+/|raw\\.githubusercontent\\.com/${rx(owner)}/${rx(name)}/[^/]+/|github\\.com/${rx(owner)}/${rx(name)}/(?:raw|blob)/[^/]+/|${rx(owner)}\\.github\\.io/${rx(name)}/)([^?#]+)`, 'i');
  const dir = emailPath.includes('/') ? emailPath.slice(0, emailPath.lastIndexOf('/') + 1) : '';
  const base = /^https:\/\/cdn\.jsdelivr\.net\//.test(String(item.file_url || '')) ? item.file_url : null;
  const pathOf = (v) => {
    const m = inRepo.exec(v);
    if (m) { try { return decodeURIComponent(m[1]); } catch { return m[1]; } }
    if (/^[a-z][a-z0-9+.-]*:|^\/|^#/i.test(v)) return null;
    try { return decodeURIComponent(new URL(v, `https://repo/${dir.split('/').map(encodeURIComponent).join('/')}`).pathname.slice(1)); } catch { return null; }
  };
  const attr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  return html.replace(/(\b(?:src|href|background|poster)\s*=\s*)(["'])([^"']*)\2/gi, (all, pre, q, raw) => {
    const v = raw.trim().replace(/&amp;/g, '&');
    const path = v ? pathOf(v) : null;
    if (path && to.has(path)) return `${pre}"${attr(to.get(path))}"`;
    if (path && base && !/^[a-z][a-z0-9+.-]*:/i.test(v)) { try { return `${pre}"${attr(new URL(v, base).href)}"`; } catch { return all; } }
    return all;
  });
}
