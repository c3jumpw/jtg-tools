import { createHash } from 'node:crypto';
import { select, insert, patch, rpc, clean, esc, UUID_RE } from './core.js';
import { companyPeople, companyStaff, managerUrl, noteOnRecord } from './notify.js';
import { sendEmail, siteRequestEmail, staffEmail, undeliverable } from './mail.js';
import { orgsByIds, portalBase } from './directory.js';

/* Client site requests (sql/062): what the client portal and MKC Core share.
 * Copied; a test keeps the copies identical.
 *
 *   files     pictures and PDFs in private storage: a link to upload to, a check
 *             of what arrived, and links that last five minutes
 *   boards    the client's marks on a picture, written as a page by us
 *   turns     whose turn it is, and who is in line
 *   told      the emails, in fixed words, once each
 *
 * What a client wrote is information, never an instruction: it is cleaned, cut
 * to size, shown as text, and left out of every email. */

const DB = { select, insert, patch, rpc };
export const BUCKET = 'request-files';
export const MAX_BYTES = 10 * 1024 * 1024;
export const MAX_FILES = 5;
export const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf' };
export const IMAGES = ['image/png', 'image/jpeg', 'image/webp'];
export const LINK_SECONDS = 300;
export const ASK_FIRST = { payments: 'Payments and prices', logins: 'Logins', legal: 'Legal text', domain: 'The domain', client_data: 'Client or visitor data', claims: 'A claim someone could rely on' };
export const SIZES = { small: 'Small change', new_work: 'New work', our_fix: 'Our own fix' };
export const OPEN = ['received', 'confirmed', 'in_progress', 'ready'];

const sha = (s) => createHash('sha256').update(s).digest('hex');
const iso = (t) => new Date(t).toISOString();
const DAY = 864e5;

/* ---------- storage ---------- */

function storageFetch(path, init = {}) {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Storage is not configured (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY).');
  return fetch(`${url}/storage/v1${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, ...(init.headers || {}) } });
}
export const STORAGE = storageFetch;
const enc = (p) => String(p).split('/').map(encodeURIComponent).join('/');
const full = (rel) => `${process.env.SUPABASE_URL}/storage/v1${rel}`;

/** An address the browser may put one file at. */
export async function uploadUrl(path, storage = storageFetch) {
  const res = await storage(`/object/upload/sign/${BUCKET}/${enc(path)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const d = res.ok ? await res.json() : null;
  if (!d || typeof d.url !== 'string' || !d.url.startsWith(`/object/upload/sign/${BUCKET}/`)) throw new Error('Storage gave no upload address.');
  return full(d.url);
}

/** A link to one file for five minutes. download: saved under this name instead of opened. */
export async function fileLink(path, { download = '', storage = storageFetch } = {}) {
  const res = await storage(`/object/sign/${BUCKET}/${enc(path)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: LINK_SECONDS }) });
  const d = res.ok ? await res.json() : null;
  const rel = d && (d.signedURL || d.signedUrl);
  if (typeof rel !== 'string' || !rel.startsWith('/object/sign/')) return null;
  return full(rel) + (download ? `${rel.includes('?') ? '&' : '?'}download=${encodeURIComponent(download)}` : '');
}

/** A stored file's bytes, or null. Never more than one over the limit is kept. */
export async function readFile(path, storage = storageFetch) {
  const res = await storage(`/object/${BUCKET}/${enc(path)}`);
  if (!res.ok) return null;
  if (Number(res.headers.get('content-length') || 0) > MAX_BYTES) return Buffer.alloc(MAX_BYTES + 1);
  return Buffer.from(await res.arrayBuffer());
}
export async function putFile(path, bytes, type, storage = storageFetch) {
  const res = await storage(`/object/${BUCKET}/${enc(path)}`, { method: 'POST', headers: { 'Content-Type': type, 'x-upsert': 'false' }, body: bytes });
  if (!res.ok) throw new Error(`Storage answered ${res.status}.`);
}
export async function dropFile(path, storage = storageFetch) {
  try { await storage(`/object/${BUCKET}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [path] }) }); } catch (e) { console.error('request file not dropped', e && e.message); }
}

/** What a file really is, from its first bytes; '' when it isn't one we take. */
export function sniff(b) {
  if (!b || b.length < 12) return '';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  return '';
}

