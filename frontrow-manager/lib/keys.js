import { brandReport, saveBrand, deleteBrand } from './brand-mail.js';
import { select, insert, patch, remove, json, clean } from './core.js';
import { SYSTEME_ACCOUNTS, systemeKey } from './systeme.js';
import { BRANDS, systemeAccountOf } from './forms-catalog.js';
import { configuredKeys, sendersReport, saveSender, deleteSender, matchSender, whoSends } from './senders.js';

/* MKC Core — Keys & Domains (MK, Dec 17, 2026: "a key for reference … near the
 * systems map, organized so we can easily add new domains/variables").
 *
 * Admin Console → Keys & Domains shows super admins:
 *   1. every server setting MKC Core reads (Vercel → mkc-core → Environment
 *      Variables): what it's for, where it comes from, and whether it's set.
 *      Never a value, never part of one. A new setting is one line in SETTINGS
 *      below; test/keys.test.js fails when the code reads one that isn't here.
 *   2. MKC's Resend accounts, A to F and on: each account's sending domains
 *      (kept in core.email_senders, edited on the page), whether its key is set,
 *      and what Resend itself says is verified there (lib/senders.js).
 *   3. The Systeme.io sub-accounts and which brands go to each. */

const DB = { select, insert, patch, remove };

// group: how the page groups them. need: required | optional | cutover (needed from the CRM cut-over).
export const SETTINGS = [
  { name: 'SUPABASE_URL', group: 'Database', need: 'required', what: 'The database’s address (Supabase project MKC-Admin).', where: 'Supabase → Project Settings → API.' },
  { name: 'SUPABASE_SERVICE_ROLE_KEY', group: 'Database', need: 'required', secret: true, what: 'The server’s key to the database. Only server functions use it.', where: 'Supabase → Project Settings → API (service_role).' },
  { name: 'SITE_URL', group: 'Addresses', need: 'required', what: 'MKC Core’s own address, in sign-in links and the ClickUp and Quo webhooks.', where: 'https://core.mkcworkspace.com' },
  { name: 'FRONTROW_URL', group: 'Addresses', need: 'required', what: 'The client portal’s address, in invite and sign-in links.', where: 'https://frontrow.mkcworkspace.com' },
  { name: 'MANAGER_URL', group: 'Addresses', need: 'optional', what: 'The address links in team emails use, when it isn’t the one the request came to.', where: 'Usually unset.' },
  { name: 'ALLOWED_ORIGINS', group: 'Addresses', need: 'optional', what: 'Other web addresses allowed to call MKC Core from a browser.', where: 'Usually unset.' },
  { name: 'PORTAL_ADMIN_EMAILS', group: 'Sign-in', need: 'required', what: 'Built-in super admins (comma-separated sign-in emails), so nobody is ever locked out.', where: 'MK’s sign-in emails.' },
  { name: 'MKC_ADMIN_EMAILS', group: 'Sign-in', need: 'optional', what: 'The older name for PORTAL_ADMIN_EMAILS.', where: 'Leave unset.' },
  { name: 'CRON_SECRET', group: 'Sign-in', need: 'required', secret: true, what: 'Proves the daily jobs come from Vercel’s scheduler.', where: 'Any long random text; Vercel sends it with each cron call.' },
  { name: 'RESEND_API_KEY', group: 'Email', need: 'required', secret: true, what: 'MKC Core’s own Resend key: sign-in links, team emails, client emails.', where: 'Resend → API Keys, in the account that has MKC Core’s sending domain.' },
  { name: 'FROM_EMAIL', group: 'Email', need: 'required', what: 'The address team emails come from.', where: 'e.g. MKC Core <core@mkcworkspace.com>' },
  { name: 'CLIENT_FROM_EMAIL', group: 'Email', need: 'optional', what: 'The address client emails come from (portal invites, resets), and Message emails when a person has no sending address.', where: 'Same as the portal’s FROM_EMAIL.' },
  { name: 'STAFF_FROM_EMAIL', group: 'Email', need: 'optional', what: 'A different address for team emails, if wanted.', where: 'Usually unset.' },
  { name: 'RESEND_API_KEY_<letter>', family: /^RESEND_(?:API_)?KEY_[A-Z]$/, group: 'Email', need: 'optional', secret: true, what: 'One per Resend account (A, B, C…), so Message emails go out as each person’s own address. The accounts and their domains are listed below. (RESEND_KEY_<letter>, the CRM’s older spelling, works too.)', where: 'Resend → API Keys in that account (Full access lets MKC Core check its domains).' },
  { name: 'CLICKUP_API_TOKEN', group: 'ClickUp', need: 'required', secret: true, what: 'Copies the CRM and office lists from ClickUp, and sends changes back while they live there.', where: 'ClickUp → Settings → Apps → API token (MK’s, to be rotated at the end).' },
  { name: 'CLICKUP_WORKSPACE_ID', group: 'ClickUp', need: 'optional', what: 'The ClickUp workspace (default 25724879).', where: 'Leave unset.' },
  { name: 'CLICKUP_LIST_<NAME>', family: /^CLICKUP_LIST_(LEADS|PIPELINE|CONTACTS|ACCOUNTS|TASKS)$/, group: 'ClickUp', need: 'optional', what: 'The five CRM lists’ ClickUp ids, if they ever change.', where: 'Leave unset.' },
  { name: 'CLICKUP_FIELD_<NAME>', family: /^CLICKUP_FIELD_[A-Z0-9_]+$/, group: 'ClickUp', need: 'optional', what: 'ClickUp custom field ids the client portal sync reads, if they ever change.', where: 'Leave unset.' },
  { name: 'CLICKUP_FOLDER_DIGITAL_TEAM', group: 'ClickUp', need: 'optional', what: 'The office’s folder in ClickUp (Super Admin › SA - Digital Team).', where: 'Leave unset.' },
  { name: 'CLICKUP_OWNER_USER_ID', group: 'ClickUp', need: 'optional', what: 'MK’s ClickUp user, whose week the office shows.', where: 'Leave unset.' },
  { name: 'CLICKUP_ACTIVE_STATUSES', group: 'ClickUp', need: 'optional', what: 'Which ClickUp account statuses count as active clients.', where: 'Leave unset (active).' },
  { name: 'CORE_CLICKUP_PACE_MS', group: 'ClickUp', need: 'optional', what: 'Pause between ClickUp calls in a copy pass.', where: 'Leave unset.' },
  { name: 'CORE_COMMENT_BUDGET', group: 'ClickUp', need: 'optional', what: 'How many records’ comments one copy pass fetches.', where: 'Leave unset.' },
  { name: 'QUO_API_KEY', group: 'Quo', need: 'required', secret: true, what: 'Texts from each person’s line, the Inbox webhook, the list of lines.', where: 'Quo → Settings → API.' },
  { name: 'GEMINI_API_KEY', group: 'AI', need: 'required', secret: true, what: 'Writing help, Capture, Summarize, Inbox suggestions.', where: 'Google AI Studio → API keys.' },
  { name: 'GEMINI_MODEL', group: 'AI', need: 'optional', what: 'The standard writing level’s model, if not the default.', where: 'Leave unset.' },
  { name: 'GEMINI_MODEL_<LEVEL>', family: /^GEMINI_MODEL_[A-Z]+$/, group: 'AI', need: 'optional', what: 'A model for one writing level.', where: 'Leave unset.' },
  { name: 'GEMINI_PAUSED', group: 'AI', need: 'optional', what: 'Set to 1 to switch AI off everywhere at once.', where: 'Usually unset.' },
  { name: 'OFFICE_CORE_KEY', group: 'Other services', need: 'required', secret: true, what: 'The MKC office’s door into MKC Core (shared with mkp-tools-office).', where: 'Random; the same value in both projects.' },
  { name: 'FORM_SECRET', group: 'Forms and bookings', need: 'cutover', secret: true, what: 'Lets the booking system and site forms call MKC Core as they called the CRM.', where: 'The CRM project’s FORM_SECRET, or use a forms key from Connections instead.' },
  { name: 'INTAKE_SECRET', group: 'Forms and bookings', need: 'optional', secret: true, what: 'The CRM’s second form secret. Not needed: sites switching to MKC Core can use a forms key.', where: 'Leave unset.' },
  { name: 'SYSTEME_API_KEY_JTG', alt: ['SYSTEME_API_KEY'], group: 'Forms and bookings', need: 'cutover', secret: true, what: 'Systeme.io, Jump Tech Group sub-account (the CRM’s name for it, SYSTEME_API_KEY, works too).', where: 'Systeme.io → Jump Tech Group sub-account → Settings → Public API keys.' },
  { name: 'SYSTEME_API_KEY_<SUB-ACCOUNT>', family: /^SYSTEME_API_KEY_(?!JTG$)[A-Z]+$/, group: 'Forms and bookings', need: 'optional', secret: true, what: 'Systeme.io, one per other sub-account: _UNYWEBS, _MAMBAYCO. Never the main account’s key.', where: 'Systeme.io → that sub-account → Settings → Public API keys.' },
  { name: 'GITHUB_REPOS_TOKEN', group: 'Other services', need: 'optional', secret: true, what: 'Gives each account its own private repository in c3jumpw for its work, media and visuals (the daily job makes one for each active account, even one that brings its own; managers can from the Portfolio tab), and lets portfolios read private repositories. MKC Core only writes the README of a repository it has just created.', where: 'GitHub, signed in as c3jumpw → Settings → Developer settings → Fine-grained tokens → Generate. Resource owner c3jumpw, All repositories; Repository permissions: Repository creation and Contents, read and write (Metadata read comes with them). Save it in Vercel (mkc-core) as Sensitive.' },
  { name: 'GITHUB_TOKEN', group: 'Other services', need: 'optional', secret: true, what: 'Lets portfolios read public GitHub folders without GitHub’s 60-an-hour limit for visitors. Not needed when GITHUB_REPOS_TOKEN is set. Without either, jsDelivr is asked when GitHub is busy.', where: 'GitHub → Settings → Developer settings → Fine-grained token, public repositories, read-only. Usually unset.' },
  { name: 'PUSH_CONTACT', group: 'Other services', need: 'optional', what: 'The address push services may write to about MKC Core’s notifications (default: FROM_EMAIL).', where: 'Usually unset.' }
];

