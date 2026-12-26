import { select, insert, patch, remove, json, clean, UUID_RE } from './core.js';
import { can, loadVisibleCompany } from './access.js';
import { orgsByIds, portalBase } from './directory.js';
import { companyPeople } from './notify.js';
import { notify } from './push.js';
import { canUseWork as canUseSales } from './work.js';
import { selectIn, selectAll } from './paging.js';
import { DEAL_TYPES, BILLING, MONEY, typeOf, totalsOf, clientStatement, statementsMissing, shapeItem, shapeCharge } from './statement-view.js';

/* Frontrow Manager — project statements (sql/047_frontrow_statements.sql).
 *
 * MK, Dec 25, 2026: a page in Frontrow where a client "can almost track the
 * latest work that's been completed and the amount that's been billed", item
 * by item "like a receipt", on one steady link; optional for each client, and
 * tied to the deal in the CRM, whether that's a lump sum up front, work
 * priced as it goes, a monthly fee or courtesy work.
 *
 * How it fits together: deal (CRM Pipeline) → project (here) → finished items
 * → the client's statement → invoice (elsewhere). The deal says what was sold.
 * The project says how its money works and carries the agreed lines. This
 * never makes an invoice or takes a payment: a line carries the number and
 * link of the invoice it is on.
 *
 * Who does what: the account's team adds finished items and sends them for
 * approval; managers and super admins publish, set prices and agreed lines,
 * link the deal, and turn statements on for an account. The deal itself shows
 * only to people who can use Sales.
 *
 * The digital team's assistants propose items too, as drafts only (sql/048,
 * core.office_statement_draft). Their notes, such as an agreed price they
 * found, show beside the draft; a person sets the price and publishes.
 *
 * What a client has been shown stays true, also once it's taken back: published_at
 * is the test, never the status (wasShown). An agreed amount that was published
 * doesn't change: a mistake is corrected in the open, with a credit or an extra
 * line. Work shown as courtesy or included is never charged for later, billed or
 * paid lines stay, and nothing that was shown is deleted: it's taken back or
 * hidden, and Core keeps it. The database holds the same line
 * (frontrow.statement_guard, sql/049).
 *
 * Every function takes optional deps ({ db, env, now }) so tests can pass fakes. */

const DB = { select, insert, patch, remove };
const bad = (msg, status = 400) => json(status, { error: msg });
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const NY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const today = (now = Date.now()) => NY.format(new Date(now));
const MAX_CENTS = 10_000_000_000;
const TYPE_IDS = DEAL_TYPES.map((t) => t.id);
const FIRST_BILLING = { lump_sum: 'included', monthly: 'included', as_you_go: 'unpriced', courtesy: 'courtesy' };
const CHARGE_KINDS = { price: 'Project price', deposit: 'Deposit', milestone: 'Milestone', final: 'Final payment', monthly: 'Month', extra: 'Extra', credit: 'Credit' };

const role = (s) => (s || {}).role;
const canMoney = (s) => can(role(s), 'manageClients');
function requireEdit(s) { if (!can(role(s), 'edit')) throw bad('Only the account’s team can change its statements.', 403); }
function requireMoney(s, what = 'set prices, publish or change a statement') { if (!canMoney(s)) throw bad(`Only managers and super admins ${what}.`, 403); }

/** Has the client been shown this line, even if it was taken back since? */
const wasShown = (row) => Boolean(row && (row.published_at || row.status === 'published'));
const FIX = 'Correct it under Agreed Money: a credit if it was too high, an extra if it was too low. The client sees the correction.';

const needs047 = () => bad('Statements switch on once migration 047 is applied.', 409);
/** Runs fn; a database without sql/047, or its guard saying no, becomes a plain answer. */
async function saving(fn) {
  try { return await fn(); } catch (e) {
    if (e instanceof Response) throw e;
    const said = /statement_guard: ([^"\\]+)/.exec(String((e && (e.body || e.message)) || ''));
    if (said) throw bad(`${said[1][0].toUpperCase()}${said[1].slice(1)}.`, 409);
    if (statementsMissing(e)) throw needs047();
    throw e;
  }
}

/* ---------- reading what people type ---------- */

/** "1,250.50" or 1250.5 → 125050 cents; empty → null. */
export function readCents(v, { negative = false } = {}) {
  if (v == null || v === '') return null;
  const s = String(v).replace(/[$,\s]/g, '').replace(/^[−-]/, '');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) throw bad('Give the amount as dollars, like 1250 or 1250.50.');
  const [d, c = ''] = s.split('.');
  const n = Number(d) * 100 + Number(c.padEnd(2, '0'));
  if (n < 1) throw bad('An amount must be more than zero. Leave it empty if there’s none.');
  if (n > MAX_CENTS) throw bad('That amount is too large.');
  return negative ? -n : n;
}
function readDay(v, what, { need = false } = {}) {
  if (v == null || v === '') { if (need) throw bad(`Give the day ${what}.`); return null; }
  if (!DAY_RE.test(String(v)) || Number.isNaN(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) throw bad(`Give the day ${what} as a date.`);
  return v;
}
function readText(v, max, what, { need = false } = {}) {
  const t = clean(v, max + 1);
  if (need && !t) throw bad(`Give ${what}.`);
  if (t.length > max) throw bad(`Keep ${what} under ${max} characters.`);
  return t || null;
}
function readInvoice(b) {
  const out = {};
  if ('invoiceRef' in b) out.invoice_ref = readText(b.invoiceRef, 80, 'the invoice number');
  if ('invoiceUrl' in b) {
    const u = String(b.invoiceUrl || '').trim();
    let ok = !u;
    try { ok = ok || (new URL(u).protocol === 'https:' && u.length <= 1000); } catch { ok = false; }
    if (!ok) throw bad('The invoice’s link must start with https://.');
    out.invoice_url = u || null;
  }
  return out;
}

/* ---------- finding things, always inside one account the person can see ---------- */

async function loadProject(session, b, db) {
  const company = await loadVisibleCompany(session, b.companyId, db);
  if (!UUID_RE.test(String(b.projectId || ''))) throw bad('Choose a project.');
  const [project] = await saving(() => db.select('frontrow', 'statement_projects', `select=*&id=eq.${b.projectId}&company_id=eq.${company.id}`)) || [];
  if (!project) throw bad('Project not found.', 404);
  return { company, project };
}
const idsOf = (v, max = 1000) => {
  const ids = [...new Set((Array.isArray(v) ? v : []).map(String))].filter((id) => UUID_RE.test(id));
  if (!ids.length || ids.length > max) throw bad('Choose the items.');
  return ids;
};
const linesIn = (db, table, project, ids) => selectIn(db, 'frontrow', table, `select=*&project_id=eq.${project.id}`, 'id', ids);

async function audit(db, session, action, companyId, detail) {
  try { await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'frontrow', action: `statement.${action}`, entity: 'statement', entity_id: String((detail && detail.project) || companyId), detail: { company_id: companyId, ...detail } }); }
  catch (e) { console.error('statement audit failed', action, e && e.message); }
}