/** A picture's width and height, from its bytes; null when they can't be read. */
export function pictureSize(b) {
  const type = sniff(b);
  let w = 0, h = 0;
  if (type === 'image/png' && b.length > 24) { w = b.readUInt32BE(16); h = b.readUInt32BE(20); }
  if (type === 'image/jpeg') {
    for (let i = 2; i + 9 < b.length && b[i] === 0xff;) {
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) { h = b.readUInt16BE(i + 5); w = b.readUInt16BE(i + 7); break; }
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  if (type === 'image/webp' && b.length > 30) {
    const f = b.toString('latin1', 12, 16);
    if (f === 'VP8X') { w = 1 + b.readUIntLE(24, 3); h = 1 + b.readUIntLE(27, 3); }
    if (f === 'VP8 ') { w = b.readUInt16LE(26) & 0x3fff; h = b.readUInt16LE(28) & 0x3fff; }
    if (f === 'VP8L') { const n = b.readUInt32LE(21); w = 1 + (n & 0x3fff); h = 1 + ((n >> 14) & 0x3fff); }
  }
  return w > 0 && h > 0 && w <= 20000 && h <= 60000 ? { w, h } : null;
}

export const fileName = (name, type) => `${clean(name, 120).replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[. ]+/, '').trim().slice(0, 80) || 'file'}.${TYPES[type]}`;

/** Step 1 of an upload: a row that says what is coming, and where to put it. row: company_id, request_id, kind and who. */
export async function startFile({ row, name, type, size }, { db = DB, storage = STORAGE, refuse }) {
  const t = String(type || '').toLowerCase();
  if (!TYPES[t] || (row.kind !== 'upload' && !IMAGES.includes(t))) throw refuse(row.kind === 'upload' ? 'Add pictures (PNG, JPG or WebP) or PDFs.' : 'Use a picture: PNG, JPG or WebP.');
  if (!(Number(size) > 0)) throw refuse('That file is empty.');
  if (Number(size) > MAX_BYTES) throw refuse('That file is over 10 MB.');
  const path = `companies/${row.company_id}/${row.request_id}/${crypto.randomUUID()}.${TYPES[t]}`;
  const link = await uploadUrl(path, storage);
  const [f] = await db.insert('frontrow', 'files', [{ category: 'request', ...row, storage_path: path, name: fileName(name, t), type: t, state: 'pending' }]);
  return { id: f.id, uploadUrl: link, type: t };
}

/** Step 3: what arrived is read, and is what it said it was, or it goes again. */
export async function finishFile(f, { db = DB, storage = STORAGE, refuse }) {
  if (f.state === 'ready') return f;
  if (f.state !== 'pending') throw refuse('That file wasn’t accepted. Add it again.');
  const bytes = await readFile(f.storage_path, storage);
  if (!bytes) throw refuse('The file didn’t arrive. Try it again.');
  const ok = bytes.length > 0 && bytes.length <= MAX_BYTES && sniff(bytes) === f.type;
  const [row] = await db.patch('frontrow', 'files', `id=eq.${f.id}&state=eq.pending`, ok ? { state: 'ready', size_bytes: bytes.length, sha256: sha(bytes) } : { state: 'refused', removed_at: iso(Date.now()) }) || [];
  if (!ok) { await dropFile(f.storage_path, storage); throw refuse(bytes.length > MAX_BYTES ? 'That file is over 10 MB.' : 'That file isn’t the picture or PDF it says it is.'); }
  return row || f;
}

/* ---------- the board ---------- */

const unit = (n) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1 ? Math.round(n * 1e4) / 1e4 : null);
/** The marks, checked: circles, arrows and notes, as numbers from 0 to 1. null when anything is off. */
export function readMarks(list) {
  if (!Array.isArray(list) || !list.length || list.length > 40) return null;
  const out = [];
  for (const m of list) {
    if (!m || typeof m !== 'object' || !['circle', 'arrow', 'note'].includes(m.k)) return null;
    const x = unit(m.x), y = unit(m.y);
    if (x === null || y === null) return null;
    if (m.k === 'note') {
      if (m.text != null && typeof m.text !== 'string') return null;
      if (String(m.text || '').length > 300) return null;
      out.push({ k: 'note', x, y, text: clean(m.text || '', 300) });
      continue;
    }
    const X = unit(m.X), Y = unit(m.Y);
    if (X === null || Y === null) return null;
    out.push({ k: m.k, x, y, X, Y });
  }
  return out;
}

