import { json, route } from '../lib/core.js';
import { clickupAvailable } from '../lib/clickup.js';
import { getState, setState, verifySignature, mirrorTask, markGone, okClickUpId } from '../lib/mirror.js';
import { coreKeeps } from '../lib/list-home.js';

/* ClickUp → MKC Core, as things change.
 *
 * ClickUp posts here for the CRM lists and the office folder only (the
 * webhooks api/core-sync.js registers). Each event is checked against the
 * signing secrets saved when the webhooks were made (X-Signature: hex
 * HMAC-SHA256 of the body), then the task is copied again from ClickUp, so
 * nothing in the event itself is trusted. Comment events bring the task's
 * comments along. A deleted task, or one moved out of the copied lists, is
 * marked gone. A task in a list that lives in MKC Core (sql/015) is left as
 * it is, and the edit is logged for a super admin to bring in or dismiss.
 */

export default route(async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const raw = await request.text();
  if (raw.length > 500_000) return json(413, { error: 'Too large.' });
  const state = await getState('webhooks');
  const secrets = (state.hooks || []).map((h) => h.secret).filter(Boolean);
  if (!secrets.length || !verifySignature(raw, request.headers.get('x-signature'), secrets)) {
    return json(401, { error: 'Bad signature.' });
  }
  let body;
  try { body = JSON.parse(raw); } catch { return json(400, { error: 'Bad request.' }); }
  const event = String(body.event || '');
  const taskId = String(body.task_id || '');
  if (!okClickUpId(taskId) || !clickupAvailable()) return json(200, { ok: true, ignored: true });

  let result;
  if (event === 'taskDeleted') result = (await coreKeeps(taskId, event)) ? { kept: true } : { gone: (await markGone(taskId)) > 0 };
  else result = await mirrorTask(taskId, { withComments: /^taskComment/.test(event) || event === 'taskCreated', event });

  // When one last arrived, for the upkeep checks.
  await setState('webhook_seen', { at: new Date().toISOString(), event });
  return json(200, { ok: true, copied: Boolean(result.row), gone: Boolean(result.gone), kept: Boolean(result.kept) });
});
