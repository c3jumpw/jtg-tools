import { select, insert, rpc, clean, json } from './core.js';
import { requirePower } from './access.js';

/* MKC Core — the assistants' files (sql/011_core_agents.sql, sql/020).
 *
 * Each assistant on the Digital Team keeps its strategies, reports and
 * deliverables in core.agent_files, one row per title (and client), with
 * every version in core.agent_file_versions. The assistants write text
 * versions themselves from their Claude chats (core.agent_save_file). They
 * can't carry a picture or a PDF that way, so a team member uploads those
 * here, into the private Storage bucket agent-files, and the version points
 * at the stored file.
 *
 * An upload goes straight from the browser to Supabase Storage, because
 * Vercel won't take a request body over about 4.5 MB:
 *   1. start:  this server checks the type and size and asks Storage for a
 *              one-time upload address under agents/<code>/<client>/.
 *   2. the browser PUTs the file to that address.
 *   3. finish: this server checks the stored file (it exists, its size and
 *              type are allowed), records it as the next version through
 *              core.agent_save_file and writes an audit row.
 * Opening a stored version hands out a 5-minute signed link.
 *
 * Managers and super admins (seeAll) use it. Every function takes optional
 * deps { db: { select, insert, rpc }, storage(path, init) } so tests can pass fakes.
 */

export const BUCKET = 'agent-files';
export const MAX_BYTES = 25 * 1024 * 1024;
export const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf' };
export const KINDS = ['strategy', 'playbook', 'report', 'deliverable', 'reference', 'draft'];
const LINK_SECONDS = 300;
const CODE_RE = /^[a-z0-9_]{2,24}$/;
const PATH_RE = /^agents\/([a-z0-9_]{2,24})\/([a-z0-9-]{1,40})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-([a-z0-9][a-z0-9.-]{0,79})\.(png|jpg|gif|webp|pdf)$/;

const bad = (message, status = 400) => json(status, { error: message });

function storageFetch(path, init = {}) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Storage is not configured (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY).');
  return fetch(`${url}/storage/v1${path}`, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers || {}) }
  });
}

const DEPS = { db: { select, insert, rpc }, storage: storageFetch };
const withDeps = (d) => ({ db: (d && d.db) || DEPS.db, storage: (d && d.storage) || DEPS.storage });

async function storageJson(storage, path, body) {
  const res = await storage(path, { method: 'POST', body: JSON.stringify(body || {}) });
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(`Storage ${res.status}: ${text.slice(0, 300)}`), { status: res.status });
  return text ? JSON.parse(text) : null;
}

/** "AmChar GA" → "amchar-ga"; no client → "mkc" (MKC's own work). */
export function clientSlug(client) {
  const s = String(client || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
  return s || 'mkc';
}

/** A file name safe for a Storage path, without its extension: "Q1 Flyer (final).PNG" → "q1-flyer-final". */
export function safeBase(name) {
  const base = String(name || '').replace(/\.[A-Za-z0-9]{1,5}$/, '');
  const s = base.toLowerCase().normalize('NFKD').replace(/[^a-z0-9.]+/g, '-').replace(/\.{2,}/g, '.').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80).replace(/[-.]+$/g, '');
  return s || 'file';
}

/** Where an upload is stored: agents/<code>/<client>/<uuid>-<name>.<ext>. */
export function objectPath(code, client, name, type, id) {
  return `agents/${code}/${clientSlug(client)}/${id}-${safeBase(name)}.${TYPES[type]}`;
}

const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');

/** The assistants, each with its files (newest first) and their versions (newest first). */
export async function listAgentFiles(session, deps) {
  requirePower(session, 'seeAll', 'Only managers and super admins can open the assistants’ files.');
  const { db } = withDeps(deps);
  const agents = await db.select('core', 'agents', 'select=id,code,name,title,status,client&status=neq.retired&order=name.asc');
  const files = agents.length ? await db.select('core', 'agent_files',
    `select=id,agent_id,client,title,kind,current_version,updated_at&archived=eq.false&agent_id=in.(${agents.map((a) => a.id).join(',')})&order=updated_at.desc&limit=500`) : [];
  const versions = files.length ? await db.select('core', 'agent_file_versions',
    `select=id,file_id,version,storage_path,link,note,created_at&file_id=in.(${files.map((f) => f.id).join(',')})&order=version.desc&limit=2000`) : [];
  const byFile = new Map();
  for (const v of versions) {
    const list = byFile.get(v.file_id) || [];
    list.push({
      id: v.id, version: v.version, note: v.note || '', created_at: v.created_at,
      source: v.storage_path ? 'stored' : v.link ? 'link' : 'text',
      type: v.storage_path ? v.storage_path.split('.').pop() : null
    });
    byFile.set(v.file_id, list);
  }
  return {
    kinds: KINDS,
    types: Object.keys(TYPES),
    maxBytes: MAX_BYTES,
    agents: agents.map((a) => ({
      code: a.code, name: a.name, title: a.title, status: a.status, client: a.client || null,
      files: files.filter((f) => f.agent_id === a.id).map((f) => ({
        id: f.id, title: f.title, kind: f.kind, client: f.client || null, version: f.current_version, updated_at: f.updated_at,
        versions: byFile.get(f.id) || []
      }))
    }))
  };
}

async function findAgent(db, code) {
  if (!CODE_RE.test(String(code || ''))) throw bad('Choose an assistant.');
  const rows = await db.select('core', 'agents', `select=id,code,name,status&code=eq.${code}`);
  const a = rows && rows[0];
  if (!a || a.status === 'retired') throw bad('That assistant isn’t on the team.');
  return a;
}

