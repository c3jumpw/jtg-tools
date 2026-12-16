/* MKC Core — which Resend account sends for which domain (moved from the MKC
 * CRM's api/_lib/senders.ts, Dec 15, 2026), so Message emails can go out as
 * the team member's own address, as the CRM's did.
 *
 * A Resend key can only send from domains verified in its own account, and
 * MKC's domains are spread over several accounts. Each account's key is one
 * Vercel setting on MKC Core: RESEND_API_KEY_<letter> (A, B, C…; the letters
 * are only labels), marked Sensitive. MKC Core asks Resend which domains each
 * key's account has verified (keys with "Full access"); for "Sending access"
 * keys, which can't list domains, the list below is used.
 *
 * When no key can send from someone's address, Message falls back to MKC
 * Core's own sender with their name, and replies still go to them. */

export const RESEND_ACCOUNTS = {
  A: ['mkcworkspace.com', 'befortune5.com', 'buildmystart-up.com'],
  B: ['mkholdinco.com', 'j-tgroup.com', 'wearepartydesigners.com'],
  C: ['bcm.mambaykanu.com', 'apply1234.com', 'mambaykanu.com'],
  D: ['go-unybase.unywebs.com', 'unywebs.com'],
  E: ['fortune5ceo.com']
  // F, G, H: their domains are found from Resend.
};
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const CACHE_MS = 10 * 60_000;
const cache = new Map();

export const domainOf = (email) => { const at = String(email || '').lastIndexOf('@'); return at < 0 ? '' : String(email).slice(at + 1).trim().toLowerCase().replace(/\.$/, ''); };

/** Exact domains only: Resend verifies each subdomain on its own. */
export function accountFor(domain) {
  for (const [account, domains] of Object.entries(RESEND_ACCOUNTS)) if (domains.includes(domain)) return account;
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

/** A key's verified domains, or null when it can't say (a sending-only key, or Resend unreachable). */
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
export async function resendKeyFor(email, env = process.env, fetchImpl = fetch) {
  const domain = domainOf(email);
  if (!domain) return { ok: false, error: `"${email}" isn’t an email address.` };
  const keys = configuredKeys(env);
  const lists = await Promise.all(keys.map((k) => verifiedDomains(k.key, fetchImpl)));
  const found = keys.findIndex((_, i) => (lists[i] || []).includes(domain));
  if (found >= 0) return { ok: true, key: keys[found].key, account: keys[found].account, variable: keys[found].variable, domain, how: 'resend' };
  const account = accountFor(domain);
  const k = account && keys.find((x) => x.account === account);
  if (k) return { ok: true, key: k.key, account, variable: k.variable, domain, how: 'list' };
  return { ok: false, domain, error: account ? `RESEND_API_KEY_${account} isn’t set on MKC Core (it sends for ${domain}).` : `None of MKC’s Resend accounts set on MKC Core sends from ${domain}.` };
}
