import { json, originAllowed, route, rateLimited, readJson } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { trashPage, deleteEntries, restoreEntries, eraseEntries, suspects, keepLeads, unblock } from '../lib/trash.js';
import { syncPortals } from '../lib/sync.js';

/* The Trash (lib/trash.js), for CRM records and Work items.
 *
 *   GET                          what's in it that this person could open, and the blocked senders
 *   GET ?view=suspects           leads that look like spam, to go through (lib/spam.js)
 *   POST { op: 'delete', kind: 'record' | 'item', refs: […], reason?: 'spam' }
 *   POST { op: 'restore', ids }  back where they were; Not Spam lets the sender in again
 *   POST { op: 'erase', ids | all: 'deleted' | 'spam' }   for good; super admins only
 *   POST { op: 'keep', refs }    leads someone looked at and kept: not pointed out again
 *   POST { op: 'unblock', id }
 *
 * Deleting or restoring an account or a contact changes who can use a client
 * portal, so the portals are brought in step straight after. */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (request.method === 'GET') {
    if (new URL(request.url).searchParams.get('view') === 'suspects') return json(200, await suspects(session));
    return json(200, await trashPage(session));
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  if (rateLimited(`trash:${session.email}`, 60, 60_000)) return json(429, { error: 'Too many changes at once. Try again in a minute.' });
  const { body, error } = await readJson(request, 60_000);
  if (error) return error;
  const run = { delete: deleteEntries, restore: restoreEntries, erase: eraseEntries }[body.op];
  if (run) {
    const out = await run(session, body);
    if (out.portal) await syncPortals();
    return json(200, out);
  }
  if (body.op === 'keep') return json(200, await keepLeads(session, body));
  if (body.op === 'unblock') return json(200, await unblock(session, body.id));
  return json(400, { error: 'Unknown op.' });
});
