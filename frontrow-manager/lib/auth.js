import { createHash } from 'node:crypto';
import { select, insert, json, emailFilter, sameEmail } from './core.js';
import { partsFor, nothing, checkAddress } from './parts.js';
import { PARTS, SWITCHES } from '../js/parts.js';

/* Staff sign-in for MKC Core.
 *
 * Same model as MKC Admin: server-issued magic links, an HTTP-only session
 * cookie, and the shared core.magic_links / core.sessions tables, so one MKC
 * team member has one identity across tools. Access is per tool: a person
 * may enter MKC Core only with a core.tool_access row for tool
 * 'portal'. Every callback checks its OWN tool's access before consuming a
 * link, so a link minted here cannot open MKC Admin for someone without
 * booking access, and vice versa.
 */

export const TOOL = 'frontrow';
// __Host- : Secure, Path=/ and no Domain, so a sibling subdomain can't plant or
// overwrite it.
export const COOKIE_NAME = '__Host-frontrow_mgr_sid';
export const SESSION_TTL_SEC = 30 * 24 * 60 * 60; // 30 days

export const ROLES = ['super_admin', 'manager', 'account_manager', 'supervisor'];

/* Preview as a role. A super admin can look at the Manager as a lower role
 * (Settings → Demo and testing). The choice sits in its own cookie and is
 * only honoured for a super admin, so it can only ever take powers away.
 * While previewing an assigned-only role, the demo client counts as
 * assigned (lib/access.js), so there is something to look at.
 * A set of access switches can go with it (js/parts.js): "manager~chat+crm"
 * is a manager with Chat and CRM on. Without one, every part is on. */
export const PREVIEW_COOKIE = '__Host-frontrow_mgr_preview';
export const PREVIEW_ROLES = ['manager', 'account_manager', 'supervisor'];

const PART_IDS = PARTS.map((p) => p.id);

