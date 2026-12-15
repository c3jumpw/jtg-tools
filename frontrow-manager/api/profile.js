import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { personDetail, saveOwn } from '../lib/people.js';

/* My Profile: everyone's own page (MK, Dec 15, 2026).
 *
 *   GET           your profile: name, role, position, organizations, accounts, details
 *   PATCH {…}     the parts you change yourself: the name you go by, work and
 *                 personal phone, personal email, birthday, time zone,
 *                 emergency contact, theme
 *
 * Your name, sign-in email, position, organizations and accounts are set by
 * super admins in Team. */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (!session.personId) return json(400, { error: 'Your profile isn’t set up yet. Sign out and back in.' });
  if (request.method === 'GET') return json(200, { person: await personDetail(session, session.personId) });
  if (request.method === 'PATCH') {
    const { body, error } = await readJson(request, 4000);
    if (error) return error;
    return json(200, { person: await saveOwn(session, body) });
  }
  return json(405, { error: 'Method not allowed.' });
});
