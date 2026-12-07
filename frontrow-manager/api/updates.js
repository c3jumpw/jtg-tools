import { select, json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { loadVisibleCompany } from '../lib/access.js';
import { createDraft, saveUpdate, transition, loadUpdate } from '../lib/pipeline.js';

/* Portal updates for one client.
 *
 *   GET    ?companyId=          list (no page bodies — they can be large)
 *   GET    ?id=                 one update, with notes and page, for editing
 *   POST                        new draft  { companyId, type, title, summary, notes, bodyHtml }
 *   PATCH  ?id=                 save edits (same fields, all optional)
 *   POST   ?id=&action=publish  publish | unpublish | archive | restore |
 *                               submit | approve | sendback | withdraw
 *          body for publish / approve / submit: { notify, message }
 *          (email the client's people, with the team's note); sendback: { note }
 *
 * The list carries read and reply counts; one update carries who opened
 * it and its conversation with the client.
 *
 * Every write goes through lib/pipeline.js, which checks role and client
 * access, validates, sanitises the page and writes the audit row. */

const LIST_FIELDS = 'id,type,title,summary,status,published_at,created_at,updated_at,created_by,published_by,submitted_at,review_note,notified_count,task_done_at,auto_created';
const ACTIONS = ['publish', 'unpublish', 'archive', 'restore', 'submit', 'approve', 'sendback', 'withdraw'];
const STATUSES = ['draft', 'in_review', 'published', 'archived'];

function shape(u) {
  return {
    id: u.id,
    companyId: u.company_id,
    type: u.type,
    title: u.title,
    summary: u.summary,
    status: u.status,
    publishedAt: u.published_at,
    createdAt: u.created_at,
    updatedAt: u.updated_at,
    submittedAt: u.submitted_at || null,
    reviewNote: u.review_note || '',
    clientMessage: u.client_message || '',
    notifiedCount: u.notified_count || 0,
    taskDoneAt: u.task_done_at || null,
    autoCreated: u.auto_created || '',
    ...('notes' in u ? { notes: u.notes } : {}),
    ...('body_html' in u ? { bodyHtml: u.body_html } : {})
  };
}

/** Who opened this update, and its conversation with the client. */
async function readsAndThread(u) {
  const reads = await select('frontrow', 'update_reads', `select=contact_id,first_viewed_at,last_viewed_at,views&update_id=eq.${u.id}`) || [];
  const thread = await select('frontrow', 'update_replies', `select=id,contact_id,person_id,body,created_at,read_at&update_id=eq.${u.id}&order=created_at.asc`) || [];
  const contactIds = [...new Set([...reads.map((r) => r.contact_id), ...thread.map((t) => t.contact_id).filter(Boolean), u.task_done_by].filter(Boolean))];
  const personIds = [...new Set(thread.map((t) => t.person_id).filter(Boolean))];
  const contacts = contactIds.length ? await select('frontrow', 'contacts', `select=id,full_name,email&id=in.(${contactIds.join(',')})`) || [] : [];
  const people = personIds.length ? await select('core', 'people', `select=id,full_name,email&id=in.(${personIds.join(',')})`) || [] : [];
  const cname = (id) => { const c = contacts.find((x) => x.id === id); return c ? (c.full_name || c.email) : 'A client'; };
  const pname = (id) => { const p = people.find((x) => x.id === id); return p ? (p.full_name || p.email) : 'The team'; };
  return {
    reads: reads.map((r) => ({ name: cname(r.contact_id), firstViewedAt: r.first_viewed_at, lastViewedAt: r.last_viewed_at, views: r.views }))
      .sort((a, b) => (a.lastViewedAt < b.lastViewedAt ? 1 : -1)),
    thread: thread.map((t) => ({ id: t.id, from: t.contact_id ? 'client' : 'team', name: t.contact_id ? cname(t.contact_id) : pname(t.person_id), body: t.body, at: t.created_at, unread: Boolean(t.contact_id && !t.read_at) })),
    taskDoneBy: u.task_done_by ? cname(u.task_done_by) : null
  };
}

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  const url = new URL(request.url);
  const id = url.searchParams.get('id');

  if (request.method === 'GET') {
    if (id) {
      const u = await loadUpdate(id, { select });
      await loadVisibleCompany(session, u.company_id);
      return json(200, { update: shape(u), ...(await readsAndThread(u)) });
    }
    const company = await loadVisibleCompany(session, url.searchParams.get('companyId'));
    const status = url.searchParams.get('status');
    const statusFilter = STATUSES.includes(status) ? `&status=eq.${status}` : '';
    const rows = await select('frontrow', 'updates',
      `select=${LIST_FIELDS}&company_id=eq.${company.id}${statusFilter}&order=updated_at.desc&limit=200`) || [];
    const ids = rows.map((r) => r.id);
    const reads = ids.length ? await select('frontrow', 'update_reads', `select=update_id&update_id=in.(${ids.join(',')})`) || [] : [];
    const replies = ids.length ? await select('frontrow', 'update_replies', `select=update_id,contact_id,read_at&update_id=in.(${ids.join(',')})`) || [] : [];
    const people = await select('frontrow', 'contact_companies', `select=contact_id&company_id=eq.${company.id}`) || [];
    return json(200, {
      people: people.length,
      updates: rows.map((r) => ({
        ...shape(r),
        reads: reads.filter((x) => x.update_id === r.id).length,
        replies: replies.filter((x) => x.update_id === r.id).length,
        unread: replies.filter((x) => x.update_id === r.id && x.contact_id && !x.read_at).length
      }))
    });
  }

  if (request.method === 'POST' && id) {
    const action = url.searchParams.get('action');
    if (!ACTIONS.includes(action)) return json(400, { error: 'Unknown action.' });
    let body = {};
    if ((request.headers.get('content-type') || '').includes('json')) {
      const r = await readJson(request, 10000);
      if (r.error) return r.error;
      body = r.body || {};
    }
    const u = await transition(session, id, action, undefined, { notify: body.notify === true, message: body.message, note: body.note });
    return json(200, { update: shape(u), notified: u._notify || null });
  }

  if (request.method === 'POST') {
    const { body, error } = await readJson(request, 2100000);
    if (error) return error;
    const u = await createDraft(session, body);
    return json(201, { update: shape(u) });
  }

  if (request.method === 'PATCH') {
    if (!id) return json(400, { error: 'A valid update is required.' });
    const { body, error } = await readJson(request, 2100000);
    if (error) return error;
    // companyId and status are never editable here: moving an update between
    // clients or publishing it each have their own checked path.
    delete body.companyId; delete body.status;
    const u = await saveUpdate(session, id, body);
    return json(200, { update: shape(u) });
  }

  return json(405, { error: 'Method not allowed.' });
});
