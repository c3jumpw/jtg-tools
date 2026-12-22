import { createHash, randomUUID } from 'node:crypto';
import { select, insert, patch, remove, json, clean, UUID_RE } from './core.js';
import { loadItem, canSeeSpace } from './work.js';
import { STORAGE } from './portfolio-view.js';
import { safeBase } from './agent-files.js';
import { fileIds } from '../js/richtext.js';

/* Pictures and PDFs inside Work descriptions (sql/034_core_work_files.sql).
 *
 * A description shows one as ![caption](file:<id>). The team's go straight
 * from the browser to Storage, as everywhere else:
 *   1. start:  checks the type and size, makes the row and answers a one-time address.
 *   2. the browser PUTs the file there.
 *   3. finish: checks what arrived, and marks it uploaded.
 * An assistant's come through POST /api/attach with a one-time code from
 * core.hub_attach (receive below).
 *
 * Who sees a file: whoever sees the item it was added to. A copied
 * description (Duplicate, a repeating item) still points at the first item's
 * files, so each one is checked against its own item's space.
 *
 * Every function takes optional deps ({ db, storage }) so tests can pass fakes.
 */

export const BUCKET = 'work-files';
export const MAX_BYTES = 25 * 1024 * 1024;
export const ATTACH_BYTES = 4 * 1024 * 1024; // Vercel takes request bodies up to about 4.5 MB
export const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const SIGN_SECONDS = 3600;
const MAX_FILES = 200;
const COLS = 'id,item_id,name,type,size_bytes,path,uploaded_at';

const DB = { select, insert, patch, remove };
const bad = (message, status = 400) => json(status, { error: message });
const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');

async function storageJson(storage, path, body) {
  const res = await storage(path, { method: 'POST', body: JSON.stringify(body || {}) });
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(`Storage ${res.status}: ${text.slice(0, 300)}`), { status: res.status });
  return text ? JSON.parse(text) : null;
}

/** Path → hour-long link, for the files that are there. */
async function sign(paths, storage) {
  const out = new Map();
  for (let i = 0; i < paths.length; i += 100) {
    try {
      for (const r of await storageJson(storage, `/object/sign/${BUCKET}`, { expiresIn: SIGN_SECONDS, paths: paths.slice(i, i + 100) }) || []) {
        const rel = r && (r.signedURL || r.signedUrl);
        if (r && r.path && typeof rel === 'string' && rel.startsWith('/object/sign/')) out.set(r.path, `${process.env.SUPABASE_URL}/storage/v1${rel}`);
      }
    } catch (e) { console.error('work-files sign failed', e && e.message); }
  }
  return out;
}

const shape = (f, url) => ({ id: f.id, url, type: f.type, name: f.name });

/** The files an item's description and comments show, as { id: { url, type, name } }, only those this person may see. */
export async function filesFor(session, item, texts, { db = DB, storage = STORAGE } = {}) {
  const ids = [...new Set(texts.flatMap(fileIds))].slice(0, MAX_FILES);
  if (!ids.length) return {};
  let rows;
  try { rows = await db.select('core', 'work_files', `select=${COLS}&id=in.(${ids.join(',')})&uploaded_at=not.is.null`) || []; }
  catch (e) { console.error('work files failed', e && e.message); return {}; }
  const others = [...new Set(rows.filter((f) => f.item_id !== item.id).map((f) => f.item_id))];
  const seen = new Set([item.id]);
  if (others.length) {
    const items = await db.select('core', 'work_items', `select=id,project_id&id=in.(${others.join(',')})`) || [];
    const projects = items.length ? await db.select('core', 'work_projects', `select=id,space_id&id=in.(${[...new Set(items.map((i) => i.project_id))].join(',')})`) || [] : [];
    const spaces = projects.length ? await db.select('core', 'work_spaces', `select=*&id=in.(${[...new Set(projects.map((p) => p.space_id))].join(',')})`) || [] : [];
    for (const i of items) {
      const p = projects.find((x) => x.id === i.project_id);
      if (p && canSeeSpace(session, spaces.find((s) => s.id === p.space_id))) seen.add(i.id);
    }
  }
  const mine = rows.filter((f) => seen.has(f.item_id) && f.path && TYPES[f.type]);
  const urls = await sign(mine.map((f) => f.path), storage);
  return Object.fromEntries(mine.filter((f) => urls.has(f.path)).map((f) => [f.id, shape(f, urls.get(f.path))]));
}

const objectPath = (itemId, fileId, name, type) => `items/${itemId}/${fileId}-${safeBase(name).slice(0, 60)}.${TYPES[type]}`;