/** The marked-up picture as a page: the picture inside it, the marks as SVG, the notes as text. No script, no style, nothing from outside. */
export function boardHtml({ picture, type, w, h, marks, title = 'Marked-up page' }) {
  const n = (v) => Math.round(v * 100) / 100, thick = n(Math.max(w / 110, 3)), hot = '#FF5A36';
  const line = `fill="none" stroke="${hot}" stroke-width="${thick}" stroke-linecap="round" stroke-linejoin="round"`;
  let pins = 0;
  const notes = [];
  const drawn = marks.map((m) => {
    const x = m.x * w, y = m.y * h;
    if (m.k === 'note') {
      const r = n(Math.max(w / 24, 12));
      notes.push(m.text);
      return `<circle cx="${n(x)}" cy="${n(y)}" r="${r}" fill="${hot}" stroke="#fff" stroke-width="${n(thick / 2)}"/><text x="${n(x)}" y="${n(y + r * 0.36)}" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="${r}" fill="#15161D">${++pins}</text>`;
    }
    const X = m.X * w, Y = m.Y * h;
    if (m.k === 'circle') return `<ellipse cx="${n((x + X) / 2)}" cy="${n((y + Y) / 2)}" rx="${n(Math.max(Math.abs(X - x) / 2, w / 30))}" ry="${n(Math.max(Math.abs(Y - y) / 2, w / 36))}" ${line}/>`;
    const a = Math.atan2(Y - y, X - x), head = w / 18;
    return `<path d="M${n(x)} ${n(y)}L${n(X)} ${n(Y)}M${n(X - head * Math.cos(a - 0.55))} ${n(Y - head * Math.sin(a - 0.55))}L${n(X)} ${n(Y)}L${n(X - head * Math.cos(a + 0.55))} ${n(Y - head * Math.sin(a + 0.55))}" ${line}/>`;
  }).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title></head><body>`
    + `<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}"><image href="data:${type};base64,${picture.toString('base64')}" width="${w}" height="${h}"/>${drawn}</svg>`
    + (notes.length ? `<ol>${notes.map((t) => `<li><font face="sans-serif">${esc(t) || '(no words)'}</font></li>`).join('')}</ol>` : '') + '</body></html>';
}

/** Writes a board to storage and to the request. An earlier one makes way. */
export async function saveBoard({ request, picture, type, marks, by }, { db = DB, storage = STORAGE, refuse }) {
  const size = pictureSize(picture);
  if (!size || !IMAGES.includes(type)) throw refuse('That picture can’t be opened. Try another one.');
  const page = Buffer.from(boardHtml({ picture, type, ...size, marks }), 'utf8');
  if (page.length > MAX_BYTES) throw refuse('That picture is too large to mark up. Try a smaller one.');
  const path = `companies/${request.company_id}/${request.id}/${crypto.randomUUID()}.html`;
  await putFile(path, page, 'text/html', storage);
  await db.patch('frontrow', 'files', `request_id=eq.${request.id}&kind=eq.board&removed_at=is.null`, { removed_at: iso(Date.now()) });
  const [f] = await db.insert('frontrow', 'files', [{ company_id: request.company_id, request_id: request.id, kind: 'board', category: 'request', storage_path: path, name: 'Marked-up page.html', type: 'text/html', state: 'ready', size_bytes: page.length, sha256: sha(page), marks, uploaded_by_contact_id: by || null }]);
  return f;
}

/* ---------- words, versions and turns ---------- */

/** A key for the words or the version on someone's screen, so a yes is only ever to what they saw. */
export const wordsKey = (r) => sha(JSON.stringify([r.readback, r.question, r.choices, r.readback_at])).slice(0, 24);
export const versionKey = (r) => (r.preview_ref ? sha(`version ${r.id} ${r.preview_ref}`).slice(0, 24) : '');

