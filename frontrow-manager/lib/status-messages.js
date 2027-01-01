import { select, insert, json } from './core.js';
import { CLOSE_TEMPLATES } from '../js/status-message.js';

/* MKC Core: which status changes offer the client a message (MK, Jan 1, 2027).
 *
 * When someone moves a deal, lead, contact or account to a status listed here, MKC Core opens
 * the Message pop-up with a draft (js/sales.js). It is only ever an offer: no
 * status change sends anything by itself, and a status not listed stays quiet.
 * Super admins choose in Templates & Prompts -> Message Templates.
 *
 *   offersFor(key)         { '<status>': '<template id>' | 'own' } for one list
 *   statusChoices()        every status of every list with its choice, for the settings
 *   saveStatusChoice(…)    one status: a template, 'own' (an empty message), or '' (stay quiet)
 *
 * Kept as one value in frontrow.settings, 'status_messages'. */

const DB = { select, insert };
const KEY = 'status_messages';
const LISTS = { pipeline: { kind: 'crm_pipeline', label: 'Pipeline', templates: 'deal' }, leads: { kind: 'crm_leads', label: 'Leads', templates: 'lead' }, contacts: { kind: 'crm_contacts', label: 'Contacts', templates: 'lead' }, companies: { kind: 'crm_accounts', label: 'Accounts', templates: 'deal' } };
const low = (s) => String(s || '').trim().toLowerCase();

/** Until someone chooses: a deal won or lost offers a message; called-off deals and every other step stay quiet. */
export const STATUS_DEFAULTS = { pipeline: { 'closed / won': CLOSE_TEMPLATES.won, 'closed / lost': CLOSE_TEMPLATES.lost }, leads: {}, contacts: {}, companies: {} };

async function saved(db) {
  try {
    const [row] = await db.select('frontrow', 'settings', `select=value&key=eq.${KEY}`) || [];
    return row && row.value && typeof row.value === 'object' ? row.value : {};
  } catch (e) { console.error('status messages not read', e && e.message); return {}; }
}
/** The saved choices over the defaults; an empty one is a choice too (stay quiet). */
const merged = (value, key) => ({ ...STATUS_DEFAULTS[key], ...(value[key] && typeof value[key] === 'object' ? value[key] : {}) });

export async function offersFor(key, db = DB) {
  if (!LISTS[key]) return {};
  return Object.fromEntries(Object.entries(merged(await saved(db), key)).filter(([, t]) => t));
}

export async function statusChoices(db = DB) {
  const value = await saved(db);
  const lists = await db.select('core', 'lists', `select=kind,statuses&active=eq.true&kind=in.(${Object.values(LISTS).map((l) => l.kind).join(',')})`) || [];
  return Object.entries(LISTS).map(([key, l]) => {
    const list = lists.find((x) => x.kind === l.kind);
    const now = merged(value, key);
    return { key, label: l.label, templates: l.templates, statuses: ((list && list.statuses) || []).map((s) => ({ name: s.name, template: now[low(s.name)] || '' })) };
  }).filter((l) => l.statuses.length);
}

export async function saveStatusChoice(session, b, db = DB) {
  const list = (await statusChoices(db)).find((l) => l.key === b.list);
  if (!list) throw json(400, { error: 'Choose a list: Pipeline, Leads, Contacts or Accounts.' });
  const status = list.statuses.find((s) => low(s.name) === low(b.status));
  if (!status) throw json(400, { error: `That isn’t a status in ${list.label}.` });
  const template = String(b.template || '');
  if (template && template !== 'own') {
    const [t] = /^[a-z0-9_]{3,60}$/.test(template) ? await db.select('core', 'message_templates', `select=id&id=eq.${template}&kind=eq.${list.templates}&active=eq.true`) || [] : [];
    if (!t) throw json(400, { error: 'Choose a template that’s in use for this list.' });
  }
  const value = await saved(db);
  const next = { ...value, [list.key]: { ...(value[list.key] || {}), [low(status.name)]: template } };
  await db.insert('frontrow', 'settings', { key: KEY, value: next, updated_at: new Date().toISOString(), updated_by: session.personId || null }, { onConflict: 'key' });
  return { list: list.key, status: status.name, template };
}
