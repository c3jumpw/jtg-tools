import { select } from './core.js';
import { cu, clickupConfig, clickupAvailable, taskUrl } from './clickup.js';

/* What happened with a client recently, from ClickUp, to start an update's
 * notes ("Pull from ClickUp" in the composer, and monthly report drafts):
 *
 *   activity  comments on the client's account and its people's contact
 *             records: the calls, texts, emails and notes the CRM logs
 *   done      CRM tasks for the account finished in the period
 *   open      CRM tasks for the account still open, with due dates
 *
 * Read only. The CRM's status-change and task-created lines and Frontrow's
 * own [FRONTROW] notes are left out; CRM messages and actions logged as
 * [LOG] lines stay, without the tag. A client without ClickUp ids (manual or
 * demo) has nothing. */

const NOISE = /^\[FRONTROW\]|^\[LOG\]\s*(Status\s*→|Task created)/i;

const MAX_CONTACTS = 8;
const MAX_ITEMS = 60;

const toIso = (ms) => (ms && !Number.isNaN(Number(ms)) ? new Date(Number(ms)).toISOString() : null);

async function comments(taskId, since, source, opts) {
  try {
    const res = await cu(`/task/${encodeURIComponent(taskId)}/comment`, opts);
    return ((res && res.comments) || [])
      .map((c) => ({ at: toIso(c.date), who: (c.user && (c.user.username || c.user.email)) || '', text: String(c.comment_text || '').trim(), source }))
      .filter((c) => c.at && c.at >= since && c.text && !NOISE.test(c.text))
      .map((c) => ({ ...c, text: c.text.replace(/^\[LOG\]\s*/i, '') }));
  } catch (e) {
    console.error('activity comments failed', taskId, e.message);
    return [];
  }
}

async function accountTasks(accountId, opts) {
  const cfg = clickupConfig(opts.env);
  const filter = encodeURIComponent(JSON.stringify([{ field_id: cfg.fields.relatedAccount, operator: '=', value: accountId }]));
  const out = [];
  for (let page = 0; page < 5; page++) {
    const res = await cu(`/list/${cfg.lists.tasks}/task?include_closed=true&subtasks=true&page=${page}&custom_fields=${filter}`, opts);
    out.push(...((res && res.tasks) || []));
    if (!res || res.last_page !== false) break;
  }
  return out;
}

/** @returns {Promise<{available:boolean, since:string, activity:Array, done:Array, open:Array, errors:string[]}>} */
export async function companyActivity(company, { days = 30, env = process.env, fetchImpl = fetch, db = { select }, now = Date.now() } = {}) {
  const since = new Date(now - days * 86400000).toISOString();
  const result = { available: clickupAvailable(env), since, activity: [], done: [], open: [], errors: [] };
  if (!result.available || !company.clickup_account_id) return result;
  const opts = { env, fetchImpl };

  const links = await db.select('frontrow', 'contact_companies', `select=contacts(full_name,clickup_contact_id)&company_id=eq.${company.id}`) || [];
  const people = links.map((l) => l.contacts).filter((c) => c && c.clickup_contact_id).slice(0, MAX_CONTACTS);
  const batches = await Promise.all([
    comments(company.clickup_account_id, since, 'Account', opts),
    ...people.map((p) => comments(p.clickup_contact_id, since, p.full_name || 'Contact', opts))
  ]);
  result.activity = batches.flat().sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, MAX_ITEMS);

  try {
    for (const t of await accountTasks(company.clickup_account_id, opts)) {
      const closed = t.status && ['closed', 'done'].includes(t.status.type);
      const doneAt = toIso(t.date_done || t.date_closed);
      if (closed) { if (doneAt && doneAt >= since) result.done.push({ name: t.name, at: doneAt, url: taskUrl(t.id) }); }
      else result.open.push({ name: t.name, due: toIso(t.due_date), status: (t.status && t.status.status) || '', url: taskUrl(t.id) });
    }
  } catch (e) {
    result.errors.push(`Couldn’t read the CRM tasks: ${e.message}`);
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
