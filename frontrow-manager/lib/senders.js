import { select, insert, patch, remove, json, clean } from './core.js';

/* MKC Core — which Resend account sends for which domain (moved from the MKC
 * CRM's api/_lib/senders.ts, Dec 15, 2026), so Message emails can go out as
 * the team member's own address, as the CRM's did.
 *
 * A Resend key can only send from domains verified in its own account, and
 * MKC's domains are spread over several accounts. Each account is a letter:
 *   - its key is one Vercel setting on MKC Core, RESEND_API_KEY_<letter>
 *     (A, B, C…; the letters are only labels), marked Sensitive;
 *   - its name and domains are a row in core.email_senders, edited by super
 *     admins in Admin Console → Keys & Domains (MK, Dec 17: "organized so we
 *     can easily add new domains"). Until that table exists or has rows, the
 *     CRM's own list below is used.
 * Keys with Full access also let MKC Core ask Resend which domains are really
 * verified in that account; the page shows any difference.
 *
 * When no key can send from someone's address, Message falls back to MKC
 * Core's own sender with their name, and replies still go to them. */

const DB = { select, insert, patch, remove };

// The CRM's list, used until core.email_senders has rows (sql/027 seeds it from this).
export const RESEND_ACCOUNTS = {
  A: ['mkcworkspace.com', 'befortune5.com', 'buildmystart-up.com'],
  B: ['mkholdinco.com', 'j-tgroup.com', 'wearepartydesigners.com'],
  C: ['bcm.mambaykanu.com', 'apply1234.com', 'mambaykanu.com'],
  D: ['go-unybase.unywebs.com', 'unywebs.com'],
  E: ['fortune5ceo.com']
};
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
export const DOMAIN_RE = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const CACHE_MS = 10 * 60_000;
const cache = new Map();

export const domainOf = (email) => { const at = String(email || '').lastIndexOf('@'); return at < 0 ? '' : String(email).slice(at + 1).trim().toLowerCase().replace(/\.$/, ''); };

/** The accounts: { letter: { label, domains, notes } }, from core.email_senders, else the CRM's list. */
export async function accounts(db = DB) {
  try {
    const rows = await db.select('core', 'email_senders', 'select=letter,label,domains,notes&order=letter.asc') || [];
    if (rows.length) return Object.fromEntries(rows.map((r) => [r.letter, { label: r.label || '', domains: (r.domains || []).map((d) => String(d).toLowerCase()), notes: r.notes || '' }]));
  } catch { /* before sql/027 */ }
  return Object.fromEntries(Object.entries(RESEND_ACCOUNTS).map(([l, domains]) => [l, { label: '', domains, notes: '' }]));
}

/** Exact domains only: Resend verifies each subdomain on its own. */
export function accountFor(domain, list) {
  for (const [letter, a] of Object.entries(list)) if (a.domains.includes(domain)) return letter;
  return null;
}

/** Every Resend account key set on MKC Core. */
export function configuredKeys(env = process.env) {
  const out = [];
  for (const L of LETTERS) {
    for (const variable of [`RESEND_API_KEY_${L}`, `RESEND_KEY_${L}`]) {
      const key = String(env[variable] || '').trim();
      if (key) { out.push({ account: L, variable, key }); break; }
    }
  }
  return out;
}

/** A key's verified domains; null when it can't say (a sending-only key, or Resend unreachable). */
export async function verifiedDomains(key, fetchImpl = fetch, now = Date.now()) {
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_MS) return hit.domains;
  try {
    const res = await fetchImpl('https://api.resend.com/domains', { headers: { Authorization: `Bearer ${key}` } });
    if (res.ok) {
      const body = await res.json();
      const domains = (body.data || []).filter((d) => d && d.name && (!d.status || d.status === 'verified')).map((d) => String(d.name).toLowerCase());
      cache.set(key, { at: now, domains });
      return domains;
    }
    if (res.status === 401 || res.status === 403) cache.set(key, { at: now, domains: null });
  } catch { /* fall through to the list */ }
  return null;
}
export function clearSenderCache() { cache.clear(); }

