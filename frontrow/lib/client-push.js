import { select, insert, patch, remove, clean } from './core.js';
import { pushFor, publicKey } from './web-push.js';
import { companyPeople } from './notify.js';

/* Push notifications for clients, in their portal (MK, Dec 23: "Push
 * notifications should also be for the client front row users as well").
 * Shared by Frontrow and Frontrow Manager (copied; a test keeps the copies
 * identical): the portal turns devices on and shows them; MKC Core tells
 * clients when something is published, answered or added.
 *
 *   clientPush                    subscribe, unsubscribe, devices, save, nextFor, release (lib/web-push.js)
 *   tellClients(ids, note)        one notification to these contacts, best effort
 *   tellCompany(company, note)    to everyone at a client who turned notifications on
 *   withDevices(ids)              which of these contacts have a device on
 *   portalUrl(org, host, path)    where a tap lands, on the address the device uses */

const DB = { select, insert, patch, remove };
export const CLIENT_KINDS = {
  updates: 'New updates, tasks and guides',
  replies: 'Replies from your team',
  portfolio: 'New work in your portfolio',
  test: 'Tests'
};
export const clientPush = pushFor({
  schema: 'frontrow', owner: 'contact_id', kinds: CLIENT_KINDS, extra: ['organization_id'],
  hidden: { updates: 'Something new from your team', replies: 'Your team replied', portfolio: 'New work in your portfolio' },
  prefs: { schema: 'frontrow', table: 'notification_prefs', col: 'push' },
  // A client with no device on has nothing to be told here: updates also come by email, as they chose.
  devicesOnly: true
});
export { publicKey };

/** note: { kind: updates | replies | portfolio, title, body, path: '#/u/…', organizationId } */
export async function tellClients(contactIds, { kind, title, body = '', path = '#/', organizationId = null }, opts = {}) {
  return clientPush.notify(contactIds, { kind, title: clean(title, 120), body, url: path, organization_id: organizationId }, { db: DB, ...opts });
}

/** Everyone at a client with a device on. quietly: hours to leave between two of the same kind (portfolio pieces go up one by one). */
export async function tellCompany(company, note, { quietly = 0, now = Date.now(), ...opts } = {}) {
  const db = opts.db || DB;
  try {
    let ids = (await companyPeople(company.id, db)).map((p) => p.id);
    if (quietly && ids.length) {
      const lately = await db.select('frontrow', 'notifications', `select=contact_id&kind=eq.${note.kind}&contact_id=in.(${ids.join(',')})&created_at=gte.${encodeURIComponent(new Date(now - quietly * 3600_000).toISOString())}`) || [];
      ids = ids.filter((id) => !lately.some((r) => r.contact_id === id));
    }
    return await tellClients(ids, { organizationId: company.organization_id, ...note }, { ...opts, now });
  } catch (e) { console.error('tellCompany failed', e && e.message); return { told: 0, pushed: 0, failed: 0, held: 0 }; }
}

export async function withDevices(ids, db = DB) {
  if (!ids.length) return new Set();
  return new Set((await db.select('frontrow', 'push_subscriptions', `select=contact_id&contact_id=in.(${ids.join(',')})`) || []).map((r) => r.contact_id));
}

/** A portal page's address, from the root: /<organization>#/…, or /#/… on an organization's own domain. */
export function portalUrl(org, host, path) {
  const hash = /^#\//.test(path || '') ? path : '#/';
  const own = org && org.custom_domain && String(host || '').toLowerCase().replace(/:\d+$/, '') === String(org.custom_domain).toLowerCase();
  return `${org && !own ? `/${org.slug}` : '/'}${hash}`;
}
