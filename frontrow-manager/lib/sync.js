import { select, insert, patch, remove } from './core.js';
import { selectAll } from './paging.js';
import { notApplied, madeHere, recordRow } from './list-home.js';
import { clickupConfig, listTasks, getTask, readAccount, readContact } from './clickup.js';

/* The CRM → the client portals.
 *
 * The CRM's Accounts and Contacts decide who may use a portal. They are read
 * from MKC Core's own records (core.tasks), wherever the lists live: while one
 * lives in ClickUp its copy here is kept fresh by webhooks and every night
 * (lib/mirror.js), and once it has moved, MKC Core's is the only one. (Only a
 * database without that copy is read from ClickUp itself.)
 *
 *   Accounts       → companies (organization from the Branch label, branch
 *                    from Sub-Branch, active from Account Status)
 *   Contacts       → contacts (sign-in email from Primary Email)
 *   relationships  → contact_companies with source 'clickup' (tied in the CRM)
 *
 *   assignees      → staff_company_assignments with source 'clickup': the
 *                    people assigned to an account in the CRM work on that
 *                    client here (matched by email to the Frontrow team)
 *
 * Every account gets a company (MK, Dec 21: "ensure every account has a front
 * row page even if it's not yet assigned to a client account"): one whose
 * Branch matches no organization goes under MKC (slug 'mkc') until it has
 * one. ensureCompanies makes any that are missing between syncs.
 *
 * Links and assignments made by hand in Frontrow Manager (source 'manual')
 * are never removed by a sync. Companies whose account is gone (or in the Trash) are switched off,
 * not deleted, so their published updates are kept.
 */

const DB = { select, insert, patch, remove };

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

async function loadMaps(db) {
  const orgs = await db.select('frontrow', 'organizations', 'select=id,slug,name,clickup_label') || [];
  const branches = await db.select('frontrow', 'branches', 'select=id,organization_id,clickup_value') || [];
  const orgByLabel = new Map(orgs.filter((o) => o.clickup_label).map((o) => [o.clickup_label.toLowerCase(), o]));
  const branchByKey = new Map(branches.filter((b) => b.clickup_value).map((b) => [`${b.organization_id}|${b.clickup_value.toLowerCase()}`, b]));
  // Where an account with no (known) Branch goes, so it still has a page.
  const fallbackOrg = orgs.find((o) => o.slug === 'mkc') || orgs[0] || null;
  return { orgs, orgByLabel, branchByKey, fallbackOrg };
}

/** Company row for an account: its Branch's organization, else MKC's. null only when there are no organizations. */
function companyRow(acc, maps, now) {
  const org = acc.orgLabels.map((l) => maps.orgByLabel.get(l.toLowerCase())).find(Boolean) || maps.fallbackOrg;
  if (!org) return null;
  const branch = acc.subBranch ? maps.branchByKey.get(`${org.id}|${acc.subBranch.toLowerCase()}`) : null;
  return {
    clickup_account_id: acc.clickupId,
    organization_id: org.id,
    branch_id: branch ? branch.id : null,
    name: acc.name,
    clickup_status: acc.status || null,
    active: acc.active,
    source: 'clickup',
    synced_at: now
  };
}

async function upsertCompanies(rows, db) {
  const out = [];
  for (const part of chunk(rows, 200)) {
    out.push(...(await db.insert('frontrow', 'companies', part, { onConflict: 'clickup_account_id' }) || []));
  }
  return out;
}