/* ---------- deals (Sales people only) ---------- */

const moneyField = (row, name) => { const f = (row.custom_fields || []).find((x) => x.type === 'currency' && x.name === name); const n = f && f.value != null && f.value !== '' ? Math.round(Number(f.value) * 100) : NaN; return Number.isFinite(n) && n > 0 && n <= MAX_CENTS ? n : null; };
const dateField = (row, name) => { const f = (row.custom_fields || []).find((x) => x.type === 'date' && x.name === name); const t = f && Number(f.value); return t ? today(t) : null; };
const shapeDeal = (row, mine) => ({
  id: row.id, recordId: row.clickup_id, name: row.name, stage: row.status || '', won: /won/i.test(row.status || ''), lost: /lost/i.test(row.status || ''),
  amount: moneyField(row, 'Opportunity'), deposit: moneyField(row, 'Deposit Amount'), closedOn: dateField(row, 'Close Date'), mine
});
const DEAL_COLS = 'id,clickup_id,name,status,custom_fields,trashed_at';

/** The Pipeline's deals for a picker: this account's first, then the rest. */
async function dealsFor(company, db) {
  const [list] = await db.select('core', 'lists', 'select=id&kind=eq.crm_pipeline&active=eq.true&limit=1') || [];
  if (!list) return [];
  const rows = (await db.select('core', 'tasks', `select=${DEAL_COLS}&list_id=eq.${list.id}&gone=eq.false&order=name.asc&limit=2000`) || []).filter((r) => !r.trashed_at);
  const links = company.clickup_account_id ? await db.select('core', 'task_links', `select=from_task_id&to_clickup_id=eq.${encodeURIComponent(company.clickup_account_id)}`) || [] : [];
  const mine = new Set(links.map((l) => l.from_task_id));
  return rows.map((r) => shapeDeal(r, mine.has(r.id))).sort((a, b) => b.mine - a.mine || a.name.localeCompare(b.name));
}

/** The projects a deal became, for its page in Sales. Quiet until sql/047 is applied. */
export async function dealProjects(dealId, db = DB) {
  try {
    const projects = await db.select('frontrow', 'statement_projects', `select=id,company_id,name,deal_type,closed_on,published_at&deal_id=eq.${dealId}&order=created_at.asc`) || [];
    if (!projects.length) return { ready: true, projects: [] };
    const ids = projects.map((p) => p.id);
    const [items, charges, companies] = await Promise.all([
      selectIn(db, 'frontrow', 'statement_items', 'select=id,project_id,billing,amount_cents&status=eq.published', 'project_id', ids, { order: 'id.asc' }),
      selectIn(db, 'frontrow', 'statement_charges', 'select=id,project_id,state,amount_cents&status=eq.published', 'project_id', ids, { order: 'id.asc' }),
      selectIn(db, 'frontrow', 'companies', 'select=id,name', 'id', projects.map((p) => p.company_id))
    ]);
    return {
      ready: true,
      projects: projects.map((p) => ({
        id: p.id, companyId: p.company_id, company: (companies.find((c) => c.id === p.company_id) || {}).name || '', name: p.name,
        type: p.deal_type, typeLabel: typeOf(p.deal_type).team, closed: Boolean(p.closed_on), live: Boolean(p.published_at),
        totals: totalsOf(items.filter((i) => i.project_id === p.id), charges.filter((c) => c.project_id === p.id))
      }))
    };
  } catch (e) {
    if (statementsMissing(e)) return { ready: false, projects: [] };
    throw e;
  }
}

