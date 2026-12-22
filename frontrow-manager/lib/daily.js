import { select, insert, patch } from './core.js';
import { sendEmail, digestEmail, staffEmail, undeliverable } from './mail.js';
import { orgsByIds, portalBase, activeCompaniesFor } from './directory.js';
import { companyStaff, managerUrl } from './notify.js';
import { dueInfo, CADENCES } from './rhythm.js';
import { getSettings } from './settings.js';
import { companyActivity, activityToNotes } from './activity.js';
import { sendWorkReminders } from './work-reminders.js';
import { clickupAvailable } from './clickup.js';
import { commentPass } from './mirror.js';
import { portfolioDaily } from './portfolio.js';
import { ensureRepos } from './portfolio-github.js';
import { ensureCompanies } from './sync.js';

/* The daily job (api/daily.js, Vercel cron). Three things, each skipped
 * when switched off in Settings → Notifications:
 *
 *   reminders  each team member gets one email listing their clients whose
 *              update is overdue or due within two days (at most every three
 *              days per client)
 *   digests    on the chosen weekday, people who asked for a weekly summary
 *              get one listing the week's new updates
 *   reports    on the chosen day of the month, clients marked "monthly
 *              report" get a report draft whose notes are pulled from
 *              ClickUp, and their team is told it's ready
 *   work       each person gets one email of their Work items overdue or
 *              due today (lib/work-reminders.js); off until switched on
 *   accounts   every CRM account has a Frontrow account, so every account
 *              has a page and a portfolio (lib/sync.js ensureCompanies)
 *   repos      with GITHUB_REPOS_TOKEN set, each active account without
 *              one gets its own private repository (even one that brings
 *              its own), up to 20 a day
 *              (lib/portfolio-github.js ensureRepos)
 *   portfolio  drafts from finished Work, the assistants' files and GitHub
 *              folders; on Mondays, publishing or a reminder to publish; the
 *              monthly recap (lib/portfolio.js). Always on.
 *
 * Every step is best effort and counted; one failure never stops the rest. */

const DAY = 86400000;
const DB = { select, insert, patch };
const nyParts = (now) => {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
  const p = Object.fromEntries(f.formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  return { weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), day: Number(p.day), month: p.month, year: p.year };
};

export async function sendReminders({ db = DB, env = process.env, now = Date.now() } = {}) {
  const out = { clients: 0, emails: 0 };
  const companies = await db.select('frontrow', 'companies', 'select=id,name,cadence,reminded_at,primary_owner_person_id,demo&active=eq.true&cadence=neq.none') || [];
  if (!companies.length) return out;
  const overview = await db.select('frontrow', 'company_overview', `select=company_id,last_published_at&company_id=in.(${companies.map((c) => c.id).join(',')})`) || [];
  const last = Object.fromEntries(overview.map((o) => [o.company_id, o.last_published_at]));
  const byPerson = new Map();
  for (const c of companies) {
    const d = dueInfo(c.cadence, last[c.id], now);
    if (d.state !== 'overdue' && d.state !== 'soon') continue;
    if (c.reminded_at && now - new Date(c.reminded_at).getTime() < 3 * DAY) continue;
    const staff = await companyStaff(c, db);
    if (!staff.length) continue;
    out.clients++;
    const label = (CADENCES.find((x) => x.id === c.cadence) || {}).label || c.cadence;
    const line = `${c.name}: ${d.state === 'overdue' ? (d.daysLeft === null ? 'no update yet' : `overdue by ${-d.daysLeft} day${d.daysLeft === -1 ? '' : 's'}`) : (d.daysLeft <= 0 ? 'due today' : `due in ${d.daysLeft} day${d.daysLeft === 1 ? '' : 's'}`)} (${label.toLowerCase()})`;
    for (const p of staff) {
      if (!byPerson.has(p.email)) byPerson.set(p.email, []);
      byPerson.get(p.email).push(line);
    }
    await db.patch('frontrow', 'companies', `id=eq.${c.id}`, { reminded_at: new Date(now).toISOString() });
  }
  for (const [to, lines] of byPerson) {
    const mail = staffEmail({ title: `Client updates due: ${lines.length}`, intro: 'These clients are due an update, going by the rhythm set for them:', lines, url: `${managerUrl(env)}/#/dashboard`, label: 'Open the Dashboard' }, env);
    if (!(await sendEmail({ to, ...mail, from: env.STAFF_FROM_EMAIL || env.FROM_EMAIL }, env))) out.emails++;
  }
  return out;
}