/** Whether MK says yes before work starts: new work, something he always sees, or a page he always sees. */
export const needsMk = (r, page) => ['new_work', 'unsorted'].includes(r.size) || (r.ask_first || []).length > 0 || Boolean(page && page.always_ask);

/** Which of one person's open requests wait in line: past maxOpen(request), in the order they came. Urgent ones and our own fixes never wait or take a place. */
export function inLine(requests, maxOpen) {
  const out = new Set(), counted = requests.filter((r) => OPEN.includes(r.status) && !r.urgent && r.size !== 'our_fix')
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || (a.id < b.id ? -1 : 1));
  counted.forEach((r, i) => { if (['received', 'confirmed'].includes(r.status) && i >= maxOpen(r)) out.add(r.id); });
  return out;
}

export const addEvent = (db, e) => db.insert('frontrow', 'request_events', [{ body: '', client_sees: false, ...e }]);

/* ---------- who hears ---------- */

const mkOf = async (db) => {
  try {
    const id = await db.rpc('core', 'hub_mk', {});
    const [p] = id ? await db.select('core', 'people', `select=id,email,full_name,active&id=eq.${id}`) || [] : [];
    return p && p.active !== false && p.email ? p : null;
  } catch (e) { console.error('hub_mk failed', e && e.message); return null; }
};

/** The client's side of each step: a title, the words, the button. Never a price, a count or anything they wrote. */
const TO_CLIENT = {
  sent: ['We have your request', ['We have it. Next, we’ll read it back to you in plain words, within one business day.', 'Nothing on your website changes until you approve it.'], 'See your request'],
  readback: ['Did we get this right?', ['We’ve read your request and written it back in plain words. Please take a look and say yes, or tell us what to fix.'], 'Check it'],
  ready: ['Your before and after are ready', ['The change is made on a private copy. Compare before and after, then tell us if it looks good.', 'Your website hasn’t changed yet.'], 'Compare before and after'],
  live: ['It’s live', ['Your change is on your website now. If something isn’t right, tell us and we’ll fix it first.'], 'See it'],
  message: ['A message from your team', ['Your team wrote to you about your request.'], 'Read it']
};
const TO_STAFF = {
  sent: ['New site request', 'came in. Next: read it back to them.'],
  confirmed: ['Site request confirmed', 'was confirmed by the client.'],
  approved: ['Site request approved', 'was approved by the client. The exact version waits for MK’s yes.'],
  message: ['Site request: a new message', 'has a new message from the client.'],
  change_asked: ['Site request: they asked for a change', 'came back from the client with a note.'],
  answer: ['Site request: read it back again', 'came back from the client: the read-back wasn’t right yet.']
};

/** What one line in the record means for email: { client, staff }, each a key above or null. */
function meaning(e) {
  if (e.kind === 'sent') return { client: 'sent', staff: 'sent' };
  if (e.kind === 'readback') return { client: e.client_sees ? 'readback' : null, staff: null };
  if (e.kind === 'status' && e.to_status === 'ready') return { client: 'ready', staff: null };
  if (e.kind === 'live') return { client: 'live', staff: null };
  if (e.kind === 'message') return e.contact_id ? { client: null, staff: 'message' } : { client: e.client_sees ? 'message' : null, staff: null };
  if (e.contact_id && ['confirmed', 'approved', 'change_asked', 'answer'].includes(e.kind)) return { client: null, staff: e.kind };
  return { client: null, staff: null };
}

/**
 * Tells whoever a step is for, once each: right after a person's step (requestId), and every few minutes for
 * what an assistant did (no requestId). The mark that it was told is a line in core.audit_log. Best effort.
 */
