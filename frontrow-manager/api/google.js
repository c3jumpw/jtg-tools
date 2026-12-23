import { json, readJson, originAllowed, rateLimited, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { checkKey } from '../lib/api-keys.js';
import { connect, connected, calendarStatus, calendarAction } from '../lib/calendars.js';
import { clearSignIn, readState } from '../lib/google.js';
import { tickCalendars } from '../lib/calendar-sync.js';

/* Google Calendar (lib/calendars.js, lib/calendar-sync.js, sql/042), super admins only for now.
 *
 *   GET ?op=connect          sends you to Google to say yes
 *   GET ?code=… | ?error=…   back from Google; this exact address is on the Google client
 *   GET                      your calendars and how the sync is going, never the key
 *   POST { op: 'save', calendars, routes } · { op: 'start' } · { op: 'sync' } · { op: 'reread' } · { op: 'disconnect' }
 *   POST ?op=tick            the timer (Supabase pg_cron, sql/042), with its key: every started account */

export default route(async (request) => {
  const url = new URL(request.url), op = url.searchParams.get('op');
  if (op === 'tick') {
    if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
    if (!(await checkKey(request, 'core-tick'))) return json(401, { error: 'Unauthorized.' });
    return json(200, await tickCalendars());
  }
  const back = url.searchParams.has('code') || url.searchParams.has('error');
  if (request.method === 'GET' && (back || op === 'connect')) {
    // A page in the browser, not a call from the app: signed out goes to the sign-in page.
    let session = null;
    try { session = await requireSession(request); } catch (e) { if (!(e instanceof Response)) throw e; return new Response(null, { status: 302, headers: { Location: '/#/profile/settings/calendars', 'Cache-Control': 'no-store', 'Set-Cookie': clearSignIn } }); }
    if (rateLimited(`google:${session.email}`, 60, 10 * 60_000)) return json(429, { error: 'Too many tries. Wait a few minutes.' });
    return back ? connected(session, request, { cookie: clearSignIn, value: readState(request) }) : connect(session, request);
  }
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (request.method === 'GET') return json(200, await calendarStatus(session));
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 40000);
  if (error) return error;
  return json(200, await calendarAction(session, body));
});
