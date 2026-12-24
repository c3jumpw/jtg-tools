import { timingSafeEqual, createHash } from 'node:crypto';
import { select, insert, patch, json, clean, cleanBlock, UUID_RE } from './core.js';
import { keyMatches } from './api-keys.js';
import { TOOL } from './auth.js';
import { intakeActivity } from './crm-intake.js';
import { ACTIONS, catalog, describe, findBrand, tagName } from './forms-catalog.js';
import { runSysteme, allSystemeAccounts, accountForBrand } from './systeme.js';

/* MKC Core — the doors the JTG sites and the booking system use, moved from
 * the MKC CRM's server (jtg-tools-mkc-crm: api/team-directory.ts,
 * api/lead-activity.ts, api/booking-created.ts) so that project can close
 * after the cut-over (MK, Dec 15, 2026). Same requests, same answers, so a
 * caller only changes its address (and, if it likes, its secret).
 *
 *   teamDirectory(query)               the roster for booking pages, from MKC Core's Team
 *   setBookingLinks(personId, body)    a rep's booking links, written back on their profile
 *   leadActivity(body)                 a form action: the CRM part (lib/crm-intake.js) and Systeme.io
 *   bookingCreated(body)               a booking: the same, plus the rep's follow-up task
 *
 * Who may call: X-Form-Secret (or "Authorization: Bearer") equal to FORM_SECRET
 * or INTAKE_SECRET (the CRM's secrets, pasted into MKC Core's settings), or a
 * live MKC Core key made for 'forms' in Admin Console → MKC Core → Connections.
 * Errors are always a flat { error: "…" }, which the callers show as is. */