const isSet = (env, name) => Boolean(String(env[name] || '').trim());

/** Every setting, grouped, with set/not set: the names only. A family lists the members that are set. */
export function settingsReport(env = process.env) {
  const names = Object.keys(env);
  return SETTINGS.map((s) => {
    if (s.family) {
      const present = names.filter((n) => s.family.test(n) && isSet(env, n)).sort();
      return { name: s.name, group: s.group, need: s.need, secret: Boolean(s.secret), what: s.what, where: s.where, set: present.length > 0, members: present };
    }
    // A setting with an older name counts as set under either; the page says which one is in use.
    const as = [s.name, ...(s.alt || [])].find((n) => isSet(env, n)) || null;
    return { name: s.name, group: s.group, need: s.need, secret: Boolean(s.secret), what: s.what, where: s.where, set: Boolean(as), ...(as && as !== s.name ? { as } : {}) };
  });
}

/** The Systeme.io sub-accounts: key set or not, and the brands each takes. */
export function systemeReport(env = process.env) {
  return Object.entries(SYSTEME_ACCOUNTS).map(([id, a]) => ({
    id, name: a.name, variable: a.vars.find((v) => isSet(env, v)) || a.vars[0], set: Boolean(systemeKey(id, env)),
    brands: Object.values(BRANDS).filter((b) => systemeAccountOf(b) === id).map((b) => `${b.code} (${b.name})`)
  }));
}

