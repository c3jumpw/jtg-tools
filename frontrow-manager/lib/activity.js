import { select } from './core.js';
import { selectIn } from './paging.js';
import { clickupConfig } from './clickup.js';
import { isEditLine } from './edit-line.js';

/* What happened with a client recently, from the CRM's records in MKC Core, to
 * start an update's notes ("Pull From the CRM" in the composer, and monthly
 * report drafts):
 *
 *   activity  notes on the client's account and its people's contact records:
 *             the calls, texts, emails and notes logged there
 *   done      CRM tasks for the account finished in the period
 *   open      CRM tasks for the account still open, with due dates
 *
 * Read only, and the same whether the lists live in MKC Core or still in
 * ClickUp: its copy here has both. Lines that say a record was changed (a
 * status, an amount, a phone number; lib/edit-line.js), task-created lines and
 * the portal's own [FRONTROW] notes are left out; messages and actions logged
 * as [LOG] lines stay, without the tag. A client with no account record
 * (manual or demo) has nothing. */

const NOISE = /^\[FRONTROW\]|^\[LOG\]\s*(Status\s*→|Task created)/i;
const MAX_CONTACTS = 8;
const MAX_ITEMS = 60;
const quoted = (ids) => ids.map((id) => encodeURIComponent(`"${id}"`)).join(',');

/** The account's CRM tasks: tied to it, or naming it in Related Account ID. */
async function accountTasks(account, db) {
  const lists = await db.select('core', 'lists', 'select=id&active=eq.true&kind=eq.crm_tasks') || [];
  if (!lists.length) return [];
  const rows = await db.select('core', 'tasks', `select=clickup_id,name,status,closed,due_at,clickup_closed_at,clickup_updated_at,custom_fields&list_id=in.(${lists.map((l) => l.id).join(',')})&gone=eq.false&limit=5000`) || [];
  const cid = String(account.clickup_id);
  const idField = clickupConfig().fields.relatedAccount;
  return rows.filter((r) => (r.custom_fields || []).some((f) => f && (Array.isArray(f.value) ? f.value.some((v) => String(v && typeof v === 'object' ? v.id : v) === cid) : (f.id === idField || /^related (account|acct) id$/i.test(String(f.name || ''))) && String(f.value || '').trim() === cid)));
}

/** @returns {Promise<{available:boolean, since:string, activity:Array, done:Array, open:Array, errors:string[]}>} */
export async function companyActivity(company, { days = 30, db = { select }, now = Date.now() } = {}) {
  const since = new Date(now - days * 86400000).toISOString();
  const result = { available: true, since, activity: [], done: [], open: [], errors: [] };
  if (!company.clickup_account_id) return result;
  const links = await db.select('frontrow', 'contact_companies', `select=contacts(full_name,clickup_contact_id)&company_id=eq.${company.id}`) || [];
  const people = links.map((l) => l.contacts).filter((c) => c && c.clickup_contact_id).slice(0, MAX_CONTACTS);
  const rows = await db.select('core', 'tasks', `select=id,clickup_id,name&gone=eq.false&clickup_id=in.(${quoted([company.clickup_account_id, ...people.map((p) => p.clickup_contact_id)])})`) || [];
  const account = rows.find((r) => r.clickup_id === company.clickup_account_id);
  if (rows.length) {
    const from = new Map(rows.map((r) => [r.id, r === account ? 'Account' : (people.find((p) => p.clickup_contact_id === r.clickup_id) || {}).full_name || r.name || 'Contact']));
    const said = await selectIn(db, 'core', 'task_comments', `select=id,task_id,author_name,body,posted_at&posted_at=gte.${encodeURIComponent(since)}`, 'task_id', rows.map((r) => r.id), { order: 'id.asc' });
    result.activity = said.map((c) => ({ at: c.posted_at, who: c.author_name || '', text: String(c.body || '').trim(), source: from.get(c.task_id) }))
      .filter((c) => c.text && !NOISE.test(c.text) && !isEditLine(c.text)).map((c) => ({ ...c, text: c.text.replace(/^\[LOG\]\s*/i, '') }))
      .sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, MAX_ITEMS);
  }
  if (account) {
    const link = (t) => `#/crm-tasks/${encodeURIComponent(t.clickup_id)}`;
    for (const t of await accountTasks(account, db)) {
      if (!t.closed) { result.open.push({ name: t.name, due: t.due_at || null, status: t.status || '', url: link(t) }); continue; }
      const at = t.clickup_closed_at || t.clickup_updated_at;
      if (at && Date.parse(at) >= Date.parse(since)) result.done.push({ name: t.name, at, url: link(t) });
    }
  }
  result.done.sort((a, b) => (a.at < b.at ? 1 : -1));
  result.open.sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9')));
  return result;
}

const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) : '');

/** Plain-text notes from an activity result, for the composer's notes box. */
export function activityToNotes(a, { title = '' } = {}) {
  const parts = [];
  if (title) parts.push(title);
  if (a.done.length) parts.push(`Work completed:\n${a.done.map((t) => `- ${t.name} (${day(t.at)})`).join('\n')}`);
  if (a.activity.length) parts.push(`Conversations and notes:\n${a.activity.map((c) => `- ${day(c.at)}, ${c.source}: ${c.text.replace(/\s+/g, ' ').slice(0, 400)}`).join('\n')}`);
  if (a.open.length) parts.push(`Coming up:\n${a.open.map((t) => `- ${t.name}${t.due ? ` (due ${day(t.due)})` : ''}`).join('\n')}`);
  return parts.join('\n\n');
}