const DB = { select, insert, patch };
/** Which Systeme.io sub-account a brand's contacts go to, with the ones added on Set Up. */
const systemeFor = async (brand, db) => { const all = await allSystemeAccounts(db); return { account: accountForBrand(brand, all), all }; };
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-form-secret, authorization',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS'
};
export function answer(status, body) {
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
const fail = (status, error) => answer(status, { error: String(error) });

const same = (a, b) => {
  const x = createHash('sha256').update(String(a)).digest();
  const y = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(x, y) && String(a).length === String(b).length;
};

/** Whether the caller holds a forms secret or key. Fails closed: nothing set means nobody gets in. */
export async function formsAllowed(request, env = process.env, db = DB) {
  const given = String(request.headers.get('x-form-secret') || '').trim() || (/^Bearer\s+(\S+)$/.exec(String(request.headers.get('authorization') || '').trim()) || [])[1] || '';
  if (!given) return false;
  const secrets = [env.FORM_SECRET, env.INTAKE_SECRET].map((s) => String(s || '').trim()).filter(Boolean);
  if (secrets.some((s) => same(given, s))) return true;
  return keyMatches(given, 'forms', db);
}

/* ---------- the team list for booking pages ---------- */

const ACCESS = { super_admin: 'Super Admin', manager: 'Admin' };
const STATUS = { active: 'active', on_leave: 'on leave', former: 'former' };

/** The roster, as the CRM's /api/team-directory answered: only what a booking page needs, never HR details. */
export async function teamDirectory({ includeInactive = false } = {}, db = DB) {
  const people = await db.select('core', 'people', `select=id,full_name,email,active,tool_access!inner(role,tool)&tool_access.tool=eq.${TOOL}&order=full_name.asc`) || [];
  const ids = people.map((p) => p.id);
  const profiles = ids.length ? await db.select('core', 'person_profiles', `select=person_id,known_as,position,status,quo_line,main_org_id,intro_call_link,discovery_call_link,walkthrough_call_link&person_id=in.(${ids.join(',')})`) || [] : [];
  const orgs = await db.select('frontrow', 'organizations', 'select=id,clickup_label,name') || [];
  const byId = new Map(profiles.map((p) => [p.person_id, p]));
  const org = new Map(orgs.map((o) => [o.id, o.clickup_label || o.name]));
  const members = people.map((p) => {
    const pr = byId.get(p.id) || {};
    const parts = String(p.full_name || '').trim().split(/\s+/);
    const links = { intro: pr.intro_call_link || '', discovery: pr.discovery_call_link || '', walkthrough: pr.walkthrough_call_link || '' };
    return {
      // MKC Core's own id for the person: send it back as repMkcId on a booking.
      clickupId: p.id, mkcId: p.id,
      status: p.active === false ? 'inactive' : STATUS[pr.status] || 'active',
      firstName: parts[0] || '', lastName: parts.slice(1).join(' '), fullName: p.full_name || p.email,
      knownAs: pr.known_as || '', title: pr.position || '', branch: pr.main_org_id ? org.get(pr.main_org_id) || '' : '',
      email: String(p.email || '').toLowerCase(), publicEmail: String(p.email || '').toLowerCase(),
      // The number to give out is the person's business (Quo) line, never a personal phone.
      publicPhone: pr.quo_line || '',
      accessLevel: ACCESS[((p.tool_access || [])[0] || {}).role] || 'Staff',
      bookable: Boolean(links.intro || links.discovery || links.walkthrough),
      bookingLinks: links
    };
  }).filter((m) => includeInactive || m.status === 'active');
  return { count: members.length, members };
}

// The only fields a booking page may write. Anything else is refused by name, not ignored.
const WRITABLE = { introCallLink: 'intro_call_link', discoveryCallLink: 'discovery_call_link', walkthroughLink: 'walkthrough_call_link' };

/** A rep's booking links, written back on their profile so Message's templates use the live booking page. */
export async function setBookingLinks(personId, body, db = DB) {
  const id = String(personId || '');
  if (!UUID_RE.test(id)) return fail(404, 'No team member with that id.');
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'Send a JSON object.');
  const keys = Object.keys(body);
  const unknown = keys.find((k) => !Object.hasOwn(WRITABLE, k));
  if (unknown) return fail(400, `"${clean(unknown, 60)}" can't be written here. Allowed: ${Object.keys(WRITABLE).join(', ')}.`);
  if (!keys.length) return fail(400, `Send at least one of: ${Object.keys(WRITABLE).join(', ')}.`);
  const [person] = await db.select('core', 'people', `select=id,full_name,tool_access!inner(tool)&tool_access.tool=eq.${TOOL}&id=eq.${id}`) || [];
  if (!person) return fail(404, 'No team member with that id.');
  const cols = {};
  for (const k of keys) {
    const v = body[k] === null ? '' : String(body[k]).trim();
    if (v && !/^https:\/\/[^\s<>"]{3,490}$/i.test(v)) return fail(400, `${k} must be an https:// address.`);
    cols[WRITABLE[k]] = v || null;
  }
  await db.insert('core', 'person_profiles', [{ person_id: id, ...cols, updated_at: new Date().toISOString() }], { onConflict: 'person_id' });
  try { await db.insert('core', 'audit_log', [{ actor_person_id: null, tool: 'core', action: 'team.booking_links', entity: 'person', entity_id: id, detail: { fields: keys, by: 'booking system' } }]); } catch (e) { console.error('audit failed', e && e.message); }
  return answer(200, { ok: true, clickupId: id, updated: keys });
}

/* ---------- form actions and bookings ---------- */

const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const dayText = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });

/** The CRM part, done in MKC Core: { ok, … } as the CRM answered, or { ok: false, error }. */
async function crmPart(payload, db) {
  try {
    const out = await intakeActivity(payload, db);
    if (out.status === 409) return { ok: false, error: 'The CRM lists still live in ClickUp, so MKC Core can’t take this yet. Keep using the CRM’s address until the cut-over.', code: 'clickup' };
    return out.body;
  } catch (e) {
    if (e instanceof Response) { const b = await e.json().catch(() => ({})); return { ok: false, error: b.error || 'MKC Core refused it.' }; }
    console.error('forms: crm part failed', e && e.message);
    return { ok: false, error: 'MKC Core couldn’t save it.' };
  }
}

