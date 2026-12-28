import { select, insert, remove, json, UUID_RE } from './core.js';
import { SWITCHES } from '../js/parts.js';

/* Access switches (sql/055): which parts of MKC Core a person may open.
 *
 * Two questions, and both have to say yes. The switches say which parts
 * someone opens (Tasks, CRM, Clients, Gemini); the role says what they may do
 * there, as before (lib/access.js, lib/work.js canUseWork). Super admins
 * always open everything: they hold the switches. Team Chat has its own
 * switch and its own check (lib/auth.js requireChat).
 *
 * Closed by default. Every address names its part in ADDRESS below, and
 * requireSession asks mayOpen() before any of its code runs. An address that
 * isn't here opens for super admins alone, and test/parts.test.js fails until
 * it is. Inside an address, whatever belongs to another part is left out by
 * opens() where that part's rows are read: canOpenWork, canUseSales,
 * visibleCompanyIds and askFor are the doors everything goes through. */

const DB = { select, insert, remove };

/* ---------- rules ---------- */

export const ANYONE = 'anyone';       // anyone signed in with a role: their own profile, devices, guides
export const SUPER = 'super';         // super admins; the file checks again
export const KEY = 'key';             // no sign-in: a key, a one-time link, a timer or a signed webhook, checked in the file
export const CHAT = 'chat';           // requireChat, Team Chat's own check
const any = (...parts) => ({ any: parts });
const all = (...parts) => ({ all: parts });

/** Every address and the part it belongs to. A function gets (method, query) when one address serves several. */
export const ADDRESS = {
  accounts: 'clients',
  activity: all('clients', 'crm'),    // a client's calls, texts and notes, out of the CRM
  'agent-files': 'clients',           // what the assistants made, nearly all of it for a client
  'ask-link': KEY,
  assignments: 'clients',
  assist: (method, q) => (method === 'GET' && q.get('action') === 'test' ? SUPER : all('clients', 'gemini')),
  attach: KEY,
  'auth-callback': KEY,
  'auth-me': ANYONE,
  'auth-request': KEY,
  'booking-created': KEY,
  calendar: 'tasks',                  // ?t= is the private link: lib/calendar-feed.js asks for the same part
  capture: 'crm',
  chat: CHAT,
  'chat-connector': KEY,
  companies: 'clients',
  contacts: 'clients',
  'core-hook': KEY,
  'core-intake': KEY,
  'core-office': KEY,
  'core-sync': SUPER,
  daily: KEY,
  dashboard: 'clients',
  demo: SUPER,
  events: 'tasks',
  google: 'tasks',
  inbox: 'crm',
  keys: SUPER,
  'lead-activity': KEY,
  messages: 'crm',
  notebooks: 'tasks',
  orgs: ANYONE,                       // MKC's own organizations; how many clients each has needs Clients
  portfolio: 'clients',
  profile: ANYONE,
  push: ANYONE,
  'quo-webhook': KEY,
  replies: 'clients',
  requests: 'clients',
  sales: 'crm',
  settings: SUPER,
  setup: SUPER,
  'space-import': SUPER,
  statements: 'clients',
  sync: 'clients',
  'system-map': SUPER,
  team: ANYONE,                       // the team list for managers, and what each super admin changes there
  'team-directory': KEY,
  templates: 'clients',
  trash: any('tasks', 'crm'),
  unsubscribe: KEY,
  updates: 'clients',
  view: 'clients',
  work: (method, q) => (method === 'GET' && q.get('view') === 'search' ? any('tasks', 'crm') : 'tasks')
};

/** /api/sales?view=list → its rule, or null when no part is named for it. */
export function ruleFor(method, url) {
  const u = new URL(url, 'https://core.mkcworkspace.com');
  const m = /^\/api\/([a-z0-9-]+)(?:\/|$)/.exec(u.pathname);
  const rule = m && Object.hasOwn(ADDRESS, m[1]) ? ADDRESS[m[1]] : null;
  return typeof rule === 'function' ? rule(method, u.searchParams) : rule;
}

/* ---------- asking ---------- */

export const everything = () => Object.fromEntries(SWITCHES.map((p) => [p, true]));
export const nothing = () => Object.fromEntries(SWITCHES.map((p) => [p, false]));

