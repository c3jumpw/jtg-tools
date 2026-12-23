import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { eventsBetween, eventChoices, saveEvent, cancelEvent } from '../lib/events.js';
import { calendarNote } from '../lib/calendars.js';

/* Events and trips in My Work (lib/events.js).
 *
 *   GET ?from=YYYY-MM-DD&to=YYYY-MM-DD   what's on, with how Google Calendar stands
 *   GET ?op=choices                      spaces and calendars for the event window
 *   POST { op: 'save', id?, title, all_day, starts_at, ends_at | first_day, last_day, place, link, notes, space_id, calendar_id, remind_at, meet, tell }
 *   POST { op: 'cancel' | 'restore', id, tell } */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  const q = new URL(request.url).searchParams;
  if (request.method === 'GET') {
    if (q.get('op') === 'choices') return json(200, await eventChoices(session));
    const events = await eventsBetween(session, q.get('from'), q.get('to'));
    return json(200, { events, google: await calendarNote(session) });
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 60000);
  if (error) return error;
  if (body.op === 'save') return json(200, await saveEvent(session, body));
  if (body.op === 'cancel' || body.op === 'restore') return json(200, await cancelEvent(session, body));
  return json(400, { error: 'Unknown action.' });
});
