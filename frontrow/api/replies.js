import { select, insert, patch, json, readJson, cleanBlock, originAllowed, rateLimited, route, UUID_RE } from '../lib/core.js';
import { requireClient } from '../lib/client-auth.js';
import { activeCompaniesFor } from '../lib/directory.js';
import { auditClient } from '../lib/audit.js';
import { emailStaff, noteInClickUp } from '../lib/notify.js';

/* A client's conversation with the team about one update.
 *
 *   GET  ?updateId=                 the conversation
 *   POST { updateId, body }         ask a question or reply. The team gets
 *                                   an email and the reply is noted on the
 *                                   client's ClickUp records (CRM timeline).
 *   POST ?action=done { updateId }  a task: "I've done this" (same notices)
 *
 * Only for published updates of the client's own active companies. */

async function loadUpdate(client, updateId) {
  if (!UUID_RE.test(String(updateId || ''))) throw json(404, { error: 'That update isn’t available.' });
  const rows = await select('frontrow', 'updates', `select=id,company_id,type,title,status,task_done_at&id=eq.${updateId}`);
  const u = rows && rows[0];
  const companies = await activeCompaniesFor(client.contactId);
  if (!u || u.status !== 'published' || !companies.some((c) => c.id === u.company_id)) throw json(404, { error: 'That update isn’t available.' });
  const company = (await select('frontrow', 'companies', `select=id,name,organization_id,clickup_account_id,primary_owner_person_id&id=eq.${u.company_id}`))[0];
  return { u, company };
}

async function thread(updateId) {
  const rows = await select('frontrow', 'update_replies', `select=id,contact_id,person_id,body,created_at&update_id=eq.${updateId}&order=created_at.asc`) || [];
  const cids = [...new Set(rows.map((r) => r.contact_id).filter(Boolean))];
  const pids = [...new Set(rows.map((r) => r.person_id).filter(Boolean))];
  const contacts = cids.length ? await select('frontrow', 'contacts', `select=id,full_name,email&id=in.(${cids.join(',')})`) || [] : [];
  const people = pids.length ? await select('core', 'people', `select=id,full_name&id=in.(${pids.join(',')})`) || [] : [];
  return rows.map((r) => {
    const c = contacts.find((x) => x.id === r.contact_id);
    const p = people.find((x) => x.id === r.person_id);
    return { id: r.id, from: r.contact_id ? 'client' : 'team', name: r.contact_id ? (c ? c.full_name || c.email : 'You') : (p && p.full_name) || 'Your team', body: r.body, at: r.created_at };
  });
}

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const client = await requireClient(request);
  const url = new URL(request.url);

  if (request.method === 'GET') {
    const { u } = await loadUpdate(client, url.searchParams.get('updateId'));
    return json(200, { thread: await thread(u.id), taskDoneAt: u.task_done_at || null });
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  if (rateLimited(`fr-reply:${client.contactId}`, 30, 60 * 60 * 1000)) return json(429, { error: 'That’s a lot of messages in an hour. Please wait a little.' });
  const { body, error } = await readJson(request, 12000);
  if (error) return error;
  const { u, company } = await loadUpdate(client, body.updateId);
  const who = client.fullName || client.email;

  if (url.searchParams.get('action') === 'done') {
    if (u.type !== 'task') return json(400, { error: 'Only tasks can be marked done.' });
    if (u.task_done_at) return json(200, { taskDoneAt: u.task_done_at });
    const now = new Date().toISOString();
    await patch('frontrow', 'updates', `id=eq.${u.id}&task_done_at=is.null`, { task_done_at: now, task_done_by: client.contactId });
    await auditClient(client, 'task.done', u.id, { company_id: company.id });
    await emailStaff(company, { title: `Done: ${u.title}`, intro: `${who} (${company.name}) marked this task as done in their portal.`, path: `#/edit/${u.id}` });
    const [me] = await select('frontrow', 'contacts', `select=clickup_contact_id&id=eq.${client.contactId}`) || [];
    await noteInClickUp(company, `${who} marked the task “${u.title}” as done in the client portal.`, { contactClickupId: me && me.clickup_contact_id });
    return json(200, { taskDoneAt: now });
  }

  const text = cleanBlock(body.body, 5001).trim();
  if (!text) return json(400, { error: 'Write your message first.' });
  if (text.length > 5000) return json(400, { error: 'Messages are limited to 5,000 characters.' });
  await insert('frontrow', 'update_replies', { update_id: u.id, company_id: company.id, contact_id: client.contactId, body: text });
  await auditClient(client, 'reply.client', u.id, { company_id: company.id, chars: text.length });
  await emailStaff(company, { title: `${who} replied: ${u.title}`, intro: `${who} (${company.name}) wrote on “${u.title}”:`, lines: [text.slice(0, 1500)], path: `#/edit/${u.id}` });
  const [me] = await select('frontrow', 'contacts', `select=clickup_contact_id&id=eq.${client.contactId}`) || [];
  await noteInClickUp(company, `${who} replied on “${u.title}” in the client portal: ${text.slice(0, 500)}`, { contactClickupId: me && me.clickup_contact_id });
  return json(201, { thread: await thread(u.id) });
});