/** The client accounts a deal's CRM accounts have in Frontrow, to start a project from the deal. */
export async function dealCompanies(accountIds, db = DB) {
  const ids = [...new Set(accountIds)].filter(Boolean).slice(0, 20);
  if (!ids.length) return [];
  const rows = await db.select('frontrow', 'companies', `select=id,name&clickup_account_id=in.(${ids.map((id) => encodeURIComponent(`"${id}"`)).join(',')})`) || [];
  return rows.map((c) => ({ id: c.id, name: c.name }));
}

/** Whether an account uses statements: switched on, or a project set up. */
export async function hasStatements(companyId, db = DB) {
  try {
    const [c] = await db.select('frontrow', 'companies', `select=statements_on&id=eq.${companyId}`) || [];
    if (c && c.statements_on) return true;
    return Boolean((await db.select('frontrow', 'statement_projects', `select=id&company_id=eq.${companyId}&limit=1`) || []).length);
  } catch (e) {
    if (statementsMissing(e)) return false;
    throw e;
  }
}

/* ---------- the Statement tab ---------- */

const staffItem = (i, names = new Map(), money = false) => ({
  // Who proposed a draft stays with the team; the note beside it can hold a price, so only managers get it (sql/048).
  draftedBy: i.drafted_by ? names.get(i.drafted_by) || 'An assistant' : '', teamNote: money ? i.team_note || '' : '',
  ...shapeItem(i), status: i.status, amount: i.amount_cents == null ? null : Number(i.amount_cents), agreedOn: i.agreed_on || null, billedOn: i.billed_on || null, paidOn: i.paid_on || null,
  invoiceRef: i.invoice_ref || '', invoiceUrl: i.invoice_url || '', fromPortfolio: Boolean(i.portfolio_item_id), sort: i.sort
});
const staffCharge = (c) => ({ ...shapeCharge(c), status: c.status, invoiceRef: c.invoice_ref || '', invoiceUrl: c.invoice_url || '', billedOn: c.billed_on || null, paidOn: c.paid_on || null });

/** Things a manager may want to look at before the client does. Plain sentences, worst first. */
function heads(project, deal, items, charges, totals) {
  const out = [];
  if (deal) {
    if (deal.lost) out.push(`Its deal, ${deal.name}, is marked lost.`);
    else if (!deal.won && charges.some((c) => c.status === 'published')) out.push(`Its deal, ${deal.name}, isn’t marked won yet.`);
    if (project.deal_type === 'lump_sum' && deal.amount && charges.length) {
      const base = charges.filter((c) => !['extra', 'credit'].includes(c.kind)).reduce((n, c) => n + Number(c.amount_cents), 0);
      if (base !== deal.amount) out.push(`The agreed lines add up to ${usd(base)}, and the deal says ${usd(deal.amount)}.`);
    }
  }
  if (project.deal_type === 'lump_sum' && !charges.length) out.push('No agreed price yet: add it under Agreed Money.');
  const wait = items.filter((i) => i.status === 'published' && i.billing === 'unpriced').length;
  if (wait && project.deal_type === 'as_you_go') out.push(`${wait} finished item${wait === 1 ? ' has' : 's have'} no agreed price, so ${wait === 1 ? 'it isn’t' : 'they aren’t'} owed.`);
  if (project.closed_on && totals.toBill > 0) out.push(`It’s closed with ${usd(totals.toBill)} agreed and not billed.`);
  return out;
}
const usd = (c) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(c / 100);

/** An account's Statement tab: the switch, its projects with every line, and what this person may do. */
export async function staffStatements(session, companyId, { db = DB, env = process.env } = {}) {
  const company = await loadVisibleCompany(session, companyId, db);
  const may = { edit: can(role(session), 'edit'), money: canMoney(session), deals: canUseSales(session) };
  let on, projects;
  try {
    const [c] = await db.select('frontrow', 'companies', `select=statements_on&id=eq.${company.id}`) || [];
    on = Boolean(c && c.statements_on);
    projects = await db.select('frontrow', 'statement_projects', `select=*&company_id=eq.${company.id}&order=created_at.desc&limit=200`) || [];
  } catch (e) {
    if (statementsMissing(e)) return { ready: false, company: { id: company.id, name: company.name, on: false }, projects: [], may };
    throw e;
  }
  const [items, charges, deals, people, [org], opens] = await Promise.all([
    selectAll(db, 'frontrow', 'statement_items', `select=*&company_id=eq.${company.id}&order=done_on.desc,id.asc`, { max: 20000 }),
    selectAll(db, 'frontrow', 'statement_charges', `select=*&company_id=eq.${company.id}&order=sort.asc,id.asc`, { max: 5000 }),
    may.deals && may.money ? dealsFor(company, db) : [],
    companyPeople(company.id, db),
    orgsByIds([company.organization_id], db),
    projects.length ? db.select('core', 'audit_log', `select=entity_id,at,detail&action=eq.statement.view&entity_id=in.(${projects.map((p) => p.id).join(',')})&order=at.desc&limit=500`) : []
  ]);
  const codes = [...new Set(items.map((i) => i.drafted_by).filter(Boolean))];
  const names = new Map(codes.length ? (await db.select('core', 'agents', `select=code,name&code=in.(${codes.join(',')})`) || []).map((a) => [a.code, a.name]) : []);
  const base = org ? portalBase(org, env) : null;
  const dealOf = new Map(deals.map((d) => [d.id, d]));
  const plan = (a, b) => String(a.month || a.due_on || '9999').localeCompare(String(b.month || b.due_on || '9999')) || a.sort - b.sort || String(a.created_at).localeCompare(String(b.created_at));
  return {
    ready: true,
    company: { id: company.id, name: company.name, on, active: company.active !== false },
    clients: people.length,
    projects: projects.map((p) => {
      const mine = items.filter((i) => i.project_id === p.id), lines = charges.filter((c) => c.project_id === p.id).sort(plan);
      const totals = totalsOf(mine.filter((i) => i.status === 'published'), lines.filter((c) => c.status === 'published'));
      const deal = (p.deal_id && dealOf.get(p.deal_id)) || null;
      const seen = (opens || []).find((o) => o.entity_id === p.id);
      return {
        id: p.id, name: p.name, intro: p.intro || '', type: p.deal_type, typeLabel: typeOf(p.deal_type).team, clientLabel: typeOf(p.deal_type).label,
        startedOn: p.started_on || null, closedOn: p.closed_on || null, published: Boolean(p.published_at),
        // The deal shows only to people who can use Sales.
        deal: may.deals ? deal : null, hasDeal: Boolean(p.deal_id),
        link: base ? `${base}#/statement/${p.id}` : null,
        opened: seen ? { at: seen.at, by: (seen.detail || {}).actor_email || '' } : null,
        totals, heads: may.money ? heads(p, deal, mine, lines, totals) : [],
        counts: { draft: mine.filter((i) => i.status === 'draft').length, in_review: mine.filter((i) => i.status === 'in_review').length, published: mine.filter((i) => i.status === 'published').length, hidden: mine.filter((i) => i.status === 'hidden').length },
        // The type is settled once the client has seen lines under it.
        typeLocked: mine.some(wasShown) || lines.some(wasShown),
        items: mine.sort((a, b) => String(b.done_on).localeCompare(String(a.done_on)) || a.sort - b.sort || String(a.id).localeCompare(String(b.id))).map((i) => staffItem(i, names, may.money)), charges: lines.map(staffCharge)
      };
    }),
    deals, types: DEAL_TYPES, kinds: CHARGE_KINDS, billing: BILLING, may
  };
}