/** POST /api/lead-activity: { ref, brand, action, person, details?, page? } */
export async function leadActivity(body, { env = process.env, fetchImpl = fetch, db = DB } = {}) {
  const action = ACTIONS[String((body && body.action) || '')];
  if (!action) return fail(400, `Unknown action "${clean(String((body && body.action) || ''), 60)}".`);
  const brand = findBrand(body.brand);
  if (!brand) return fail(400, `Unknown brand "${clean(String(body.brand || ''), 60)}".`);
  const ref = str(body.ref, 120);
  if (!ref) return fail(400, 'ref is required (it is what makes retries safe).');
  const pin = body.person || {};
  const person = {
    email: str(pin.email, 200).toLowerCase(), phone: str(pin.phone, 40), firstName: str(pin.firstName, 80), lastName: str(pin.lastName, 80),
    company: str(pin.company, 160), title: str(pin.title, 120), website: str(pin.website, 300), location: str(pin.location, 120)
  };
  if (!person.firstName && !person.lastName && pin.name) {
    const parts = str(pin.name, 160).split(/\s+/);
    person.firstName = parts.shift() || '';
    person.lastName = parts.join(' ');
  }
  if (!person.email && !person.phone) return fail(400, 'person.email or person.phone is required.');
  if (person.email && !EMAIL_RE.test(person.email)) return fail(400, 'person.email is not a valid email address.');
  const page = str(body.page, 300);
  const details = (Array.isArray(body.details) ? body.details : []).slice(0, 25).map((d) => [str(d && d[0], 60), str(d && d[1], 1500)]).filter(([k, v]) => k && v);

  const when = new Date();
  const tag = tagName(brand, action);
  const description = describe(brand, action);
  const date = dayText(when);
  const lines = [
    `[ACTIVITY: ${tag}]`, description,
    person.company && !details.some(([k]) => /company|business/i.test(k)) ? `Company: ${person.company}` : '',
    ...details.map(([k, v]) => `${k}: ${v}`),
    page ? `Page: ${page}` : '', `Systeme.io tag: ${tag}`
  ].filter(Boolean);
  // The CRM first: spam it keeps out doesn't go on a mailing list either.
  const crm = await crmPart({
      op: 'activity', ref, person, comment: lines.join('\n'), lead_note: `First came in through ${tag} on ${date}.`,
      ctx: { branch: brand.branch, sub_branch: brand.subBranch || '', contact_type: action.contactType, lead_source: action.leadSource, notes: `${brand.name} · ${action.label} on ${date}${page ? ` via ${page}` : ''}`, optin: `${tag} (${date})`, when: when.toISOString() }
    }, db);
  if (crm.spam) {
    const { spam, ...said } = crm;
    return answer(200, { ok: true, tag, crm: said, systeme: { ok: true, skipped: true } });
  }
  const systeme = await runSysteme({ person, tag, lastAction: `${tag} (${date}): ${description}` }, { env, fetchImpl, ...(await systemeFor(brand, db)) });
  return answer(crm.ok || systeme.ok ? 200 : 502, { ok: Boolean(crm.ok && systeme.ok), tag, crm, systeme });
}

