import { select, patch, json } from './core.js';
import { hashToken, readCookie, COOKIE_NAME } from './auth.js';
import { keepOnly } from './push.js';
import { audit } from './pipeline.js';

/* Where someone is signed in (My Profile → Settings, Dec 23, 2026).
 *
 *   mySessions(session, request)        their open sign-ins, this one marked
 *   signOutOne(session, request, id)    ends one of the others
 *   signOutOthers(session, request, endpoint)   ends every other one, and stops their notifications
 *   seenNow(request)                    notes that this device just opened MKC Core
 *
 * A sign-in is named by the first part of its fingerprint: enough to pick
 * one, no use for anything else. MKC Admin shares these sign-ins. */

const DB = { select, patch };
const ID = /^[0-9a-f]{16}$/;
const mine = (request) => { const t = readCookie(request, COOKIE_NAME); return t ? hashToken(t) : ''; };
const past = () => new Date(Date.now() - 1000).toISOString();

export async function mySessions(session, request, db = DB) {
  const here = mine(request);
  const rows = await db.select('core', 'sessions', `select=token_hash,user_agent,created_at,last_seen_at&email=eq.${encodeURIComponent(session.email)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&order=created_at.desc&limit=30`) || [];
  return {
    sessions: rows.map((r) => ({ id: String(r.token_hash).slice(0, 16), ua: String(r.user_agent || '').slice(0, 300), since: r.created_at, seen: r.last_seen_at || r.created_at, here: r.token_hash === here }))
      .sort((a, b) => (b.here - a.here) || (Date.parse(b.seen) - Date.parse(a.seen)))
  };
}

export async function signOutOne(session, request, id, db = DB) {
  if (!ID.test(String(id || ''))) throw json(400, { error: 'Choose a device.' });
  if (mine(request).startsWith(id)) throw json(400, { error: 'That’s this device. Use Sign Out in the menu.' });
  const rows = await db.patch('core', 'sessions', `email=eq.${encodeURIComponent(session.email)}&token_hash=ilike.${id}*`, { expires_at: past() }) || [];
  if (rows.length) await audit(session, 'staff.sign_out_device', session.personId, {});
  return mySessions(session, request, db);
}

export async function signOutOthers(session, request, endpoint, db = DB) {
  const rows = await db.patch('core', 'sessions', `email=eq.${encodeURIComponent(session.email)}&token_hash=neq.${mine(request)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}`, { expires_at: past() }) || [];
  if (session.personId) await keepOnly(session, String(endpoint || '').slice(0, 1000));
  await audit(session, 'staff.sign_out_others', session.personId, { devices: rows.length });
  return { ...(await mySessions(session, request, db)), ended: rows.length };
}

export async function seenNow(request, db = DB) {
  const here = mine(request);
  if (!here) return;
  try { await db.patch('core', 'sessions', `token_hash=eq.${here}`, { last_seen_at: new Date().toISOString() }); } catch (e) { console.error('last seen not saved', e && e.message); }
}
