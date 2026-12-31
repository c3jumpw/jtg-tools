import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { act, board, detail, saveSites, sites, waiting } from '../lib/site-requests.js';

/* Client site requests, our side (lib/site-requests.js, sql/062). Not api/requests:
 * that is people asking for portal access.
 *
 *   GET                       open requests, whose turn, days waiting; and lately finished
 *   GET ?count=1              how many wait on this person
 *   GET ?id=                  one request in full
 *   GET ?sites=<companyId>    an account's sites, pages, switch and record
 *   POST { op, id, … }        readback · facts · start · file-start · file-done · preview · checked ·
 *                             live · undone · message · note · close; and MK alone:
 *                             start-yes · start-no (words) · release-yes · release-no (version)
 *   POST { op: 'settings' | 'site' | 'page' | 'shot-start' | 'shot-done', companyId, … } */

const SITES = ['settings', 'site', 'page', 'shot-start', 'shot-done'];

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (request.method === 'GET') {
    const q = new URL(request.url).searchParams;
    if (q.get('count')) return json(200, { n: await waiting(session) });
    if (q.get('sites') !== null) return json(200, await sites(session, q.get('sites')));
    return json(200, q.get('id') !== null ? await detail(session, q.get('id')) : await board(session));
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 40000);
  if (error) return error;
  return json(200, await (SITES.includes(body.op) ? saveSites : act)(session, body));
});
