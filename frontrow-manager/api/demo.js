import { select, json, readJson, originAllowed, route, UUID_RE } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { audit } from '../lib/pipeline.js';
import { issueAccountToken, accountLink, TTL } from '../lib/tokens.js';
import { DEMO, findDemo, setupDemo, removeDemo } from '../lib/demo.js';

/* Settings → Demo and testing (super admins only).
 *
 *   GET                      the demo client, if there is one
 *   POST {action:'setup', organizationId}   create it, or reset it to its sample updates
 *   POST {action:'open'}     a one-time sign-in link to the client portal as
 *                            the demo contact (15 minutes, works once)
 *   POST {action:'remove'}   delete the demo client
 *
 * The sign-in link is handed back to the super admin who asked for it and is
 * never emailed: the demo contact's address can't receive mail anyway. */

function requireSuper(session) {
  if (session.realRole !== 'super_admin' || session.previewing) {
    throw json(403, { error: session.previewing ? 'Stop the preview to change demo settings.' : 'Only super admins can use the demo client.' });
  }
}

async function describe() {
  const { company, contact } = await findDemo();
  if (!company || company.active === false) return { demo: null, email: DEMO.email };
  const updates = await select('frontrow', 'updates', `select=id&company_id=eq.${company.id}&status=eq.published`) || [];
  return {
    demo: { companyId: company.id, name: company.name, organizationId: company.organization_id, contactName: contact ? contact.full_name : null, updates: updates.length },
    email: DEMO.email
  };
}

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  requireSuper(session);

  if (request.method === 'GET') return json(200, await describe());
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });

  const { body, error } = await readJson(request, 1000);
  if (error) return error;

  if (body.action === 'setup') {
    const orgId = String(body.organizationId || '');
    if (!UUID_RE.test(orgId)) return json(400, { error: 'Choose an organization.' });
    const orgs = await select('frontrow', 'organizations', `select=id,slug,name&id=eq.${orgId}`);
    if (!orgs || !orgs[0]) return json(400, { error: 'Choose an organization.' });
    const { company } = await setupDemo(orgId, session.personId);
    await audit(session, 'demo.setup', company.id, { organization: orgs[0].slug });
    return json(200, await describe());
  }

  if (body.action === 'open') {
    const { company, contact } = await findDemo();
    if (!company || company.active === false || !contact) return json(400, { error: 'Set up the demo client first.' });
    const orgs = await select('frontrow', 'organizations', `select=id,slug,name&id=eq.${company.organization_id}`);
    const org = orgs && orgs[0];
    const raw = await issueAccountToken(contact.id, 'signin', { orgId: org ? org.id : null, createdBy: session.personId, ttlMs: TTL.signin });
    await audit(session, 'demo.open_portal', company.id, { organization: org ? org.slug : null });
    return json(200, { url: accountLink(org, 'signin', raw), expiresInMinutes: TTL.signin / 60000 });
  }

  if (body.action === 'remove') {
    const removed = await removeDemo();
    if (removed) await audit(session, 'demo.remove', null, {});
    return json(200, { demo: null, email: DEMO.email });
  }

  return json(400, { error: 'Unknown action.' });
});
