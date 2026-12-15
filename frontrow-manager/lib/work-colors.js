import { select, insert, patch, json, UUID_RE } from './core.js';
import { canUseWork, canSeeSpace, statusesOf } from './work.js';

/* MKC Core — colors in Work (sql/020): a space's, a folder's, a list's, and
 * each status of a list, so they're easy to tell apart in the sidebar, My Work
 * and boards.
 *
 *   setColor        { kind: 'space' | 'folder' | 'project', id, color }   a space: super admins;
 *                   a folder or list: managers and super admins who can see its space
 *   setStatusColor  { project, status, color }                            managers and super admins
 *
 * color is "#rrggbb", or null for the default. Statuses keep their names and
 * order; only their color changes. Audited (tool 'work': color, status_color). */

const REAL = { select, insert, patch };
const HEX = /^#[0-9a-f]{6}$/i;
const bad = (msg) => json(400, { error: msg });
const TABLE = { space: 'work_spaces', folder: 'work_folders', project: 'work_projects' };

let READY = null;
/** Whether sql/020 is in (a column to keep colors in). Remembered once it is. */
export async function colorsReady(db = REAL) {
  if (READY) return true;
  try { await db.select('core', 'work_projects', 'select=color&limit=1'); READY = true; return true; } catch { return false; }
}
export function forgetColorsReady() { READY = null; }

function colorOf(v) {
  if (v === null || v === undefined || v === '') return null;
  const c = String(v).trim();
  if (!HEX.test(c)) throw bad('Pick a color like #3b82f6.');
  return c.toLowerCase();
}

async function audit(db, session, action, entity, entityId, detail) {
  try { await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'work', action, entity, entity_id: String(entityId), detail }); }
  catch (e) { console.error('work audit failed', action, e && e.message); }
}

async function spaceOf(session, id, db) {
  const [space] = await db.select('core', 'work_spaces', `select=*&id=eq.${id}`) || [];
  if (!space || !canSeeSpace(session, space)) throw json(404, { error: 'Not found.' });
  return space;
}

export async function setColor(session, body, db = REAL) {
  const table = TABLE[body.kind];
  if (!table) throw bad('Say what to color: a space, folder or list.');
  if (!UUID_RE.test(String(body.id || ''))) throw bad('A valid id is required.');
  if (body.kind === 'space' ? session.role !== 'super_admin' : !canUseWork(session)) {
    throw json(403, { error: body.kind === 'space' ? 'Only super admins color spaces.' : 'Only managers and super admins can do that.' });
  }
  if (!(await colorsReady(db))) throw json(409, { error: 'Colors switch on once the database change (migration 020) is applied.', code: 'not_ready' });
  const color = colorOf(body.color);
  const [row] = await db.select('core', table, `select=*&id=eq.${body.id}`) || [];
  if (!row || row.archived) throw json(404, { error: 'Not found.' });
  await spaceOf(session, body.kind === 'space' ? row.id : row.space_id, db);
  const [saved] = await db.patch('core', table, `id=eq.${row.id}`, { color }) || [];
  await audit(db, session, 'color', table.replace('work_', 'work_').replace(/s$/, ''), row.id, { name: row.name, from: row.color || null, to: color });
  return { [body.kind]: saved || { ...row, color } };
}

export async function setStatusColor(session, body, db = REAL) {
  if (!canUseWork(session)) throw json(403, { error: 'Only managers and super admins can do that.' });
  if (!UUID_RE.test(String(body.project || ''))) throw bad('A valid list is required.');
  const color = colorOf(body.color);
  const [project] = await db.select('core', 'work_projects', `select=*&id=eq.${body.project}`) || [];
  if (!project || project.archived) throw json(404, { error: 'List not found.' });
  await spaceOf(session, project.space_id, db);
  const want = String(body.status || '').trim().toLowerCase();
  const statuses = statusesOf(project).map((s) => ({ ...s }));
  const s = statuses.find((x) => x.name.toLowerCase() === want);
  if (!s) throw bad('That list has no such status.');
  const from = s.color || null;
  s.color = color || '#87909e';
  const [saved] = await db.patch('core', 'work_projects', `id=eq.${project.id}`, { statuses }) || [];
  await audit(db, session, 'status_color', 'work_project', project.id, { name: project.name, status: s.name, from, to: s.color });
  return { project: saved || { ...project, statuses } };
}