function readMeta(body) {
  const title = clean(body.title, 200);
  const kind = clean(body.kind, 20).toLowerCase();
  const client = clean(body.client, 120);
  const note = clean(body.note, 400);
  if (!title) throw bad('Give the file a title.');
  if (!KINDS.includes(kind)) throw bad('Choose what kind of file it is.');
  return { title, kind, client, note };
}

/** Step 1: checks the file and answers a one-time address to PUT it to. */
export async function startUpload(session, body, deps) {
  requirePower(session, 'seeAll', 'Only managers and super admins can upload the assistants’ files.');
  const { db, storage } = withDeps(deps);
  const agent = await findAgent(db, body.code);
  const meta = readMeta(body);
  const type = clean(body.type, 60).toLowerCase();
  const size = Number(body.size);
  if (!TYPES[type]) throw bad('Only pictures (PNG, JPG, GIF, WebP) and PDFs can be uploaded here.');
  if (!Number.isFinite(size) || size <= 0) throw bad('That file is empty.');
  if (size > MAX_BYTES) throw bad('That file is over 25 MB.');
  const path = objectPath(agent.code, meta.client, clean(body.name, 200), type, crypto.randomUUID());
  const signed = await storageJson(storage, `/object/upload/sign/${BUCKET}/${encodePath(path)}`, {});
  if (!signed || typeof signed.url !== 'string' || !signed.url.startsWith(`/object/upload/sign/${BUCKET}/`)) throw new Error('Storage gave no upload address.');
  return { path, contentType: type, uploadUrl: `${process.env.SUPABASE_URL}/storage/v1${signed.url}` };
}

/** Step 3: checks what was stored and records it as the file's next version. */
export async function finishUpload(session, body, deps) {
  requirePower(session, 'seeAll', 'Only managers and super admins can upload the assistants’ files.');
  const { db, storage } = withDeps(deps);
  const agent = await findAgent(db, body.code);
  const meta = readMeta(body);
  const path = clean(body.path, 300);
  const m = PATH_RE.exec(path);
  if (!m || m[1] !== agent.code || m[2] !== clientSlug(meta.client)) throw bad('That upload doesn’t match this file. Start the upload again.');

  // Already recorded (a second click, or a retry after a dropped answer): answer what was saved.
  const seen = await db.select('core', 'agent_file_versions', `select=file_id,version&storage_path=eq.${encodeURIComponent(path)}`);
  if (seen && seen[0]) return { file_id: seen[0].file_id, version: seen[0].version, already: true };

  const dir = path.slice(0, path.lastIndexOf('/'));
  const name = path.slice(path.lastIndexOf('/') + 1);
  const found = await storageJson(storage, `/object/list/${BUCKET}`, { prefix: dir, search: name, limit: 5, offset: 0 });
  const obj = Array.isArray(found) ? found.find((o) => o && o.name === name) : null;
  if (!obj) throw bad('The file didn’t reach storage. Try the upload again.');
  const size = Number(obj.metadata && (obj.metadata.size ?? obj.metadata.contentLength));
  const type = String((obj.metadata && obj.metadata.mimetype) || '').toLowerCase();
  if (!(size > 0 && size <= MAX_BYTES) || TYPES[type] !== m[5]) {
    await removeObject(storage, path);
    throw bad(size > MAX_BYTES ? 'That file is over 25 MB.' : 'Only pictures (PNG, JPG, GIF, WebP) and PDFs can be uploaded here.');
  }

  const who = session.fullName || session.email || 'a team member';
  const note = `Uploaded by ${who}${meta.note ? `: ${meta.note}` : ''}`.slice(0, 500);
  const saved = await db.rpc('core', 'agent_save_file', {
    p_code: agent.code, p_title: meta.title, p_kind: meta.kind, p_body: null, p_client: meta.client || null,
    p_link: null, p_note: note, p_chat_url: null, p_storage_path: path
  });
  const row = Array.isArray(saved) ? saved[0] : saved;
  try {
    await db.insert('core', 'audit_log', [{
      actor_person_id: session.personId || null, tool: 'core', action: 'agent_file.upload', entity: 'agent_file', entity_id: row && row.file_id ? String(row.file_id) : null,
      detail: { agent: agent.code, version: row && row.version, type, size }
    }]);
  } catch (e) { console.error('agent file audit failed', e && e.message); }
  return { file_id: row && row.file_id, version: row && row.version };
}

async function removeObject(storage, path) {
  try { await storage(`/object/${BUCKET}`, { method: 'DELETE', body: JSON.stringify({ prefixes: [path] }) }); } catch (e) { console.error('agent file cleanup failed', e && e.message); }
}

/** Opens one version: a short signed link for a stored file, the saved link, or the text. */
export async function openVersion(session, id, deps) {
  requirePower(session, 'seeAll', 'Only managers and super admins can open the assistants’ files.');
  const { db, storage } = withDeps(deps);
  if (!/^\d{1,18}$/.test(String(id || ''))) throw bad('No such file.', 404);
  const rows = await db.select('core', 'agent_file_versions', `select=id,file_id,version,body,storage_path,link&id=eq.${id}`);
  const v = rows && rows[0];
  if (!v) throw bad('No such file.', 404);
  if (v.storage_path) {
    const signed = await storageJson(storage, `/object/sign/${BUCKET}/${encodePath(v.storage_path)}`, { expiresIn: LINK_SECONDS });
    const rel = signed && (signed.signedURL || signed.signedUrl);
    if (typeof rel !== 'string' || !rel.startsWith('/object/sign/')) throw new Error('Storage gave no link.');
    return { url: `${process.env.SUPABASE_URL}/storage/v1${rel}` };
  }
  if (v.link) return { url: v.link };
  return { body: v.body || '' };
}
