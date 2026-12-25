import { select, UUID_RE } from './core.js';

/* Frontrow — a project statement as its client sees it (sql/047).
 * Shared by Frontrow (the client's Statement page) and Frontrow Manager (its
 * "Client View" and totals); copied, and a test keeps the copies identical.
 *
 * A statement is a running record of a project: the work finished, and what
 * was agreed, billed and paid. It is not an invoice, and it never bills.
 *
 * What is owed comes only from amounts the client agreed to (an item or a
 * charge that is agreed, billed or paid). Finished work with no agreed price
 * is listed and never counted.
 *
 * Only what clientStatement() returns ever leaves for the portal. It leaves
 * out drafts, the deal behind the project, who did what on the team, and the
 * amount on work that is included in a price. */

const DB = { select };

export const DEAL_TYPES = [
  { id: 'lump_sum', label: 'Fixed price', team: 'Lump sum', hint: 'One agreed total. Finished items show as included; extra work gets its own price first.', note: 'The total was agreed up front. Items marked Included are covered by it, and any extra work gets its own price first.' },
  { id: 'as_you_go', label: 'Pay as you go', team: 'As you go', hint: 'Each item has its own price, agreed before it counts.', note: 'Each item has its own price, agreed before it counts.' },
  { id: 'monthly', label: 'Monthly plan', team: 'Monthly', hint: 'A fee each month. Items show what the month covered.', note: 'One fee a month. Items marked Included are what it covered.' },
  { id: 'courtesy', label: 'Courtesy work', team: 'Courtesy', hint: 'No charge. Items can show what they’re worth, with a matching credit.', note: 'This work is provided as a courtesy, with nothing to pay.' }
];
export const typeOf = (id) => DEAL_TYPES.find((t) => t.id === id) || DEAL_TYPES[0];

// How an item's or a charge's money stands, in the client's words.
export const BILLING = {
  unpriced: 'No price set',
  included: 'Included',
  courtesy: 'Courtesy',
  agreed: 'Agreed, not billed yet',
  billed: 'Billed',
  paid: 'Paid'
};
export const MONEY = ['agreed', 'billed', 'paid'];

/** Is this the answer Supabase gives while sql/047 isn't applied yet? */
export const statementsMissing = (e) => Boolean(e && (e.status === 404 || e.status === 400) && /PGRST20[45]|42703|42P01|does not exist|column/i.test(String(e.body || e.message || '')));

const cents = (v) => { const n = Number(v); return Number.isSafeInteger(n) ? n : 0; };

/** A project's money, from its published lines. All in cents.
 *  agreed = billed + toBill; billed = paid + due. A credit takes away from whatever it is part of. */
export function totalsOf(items, charges) {
  const t = { agreed: 0, billed: 0, paid: 0, due: 0, toBill: 0, worth: 0, credit: 0, items: items.length, courtesy: 0, priced: 0, unpriced: 0 };
  const money = (state, amount) => {
    t.agreed += amount;
    if (state === 'agreed') t.toBill += amount;
    else { t.billed += amount; if (state === 'paid') t.paid += amount; else t.due += amount; }
  };
  for (const c of charges) money(c.state, cents(c.amount_cents));
  for (const i of items) {
    if (MONEY.includes(i.billing)) money(i.billing, cents(i.amount_cents));
    else if (i.billing === 'courtesy') { t.courtesy++; if (i.amount_cents != null) { t.priced++; t.worth += cents(i.amount_cents); } }
    else if (i.billing === 'unpriced') t.unpriced++;
  }
  t.credit = -t.worth || 0;
  return t;
}

