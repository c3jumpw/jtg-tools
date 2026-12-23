import { randomUUID } from 'node:crypto';
import { select, insert, patch, remove, json, clean, UUID_RE } from './core.js';
import { STORAGE } from './portfolio-view.js';
import { safeBase } from './agent-files.js';
import { fileIds } from '../js/richtext.js';

/* Files in notebook pages (sql/043_core_notebooks.sql): pictures, documents,
 * recordings, videos, code, archives, up to 50 MB each. As in Work's
 * descriptions, a page shows one as ![name](file:<id>), and the browser sends
 * it straight to Storage (private bucket notebook-files):
 *   1. start:  a row, and a one-time address to PUT it to.
 *   2. finish: it arrived; marked uploaded.
 * Whoever can open the notebook it was added to gets an hour-long link. Only
 * kinds a browser shows safely open in a tab; the rest download. */

export const BUCKET = 'notebook-files';
export const MAX_BYTES = 50 * 1024 * 1024;
const SIGN_SECONDS = 3600;
const MAX_FILES = 1000;
const COLS = 'id,notebook_id,name,type,size_bytes,path,uploaded_at';
const SHOWN = /^(image\/(png|jpeg|gif|webp|svg\+xml|avif)|application\/pdf|audio\/.+|video\/.+|text\/plain)$/;
const TYPE = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/;

const DB = { select, insert, patch, remove };
const bad = (message, status = 400) => json(status, { error: message });
const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');

async function storageJson(storage, path, body) {
  const res = await storage(path, { method: 'POST', body: JSON.stringify(body || {}) });
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(`Storage ${res.status}: ${text.slice(0, 300)}`), { status: res.status });
  return text ? JSON.parse(text) : null;
}

async function sign(files, storage) {
  const out = new Map();
  for (let i = 0; i < files.length; i += 100) {
    try {
      for (const r of await storageJson(storage, `/object/sign/${BUCKET}`, { expiresIn: SIGN_SECONDS, paths: files.slice(i, i + 100).map((f) => f.path) }) || []) {
        const rel = r && (r.signedURL || r.signedUrl);
        if (r && r.path && typeof rel === 'string' && rel.startsWith('/object/sign/')) out.set(r.path, `${process.env.SUPABASE_URL}/storage/v1${rel}`);
      }
    } catch (e) { console.error('notebook-files sign failed', e && e.message); }
  }
  return out;
}

const shape = (f, url) => ({ id: f.id, name: f.name, type: f.type, size: Number(f.size_bytes) || null, url: url && !SHOWN.test(f.type) ? `${url}${url.includes('?') ? '&' : '?'}download=${encodeURIComponent(f.name)}` : url });

/** The files some text shows, as { id: { url, type, name, size } }: only those in notebooks this person may open. */
export async function filesIn(session, texts, visible, { db = DB, storage = STORAGE } = {}) {
  const ids = [...new Set(texts.flatMap((t) => fileIds(t || '')))].slice(0, MAX_FILES);
  if (!ids.length) return {};
  const rows = [];
  for (let i = 0; i < ids.length; i += 150) rows.push(...(await db.select('core', 'notebook_files', `select=${COLS}&id=in.(${ids.slice(i, i + 150).join(',')})&uploaded_at=not.is.null`) || []));
  // Text copied from another notebook brings its files along only for those who may open that one too.
  const homes = [...new Set(rows.map((f) => f.notebook_id))];
  const books = homes.length ? await db.select('core', 'notebooks', `select=*&id=in.(${homes.join(',')})`) || [] : [];
  const can = await visible(books);
  const mine = rows.filter((f) => can.has(f.notebook_id));
  const urls = await sign(mine, storage);
  return Object.fromEntries(mine.filter((f) => urls.has(f.path)).map((f) => [f.id, shape(f, urls.get(f.path))]));
}

export async function startFile(session, book, body, { db = DB, storage = STORAGE } = {}) {
  const size = Number(body.size);
  if (!Number.isFinite(size) || size <= 0) throw bad('That file is empty.');
  if (size > MAX_BYTES) throw bad('That file is over 50 MB. Keep it in Google Drive and add a link to it.');
  const said = clean(body.type, 100).toLowerCase().split(';')[0];
  const type = TYPE.test(said) ? said : 'application/octet-stream';
  const have = await db.select('core', 'notebook_files', `select=id&notebook_id=eq.${book.id}&limit=${MAX_FILES}`) || [];
  if (have.length >= MAX_FILES) throw bad('This notebook has 1,000 files already.');
  const id = randomUUID();
  const name = clean(String(body.name || '').replace(/[\\/\n\r]/g, ' '), 200) || 'File';
  const ext = (/\.([a-z0-9]{1,10})$/i.exec(name) || [])[1];
  const path = `notebooks/${book.id}/${id}-${safeBase(name.replace(/\.[a-z0-9]{1,10}$/i, '')).slice(0, 60)}${ext ? `.${ext.toLowerCase()}` : ''}`;
  const signed = await storageJson(storage, `/object/upload/sign/${BUCKET}/${encodePath(path)}`, {});
  if (!signed || typeof signed.url !== 'string' || !signed.url.startsWith(`/object/upload/sign/${BUCKET}/`)) throw new Error('Storage gave no upload address.');
  await db.insert('core', 'notebook_files', { id, notebook_id: book.id, name, type, size_bytes: size, path, created_by: session.personId || null, uploaded_at: null });
  return { file: id, contentType: type, uploadUrl: `${process.env.SUPABASE_URL}/storage/v1${signed.url}` };
}

export async function finishFile(book, body, { db = DB, storage = STORAGE } = {}) {
  if (!UUID_RE.test(String(body.file || ''))) throw bad('A valid file is required.');
  const [f] = await db.select('core', 'notebook_files', `select=${COLS}&id=eq.${body.file}&notebook_id=eq.${book.id}`) || [];
  if (!f) throw bad('That upload wasn’t found. Add the file again.', 404);
  if (!f.uploaded_at) {
    const cut = f.path.lastIndexOf('/');
    const name = f.path.slice(cut + 1);
    const found = await storageJson(storage, `/object/list/${BUCKET}`, { prefix: f.path.slice(0, cut), search: name, limit: 5, offset: 0 });
    const obj = Array.isArray(found) ? found.find((o) => o && o.name === name) : null;
    if (!obj) throw bad('The file didn’t arrive. Try again.');
    const size = Number(obj.metadata && (obj.metadata.size ?? obj.metadata.contentLength)) || 0;
    if (!(size > 0 && size <= MAX_BYTES)) {
      try { await storage(`/object/${BUCKET}`, { method: 'DELETE', body: JSON.stringify({ prefixes: [f.path] }) }); } catch (e) { console.error('notebook-files cleanup failed', e && e.message); }
      await db.remove('core', 'notebook_files', `id=eq.${f.id}`);
      throw bad(size > MAX_BYTES ? 'That file is over 50 MB. Keep it in Google Drive and add a link to it.' : 'That file is empty.');
    }
    await db.patch('core', 'notebook_files', `id=eq.${f.id}`, { uploaded_at: new Date().toISOString(), size_bytes: size });
    f.size_bytes = size;
  }
  const urls = await sign([f], storage);
  return { file: shape(f, urls.get(f.path) || null) };
}
