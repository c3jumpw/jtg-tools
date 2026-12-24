import { select, insert, patch, json, clean, cleanBlock } from './core.js';
import { fieldsFromCopy, newCoreId } from './sales-new.js';
import { localCommentId } from './outbox.js';
import { screenLead } from './spam.js';
import { trashRecord } from './trash-put.js';

/* MKC Core — the CRM's web-form intake, once the CRM lists live in MKC Core.
 *
 * The CRM's own server (api/lead-activity.ts in the jtg-tools-mkc-crm Vercel
 * project) receives every JTG form action. While the CRM lists live in
 * ClickUp it writes there, as before. With MKC_CORE_INTAKE_KEY set it asks
 * MKC Core first (api/core-intake.js): when the Leads list lives in MKC Core
 * this does the CRM part here, the same way api/_lib/clickup.ts does it in
 * ClickUp; otherwise it answers 409 { code: 'clickup' } and the CRM carries
 * on with ClickUp.
 *
 *   1. Find the person by email (any field named *email*) or phone (last 10
 *      digits). As in the CRM, a Contact wins over a Lead, a Lead over a
 *      Deal, a Deal over an Account (built in that order, last one wins).
 *   2. A retry with the same ref replays the first answer (the comment ends
 *      with [activity-ref:<ref>|created|matched], or [booking-ref:…] for a
 *      booking, as in ClickUp).
 *   3. No match: a new Lead, made in MKC Core only (lib/sales-new.js ids).
 *   4. Fill the CRM's fields by the same rules (fill when empty, add a label,
 *      always set Recent opt-in action), by the same ClickUp field ids, which
 *      MKC Core's copy keeps.
 *   5. Log the action as a comment, written by the CRM, ending with the marker.
 *   6. A booking (kind 'booking', from api/booking-created.ts) also makes the
 *      rep's follow-up in Master CRM Tasks, "Booking: <topic> — <name>", due
 *      at the booked time and linked to the person, when that list lives in
 *      MKC Core too.
 *
 * Every function takes an optional db ({ select, insert, patch }) so tests can pass a fake.
 */

const DB = { select, insert, patch };

// The CRM's field ids (api/_lib/clickup.ts F): MKC Core's copy keeps ClickUp's ids.
export const F = {
  FIRST_NAME: 'e9a9e94c-88c0-423b-a6db-05669ff5f967',
  LAST_NAME: '55530338-993f-4187-b1fe-e66254971d14',
  PRIMARY_EMAIL: '7e3e1cac-80c3-4424-988c-e66c89b44fe5',
  EMAIL_2: '23f99b05-2a6d-4fa6-b40d-d3be89b892ce',
  PHONE: 'd41f3e8a-c719-4de5-b5d6-00ac496a5e60',
  PHONE_2: '7f7107e4-ec23-4c7e-b8f1-2e0ed8912b2b',
  TITLE: '47f8a29f-1850-4851-b1ca-86994c5c499a',
  COMPANY_NAME: '73785f38-2d0b-424f-b45f-a42d0cd532d0',
  LOCATION: '6b94af83-3a8e-40e3-80ec-fe6fba248079',
  FACEBOOK: '199510c9-56ac-43e3-8657-34d71cc95b47',
  INSTAGRAM: 'c7ab6a88-ecd1-4ff2-b5c3-9fac6d17f73b',
  TIKTOK: 'dbe416b4-f966-489b-998f-dbd9f870641c',
  OTHER_SOCIAL: 'f367ef68-a8b9-40f0-99d5-c4a11d869ca1',
  BRANCH: '6623fa17-7220-4e17-8011-ee6a4a8fe2c7',
  SUB_BRANCH_JTG: '20b50b13-180c-4d35-9b6d-e54d055d1393',
  LEAD_CONTACT_TYPE: '1d69cb4f-928e-4dcb-bf6e-1519519140b4',
  LEAD_SOURCE: '44476ae7-636f-4d0f-973d-3dfe89b6ea80',
  LEAD_SOURCE_NOTES: 'b37db85c-d6a6-4541-b1bc-525b32c2ee7e',
  RECENT_OPTIN: '038eb48b-ffec-49ca-8a16-f5beecd19bff',
  NEXT_ACTION_DATE: '8865a284-7e78-4328-9d3a-c01e2cbfd8c2'
};