function requireSuper(session) {
  if (!session || session.realRole !== 'super_admin' || session.previewing) throw json(403, { error: 'Keys & Domains is for super admins.' });
}

export async function keysPage(session, env = process.env, db = DB, fetchImpl = fetch) {
  requireSuper(session);
  return { settings: settingsReport(env), senders: await sendersReport(env, db, fetchImpl), brands: await brandReport(env, db, fetchImpl), systeme: systemeReport(env), resendKeys: configuredKeys(env).map((k) => k.account) };
}

export async function keysAction(session, b, env = process.env, db = DB, fetchImpl = fetch) {
  requireSuper(session);
  if (b.op === 'sender-save') { await saveSender(session, b, db); return keysPage(session, env, db, fetchImpl); }
  if (b.op === 'sender-delete') { await deleteSender(session, b, env, db); return keysPage(session, env, db, fetchImpl); }
  if (b.op === 'sender-match') { await matchSender(session, b, env, db, fetchImpl); return keysPage(session, env, db, fetchImpl); }
  if (b.op === 'brand-save') { await saveBrand(session, b, db); return keysPage(session, env, db, fetchImpl); }
  if (b.op === 'brand-delete') { await deleteBrand(session, b.slug, db); return keysPage(session, env, db, fetchImpl); }
  if (b.op === 'sender-test') return whoSends(clean(b.email, 200), env, db, fetchImpl);
  throw json(400, { error: 'Unknown action.' });
}
