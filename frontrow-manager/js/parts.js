/* The parts of MKC Core that can be switched on for each person and assistant
 * (MK, Dec 27, 2026), and the ready-made choices on the Team page. Used by the
 * page (js/access.js, js/app.js) and by the server (lib/parts.js).
 *
 * The role still decides what someone may do in a part. Both have to say yes,
 * so a switch never gives more than the role does. The Admin Console isn't
 * here: whoever changes access could open everything, so it stays with super
 * admins. To add a part: a line here, its column (sql), and its addresses in
 * lib/parts.js. */

export const PARTS = [
  { id: 'chat', label: 'Chat', what: 'Team Chat: rooms, messages and tags' },
  { id: 'tasks', label: 'Tasks', what: 'Work, My Work, Notebooks and the calendar' },
  { id: 'crm', label: 'CRM', what: 'Inbox, Leads, Pipeline, Contacts, CRM Tasks, Message and Capture' },
  { id: 'clients', label: 'Clients', what: 'Accounts, client portal pages, statements, portfolio, Templates & Prompts' },
  { id: 'gemini', label: 'Gemini', what: 'Writing help, Capture’s reading, and the AI summaries and drafts' }
];

/** Every part kept in core.access_parts. Chat's switch is its own row in core.tool_access (sql/051). */
export const SWITCHES = PARTS.map((p) => p.id).filter((id) => id !== 'chat');

export const PRESETS = [
  { id: 'chat', label: 'Chat only', on: ['chat'] },
  { id: 'tasks', label: 'Tasks and chat', on: ['tasks', 'chat'] },
  { id: 'sales', label: 'Sales (CRM and chat)', on: ['crm', 'chat'] },
  { id: 'clients', label: 'Client work (clients, tasks and chat)', on: ['clients', 'tasks', 'chat'] },
  { id: 'all', label: 'Everything the role allows', on: PARTS.map((p) => p.id) }
];

/** The ready-made choice some switches add up to, or null. parts: { chat, tasks, … }; only: the parts that count. */
export function presetOf(parts, only = PARTS.map((p) => p.id)) {
  return PRESETS.find((p) => only.every((id) => Boolean(parts[id]) === p.on.includes(id))) || null;
}

/** What a role can use at all, whatever its switches say (lib/access.js, lib/work.js), for the Team access screen. */
const ROLE_PARTS = { super_admin: SWITCHES, manager: SWITCHES, account_manager: ['tasks', 'clients', 'gemini'], supervisor: ['tasks', 'clients'] };
export const roleUses = (role, part) => part === 'chat' || (ROLE_PARTS[role] || []).includes(part);

/* ---------- where a page belongs ---------- */

const PLACES = {
  tasks: ['work', 'notebooks', 'notebook'],
  crm: ['inbox', 'leads', 'pipeline', 'contacts', 'crm-tasks'],
  clients: ['clients', 'compose', 'edit', 'companies', 'requests', 'accounts', 'orgs', 'prompts', 'add', 'dashboard', 'assistants'],
  chat: ['chat']
};
/** The part a page belongs to ("/#/clients/…" → clients), or null for one everyone has. */
export function partOfPage(link) {
  const m = /#\/([a-z-]+)/.exec(String(link || ''));
  return (m && Object.keys(PLACES).find((p) => PLACES[p].includes(m[1]))) || null;
}
