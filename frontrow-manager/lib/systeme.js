/* MKC Core — Systeme.io (moved from the MKC CRM's api/_lib/systeme.ts, Dec
 * 15, 2026). Adds or updates the contact, makes sure their "<BRAND> · <Action>"
 * tag exists, tags them, and writes a plain-language "Last action" on the contact.
 *
 * MKC's Systeme.io has a main account (main.unywebs) with a sub-account per
 * entity, each with its own contacts, tags, automations and API keys. Each
 * brand belongs to one sub-account (lib/forms-catalog.js) and is sent with that
 * sub-account's key, made INSIDE it (MK made one called "Core MKC" in each):
 *   Jump Tech Group   SYSTEME_API_KEY_JTG  (the CRM's name, SYSTEME_API_KEY, works too)
 *   Unywebs           SYSTEME_API_KEY_UNYWEBS
 *   Mambay Co         SYSTEME_API_KEY_MAMBAYCO
 * Never the main account's key: it would tag into the wrong workspace (it may only
 * be read from and connected, in lib/systeme-hook.js), so a
 * 401/403 is "wrong or missing key" and is never retried. Best effort:
 * runSysteme() returns a result and never throws. */

import { BRANDS, systemeAccountOf } from './forms-catalog.js';

export const SYSTEME_ACCOUNTS = {
  JTG: { name: 'Jump Tech Group', vars: ['SYSTEME_API_KEY_JTG', 'SYSTEME_API_KEY'] },
  UNYWEBS: { name: 'Unywebs', vars: ['SYSTEME_API_KEY_UNYWEBS'] },
  MAMBAYCO: { name: 'Mambay Co', vars: ['SYSTEME_API_KEY_MAMBAYCO'] }
};
/** The three above and the ones added on Admin Console → Set Up (core.systeme_accounts, sql/041). */
export async function allSystemeAccounts(db) {
  let rows = [];
  try { rows = await db.select('core', 'systeme_accounts', 'select=id,name,brands,notes&order=name.asc') || []; } catch { rows = []; }
  return { ...SYSTEME_ACCOUNTS, ...Object.fromEntries(rows.filter((r) => !SYSTEME_ACCOUNTS[r.id]).map((r) => [r.id, { name: r.name, vars: [`SYSTEME_API_KEY_${r.id}`], brands: r.brands || [], notes: r.notes || '', custom: true }])) };
}
const keyOf = (brand) => Object.keys(BRANDS).find((k) => BRANDS[k] === brand || BRANDS[k].code === brand.code);
/** Which sub-account a brand's contacts go to: an added one that names it, else the catalog's. */
export function accountForBrand(brand, all = SYSTEME_ACCOUNTS) {
  const k = keyOf(brand);
  const hit = Object.entries(all).find(([, a]) => a.custom && (a.brands || []).includes(k));
  return hit ? hit[0] : systemeAccountOf(brand);
}
/** The brands that go to a sub-account, as "F5 (The Fortune 5 Agency)". */
export const brandsFor = (id, all = SYSTEME_ACCOUNTS) => Object.values(BRANDS).filter((b) => accountForBrand(b, all) === id).map((b) => ({ key: keyOf(b), name: b.name, code: b.code }));

/** The key for a sub-account, or '' when it isn't set. */
export function systemeKey(account = 'JTG', env = process.env, all = SYSTEME_ACCOUNTS) {
  const a = all[account] || SYSTEME_ACCOUNTS.JTG;
  for (const v of a.vars) { const k = String(env[v] || '').trim(); if (k) return k; }
  return '';
}

const BASE = 'https://api.systeme.io/api';
const LAST_ACTION = { slug: 'last_action', name: 'Last action' };

class SystemeError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

