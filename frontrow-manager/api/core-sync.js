import { timingSafeEqual } from 'node:crypto';
import { select, json, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { requirePower } from '../lib/access.js';
import { audit } from '../lib/pipeline.js';
import { clickupAvailable } from '../lib/clickup.js';
import { runMirror, registerWebhooks, getState, hookEndpoint } from '../lib/mirror.js';
import { flush, queueSummary } from '../lib/outbox.js';

/* MKC Core: the copy of ClickUp work (lib/mirror.js). Super admins only.
 *
 *   GET                          recent runs, the copied lists with their task
 *                                counts, the webhooks (never their secrets) and
 *                                the Sales changes waiting for ClickUp
 *   POST { op: 'run' }           send waiting Sales changes, then a full pass now
 *   POST { op: 'webhooks' }      make sure ClickUp sends changes here
 *   GET  with Authorization: Bearer $CRON_SECRET   a full pass (the nightly
 *                                job also runs one after the Frontrow sync)
 */

function isCron(request) {
  const cron = process.env.CRON_SECRET;
  if (!cron) return false;
  const got = Buffer.from(request.headers.get('authorization') || '');
  const want = Buffer.from(`Bearer ${cron}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

export default route(async (request) => {
  if (request.method === 'GET' && isCron(request)) {
    if (!clickupAvailable()) return json(503, { error: 'ClickUp is not connected.' });
    const outbox = await flush({ limit: 200, deadline: Date.now() + 60_000 });
    return json(200, { ...(await runMirror({ kind: 'full', deadline: Date.now() + 210_000 })), outbox });
  }
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  requirePower(session, 'manageTeam', 'Only super admins can manage MKC Core.');

  if (request.method === 'GET') {
    const [runs, lists, tasks, hooks, seen, outbox] = await Promise.all([
      select('core', 'mirror_runs', 'select=id,kind,started_at,finished_at,status,counts,error&order=started_at.desc&limit=5'),
      select('core', 'lists', 'select=id,clickup_list_id,name,kind,staff_code,active,synced_at&order=kind.asc'),
      select('core', 'tasks', 'select=list_id&gone=eq.false'),
      getState('webhooks'),
      getState('webhook_seen'),
      queueSummary()
    ]);
    const perList = new Map();
    for (const t of tasks || []) perList.set(t.list_id, (perList.get(t.list_id) || 0) + 1);
    return json(200, {
      connected: clickupAvailable(),
      runs: runs || [],
      lists: (lists || []).map((l) => ({ ...l, tasks: perList.get(l.id) || 0 })),
      webhooks: { endpoint: hooks.endpoint || null, checked_at: hooks.checked_at || null, hooks: (hooks.hooks || []).map((h) => ({ scope: h.name, id: h.id })) },
      lastEvent: seen.at || null,
      // Sales changes saved in Core that ClickUp hasn't had yet, and ones it refused.
      outbox,
      // Whether the office's door is set up (never the key itself).
      officeDoor: String(process.env.OFFICE_CORE_KEY || '').length >= 32
    });
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  if (!clickupAvailable()) return json(503, { error: 'ClickUp isn’t connected yet. Add CLICKUP_API_TOKEN in Vercel, then redeploy.', code: 'clickup_off' });

  let body = {};
  try { body = JSON.parse((await request.text()) || '{}'); } catch { return json(400, { error: 'Bad request.' }); }

  if (body.op === 'run') {
    const outbox = await flush({ limit: 200, deadline: Date.now() + 60_000 });
    const result = { ...(await runMirror({ kind: 'manual', deadline: Date.now() + 210_000 })), outbox };
    await audit(session, 'core.mirror', result.runId, result.counts);
    return json(200, result);
  }
  if (body.op === 'webhooks') {
    if (!process.env.SITE_URL) return json(503, { error: 'SITE_URL isn’t set, so ClickUp has nowhere to send changes.' });
    const result = await registerWebhooks({ endpoint: hookEndpoint() });
    await audit(session, 'core.webhooks', null, { hooks: result.hooks });
    return json(200, result);
  }
  return json(400, { error: 'Unknown request.' });
});