const RESOLVE_ORDER = ['crm_accounts', 'crm_pipeline', 'crm_leads', 'crm_contacts'];
const TYPE_LABEL = { crm_leads: 'Lead', crm_contacts: 'Contact', crm_pipeline: 'Deal', crm_accounts: 'Account' };
const bad = (message) => json(400, { error: message });

export function phoneKey(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return null;
  return digits.slice(-10);
}
export function phoneForCrm(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length < 10) return digits;
  return `+1${digits.slice(-10)}`;
}
export const marker = (ref, outcome) => `[activity-ref:${ref}|${outcome}]`;
const isEmpty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** A choice's name as the list spells it ("Inquriy" for Inquiry, "Opted-In" for opted-in), else the name asked for. */
export function choiceName(options, want) {
  const w = String(want || '').toLowerCase().trim();
  const names = (options || []).map((o) => String(o.name || o).trim());
  return names.find((n) => n.toLowerCase() === w)
    || (w === 'inquiry' ? names.find((n) => n.toLowerCase().startsWith('inq')) : null)
    || (w === 'opted-in' ? names.find((n) => n.toLowerCase().replace(/[^a-z]/g, '') === 'optedin') : null)
    || String(want || '').trim();
}

function socialField(url) {
  const u = String(url).toLowerCase();
  if (u.includes('instagram.com')) return F.INSTAGRAM;
  if (u.includes('facebook.com') || u.includes('fb.com')) return F.FACEBOOK;
  if (u.includes('tiktok.com')) return F.TIKTOK;
  return F.OTHER_SOCIAL;
}

/** The person's record in MKC Core's CRM lists: { row, list, type } or null. */
async function resolveEntry(lists, email, phone, db) {
  const ids = lists.map((l) => l.id);
  const rows = ids.length ? await db.select('core', 'tasks', `select=id,clickup_id,name,list_id,custom_fields,parent_clickup_id&gone=eq.false&list_id=in.(${ids.join(',')})&limit=20000`) || [] : [];
  const kindOf = new Map(lists.map((l) => [l.id, l.kind]));
  const byEmail = new Map();
  const byPhone = new Map();
  // Accounts first and Contacts last, each overwriting: Contacts win, as in the CRM.
  for (const kind of RESOLVE_ORDER) {
    for (const r of rows.filter((x) => kindOf.get(x.list_id) === kind && !x.parent_clickup_id)) {
      for (const f of r.custom_fields || []) {
        const v = f && f.value;
        if (typeof v !== 'string' || !v) continue;
        if (String(f.name || '').toLowerCase().includes('email')) {
          const e = v.toLowerCase().trim();
          if (e.includes('@')) byEmail.set(e, r);
          continue;
        }
        if (v.length > 50 || /[a-zA-Z]/.test(v)) continue;
        const k = phoneKey(v);
        if (k) byPhone.set(k, r);
      }
    }
  }
  const e = String(email || '').toLowerCase().trim();
  const hit = (e && byEmail.get(e)) || (phoneKey(phone) && byPhone.get(phoneKey(phone))) || null;
  if (!hit) return null;
  const list = lists.find((l) => l.id === hit.list_id);
  return { row: hit, list, type: TYPE_LABEL[list.kind] };
}