async function allRows(db, table, query) {
  const out = [];
  for (let off = 0; off < 10000; off += 1000) {
    const rows = await db.select('frontrow', table, `${query}&limit=1000&offset=${off}`) || [];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

const PROJECT_COLS = 'id,company_id,name,intro,deal_type,started_on,closed_on,published_at';
const ITEM_COLS = 'id,project_id,section,title,detail,done_on,billing,amount_cents,agreed_on,billed_on,paid_on,invoice_ref,invoice_url,sort,published_at,updated_at';
const CHARGE_COLS = 'id,project_id,kind,label,note,month,amount_cents,agreed_on,due_on,state,billed_on,paid_on,invoice_ref,invoice_url,sort,published_at,updated_at';

const latest = (...days) => days.filter(Boolean).map((d) => new Date(d).toISOString()).sort().at(-1) || null;
const invoiceOf = (row, state) => (['billed', 'paid'].includes(state) && (row.invoice_ref || row.invoice_url) ? { ref: row.invoice_ref || '', url: row.invoice_url || null } : null);

/** One item for the client. The amount on included work is the team's own note, so it stays here. */
export function shapeItem(i) {
  const shows = MONEY.includes(i.billing) || (i.billing === 'courtesy' && i.amount_cents != null);
  return {
    id: i.id, section: i.section || '', title: i.title, detail: i.detail || '', doneOn: i.done_on,
    billing: i.billing, billingLabel: BILLING[i.billing] || '', amount: shows ? cents(i.amount_cents) : null,
    agreedOn: MONEY.includes(i.billing) ? i.agreed_on || null : null,
    billedOn: ['billed', 'paid'].includes(i.billing) ? i.billed_on || null : null, paidOn: i.billing === 'paid' ? i.paid_on || null : null,
    invoice: invoiceOf(i, i.billing), publishedAt: i.published_at || null
  };
}
export function shapeCharge(c) {
  return {
    id: c.id, kind: c.kind, label: c.label, note: c.note || '', month: c.month || null, amount: cents(c.amount_cents),
    agreedOn: c.agreed_on || null, dueOn: c.due_on || null, state: c.state, stateLabel: c.kind === 'credit' ? { agreed: 'Agreed credit', billed: 'Credited', paid: 'Refunded' }[c.state] : BILLING[c.state],
    billedOn: c.state === 'agreed' ? null : c.billed_on || null, paidOn: c.state === 'paid' ? c.paid_on || null : null,
    invoice: invoiceOf(c, c.state), publishedAt: c.published_at || null
  };
}

const byDay = (a, b) => String(b.done_on).localeCompare(String(a.done_on)) || (a.sort || 0) - (b.sort || 0) || String(a.id).localeCompare(String(b.id));
const byPlan = (a, b) => String(a.month || a.due_on || '9999').localeCompare(String(b.month || b.due_on || '9999')) || (a.sort || 0) - (b.sort || 0) || String(a.id).localeCompare(String(b.id));

/** The statement a client sees, from a project and its published lines. */
export function shapeStatement(project, items, charges) {
  const type = typeOf(project.deal_type);
  return {
    project: {
      id: project.id, name: project.name, intro: project.intro || '', type: type.id, typeLabel: type.label, typeNote: type.note,
      startedOn: project.started_on || null, closedOn: project.closed_on || null, open: !project.closed_on
    },
    totals: totalsOf(items, charges),
    items: [...items].sort(byDay).map(shapeItem),
    charges: [...charges].sort(byPlan).map(shapeCharge),
    updatedAt: latest(project.published_at, ...items.map((i) => i.updated_at || i.published_at), ...charges.map((c) => c.updated_at || c.published_at))
  };
}

/** Published lines of some projects. company_id is part of every query, so a line can only come from its own account. */
async function linesOf(db, companyId, ids) {
  if (!ids.length) return { items: [], charges: [] };
  const where = `company_id=eq.${companyId}&project_id=in.(${ids.join(',')})&status=eq.published&order=id.asc`;
  const [items, charges] = await Promise.all([
    allRows(db, 'statement_items', `select=${ITEM_COLS}&${where}`),
    allRows(db, 'statement_charges', `select=${CHARGE_COLS}&${where}`)
  ]);
  return { items, charges };
}

/** Which of these accounts have a statement their clients can open. */
export async function companiesWithStatements(companyIds, db = DB) {
  const ids = [...new Set(companyIds)].filter((id) => UUID_RE.test(String(id)));
  if (!ids.length) return new Set();
  try {
    const on = await db.select('frontrow', 'companies', `select=id&statements_on=eq.true&id=in.(${ids.join(',')})`) || [];
    if (!on.length) return new Set();
    const rows = await db.select('frontrow', 'statement_projects', `select=company_id&published_at=not.is.null&company_id=in.(${on.map((c) => c.id).join(',')})`) || [];
    return new Set(rows.map((r) => r.company_id));
  } catch (e) {
    if (statementsMissing(e)) return new Set();
    throw e;
  }
}

/** Every published statement of an account, newest project first, with its totals. The caller has checked the account. */
export async function clientStatements(companyId, { db = DB } = {}) {
  if (!(await companiesWithStatements([companyId], db)).has(companyId)) return { statements: [] };
  const projects = await db.select('frontrow', 'statement_projects', `select=${PROJECT_COLS}&company_id=eq.${companyId}&published_at=not.is.null&order=created_at.desc&limit=200`) || [];
  const { items, charges } = await linesOf(db, companyId, projects.map((p) => p.id));
  const all = projects.map((p) => {
    const s = shapeStatement(p, items.filter((i) => i.project_id === p.id), charges.filter((c) => c.project_id === p.id));
    return { ...s.project, totals: s.totals, updatedAt: s.updatedAt };
  });
  return { statements: [...all.filter((s) => s.open), ...all.filter((s) => !s.open)] };
}

/** Which account a statement belongs to, if clients may open it at all; else null. */
export async function statementCompany(id, db = DB) {
  if (!UUID_RE.test(String(id || ''))) return null;
  try {
    const [p] = await db.select('frontrow', 'statement_projects', `select=company_id&id=eq.${id}&published_at=not.is.null`) || [];
    if (!p || !(await companiesWithStatements([p.company_id], db)).has(p.company_id)) return null;
    return p.company_id;
  } catch (e) {
    if (statementsMissing(e)) return null;
    throw e;
  }
}

/** One statement in full. The caller has checked that this person belongs to companyId. */
export async function clientStatement(id, companyId, { db = DB, preview = false } = {}) {
  const [project] = await db.select('frontrow', 'statement_projects', `select=${PROJECT_COLS}&id=eq.${id}&company_id=eq.${companyId}${preview ? '' : '&published_at=not.is.null'}`) || [];
  if (!project) return null;
  const { items, charges } = await linesOf(db, companyId, [project.id]);
  return shapeStatement(project, items, charges);
}
