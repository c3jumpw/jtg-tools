import { route, rateLimited, clientIp } from '../lib/core.js';
import { answer, formsAllowed, bookingCreated } from '../lib/forms.js';

/* A booking from the booking system (start.befortune5.com), moved from the
 * MKC CRM's /api/booking-created (lib/forms.js): the attendee is found or made
 * a lead in MKC Core, the booking is logged on their record (retries replay
 * the first answer, by [booking-ref:…]), the rep gets a follow-up in CRM Tasks
 * (assigned to them when repMkcId comes from MKC Core's team list), and the
 * contact is tagged in Systeme.io. Same request and answer as the CRM's.
 *
 *   POST { bookingId, attendee, meeting, repName?, repMkcId?, brand?, bookingSource? }
 *
 * Answers 503 until the CRM lists live in MKC Core (the cut-over). */

export default route(async (request) => {
  if (request.method === 'OPTIONS') return answer(204);
  if (request.method !== 'POST') return answer(405, { error: 'Only POST is supported.' });
  if (rateLimited(`forms:${clientIp(request)}`, 120, 60_000)) return answer(429, { error: 'Too many requests. Try again in a minute.' });
  if (!(await formsAllowed(request))) return answer(401, { error: 'Unauthorized.' });
  const text = await request.text();
  if (text.length > 64_000) return answer(413, { error: 'That request is too large.' });
  let body;
  try { body = JSON.parse(text || '{}'); } catch { return answer(400, { error: 'Request body was not valid JSON.' }); }
  return bookingCreated(body);
});