export async function tell({ requestId = null } = {}, { db = DB, env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  const out = { told: 0, failed: 0, noted: 0 };
  try {
    const events = await db.select('frontrow', 'request_events', `select=id,request_id,kind,to_status,contact_id,person_id,bot,client_sees,at&at=gte.${encodeURIComponent(iso(now - 2 * DAY))}${requestId ? `&request_id=eq.${requestId}` : ''}&order=id.asc&limit=1000`) || [];
    // The timer leaves the last few minutes to whoever is telling about them right now.
    const due = events.filter((e) => { const m = meaning(e); return (m.client || m.staff || e.kind === 'live') && (requestId || Date.parse(e.at) < now - 3 * 60000); });
    if (!due.length) return out;
    const done = new Set();
    for (let i = 0; i < due.length; i += 100) for (const a of await db.select('core', 'audit_log', `select=entity_id&action=eq.request.told&entity_id=in.(${due.slice(i, i + 100).map((e) => e.id).join(',')})`) || []) done.add(String(a.entity_id));
    for (const e of due.filter((x) => !done.has(String(x.id)))) {
      const r = await one(e, { db, env, fetchImpl });
      out.told += r.sent; out.noted += r.noted;
      // Not marked while an email failed: the timer tries again for an hour, and Resend keeps the ones that went from going twice.
      if (r.failed) { out.failed += r.failed; if (Date.parse(e.at) > now - 36e5) continue; }
      await db.insert('core', 'audit_log', [{ tool: 'frontrow', action: 'request.told', entity: 'request', entity_id: String(e.id), detail: { request: e.request_id, sent: r.sent } }]);
    }
  } catch (e) { console.error('requests not told', e && e.message); }
  return out;
}

async function one(e, { db, env, fetchImpl }) {
  const out = { sent: 0, failed: 0, noted: 0 };
  const [r] = await db.select('frontrow', 'requests', `select=id,number,company_id,contact_id,page_id,urgent,size,ask_first&id=eq.${e.request_id}`) || [];
  const [company] = r ? await db.select('frontrow', 'companies', `select=id,name,organization_id,clickup_account_id,primary_owner_person_id,demo&id=eq.${r.company_id}`) || [] : [];
  if (!company) return out;
  const [page] = r.page_id ? await db.select('frontrow', 'site_pages', `select=id,title,always_ask&id=eq.${r.page_id}`) || [] : [];
  const m = meaning(e), post = async (to, mail, from) => {
    if (undeliverable(to.email)) return;
    const err = await sendEmail({ to: to.email, ...mail, ...(from ? { from } : {}), key: `request-${e.id}-${to.id}` }, env, fetchImpl);
    if (err) { out.failed++; console.error('request email failed', e.id, err); } else out.sent++;
  };
  if (m.client) {
    // The person who asked. If they've left, the client's owners and members.
    const people = await companyPeople(company.id, db);
    const links = await db.select('frontrow', 'contact_companies', `select=contact_id,role&company_id=eq.${company.id}`) || [];
    const asker = people.filter((p) => p.id === r.contact_id);
    const who = asker.length ? asker : people.filter((p) => links.some((l) => l.contact_id === p.id && l.role !== 'viewer'));
    const [org] = await orgsByIds([company.organization_id], db);
    const [title, lines, label] = TO_CLIENT[m.client];
    if (org) for (const p of who.filter((x) => x.emailMode !== 'off')) await post(p, siteRequestEmail({ org, title, lines, label, url: `${portalBase(org, env)}#/requests/${r.id}` }, env));
  }
  if (m.staff) {
    const mk = await mkOf(db), team = await companyStaff(company, db);
    // MK hears at once when something is urgent or always his; the client's team hears either way.
    const his = m.staff === 'sent' ? r.urgent || Boolean(page && page.always_ask) : m.staff === 'approved' || (m.staff === 'confirmed' && needsMk(r, page));
    const to = [...team, ...(mk && (his || !team.length) && !team.some((p) => p.id === mk.id) ? [mk] : [])];
    const [title, rest] = TO_STAFF[m.staff];
    const mail = staffEmail({ title: `${r.urgent ? 'Urgent. ' : ''}${title}`, intro: `Request ${r.number}, ${page ? `${page.title} page, ` : ''}${company.name}, ${rest}`, url: `${managerUrl(env)}/#/site-requests/${r.id}` }, env);
    for (const p of to) await post(p, mail, env.STAFF_FROM_EMAIL || env.FROM_EMAIL);
  }
  if (['confirmed', 'live'].includes(e.kind) && !company.demo && !out.failed) {
    out.noted = await noteOnRecord(company, e.kind === 'live' ? `Site request ${r.number}${page ? ` (${page.title} page)` : ''} is live.` : `Site request ${r.number}${page ? ` (${page.title} page)` : ''} was confirmed by the client.`, { env, fetchImpl });
  }
  return out;
}

export const isId = (v) => UUID_RE.test(String(v || ''));
