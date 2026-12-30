import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { setupHome, setupAction } from '../lib/setup.js';

/* Admin Console → Set Up (lib/setup.js), super admins only. Keys are never in
 * a request or an answer: only whether each is set.
 *
 *   GET                                          what exists and what's unfinished
 *   POST { op: 'domain', domain }                one domain: Resend, DNS, senders
 *   POST { op: 'domain-add', domain, letter }    adds it to a Resend account
 *   POST { op: 'domain-check', domain }          asks Resend to look again
 *   POST { op: 'domain-test', slug }             a test email to yourself
 *   POST { op: 'account-save', letter, label, notes }
 *   POST { op: 'systeme-save', id?, name, brands, notes }
 *   POST { op: 'systeme-check', id } · { op: 'systeme-delete', id }
 *   POST { op: 'systeme-connect', id, byHand? } · { op: 'systeme-disconnect', id }
 *                                                MKC's own four accounts only (lib/systeme-hook.js) */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (request.method === 'GET') return json(200, await setupHome(session));
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 8000);
  if (error) return error;
  return json(200, await setupAction(session, body));
});