/** Step 1: a place for the file, and a one-time address to PUT it to. */
export async function startFile(session, body, { db = DB, storage = STORAGE } = {}) {
  const { item } = await loadItem(session, body.id, db);
  const type = clean(body.type, 60).toLowerCase();
  const size = Number(body.size);
  if (!TYPES[type]) throw bad('Add a picture (PNG, JPG, GIF or WebP) or a PDF.');
  if (!Number.isFinite(size) || size <= 0) throw bad('That file is empty.');
  if (size > MAX_BYTES) throw bad('That file is over 25 MB.');
  const have = await db.select('core', 'work_files', `select=id&item_id=eq.${item.id}&limit=${MAX_FILES}`) || [];
  if (have.length >= MAX_FILES) throw bad('This item has 200 files already.');
  const id = randomUUID();
  const name = clean(body.name, 200) || 'Picture';
  const path = objectPath(item.id, id, name, type);
  const signed = await storageJson(storage, `/object/upload/sign/${BUCKET}/${encodePath(path)}`, {});
  if (!signed || typeof signed.url !== 'string' || !signed.url.startsWith(`/object/upload/sign/${BUCKET}/`)) throw new Error('Storage gave no upload address.');
  await db.insert('core', 'work_files', { id, item_id: item.id, name, type, size_bytes: size, path, created_by: session.personId || null });
  return { file: id, contentType: type, uploadUrl: `${process.env.SUPABASE_URL}/storage/v1${signed.url}` };
}

/** Step 3: it arrived, and is what it said it was. */
export async function finishFile(session, body, { db = DB, storage = STORAGE } = {}) {
  const { item } = await loadItem(session, body.id, db);
  if (!UUID_RE.test(String(body.file || ''))) throw bad('A valid file is required.');
  const [f] = await db.select('core', 'work_files', `select=${COLS}&id=eq.${body.file}&item_id=eq.${item.id}`) || [];
  if (!f || !f.path) throw bad('That upload wasn’t found. Add the file again.', 404);
  if (!f.uploaded_at) {
    const cut = f.path.lastIndexOf('/');
    const name = f.path.slice(cut + 1);
    const found = await storageJson(storage, `/object/list/${BUCKET}`, { prefix: f.path.slice(0, cut), search: name, limit: 5, offset: 0 });
    const obj = Array.isArray(found) ? found.find((o) => o && o.name === name) : null;
    if (!obj) throw bad('The file didn’t arrive. Try again.');
    const size = Number(obj.metadata && (obj.metadata.size ?? obj.metadata.contentLength));
    const type = String((obj.metadata && obj.metadata.mimetype) || '').toLowerCase().split(';')[0];
    if (!(size > 0 && size <= MAX_BYTES) || type !== f.type) {
      try { await storage(`/object/${BUCKET}`, { method: 'DELETE', body: JSON.stringify({ prefixes: [f.path] }) }); } catch (e) { console.error('work-files cleanup failed', e && e.message); }
      await db.remove('core', 'work_files', `id=eq.${f.id}`);
      throw bad(size > MAX_BYTES ? 'That file is over 25 MB.' : 'That file isn’t the type it said it was.');
    }
    await db.patch('core', 'work_files', `id=eq.${f.id}`, { uploaded_at: new Date().toISOString(), size_bytes: size });
    await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'work', action: 'file', entity: 'work_item', entity_id: item.id, detail: { file: f.id, name: f.name } });
  }
  const urls = await sign([f.path], storage);
  return { file: shape(f, urls.get(f.path) || null) };
}

/** What a file is, from its first bytes: never from what the sender says. */
export function sniff(bytes) {
  const at = (i, ...want) => want.every((b, n) => bytes[i + n] === b);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return 'application/pdf';
  return null;
}

/** An assistant's picture, with the one-time code core.hub_attach gave it. */
export async function receive(code, bytes, { db = DB, storage = STORAGE, now = () => new Date() } = {}) {
  if (!/^[0-9a-f]{64}$/.test(String(code || ''))) throw bad('Send the one-time code from core.hub_attach in X-Upload-Code.', 401);
  const hash = createHash('sha256').update(code).digest('hex');
  const [f] = await db.select('core', 'work_files', `select=${COLS},recorded_by,code_expires&code_hash=eq.${hash}`) || [];
  if (!f || f.uploaded_at || !f.code_expires || new Date(f.code_expires) <= now()) throw bad('That code was used already or has run out. Ask core.hub_attach for another.', 401);
  if (!bytes || !bytes.length) throw bad('Nothing arrived. Send the file as the request’s body: --data-binary @picture.png');
  if (bytes.length > ATTACH_BYTES) throw bad('That file is over 4 MB. Make it smaller and send it again.', 413);
  const type = sniff(bytes);
  if (!type) throw bad('Send a PNG, JPG, GIF, WebP or PDF file.', 415);
  const path = objectPath(f.item_id, f.id, f.name, type);
  // The code is used up before the file is stored, so two sends at once can't both go in.
  const took = await db.patch('core', 'work_files', `id=eq.${f.id}&code_hash=eq.${hash}`, { code_hash: null, path, type, size_bytes: bytes.length });
  if (Array.isArray(took) && !took.length) throw bad('That code was used already.', 401);
  const res = await storage(`/object/${BUCKET}/${encodePath(path)}`, { method: 'POST', headers: { 'Content-Type': type }, body: bytes });
  if (!res.ok) {
    console.error('work-files store failed', res.status);
    await db.patch('core', 'work_files', `id=eq.${f.id}`, { code_hash: hash, path: null });
    throw bad('The file couldn’t be stored. Send it again.', 502);
  }
  await db.patch('core', 'work_files', `id=eq.${f.id}`, { uploaded_at: now().toISOString() });
  return { done: true, file: f.id, markdown: `![${f.name}](file:${f.id})` };
}
