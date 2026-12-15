import { select, insert, json, clean, UUID_RE, rateLimited } from './core.js';
import { can } from './access.js';
import { orgIdsFor, quoLineFor, sendText, e164 } from './people.js';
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
 * Only the fixed template is sent, to one typed address or number at a time:
 * the message can't be changed from the browser, so this can't be used to
 * send anything else. 20 an hour per person. Audited (frontrow: template.send).
 * A phone number is texted through Quo from the sender's own Quo line (set in
 * Team). Without a line, the browser opens their own messages app instead. */

const DB = { select, insert };
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
const senderName = (session) => (session.fullName && !session.fullName.includes('@') ? session.fullName : '');

/** The active organizations this person is part of, main organization first (lib/people.js). */
async function myOrgs(session, db) {
  const orgs = (await db.select('frontrow', 'organizations', `select=${ORG_FIELDS}&order=name.asc`) || []).filter((o) => o.active !== false);
  const ids = await orgIdsFor(session, db);
  if (ids === null) return orgs;
  return ids.map((id) => orgs.find((o) => o.id === id)).filter(Boolean);
}

export async function templatesFor(session, db = DB) {
  const orgs = await myOrgs(session, db);
  const sender = senderName(session);
  const line = await quoLineFor(session.personId, db);
  return {
    can_send: can(session.role, 'edit'),
    // Texts go from the sender's own Quo line; without one the browser hands the text to their phone.
    can_text: Boolean(can(session.role, 'edit') && line && process.env.QUO_API_KEY),
    quo_line: line,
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
  const raw = String(body.to || '').trim();
  const to = raw.includes('@') ? raw.toLowerCase() : e164(raw);
  if (!to || (raw.includes('@') && (!EMAIL.test(to) || to.length > 200))) throw json(400, { error: 'Type one email address (name@example.com) or one phone number.' });
  const org = (await myOrgs(session, db)).find((o) => o.id === body.org);
  if (!org) throw json(404, { error: 'That organization isn’t one of yours.' });
  const name = clean(body.name, 80);
  if (!raw.includes('@')) {
    const from = await quoLineFor(session.personId, db);
    if (!from) throw json(400, { error: 'You don’t have a Quo line yet. A super admin sets it in Team; until then your phone’s messages app opens instead.' });
    if (rateLimited(`template:${session.email}`, 20, 3600_000)) throw json(429, { error: 'That’s 20 in an hour. Try again later.' });
    const text = inviteText({ org, portalUrl: portalBase(org), name, sender: senderName(session) });
    const failed = await sendText({ from, to, content: text }, env, fetchImpl);
    if (failed) throw json(502, { error: `The text didn’t go: ${failed}` });
    await audit(session, 'template.send', org.id, { template: 'portal-invite', to, channel: 'text', from, organization: org.name }, db);
    return { sent: true, to, channel: 'text' };
  }
  if (rateLimited(`template:${session.email}`, 20, 3600_000)) throw json(429, { error: 'That’s 20 in an hour. Try again later.' });
  const mail = inviteEmail({ org, portalUrl: portalBase(org), name, sender: senderName(session) }, env);
  const failed = await sendEmail({ to, ...mail }, env, fetchImpl);
  if (failed) throw json(502, { error: `The email didn’t go: ${failed}` });
  await audit(session, 'template.send', org.id, { template: 'portal-invite', to, channel: 'email', organization: org.name }, db);
  return { sent: true, to, channel: 'email' };
}
