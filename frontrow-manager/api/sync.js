import { timingSafeEqual } from 'node:crypto';
import { select, json, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { requirePower } from '../lib/access.js';
import { audit } from '../lib/pipeline.js';
import { runSync, importRecord } from '../lib/sync.js';
import { clickupAvailable } from '../lib/clickup.js';
import { describeContacts } from '../lib/invites.js';
import { runMirror, registerWebhooks, hookEndpoint } from '../lib/mirror.js';
import { flush } from '../lib/outbox.js';
import { isCoreRecord } from '../lib/list-home.js';

/* Keeping the client portals in step with the CRM (lib/sync.js).
 *
 *   GET                       recent runs, and whether any CRM list still lives in ClickUp
 *   POST                      full sync now (managers and super admins)
 *   POST { clickupId }        bring in one contact or account by its record's id
 *                             (the CRM's "Add to Frontrow" button lands here)
 *   GET  with Authorization: Bearer $CRON_SECRET   nightly full sync, then,
 *                             while ClickUp is connected, MKC Core's nightly
 *                             copy of what still lives there (lib/mirror.js)
 */

export default route(async (request) => {
  const auth = Buffer.from(request.headers.get('authorization') || '');
  const cron = process.env.CRON_SECRET;
  const expected = Buffer.from(`Bearer ${cron || ''}`);
  if (request.method === 'GET' && cron && auth.length === expected.length && timingSafeEqual(auth, expected)) {
    const started = Date.now();
    const frontrow = await runSync({});
    if (!clickupAvailable()) return json(200, { ...frontrow, core: null });
    // Then MKC Core's nightly pass, in the time this function has left. Its
    // own failure is recorded in core.mirror_runs and never undoes the sync.
    let core = null;
    // Sales changes saved in MKC Core that ClickUp hasn't had yet go first (lib/outbox.js).
    let outbox = null;
    try { outbox = await flush({ limit: 200, deadline: started + 120_000 }); }
    catch (e) { console.error('MKC Core outbox failed', e && e.message); }
    try {
      core = await runMirror({ kind: 'full', deadline: started + 250_000 });
      core.outbox = outbox;
    } catch (e) {
      console.error('MKC Core nightly pass failed', e && e.message);
      core = { status: 'failed' };
    }
    // And that ClickUp still sends changes as they happen (replaces a failing webhook).
    if (hookEndpoint()) {
      try { core.webhooks = (await registerWebhooks({ endpoint: hookEndpoint() })).hooks.map((x) => x.status); }
      catch (e) { console.error('MKC Core webhook check failed', e && e.message); }
    }
    return json(200, { ...frontrow, core });
  }

  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);

  if (request.method === 'GET') {
    const runs = await select('frontrow', 'sync_runs', 'select=id,started_at,finished_at,status,counts,error&order=started_at.desc&limit=5') || [];
    return json(200, { connected: true, runs });
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });

  const text = await request.text();
  let body = {};
  try { body = text ? JSON.parse(text) : {}; } catch { return json(400, { error: 'Bad request.' }); }

  if (body.clickupId) {
    requirePower(session, 'edit', 'Your role can’t add people to Frontrow.');
    const id = String(body.clickupId).trim();
    if (!/^[a-z0-9]{4,20}$/i.test(id) && !isCoreRecord(id)) return json(400, { error: 'That doesn’t look like a contact or an account.' });
    let result;
    try {
      result = await importRecord(id);
    } catch (e) {
      // Our own "not a contact or account" error carries a readable message;
      // ClickUp's raw errors don't, so they get a plain one.
      if (e.status === 400 && !String(e.message).startsWith('ClickUp ')) return json(400, { error: e.message });
      if (e.status === 404 || e.status === 400 || e.status === 401) return json(404, { error: 'That contact or account wasn’t found.' });
      if (e.status === 429) return json(503, { error: 'Busy just now. Try again in a minute.' });
      throw e;
    }
    await audit(session, 'sync.import', id, { kind: result.kind, contacts: result.contactIds.length, companies: result.companyIds.length });
    return json(200, { ...result, contacts: await describeContacts(result.contactIds) });
  }

  requirePower(session, 'manageClients', 'Only managers can update every portal.');
  let result;
  try { result = await runSync({ startedBy: session.personId || null }); } catch (e) {
    // No copy of the CRM's lists here, and no way to read them.
    if (e.code === 'clickup_off') return json(503, { error: 'The CRM’s accounts and contacts aren’t in MKC Core yet.', code: 'clickup_off' });
    throw e;
  }
  await audit(session, 'sync.run', result.runId, result.counts);
  return json(200, result);
});
