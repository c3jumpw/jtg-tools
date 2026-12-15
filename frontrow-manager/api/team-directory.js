import { route, rateLimited, clientIp } from '../lib/core.js';
import { answer, formsAllowed, teamDirectory, setBookingLinks } from '../lib/forms.js';

/* MKC Core's team list for booking and discovery pages (lib/forms.js), in
 * place of the MKC CRM's /api/team-directory, which read ClickUp's Team
 * Directory. Same answer shape; the people and their booking links come from
 * MKC Core's Team and each person's profile, never HR details.
 *
 *   GET   /api/team-directory[?includeInactive=true]     { count, members: [...] }
 *   PATCH /api/team-directory/<id>  (or ?id=<id>)        { introCallLink?, discoveryCallLink?, walkthroughLink? }
 *
 * X-Form-Secret (or Authorization: Bearer): FORM_SECRET, INTAKE_SECRET or a
 * 'forms' key from Admin Console → MKC Core → Connections. */

export default route(async (request) => {
  if (request.method === 'OPTIONS') return answer(204);
  if (rateLimited(`team-directory:${clientIp(request)}`, 120, 60_000)) return answer(429, { error: 'Too many requests. Try again in a minute.' });
  if (!(await formsAllowed(request))) return answer(401, { error: 'Unauthorized.' });
  const url = new URL(request.url);
  if (request.method === 'GET') return answer(200, await teamDirectory({ includeInactive: url.searchParams.get('includeInactive') === 'true' }));
  if (request.method === 'PATCH') {
    const text = await request.text();
    if (text.length > 4000) return answer(413, { error: 'That request is too large.' });
    let body;
    try { body = JSON.parse(text || '{}'); } catch { return answer(400, { error: 'Request body was not valid JSON.' }); }
    const id = url.searchParams.get('id') || decodeURIComponent(url.pathname.split('/').pop() || '');
    return setBookingLinks(id, body);
  }
  return answer(405, { error: 'Only GET and PATCH are supported.' });
});
