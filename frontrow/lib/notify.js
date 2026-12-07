import { select, patch, UUID_RE } from './core.js';
import { sendEmail, updateEmail, staffEmail, undeliverable } from './mail.js';
import { comment, clickupAvailable } from './clickup.js';
import { orgsByIds, portalBase } from './directory.js';

/* Who hears about what, in one place. Shared by Frontrow and Frontrow
 * Manager (copied; a test keeps the copies identical).
 *
 *   emailClientsAboutUpdate  a published update, to the client's people who
 *                            chose an email for every update
 *   emailStaff               the team on a client (assigned staff and the
 *                            primary owner): replies, tasks done, reviews
 *   noteInClickUp            a line on the client's ClickUp records, so the
 *                            CRM timeline shows what happened in Frontrow
 *
 * Every function is best effort: a failed email or ClickUp note is logged
 * and counted, never thrown, so the action that caused it still succeeds. */

const DB = { select, patch };

export function managerUrl(env = process.env) {
  // Not SITE_URL: in the portal that would be the portal's own address.
  return (env.MANAGER_URL || 'https://frontrow-manager.mkcworkspace.com').replace(/\/$/, '');
}

/** The client's active people, with how they want to hear from us. */
export async function companyPeople(companyId, db = DB) {
  if (!UUID_RE.test(String(companyId || ''))) return [];
  const links = await db.select('frontrow', 'contact_companies', `select=contact_id&company_id=eq.${companyId}`) || [];
  const ids = [...new Set(links.map((l) => l.contact_id))];
  if (!ids.length) return [];
  const people = await db.select('frontrow', 'contacts', `select=id,email,full_name,active,clickup_contact_id&id=in.(${ids.join(',')})&active=eq.true`) || [];
  const prefs = await db.select('frontrow', 'notification_prefs', `select=contact_id,email_enabled,email_mode&contact_id=in.(${ids.join(',')})`) || [];
  return people.map((c) => {
    const pref = prefs.find((x) => x.contact_id === c.id);
    const mode = pref ? (pref.email_enabled === false ? 'off' : pref.email_mode || 'each') : 'each';
    return { id: c.id, email: c.email, name: c.full_name || '', clickupId: c.clickup_contact_id || null, emailMode: mode };
  });
}

/** The team on a client: assigned staff plus the primary owner, active only. */
export async function companyStaff(company, db = DB) {
  const rows = await db.select('frontrow', 'staff_company_assignments', `select=person_id&company_id=eq.${company.id}`) || [];
  const ids = new Set(rows.map((r) => r.person_id));
  if (company.primary_owner_person_id) ids.add(company.primary_owner_person_id);
  if (!ids.size) return [];
  const people = await db.select('core', 'people', `select=id,email,full_name,active&id=in.(${[...ids].join(',')})`) || [];
  return people.filter((p) => p.active !== false && p.email);
}

/** Emails a published update to the people who chose "every update". */
export async function emailClientsAboutUpdate({ update, company, message = '', sender = '' }, { db = DB, env = process.env, fetchImpl = fetch } = {}) {
  const out = { sent: 0, skipped: 0, failed: 0 };
  const [org] = await orgsByIds([company.organization_id], db);
  if (!org) return out;
  const portalUrl = portalBase(org, env);
  for (const person of await companyPeople(company.id, db)) {
    if (person.emailMode !== 'each' || undeliverable(person.email)) { out.skipped++; continue; }
    const mail = updateEmail({ org, companyName: company.name, update, message, sender, portalUrl }, env);
    const err = await sendEmail({ to: person.email, ...mail, key: `update-${update.id}-${person.id}` }, env, fetchImpl);
    if (err) { out.failed++; console.error('update email failed', update.id, err); } else out.sent++;
  }
  if (out.sent) {
    try { await db.patch('frontrow', 'updates', `id=eq.${update.id}`, { notified_at: new Date().toISOString(), notified_count: out.sent }); } catch (e) { console.error('notified_at', e.message); }
  }
  return out;
}

/** Emails the team on a client. Returns how many were sent. */
export async function emailStaff(company, { title, intro, lines, path = '' }, { db = DB, env = process.env, fetchImpl = fetch, exceptPersonId = null } = {}) {
  let sent = 0;
  const url = `${managerUrl(env)}/${path}`;
  for (const person of await companyStaff(company, db)) {
    if (person.id === exceptPersonId) continue;
    const mail = staffEmail({ title, intro, lines, url }, env);
    const err = await sendEmail({ to: person.email, ...mail, from: env.STAFF_FROM_EMAIL || env.FROM_EMAIL }, env, fetchImpl);
    if (err) console.error('staff email failed', company.id, err); else sent++;
  }
  return sent;
}

/** Adds a line to the client's ClickUp account (and the person's contact
 *  record, if given), tagged [FRONTROW] so the CRM shows it in the timeline. */
export async function noteInClickUp(company, text, { contactClickupId = null, env = process.env, fetchImpl = fetch } = {}) {
  if (!clickupAvailable(env)) return 0;
  let n = 0;
  for (const id of [company.clickup_account_id, contactClickupId].filter(Boolean)) {
    if (await comment(id, `[FRONTROW] ${text}`, { env, fetchImpl })) n++;
  }
  return n;
}
