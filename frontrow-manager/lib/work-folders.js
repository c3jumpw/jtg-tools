import { select, insert, patch, remove, json, clean, UUID_RE } from './core.js';
import { canUseWork, canSeeSpace } from './work.js';

/* MKC Core — Work's structure: spaces and folders (sql/014_core_my_work.sql).
 *
 * A space holds folders and projects (lists); a folder holds projects. As in
 * ClickUp: Space › Folder › List. People make these as they need them;
 * nothing is imported empty.
 *
 *   createSpace       super admins
 *   createFolder      managers and super admins, in a space they can see
 *   updateFolder      rename, or archive one that holds no project
 *   setProjectFolder  put a project in a folder of its space, or take it out
 *
 * Folders need sql/014. Until it is applied, these answer 409 with a plain
 * reason and nothing else changes. Every write goes in core.audit_log (tool
 * 'work'). Every function takes an optional db so tests can pass a fake. */

const REAL = { select, insert, patch, remove };
const bad = (msg) => json(400, { error: msg });
const NOT_YET = () => json(409, { error: 'Folders switch on once the database change (migration 014) is applied.', code: 'not_ready' });

async function audit(db, session, action, entityId, detail) {
  try {
    await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'work', action, entity: 'work_folder', entity_id: entityId ? String(entityId) : null, detail: detail || {} });
  } catch (e) {
    console.error('work audit failed', action, e && e.message);
  }
}

function requireLead(session) {
  if (!canUseWork(session)) throw json(403, { error: 'Only managers and super admins can do that.' });
}

/** A space by id that this person can see, or 404. */
async function visibleSpace(session, id, db) {
  if (!UUID_RE.test(String(id || ''))) throw bad('A valid space is required.');
  const [space] = await db.select('core', 'work_spaces', `select=*&id=eq.${id}`) || [];
  if (!canSeeSpace(session, space)) throw json(404, { error: 'Space not found.' });
  return space;
}

/** A space's slug from its name: lower case, dashes, 2 to 40 characters. */
export function slugFor(name) {
  const s = String(name || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return s.length >= 2 ? s : '';
}

/** A new space. Super admins only. private: only super admins and the members they add see it (lib/work.js). */
export async function createSpace(session, body, db = REAL) {
  if (!session || session.role !== 'super_admin') throw json(403, { error: 'Only super admins add spaces.' });
  const name = clean(body.name, 80);
  if (!name) throw bad('Give the space a name.');
  const base = slugFor(name);
  if (!base) throw bad('Use a name with letters or numbers.');
  const taken = new Set((await db.select('core', 'work_spaces', 'select=slug') || []).map((r) => r.slug));
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base.slice(0, 36)}-${n}`;
  const spaces = await db.select('core', 'work_spaces', 'select=sort&order=sort.desc&limit=1') || [];
  const sort = spaces.length ? (Number(spaces[0].sort) || 0) + 1 : 0;
  // Members-only (sql/028): private, and seen only by the people on it. Whoever makes it is on it.
  const membersOnly = body.membersOnly === true;
  const [row] = await db.insert('core', 'work_spaces', { slug, name, private: body.private === true || membersOnly, ...(membersOnly ? { members_only: true } : {}), sort, archived: false, team_id: null }) || [];
  if (membersOnly && row && session.personId) {
    await db.insert('core', 'work_space_members', { space_id: row.id, person_id: session.personId, added_by: session.personId });
    if (session.workSpaceIds) session.workSpaceIds.add(row.id);
  }
  await audit(db, session, 'space_create', row && row.id, { name, slug, private: body.private === true || membersOnly, membersOnly });
  return { space: row };
}

/** A new folder in a space. */
export async function createFolder(session, body, db = REAL) {
  requireLead(session);
  const space = await visibleSpace(session, body.space, db);
  const name = clean(body.name, 120);
  if (!name) throw bad('Give the folder a name.');
  let have;
  try { have = await db.select('core', 'work_folders', `select=id,name,sort&space_id=eq.${space.id}&archived=eq.false`) || []; }
  catch { throw NOT_YET(); }
  if (have.some((f) => f.name.toLowerCase() === name.toLowerCase())) throw bad(`${space.name} already has a folder called “${name}”.`);
  const sort = have.reduce((m, f) => Math.max(m, Number(f.sort) || 0), -1) + 1;
  const [row] = await db.insert('core', 'work_folders', { space_id: space.id, name, sort, archived: false, created_by: session.personId || null }) || [];
  await audit(db, session, 'folder_create', row && row.id, { name, space: space.slug });
  return { folder: row };
}

async function loadFolder(session, id, db) {
  if (!UUID_RE.test(String(id || ''))) throw bad('A valid folder is required.');
  let folder;
  try { [folder] = await db.select('core', 'work_folders', `select=*&id=eq.${id}`) || []; }
  catch { throw NOT_YET(); }
  if (!folder) throw json(404, { error: 'Folder not found.' });
  const space = await visibleSpace(session, folder.space_id, db);
  return { folder, space };
}

/** Renames a folder ({ name }) or archives it ({ archived: true }) when no project is in it. */
export async function updateFolder(session, body, db = REAL) {
  requireLead(session);
  const { folder, space } = await loadFolder(session, body.id, db);
  if (body.archived === true) {
    const inside = await db.select('core', 'work_projects', `select=id&folder_id=eq.${folder.id}&archived=eq.false&limit=1`) || [];
    if (inside.length) throw json(409, { error: `“${folder.name}” still holds projects. Move or archive them first.`, code: 'not_empty' });
    const [row] = await db.patch('core', 'work_folders', `id=eq.${folder.id}`, { archived: true }) || [];
    await audit(db, session, 'folder_archive', folder.id, { name: folder.name, space: space.slug });
    return { folder: row || { ...folder, archived: true } };
  }
  const name = clean(body.name, 120);
  if (!name) throw bad('Give the folder a name.');
  const [row] = await db.patch('core', 'work_folders', `id=eq.${folder.id}`, { name }) || [];
  await audit(db, session, 'folder_rename', folder.id, { from: folder.name, to: name });
  return { folder: row || { ...folder, name } };
}

/** Puts a project in a folder of its own space ({ project, folder }), or takes it out ({ folder: null }). */
export async function setProjectFolder(session, body, db = REAL) {
  requireLead(session);
  if (!UUID_RE.test(String(body.project || ''))) throw bad('A valid project is required.');
  const [project] = await db.select('core', 'work_projects', `select=*&id=eq.${body.project}`) || [];
  if (!project || project.archived) throw json(404, { error: 'Project not found.' });
  const space = await visibleSpace(session, project.space_id, db);
  let folderId = null;
  if (body.folder) {
    const { folder } = await loadFolder(session, body.folder, db);
    if (folder.space_id !== space.id || folder.archived) throw bad('Choose a folder in the same space.');
    folderId = folder.id;
  } else {
    try { await db.select('core', 'work_folders', 'select=id&limit=1'); } catch { throw NOT_YET(); }
  }
  const [row] = await db.patch('core', 'work_projects', `id=eq.${project.id}`, { folder_id: folderId }) || [];
  await audit(db, session, 'project_folder', project.id, { name: project.name, folder: folderId });
  return { project: row || { ...project, folder_id: folderId } };
}