async function upsertContacts(rows, db) {
  // Someone whose email changed in ClickUp already has a row under their old
  // email. Move that row to the new email first, so the upsert by email
  // updates it instead of colliding on clickup_contact_id. If the new email
  // already belongs to another row, leave both alone and let the upsert
  // attach ClickUp to the row that owns the email.
  const ids = rows.map((r) => r.clickup_contact_id);
  const current = [];
  for (const part of chunk(ids, 100)) {
    current.push(...(await db.select('frontrow', 'contacts',
      `select=id,email,clickup_contact_id&clickup_contact_id=in.(${part.map((x) => encodeURIComponent(x)).join(',')})`) || []));
  }
  const byCu = new Map(current.map((c) => [c.clickup_contact_id, c]));
  const emails = new Set();
  for (const part of chunk(rows.map((r) => r.email), 100)) {
    for (const c of (await db.select('frontrow', 'contacts',
      `select=email&email=in.(${part.map((e) => encodeURIComponent(e)).join(',')})`) || [])) emails.add(c.email);
  }
  for (const r of rows) {
    const had = byCu.get(r.clickup_contact_id);
    if (had && had.email !== r.email) {
      if (emails.has(r.email)) {
        // The old row is no longer this ClickUp contact: it keeps only the
        // links staff made by hand.
        await db.patch('frontrow', 'contacts', `id=eq.${had.id}`, { clickup_contact_id: null });
        await db.remove('frontrow', 'contact_companies', `contact_id=eq.${had.id}&source=eq.clickup`);
      } else {
        await db.patch('frontrow', 'contacts', `id=eq.${had.id}`, { email: r.email });
        emails.add(r.email);
      }
    }
  }
  const out = [];
  for (const part of chunk(rows, 200)) {
    out.push(...(await db.insert('frontrow', 'contacts', part, { onConflict: 'email' }) || []));
  }
  return out;
}

/** Makes the 'clickup' links for these contacts exactly `pairs`. */
async function replaceLinks(contactIds, pairs, db) {
  const want = new Set(pairs.map((p) => `${p.contact_id}|${p.company_id}`));
  const existing = [];
  for (const part of chunk(contactIds, 100)) {
    existing.push(...(await db.select('frontrow', 'contact_companies',
      `select=contact_id,company_id,source&contact_id=in.(${part.join(',')})`) || []));
  }
  const have = new Set(existing.map((l) => `${l.contact_id}|${l.company_id}`));
  const stale = existing.filter((l) => l.source === 'clickup' && !want.has(`${l.contact_id}|${l.company_id}`));
  for (const l of stale) {
    await db.remove('frontrow', 'contact_companies', `contact_id=eq.${l.contact_id}&company_id=eq.${l.company_id}&source=eq.clickup`);
  }
  const fresh = pairs.filter((p) => !have.has(`${p.contact_id}|${p.company_id}`)).map((p) => ({ ...p, source: 'clickup' }));
  for (const part of chunk(fresh, 200)) await db.insert('frontrow', 'contact_companies', part);
  return { added: fresh.length, removed: stale.length };
}

function contactRows(contacts, now) {
  const seen = new Set();
  const rows = [];
  for (const c of contacts) {
    if (!c.email || seen.has(c.email)) continue; // first ClickUp entry wins a shared email
    seen.add(c.email);
    rows.push({ email: c.email, full_name: c.name, clickup_contact_id: c.clickupId, synced_at: now });
  }
  return rows;
}

function linkPairs(accounts, contacts, companyIdByAccount, contactIdByClickup) {
  const pairs = new Map();
  const add = (contactCu, accountCu) => {
    const contactId = contactIdByClickup.get(contactCu);
    const companyId = companyIdByAccount.get(accountCu);
    if (contactId && companyId) pairs.set(`${contactId}|${companyId}`, { contact_id: contactId, company_id: companyId });
  };
  for (const a of accounts) for (const cid of a.contactIds) add(cid, a.clickupId);
  for (const c of contacts) for (const aid of c.accountIds) add(c.clickupId, aid);
  return [...pairs.values()];
}

/** Makes the 'clickup' staff assignments of these accounts match their
 *  ClickUp assignees. People are matched by email to team members with
 *  Frontrow access; anyone else is ignored. With prune false, only adds. */
