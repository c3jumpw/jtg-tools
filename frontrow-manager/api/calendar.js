import { json, originAllowed, route, rateLimited, readJson } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { feedStatus, makeFeed, stopFeed, feedFor } from '../lib/calendar-feed.js';

/* My Work as a calendar (lib/calendar-feed.js, sql/019).
 *
 *   GET ?t=<secret>        the person's open My Work items with a due date, as
 *                          an iCalendar feed (for Google, Apple, Outlook). No
 *                          sign-in: the secret is the link. 404 when it doesn't work.
 *   GET                    signed in: whether you have a live link (never the link)
 *   POST { op: 'make' }    a new link, shown once (stops the old one)
 *   POST { op: 'stop' }    stops your link */

export default route(async (request) => {
  const url = new URL(request.url);
  if (request.method === 'GET' && url.searchParams.has('t')) {
    const t = url.searchParams.get('t') || '';
    if (rateLimited(`calendar:${t.slice(-12)}`, 60, 60_000)) return new Response('Too many requests.', { status: 429 });
    const ics = await feedFor(t, undefined, undefined, url.origin);
    if (!ics) return new Response('Not found.', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    return new Response(ics, { status: 200, headers: {
      'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="mkc-my-work.ics"',
      'Cache-Control': 'private, max-age=300', 'X-Robots-Tag': 'noindex'
    } });
  }
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (request.method === 'GET') return json(200, await feedStatus(session));
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  if (rateLimited(`calendar-op:${session.email}`, 10, 60_000)) return json(429, { error: 'Too many changes at once. Try again in a minute.' });
  const { body, error } = await readJson(request, 2_000);
  if (error) return error;
  if (body.op === 'make') return json(200, await makeFeed(session, undefined, undefined, url.origin));
  if (body.op === 'stop') return json(200, await stopFeed(session));
  return json(400, { error: 'Unknown request.' });
});