/** The key that can send as `email`: { ok, key, account, variable, how } or { ok: false, error }. Never MKC Core's own key. */
export async function resendKeyFor(email, env = process.env, fetchImpl = fetch, db = DB) {
  const domain = domainOf(email);
  if (!domain) return { ok: false, error: `"${email}" isn’t an email address.` };
  const keys = configuredKeys(env);
  const lists = await Promise.all(keys.map((k) => verifiedDomains(k.key, fetchImpl)));
  const found = keys.findIndex((_, i) => (lists[i] || []).includes(domain));
  if (found >= 0) return { ok: true, key: keys[found].key, account: keys[found].account, variable: keys[found].variable, domain, how: 'resend' };
  const account = accountFor(domain, await accounts(db));
  const k = account && keys.find((x) => x.account === account);
  if (k) return { ok: true, key: k.key, account, variable: k.variable, domain, how: 'list' };
  return { ok: false, domain, error: account ? `RESEND_API_KEY_${account} isn’t set on MKC Core (it sends for ${domain}).` : `None of MKC’s Resend accounts set on MKC Core sends from ${domain}.` };
}

/** Which account would send as an address, for the page's "test an address" box. Never the key. */
export async function whoSends(email, env = process.env, db = DB, fetchImpl = fetch) {
  const r = await resendKeyFor(email, env, fetchImpl, db);
  return r.ok ? { ok: true, account: r.account, variable: r.variable, domain: r.domain, how: r.how } : { ok: false, domain: r.domain || '', error: r.error };
}

/** For Keys & Domains: every account (listed or with a key), its domains, its key, what Resend says, who uses it. */
export async function sendersReport(env = process.env, db = DB, fetchImpl = fetch) {
  const list = await accounts(db);
  const keys = configuredKeys(env);
  const letters = [...new Set([...Object.keys(list), ...keys.map((k) => k.account)])].sort();
  let profiles = [];
  try { profiles = await db.select('core', 'person_profiles', 'select=person_id,send_from_email&send_from_email=not.is.null') || []; } catch { profiles = []; }
  const people = profiles.length ? await db.select('core', 'people', `select=id,full_name,email&id=in.(${profiles.map((p) => p.person_id).join(',')})`) || [] : [];
  const nameOf = new Map(people.map((p) => [p.id, p.full_name || p.email]));
  const accountsOut = await Promise.all(letters.map(async (letter) => {
    const a = list[letter] || { label: '', domains: [], notes: '' };
    const k = keys.find((x) => x.account === letter);
    const verified = k ? await verifiedDomains(k.key, fetchImpl) : null;
    return {
      letter, label: a.label, domains: a.domains, notes: a.notes, listed: Boolean(list[letter]),
      variable: `RESEND_API_KEY_${letter}`, keySet: Boolean(k),
      // Only when the key has Full access can MKC Core see the account's verified domains.
      check: !k ? 'no-key' : verified === null ? 'sending-only' : 'checked',
      notVerified: verified ? a.domains.filter((d) => !verified.includes(d)) : [],
      notListed: verified ? verified.filter((d) => !a.domains.includes(d)) : [],
      people: profiles.filter((p) => a.domains.includes(domainOf(p.send_from_email))).map((p) => ({ name: nameOf.get(p.person_id) || 'Someone', email: p.send_from_email }))
    };
  }));
  const covered = new Set(Object.values(list).flatMap((a) => a.domains));
  // MKC Core's own key (RESEND_API_KEY) sends sign-in links and team emails from FROM_EMAIL: which account is that?
  const fromOf = (v) => { const m = /<([^>]+)>/.exec(String(v || '')); return domainOf(m ? m[1] : v); };
  const ownDomains = [...new Set([fromOf(env.FROM_EMAIL), fromOf(env.CLIENT_FROM_EMAIL), fromOf(env.STAFF_FROM_EMAIL)].filter(Boolean))];
  return {
    own: { keySet: Boolean(String(env.RESEND_API_KEY || '').trim()), domains: ownDomains.map((d) => ({ domain: d, account: accountFor(d, list) })) },
    accounts: accountsOut,
    // Sending addresses no account covers: their Message emails go from MKC Core's address.
    unmatched: profiles.filter((p) => !covered.has(domainOf(p.send_from_email))).map((p) => ({ name: nameOf.get(p.person_id) || 'Someone', email: p.send_from_email }))
  };
}