/** Fills the CRM's fields on a record by the CRM's rules. Returns { fields, report }. */
async function fillFields(row, list, person, ctx, db) {
  const report = { set: [], skipped: [], failed: [] };
  const known = new Map((await fieldsFromCopy(list, db)).map((f) => [f.id, f]));
  const current = new Map((row.custom_fields || []).map((f) => [f.id, f]));
  const out = (row.custom_fields || []).map((f) => ({ ...f }));
  const def = (id) => current.get(id) || known.get(id);
  const put = (label, id, value) => {
    const d = def(id);
    const i = out.findIndex((f) => f.id === id);
    const field = { id, name: d.name, type: d.type, value };
    if (i >= 0) out[i] = field; else out.push(field);
    report.set.push(label);
  };
  const fill = (label, id, value) => {
    if (!def(id)) { if (!isEmpty(value)) report.skipped.push(label); return; }
    const now = current.get(id);
    if (isEmpty(value) || (now && !isEmpty(now.value))) return;
    put(label, id, value);
  };
  const addLabel = (label, id, want) => {
    if (!want) return;
    const d = def(id);
    if (!d) { report.skipped.push(label); return; }
    const name = choiceName((known.get(id) || {}).options, want);
    const now = current.get(id);
    const have = now && Array.isArray(now.value) ? now.value.map(String) : [];
    if (have.includes(name)) return;
    put(label, id, [...have, name]);
  };
  const fillChoice = (label, id, want, multi) => {
    if (!want) return;
    const d = def(id);
    if (!d) { report.skipped.push(label); return; }
    const now = current.get(id);
    if (now && !isEmpty(now.value)) return;
    const name = choiceName((known.get(id) || {}).options, want);
    put(label, id, multi ? [name] : name);
  };

  fill('First name', F.FIRST_NAME, person.firstName);
  fill('Last name', F.LAST_NAME, person.lastName);
  const primaryEmail = current.get(F.PRIMARY_EMAIL);
  if (person.email && primaryEmail && primaryEmail.value && String(primaryEmail.value).toLowerCase() !== person.email.toLowerCase()) fill('Email 2', F.EMAIL_2, person.email);
  else fill('Email', F.PRIMARY_EMAIL, person.email);
  const phone = phoneForCrm(person.phone);
  const primaryPhone = current.get(F.PHONE);
  if (phone && primaryPhone && primaryPhone.value && phoneKey(String(primaryPhone.value)) !== phoneKey(phone)) fill('Phone 2', F.PHONE_2, phone);
  else fill('Phone', F.PHONE, phone);
  fill('Title', F.TITLE, person.title);
  fill('Company', F.COMPANY_NAME, person.company);
  fill('Location', F.LOCATION, person.location);
  if (person.website) fill('Website / social', socialField(person.website), person.website);
  addLabel('Branch', F.BRANCH, ctx.branch);
  if (ctx.sub_branch) fillChoice('Sub-Branch', F.SUB_BRANCH_JTG, ctx.sub_branch, false);
  addLabel('Lead/Contact type', F.LEAD_CONTACT_TYPE, ctx.contact_type);
  fillChoice('Lead source', F.LEAD_SOURCE, ctx.lead_source, true);
  fill('Lead source notes', F.LEAD_SOURCE_NOTES, ctx.notes);
  if (def(F.RECENT_OPTIN)) { if (ctx.optin) put('Recent opt-in action', F.RECENT_OPTIN, ctx.optin); } else report.skipped.push('Recent opt-in action');
  // A new inbound lead lands in "Needs you today": next action today, unless one is set.
  fill('Next action date', F.NEXT_ACTION_DATE, ctx.when_ms);

  return { fields: out, report };
}

// A CRM task's link to the person, by the person's list (as lib/sales-new.js links them).
const LINK_NAME = { crm_accounts: 'Related Account', crm_pipeline: 'Related Deal', crm_contacts: 'Related Contact', crm_leads: 'Related Contact' };

/** The rep's follow-up for a booking: a CRM task in MKC Core, due at the booked time, linked to the person. */
async function repTask(entry, t, lists, warnings, db) {
  const tasks = (await db.select('core', 'lists', 'select=*&active=eq.true&kind=eq.crm_tasks&limit=1') || [])[0];
  if (!tasks || tasks.home !== 'core') { warnings.push('the follow-up task was not made: Master CRM Tasks still lives in ClickUp'); return null; }
  const name = clean(t.name, 300) || `Booking — ${entry.row.name}`;
  const start = Date.parse(t.start || '');
  const status = (tasks.statuses || []).map((x) => ({ name: String(x.name || x.status || ''), type: String(x.type || '') })).find((x) => x.name && x.type !== 'closed');
  const linkName = LINK_NAME[entry.list.kind] || 'Related Contact';
  const known = (await fieldsFromCopy(tasks, db)).find((f) => ['list_relationship', 'relationship'].includes(f.type) && f.name.toLowerCase() === linkName.toLowerCase());
  const at = new Date().toISOString();
  const rep = clean(t.rep_name, 120);
  // A rep chosen from MKC Core's team list (lib/forms.js) is assigned by their own record, as Work assigns people.
  const who = t.rep_person && t.rep_person.id ? { id: String(t.rep_person.id), name: clean(t.rep_person.name, 120) || rep, email: clean(t.rep_person.email, 200).toLowerCase() } : null;
  const [row] = await db.insert('core', 'tasks', [{
    clickup_id: newCoreId(), list_id: tasks.id, parent_clickup_id: null, name, description: '',
    status: status ? status.name : '', status_type: status ? status.type : 'open', closed: false, priority: null,
    due_at: Number.isFinite(start) ? new Date(start).toISOString() : null, due_has_time: Number.isFinite(start), start_at: null,
    assignees: who ? [{ clickup_id: '', name: who.name, email: who.email }] : rep ? [{ clickup_id: '', name: rep, email: '' }] : [], assignee_ids: who ? [who.id] : [], tags: [],
    custom_fields: [{ id: known ? known.id : 'core-field:related', name: known ? known.name : linkName, type: 'list_relationship', value: [entry.row.clickup_id] }],
    url: '', creator: { name: 'Booking system', email: null },
    clickup_created_at: at, clickup_updated_at: at, clickup_closed_at: null, archived: false, gone: false, comments_stale: false, comments_synced_at: at, synced_at: at
  }]) || [];
  if (!row) { warnings.push('the follow-up task was not made'); return null; }
  await db.insert('core', 'task_links', [{ from_task_id: row.id, to_clickup_id: entry.row.clickup_id, field_name: known ? known.name : linkName }]);
  return row.clickup_id;
}

