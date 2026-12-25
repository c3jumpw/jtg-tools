import { json, originAllowed, route } from '../lib/core.js';
import { requireClient, requireClientCompany } from '../lib/client-auth.js';
import { activeCompaniesFor } from '../lib/directory.js';
import { clientStatements, clientStatement, statementCompany } from '../lib/statement-view.js';
import { auditClient } from '../lib/audit.js';

/* Project statements, for their client (lib/statement-view.js, sql/047).
 *
 *   GET ?companyId=   the published statements of one of the client's companies, with totals
 *   GET ?id=          one statement in full
 *
 * A statement that isn't published, whose account has statements off, or that
 * belongs to another company answers the same 404 as a made-up id, so ids
 * can't be probed. Amounts are only ever sent here, behind the sign-in. */

const notFound = () => json(404, { error: 'This statement isn’t available. It may have been taken down, or it belongs to another account.' });

export default route(async (request) => {
  if (request.method !== 'GET') return json(405, { error: 'Method not allowed.' });
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const client = await requireClient(request);
  const q = new URL(request.url).searchParams;
  if (q.get('id')) {
    const companyId = await statementCompany(q.get('id'));
    if (!companyId) return notFound();
    const company = (await activeCompaniesFor(client.contactId)).find((c) => c.id === companyId);
    if (!company) return notFound();
    const out = await clientStatement(q.get('id'), company.id);
    if (!out) return notFound();
    // The team's Statement tab shows when it was last opened.
    await auditClient(client, 'statement.view', q.get('id'), { company_id: company.id });
    return json(200, { company: { id: company.id, name: company.name }, ...out });
  }
  const company = await requireClientCompany(client, q.get('companyId'));
  return json(200, await clientStatements(company.id));
});
