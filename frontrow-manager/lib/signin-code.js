import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { select, insert, patch } from './core.js';

/* The code in a sign-in email, beside the link (sql/038).
 *
 * An app added to an iPhone's Home Screen keeps its own sign-in, and a link
 * tapped in Mail opens Safari, so inside the app there has to be something to
 * type. Eight digits, 15 minutes, five tries; only the newest one works, and
 * spending the code or its link ends both. Kept as a keyed fingerprint.
 *
 *   makeCode(email, linkHash, ip)   a new code, or null when too many were asked for this hour
 *   useCode(email, code)            { ok } or { error: 'badcode' | 'codegone' }
 *   endCodeOf(linkHash)             the link was used: its code is over */

const DB = { select, insert, patch };
const TRIES = 5;
const PER_HOUR = 8;
const TTL = 15 * 60_000;
const print = (email, code, env) => createHmac('sha256', String(env.SUPABASE_SERVICE_ROLE_KEY || '')).update(`signin-code:${email}:${code}`).digest('hex');

export async function makeCode(email, linkHash, ip, { db = DB, env = process.env, now = Date.now() } = {}) {
  const recent = await db.select('core', 'signin_codes', `select=id&email=eq.${encodeURIComponent(email)}&created_at=gte.${encodeURIComponent(new Date(now - 3600_000).toISOString())}`) || [];
  if (recent.length >= PER_HOUR) return null;
  const code = String(randomInt(0, 100_000_000)).padStart(8, '0');
  await db.insert('core', 'signin_codes', [{ email, code_hash: print(email, code, env), link_hash: linkHash, ip: ip || null, attempts: 0, created_at: new Date(now).toISOString(), expires_at: new Date(now + TTL).toISOString() }]);
  return code;
}

export async function useCode(email, code, { db = DB, env = process.env, now = Date.now() } = {}) {
  const [row] = await db.select('core', 'signin_codes', `select=id,code_hash,link_hash,attempts,expires_at,used_at&email=eq.${encodeURIComponent(email)}&order=created_at.desc&limit=1`) || [];
  if (!row || row.used_at || Date.parse(row.expires_at) <= now || row.attempts >= TRIES) return { error: 'codegone' };
  // Counted before it is checked, and only from the count just read, so guesses made at the same moment can't share a try.
  const counted = await db.patch('core', 'signin_codes', `id=eq.${row.id}&attempts=eq.${row.attempts}&used_at=is.null`, { attempts: row.attempts + 1 }) || [];
  if (!counted.length) return { error: 'badcode' };
  const a = Buffer.from(row.code_hash), b = Buffer.from(print(email, code, env));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { error: row.attempts + 1 >= TRIES ? 'codegone' : 'badcode' };
  return { ok: true, id: row.id, linkHash: row.link_hash };
}

/** Marks it used; false when someone else just did. */
export async function spendCode(found, { db = DB, now = Date.now() } = {}) {
  const at = new Date(now).toISOString();
  const spent = await db.patch('core', 'signin_codes', `id=eq.${found.id}&used_at=is.null`, { used_at: at }) || [];
  if (!spent.length) return false;
  await db.patch('core', 'magic_links', `token_hash=eq.${found.linkHash}&used_at=is.null`, { used_at: at });
  return true;
}

export async function endCodeOf(linkHash, { db = DB } = {}) {
  try { await db.patch('core', 'signin_codes', `link_hash=eq.${linkHash}&used_at=is.null`, { used_at: new Date().toISOString() }); } catch (e) { console.error('signin code not ended', e && e.message); }
}