/** What the client sees, for the team's preview (published lines only, even while the project isn't shared). */
export async function previewStatement(session, companyId, projectId, { db = DB } = {}) {
  const { project } = await loadProject(session, { companyId, projectId }, db);
  return clientStatement(project.id, project.company_id, { db, preview: true });
}

/* ---------- the switch and the project ---------- */

/** Statements on or off for an account ({ companyId, on }). Off hides every statement at once; nothing is lost. */
export async function setSwitch(session, b, { db = DB } = {}) {
  requireMoney(session, 'turn statements on or off');
  const company = await loadVisibleCompany(session, b.companyId, db);
  await saving(() => db.patch('frontrow', 'companies', `id=eq.${company.id}`, { statements_on: b.on === true }));
  await audit(db, session, b.on === true ? 'on' : 'off', company.id, {});
  return { on: b.on === true };
}

/** Adds or changes a project ({ companyId, projectId?, name, intro, type, startedOn, dealId, fromDeal? }).
 *  fromDeal: a new lump sum brings the deal's amount (and deposit) in as draft lines to check. */
export async function saveProject(session, b, { db = DB } = {}) {
  requireMoney(session, 'set up a project statement');
  const fields = {};
  if (!b.projectId || 'name' in b) fields.name = readText(b.name, 120, 'the project’s name', { need: true });
  if ('intro' in b) fields.intro = readText(b.intro, 600, 'the introduction');
  if ('startedOn' in b) fields.started_on = readDay(b.startedOn, 'it started');
  if (!b.projectId || 'type' in b) { if (!TYPE_IDS.includes(b.type)) throw bad('Choose how the money works.'); fields.deal_type = b.type; }
  let deal = null;
  if ('dealId' in b) {
    if (b.dealId) {
      if (!canUseSales(session)) throw bad('Only people who can use Sales link a deal.', 403);
      if (!UUID_RE.test(String(b.dealId))) throw bad('Choose a deal.');
      const [row] = await db.select('core', 'tasks', `select=${DEAL_COLS},list_id&id=eq.${b.dealId}&gone=eq.false`) || [];
      const [list] = row ? await db.select('core', 'lists', `select=kind&id=eq.${row.list_id}`) || [] : [];
      if (!row || !list || list.kind !== 'crm_pipeline') throw bad('That deal isn’t in the Pipeline.', 404);
      deal = shapeDeal(row, false);
    }
    fields.deal_id = b.dealId || null;
  }
  if (b.projectId) {
    const { company, project } = await loadProject(session, b, db);
    if (fields.deal_type && fields.deal_type !== project.deal_type) {
      const [seenItems, seenCharges] = await Promise.all(['statement_items', 'statement_charges'].map((t) => db.select('frontrow', t, `select=id&project_id=eq.${project.id}&limit=1`)));
      if ((seenItems || []).length || (seenCharges || []).length) throw bad('This project already has lines under that arrangement. Close it and start another project for the new one, so the client’s record stays true.', 409);
    }
    const [row] = await saving(() => db.patch('frontrow', 'statement_projects', `id=eq.${project.id}`, fields)) || [];
    await audit(db, session, 'project_edit', company.id, { project: project.id });
    return { project: row };
  }
  const company = await loadVisibleCompany(session, b.companyId, db);
  const [row] = await saving(() => db.insert('frontrow', 'statement_projects', { company_id: company.id, created_by: session.personId || null, ...fields })) || [];
  let lines = 0;
  if (b.fromDeal === true && deal && deal.amount && row.deal_type === 'lump_sum') {
    const agreed_on = deal.closedOn;
    const line = (kind, label, amount_cents, sort) => ({ project_id: row.id, company_id: company.id, kind, label, amount_cents, agreed_on, sort, created_by: session.personId || null });
    const split = deal.deposit && deal.deposit < deal.amount;
    const add = split ? [line('deposit', 'Deposit', deal.deposit, 0), line('final', 'Final payment', deal.amount - deal.deposit, 1)] : [line('price', 'Project price', deal.amount, 0)];
    await saving(() => db.insert('frontrow', 'statement_charges', add));
    lines = add.length;
  }
  await audit(db, session, 'project_add', company.id, { project: row.id, type: row.deal_type, deal: Boolean(row.deal_id) });
  return { project: row, lines };
}