/** MKC Core's own work, with nobody at the screen: a line it logs on a record, a link it follows. */
export const ITSELF = Object.freeze({ role: 'super_admin', personId: null, email: '', fullName: 'MKC Core' });

/** Whether this session opens a part. A session from a sign-in always carries its switches; one MKC Core makes
 *  for its own work (ITSELF, bringing a notebook in) carries none, so the role alone decides. No session: nothing. */
export function opens(session, part) {
  if (!session) return false;
  return session.parts ? session.parts[part] === true : true;
}

/** Whether a rule lets this session in. Unnamed, a key's or the chat's address: super admins at most. */
export function mayOpen(session, rule) {
  const top = session.role === 'super_admin';
  if (rule === ANYONE) return true;
  // Previewing isn't being one; but ending the preview, and what each file refuses itself, need the real role.
  if (rule === SUPER) return session.realRole === 'super_admin';
  if (!rule || rule === KEY || rule === CHAT) return top;
  if (typeof rule === 'string') return opens(session, rule);
  return rule.any ? rule.any.some((p) => opens(session, p)) : rule.all.every((p) => opens(session, p));
}

const NAMES = { tasks: 'Tasks', crm: 'The CRM', clients: 'Clients', gemini: 'Gemini' };
export function closed(part) {
  return json(403, { error: `${NAMES[part] || 'This'} isn’t switched on for you. A super admin can switch it on in Team.`, code: 'part_off', part: part || null });
}

/** The one check every signed-in address goes through (lib/auth.js requireSession). */
export function checkAddress(session, request) {
  const rule = ruleFor(request.method, request.url);
  if (mayOpen(session, rule)) return;
  const wants = typeof rule === 'string' && NAMES[rule] ? [rule] : (rule && (rule.all || rule.any)) || [];
  throw closed(wants.find((p) => !opens(session, p)));
}

/** A CRM record of this kind: an account's record is a client's too, so it needs both parts. */
export const opensKind = (session, kind) => opens(session, 'crm') && (kind !== 'crm_accounts' || opens(session, 'clients'));

/* ---------- reading the switches ---------- */

const COLS = SWITCHES.join(',');
const notApplied = (e) => Boolean(e && (e.status === 404 || e.status === 400) && /PGRST20[45]|42P01|does not exist/i.test(String(e.body || e.message || '')));
const shape = (r) => Object.fromEntries(SWITCHES.map((p) => [p, Boolean(r && r[p] === true)]));

/** What a person opens. Before sql/055 is applied there are no switches and the role decides alone, as it always did.
 *  After it, no row means nothing is on. Any other trouble reading them throws: never open by accident. */
export async function partsFor(personId, role, db = DB) {
  if (role === 'super_admin') return everything();
  if (!personId || !UUID_RE.test(String(personId))) return nothing();
  let rows;
  try { rows = await db.select('core', 'access_parts', `select=${COLS}&person_id=eq.${personId}`) || []; } catch (e) {
    if (notApplied(e)) return everything();
    throw e;
  }
  return shape(rows[0]);
}

/** Many people's switches at once: { ready, of(personId) }. */
export async function partsOf(personIds, db = DB) {
  const ids = [...new Set(personIds)].filter((id) => UUID_RE.test(String(id)));
  let rows = [];
  try { if (ids.length) rows = await db.select('core', 'access_parts', `select=person_id,${COLS}&person_id=in.(${ids.join(',')})`) || []; } catch (e) {
    if (notApplied(e)) return { ready: false, of: everything };
    throw e;
  }
  const by = new Map(rows.map((r) => [r.person_id, shape(r)]));
  return { ready: true, of: (id) => by.get(id) || nothing() };
}

/* ---------- where a link leads ---------- */

const PLACES = {
  tasks: ['work', 'notebooks', 'notebook'],
  crm: ['inbox', 'leads', 'pipeline', 'contacts', 'crm-tasks'],
  clients: ['clients', 'compose', 'edit', 'companies', 'requests', 'accounts', 'prompts', 'add', 'dashboard'],
  chat: ['chat']
};
/** The part a page belongs to ("/#/clients/…" → clients), or null for one everyone has. */
export function partOfPage(link) {
  const m = /#\/([a-z-]+)/.exec(String(link || ''));
  return (m && Object.keys(PLACES).find((p) => PLACES[p].includes(m[1]))) || null;
}
