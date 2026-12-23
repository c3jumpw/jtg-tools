import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { keysPage, keysAction } from '../lib/keys.js';

/* Admin Console → Keys & Domains (lib/keys.js), super admins only: the server
 * settings MKC Core reads (set or not, never values), MKC's Resend accounts
 * and their sending domains, and the Systeme.io sub-accounts.
 *
 *   GET                                        the page
 *   POST { op: 'sender-save', letter, label, domains, notes }
 *   POST { op: 'sender-delete', letter }
 *   POST { op: 'brand-save', slug?, name, fromName, fromEmail, replyTo, mailingAddress, organizationId?, branchId?, isDefault }
 *   POST { op: 'brand-delete', slug }        who clients see email from (lib/brand-mail.js)
 *   POST { op: 'sender-test', email }          which account would send as that address */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (request.method === 'GET') return json(200, await keysPage(session));
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 8000);
  if (error) return error;
  return json(200, await keysAction(session, body));
});