const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, max) : '');

/**
 * One form action, when the CRM lives in MKC Core.
 * body: { ref, person: { email, phone, firstName, lastName, company, title, website, location },
 *         comment, lead_note, ctx: { branch, sub_branch, contact_type, lead_source, notes, optin, when } }
 * Returns { status, body }: 200 with the CRM's answer shape, or 409 { code: 'clickup' }.
 */
export async function intakeActivity(body, db = DB) {
  const lists = await db.select('core', 'lists', 'select=*&active=eq.true&kind=in.(crm_accounts,crm_pipeline,crm_leads,crm_contacts)') || [];
  const leads = lists.find((l) => l.kind === 'crm_leads');
  if (!leads || leads.home !== 'core') return { status: 409, body: { code: 'clickup', error: 'The CRM lists still live in ClickUp; write there.' } };
  const here = lists.filter((l) => l.home === 'core');

  const ref = str(body.ref, 120);
  if (!ref) throw bad('ref is required.');
  const booking = body.kind === 'booking';
  const tag = booking ? 'booking-ref' : 'activity-ref';
  const p = body.person || {};
  const person = {
    email: str(p.email, 200).toLowerCase(), phone: str(p.phone, 40), firstName: str(p.firstName, 80), lastName: str(p.lastName, 80),
    company: str(p.company, 160), title: str(p.title, 120), website: str(p.website, 300), location: str(p.location, 120)
  };
  if (!person.email && !person.phone) throw bad('person.email or person.phone is required.');
  const comment = cleanBlock(body.comment || '', 8000);
  if (!comment) throw bad('comment is required.');
  const c = body.ctx || {};
  const when = Date.parse(c.when) || Date.now();
  const ctx = {
    branch: str(c.branch, 80), sub_branch: str(c.sub_branch, 80), contact_type: str(c.contact_type, 80), lead_source: str(c.lead_source, 80),
    notes: str(c.notes, 500), optin: str(c.optin, 200), when_ms: when
  };

  let entry = await resolveEntry(here, person.email, person.phone, db);
  let outcome = entry ? 'matched' : 'created';
  // Someone new: spam goes to the Trash with everything it said, where a person can bring it back (lib/spam.js).
  // A booking is never taken for spam: someone chose a time.
  const spam = entry || booking ? null : await screenLead({
    name: [person.firstName, person.lastName].filter(Boolean).join(' ') || person.email, first: person.firstName, last: person.lastName,
    emails: person.email ? [person.email] : [], phones: person.phone ? [person.phone] : [], form: ctx.optin.replace(/\s*\([^)]*\)\s*$/, ''), at: when
  }, leads.id, db);
  if (spam) {
    // A retry of one that is in the Trash already: answered the same, made once.
    const like = encodeURIComponent(`*[${tag}:${ref.replace(/[*%_\\]/g, '')}|*`);
    const [before] = await db.select('core', 'task_comments', `select=task_id&body=ilike.${like}&limit=1`) || [];
    if (before) return { status: 200, body: { ok: true, replay: true, action: 'created', spam: true, entryType: 'Lead', via: 'mkc-core' } };
  }
  if (entry) {
    const said = await db.select('core', 'task_comments', `select=body&task_id=eq.${entry.row.id}&order=posted_at.desc&limit=500`) || [];
    const prior = said.filter((x) => String(x.body || '').includes(`[${tag}:${ref}|`));
    if (prior.length) {
      const was = /\|(created|matched)\]/.exec(prior[0].body);
      return { status: 200, body: { ok: true, replay: true, action: was ? was[1] : 'matched', entryId: entry.row.clickup_id, entryType: entry.type, entryName: entry.row.name, via: 'mkc-core' } };
    }
  } else {
    const name = clean([person.firstName, person.lastName].filter(Boolean).join(' '), 300) || person.email || person.phone || 'Unknown';
    const status = (leads.statuses || []).map((x) => ({ name: String(x.name || x.status || ''), type: String(x.type || '') })).find((x) => x.name && x.type !== 'closed');
    const at = new Date(when).toISOString();
    const [row] = await db.insert('core', 'tasks', [{
      clickup_id: newCoreId(), list_id: leads.id, parent_clickup_id: null, name, description: cleanBlock(body.lead_note || '', 4000),
      status: status ? status.name : '', status_type: status ? status.type : 'open', closed: false, priority: null, due_at: null, due_has_time: false, start_at: null,
      assignees: [], assignee_ids: [], tags: [], custom_fields: [], url: '', creator: { name: 'CRM intake', email: null },
      clickup_created_at: at, clickup_updated_at: at, clickup_closed_at: null, archived: false, gone: false,
      comments_stale: false, comments_synced_at: at, synced_at: at
    }]) || [];
    if (!row) throw json(500, { error: 'MKC Core didn’t save the lead.' });
    entry = { row, list: leads, type: 'Lead' };
  }

  const { fields, report } = await fillFields(entry.row, entry.list, person, ctx, db);
  if (report.set.length) await db.patch('core', 'tasks', `id=eq.${entry.row.id}`, { custom_fields: fields, clickup_updated_at: new Date().toISOString() });
  const text = `${comment}\n${booking ? `[booking-ref:${ref}|${outcome}]` : marker(ref, outcome)}`;
  const at = new Date().toISOString();
  await db.insert('core', 'task_comments', [{
    clickup_comment_id: localCommentId(), task_id: entry.row.id, author_clickup_id: null, author_name: 'CRM intake', author_email: null,
    body: text, posted_at: at, is_log: false, log_what: null, log_who: null, log_ai: false, log_when: null, synced_at: at
  }]);
  if (spam) {
    const [now] = await db.select('core', 'tasks', `select=*&id=eq.${entry.row.id}`) || [];
    await trashRecord(null, now || entry.row, entry.list, { reason: 'spam', caught: true, why: spam.why }, db);
    try {
      await db.insert('core', 'audit_log', [{ actor_person_id: null, tool: 'sales', action: 'sales.spam', entity: 'task', entity_id: entry.row.clickup_id, detail: { ref, why: spam.why, blocked: spam.blocked } }]);
    } catch (e) { console.error('intake audit failed', e && e.message); }
    // Answered like any other lead, so whoever sent it learns nothing; spam: true tells MKC's own servers to stop there.
    return { status: 200, body: { ok: true, action: 'created', spam: true, entryId: entry.row.clickup_id, entryType: 'Lead', entryName: entry.row.name, via: 'mkc-core' } };
  }
  const warnings = [];
  let taskId = null;
  if (booking && body.rep_task && typeof body.rep_task === 'object') {
    taskId = await repTask(entry, body.rep_task, lists, warnings, db);
  }
  try {
    await db.insert('core', 'audit_log', [{ actor_person_id: null, tool: 'sales', action: booking ? 'sales.booking' : 'sales.intake', entity: 'task', entity_id: entry.row.clickup_id, detail: { ref, outcome, type: entry.type, set: report.set, task: taskId } }]);
  } catch (e) { console.error('intake audit failed', e && e.message); }
  return { status: 200, body: { ok: true, action: outcome, entryId: entry.row.clickup_id, entryType: entry.type, entryName: entry.row.name, fields: report, ...(taskId ? { taskId } : {}), ...(warnings.length ? { warnings } : {}), via: 'mkc-core' } };
}