/** Shares a project's statement or takes it back, closes or reopens it, or deletes one the client never saw. */
export async function projectState(session, b, { db = DB, now = Date.now() } = {}) {
  requireMoney(session);
  const { company, project } = await loadProject(session, b, db);
  const set = (fields) => saving(() => db.patch('frontrow', 'statement_projects', `id=eq.${project.id}`, fields));
  const did = String(b.to || '');
  if (did === 'share') await set({ published_at: project.published_at || new Date(now).toISOString(), published_by: session.personId || null });
  else if (did === 'unshare') await set({ published_at: null, published_by: null });
  else if (did === 'close') await set({ closed_on: readDay(b.on, 'it closed') || today(now) });
  else if (did === 'reopen') await set({ closed_on: null });
  else if (did === 'delete') {
    const kept = (await Promise.all(['statement_items', 'statement_charges'].map((t) => db.select('frontrow', t, `select=id&project_id=eq.${project.id}&published_at=not.is.null&limit=1`)))).flat().filter(Boolean);
    if (project.published_at || kept.length) throw bad('Only a project that never had anything published can be deleted. Close it, or stop sharing it, instead.', 409);
    await saving(() => db.remove('frontrow', 'statement_projects', `id=eq.${project.id}`));
  } else throw bad('Share it, stop sharing it, close it, reopen it or delete it.');
  await audit(db, session, `project_${did}`, company.id, { project: project.id });
  return { done: true };
}

/* ---------- finished items ---------- */

/** Which money states an item may take in this kind of project. */
export function billingChoices(type) {
  return { lump_sum: ['included', 'courtesy', 'unpriced', ...MONEY], monthly: ['included', 'courtesy', 'unpriced', ...MONEY], as_you_go: ['unpriced', 'courtesy', ...MONEY], courtesy: ['courtesy'] }[type] || [];
}

/** The money fields of an item for a billing state, checked against what it was. */
function billingFields(project, was, b, now) {
  const to = String(b.billing || (was ? was.billing : FIRST_BILLING[project.deal_type]));
  if (!billingChoices(project.deal_type).includes(to)) throw bad(project.deal_type === 'courtesy' ? 'Everything on a courtesy project is a courtesy. Start another project for paid work.' : 'That isn’t a choice for this project.', 409);
  const seen = wasShown(was);
  if (seen && ['courtesy', 'included'].includes(was.billing) && MONEY.includes(to)) throw bad(`The client has seen this as ${was.billing === 'courtesy' ? 'a courtesy' : 'included'}, so it can’t be charged for afterwards.`, 409);
  const given = 'amount' in b ? readCents(b.amount) : was && was.amount_cents != null ? Number(was.amount_cents) : null;
  if (seen && MONEY.includes(was.billing) && (given !== Number(was.amount_cents) || !MONEY.includes(to))) throw bad(`The client has seen this agreed price, so it stays. ${FIX}`, 409);
  const out = { billing: to, amount_cents: to === 'unpriced' ? null : given };
  if (MONEY.includes(to)) {
    if (given == null) throw bad('Give the price the client agreed to.');
    out.agreed_on = 'agreedOn' in b ? readDay(b.agreedOn, 'the client agreed to the price', { need: true }) : (was && was.agreed_on) || null;
    if (!out.agreed_on) throw bad('Give the day the client agreed to the price.');
    out.billed_on = to === 'agreed' ? null : ('billedOn' in b ? readDay(b.billedOn, 'it was billed') : was && was.billed_on) || today(now);
    out.paid_on = to === 'paid' ? ('paidOn' in b ? readDay(b.paidOn, 'it was paid') : was && was.paid_on) || today(now) : null;
    Object.assign(out, readInvoice(b));
  } else Object.assign(out, { agreed_on: null, billed_on: null, paid_on: null, invoice_ref: null, invoice_url: null });
  return out;
}

/** Adds a finished item (a draft) or changes one. Anyone on the account's team writes drafts;
 *  money, and anything the client can already see, is for managers. */