async function syncStaff(accounts, companyIdByAccount, db, { prune = true } = {}) {
  const team = await db.select('core', 'people', 'select=id,email,active,tool_access!inner(role,tool)&tool_access.tool=eq.frontrow') || [];
  const byEmail = new Map(team.filter((p) => p.active !== false && p.email).map((p) => [String(p.email).toLowerCase(), p.id]));
  const want = new Map();
  const companyIds = [];
  for (const a of accounts) {
    const companyId = companyIdByAccount.get(a.clickupId);
    if (!companyId) continue;
    companyIds.push(companyId);
    for (const email of a.assigneeEmails || []) {
      const personId = byEmail.get(email);
      if (personId) want.set(`${personId}|${companyId}`, { person_id: personId, company_id: companyId });
    }
  }
  if (!companyIds.length) return { added: 0, removed: 0 };
  const existing = [];
  for (const part of chunk(companyIds, 100)) {
    existing.push(...(await db.select('frontrow', 'staff_company_assignments',
      `select=person_id,company_id,source&company_id=in.(${part.join(',')})`) || []));
  }
  const have = new Set(existing.map((l) => `${l.person_id}|${l.company_id}`));
  const fresh = [...want.values()].filter((p) => !have.has(`${p.person_id}|${p.company_id}`))
    .map((p) => ({ ...p, is_primary: false, source: 'clickup' }));
  for (const part of chunk(fresh, 200)) await db.insert('frontrow', 'staff_company_assignments', part);
  let removed = 0;
  if (prune) {
    for (const l of existing.filter((x) => x.source === 'clickup' && !want.has(`${x.person_id}|${x.company_id}`))) {
      await db.remove('frontrow', 'staff_company_assignments', `person_id=eq.${l.person_id}&company_id=eq.${l.company_id}&source=eq.clickup`);
      removed++;
    }
  }
  return { added: fresh.length, removed };
}

/* ---------- the CRM's records, as MKC Core keeps them ---------- */

const REL = ['list_relationship', 'relationship', 'tasks'];
const named = (row, id, test) => (row.custom_fields || []).find((f) => f && f.id === id) || (row.custom_fields || []).find((f) => f && test.test(String(f.name || '').trim()));
const words = (f) => (f && typeof f.value === 'string' ? f.value.trim() : '');
const tied = (row, ids) => [...new Set((row.custom_fields || []).filter((f) => f && REL.includes(f.type) && Array.isArray(f.value)).flatMap((f) => f.value.map((v) => String(v && typeof v === 'object' ? v.id : v))))].filter((id) => ids.has(id));

