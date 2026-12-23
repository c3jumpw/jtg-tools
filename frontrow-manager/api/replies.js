import { select, insert, patch, json, readJson, cleanBlock, originAllowed, rateLimited, route, UUID_RE } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { requirePower, loadVisibleCompany } from '../lib/access.js';
import { audit } from '../lib/pipeline.js';
import { sendEmail, updateEmail } from '../lib/mail.js';
import { noteInClickUp } from '../lib/notify.js';
import { orgsByIds, portalBase } from '../lib/directory.js';
import { tellClients } from '../lib/client-push.js';

/* The team's side of a client conversation on an update.
 *
 *   POST { updateId, body }            answer the client (emails the client
 *                                      people in the conversation, notes it
 *                                      in ClickUp)
 *   POST ?action=read { updateId }     mark the client's messages as read
 *
 * Reading the conversation comes with the update (GET /api/updates?id=). */

async function loadThreadUpdate(session, updateId) {
  if (!UUID_RE.test(String(updateId || ''))) throw json(400, { error: 'A valid update is required.' });
  const rows = await select('frontrow', 'updates', `select=id,company_id,type,title,summary,status&id=eq.${updateId}`);
  const u = rows && rows[0];
  if (!u) throw json(404, { error: 'Update not found.' });
  const company = await loadVisibleCompany(session, u.company_id);
  return { u, company };
}

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const session = await requireSession(request);
  const { body, error } = await readJson(request, 12000);
  if (error) return error;
  const { u, company } = await loadThreadUpdate(session, body.updateId);

  if (new URL(request.url).searchParams.get('action') === 'read') {
    await patch('frontrow', 'update_replies', `update_id=eq.${u.id}&contact_id=not.is.null&read_at=is.null`, { read_at: new Date().toISOString() });
    return json(200, { ok: true });
  }

  requirePower(session, 'edit', 'Your role can read conversations but not reply.');
  if (u.status !== 'published') return json(409, { error: 'Clients only see published updates, so a reply here wouldn’t reach them.' });
  if (rateLimited(`pm-reply:${session.personId || session.email}`, 60, 60 * 60 * 1000)) return json(429, { error: 'Too many replies in an hour. Wait a little.' });
  const text = cleanBlock(body.body, 5001).trim();
  if (!text) return json(400, { error: 'Write a reply first.' });
  if (text.length > 5000) return json(400, { error: 'Replies are limited to 5,000 characters.' });

  const rows = await insert('frontrow', 'update_replies', { update_id: u.id, company_id: company.id, person_id: session.personId || null, body: text });
  await patch('frontrow', 'update_replies', `update_id=eq.${u.id}&contact_id=not.is.null&read_at=is.null`, { read_at: new Date().toISOString() });
  await audit(session, 'reply.team', u.id, { company_id: company.id, chars: text.length });

  // Email the client people who have written in this conversation.
  const writers = await select('frontrow', 'update_replies', `select=contact_id&update_id=eq.${u.id}&contact_id=not.is.null`) || [];
  const ids = [...new Set(writers.map((w) => w.contact_id))];
  let emailed = 0;
  if (ids.length) {
    const [org] = await orgsByIds([company.organization_id]);
    const people = await select('frontrow', 'contacts', `select=id,email&id=in.(${ids.join(',')})&active=eq.true`) || [];
    const sender = session.fullName && !session.fullName.includes('@') ? session.fullName : '';
    for (const p of people) {
      if (!org) break;
      const mail = updateEmail({ org, companyName: company.name, update: { type: 'update', title: `Re: ${u.title}`, summary: '' }, message: text, sender, portalUrl: portalBase(org) });
      mail.subject = `${sender || `Your ${org.name} team`} replied: ${u.title}`;
      if (!(await sendEmail({ to: p.email, ...mail }))) emailed++;
    }
    await tellClients(people.map((p) => p.id), { kind: 'replies', title: `${sender || 'Your team'} replied`, body: `${u.title}: ${text}`, path: `#/u/${u.id}`, organizationId: company.organization_id });
  }
  await noteInClickUp(company, `Team reply on “${u.title}”: ${text.slice(0, 500)}`);
  return json(201, { reply: { id: rows[0].id, from: 'team', body: text, at: rows[0].created_at }, emailed });
});