export async function saveItem(session, b, { db = DB, now = Date.now() } = {}) {
  requireEdit(session);
  const { company, project } = await loadProject(session, b, db);
  let was = null;
  if (b.id) {
    if (!UUID_RE.test(String(b.id))) throw bad('Choose an item.');
    [was] = await linesIn(db, 'statement_items', project, [b.id]);
    if (!was) throw bad('Item not found.', 404);
    if (was.status === 'published') requireMoney(session, 'change what the client can already see');
  }
  const fields = {};
  if (!was || 'title' in b) fields.title = readText(b.title, 160, 'the item’s name', { need: true });
  if ('detail' in b) fields.detail = readText(b.detail, 600, 'the details');
  if ('section' in b) fields.section = readText(b.section, 80, 'the section') || '';
  if (!was || 'doneOn' in b) fields.done_on = readDay(b.doneOn, 'it was finished', { need: true });
  const touches = ['billing', 'amount', 'agreedOn', 'billedOn', 'paidOn', 'invoiceRef', 'invoiceUrl'].some((k) => k in b);
  if (canMoney(session)) { if (!was || touches) Object.assign(fields, billingFields(project, was, b, now)); } else {
    if (touches) requireMoney(session, 'set prices');
    if (!was) fields.billing = FIRST_BILLING[project.deal_type];
  }
  if (was) {
    const [row] = await saving(() => db.patch('frontrow', 'statement_items', `id=eq.${was.id}`, fields)) || [];
    await audit(db, session, 'item_edit', company.id, { project: project.id, id: was.id, ...(touches ? { billing: row.billing } : {}) });
    return { item: staffItem(row) };
  }
  const [row] = await saving(() => db.insert('frontrow', 'statement_items', { project_id: project.id, company_id: company.id, created_by: session.personId || null, ...fields })) || [];
  await audit(db, session, 'item_add', company.id, { project: project.id, id: row.id });
  return { item: staffItem(row) };
}

/** One pasted line: "Dec 9 2026 | Section | Item | What it covers | 450" (tabs work too; only the item is needed). */
export function readRows(text, { day }) {
  const rows = [];
  for (const [n, raw] of String(text || '').split(/\r?\n/).entries()) {
    if (!raw.trim()) continue;
    const cells = raw.split(raw.includes('\t') ? '\t' : '|').map((c) => c.trim());
    const at = `Line ${n + 1}`;
    let on = day;
    const t = /^\d{4}-\d{2}-\d{2}$/.test(cells[0]) ? Date.parse(`${cells[0]}T12:00:00Z`) : /\d{4}$/.test(cells[0]) && /^([A-Za-z]{3,9}\.? \d{1,2},? \d{4}|\d{1,2}\/\d{1,2}\/\d{4})$/.test(cells[0]) ? Date.parse(`${cells[0]} 12:00:00 UTC`) : NaN;
    if (!Number.isNaN(t)) { on = new Date(t).toISOString().slice(0, 10); cells.shift(); }
    const [section, title, detail, amount] = cells.length === 1 ? ['', cells[0]] : cells;
    if (!title) throw bad(`${at} has no item name.`);
    if (cells.length > 4) throw bad(`${at} has too many columns. Use: date, section, item, details, amount.`);
    if (title.length > 160 || (section || '').length > 80 || (detail || '').length > 600) throw bad(`${at} is too long. Keep the item under 160 characters, the section under 80 and the details under 600.`);
    let cents = null;
    try { cents = readCents(amount); } catch { throw bad(`${at}: “${String(amount).slice(0, 30)}” isn’t an amount.`); }
    rows.push({ done_on: on, section: section || '', title, detail: detail || null, amount_cents: cents });
  }
  if (!rows.length) throw bad('Paste at least one item, one per line.');
  if (rows.length > 300) throw bad('Paste up to 300 items at a time.');
  return rows;
}

/** Many items at once, pasted from a sheet or a list ({ projectId, text }). They come in as drafts. */
export async function pasteItems(session, b, { db = DB, now = Date.now() } = {}) {
  requireEdit(session);
  const { company, project } = await loadProject(session, b, db);
  const rows = readRows(b.text, { day: today(now) });
  const priced = rows.some((r) => r.amount_cents != null);
  if (priced) {
    requireMoney(session, 'set prices');
    if (project.deal_type !== 'courtesy') throw bad('Amounts can be pasted on courtesy projects only, as what the work is worth. On paid work, price each item with the day the client agreed.');
  }
  const [last] = await db.select('frontrow', 'statement_items', `select=sort&project_id=eq.${project.id}&order=sort.desc&limit=1`) || [];
  const from = last ? last.sort + 1 : 0;
  await saving(() => db.insert('frontrow', 'statement_items', rows.map((r, n) => ({ project_id: project.id, company_id: company.id, billing: FIRST_BILLING[project.deal_type], sort: from + n, created_by: session.personId || null, ...r }))));
  await audit(db, session, 'items_paste', company.id, { project: project.id, count: rows.length });
  return { added: rows.length };
}

/** Portfolio pieces that aren't on this project's statement yet, newest first. */
export async function portfolioChoices(session, companyId, projectId, { db = DB } = {}) {
  requireEdit(session);
  const { company, project } = await loadProject(session, { companyId, projectId }, db);
  const [pieces, used] = await Promise.all([
    db.select('frontrow', 'portfolio_items', `select=id,title,impact,kind,done_on,status&company_id=eq.${company.id}&part_of=is.null&status=neq.hidden&order=done_on.desc&limit=500`),
    selectAll(db, 'frontrow', 'statement_items', `select=portfolio_item_id&company_id=eq.${company.id}&portfolio_item_id=not.is.null&order=id.asc`)
  ]);
  const on = new Set(used.map((u) => u.portfolio_item_id));
  return { project: project.id, pieces: (pieces || []).filter((p) => !on.has(p.id)).map((p) => ({ id: p.id, title: p.title, detail: p.impact || '', kind: p.kind, doneOn: p.done_on, published: p.status === 'published' })) };
}