/** An account record as a sync reads it; contactIds are the ones in Contacts. */
export function accountOf(row, cfg, contactIds = new Set()) {
  const status = words(named(row, cfg.fields.accountStatus, /^account status$/i)).toLowerCase();
  const branch = named(row, cfg.fields.branch, /^branch$/i);
  const sub = cfg.fields.subBranches.map((id) => words((row.custom_fields || []).find((f) => f && f.id === id))).find(Boolean) || words((row.custom_fields || []).find((f) => /^sub-branch/i.test(String((f && f.name) || ''))));
  return {
    clickupId: String(row.clickup_id), name: String(row.name || '').trim().slice(0, 200) || 'Unnamed account', status, active: cfg.activeStatuses.includes(status),
    orgLabels: [].concat((branch && branch.value) || []).map((v) => String((v && (v.label || v.name)) || v)), subBranch: sub, contactIds: tied(row, contactIds),
    assigneeEmails: (row.assignees || []).map((a) => String((a && a.email) || '').trim().toLowerCase()).filter(Boolean)
  };
}
/** A contact record as a sync reads it; accountIds are the ones in Accounts. */
export function contactOf(row, cfg, accountIds = new Set()) {
  const email = (words(named(row, cfg.fields.primaryEmail, /^primary (contact )?email$/i)) || words(named(row, cfg.fields.email2, /^email 2$/i))).toLowerCase();
  const name = [words(named(row, cfg.fields.firstName, /^first name$/i)), words(named(row, cfg.fields.lastName, /^last name$/i))].filter(Boolean).join(' ') || String(row.name || '');
  return { clickupId: String(row.clickup_id), name: name.trim().slice(0, 120), email: /^[^\s@,()"]+@[^\s@,()"]+\.[^\s@,()"]{2,}$/.test(email) ? email : '', accountIds: tied(row, accountIds) };
}

/** Every account and contact MKC Core has: { accounts, contacts }, or null when it keeps no copy of both lists. */
async function fromCore(db, cfg) {
  let lists;
  try { lists = await db.select('core', 'lists', 'select=id,kind&active=eq.true&kind=in.(crm_accounts,crm_contacts)') || []; } catch (e) { if (notApplied(e)) return null; throw e; }
  const of = (kind) => lists.filter((l) => l.kind === kind).map((l) => l.id);
  if (!of('crm_accounts').length || !of('crm_contacts').length) return null;
  const rows = async (ids) => selectAll(db, 'core', 'tasks', `select=clickup_id,name,custom_fields,assignees&list_id=in.(${ids.join(',')})&gone=eq.false&archived=eq.false&parent_clickup_id=is.null&order=id.asc`);
  const a = await rows(of('crm_accounts'));
  const c = await rows(of('crm_contacts'));
  const aIds = new Set(a.map((r) => r.clickup_id));
  const cIds = new Set(c.map((r) => r.clickup_id));
  return { accounts: a.map((r) => accountOf(r, cfg, cIds)), contacts: c.map((r) => contactOf(r, cfg, aIds)) };
}

/** Whether a record is an account or a contact, so changing it can change who may use a portal. */
export async function onPortals(id, db = DB) {
  const [row] = await db.select('core', 'tasks', `select=list_id&clickup_id=eq.${encodeURIComponent(String(id || ''))}`) || [];
  const [l] = row ? await db.select('core', 'lists', `select=kind&id=eq.${row.list_id}`) || [] : [];
  return Boolean(l && (l.kind === 'crm_accounts' || l.kind === 'crm_contacts'));
}

/** Brings the portals in step after a change to an account or a contact. Best effort: the nightly sync does it too. */
export async function syncPortals(db = DB) {
  try { await runSync({ db, quiet: true }); return true; } catch (e) { console.error('portals not in step yet', e && e.message); return false; }
}

/** Full sync. Records a frontrow.sync_runs row either way (quiet: only when it fails). */
export async function runSync({ startedBy = null, db = DB, opts = {}, quiet = false } = {}) {
  const record = (row) => db.insert('frontrow', 'sync_runs', { started_by: startedBy, ...row });
  const run = quiet ? null : (await record({}))[0];
  const now = new Date().toISOString();
  try {
    const cfg = clickupConfig(opts.env);
    const maps = await loadMaps(db);
    const { accounts, contacts } = await fromCore(db, cfg) || {
      accounts: (await listTasks(cfg.lists.accounts, opts)).map((t) => readAccount(t, cfg)),
      contacts: (await listTasks(cfg.lists.contacts, opts)).map((t) => readContact(t, cfg))
    };

    const companyRows = [];
    let noOrg = 0;
    for (const a of accounts) {
      const row = companyRow(a, maps, now);
      if (row) companyRows.push(row); else noOrg++;
    }
    const companies = await upsertCompanies(companyRows, db);
    const companyIdByAccount = new Map(companies.map((c) => [c.clickup_account_id, c.id]));

    // Companies whose account is gone from the CRM: switch off. No accounts at all is a fault, not a decision.
    const known = await db.select('frontrow', 'companies', 'select=id,clickup_account_id&source=eq.clickup&active=eq.true') || [];
    if (!accounts.length && known.length) throw new Error('No accounts were found in the CRM, so the portals were left as they are.');
    const vanished = known.filter((c) => c.clickup_account_id && !companyIdByAccount.has(c.clickup_account_id));
    for (const c of vanished) await db.patch('frontrow', 'companies', `id=eq.${c.id}`, { active: false, synced_at: now });

    const staff = await syncStaff(accounts, companyIdByAccount, db);

    const rows = contactRows(contacts, now);
    const saved = await upsertContacts(rows, db);
    const contactIdByClickup = new Map(saved.map((c) => [c.clickup_contact_id, c.id]));
    const pairs = linkPairs(accounts, contacts, companyIdByAccount, contactIdByClickup);
    const links = await replaceLinks(saved.map((c) => c.id), pairs, db);

    // Contacts that weren't in this read (deleted, or in the Trash) or lost
    // their email: the ties from their record go, so they lose access. Links
    // staff made by hand stay. Skipped if the read looks partial, so a hiccup
    // can't lock everyone out.
    const fetched = new Set(saved.map((c) => c.clickup_contact_id));
    const fromClickUp = (await db.select('frontrow', 'contacts', 'select=id,clickup_contact_id&limit=50000') || []).filter((c) => c.clickup_contact_id);
    const gone = fromClickUp.filter((c) => !fetched.has(c.clickup_contact_id));
    const partial = saved.length < fromClickUp.length * 0.5;
    let pruned = 0;
    if (!partial) {
      for (const part of chunk(gone.map((c) => c.id), 100)) {
        const stale = await db.select('frontrow', 'contact_companies', `select=contact_id&source=eq.clickup&contact_id=in.(${part.join(',')})`) || [];
        if (stale.length) await db.remove('frontrow', 'contact_companies', `source=eq.clickup&contact_id=in.(${part.join(',')})`);
        pruned += stale.length;
      }
    }

    const counts = {
      accounts: accounts.length,
      companies: companies.length,
      activeCompanies: companies.filter((c) => c.active).length,
      accountsWithoutOrganization: noOrg,
      switchedOff: vanished.length,
      contacts: contacts.length,
      contactsWithoutEmail: contacts.filter((c) => !c.email).length,
      links: pairs.length,
      linksAdded: links.added,
      linksRemoved: links.removed + pruned,
      contactsGoneFromClickUp: gone.length,
      staffAdded: staff.added,
      staffRemoved: staff.removed,
      ...(partial ? { goneCheckSkipped: true } : {})
    };
    if (run) await db.patch('frontrow', 'sync_runs', `id=eq.${run.id}`, { status: 'ok', finished_at: new Date().toISOString(), counts });
    return { ok: true, runId: run ? run.id : null, counts };
  } catch (e) {
    const failed = { status: 'failed', finished_at: new Date().toISOString(), error: String(e.message).slice(0, 500) };
    if (run) await db.patch('frontrow', 'sync_runs', `id=eq.${run.id}`, failed);
    else await record(failed).catch(() => null);
    throw e;
  }
}

/** Makes sure every account in MKC Core's copy of the Accounts list has a company, so every account
 *  has a page. Only adds: names, organizations and status stay with the sync. */
export async function ensureCompanies({ db = DB, env = process.env } = {}) {
  const out = { accounts: 0, added: 0 };
  const lists = await db.select('core', 'lists', 'select=id&kind=eq.crm_accounts&active=eq.true') || [];
  if (!lists.length) return out;
  const tasks = [];
  for (const l of lists) {
    for (let off = 0; off < 20000; off += 1000) {
      const rows = await db.select('core', 'tasks', `select=clickup_id,name,custom_fields&list_id=eq.${l.id}&gone=eq.false&archived=eq.false&order=id.asc&limit=1000&offset=${off}`) || [];
      tasks.push(...rows);
      if (rows.length < 1000) break;
    }
  }
  out.accounts = tasks.length;
  const have = new Set((await db.select('frontrow', 'companies', 'select=clickup_account_id&clickup_account_id=not.is.null&limit=20000') || []).map((c) => c.clickup_account_id));
  const missing = tasks.filter((t) => t.clickup_id && !have.has(String(t.clickup_id)));
  if (!missing.length) return out;
  const maps = await loadMaps(db);
  const cfg = clickupConfig(env);
  const now = new Date().toISOString();
  const rows = missing.map((t) => {
    return companyRow(accountOf(t, cfg), maps, now);
  }).filter(Boolean);
  if (rows.length) out.added = (await upsertCompanies(rows, db)).length;
  return out;
}

/** What a contact or an account and those it's tied to look like now, from MKC Core's records: { kind, accounts, contacts }; null when it isn't one here. */
async function oneFromCore(id, db, cfg) {
  const all = await fromCore(db, cfg);
  if (!all) return null;
  const acc = all.accounts.find((a) => a.clickupId === id);
  if (acc) return { kind: 'account', accounts: [acc], contacts: all.contacts.filter((c) => acc.contactIds.includes(c.clickupId) || c.accountIds.includes(id)) };
  const person = all.contacts.find((c) => c.clickupId === id);
  return person ? { kind: 'contact', contacts: [person], accounts: all.accounts.filter((a) => person.accountIds.includes(a.clickupId) || a.contactIds.includes(id)) } : null;
}

/** Brings in one record — a contact or an account — with what it's tied to,
 *  for the CRM's "Add to Frontrow" button. Returns the contacts and
 *  companies touched. */
export async function importRecord(id, { db = DB, opts = {} } = {}) {
  const row = await recordRow(id, db);
  const here = await oneFromCore(row ? row.clickup_id : String(id), db, clickupConfig(opts.env));
  if (here) return takeIn(here, db, await loadMaps(db));
  // Made in MKC Core and neither a contact nor an account: nothing to ask ClickUp.
  if (madeHere(row)) throw Object.assign(new Error(NOT_A_PERSON), { status: 400 });
  return importFromClickUp(id, { db, opts });
}

const NOT_A_PERSON = 'That isn’t a contact or an account. Open the contact (or account) and try again.';

async function importFromClickUp(clickupId, { db = DB, opts = {} } = {}) {
  const cfg = clickupConfig(opts.env);
  const maps = await loadMaps(db);
  const task = await getTask(clickupId, opts);
  const listId = task.list && task.list.id ? String(task.list.id) : '';

  let accounts = [];
  let contacts = [];
  if (listId === cfg.lists.accounts) {
    const acc = readAccount(task, cfg);
    accounts = [acc];
    const people = await Promise.all(acc.contactIds.slice(0, 40).map((id) => getTask(id, opts).catch(() => null)));
    contacts = people.filter((t) => t && String((t.list || {}).id) === cfg.lists.contacts).map((t) => readContact(t, cfg));
  } else if (listId === cfg.lists.contacts) {
    const person = readContact(task, cfg);
    contacts = [person];
    const accs = await Promise.all(person.accountIds.slice(0, 40).map((id) => getTask(id, opts).catch(() => null)));
    accounts = accs.filter((t) => t && String((t.list || {}).id) === cfg.lists.accounts).map((t) => readAccount(t, cfg));
  } else {
    const e = new Error(NOT_A_PERSON);
    e.status = 400;
    throw e;
  }
  return takeIn({ kind: listId === cfg.lists.accounts ? 'account' : 'contact', accounts, contacts }, db, maps);
}

async function takeIn({ kind, accounts, contacts }, db, maps) {
  const now = new Date().toISOString();
  const rows = accounts.map((a) => companyRow(a, maps, now)).filter(Boolean);
  const companies = rows.length ? await upsertCompanies(rows, db) : [];
  const companyIdByAccount = new Map(companies.map((c) => [c.clickup_account_id, c.id]));
  await syncStaff(accounts, companyIdByAccount, db, { prune: false });
  const saved = contactRows(contacts, now).length ? await upsertContacts(contactRows(contacts, now), db) : [];
  const contactIdByClickup = new Map(saved.map((c) => [c.clickup_contact_id, c.id]));

  // Only add links here; a full sync is what removes stale ones.
  const pairs = linkPairs(accounts, contacts, companyIdByAccount, contactIdByClickup);
  if (pairs.length) {
    const existing = await db.select('frontrow', 'contact_companies',
      `select=contact_id,company_id&contact_id=in.(${[...new Set(pairs.map((p) => p.contact_id))].join(',')})`) || [];
    const have = new Set(existing.map((l) => `${l.contact_id}|${l.company_id}`));
    const fresh = pairs.filter((p) => !have.has(`${p.contact_id}|${p.company_id}`)).map((p) => ({ ...p, source: 'clickup' }));
    if (fresh.length) await db.insert('frontrow', 'contact_companies', fresh);
  }

  return {
    kind,
    contactIds: saved.map((c) => c.id),
    companyIds: companies.map((c) => c.id),
    skipped: {
      contactsWithoutEmail: contacts.filter((c) => !c.email).map((c) => c.name),
      accountsWithoutOrganization: accounts.filter((a) => !companyRow(a, maps, now)).map((a) => a.name)
    }
  };
}
