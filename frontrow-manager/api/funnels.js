import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { checkKey } from '../lib/api-keys.js';
import { funnelsPage, funnelAction, isNight, nightly } from '../lib/funnels.js';
import { workLeft } from '../lib/systeme-hook.js';

/* Funnels (lib/funnels.js): managers and super admins read; super admins decide.
 *
 *   GET                                               the page
 *   POST { op: 'save', id?, name, brand, … }          a funnel, new or changed
 *   POST { op: 'answer', workspace, place, funnelId | name, brand }
 *                                                     "Which brand is this?"
 *   POST { op: 'aside', workspace, place }            don't count what waits there
 *   POST { op: 'real', id }                           a sign-up kept aside is a real person
 *   POST { op: 'again', id, yes }                     they said no before and signed up again
 *   POST { op: 'retry' }                              what couldn't be worked on
 *   POST ?op=tick                                     the timer (sql/061), with its key: what was left
 *                                                     undone and, at night, the check */

export default route(async (request) => {
  const url = new URL(request.url);
  if (request.method === 'POST' && url.searchParams.get('op') === 'tick') {
    if (!(await checkKey(request, 'core-tick'))) return json(401, { error: 'Unauthorized.' });
    return json(200, { left: await workLeft(), check: isNight() ? await nightly() : {} });
  }
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (request.method === 'GET') return json(200, await funnelsPage(session));
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 8000);
  if (error) return error;
  return json(200, await funnelAction(session, body));
});
