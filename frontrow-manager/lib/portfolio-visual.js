import { statusesOf, statusFields } from './work.js';

/* Frontrow Manager — "Needs a Visual": a portfolio piece with no picture asks
 * the creative assistant for one (lib/portfolio.js askVisual makes the Work
 * task). The picture comes back one of two ways:
 *   - someone saves it on the piece in MKC Core (lib/portfolio.js savePiece);
 *   - the assistant saves it in the account's repository named
 *     "<title>-visual-<8 characters of the piece's id>.png" (visualFileName),
 *     and the next GitHub check puts it on the piece (lib/portfolio-github.js).
 * Either way the ask is cleared and its Work task marked done.
 *
 * MK, Dec 22, 2026: each account's c3jumpw repository is where the team's
 * visuals are kept, even for an account that brings its own repository.
 */

/** "2027 growth strategy" (id 1a2b3c4d-…) → "2027-growth-strategy-visual-1a2b3c4d": the name to save a visual under. */
export function visualFileName(piece) {
  const slug = String(piece.title || '').toLowerCase().normalize('NFKD').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');
  return `${slug ? `${slug}-` : ''}visual-${String(piece.id).slice(0, 8).toLowerCase()}`;
}

/** The piece-id prefix a file name says it is the visual for ("…-visual-1a2b3c4d.png"), else null. */
export function visualOf(path) {
  const m = /(?:^|[-_ ])visual-([0-9a-f]{8})\.(?:png|jpe?g|gif|webp)$/i.exec(String(path).split('/').pop() || '');
  return m ? m[1].toLowerCase() : null;
}

/** Where a visual is asked for: the creative assistant's (core.agents code "creative") desk list in the office,
 *  else the office's Requests list; assigned to the creative assistant if there is one. Null if the office has neither. */
export async function visualDesk(db) {
  let maker = null;
  try { [maker] = await db.select('core', 'agents', 'select=person_id,name,status&code=eq.creative&person_id=not.is.null') || []; } catch { maker = null; }
  if (maker && maker.status === 'retired') maker = null;
  let places = [];
  try { places = await db.select('core', 'office_places', 'select=key,project_id&key=in.(home:creative,requests)') || []; } catch { places = []; }
  for (const key of maker ? ['home:creative', 'requests'] : ['requests']) {
    const place = places.find((p) => p.key === key);
    if (!place) continue;
    const [project] = await db.select('core', 'work_projects', `select=*&id=eq.${place.project_id}&archived=eq.false`) || [];
    if (project) return { project, maker };
  }
  return null;
}

/** Marks the Work task for a visual done (or archives it when the ask is taken back). Never throws. */
export async function finishVisualTask(itemId, db, { archive = false } = {}) {
  try {
    const [item] = await db.select('core', 'work_items', `select=id,project_id,closed,archived&id=eq.${itemId}`) || [];
    if (!item || item.archived || item.closed) return;
    if (archive) { await db.patch('core', 'work_items', `id=eq.${item.id}`, { archived: true }); return; }
    const [project] = await db.select('core', 'work_projects', `select=*&id=eq.${item.project_id}`) || [];
    const done = statusesOf(project).find((st) => st.type === 'closed');
    if (done) await db.patch('core', 'work_items', `id=eq.${item.id}`, statusFields(done));
  } catch (e) { console.error('portfolio visual task failed', itemId, e && e.message); }
}