/** Brings portfolio pieces in as draft items ({ projectId, ids, section? }). A piece goes on one statement once. */
export async function addPieces(session, b, { db = DB } = {}) {
  requireEdit(session);
  const { pieces } = await portfolioChoices(session, b.companyId, b.projectId, { db });
  const { company, project } = await loadProject(session, b, db);
  const want = new Set(idsOf(b.ids, 300));
  const section = readText(b.section, 80, 'the section') || '';
  const rows = pieces.filter((p) => want.has(p.id)).map((p, n) => ({ project_id: project.id, company_id: company.id, section, title: p.title, detail: p.detail || null, done_on: p.doneOn, billing: FIRST_BILLING[project.deal_type], portfolio_item_id: p.id, sort: n, created_by: session.personId || null }));
  if (!rows.length) throw bad('Those pieces are already on a statement.');
  await saving(() => db.insert('frontrow', 'statement_items', rows));
  await audit(db, session, 'items_portfolio', company.id, { project: project.id, count: rows.length });
  return { added: rows.length };
}

/** Publishes items, sends them for approval, hides them or takes them back to drafts ({ projectId, ids, status }). */
export async function itemStatus(session, b, { db = DB, env = process.env, now = Date.now() } = {}) {
  requireEdit(session);
  const status = String(b.status || '');
  if (!['published', 'in_review', 'hidden', 'draft'].includes(status)) throw bad('Publish, send for approval, hide or return to drafts.');
  if (status === 'published') requireMoney(session, 'publish a statement’s items. Use Send for Approval');
  const { company, project } = await loadProject(session, b, db);
  const rows = (await linesIn(db, 'statement_items', project, idsOf(b.ids))).filter((i) => i.status !== status);
  if (rows.some((i) => i.status === 'published')) {
    requireMoney(session, 'take back what the client can already see');
    if (rows.some((i) => i.status === 'published' && ['billed', 'paid'].includes(i.billing))) throw bad('A billed or paid item stays on the statement. Add a credit under Agreed Money if it needs correcting.', 409);
  }
  const at = new Date(now).toISOString(), by = session.personId || null;
  const change = status === 'published' ? { status, published_at: at, published_by: by } : status === 'in_review' ? { status, submitted_at: at, submitted_by: by } : { status };
  // published_at stays when an item is taken back: work once shown as a courtesy or included is never charged for later.
  for (let n = 0; n < rows.length; n += 100) await saving(() => db.patch('frontrow', 'statement_items', `id=in.(${rows.slice(n, n + 100).map((i) => i.id).join(',')})`, change));
  if (status === 'in_review' && rows.length) await askApproval(company, rows.length, session, { db, env });
  await audit(db, session, `items_${status}`, company.id, { project: project.id, count: rows.length });
  return { changed: rows.length };
}

async function askApproval(company, n, session, { db, env }) {
  try {
    const access = await db.select('core', 'tool_access', 'select=person_id&tool=eq.frontrow&role=in.(manager,super_admin)') || [];
    const ids = [...new Set(access.map((a) => a.person_id))].filter((id) => id !== session.personId);
    if (ids.length) await notify(ids, { kind: 'work', title: `Statement items to approve: ${company.name}`, body: `${session.fullName || 'The account’s team'} sent ${n} item${n === 1 ? '' : 's'} for approval.`, url: `/#/clients/${company.id}/statement` }, { db, env });
  } catch (e) { console.error('statement approval notice failed', e && e.message); }
}

/** Moves agreed items along together: billed (with the invoice they're on), paid, or back a step ({ projectId, ids, billing, on?, invoiceRef?, invoiceUrl? }). */
export async function itemBilling(session, b, { db = DB, now = Date.now() } = {}) {
  requireMoney(session, 'change what is billed or paid');
  const to = String(b.billing || '');
  if (!MONEY.includes(to)) throw bad('Mark items as agreed, billed or paid.');
  const { company, project } = await loadProject(session, b, db);
  const rows = await linesIn(db, 'statement_items', project, idsOf(b.ids));
  if (rows.some((i) => !MONEY.includes(i.billing))) throw bad('Only items with an agreed price can be billed. Set the price and the day it was agreed first.', 409);
  for (const i of rows) await saving(() => db.patch('frontrow', 'statement_items', `id=eq.${i.id}`, stepFields(i, i.billing, to, b, now, 'billing')));
  await audit(db, session, `items_${to}`, company.id, { project: project.id, count: rows.length, ref: b.invoiceRef ? clean(b.invoiceRef, 80) : undefined });
  return { changed: rows.length };
}

function stepFields(row, was, to, b, now, key) {
  const on = readDay(b.on, 'it happened') || today(now);
  return {
    [key]: to,
    billed_on: to === 'agreed' ? null : was === 'agreed' ? on : row.billed_on || on,
    paid_on: to === 'paid' ? on : null,
    ...(to === 'agreed' ? { invoice_ref: null, invoice_url: null } : readInvoice(b))
  };
}

export async function deleteItem(session, b, { db = DB } = {}) {
  requireEdit(session);
  const { company, project } = await loadProject(session, b, db);
  const rows = await linesIn(db, 'statement_items', project, idsOf(b.ids || [b.id]));
  if (rows.some(wasShown)) throw bad('The client has seen that, so it stays on record. Hide it instead.', 409);
  for (const i of rows) await saving(() => db.remove('frontrow', 'statement_items', `id=eq.${i.id}`));
  await audit(db, session, 'items_delete', company.id, { project: project.id, count: rows.length });
  return { deleted: rows.length };
}

