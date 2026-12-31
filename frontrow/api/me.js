import { select, insert, patch, json, readJson, originAllowed, route } from '../lib/core.js';
import { requireClient, readCookie, sessionCookie } from '../lib/client-auth.js';
import { hashToken } from '../lib/tokens.js';
import { activeCompaniesFor, orgsByIds, branchesFor, publicOrg } from '../lib/directory.js';
import { auditClient } from '../lib/audit.js';
import { clientPush } from '../lib/client-push.js';
import { companiesWithStatements } from '../lib/statement-view.js';

/*  GET                  who is signed in, their companies (and whether each has a
 *                       project statement to open), the public face of each
 *                       organization, and how they want emails
 *  PATCH { emailMode }  each | weekly | off: an email for every update, a
 *                       weekly summary, or none
 *  GET ?view=sessions   where they're signed in
 *  POST ?action=signout-others { endpoint? }   ends every other sign-in, and its notifications
 *  POST ?action=logout  ends the session */

export default route(async (request) => {
  const action = new URL(request.url).searchParams.get('action');

  if (request.method === 'POST' && action === 'logout') {
    if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
    const token = readCookie(request);
    if (token) {
      try {
        const rows = await patch('frontrow', 'client_sessions', `token_hash=eq.${hashToken(token)}`, { expires_at: new Date(Date.now() - 1000).toISOString() });
        if (rows && rows[0]) await auditClient({ contactId: rows[0].contact_id, email: null }, 'client.sign_out', rows[0].contact_id);
      } catch { /* the cookie is cleared regardless */ }
    }
    return json(200, { ok: true }, { 'Set-Cookie': sessionCookie('', { clear: true }) });
  }
  if (request.method === 'PATCH') {
    if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
    const client = await requireClient(request);
    const { body, error } = await readJson(request, 500);
    if (error) return error;
    if (!['each', 'weekly', 'off'].includes(body.emailMode)) return json(400, { error: 'Choose every update, a weekly summary, or none.' });
    await insert('frontrow', 'notification_prefs', { contact_id: client.contactId, email_mode: body.emailMode, email_enabled: body.emailMode !== 'off', updated_at: new Date().toISOString() }, { onConflict: 'contact_id' });
    await auditClient(client, 'client.email_pref', client.contactId, { email_mode: body.emailMode });
    return json(200, { emailMode: body.emailMode });
  }
  const others = request.method === 'POST' && action === 'signout-others';
  if (others || (request.method === 'GET' && new URL(request.url).searchParams.get('view') === 'sessions')) {
    if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
    const client = await requireClient(request);
    const here = hashToken(readCookie(request));
    const now = encodeURIComponent(new Date().toISOString());
    if (others) {
      const { body, error } = await readJson(request, 2000);
      if (error) return error;
      const ended = await patch('frontrow', 'client_sessions', `contact_id=eq.${client.contactId}&token_hash=neq.${here}&expires_at=gt.${now}`, { expires_at: new Date(Date.now() - 1000).toISOString() }) || [];
      await clientPush.keepOnly(client.contactId, String(body.endpoint || '').slice(0, 1000));
      await auditClient(client, 'client.sign_out_others', client.contactId, { devices: ended.length });
    }
    const rows = await select('frontrow', 'client_sessions', `select=token_hash,user_agent,created_at&contact_id=eq.${client.contactId}&expires_at=gt.${now}&order=created_at.desc&limit=30`) || [];
    return json(200, { sessions: rows.map((r) => ({ ua: String(r.user_agent || '').slice(0, 300), since: r.created_at, here: r.token_hash === here })).sort((a, b) => b.here - a.here) });
  }
  if (request.method !== 'GET') return json(405, { error: 'Method not allowed.' });

  let client;
  try {
    client = await requireClient(request);
  } catch (e) {
    if (e instanceof Response && e.status === 401) return json(200, { authenticated: false });
    throw e;
  }
  const companies = await activeCompaniesFor(client.contactId);
  const orgs = await orgsByIds(companies.map((c) => c.organizationId));
  const organizations = [];
  for (const o of orgs) organizations.push(publicOrg(o, await branchesFor(o.id)));
  const slugById = new Map(orgs.map((o) => [o.id, o.slug]));
  const statements = await companiesWithStatements(companies.map((c) => c.id));
  // The Requests tab shows only where it's switched on (lib/client-requests.js).
  const asking = new Set((companies.length ? await select('frontrow', 'companies', `select=id&id=in.(${companies.map((c) => c.id).join(',')})&requests_on=eq.true`) || [] : []).map((c) => c.id));
  const prefs = await select('frontrow', 'notification_prefs', `select=email_mode,email_enabled&contact_id=eq.${client.contactId}`) || [];
  const emailMode = prefs[0] ? (prefs[0].email_enabled === false ? 'off' : prefs[0].email_mode || 'each') : 'each';
  return json(200, {
    authenticated: true,
    email: client.email,
    fullName: client.fullName,
    emailMode,
    companies: companies.map((c) => ({ id: c.id, name: c.name, org: slugById.get(c.organizationId) || null, accent: c.accent, statement: statements.has(c.id), requests: asking.has(c.id) })),
    organizations
  });
});
