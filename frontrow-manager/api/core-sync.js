import { cutoverReport } from '../lib/cutover.js';
import { timingSafeEqual } from 'node:crypto';
import { select, json, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { requirePower } from '../lib/access.js';
import { audit } from '../lib/pipeline.js';
import { clickupAvailable } from '../lib/clickup.js';
import { runMirror, registerWebhooks, getState, hookEndpoint } from '../lib/mirror.js';
import { flush, queueSummary, refusedList, retryRefused, dropRefused } from '../lib/outbox.js';
import { listsReport, leaveList, leaveCrm, rejoinList, straysOf, resolveStray } from '../lib/leave-clickup.js';
import { syncPortals } from '../lib/sync.js';
import { keysList, createKey, revokeKey } from '../lib/api-keys.js';

/* MKC Core: the copy of ClickUp work (lib/mirror.js). Super admins only.
 *
 *   GET                          recent runs, the copied lists with their task
 *                                counts, the webhooks (never their secrets) and
 *                                the Sales changes waiting for ClickUp
 *   GET  ?view=strays&list=<id>  a list's ClickUp edits since it moved to MKC Core
 *   POST { op: 'run' }           send waiting Sales changes, then a full pass now
 *   POST { op: 'webhooks' }      make sure ClickUp sends changes here
 *   POST { op: 'leave', list }   move a list off ClickUp: it lives in MKC Core (sql/015)
 *   POST { op: 'leave_crm' }     the CRM's lists, all of them, in one press
 *   POST { op: 'rejoin', list }  move it back: its kept changes go to ClickUp
 *   POST { op: 'stray', id, action: 'bring' | 'dismiss' }   one ClickUp edit
 *   POST { op: 'key_create', purpose }   a key another MKC service uses (shown once, sql/017)
 *   POST { op: 'key_revoke', purpose }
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
    const url = new URL(request.url);
    if (url.searchParams.get('view') === 'strays') return json(200, await straysOf({ list: url.searchParams.get('list') }));
    const [runs, report, hooks, seen, outbox, keys, refused] = await Promise.all([
      select('core', 'mirror_runs', 'select=id,kind,started_at,finished_at,status,counts,error&order=started_at.desc&limit=5'),
      listsReport(),
      getState('webhooks'),
      getState('webhook_seen'),
      queueSummary(),
      keysList(),
      refusedList()
    ]);
    return json(200, {
      connected: clickupAvailable(),
      runs: runs || [],
      // Each copied list, where it lives (ClickUp or MKC Core) and whether it can move.
      homes_ready: report.ready,
      // Keys other MKC services use to call MKC Core (lib/api-keys.js): hints and dates, never the key.
      keys,
      lists: report.lists.map((l) => ({ ...l, tasks: l.records })),
      webhooks: { endpoint: hooks.endpoint || null, checked_at: hooks.checked_at || null, hooks: (hooks.hooks || []).map((h) => ({ scope: h.name, id: h.id })) },
      lastEvent: seen.at || null,
      // Sales changes saved in Core that ClickUp hasn't had yet, and ones it refused.
      outbox,
      // Each change ClickUp refused, with its record, to send again or drop.
      refused,
      // Whether the office's door is set up (never the key itself).
      officeDoor: String(process.env.OFFICE_CORE_KEY || '').length >= 32,
      // The CRM cut-over, step by step (lib/cutover.js): only whether things are set, never a secret.
      cutover: await cutoverReport({ keys: keys.keys || [], lists: report.lists })
    });
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });

  let body = {};
  try { body = JSON.parse((await request.text()) || '{}'); } catch { return json(400, { error: 'Bad request.' }); }

  // Where a list lives: these work without ClickUp (bringing an edit in checks for it itself).
  if (body.op === 'leave') return json(200, await leaveList(session, body));
  if (body.op === 'leave_crm') {
    const r = await leaveCrm(session);
    await syncPortals();
    return json(200, r);
  }
  if (body.op === 'rejoin') return json(200, await rejoinList(session, body));
  if (body.op === 'stray') return json(200, await resolveStray(session, body));
  if (body.op === 'key_create') return json(200, await createKey(session, body));
  if (body.op === 'key_revoke') return json(200, await revokeKey(session, body));
  // A refused Sales change: drop it (ClickUp's version stands), or send it again (needs ClickUp, checked in flush).
  if (body.op === 'refused_drop') {
    try {
      const e = await dropRefused(body.id);
      await audit(session, 'core.outbox_drop', e.id, { task: e.task_id, change: e.change, payload: e.payload, error: e.last_error });
      return json(200, { done: true });
    } catch (e) { if (e.status) return json(e.status, { error: e.message }); throw e; }
  }

  if (!clickupAvailable()) return json(503, { error: 'ClickUp isn’t connected yet. Add CLICKUP_API_TOKEN in Vercel, then redeploy.', code: 'clickup_off' });

  if (body.op === 'refused_retry') {
    try {
      const r = await retryRefused(body.id);
      await audit(session, 'core.outbox_retry', r.entry.id, { task: r.entry.task_id, change: r.entry.change, state: r.state });
      return json(200, { done: true, state: r.state, error: r.error });
    } catch (e) { if (e.status) return json(e.status, { error: e.message }); throw e; }
  }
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