/** parts: the ones switched on for the preview, or null for all of them. */
export function previewCookie(role, parts = null) {
  if (!PREVIEW_ROLES.includes(role)) return `${PREVIEW_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
  const on = Array.isArray(parts) ? `~${PART_IDS.filter((p) => parts.includes(p)).join('+')}` : '';
  return `${PREVIEW_COOKIE}=${role}${on}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${8 * 60 * 60}`;
}

/** What the preview cookie says: { role, on: null | [parts] }, or null. A part it doesn't know closes everything. */
function readPreview(request) {
  const [role, list] = String(readCookie(request, PREVIEW_COOKIE) || '').split('~');
  if (!PREVIEW_ROLES.includes(role)) return null;
  if (list === undefined) return { role, on: null };
  const on = list.split('+').filter(Boolean);
  return { role, on: on.every((p) => PART_IDS.includes(p)) ? on : [] };
}

export const hashToken = (raw) => createHash('sha256').update(raw).digest('hex');

export function readCookie(request, name) {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(/;\s*/)) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq) === name) {
      try { return decodeURIComponent(part.slice(eq + 1)); } catch { return null; }
    }
  }
  return null;
}

export function sessionCookie(token, { maxAge = SESSION_TTL_SEC, clear = false } = {}) {
  if (clear) return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

/* Bootstrap super-admins come from an env var so the very first sign-in works
 * before anyone has been granted access. PORTAL_ADMIN_EMAILS wins; if it is
 * unset, the MKC Admin list is used, so the same people start in charge. */
export function bootstrapEmails(env = process.env) {
  return (env.PORTAL_ADMIN_EMAILS || env.MKC_ADMIN_EMAILS || '')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}

export async function getAccessRole(email, db = { select }, env = process.env) {
  const em = (email || '').toLowerCase();
  if (!em) return null;
  if (bootstrapEmails(env).includes(em)) return 'super_admin';
  try {
    const rows = await db.select('core', 'people',
      `select=id,email,active,tool_access!inner(role,tool)&${emailFilter(em)}&tool_access.tool=eq.${TOOL}`);
    const person = (Array.isArray(rows) ? rows : []).find((p) => sameEmail(p.email, em));
    if (!person || person.active === false) return null;
    const role = ((person.tool_access || [])[0] || {}).role;
    return ROLES.includes(role) ? role : null;
  } catch (e) {
    console.error('frontrow role check failed', e.message);
    return null;
  }
}

/** Whether the Team Chat switch is on for this email (sql/051): its own row in
 *  core.tool_access, apart from the roles above. */
export async function hasChat(email, db = { select }) {
  const em = (email || '').toLowerCase();
  if (!em) return false;
  try {
    const rows = await db.select('core', 'people', `select=id,email,active,tool_access!inner(role,tool)&${emailFilter(em)}&tool_access.tool=eq.chat`);
    const person = (Array.isArray(rows) ? rows : []).find((p) => sameEmail(p.email, em));
    return Boolean(person && person.active !== false);
  } catch (e) {
    console.error('chat switch check failed', e.message);
    return false;
  }
}

/** May this email sign in: with a role, or with Team Chat alone. What each opens is checked again on every request. */
export async function maySignIn(email) {
  return Boolean(await getAccessRole(email)) || hasChat(email);
}

/** Returns { email, personId, role, fullName, realRole, previewing } or throws
 *  a JSON Response. `role` is the one every check uses: while a super admin
 *  previews, it is the previewed role and `realRole` is still super_admin.
 *  `parts` says which parts of MKC Core are switched on for them, and an
 *  address of a part that isn't is refused here (lib/parts.js). */
export async function requireSession(request) {
  const s = await openSession(request);
  const role = await getAccessRole(s.email);
  if (!role) throw json(403, { error: 'Your MKC Core access has been removed.' });
  const session = await sessionFor(request, s, role);
  checkAddress(session, request);
  return session;
}

/** Team Chat's own check, for api/chat.js alone. Someone with only the chat gets role null, which every other
 *  check in MKC Core refuses; someone with a role but no chat switch is refused here. */
export async function requireChat(request) {
  const s = await openSession(request);
  if (!(await hasChat(s.email))) throw json(403, { error: 'Team Chat isn’t switched on for you.', code: 'no_chat' });
  const session = await sessionFor(request, s, await getAccessRole(s.email));
  if (!session.personId) throw json(403, { error: 'Your profile isn’t set up yet. Sign out and back in.' });
  if (!session.chat) throw json(403, { error: 'Team Chat is off in this preview.', code: 'no_chat' });
  return session;
}

async function openSession(request) {
  const token = readCookie(request, COOKIE_NAME);
  if (!token) throw json(401, { error: 'Sign in required.' });
  const rows = await select('core', 'sessions',
    `select=email,person_id,expires_at&token_hash=eq.${hashToken(token)}`);
  const s = rows && rows[0];
  if (!s) throw json(401, { error: 'Session invalid or expired.' });
  if (new Date(s.expires_at).getTime() <= Date.now()) throw json(401, { error: 'Session expired.' });
  return s;
}

async function sessionFor(request, s, role) {
  let personId = s.person_id;
  let fullName = s.email;
  if (!personId) {
    const person = await ensurePerson(s.email);
    personId = person ? person.id : null;
  }
  if (personId) {
    const pr = await select('core', 'people', `select=full_name&id=eq.${personId}`);
    if (pr && pr[0] && pr[0].full_name) fullName = pr[0].full_name;
  }
  // chat: false only in a preview without it; whether their own switch is on is requireChat's to ask.
  const preview = role === 'super_admin' ? readPreview(request) : null;
  if (preview) {
    const on = (p) => preview.on === null || preview.on.includes(p);
    return { email: s.email, personId, role: preview.role, fullName, realRole: role, previewing: true, chat: on('chat'), parts: Object.fromEntries(SWITCHES.map((p) => [p, on(p)])) };
  }
  // Someone with the chat alone has no role, and nothing else opens for them.
  const parts = role ? await partsFor(personId, role) : nothing();
  return { email: s.email, personId, role, fullName, realRole: role, previewing: false, chat: true, parts };
}

/** Finds or creates the core.people row. Grants portal access only to bootstrap
 *  emails — everyone else must be added from the Team screen. */
export async function ensurePerson(email, fullNameGuess = '') {
  const em = email.toLowerCase();
  const found = await select('core', 'people', `select=id,full_name,email&${emailFilter(em)}`);
  let person = (found || []).find((p) => sameEmail(p.email, em));
  if (!person) {
    const created = await insert('core', 'people', { email: em, full_name: fullNameGuess || em.split('@')[0] });
    person = created && created[0];
  }
  if (person && bootstrapEmails().includes(em)) {
    try {
      await insert('core', 'tool_access', { person_id: person.id, tool: TOOL, role: 'super_admin' },
        { onConflict: 'person_id,tool' });
    } catch (e) { /* already granted */ }
  }
  return person;
}
