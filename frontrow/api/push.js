import { json, readJson, originAllowed, rateLimited, route } from '../lib/core.js';
import { requireClient } from '../lib/client-auth.js';
import { orgsByIds, activeCompaniesFor, safeBranding } from '../lib/directory.js';
import { clientPush, publicKey, portalUrl } from '../lib/client-push.js';
import { auditClient } from '../lib/audit.js';

/* Push notifications for clients (lib/client-push.js, lib/web-push.js): each
 * person's devices and what they want to hear about.
 *
 *   GET  ?op=key                       the public key a browser subscribes with
 *   GET  (no op)                       your devices and choices
 *   POST { op: 'next', endpoint }      what a woken device shows (sw.js asks this)
 *   POST { op: 'subscribe', subscription, label, replaces? }   this device on
 *   POST { op: 'unsubscribe', endpoint | id }       a device off
 *   POST { op: 'choices', notify?: { updates, replies, portfolio }, quiet?, details? }
 *   POST { op: 'test' }                a test notification to all your devices */

/** The organizations by id, with the client's own first one for anything that names none. */
async function orgsFor(client, ids) {
  const companies = await activeCompaniesFor(client.contactId);
  const orgs = await orgsByIds([...new Set([...ids.filter(Boolean), ...companies.map((c) => c.organizationId)])]);
  return { byId: new Map(orgs.map((o) => [o.id, o])), first: orgs.find((o) => o.id === (companies[0] || {}).organizationId) || null };
}

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const client = await requireClient(request);
  const me = client.contactId;
  if (request.method === 'GET') {
    if (new URL(request.url).searchParams.get('op') === 'key') return json(200, { publicKey: await publicKey() });
    return json(200, await clientPush.devices(me));
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 4000);
  if (error) return error;

  if (body.op === 'next') {
    const { notifications } = await clientPush.nextFor(me, String(body.endpoint || '').slice(0, 1000));
    const { byId, first } = await orgsFor(client, notifications.map((n) => n.organization_id));
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
    return json(200, {
      home: portalUrl(first, host, '#/'),
      notifications: notifications.map((n) => {
        const org = byId.get(n.organization_id) || first;
        const icon = org ? safeBranding(org.branding || {}).icon : '';
        return { id: n.id, title: n.title, body: n.body, url: portalUrl(org, host, n.url), icon: `${icon || '/assets/brand'}/icon-192.png` };
      })
    });
  }
  if (body.op === 'subscribe') {
    const r = await clientPush.subscribe(me, body);
    await auditClient(client, 'client.push_on', me, {});
    return json(200, r);
  }
  if (body.op === 'unsubscribe') return json(200, await clientPush.unsubscribe(me, body));
  if (body.op === 'choices') return json(200, await clientPush.save(me, body));
  if (body.op === 'test') {
    if (rateLimited(`fr-push-test:${me}`, 10, 60 * 60_000)) return json(429, { error: 'That’s a lot of tests in an hour. Please wait a little.' });
    const { first } = await orgsFor(client, []);
    return json(200, await clientPush.notify([me], { kind: 'test', title: 'It works', body: `This is how your ${first ? `${first.name} ` : ''}team will let you know.`, url: '#/settings', organization_id: first ? first.id : null }));
  }
  return json(400, { error: 'Unknown action.' });
});