export async function sendDigests({ db = DB, env = process.env, now = Date.now() } = {}) {
  const out = { people: 0, emails: 0 };
  const prefs = await db.select('frontrow', 'notification_prefs', 'select=contact_id,last_digest_at,email_enabled&email_mode=eq.weekly') || [];
  for (const pref of prefs) {
    if (pref.email_enabled === false) continue;
    if (pref.last_digest_at && now - new Date(pref.last_digest_at).getTime() < 6 * DAY) continue;
    const [contact] = await db.select('frontrow', 'contacts', `select=id,email,active&id=eq.${pref.contact_id}`) || [];
    if (!contact || contact.active === false || undeliverable(contact.email)) continue;
    const companies = await activeCompaniesFor(contact.id, {}, db);
    if (!companies.length) continue;
    const since = new Date(Math.max(now - 7 * DAY, pref.last_digest_at ? new Date(pref.last_digest_at).getTime() : 0)).toISOString();
    let pieces = [];
    try { pieces = await db.select('frontrow', 'portfolio_items', `select=company_id&status=eq.published&part_of=is.null&published_at=gte.${since}&company_id=in.(${companies.map((c) => c.id).join(',')})&limit=5000`) || []; } catch { pieces = []; }
    const portfolio = companies.map((c) => ({ companyName: companies.length > 1 ? c.name : '', count: pieces.filter((x) => x.company_id === c.id).length })).filter((x) => x.count);
    const items = await db.select('frontrow', 'updates', `select=id,company_id,type,title,summary,published_at&status=eq.published&published_at=gte.${since}&company_id=in.(${companies.map((c) => c.id).join(',')})&order=published_at.desc&limit=30`) || [];
    out.people++;
    if (!items.length && !portfolio.length) continue;
    const orgId = companies[0].organizationId;
    const [org] = await orgsByIds([orgId], db);
    if (!org) continue;
    const mail = digestEmail({ org, items: items.map((u) => ({ ...u, companyName: companies.length > 1 ? (companies.find((c) => c.id === u.company_id) || {}).name : '' })), portalUrl: portalBase(org, env), portfolio }, env);
    const err = await sendEmail({ to: contact.email, ...mail, key: `digest-${contact.id}-${new Date(now).toISOString().slice(0, 10)}` }, env);
    if (err) { console.error('digest failed', contact.id, err); continue; }
    out.emails++;
    await db.patch('frontrow', 'notification_prefs', `contact_id=eq.${contact.id}`, { last_digest_at: new Date(now).toISOString() });
  }
  return out;
}

export async function startReportDrafts({ db = DB, env = process.env, now = Date.now(), fetchImpl = fetch } = {}) {
  const out = { drafts: 0, emails: 0 };
  const d = new Date(now);
  // The report covers last month: started on the report day, named for that month.
  const prev = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 15));
  const monthName = prev.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const tag = `report:${prev.toISOString().slice(0, 7)}`;
  const companies = await db.select('frontrow', 'companies', 'select=id,name,organization_id,clickup_account_id,primary_owner_person_id&active=eq.true&monthly_report=eq.true') || [];
  for (const c of companies) {
    const exists = await db.select('frontrow', 'updates', `select=id&company_id=eq.${c.id}&auto_created=eq.${encodeURIComponent(tag)}`) || [];
    if (exists.length) continue;
    let notes = '';
    try {
      const a = await companyActivity(c, { days: 31, env, fetchImpl, db, now });
      notes = activityToNotes(a, { title: `Pulled from ClickUp for ${monthName}:` });
    } catch (e) { console.error('report activity failed', c.id, e.message); }
    const rows = await db.insert('frontrow', 'updates', {
      company_id: c.id, type: 'report', title: `${monthName} report`, summary: '', status: 'draft',
      notes: notes || `No ClickUp activity was found for ${monthName}. Add the month's results and next steps here.`,
      auto_created: tag
    });
    if (!rows || !rows[0]) continue;
    out.drafts++;
    for (const p of await companyStaff(c, db)) {
      const mail = staffEmail({ title: `${monthName} report draft ready: ${c.name}`, intro: 'A report draft has been started with last month’s ClickUp activity in its notes. Check the notes, copy the prompt to build the page, then publish.', url: `${managerUrl(env)}/#/edit/${rows[0].id}`, label: 'Open the draft' }, env);
      if (!(await sendEmail({ to: p.email, ...mail, from: env.STAFF_FROM_EMAIL || env.FROM_EMAIL }, env))) out.emails++;
    }
  }
  return out;
}

/** Runs what today calls for. */
export async function runDaily({ db = DB, env = process.env, now = Date.now(), fetchImpl = fetch } = {}) {
  const s = await getSettings(db);
  const today = nyParts(now);
  const result = { date: `${today.month} ${today.day}, ${today.year}`, reminders: null, digests: null, reports: null, work: null, accounts: null, repos: null, portfolio: null };
  const step = async (name, fn) => { try { result[name] = await fn(); } catch (e) { console.error(`daily ${name} failed`, e); result[name] = { error: e.message }; } };
  if (s.reminders) await step('reminders', () => sendReminders({ db, env, now }));
  if (today.weekday === s.digest_weekday) await step('digests', () => sendDigests({ db, env, now }));
  if (today.day === s.report_day) await step('reports', () => startReportDrafts({ db, env, now, fetchImpl }));
  if (s.work_reminders) await step('work', () => sendWorkReminders({ db, env, now }));
  await step('accounts', () => ensureCompanies({ db, env }));
  await step('repos', () => ensureRepos({ db, env, fetchImpl, now, deadline: Date.now() + 45_000 }));
  // Before the digests would be ideal, but they run first for their own day: this week's pieces reach next week's summary.
  await step('portfolio', () => portfolioDaily({ db, env, now, fetchImpl, deadline: Date.now() + 90_000 }));
  // A second comment pass each morning, after the emails, so ClickUp comments the
  // nightly pass had no time for don't pile up (lib/mirror.js). Lists kept in MKC Core are left out.
  if (clickupAvailable(env)) {
    await step('comments', async () => {
      const kept = await db.select('core', 'lists', 'select=id&home=eq.core') || [];
      return commentPass({ db, env, deadline: Date.now() + 150_000, skipLists: kept.map((l) => l.id) });
    });
  }
  return result;
}
