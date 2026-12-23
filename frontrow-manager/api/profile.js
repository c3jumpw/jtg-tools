import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { personDetail, saveOwn, cancelRequest } from '../lib/people.js';
import { mySessions, signOutOne, signOutOthers } from '../lib/my-sessions.js';

/* My Profile: everyone's own page (MK, Dec 15, 2026).
 *
 *   GET           your profile: name, role, position, organizations, accounts, details
 *   PATCH {…}     settings (theme, time zone, prefs) save at once; your details (the name you
 *                 go by, work and personal phone, personal email, birthday,
 *                 emergency contact, booking links, sending address) go to super
 *                 admins as a request, unless you are one (lib/people.js)
 *   DELETE ?op=request   take back your open request
 *   GET ?op=sessions     where you're signed in (lib/my-sessions.js)
 *   POST { op: 'signout', id } | { op: 'signout-others', endpoint? }
 *
 * Your name, sign-in email, position, organizations and accounts are set by
 * super admins in Team. */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (!session.personId) return json(400, { error: 'Your profile isn’t set up yet. Sign out and back in.' });
  if (request.method === 'GET' && new URL(request.url).searchParams.get('op') === 'sessions') return json(200, await mySessions(session, request));
  if (request.method === 'GET') return json(200, { person: await personDetail(session, session.personId) });
  if (request.method === 'PATCH') {
    const { body, error } = await readJson(request, 4000);
    if (error) return error;
    return json(200, await saveOwn(session, body));
  }
  if (request.method === 'POST') {
    const { body, error } = await readJson(request, 2000);
    if (error) return error;
    if (body.op === 'signout') return json(200, await signOutOne(session, request, body.id));
    if (body.op === 'signout-others') return json(200, await signOutOthers(session, request, body.endpoint));
    return json(400, { error: 'Unknown action.' });
  }
  if (request.method === 'DELETE' && new URL(request.url).searchParams.get('op') === 'request') return json(200, await cancelRequest(session));
  return json(405, { error: 'Method not allowed.' });
});