async function audit(db, session, action, detail) {
  try { await db.insert('core', 'audit_log', [{ actor_person_id: session.personId || null, tool: 'core', action, entity: 'email_sender', entity_id: detail.letter || null, detail }]); } catch (e) { console.error('audit failed', e && e.message); }
}

/** Adds or changes one account's name and domains. A domain belongs to one account only. */
export async function saveSender(session, b, db = DB) {
  const letter = String(b.letter || '').trim().toUpperCase();
  if (!/^[A-Z]$/.test(letter)) throw json(400, { error: 'An account is one letter, A to Z.' });
  const raw = Array.isArray(b.domains) ? b.domains : String(b.domains || '').split(/[\s,]+/);
  const domains = [...new Set(raw.map((d) => String(d).trim().toLowerCase().replace(/^@/, '').replace(/\.$/, '')).filter(Boolean))];
  const badOne = domains.find((d) => !DOMAIN_RE.test(d));
  if (badOne) throw json(400, { error: `“${clean(badOne, 80)}” isn’t a domain. Type them like befortune5.com, one per line.` });
  if (domains.length > 50) throw json(400, { error: 'That’s a lot of domains for one account: 50 at most.' });
  const list = await accounts(db);
  for (const d of domains) {
    const owner = accountFor(d, list);
    if (owner && owner !== letter) throw json(400, { error: `${d} is already on account ${owner}. A domain sends from one Resend account.` });
  }
  const row = { letter, label: clean(b.label || '', 80), domains, notes: clean(b.notes || '', 500) || null, updated_at: new Date().toISOString(), updated_by: session.personId || null };
  try {
    // First edit: keep the CRM's list as rows, so the other accounts aren't lost.
    const existing = await db.select('core', 'email_senders', 'select=letter') || [];
    if (!existing.length) await db.insert('core', 'email_senders', Object.entries(list).filter(([l]) => l !== letter).map(([l, a]) => ({ letter: l, label: a.label, domains: a.domains, notes: a.notes || null })));
    await db.insert('core', 'email_senders', [row], { onConflict: 'letter' });
  } catch (e) {
    if (e && (e.status === 404 || /PGRST205|42P01|does not exist/.test(String(e.body || e.message || '')))) throw json(409, { error: 'Sending domains switch on once the database change (sql/027) is applied.' });
    throw e;
  }
  await audit(db, session, 'email_sender.save', { letter, domains: domains.length });
  return { done: true };
}

/** Makes an account's list the domains Resend says are verified in it (its key must be allowed to list them). */
export async function matchSender(session, b, env = process.env, db = DB, fetchImpl = fetch) {
  const letter = String(b.letter || '').trim().toUpperCase();
  const k = configuredKeys(env).find((x) => x.account === letter);
  if (!k) throw json(400, { error: `RESEND_API_KEY_${/^[A-Z]$/.test(letter) ? letter : '…'} isn’t set on MKC Core.` });
  cache.delete(k.key);
  const verified = await verifiedDomains(k.key, fetchImpl);
  if (!verified) throw json(409, { error: 'That key can only send, so Resend won’t list its domains. Make a Full access key in that account, or type the domains with Edit.' });
  const list = await accounts(db);
  const a = list[letter] || { label: '', notes: '' };
  return saveSender(session, { letter, label: a.label, notes: a.notes, domains: verified }, db);
}

/** Takes an account off the list. Its key, if set, stays in Vercel until removed there. */
export async function deleteSender(session, b, env = process.env, db = DB) {
  const letter = String(b.letter || '').trim().toUpperCase();
  if (!/^[A-Z]$/.test(letter)) throw json(400, { error: 'Choose an account.' });
  await db.remove('core', 'email_senders', `letter=eq.${letter}`);
  await audit(db, session, 'email_sender.delete', { letter, keyStillSet: configuredKeys(env).some((k) => k.account === letter) });
  return { done: true };
}
