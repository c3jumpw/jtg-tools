import { json, originAllowed, route } from '../lib/core.js';
import { requireClient, requireClientCompany } from '../lib/client-auth.js';
import { activeCompaniesFor } from '../lib/directory.js';
import { clientPortfolio, emailPage } from '../lib/portfolio-view.js';
import { auditClient } from '../lib/audit.js';

/* An account's portfolio, for its client (lib/portfolio-view.js, sql/030).
 *
 *   GET ?companyId=    the published portfolio of one of the client's companies, by month
 *   GET ?view=<id>     an email piece, served like an update page (sandboxed, no scripts)
 *
 * Drafts, hidden pieces and other companies' work never leave the server. */

export default route(async (request) => {
  if (request.method !== 'GET') return json(405, { error: 'Method not allowed.' });
  const url = new URL(request.url);
  if (url.searchParams.get('view')) {
    let client;
    try { client = await requireClient(request); } catch { return new Response('Sign in to your portal again to see this.', { status: 401 }); }
    return emailPage(url.searchParams.get('view'), async (item) => {
      if (item.status !== 'published' || item.part_of) return false;
      const companies = await activeCompaniesFor(client.contactId);
      return companies.some((c) => c.id === item.company_id);
    });
  }
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const client = await requireClient(request);
  const company = await requireClientCompany(client, url.searchParams.get('companyId'));
  const out = await clientPortfolio(company.id);
  await auditClient(client, 'portfolio.view', company.id, {});
  return json(200, out);
});
