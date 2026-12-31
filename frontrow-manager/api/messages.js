import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { checkKey } from '../lib/api-keys.js';
import { requestPass } from '../lib/site-requests.js';
import { messageSetup, draftMessage, sendMessage, cancelMessage, decideEmail, consent, tick, templatesFor, saveTemplate, deleteTemplate } from '../lib/messages.js';

/* Message: sending from a Sales record (lib/messages.js).
 *
 *   GET ?record=<id>        recipients, filled-in templates, scheduled and sent messages
 *   GET ?op=templates       every message template (Templates & Prompts)
 *   POST { op: 'draft' | 'send' | 'cancel' | 'template-save' | 'template-delete', … }
 *   POST { op: 'email-decide', id, action: 'send' | 'decline', subject?, body?, note? }   an email an assistant wrote
 *   POST { op: 'consent', email, brand, state?, how? }   someone's yes or no to marketing email
 *   POST ?op=tick           the timer (Supabase pg_cron, sql/023), with its key: sends what is due */

export default route(async (request) => {
  const url = new URL(request.url);
  if (url.searchParams.get('op') === 'tick') {
    if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
    if (!(await checkKey(request, 'core-tick'))) return json(401, { error: 'Unauthorized.' });
    // Client site requests share this timer: emails for what assistants did, and Work items (lib/site-requests.js).
    const [messages, requests] = await Promise.all([tick(), requestPass()]);
    return json(200, { ...messages, requests });
  }
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (request.method === 'GET') {
    if (url.searchParams.get('op') === 'templates') return json(200, await templatesFor(session));
    return json(200, await messageSetup(session, url.searchParams.get('record')));
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 24000);
  if (error) return error;
  if (body.op === 'draft') return json(200, await draftMessage(session, body));
  if (body.op === 'send') return json(200, await sendMessage(session, body));
  if (body.op === 'email-decide') return json(200, await decideEmail(session, body));
  if (body.op === 'consent') return json(200, await consent(session, body));
  if (body.op === 'cancel') return json(200, await cancelMessage(session, body.id));
  if (body.op === 'template-save') return json(200, await saveTemplate(session, body));
  if (body.op === 'template-delete') return json(200, await deleteTemplate(session, body.id));
  return json(400, { error: 'Unknown action.' });
});
