import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { readCapture, applyCapture, recap } from '../lib/capture.js';

/* Capture: say or type what happened; AI proposes, a person confirms (lib/capture.js).
 *
 *   POST { op: 'read', text }      proposals, each with the records it could be about
 *   POST { op: 'apply', items }    saves the confirmed ones
 *   POST { op: 'recap', record }   a catch-up on one record (Summarize) */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 20000);
  if (error) return error;
  if (body.op === 'read') return json(200, await readCapture(session, body));
  if (body.op === 'apply') return json(200, await applyCapture(session, body));
  if (body.op === 'recap') return json(200, await recap(session, body));
  return json(400, { error: 'Unknown action.' });
});
