import { select, json, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { visibleCompanyIds, companyFilter, can } from '../lib/access.js';
import { dueInfo } from '../lib/rhythm.js';

/* The Dashboard: what needs doing across the clients this person can see.
 *
 *   rhythm   clients on an update rhythm, overdue and due soon first
 *   review   updates waiting for a manager's approval
 *   replies  client messages the team hasn't read
 *   waiting  tasks clients haven't marked done
 *   team     (managers and super admins) each team member's clients, what
 *            they published in 30 days, overdue clients and unread replies
 *   portal   how many client people use the portal, and how many updates
 *            published in 30 days were opened */

const DAY = 86400000;
const nameOf = (p) => (p ? p.full_name || p.email : '');

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  if (request.method !== 'GET') return json(405, { error: 'Method not allowed.' });
  const session = await requireSession(request);
  const ids = await visibleCompanyIds(session);
  const f = companyFilter(ids, 'id');
  const cf = companyFilter(ids);
  const now = Date.now();
  const since30 = new Date(now - 30 * DAY).toISOString();
  const since90 = new Date(now - 90 * DAY).toISOString();

  const [companies, overview, assignments, review, unread, tasks, recent] = await Promise.all([
    select('frontrow', 'companies', `select=id,name,organization_id,cadence,active,demo,primary_owner_person_id&active=eq.true${f ? `&${f}` : ''}`),
    select('frontrow', 'company_overview', `select=company_id,contacts,accounts,last_published_at${cf ? `&${cf}` : ''}`),
    select('frontrow', 'staff_company_assignments', `select=person_id,company_id${cf ? `&${cf}` : ''}`),
    select('frontrow', 'updates', `select=id,company_id,title,type,submitted_by,submitted_at&status=eq.in_review${cf ? `&${cf}` : ''}&order=submitted_at.asc&limit=100`),
    select('frontrow', 'update_replies', `select=id,update_id,company_id,contact_id,body,created_at&contact_id=not.is.null&read_at=is.null${cf ? `&${cf}` : ''}&order=created_at.desc&limit=100`),
    select('frontrow', 'updates', `select=id,company_id,title,published_at&type=eq.task&status=eq.published&task_done_at=is.null&published_at=gte.${since90}${cf ? `&${cf}` : ''}&order=published_at.asc&limit=100`),
    select('frontrow', 'updates', `select=id,company_id,published_by,published_at&status=eq.published&published_at=gte.${since30}${cf ? `&${cf}` : ''}&limit=1000`)
  ]).then((r) => r.map((x) => x || []));

  const byId = Object.fromEntries(companies.map((c) => [c.id, c]));
  const last = Object.fromEntries(overview.map((o) => [o.company_id, o.last_published_at]));
  const personIds = new Set([...assignments.map((a) => a.person_id), ...review.map((r) => r.submitted_by).filter(Boolean), ...recent.map((r) => r.published_by).filter(Boolean)]);
  const people = personIds.size ? await select('core', 'people', `select=id,email,full_name&id=in.(${[...personIds].join(',')})`) || [] : [];
  const person = (id) => people.find((p) => p.id === id);
  const team = (companyId) => assignments.filter((a) => a.company_id === companyId).map((a) => nameOf(person(a.person_id))).filter(Boolean);

  const rhythm = companies.filter((c) => c.cadence && c.cadence !== 'none').map((c) => {
    const d = dueInfo(c.cadence, last[c.id], now);
    return { companyId: c.id, name: c.name, organizationId: c.organization_id, cadence: c.cadence, lastPublishedAt: last[c.id] || null, ...d, team: team(c.id) };
  }).sort((a, b) => ({ overdue: 0, soon: 1, ok: 2 }[a.state] - { overdue: 0, soon: 1, ok: 2 }[b.state]) || String(a.dueAt || '').localeCompare(String(b.dueAt || '')));

  const updIds = [...new Set([...unread.map((r) => r.update_id), ...tasks.map((t) => t.id)])];
  const [titles, readsAll, contactRows] = await Promise.all([
    unread.length ? select('frontrow', 'updates', `select=id,title&id=in.(${[...new Set(unread.map((r) => r.update_id))].join(',')})`) : [],
    updIds.length || recent.length ? select('frontrow', 'update_reads', `select=update_id&update_id=in.(${[...new Set([...updIds, ...recent.map((r) => r.id)])].join(',')})`) : [],
    unread.length ? select('frontrow', 'contacts', `select=id,full_name,email&id=in.(${[...new Set(unread.map((r) => r.contact_id))].join(',')})`) : []
  ]).then((r) => r.map((x) => x || []));
  const reads = (id) => readsAll.filter((x) => x.update_id === id).length;

  const out = {
    rhythm,
    review: review.filter((r) => byId[r.company_id]).map((r) => ({ updateId: r.id, title: r.title, type: r.type, companyId: r.company_id, companyName: byId[r.company_id].name, submittedBy: nameOf(person(r.submitted_by)), submittedAt: r.submitted_at })),
    replies: unread.filter((r) => byId[r.company_id]).map((r) => {
      const c = contactRows.find((x) => x.id === r.contact_id);
      const t = titles.find((x) => x.id === r.update_id);
      return { updateId: r.update_id, title: t ? t.title : '', companyId: r.company_id, companyName: byId[r.company_id].name, name: c ? c.full_name || c.email : 'A client', excerpt: r.body.slice(0, 200), at: r.created_at };
    }),
    waiting: tasks.filter((t) => byId[t.company_id]).map((t) => ({ updateId: t.id, title: t.title, companyId: t.company_id, companyName: byId[t.company_id].name, publishedAt: t.published_at, opened: reads(t.id) > 0 })),
    portal: {
      people: overview.filter((o) => byId[o.company_id] && !byId[o.company_id].demo).reduce((n, o) => n + (o.contacts || 0), 0),
      signedUp: overview.filter((o) => byId[o.company_id] && !byId[o.company_id].demo).reduce((n, o) => n + (o.accounts || 0), 0),
      published30: recent.length,
      opened30: recent.filter((r) => reads(r.id) > 0).length
    },
    canSeeTeam: can(session.role, 'manageClients')
  };

  if (out.canSeeTeam) {
    const access = await select('core', 'tool_access', 'select=person_id,role&tool=eq.frontrow') || [];
    const staffIds = [...new Set([...access.map((a) => a.person_id), ...assignments.map((a) => a.person_id)])];
    const staff = staffIds.length ? await select('core', 'people', `select=id,email,full_name,active&id=in.(${staffIds.join(',')})`) || [] : [];
    out.team = staff.filter((p) => p.active !== false).map((p) => {
      const mine = assignments.filter((a) => a.person_id === p.id).map((a) => a.company_id).filter((id) => byId[id]);
      const role = (access.find((a) => a.person_id === p.id) || {}).role || '';
      return {
        name: nameOf(p), role,
        clients: mine.length,
        published30: recent.filter((r) => r.published_by === p.id).length,
        overdue: rhythm.filter((r) => mine.includes(r.companyId) && r.state === 'overdue').length,
        unread: unread.filter((r) => mine.includes(r.company_id)).length
      };
    }).sort((a, b) => b.overdue - a.overdue || b.unread - a.unread || a.name.localeCompare(b.name));
  }
  return json(200, out);
});
