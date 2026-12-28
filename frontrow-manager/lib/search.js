import { select, json } from './core.js';
import { selectIn } from './paging.js';
import { canUseSales, isTeam, canSeeSpace } from './work.js';
import { opensKind } from './parts.js';
import { SALES, KEY_OF } from './sales.js';

/* MKC Core's search: Work items in the spaces a person can see, and the
 * CRM's Sales records, by title or name. Read-only.
 *
 *   GET /api/work?view=search&q=   up to 20 of each, open ones first */

const REAL = { select };
const LIMIT = 20;

/** The words to look for, with the characters PostgREST filters treat specially taken out. */
export function searchTerm(q) {
  return String(q || '').replace(/[%*,()"'\\:;]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

const openFirst = (rows) => [...rows.filter((r) => !r.closed), ...rows.filter((r) => r.closed)];

export async function searchAll(session, q, db = REAL) {
  if (!isTeam(session)) throw json(403, { error: 'Search is open to the MKC team.' });
  const term = searchTerm(q);
  if (term.length < 2) return { q: term, work: [], sales: [] };
  const like = `ilike.*${encodeURIComponent(term)}*`;

  // Work: only projects in spaces this person may see, and none with the Tasks switch off (canSeeSpace).
  const spaces = (await db.select('core', 'work_spaces', 'select=*&archived=eq.false') || []).filter((s) => canSeeSpace(session, s));
  let work = [];
  if (spaces.length) {
    const projects = await selectIn(db, 'core', 'work_projects', 'select=id,space_id,name&archived=eq.false', 'space_id', spaces.map((s) => s.id), { order: 'id.asc' });
    if (projects.length) {
      // A part at a time (a space brought in from ClickUp can add hundreds of lists), the newest 60 of each, then the newest 60 of all.
      const rows = [];
      const ids = projects.map((p) => p.id);
      for (let i = 0; i < ids.length; i += 100) rows.push(...(await db.select('core', 'work_items', `select=id,project_id,title,status,closed,due_at,updated_at&archived=eq.false&project_id=in.(${ids.slice(i, i + 100).join(',')})&title=${like}&order=updated_at.desc&limit=60`) || []));
      rows.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
      rows.splice(60);
      const proj = new Map(projects.map((p) => [p.id, p]));
      const space = new Map(spaces.map((s) => [s.id, s]));
      work = openFirst(rows).slice(0, LIMIT).map((i) => {
        const p = proj.get(i.project_id);
        return { id: i.id, title: i.title, status: i.status, closed: i.closed, due_at: i.due_at || null, project_id: i.project_id, where: p ? `${(space.get(p.space_id) || {}).name || ''} › ${p.name}` : '' };
      });
    }
  }

  // Sales: the copied CRM lists, by record name, for managers and super admins (Sales is theirs).
  const lists = !canUseSales(session) ? [] : (await db.select('core', 'lists', `select=id,kind&active=eq.true&kind=in.(${Object.values(SALES).map((s) => s.kind).join(',')})`) || []).filter((l) => opensKind(session, l.kind));
  let sales = [];
  if (lists.length) {
    const rows = await db.select('core', 'tasks', `select=clickup_id,name,status,closed,list_id,clickup_updated_at&gone=eq.false&archived=eq.false&list_id=in.(${lists.map((l) => l.id).join(',')})&name=${like}&order=clickup_updated_at.desc&limit=60`) || [];
    const kind = new Map(lists.map((l) => [l.id, l.kind]));
    sales = openFirst(rows).slice(0, LIMIT).map((r) => {
      const key = KEY_OF[kind.get(r.list_id)];
      return { id: r.clickup_id, name: r.name, status: r.status, closed: r.closed, key, one: (SALES[key] || {}).one || 'record' };
    }).filter((r) => r.key && r.id);
  }
  return { q: term, work, sales };
}
