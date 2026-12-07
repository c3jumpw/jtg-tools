import { json, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { loadVisibleCompany } from '../lib/access.js';
import { companyActivity, activityToNotes } from '../lib/activity.js';

/* "Pull from ClickUp" in the composer.
 *
 *   GET ?companyId=&days=30   the client's recent CRM activity (calls,
 *                             texts, emails and notes on its ClickUp
 *                             records) and its CRM tasks done and open,
 *                             plus the same as ready-to-use notes text.
 * Read only. */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  if (request.method !== 'GET') return json(405, { error: 'Method not allowed.' });
  const session = await requireSession(request);
  const url = new URL(request.url);
  const company = await loadVisibleCompany(session, url.searchParams.get('companyId'));
  const days = Math.min(Math.max(parseInt(url.searchParams.get('days') || '30', 10) || 30, 1), 120);
  const a = await companyActivity(company, { days });
  if (!a.available) return json(200, { ...a, notes: '', message: 'ClickUp isn’t connected (CLICKUP_API_TOKEN).' });
  if (!company.clickup_account_id) return json(200, { ...a, notes: '', message: 'This client isn’t linked to a ClickUp account, so there’s nothing to pull.' });
  return json(200, { ...a, notes: activityToNotes(a) });
});
