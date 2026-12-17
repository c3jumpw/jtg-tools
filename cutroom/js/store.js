// Local project storage. Everything lives in this browser (IndexedDB) or in
// project files the user saves to their own computer. Nothing is uploaded.

const DB_NAME = 'cutroom';
const DB_VERSION = 2;
const STORE = 'projects';   // Trimmer projects
const EDITS = 'edits';      // Editor projects
const BLOBS = 'blobs';      // media kept inside the browser for Editor projects (photos, sent clips, small files)
export const PROJECT_FILE_VERSION = 1;

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const s = db.createObjectStore(STORE, { keyPath: 'id' });
        s.createIndex('updatedAt', 'updatedAt');
      }
      if (!db.objectStoreNames.contains(EDITS)) {
        const s = db.createObjectStore(EDITS, { keyPath: 'id' });
        s.createIndex('updatedAt', 'updatedAt');
      }
      if (!db.objectStoreNames.contains(BLOBS)) db.createObjectStore(BLOBS, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(mode, fn, storeName = STORE) {
  return openDb().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    const store = t.objectStore(storeName);
    let result;
    Promise.resolve(fn(store)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const reqP = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

/** Saves a project record. `handle` (a FileSystemFileHandle) is stored when the browser supports it. */
export async function saveProject(record) {
  try {
    await tx('readwrite', store => reqP(store.put(record)));
  } catch (err) {
    // Some browsers can't store file handles; retry without it.
    if (record.handle) {
      const { handle, ...rest } = record;
      await tx('readwrite', store => reqP(store.put(rest)));
    } else {
      throw err;
    }
  }
}

export async function getProject(id) {
  return tx('readonly', store => reqP(store.get(id)));
}

export async function listProjects() {
  const all = await tx('readonly', store => reqP(store.getAll()));
  return (all || []).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProject(id) {
  return tx('readwrite', store => reqP(store.delete(id)));
}

/** Plain JSON a person can save, email or open on another computer. */
export function toProjectFile(project) {
  return {
    app: 'CutRoom',
    version: PROJECT_FILE_VERSION,
    savedAt: new Date().toISOString(),
    id: project.id,
    name: project.name,
    media: project.media,
    clips: project.clips.map(({ id, name, start, end, color, include }) => ({ id, name, start, end, color, include })),
    settings: project.settings,
  };
}

export function fromProjectFile(json) {
  if (!json || json.app !== 'CutRoom' || !Array.isArray(json.clips) || !json.media) {
    throw new Error('This file is not a CutRoom project.');
  }
  return {
    id: json.id,
    name: json.name || 'Untitled project',
    media: json.media,
    clips: json.clips.filter(c => Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start),
    settings: json.settings || {},
  };
}

export function clipsToCsv(project) {
  const esc = v => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [['#', 'name', 'start_seconds', 'end_seconds', 'duration_seconds', 'start', 'end', 'source_file']];
  const fmt = s => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = (s % 60).toFixed(3).padStart(6, '0');
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${sec}`;
  };
  project.clips.forEach((c, i) => rows.push([
    i + 1, c.name, c.start.toFixed(3), c.end.toFixed(3), (c.end - c.start).toFixed(3), fmt(c.start), fmt(c.end), project.media?.name,
  ]));
  return rows.map(r => r.map(esc).join(',')).join('\n') + '\n';
}

/** Asks the browser to keep this site's storage (so autosaves aren't cleared under storage pressure). */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* not important */ }
}

// ---- Editor projects -------------------------------------------------------
export async function saveEdit(record) {
  try {
    await tx('readwrite', store => reqP(store.put(record)), EDITS);
  } catch (err) {
    // Browsers that can't store file handles: keep everything else.
    const clean = { ...record, media: (record.media || []).map(({ handle, ...m }) => m) };
    await tx('readwrite', store => reqP(store.put(clean)), EDITS);
  }
}
export const getEdit = id => tx('readonly', store => reqP(store.get(id)), EDITS);
export async function listEdits() {
  const all = await tx('readonly', store => reqP(store.getAll()), EDITS);
  return (all || []).sort((a, b) => b.updatedAt - a.updatedAt);
}
export const deleteEdit = id => tx('readwrite', store => reqP(store.delete(id)), EDITS);

export const putBlob = (id, blob) => tx('readwrite', store => reqP(store.put({ id, blob })), BLOBS);
export const getBlob = id => tx('readonly', store => reqP(store.get(id)), BLOBS).then(r => r?.blob || null);
export const deleteBlob = id => tx('readwrite', store => reqP(store.delete(id)), BLOBS);
