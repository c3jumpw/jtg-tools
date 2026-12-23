/** How many notebook pages are written on for an entry, for its Notebook tab. Shared notebooks and
 *  your own; 0 when there are none, or before sql/043 is applied. Kept apart from lib/notebooks.js,
 *  which reads both Work and Sales. */
export async function notebookCount(session, kind, id, db) {
  try {
    const books = (await db.select('core', 'notebooks', `select=id,private,owner_person_id&entry_kind=eq.${kind}&entry_id=eq.${id}&archived_at=is.null`) || [])
      .filter((n) => !n.private || (n.owner_person_id && n.owner_person_id === session.personId));
    if (!books.length) return 0;
    return (await db.select('core', 'notebook_pages', `select=id&blank=eq.false&archived_at=is.null&notebook_id=in.(${books.map((n) => n.id).join(',')})&limit=500`) || []).length;
  } catch (e) { console.error('notebook count failed', e && e.message); return 0; }
}
