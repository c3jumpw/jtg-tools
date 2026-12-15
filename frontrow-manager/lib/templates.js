import { select, insert, json, clean, UUID_RE, rateLimited } from './core.js';
import { can, visibleCompanyIds } from './access.js';
import { audit } from './pipeline.js';
import { ORG_FIELDS, portalBase } from './directory.js';
import { inviteEmail, inviteText, sendEmail } from './mail.js';

/* MKC Core — Templates (Templates & Prompts, MK Dec 15, 2026): ready-made
 * messages the team sends often, to copy or to send from here.
 *
 * The first is the client portal invite: one per organization the person
 * works in, with that organization's sign-in link.
 *
 *   templatesFor(session)   the templates this person can use, with their text
 *   sendTemplate(session, { template, org, to, name })   emails one (account managers and up)
 *
 * Only the fixed template is sent, to one typed address at a time: the
 * message can't be changed from the browser, so this can't be used to send
 * anything else. 20 an hour per person. Audited (frontrow: template.send).
 * A phone number is handled in the browser, which opens the person's own
 * messaging app with the text ready: MKC Core has no texting service here. */

const DB = { select, insert };
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
const senderName = (session) => (session.fullName && !session.fullName.includes('@') ? session.fullName : '');

/** The organizations this person works in (all of them for managers and super admins), active ones. */
async function myOrgs(session, db) {
  const orgs = (await db.select('frontrow', 'organizations', `select=${ORG_FIELDS}&order=name.asc`) || []).filter((o) => o.active !== false);
  const visible = await visibleCompanyIds(session, db);
  if (visible === null) return orgs;
  if (!visible.length) return [];
  const companies = await db.select('frontrow', 'companies', `select=organization_id&id=in.(${visible.join(',')})`) || [];
  const mine = new Set(companies.map((c) => c.organization_id));
  return orgs.filter((o) => mine.has(o.id));
}

export async function templatesFor(session, db = DB) {
  const orgs = await myOrgs(session, db);
  const sender = senderName(session);
  return {
    can_send: can(session.role, 'edit'),
    templates: orgs.map((o) => ({
      id: 'portal-invite', org: { id: o.id, name: o.name }, title: `Invite to the ${o.name} Client Portal`,
      what: 'The organization’s sign-in page, with how to get in. Copy it, or send it to an email or phone.',
      link: portalBase(o), text: inviteText({ org: o, portalUrl: portalBase(o), sender })
    }))
  };
}

export async function sendTemplate(session, body, db = DB, env = process.env, fetchImpl = fetch) {
  if (!can(session.role, 'edit')) throw json(403, { error: 'Your role can copy templates but not send them.' });
  if (body.template !== 'portal-invite') throw json(400, { error: 'Unknown template.' });
  if (!UUID_RE.test(String(body.org || ''))) throw json(400, { error: 'Choose an organization.' });
  const to = String(body.to || '').trim().toLowerCase();
  if (!EMAIL.test(to) || to.length > 200) throw json(400, { error: 'Type one email address, like name@example.com.' });
  const org = (await myOrgs(session, db)).find((o) => o.id === body.org);
  if (!org) throw json(404, { error: 'That organization isn’t one of yours.' });
  if (rateLimited(`template:${session.email}`, 20, 3600_000)) throw json(429, { error: 'That’s 20 in an hour. Try again later.' });
  const name = clean(body.name, 80);
  const mail = inviteEmail({ org, portalUrl: portalBase(org), name, sender: senderName(session) }, env);
  const failed = await sendEmail({ to, ...mail }, env, fetchImpl);
  if (failed) throw json(502, { error: `The email didn’t go: ${failed}` });
  await audit(session, 'template.send', org.id, { template: 'portal-invite', to, organization: org.name }, db);
  return { sent: true, to };
}
