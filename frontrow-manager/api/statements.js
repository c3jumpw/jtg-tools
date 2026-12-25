import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { loadWorkAccess } from '../lib/work.js';
import { staffStatements, previewStatement, portfolioChoices, setSwitch, saveProject, projectState, saveItem, pasteItems, addPieces, itemStatus, itemBilling, deleteItem, saveCharge, chargeState } from '../lib/statements.js';

/* Project statements, for an account's team (lib/statements.js, sql/047). The account's team
 * adds finished items; managers and super admins publish and handle money. No client is
 * emailed from here: the team sends the statement's link with its update.
 *
 *   GET ?companyId=                       the Statement tab: the switch, projects, every line, the deals to choose from
 *   GET ?companyId=&preview=<projectId>   what the client sees
 *   GET ?companyId=&pieces=<projectId>    portfolio pieces not on a statement yet
 *   POST { op: 'switch', companyId, on }                      statements on or off for the account
 *   POST { op: 'project', companyId, projectId?, name, intro, type, startedOn, dealId, fromDeal? }
 *   POST { op: 'project-state', companyId, projectId, to: share | unshare | close | reopen | delete, on? }
 *   POST { op: 'item', companyId, projectId, id?, title, detail, section, doneOn, billing?, amount?, agreedOn?, … }
 *   POST { op: 'paste', companyId, projectId, text }          many draft items, one per line
 *   POST { op: 'pieces', companyId, projectId, ids, section? } portfolio pieces as draft items
 *   POST { op: 'item-status', companyId, projectId, ids, status: published | in_review | hidden | draft }
 *   POST { op: 'item-billing', companyId, projectId, ids, billing: agreed | billed | paid, on?, invoiceRef?, invoiceUrl? }
 *   POST { op: 'item-delete', companyId, projectId, ids }
 *   POST { op: 'charge', companyId, projectId, id?, kind, label, note, month?, amount, agreedOn, dueOn }
 *   POST { op: 'charge-state', companyId, projectId, ids, to: publish | draft | delete | agreed | billed | paid, on?, … } */

const OPS = { switch: setSwitch, project: saveProject, 'project-state': projectState, item: saveItem, paste: pasteItems, pieces: addPieces, 'item-status': itemStatus, 'item-billing': itemBilling, 'item-delete': deleteItem, charge: saveCharge, 'charge-state': chargeState };

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await loadWorkAccess(await requireSession(request));
  if (request.method === 'GET') {
    const q = new URL(request.url).searchParams;
    if (q.get('preview')) return json(200, await previewStatement(session, q.get('companyId'), q.get('preview')));
    if (q.get('pieces')) return json(200, await portfolioChoices(session, q.get('companyId'), q.get('pieces')));
    return json(200, await staffStatements(session, q.get('companyId')));
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 200000);
  if (error) return error;
  const fn = Object.hasOwn(OPS, body.op) ? OPS[body.op] : null;
  if (!fn) return json(400, { error: 'Unknown action.' });
  return json(200, await fn(session, body));
});
