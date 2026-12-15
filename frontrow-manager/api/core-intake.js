import { json, route, rateLimited, readJson } from '../lib/core.js';
import { checkKey } from '../lib/api-keys.js';
import { intakeActivity } from '../lib/crm-intake.js';

/* MKC Core — the CRM's web-form intake (lib/crm-intake.js).
 *
 * Called server to server by the CRM's api/lead-activity.ts (Vercel project
 * jtg-tools-mkc-crm) with "Authorization: Bearer <key>", a key made in Admin
 * Console → MKC Core → Connections (purpose crm-intake, sql/017).
 *
 *   POST { op: 'activity', kind?: 'booking', ref, person, comment, lead_note, ctx, rep_task? }
 *     200 { ok, action: created|matched, entryId, entryType, entryName, fields, via: 'mkc-core' }
 *     409 { code: 'clickup' }   the CRM lists still live in ClickUp: the CRM writes there
 *
 * Errors are { error: "<flat string>" }, as the CRM's own endpoints answer. */

export default route(async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'Use POST.' });
  if (!(await checkKey(request, 'crm-intake'))) return json(401, { error: 'Unauthorized.' });
  if (rateLimited('core-intake', 240, 60_000)) return json(429, { error: 'Too many requests. Try again in a minute.' });
  const { body, error } = await readJson(request, 64_000);
  if (error) return error;
  if (String(body.op || 'activity') !== 'activity') return json(400, { error: 'Unknown op.' });
  const out = await intakeActivity(body);
  return json(out.status, out.body);
});
