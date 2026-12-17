import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { loadWorkAccess } from '../lib/work.js';
import { checkKey } from '../lib/api-keys.js';
import { importsPage, startImport, importAction, runImports } from '../lib/space-import.js';

/* Admin Console → MKC Core → Bring a ClickUp space in (lib/space-import.js). Super admins only;
 * an import into a members-only space shows only to that space's members.
 *
 *   GET                                       the imports, the ClickUp spaces not yet brought in, who can be a member
 *   POST { op: 'start', space, name?, membersOnly?, members?, keepFresh? }
 *   POST { op: 'run', id }                    a pass now (the page asks while it is open)
 *   POST { op: 'again', id }                  bring in what changed in ClickUp since
 *   POST { op: 'fresh', id, on }              do that every night, or stop
 *   POST { op: 'cancel', id }
 *   POST ?op=tick                             the database's timer (sql/028), with its key: works on whatever is waiting
 *
 * Answers carry names and counts only, never what the items say. */

export default route(async (request) => {
  const url = new URL(request.url);
  if (request.method === 'POST' && url.searchParams.get('op') === 'tick') {
    if (!(await checkKey(request, 'core-tick'))) return json(401, { error: 'Unauthorized.' });
    return json(200, await runImports({ deadline: Date.now() + 230_000 }));
  }
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await loadWorkAccess(await requireSession(request));
  if (request.method === 'GET') return json(200, await importsPage(session));
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 20000);
  if (error) return error;
  if (body.op === 'start') return json(200, await startImport(session, body));
  return json(200, await importAction(session, body));
});
