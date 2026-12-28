import { select, insert, patch, remove, json, clean, readJson, originAllowed, EMAIL_RE, UUID_RE, route, emailFilter, sameEmail } from '../lib/core.js';
import { requireSession, bootstrapEmails, TOOL, ROLES } from '../lib/auth.js';
import { requirePower, can } from '../lib/access.js';
import { audit } from '../lib/pipeline.js';
import { switchChat } from '../lib/chat.js';
import { everything, opens, partsOf } from '../lib/parts.js';
import { setParts, startParts, dropParts, assistantsList } from '../lib/switches.js';
import { teamProfiles, personDetail, saveByAdmin, quoLines, listRequests, decideRequest } from '../lib/people.js';

/* MKC Core's team. Listing is open to anyone who assigns staff to clients
 * (they need the names, positions and phones); granting, changing and
 * removing access, and editing profiles (lib/people.js), is super-admin only.
 *
 *   GET                      the team, with each person's profile basics
 *   GET ?personId=           one person's whole profile (super admins, or the person)
 *   GET ?op=quo-lines        the Quo account's numbers, to choose someone's line
 *   GET ?op=requests         profile changes people asked for (super admins)
 *   POST {op:'decide', id, decision: approve|decline, note}   one of them decided
 *   POST {email, fullName, role, parts}   adds someone, with the parts of MKC Core switched on for them (none unless
 *                            chosen); role 'chat' is Team Chat and nothing else
 *   PATCH ?personId= {role}  their role
 *   PATCH ?personId= {chat}  their Team Chat switch, on or off (sql/051), yours included
 *   PATCH ?personId= {parts}  which parts of MKC Core they open, or an assistant works in (lib/switches.js, sql/055)
 *   PATCH ?personId= {op:'profile', …}  their profile, organizations and accounts
 * Bootstrap super admins come from an env var and are
 * shown as such — they can't be removed here because the next sign-in would
 * simply restore them. */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  const boot = bootstrapEmails();

  const url = new URL(request.url);
  if (request.method === 'GET' && url.searchParams.get('op') === 'quo-lines') {
    requirePower(session, 'manageTeam', 'Only super admins choose Quo lines.');
    return json(200, await quoLines());
  }
  if (request.method === 'GET' && url.searchParams.get('op') === 'requests') return json(200, await listRequests(session));
  if (request.method === 'GET' && url.searchParams.has('personId')) {
    return json(200, { person: await personDetail(session, url.searchParams.get('personId')) });
  }

  if (request.method === 'GET') {
    if (!can(session.role, 'manageClients') && !can(session.role, 'manageTeam')) {
      return json(403, { error: 'Your role cannot see the team list.' });
    }
    const rows = await select('core', 'people',
      `select=id,full_name,email,phone,active,tool_access!inner(role,tool)&tool_access.tool=eq.${TOOL}&order=full_name.asc`) || [];
    const profiles = await teamProfiles(rows.map((p) => p.id));
    const team = rows.map((p) => ({
      personId: p.id, fullName: p.full_name, email: p.email, phone: p.phone || '', active: p.active,
      role: ((p.tool_access || [])[0] || {}).role || null,
      bootstrap: boot.includes(String(p.email || '').toLowerCase()),
      ...profiles[p.id],
      // How many client accounts each person has is for people who open Clients.
      ...(opens(session, 'clients') ? {} : { accounts: 0 })
    }));
    // Team Chat's switch, for super admins: who has it, and who has it and nothing else.
    if (!can(session.role, 'manageTeam')) return json(200, { team });
    const chat = await select('core', 'people',
      `select=id,full_name,email,active,tool_access!inner(role,tool)&tool_access.tool=eq.chat&order=full_name.asc`) || [];
    const on = new Set(chat.map((p) => p.id));
    // Which parts of MKC Core each opens (sql/055), and each assistant.
    const switches = await partsOf(team.map((p) => p.personId));
    const top = (p) => p.bootstrap || p.role === 'super_admin';
    return json(200, {
      switches: switches.ready,
      assistants: await assistantsList(),
      team: team.map((p) => ({ ...p, chat: on.has(p.personId), parts: top(p) ? everything() : switches.of(p.personId) })),
      chatOnly: chat.filter((p) => !/@assistants\.mkc\.invalid$/i.test(p.email || '') && !team.some((t) => t.personId === p.id)).map((p) => ({ personId: p.id, fullName: p.full_name, email: p.email }))
    });
  }

  requirePower(session, 'manageTeam', 'Only super admins can change Frontrow Manager access.');

  if (request.method === 'POST' && url.searchParams.get('op') === 'decide') {
    const { body, error } = await readJson(request, 2000);
    if (error) return error;
    return json(200, await decideRequest(session, body));
  }
  if (request.method === 'POST') {
    const { body, error } = await readJson(request, 2000);
    if (error) return error;
    const start = body.parts;
    const email = clean(body.email, 200).toLowerCase();
    const fullName = clean(body.fullName, 120);
    if (!EMAIL_RE.test(email)) return json(400, { error: 'Enter a valid email address.' });
    if (!ROLES.includes(body.role) && body.role !== 'chat') return json(400, { error: 'Choose a role.' });
    const found = await select('core', 'people', `select=id,full_name,email&${emailFilter(email)}`);
    let person = (found || []).find((p) => sameEmail(p.email, email));
    if (!person) {
      person = (await insert('core', 'people', { email, full_name: fullName || email.split('@')[0] }))[0];
    }
    if (start !== undefined && (typeof start !== 'object' || start === null)) return json(400, { error: 'Choose what to switch on.' });
    if (body.role === 'chat') { await switchChat(session, person.id, true); return json(201, { personId: person.id, chatOnly: true }); }
    await insert('core', 'tool_access', { person_id: person.id, tool: TOOL, role: body.role }, { onConflict: 'person_id,tool' });
    await audit(session, 'team.grant', person.id, { email, role: body.role });
    // Closed by default: only what was chosen for them is on.
    const { chat, ...parts } = start || {};
    await startParts(session, person.id, Object.keys(parts).length ? parts : undefined);
    if (chat === true) await switchChat(session, person.id, true);
    return json(201, { personId: person.id });
  }

  const personId = url.searchParams.get('personId');
  if (!UUID_RE.test(String(personId || ''))) return json(400, { error: 'Choose a team member.' });

  if (request.method === 'PATCH') {
    const { body, error } = await readJson(request, 12000);
    if (error) return error;
    // Profiles can be edited for anyone, yourself included (not your own sign-in email).
    if (body.parts !== undefined) return json(200, await setParts(session, personId, body.parts));
    if (typeof body.chat === 'boolean') return json(200, { chat: await switchChat(session, personId, body.chat) });
    if (body.op === 'profile') return json(200, { person: await saveByAdmin(session, personId, body) });
    request.parsedBody = body;
  }

  if (personId === session.personId) {
    return json(400, { error: 'You can’t change your own access. Ask another super admin.' });
  }

  if (request.method === 'PATCH') {
    const body = request.parsedBody;
    if (!ROLES.includes(body.role)) return json(400, { error: 'Choose a role.' });
    const rows = await patch('core', 'tool_access', `person_id=eq.${personId}&tool=eq.${TOOL}`, { role: body.role });
    if (!rows || !rows[0]) return json(404, { error: 'That person does not have Frontrow Manager access.' });
    await audit(session, 'team.role', personId, { role: body.role });
    return json(200, { ok: true });
  }

  if (request.method === 'DELETE') {
    // Team Chat goes with it: someone removed must not keep reading the team's talk.
    await remove('core', 'tool_access', `person_id=eq.${personId}&tool=in.(${TOOL},chat)`);
    await dropParts(personId);
    await remove('frontrow', 'staff_company_assignments', `person_id=eq.${personId}`);
    await audit(session, 'team.revoke', personId, {});
    return json(200, { ok: true });
  }

  return json(405, { error: 'Method not allowed.' });
});
