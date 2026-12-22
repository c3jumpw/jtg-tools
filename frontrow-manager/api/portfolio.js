import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { loadWorkAccess } from '../lib/work.js';
import { loadVisibleCompany } from '../lib/access.js';
import { emailPage } from '../lib/portfolio-view.js';
import { staffPortfolio, clientPreview, savePiece, setStatus, deletePiece, startUpload, saveSettings, linkLists, saveSource, deleteSource, checkNow, makeRepo, askVisual } from '../lib/portfolio.js';

/* An account's portfolio, for its team (lib/portfolio.js). Anyone who can see the account
 * sees it; the account's team adds, edits and publishes; managers set auto-publishing.
 *
 *   GET ?companyId=                the Portfolio tab: drafts, published by month, hidden, sources, Work lists
 *   GET ?client=<companyId>        what the client sees (published only), for the preview
 *   GET ?view=<id>                 an email piece, in the sandboxed viewer
 *   POST { op: 'save', companyId, id?, kind, title, impact, note, doneOn, linkUrl, imageUrl, fileUrl, image?, file? }
 *   POST { op: 'status', companyId, ids, status: 'published' | 'hidden' | 'draft' }
 *   POST { op: 'delete', companyId, id }
 *   POST { op: 'upload', companyId, name, type, size }      a one-time address to PUT a file to
 *   POST { op: 'settings', companyId, portfolioAuto }
 *   POST { op: 'lists', companyId, lists }                   the Work lists that belong to the account
 *   POST { op: 'source', companyId, id?, repo, branch, path, skip }
 *   POST { op: 'source-delete', companyId, id }
 *   POST { op: 'check', companyId }                          bring in finished Work, assistants' files and GitHub now
 *   POST { op: 'repo', companyId }                           create the account's private repository (managers)
 *   POST { op: 'visual', companyId, id, on, note? }          ask the creative assistant for a visual (a Work task), or take it back */

export default route(async (request) => {
  const url = new URL(request.url);
  if (request.method === 'GET' && url.searchParams.get('view')) {
    let session;
    try { session = await requireSession(request); } catch { return new Response('Sign in to MKC Core again.', { status: 401 }); }
    return emailPage(url.searchParams.get('view'), async (item) => {
      try { await loadVisibleCompany(session, item.company_id); return true; } catch { return false; }
    });
  }
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await loadWorkAccess(await requireSession(request));
  if (request.method === 'GET') {
    if (url.searchParams.get('client')) return json(200, await clientPreview(session, url.searchParams.get('client')));
    return json(200, await staffPortfolio(session, url.searchParams.get('companyId')));
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 20000);
  if (error) return error;
  const ops = { save: savePiece, status: setStatus, delete: deletePiece, upload: startUpload, settings: saveSettings, lists: linkLists, source: saveSource, 'source-delete': deleteSource, check: checkNow, repo: makeRepo, visual: askVisual };
  const fn = ops[body.op];
  if (!fn) return json(400, { error: 'Unknown action.' });
  return json(200, await fn(session, body));
});