function caller(key, fetchImpl, wait) {
  return async function call(method, path, body, contentType = 'application/json') {
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetchImpl(BASE + path, {
        method,
        headers: { 'X-API-Key': key.trim(), Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': contentType } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      if (res.status === 429 && attempt < 2) {
        await wait(Math.min(Number(res.headers.get('retry-after')) || 2, 5) * 1000);
        continue;
      }
      const text = await res.text();
      if (!res.ok) throw new SystemeError(`Systeme ${method} ${path.split('?')[0]} returned ${res.status}: ${text.slice(0, 200)}`, res.status);
      return text ? JSON.parse(text) : null;
    }
    throw new SystemeError('Systeme rate limit: gave up after retries', 429);
  };
}

async function listAll(call, path, max = 20) {
  const out = [];
  let after = '';
  for (let page = 0; page < max; page++) {
    const data = await call('GET', `${path}${path.includes('?') ? '&' : '?'}limit=100${after ? `&startingAfter=${after}` : ''}`);
    const items = Array.isArray(data) ? data : (data && data.items) || [];
    out.push(...items);
    if (!(data && data.hasMore) || !items.length) break;
    after = String(items[items.length - 1].id);
  }
  return out;
}

async function ensureTag(call, name) {
  const found = (await listAll(call, '/tags')).find((t) => String(t.name).trim().toLowerCase() === name.toLowerCase());
  return found || call('POST', '/tags', { name });
}

// Contact fields every sub-account comes with. Others, like website, are there only where someone added them.
const BUILT_IN = ['first_name', 'surname', 'phone_number', 'company_name'];

/** The sub-account's contact fields, with "Last action" made on first use:
 *  { has(slug), error }. error: why "Last action" can't be written (reported, not thrown). */
async function contactFields(call) {
  let slugs = null;
  try {
    slugs = new Set((await listAll(call, '/contact_fields', 3)).map((f) => f.slug));
    if (!slugs.has(LAST_ACTION.slug)) await call('POST', '/contact_fields', { fieldName: LAST_ACTION.name, slug: LAST_ACTION.slug });
    return { has: (s) => slugs.has(s) || BUILT_IN.includes(s), error: null };
  } catch (e) {
    return { has: (s) => (slugs || new Set()).has(s) || BUILT_IN.includes(s), error: (e && e.message) || 'could not create the field' };
  }
}

async function findContact(call, email) {
  const data = await call('GET', `/contacts?email=${encodeURIComponent(email)}&limit=10`);
  const items = Array.isArray(data) ? data : (data && data.items) || [];
  return items.find((c) => String(c.email || '').toLowerCase() === email) || null;
}

/** Fills blanks only: never overwrites what someone typed in Systeme.io. The last action is always written.
 *  A field the sub-account doesn't have is left out: Systeme.io refuses the whole person over one (error 422). */
function fieldList(p, lastAction, existing, has) {
  const have = new Map();
  for (const f of (existing && existing.fields) || []) if (f && f.slug) have.set(f.slug, String(f.value ?? ''));
  const out = [];
  const fill = (slug, value) => { if (value && has(slug) && !have.get(slug)) out.push({ slug, value }); };
  fill('first_name', p.firstName);
  fill('surname', p.lastName);
  fill('phone_number', p.phone);
  fill('company_name', p.company);
  fill('website', p.website);
  if (lastAction) out.push({ slug: LAST_ACTION.slug, value: lastAction.slice(0, 255) });
  return out;
}

/** { person: { email, firstName, lastName, phone, company, website }, tag, lastAction } → { ok, contactId?, created?, tag?, error? } */
export async function runSysteme(input, { env = process.env, fetchImpl = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)), account = 'JTG', all = SYSTEME_ACCOUNTS } = {}) {
  const sub = all[account] ? account : 'JTG';
  const key = systemeKey(sub, env, all);
  if (!key) return { ok: false, error: `${all[sub].vars[0]} (the ${all[sub].name} sub-account’s key) is not set in MKC Core.` };
  const email = String(input.person.email || '').trim().toLowerCase();
  if (!email) return { ok: false, error: 'No email address, so nothing to add to Systeme.io.' };
  const call = caller(key, fetchImpl, wait);
  try {
    const [tag, known] = await Promise.all([ensureTag(call, input.tag), contactFields(call)]);
    const fieldError = known.error;
    const lastAction = fieldError ? null : input.lastAction;
    let contact = await findContact(call, email);
    let created = false;
    if (!contact) {
      try {
        contact = await call('POST', '/contacts', { email, locale: 'en', fields: fieldList(input.person, lastAction, null, known.has) });
        created = true;
      } catch (e) {
        // Made by a parallel request a moment ago: look it up again.
        if (!e || e.status !== 422) throw e;
        contact = await findContact(call, email);
        // Or one of the details was refused: the person matters more than the details.
        if (!contact) { contact = await call('POST', '/contacts', { email, locale: 'en', fields: [] }); created = true; }
      }
    }
    if (!created) {
      const fields = fieldList(input.person, lastAction, contact, known.has);
      if (fields.length) {
        try { await call('PATCH', `/contacts/${contact.id}`, { fields }, 'application/merge-patch+json'); } catch (e) { if (!e || e.status !== 422) throw e; }
      }
    }
    if (!(contact.tags || []).some((t) => String(t.id) === String(tag.id))) {
      try { await call('POST', `/contacts/${contact.id}/tags`, { tagId: tag.id }); } catch (e) { if (!e || e.status !== 422) throw e; }
    }
    return { ok: true, account: all[sub].name, contactId: contact.id, created, tag: tag.name, lastAction: fieldError ? `not written: ${fieldError}` : 'written' };
  } catch (e) {
    const hint = e && (e.status === 401 || e.status === 403) ? ` Check ${all[sub].vars[0]} is a key made inside the ${all[sub].name} sub-account.` : '';
    return { ok: false, error: `${(e && e.message) || 'Systeme.io request failed'}${hint}` };
  }
}
