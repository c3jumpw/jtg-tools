import { select, insert, patch, remove, json, clean, cleanBlock, EMAIL_RE, UUID_RE, emailFilter, sameEmail } from './core.js';
import { TOOL, bootstrapEmails } from './auth.js';
import { can, visibleCompanyIds } from './access.js';
import { audit } from './pipeline.js';

/* MKC Core — team profiles (MK, Dec 15, 2026).
 *
 * A person is core.people (name, sign-in email, work phone) plus
 * core.person_profiles (position, HR details, main organization, Quo line,
 * theme), the organizations they're part of (frontrow.staff_org_assignments)
 * and the client accounts they're assigned (frontrow.staff_company_assignments).
 *
 *   orgIdsFor(session)            the organizations someone is part of, main one first
 *   teamProfiles(personIds)       the basics shown on Team, for everyone who can see Team
 *   personDetail(session, id)     everything about one person: super admins, or the person
 *   saveByAdmin(session, id, b)   super admins edit any field (not their own email)
 *   saveOwn(session, b)           the few fields a person changes about themselves
 *
 * Who sees what: Team shows names, positions, main organizations and work
 * phones. Personal contact, birthday and emergency contact go only to super
 * admins and to the person; HR notes only to super admins. */

const DB = { select, insert, patch, remove };

export const THEMES = ['sky', 'midnight', 'sand'];
export const EMPLOYMENT = ['full_time', 'part_time', 'contractor', 'intern', 'volunteer'];
export const STATUSES = ['active', 'on_leave', 'former'];

const PROFILE_COLS = 'person_id,known_as,position,department,employment_type,status,start_date,end_date,reports_to,main_org_id,quo_line,personal_email,personal_phone,birthday,timezone,emergency_name,emergency_phone,emergency_relation,hr_notes,theme,updated_at,intro_call_link,discovery_call_link,walkthrough_call_link';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const BIRTHDAY = /^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
const TZ = /^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){0,2}$/;

