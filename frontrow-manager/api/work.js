import { salesFollowUps } from '../lib/followups.js';
import { setColor, setStatusColor } from '../lib/work-colors.js';
import { json, originAllowed, route, rateLimited, readJson } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { searchAll } from '../lib/search.js';
import { findByMkcId } from '../lib/mkc-id.js';
import { today, setLineup, setSomeday, completeItem, reschedule, myDone, delegated } from '../lib/mywork.js';
import { createSpace, createFolder, updateFolder, setProjectFolder } from '../lib/work-folders.js';
import { dashboard, setDashboard } from '../lib/work-dashboard.js';
import { bigProjects, bigPick } from '../lib/work-big.js';
import { filesFor, startFile, finishFile } from '../lib/work-files.js';
import { openAsks, asksOnItem, answer, reopen, ask, makeLink, endLink, useReply } from '../lib/asks.js';
import { answerGate } from '../lib/office-gate.js';
import { loadWorkAccess, spaceMembers, setSpaceMembers, spacesFor, projectItems, itemDetail, myWork, teamPeople, createProject, archiveProject, archivedProjects, createItem, updateItem, duplicateItem, addComment, addLink, checklist, trackTime, watch, setProjectFields } from '../lib/work.js';

/* MKC Core's Work space (task management), first slice. Signed-in Manager
 * staff only; managers see every space that isn't private, super admins see
 * all (lib/work.js). Nothing here touches ClickUp.
 *
 *   GET ?view=spaces            spaces with their projects and workflows
 *   GET ?view=project&id=       a project's items
 *   GET ?view=dashboard&id=     a project's dashboard: goal, progress, numbers, what waits, what's blocked, what's done (lib/work-dashboard.js)
 *   GET ?view=big               Big Projects: up to five, each with its goal, end date and milestones (lib/work-big.js)
 *   GET ?view=big_pick          the lists that could be one, likely ones first (managers and super admins)
 *   GET ?view=item&id=          one item: comments, links (CRM records named), sub-items, and the
 *                               pictures its text shows (files: id → an hour-long link)
 *   GET ?view=people            the team, for assignee pickers
 *   GET ?view=mine              my open work: native items + copied CRM and
 *                               office tasks assigned to me, soonest due first
 *   GET ?view=search&q=         Work items and Sales records by title or name, or anything by its MKC ID (lib/search.js)
 *   GET ?view=mkc_id&id=        what an MKC ID belongs to, if they may open it: { found } (lib/mkc-id.js)
 *   GET ?view=archived&id=      a space's archived projects (managers and super admins)
 *   GET ?view=today             My Work in one call (lib/mywork.js): the feed, today's
 *                               lineup, and for super admins decisions waiting, the
 *                               digital team and today's Daily Sync
 *   GET ?view=done              Work items you closed in the last 14 days
 *   GET ?view=delegated         open Work items you made that others are doing
 *
 *   POST { op: 'project', space, name, kind }             kind: tasks | ideas | content | process | requests
 *   POST { op: 'project_archive', project, archived }     archive (no open items, never an office
 *                                                         desk place) or restore (archived: false)
 *   POST { op: 'space', name, private? }                  a new space (super admins)
 *   POST { op: 'folder', space, name }                    a new folder (lib/work-folders.js, sql/014)
 *   POST { op: 'folder', id, name? | archived? }          rename a folder, or archive an empty one
 *   POST { op: 'project_folder', project, folder|null }   put a project in a folder, or take it out
 *   POST { op: 'lineup', action: add | remove | order, ref_id, source, ids }   today's lineup
 *   POST { op: 'someday', id, on }                        put a Work item away, or bring it back
 *   POST { op: 'complete', id }                           close a Work item
 *   POST { op: 'reschedule', moves: [{ source, id, due, change? }] }   many due dates at once
 *   POST { op: 'create', project, title, body?, status?, priority?, due?, assignees?, parent?, tags? }
 *   POST { op: 'update', id, change, value }              change: status | title | body | priority | due | start | estimate |
 *                                                         recurrence | field ({ key, value }) | assignees | tags | archived
 *                                                         Closing a repeating item makes the next one.
 *   POST { op: 'checklist', id, action: add | toggle | remove, text?, entry? }
 *   POST { op: 'time', id, action: add | remove, minutes?, note?, day?, entry? }
 *   POST { op: 'watch', id, on }
 *   POST { op: 'fields', project, fields: [{ key?, name, type, options? }] }
 *   POST { op: 'dashboard', project, on?, goal?, ends_on?, metrics?, milestones?, big?, title? }   turns it on or off and sets it up (managers and super admins, sql/052)
 *   POST { op: 'file_start', id, name, type, size }       a picture or PDF for the description: a one-time
 *                                                         address to PUT it to (lib/work-files.js, sql/034)
 *   POST { op: 'file_finish', id, file }                  it arrived: { file: { id, url, type, name } }
 *   POST { op: 'comment', id, text }
 *   GET ?view=asks              what waits on my input, what I asked of others, what was just answered
 *   POST { op: 'answer', id | question, action: answer|approve|deny|skip|resolve, text? }  (lib/asks.js, sql/037)
 *        action 'mine' + title?, due?, prep?: takes it on, as a task of their own (sql/040) · 'later' + until: puts it off
 *   POST { op: 'gate', id: 'gate:<n>', action: approve|deny, note?, sure? }   MK's yes or no to a go-live ask from the office (lib/office-gate.js, sql/055)
 *   POST { op: 'reopen', id }                             takes an answer back until it has been acted on
 *   POST { op: 'ask', item, question, options?, why?, kind?, person | outside, deadline? }   asks someone for input
 *   POST { op: 'ask_link', id, to, question, details?, options?, from?, days? }   a private link for someone outside:
 *        { token } is shown once; ask.html#<token> opens it (api/ask-link.js)
 *   POST { op: 'ask_link_end', link } · { op: 'ask_use', link }   ends it; takes their reply as the answer
 *   POST { op: 'link', id, record? | company? | item?, relation? }   record = a CRM record's MKC Core id
 *
 * Every write goes in core.audit_log (tool 'work'). */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await loadWorkAccess(await requireSession(request));
  if (request.method === 'GET') {
    const url = new URL(request.url);
    const view = url.searchParams.get('view') || 'spaces';
    const id = url.searchParams.get('id');
    if (view === 'spaces') return json(200, { spaces: await spacesFor(session) });
    if (view === 'project') return json(200, await projectItems(session, id));
    if (view === 'dashboard') return json(200, await dashboard(session, id, undefined, { setup: url.searchParams.get('setup') === '1' }));
    if (view === 'big') return json(200, await bigProjects(session));
    if (view === 'big_pick') return json(200, await bigPick(session));
    if (view === 'item') {
      const d = await itemDetail(session, id);
      const [files, input] = await Promise.all([filesFor(session, d.item, [d.item.body, ...d.comments.map((c) => c.body)]), asksOnItem(session, d.item, d.comments)]);
      return json(200, { ...d, files, ...input });
    }
    if (view === 'asks') return json(200, await openAsks(session));
    if (view === 'mine') return json(200, await myWork(session));
    if (view === 'people') return json(200, { people: await teamPeople(session) });
    if (view === 'members') return json(200, await spaceMembers(session, id));
    if (view === 'archived') return json(200, await archivedProjects(session, id));
    if (view === 'today') { const [t, sales] = await Promise.all([today(session), salesFollowUps(session).catch((e) => { console.error('sales follow-ups failed', e && e.message); return null; })]); return json(200, { ...t, sales }); }
    if (view === 'done') return json(200, await myDone(session));
    if (view === 'delegated') return json(200, await delegated(session));
    if (view === 'mkc_id') return json(200, { found: await findByMkcId(session, id || '') });
    if (view === 'search') return json(200, await searchAll(session, url.searchParams.get('q') || ''));
    return json(400, { error: 'Unknown view.' });
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  if (rateLimited(`work:${session.email}`, 120, 60_000)) return json(429, { error: 'Too many changes at once. Try again in a minute.' });
  const { body, error } = await readJson(request, 40_000);
  if (error) return error;
  const op = String(body.op || '');
  if (op === 'project') return json(200, { project: await createProject(session, body) });
  if (op === 'project_archive') return json(200, await archiveProject(session, body));
  if (op === 'space') return json(200, await createSpace(session, body));
  if (op === 'folder') return json(200, body.id ? await updateFolder(session, body) : await createFolder(session, body));
  if (op === 'project_folder') return json(200, await setProjectFolder(session, body));
  if (op === 'lineup') return json(200, await setLineup(session, body));
  if (op === 'someday') return json(200, await setSomeday(session, body));
  if (op === 'complete') return json(200, await completeItem(session, body));
  if (op === 'reschedule') return json(200, await reschedule(session, body));
  if (op === 'create') return json(200, { item: await createItem(session, body) });
  if (op === 'update') return json(200, { item: await updateItem(session, body) });
  if (op === 'duplicate') return json(200, { item: await duplicateItem(session, body) });
  if (op === 'file_start') return json(200, await startFile(session, body));
  if (op === 'file_finish') return json(200, await finishFile(session, body));
  if (op === 'comment') return json(200, { comment: await addComment(session, body) });
  if (op === 'answer') return json(200, { answer: await answer(session, { ...body, id: body.question || body.id }) });
  if (op === 'gate') return json(200, { answer: await answerGate(session, body) });
  if (op === 'reopen') return json(200, await reopen(session, body));
  if (op === 'ask') return json(200, await ask(session, body));
  if (op === 'ask_link') return json(200, await makeLink(session, body));
  if (op === 'ask_link_end') return json(200, await endLink(session, body));
  if (op === 'ask_use') return json(200, await useReply(session, body));
  if (op === 'link') return json(200, { link: await addLink(session, body) });
  if (op === 'checklist') return json(200, { result: await checklist(session, body) });
  if (op === 'time') return json(200, { result: await trackTime(session, body) });
  if (op === 'watch') return json(200, await watch(session, body));
  if (op === 'members') return json(200, await setSpaceMembers(session, body));
  if (op === 'fields') return json(200, { project: await setProjectFields(session, body) });
  if (op === 'dashboard') return json(200, await setDashboard(session, body));
  if (op === 'color') return json(200, await setColor(session, body));
  if (op === 'status_color') return json(200, await setStatusColor(session, body));
  return json(400, { error: 'Unknown op.' });
});
