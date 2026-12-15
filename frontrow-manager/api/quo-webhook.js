import { json, route } from '../lib/core.js';
import { verifyQuo, webhookKey, ingest } from '../lib/inbox.js';

/* Quo → MKC Core (lib/inbox.js): texts, calls, call summaries and voicemails
 * for the Inbox. Quo signs each delivery (Standard Webhooks headers) with the
 * key it gave Core when a super admin connected Quo; anything unsigned or
 * stale is refused. The body is read raw, as the signature covers it exactly. */

export default route(async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const raw = await request.text();
  if (raw.length > 256 * 1024) return json(413, { error: 'Too large.' });
  const key = await webhookKey();
  if (!key || !verifyQuo(raw, request.headers, key)) return json(401, { error: 'Unauthorized.' });
  let event;
  try { event = JSON.parse(raw); } catch { return json(400, { error: 'Not JSON.' }); }
  const result = await ingest(event);
  return json(200, { ok: true, ...result });
});
