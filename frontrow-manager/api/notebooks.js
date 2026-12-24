import { json, originAllowed, route, rateLimited, readJson } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { checkKey } from '../lib/api-keys.js';
import { bringOld, tickImports } from '../lib/notebook-import.js';
import {
  entryNotebooks, notebookView, pageView, recentPages, searchPages, pageVersions, exportPages, putAway,
  createNotebook, updateNotebook, addMissing, keepAsIs, saveTemplate, createPage, savePage, movePage, archivePage, copyPage, showOn,
  pageFileStart, pageFileFinish, draftNotes
} from '../lib/notebooks.js';

/* Notebooks on CRM records and Work items (lib/notebooks.js, sql/043). Signed-in
 * team only; each notebook opens for whoever can open its entry, a private one
 * for its owner.
 *
 *   GET ?kind=record|item&ref=      an entry's notebooks with their pages, what linked entries have, pages shown here
 *   GET ?notebook=                  the same, from a notebook's own link
 *   GET ?page=                      one page: its text and files (hour-long links)
 *   GET ?view=recent                pinned and recent pages, and your private notebooks
 *   GET ?view=search&q=             pages whose title, text or transcript has these words
 *   GET ?view=versions&page=        what a page said before
 *   GET ?view=away&notebook=        pages that were put away
 *   GET ?view=export&notebook=&pages=a,b   pages with their text and files (none named: all with something on them)
 *
 *   POST { op: 'create', kind, ref, private?, title?, blank?, starts? }   + on the tab
 *   POST { op: 'notebook', id, title? | private? | archived? }            rename, share, put away
 *   POST { op: 'missing', id }      add the starting pages it hasn't got      { op: 'as_is', id }  stop offering them
 *   POST { op: 'template', id, with_text? } or { op: 'template', type, reset: true }   the starting pages (super admins)
 *   POST { op: 'page', notebook, parent?, kind?, title?, body?, met_on? }              a new page
 *   POST { op: 'save', id, version, title?, body?, kind?, state?, met_on?, transcript?, pinned?, keep? }
 *                                   409 with the page as it is now, when someone else saved it since
 *   POST { op: 'move', id, parent, after? }   { op: 'archive', id, archived }   { op: 'copy', id }
 *   POST { op: 'show', page, kind, ref, on }  show a page on another entry too
 *   POST { op: 'draft', id }        meeting notes drafted from the transcript; saved only if the person adds them
 *   POST { op: 'bring_old', ref }    the record's old ClickUp notebook, brought in (lib/notebook-import.js)
 *   POST ?op=tick                   the database's timer (sql/044), with its key: the old notebooks waiting to come in
 *   POST { op: 'file_start', notebook, name, type, size }   { op: 'file_finish', notebook, file } */

const OPS = {
  create: (s, b) => createNotebook(s, b),
  notebook: (s, b) => updateNotebook(s, b),
  missing: (s, b) => addMissing(s, b.id),
  as_is: (s, b) => keepAsIs(s, b.id),
  template: (s, b) => saveTemplate(s, b),
  page: (s, b) => createPage(s, b),
  save: (s, b) => savePage(s, b),
  move: (s, b) => movePage(s, b),
  archive: (s, b) => archivePage(s, b),
  copy: (s, b) => copyPage(s, b.id),
  show: (s, b) => showOn(s, b),
  draft: (s, b) => draftNotes(s, b.id),
  bring_old: (s, b) => bringOld(s, b),
  file_start: (s, b) => pageFileStart(s, b),
  file_finish: (s, b) => pageFileFinish(s, b)
};

export default route(async (request) => {
  if (request.method === 'POST' && new URL(request.url).searchParams.get('op') === 'tick') {
    if (!(await checkKey(request, 'core-tick'))) return json(401, { error: 'Unauthorized.' });
    return json(200, await tickImports({ deadline: Date.now() + 200_000 }));
  }
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (request.method === 'GET') {
    const q = new URL(request.url).searchParams;
    const view = q.get('view');
    if (view === 'recent') return json(200, await recentPages(session));
    if (view === 'search') return json(200, await searchPages(session, q.get('q') || ''));
    if (view === 'versions') return json(200, await pageVersions(session, q.get('page')));
    if (view === 'away') return json(200, await putAway(session, q.get('notebook')));
    if (view === 'export') return json(200, await exportPages(session, q.get('notebook'), (q.get('pages') || '').split(',').filter(Boolean)));
    if (q.has('page')) return json(200, await pageView(session, q.get('page')));
    if (q.has('notebook')) return json(200, await notebookView(session, q.get('notebook')));
    return json(200, await entryNotebooks(session, q.get('kind'), q.get('ref')));
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  if (rateLimited(`notebooks:${session.email}`, 600, 60_000)) return json(429, { error: 'Too many changes at once. Try again in a minute.' });
  // A page of 200,000 characters or a long transcript, with room for how JSON writes them.
  const { body, error } = await readJson(request, 1_400_000);
  if (error) return error;
  const run = Object.prototype.hasOwnProperty.call(OPS, body.op) ? OPS[body.op] : null;
  if (!run) return json(400, { error: 'Unknown action.' });
  return json(200, await run(session, body));
});