/** A phone number as +E.164, or null. Ten digits are taken as US/Canada. */
export function e164(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const digits = s.replace(/\D/g, '');
  if (s.startsWith('+')) return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

async function profilesOf(ids, db) {
  if (!ids.length) return new Map();
  const rows = await db.select('core', 'person_profiles', `select=${PROFILE_COLS}&person_id=in.(${ids.join(',')})`) || [];
  return new Map(rows.map((r) => [r.person_id, r]));
}

async function orgRowsOf(ids, db) {
  if (!ids.length) return [];
  return await db.select('frontrow', 'staff_org_assignments', `select=person_id,organization_id&person_id=in.(${ids.join(',')})`) || [];
}

/** The organization ids this person is part of, main organization first. null: every organization
 *  (managers and super admins with none chosen). Otherwise the ones chosen for them in Team, plus
 *  the organizations of the client accounts they're assigned. */
export async function orgIdsFor(session, db = DB) {
  if (!session.personId) return can(session.role, 'seeAll') ? null : [];
  const chosen = (await orgRowsOf([session.personId], db)).map((r) => r.organization_id);
  const profile = (await profilesOf([session.personId], db)).get(session.personId);
  const main = profile && profile.main_org_id;
  let ids;
  if (can(session.role, 'seeAll')) {
    if (!chosen.length) return null;
    ids = chosen;
  } else {
    const visible = await visibleCompanyIds(session, db) || [];
    const companies = visible.length ? await db.select('frontrow', 'companies', `select=organization_id&id=in.(${visible.join(',')})`) || [] : [];
    ids = [...new Set([...chosen, ...companies.map((c) => c.organization_id)])];
  }
  if (main && ids.includes(main)) ids = [main, ...ids.filter((i) => i !== main)];
  return ids;
}

/** The basics Team shows for each person. */
export async function teamProfiles(ids, db = DB) {
  const profiles = await profilesOf(ids, db);
  const orgRows = await orgRowsOf(ids, db);
  const accounts = ids.length ? await db.select('frontrow', 'staff_company_assignments', `select=person_id,company_id&person_id=in.(${ids.join(',')})`) || [] : [];
  const out = {};
  for (const id of ids) {
    const p = profiles.get(id) || {};
    out[id] = {
      knownAs: p.known_as || '', position: p.position || '', department: p.department || '',
      status: p.status || 'active', mainOrgId: p.main_org_id || null,
      orgIds: orgRows.filter((r) => r.person_id === id).map((r) => r.organization_id),
      accounts: accounts.filter((r) => r.person_id === id).length
    };
  }
  return out;
}

/** Everything about one person. HR notes only for super admins. */
export async function personDetail(session, personId, db = DB) {
  const self = personId === session.personId;
  const admin = session.realRole === 'super_admin' && !session.previewing;
  if (!self && !admin) throw json(403, { error: 'Only super admins see other people’s profiles.' });
  if (!UUID_RE.test(String(personId || ''))) throw json(400, { error: 'Choose a team member.' });
  const people = await db.select('core', 'people', `select=id,full_name,email,phone,active&id=eq.${personId}`) || [];
  const person = people[0];
  if (!person) throw json(404, { error: 'Team member not found.' });
  const access = await db.select('core', 'tool_access', `select=role&person_id=eq.${personId}&tool=eq.${TOOL}`) || [];
  const p = (await profilesOf([personId], db)).get(personId) || {};
  const orgIds = (await orgRowsOf([personId], db)).map((r) => r.organization_id);
  const assigned = await db.select('frontrow', 'staff_company_assignments', `select=company_id,is_primary&person_id=eq.${personId}`) || [];
  const names = assigned.length ? await db.select('frontrow', 'companies', `select=id,name,organization_id&id=in.(${assigned.map((a) => a.company_id).join(',')})`) || [] : [];
  const orgNames = orgIds.length || p.main_org_id ? await db.select('frontrow', 'organizations', `select=id,name&id=in.(${[...new Set([...orgIds, p.main_org_id].filter(Boolean))].join(',')})`) || [] : [];
  let reportsTo = null;
  if (p.reports_to) {
    const r = await db.select('core', 'people', `select=id,full_name&id=eq.${p.reports_to}`) || [];
    if (r[0]) reportsTo = { id: r[0].id, name: r[0].full_name };
  }
  const bootstrap = bootstrapEmails().includes(String(person.email).toLowerCase());
  const out = {
    personId, fullName: person.full_name, email: person.email, phone: person.phone || '',
    role: bootstrap ? 'super_admin' : (access[0] || {}).role || null, bootstrap,
    knownAs: p.known_as || '', position: p.position || '', department: p.department || '',
    employmentType: p.employment_type || '', status: p.status || 'active',
    startDate: p.start_date || '', endDate: p.end_date || '', reportsTo,
    mainOrgId: p.main_org_id || null, orgIds,
    orgs: orgIds.map((id) => ({ id, name: (orgNames.find((o) => o.id === id) || {}).name || '' })),
    accounts: assigned.map((a) => {
      const c = names.find((n) => n.id === a.company_id) || {};
      return { companyId: a.company_id, name: c.name || '', orgId: c.organization_id || null, primary: Boolean(a.is_primary) };
    }).sort((x, y) => x.name.localeCompare(y.name)),
    quoLine: p.quo_line || '',
    personalEmail: p.personal_email || '', personalPhone: p.personal_phone || '',
    birthday: p.birthday || '', timezone: p.timezone || '',
    emergency: { name: p.emergency_name || '', phone: p.emergency_phone || '', relation: p.emergency_relation || '' },
    links: { intro: p.intro_call_link || '', discovery: p.discovery_call_link || '', walkthrough: p.walkthrough_call_link || '' },
    theme: p.theme || 'sky', updatedAt: p.updated_at || null
  };
  if (admin) out.hrNotes = p.hr_notes || '';
  return out;
}

/* ---- checking what was typed ---- */

function bad(message) { throw json(400, { error: message }); }
const opt = (v, max) => { const s = clean(v, max); return s || null; };

function checkPhone(v, label) {
  const s = clean(v, 30);
  if (!s) return null;
  if (s.replace(/\D/g, '').length < 7) bad(`${label}: type a full phone number.`);
  return s;
}

/** The fields everyone may set about themselves, checked. Only the keys present in b. */
function ownFields(b) {
  const row = {};
  if ('knownAs' in b) row.known_as = opt(b.knownAs, 60);
  if ('personalEmail' in b) {
    const e = clean(b.personalEmail, 200).toLowerCase();
    if (e && !EMAIL_RE.test(e)) bad('Personal email: type an address like name@example.com.');
    row.personal_email = e || null;
  }
  if ('personalPhone' in b) row.personal_phone = checkPhone(b.personalPhone, 'Personal phone');
  if ('birthday' in b) {
    const d = clean(b.birthday, 5);
    if (d && !BIRTHDAY.test(d)) bad('Birthday: choose a month and a day.');
    row.birthday = d || null;
  }
  if ('timezone' in b) {
    const t = clean(b.timezone, 60);
    if (t && !TZ.test(t)) bad('Choose a time zone from the list.');
    row.timezone = t || null;
  }
  if (b.emergency && typeof b.emergency === 'object') {
    row.emergency_name = opt(b.emergency.name, 120);
    row.emergency_phone = checkPhone(b.emergency.phone, 'Emergency contact phone');
    row.emergency_relation = opt(b.emergency.relation, 40);
  }
  if ('theme' in b) {
    if (!THEMES.includes(b.theme)) bad('Choose a theme.');
    row.theme = b.theme;
  }
  // Booking links: the {{introCallLink}} and other call links in message templates (lib/messages.js).
  if (b.links && typeof b.links === 'object') {
    for (const [k, col, label] of [['intro', 'intro_call_link', 'Intro call link'], ['discovery', 'discovery_call_link', 'Discovery call link'], ['walkthrough', 'walkthrough_call_link', 'Walkthrough call link']]) {
      if (!(k in b.links)) continue;
      const v = clean(b.links[k], 300);
      if (v && !/^https:\/\/[^\s<>"]+$/.test(v)) bad(`${label}: paste the whole address, starting with https://.`);
      row[col] = v || null;
    }
  }
  return row;
}

async function upsertProfile(personId, row, by, db) {
  if (!Object.keys(row).length) return;
  await db.insert('core', 'person_profiles', { person_id: personId, ...row, updated_at: new Date().toISOString(), updated_by: by || null }, { onConflict: 'person_id' });
}

/** A person changing their own profile: name they go by, phone, personal details, theme. */
export async function saveOwn(session, b, db = DB) {
  if (!session.personId) throw json(400, { error: 'Your profile isn’t set up yet. Sign out and back in.' });
  const row = ownFields(b);
  if ('phone' in b) await db.patch('core', 'people', `id=eq.${session.personId}`, { phone: checkPhone(b.phone, 'Work phone'), updated_at: new Date().toISOString() });
  await upsertProfile(session.personId, row, session.personId, db);
  // Changing only the theme isn't worth a line in the audit log.
  const keys = Object.keys(row).filter((k) => k !== 'theme').concat('phone' in b ? ['phone'] : []);
  if (keys.length) await audit(session, 'profile.update', session.personId, { fields: keys }, db);
  return personDetail(session, session.personId, db);
}

/** A super admin changing anyone's profile, organizations and accounts. */
export async function saveByAdmin(session, personId, b, db = DB) {
  if (session.realRole !== 'super_admin' || session.previewing) throw json(403, { error: 'Only super admins edit team members.' });
  if (!UUID_RE.test(String(personId || ''))) bad('Choose a team member.');
  const people = await db.select('core', 'people', `select=id,full_name,email,phone&id=eq.${personId}`) || [];
  const person = people[0];
  if (!person) throw json(404, { error: 'Team member not found.' });
  const access = await db.select('core', 'tool_access', `select=role&person_id=eq.${personId}&tool=eq.${TOOL}`) || [];
  if (!access[0] && !bootstrapEmails().includes(String(person.email).toLowerCase())) throw json(404, { error: 'That person doesn’t have MKC Core access.' });
  const changed = [];
  const now = new Date().toISOString();

  // core.people: name, sign-in email, work phone.
  const peopleRow = {};
  if ('fullName' in b) {
    const n = clean(b.fullName, 120);
    if (!n) bad('Type their name.');
    if (n !== person.full_name) peopleRow.full_name = n;
  }
  if ('phone' in b) {
    const ph = checkPhone(b.phone, 'Work phone');
    if (ph !== (person.phone || null)) peopleRow.phone = ph;
  }
  let emailChanged = false;
  if ('email' in b) {
    const em = clean(b.email, 200).toLowerCase();
    if (!EMAIL_RE.test(em)) bad('Type the email they sign in with, like name@example.com.');
    if (!sameEmail(em, person.email)) {
      if (personId === session.personId) bad('You can’t change your own sign-in email. Ask another super admin.');
      if (bootstrapEmails().includes(String(person.email).toLowerCase())) bad('This person is a built-in super admin; their sign-in email is set in the app’s settings on Vercel.');
      const taken = (await db.select('core', 'people', `select=id,email&${emailFilter(em)}`) || []).find((p) => sameEmail(p.email, em) && p.id !== personId);
      if (taken) throw json(409, { error: 'Someone else already signs in with that email.' });
      peopleRow.email = em;
      emailChanged = true;
    }
  }
  if (Object.keys(peopleRow).length) {
    await db.patch('core', 'people', `id=eq.${personId}`, { ...peopleRow, updated_at: now });
    changed.push(...Object.keys(peopleRow));
  }
  if (emailChanged) {
    // Their sessions belong to the old address: end them, so they sign in with the new one.
    await db.patch('core', 'sessions', `person_id=eq.${personId}`, { expires_at: now });
    await audit(session, 'team.email', personId, { from: person.email, to: peopleRow.email }, db);
  }

  // core.person_profiles.
  const row = ownFields(b);
  if ('position' in b) row.position = opt(b.position, 80);
  if ('department' in b) row.department = opt(b.department, 60);
  if ('employmentType' in b) {
    if (b.employmentType && !EMPLOYMENT.includes(b.employmentType)) bad('Choose an employment type.');
    row.employment_type = b.employmentType || null;
  }
  if ('status' in b) {
    if (!STATUSES.includes(b.status)) bad('Choose a status.');
    row.status = b.status;
  }
  for (const [k, col, label] of [['startDate', 'start_date', 'Start date'], ['endDate', 'end_date', 'End date']]) {
    if (k in b) {
      const d = clean(b[k], 10);
      if (d && !DATE.test(d)) bad(`${label}: choose a date.`);
      row[col] = d || null;
    }
  }
  if (row.start_date && row.end_date && row.end_date < row.start_date) bad('The end date is before the start date.');
  if ('reportsTo' in b) {
    const r = b.reportsTo || null;
    if (r !== null) {
      if (!UUID_RE.test(String(r)) || r === personId) bad('Choose who they report to.');
      const ok = await db.select('core', 'tool_access', `select=person_id&person_id=eq.${r}&tool=eq.${TOOL}`) || [];
      const boss = ok[0] ? null : (await db.select('core', 'people', `select=email&id=eq.${r}`) || [])[0];
      if (!ok[0] && !(boss && bootstrapEmails().includes(String(boss.email).toLowerCase()))) bad('They can only report to someone on the team.');
    }
    row.reports_to = r;
  }
  if ('quoLine' in b) {
    const q = b.quoLine ? e164(b.quoLine) : null;
    if (b.quoLine && !q) bad('Quo line: choose one of your Quo numbers.');
    row.quo_line = q;
  }
  if ('hrNotes' in b) row.hr_notes = cleanBlock(b.hrNotes, 4000) || null;

  // Organizations they're part of; the main one is always among them.
  let orgIds = null;
  const orgs = await db.select('frontrow', 'organizations', 'select=id') || [];
  const orgSet = new Set(orgs.map((o) => o.id));
  if (Array.isArray(b.orgIds)) {
    orgIds = [...new Set(b.orgIds.filter((id) => orgSet.has(id)))];
    if (orgIds.length !== new Set(b.orgIds).size) bad('One of those organizations no longer exists. Reload and try again.');
  }
  if ('mainOrgId' in b) {
    const m = b.mainOrgId || null;
    if (m && !orgSet.has(m)) bad('Choose their main organization.');
    row.main_org_id = m;
    if (m) {
      if (!orgIds) orgIds = (await orgRowsOf([personId], db)).map((r) => r.organization_id);
      if (!orgIds.includes(m)) orgIds.push(m);
    }
  }
  await upsertProfile(personId, row, session.personId, db);
  changed.push(...Object.keys(row));

  if (orgIds) {
    const before = (await orgRowsOf([personId], db)).map((r) => r.organization_id);
    const add = orgIds.filter((i) => !before.includes(i));
    const drop = before.filter((i) => !orgIds.includes(i));
    if (add.length) await db.insert('frontrow', 'staff_org_assignments', add.map((organization_id) => ({ person_id: personId, organization_id })), { onConflict: 'person_id,organization_id' });
    if (drop.length) await db.remove('frontrow', 'staff_org_assignments', `person_id=eq.${personId}&organization_id=in.(${drop.join(',')})`);
    if (add.length || drop.length) changed.push('organizations');
  }

  // Client accounts they're assigned (who sees which accounts).
  if (Array.isArray(b.accountIds)) {
    const want = [...new Set(b.accountIds.filter((id) => UUID_RE.test(String(id))))];
    if (want.length > 500) bad('That’s more accounts than one person can hold here.');
    const exist = want.length ? await db.select('frontrow', 'companies', `select=id&id=in.(${want.join(',')})`) || [] : [];
    if (exist.length !== want.length) bad('One of those accounts no longer exists. Reload and try again.');
    const before = await db.select('frontrow', 'staff_company_assignments', `select=company_id,is_primary&person_id=eq.${personId}`) || [];
    const had = before.map((r) => r.company_id);
    const add = want.filter((i) => !had.includes(i));
    const drop = had.filter((i) => !want.includes(i));
    if (add.length) await db.insert('frontrow', 'staff_company_assignments', add.map((company_id) => ({ person_id: personId, company_id, is_primary: false })), { onConflict: 'person_id,company_id' });
    if (drop.length) {
      await db.remove('frontrow', 'staff_company_assignments', `person_id=eq.${personId}&company_id=in.(${drop.join(',')})`);
      // They were the accountable person on some of these: nobody is, until someone is chosen.
      await db.patch('frontrow', 'companies', `id=in.(${drop.join(',')})&primary_owner_person_id=eq.${personId}`, { primary_owner_person_id: null });
    }
    if (add.length || drop.length) {
      changed.push('accounts');
      await audit(session, 'assignment.set', personId, { added: add.length, removed: drop.length }, db);
    }
  }

  const fields = [...new Set(changed)].filter((k) => k !== 'theme');
  if (fields.length) await audit(session, 'team.profile', personId, { fields }, db);
  return personDetail(session, personId, db);
}

/* ---- Quo: texting from a team member's own line ---- */

const QUO = 'https://api.quo.com/v1';

/** The account's Quo lines, for choosing someone's line in Team. */
export async function quoLines(env = process.env, fetchImpl = fetch) {
  if (!env.QUO_API_KEY) return { available: false, lines: [] };
  const res = await fetchImpl(`${QUO}/phone-numbers`, { headers: { Authorization: env.QUO_API_KEY } });
  if (!res.ok) throw json(502, { error: `Quo didn’t list its numbers (${res.status}). Type the number instead.` });
  const data = await res.json().catch(() => ({}));
  const lines = (data.data || []).map((n) => ({ number: e164(n.number || n.phoneNumber), name: clean(n.name || n.formattedNumber || '', 80) })).filter((n) => n.number);
  return { available: true, lines };
}

/** The Quo line this person texts from, or '' when they have none. */
export async function quoLineFor(personId, db = DB) {
  if (!personId) return '';
  const p = (await profilesOf([personId], db)).get(personId);
  return (p && p.quo_line) || '';
}

/** Sends one text through Quo. Returns '' when it went, else why not. */
export async function sendText({ from, to, content }, env = process.env, fetchImpl = fetch) {
  if (!env.QUO_API_KEY) return 'texting isn’t set up (no Quo key)';
  const res = await fetchImpl(`${QUO}/messages`, {
    method: 'POST',
    headers: { Authorization: env.QUO_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, from, to: [to] })
  });
  if (res.status === 202 || res.ok) return '';
  let why = '';
  try { const d = await res.json(); why = d.message || (d.errors && d.errors[0] && d.errors[0].message) || ''; } catch (e) { /* no body */ }
  return `Quo answered ${res.status}${why ? `: ${String(why).slice(0, 160)}` : ''}`;
}