/* ---------- agreed money that isn't one item ---------- */

/** Adds an agreed line or changes a draft ({ projectId, id?, kind, label, note, month, amount, agreedOn, dueOn }). */
export async function saveCharge(session, b, { db = DB } = {}) {
  requireMoney(session, 'set agreed money');
  const { company, project } = await loadProject(session, b, db);
  if (project.deal_type === 'courtesy') throw bad('A courtesy project has nothing to pay. Start another project for paid work.', 409);
  let was = null;
  if (b.id) {
    if (!UUID_RE.test(String(b.id))) throw bad('Choose a line.');
    [was] = await linesIn(db, 'statement_charges', project, [b.id]);
    if (!was) throw bad('Line not found.', 404);
  }
  const seen = wasShown(was);
  const f = {};
  if (!was || 'kind' in b) { if (!Object.hasOwn(CHARGE_KINDS, b.kind)) throw bad('Choose what kind of line it is.'); f.kind = b.kind; }
  const kind = f.kind || was.kind;
  if (kind === 'monthly' && project.deal_type !== 'monthly') throw bad('Months are for monthly projects.');
  if (!was || 'month' in b || 'kind' in b) {
    if (kind === 'monthly') {
      const m = /^(\d{4})-(\d{2})(-\d{2})?$/.exec(String(b.month || (was && was.month) || ''));
      if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw bad('Choose the month.');
      f.month = `${m[1]}-${m[2]}-01`;
    } else f.month = null;
  }
  if (!was || 'label' in b) f.label = readText(b.label, 120, 'the line’s name', { need: true });
  if ('note' in b) f.note = readText(b.note, 300, 'the note');
  if (!was || 'amount' in b) { f.amount_cents = readCents(b.amount, { negative: kind === 'credit' }); if (f.amount_cents == null) throw bad('Give the amount.'); }
  else if ('kind' in b) f.amount_cents = Math.abs(Number(was.amount_cents)) * (kind === 'credit' ? -1 : 1);
  if ('agreedOn' in b) f.agreed_on = readDay(b.agreedOn, 'it was agreed', { need: seen });
  if ('dueOn' in b) f.due_on = readDay(b.dueOn, 'it’s due');
  if (seen && (('amount_cents' in f && f.amount_cents !== Number(was.amount_cents)) || (f.kind && f.kind !== was.kind) || ('month' in f && f.month !== (was.month || null)))) throw bad('The client has seen this amount, so it stays. Correct it with another line: a credit if it was too high, an extra if it was too low.', 409);
  const taken = (e) => { if (e && /23505|duplicate/.test(String(e.body || e.message || ''))) throw bad('That month is already on this statement.', 409); throw e; };
  const [row] = await saving(() => (was ? db.patch('frontrow', 'statement_charges', `id=eq.${was.id}`, f) : db.insert('frontrow', 'statement_charges', { project_id: project.id, company_id: company.id, created_by: session.personId || null, ...f })).catch(taken)) || [];
  await audit(db, session, was ? 'charge_edit' : 'charge_add', company.id, { project: project.id, id: row.id, kind: row.kind, amount_cents: Number(row.amount_cents) });
  return { charge: staffCharge(row) };
}

/** Publishes an agreed line, takes it back, moves it along, or deletes a draft ({ projectId, ids, to, on?, invoiceRef?, invoiceUrl? }). */
export async function chargeState(session, b, { db = DB, now = Date.now() } = {}) {
  requireMoney(session, 'set agreed money');
  const { company, project } = await loadProject(session, b, db);
  const to = String(b.to || '');
  const rows = await linesIn(db, 'statement_charges', project, idsOf(b.ids || [b.id]));
  if (!rows.length) throw bad('Line not found.', 404);
  if (to === 'publish') {
    if (rows.some((c) => !c.agreed_on)) throw bad('Give the day the client agreed to it first.', 409);
    for (const c of rows) await saving(() => db.patch('frontrow', 'statement_charges', `id=eq.${c.id}`, { status: 'published', published_at: c.published_at || new Date(now).toISOString(), published_by: session.personId || null }));
  } else if (to === 'draft' || to === 'delete') {
    if (rows.some((c) => c.status === 'published' && c.state !== 'agreed')) throw bad('A billed or paid line stays on the statement. Add a credit if it needs correcting.', 409);
    if (to === 'delete' && rows.some(wasShown)) throw bad('The client has seen that, so it stays on record. Take it back to drafts instead, and they no longer see it.', 409);
    // published_at stays on a line that's taken back: it was shown, so its amount holds.
    for (const c of rows) await saving(() => (to === 'draft' ? db.patch('frontrow', 'statement_charges', `id=eq.${c.id}`, { status: 'draft' }) : db.remove('frontrow', 'statement_charges', `id=eq.${c.id}`)));
  } else if (MONEY.includes(to)) {
    if (rows.some((c) => c.status !== 'published')) throw bad('Publish the line before marking it billed or paid.', 409);
    for (const c of rows) await saving(() => db.patch('frontrow', 'statement_charges', `id=eq.${c.id}`, stepFields(c, c.state, to, b, now, 'state')));
  } else throw bad('Unknown step.');
  await audit(db, session, `charge_${to}`, company.id, { project: project.id, count: rows.length });
  return { changed: rows.length };
}