/** POST /api/booking-created: { bookingId, attendee, meeting, repName?, repMkcId?, brand?, bookingSource? } */
export async function bookingCreated(body, { env = process.env, fetchImpl = fetch, db = DB } = {}) {
  const a = (body && body.attendee) || {};
  const m = (body && body.meeting) || {};
  const bookingId = str(body && body.bookingId, 120);
  const email = str(a.email, 200).toLowerCase();
  const phone = str(a.phone, 40);
  if (!email && !phone) return fail(400, 'attendee.email or attendee.phone is required.');
  if (email && !EMAIL_RE.test(email)) return fail(400, `attendee.email "${clean(email, 120)}" is not a valid email address.`);
  if (!bookingId) return fail(400, 'bookingId is required (it is what makes retries idempotent).');
  const firstName = str(a.firstName, 80), lastName = str(a.lastName, 80), company = str(a.company, 160);
  const fullName = [firstName, lastName].filter(Boolean).join(' ') || email || phone || 'Unknown';

  // The rep, by MKC Core's id from the team list; otherwise by the name the page sent.
  let rep = null;
  const repId = str(body.repMkcId, 80);
  if (UUID_RE.test(repId)) {
    const [p] = await db.select('core', 'people', `select=id,full_name,email&id=eq.${repId}`) || [];
    if (p) rep = { id: p.id, name: p.full_name || p.email, email: p.email };
  }
  const repName = (rep && rep.name) || str(body.repName, 120) || 'a team member';

  const brand = findBrand(body.brand || 'F5') || findBrand('F5');
  const booked = ACTIONS.booked_call;
  const tag = tagName(brand, booked);
  const now = new Date();
  const date = dayText(now);
  const when = m.startTime ? str(String(m.startTime), 80) : 'an unspecified time';
  const topic = str(m.topic, 120) || 'Booking';
  const lines = [
    `[BOOKING: ${topic} with ${repName} on ${when}]`,
    m.endTime ? `Ends: ${str(String(m.endTime), 80)}` : '', m.mode ? `Mode: ${str(m.mode, 60)}` : '',
    m.locationText ? `Location: ${str(m.locationText, 300)}` : '', m.meetingUrl ? `Link: ${str(m.meetingUrl, 500)}` : '',
    company ? `Company: ${company}` : '', m.notes ? `Notes: ${cleanBlock(String(m.notes), 2000).replace(/\s*\n\s*/g, ' ')}` : '',
    body.bookingSource ? `Source: ${str(body.bookingSource, 120)}` : ''
  ].filter(Boolean);
  const r = await crmPart({
    op: 'activity', kind: 'booking', ref: bookingId,
    person: { email, phone, firstName, lastName, company },
    comment: lines.join('\n'), lead_note: company ? `Company: ${company}` : '',
    ctx: { branch: brand.branch, sub_branch: brand.subBranch || '', contact_type: booked.contactType, lead_source: booked.leadSource, notes: `${brand.name} · ${booked.label} on ${date} (${topic} with ${repName})`, optin: `${tag} (${date})`, when: now.toISOString() },
    rep_task: { name: `Booking: ${topic} — ${fullName}`, start: m.startTime ? String(m.startTime) : '', rep_name: repName, rep_person: rep }
  }, db);
  if (!r.ok) return fail(r.code === 'clickup' ? 503 : 502, r.error);
  if (r.replay) return answer(200, { action: r.action, entryId: r.entryId, entryType: r.entryType, entryName: r.entryName });
  const systeme = await runSysteme({ person: { email, firstName, lastName, phone, company }, tag, lastAction: `${tag} (${date}): ${describe(brand, booked)} ${topic} on ${when}.` }, { env, fetchImpl, ...(await systemeFor(brand, db)) });
  const warnings = [...(r.warnings || [])];
  if (r.fields && r.fields.failed && r.fields.failed.length) warnings.push(`these CRM fields could not be set: ${r.fields.failed.join(', ')}`);
  if (!systeme.ok) warnings.push(`Systeme.io was not updated (${systeme.error})`);
  return answer(200, {
    action: r.action, entryId: r.entryId, entryType: r.entryType, entryName: r.entryName, ...(r.taskId ? { taskId: r.taskId } : {}),
    tag, fields: r.fields, systeme, via: 'mkc-core', ...(warnings.length ? { warning: `Entry ${r.action}, but ${warnings.join('; ')}.` } : {})
  });
}

export { catalog };
