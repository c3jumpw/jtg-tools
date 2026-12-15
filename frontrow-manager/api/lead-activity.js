import { route, rateLimited, clientIp } from '../lib/core.js';
import { answer, formsAllowed, leadActivity, catalog } from '../lib/forms.js';

/* One intake for every JTG form (lib/forms.js), moved from the MKC CRM's
 * /api/lead-activity: the CRM part is done in MKC Core (lib/crm-intake.js)
 * and the contact is tagged in Systeme.io. Same request and answer.
 *
 *   POST { ref, brand, action, person, details?, page? }   { ok, tag, crm, systeme }
 *   GET  ?catalog=1                                         every tag and what it means (public)
 *
 * Only takes the CRM part once the CRM lists live in MKC Core (the cut-over). */

export default route(async (request) => {
  if (request.method === 'OPTIONS') return answer(204);
  if (request.method === 'GET') {
    if (new URL(request.url).searchParams.get('catalog')) return answer(200, { tags: catalog() });
    return answer(405, { error: 'Use POST to record an activity, or GET ?catalog=1 for the tag guide.' });
  }
  if (request.method !== 'POST') return answer(405, { error: 'Only POST is supported.' });
  if (rateLimited(`forms:${clientIp(request)}`, 120, 60_000)) return answer(429, { error: 'Too many requests. Try again in a minute.' });
  if (!(await formsAllowed(request))) return answer(401, { error: 'Unauthorized.' });
  const text = await request.text();
  if (text.length > 64_000) return answer(413, { error: 'That request is too large.' });
  let body;
  try { body = JSON.parse(text || '{}'); } catch { return answer(400, { error: 'Request body was not valid JSON.' }); }
  return leadActivity(body);
});
