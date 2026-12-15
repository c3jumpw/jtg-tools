import { json, originAllowed, route, readJson } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { templatesFor, sendTemplate } from '../lib/templates.js';

/* Templates (lib/templates.js): ready-made messages, such as the client portal invite.
 *
 *   GET                                               the templates this person can use
 *   POST { op: 'send', template, org, to, name? }     email one to a typed address (account managers and up) */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (request.method === 'GET') return json(200, await templatesFor(session));
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 2_000);
  if (error) return error;
  if (body.op === 'send') return json(200, await sendTemplate(session, body));
  return json(400, { error: 'Unknown request.' });
});
