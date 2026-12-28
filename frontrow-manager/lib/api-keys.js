import { createHash, randomBytes } from 'node:crypto';
import { select, insert, patch, json } from './core.js';

/* MKC Core — keys other MKC services use to call MKC Core (sql/017).
 *
 * A super admin makes a key in Admin Console → MKC Core → Connections. It is
 * returned once, to the browser that asked, and only its SHA-256 hash is
 * kept. One live key per purpose: making a new one revokes the old.
 *
 *   PURPOSES     what each key may do, and where it goes
 *   createKey    super admins (the route checks); returns { key, hint }
 *   keysList     what the Admin Console shows: hint, dates, never the key
 *   revokeKey    stops a key working
 *   checkKey     a route's test of an Authorization: Bearer header
 *   botOfKey     which bot a key belongs to, for a door made for bots (api/chat-connector.js)
 *
 * Every function takes an optional db ({ select, insert, patch }) so tests can pass a fake.
 */

const DB = { select, insert, patch };

export const PURPOSES = {
  'crm-intake': {
    label: 'CRM intake',
    what: 'Lets the CRM’s web-form intake write new leads and their activity into MKC Core once the CRM lists live here.',
    where: 'Vercel project jtg-tools-mkc-crm → Settings → Environment Variables → MKC_CORE_INTAKE_KEY (Production), then redeploy.'
  },
  forms: {
    label: 'Forms and booking pages',
    what: 'Lets the JTG sites’ forms and the booking system (start.befortune5.com) send leads and bookings to MKC Core and read its team list, once they point here instead of the CRM.',
    where: 'Each site’s and the booking system’s settings: their X-Form-Secret, with the address changed to https://core.mkcworkspace.com/api/… (lead-activity, booking-created, team-directory).'
  },
  // A bot outside Claude. `bot` is its code in core.agents; `opens` lists what the key opens, so more can be added without a new kind of key.
  'chat-pam': {
    label: 'Team Chat for Pam (Grok)',
    what: 'Lets Pam read and post in Team Chat, in rooms marked “shared computer” only. Every Grok bot on the account shares one computer, so treat this as that computer’s key. It opens nothing else in MKC Core.',
    where: 'Grok → Settings → Connectors → Custom: address https://core.mkcworkspace.com/api/chat-connector, header Authorization, value “Bearer ” and then the key.',
    bot: 'relay', opens: ['chat']
  }
};

/** What a bot's key can open. One not ready opens nothing, even if a key lists it: a bot's own tasks wait for a door
 *  of their own (its items, never the rest of Work), built and checked before this says so. */
export const KEY_PARTS = {
  chat: { label: 'Team Chat', ready: true },
  own_tasks: { label: 'Its own tasks', ready: false }
};

const hashOf = (key) => createHash('sha256').update(String(key)).digest('hex');
const notApplied = (e) => Boolean(e && (e.status === 404 || e.status === 400) && /PGRST20[45]|42P01|does not exist/i.test(String(e.body || e.message || '')));

async function audit(db, session, action, detail) {
  try {
    await db.insert('core', 'audit_log', [{ actor_person_id: session.personId || null, tool: 'core', action, entity: 'api_key', entity_id: null, detail: detail || {} }]);
  } catch (e) {
    console.error('core audit failed', action, e && e.message);
  }
}

/** The keys the Admin Console shows, one row per purpose: { ready, keys: [{ purpose, label, what, where, live }] }. */
export async function keysList(db = DB) {
  let rows;
  try {
    rows = await db.select('core', 'api_keys', 'select=id,purpose,key_hint,created_at,last_used_at,revoked_at&order=created_at.desc&limit=50') || [];
  } catch (e) {
    if (notApplied(e)) return { ready: false, keys: [] };
    throw e;
  }
  return {
    ready: true,
    keys: Object.entries(PURPOSES).map(([purpose, p]) => {
      const live = rows.find((r) => r.purpose === purpose && !r.revoked_at);
      return { purpose, label: p.label, what: p.what, where: p.where, live: live ? { id: live.id, hint: live.key_hint, created_at: live.created_at, last_used_at: live.last_used_at || null } : null };
    })
  };
}

/** Makes a key for a purpose; any earlier live key for it stops working. Returns the key once. */
export async function createKey(session, { purpose }, db = DB) {
  if (!PURPOSES[purpose]) throw json(400, { error: 'That isn’t a kind of key MKC Core makes.' });
  const key = `mkc_${randomBytes(24).toString('hex')}`;
  const hint = key.slice(-4);
  const now = new Date().toISOString();
  try {
    await db.patch('core', 'api_keys', `purpose=eq.${purpose}&revoked_at=is.null`, { revoked_at: now, revoked_by: session.personId || null });
    await db.insert('core', 'api_keys', [{ purpose, label: PURPOSES[purpose].label, key_hash: hashOf(key), key_hint: hint, created_by: session.personId || null, created_at: now }]);
  } catch (e) {
    if (notApplied(e)) throw json(409, { error: 'Keys switch on once migration 017 is applied.', code: 'not_ready' });
    throw e;
  }
  await audit(db, session, 'core.key_create', { purpose, hint });
  return { done: true, purpose, key, hint, where: PURPOSES[purpose].where };
}

/** Stops the live key for a purpose. */
export async function revokeKey(session, { purpose }, db = DB) {
  if (!PURPOSES[purpose]) throw json(400, { error: 'That isn’t a kind of key MKC Core makes.' });
  const rows = await db.patch('core', 'api_keys', `purpose=eq.${purpose}&revoked_at=is.null`, { revoked_at: new Date().toISOString(), revoked_by: session.personId || null }) || [];
  await audit(db, session, 'core.key_revoke', { purpose, revoked: rows.length });
  return { done: true, purpose, revoked: rows.length };
}

const lastTouch = new Map();

/** Whether a request carries a live key for this purpose ("Authorization: Bearer mkc_…"). */
export async function checkKey(request, purpose, db = DB) {
  const m = /^Bearer\s+(mkc_[0-9a-f]{48})$/.exec(String(request.headers.get('authorization') || '').trim());
  return m ? keyMatches(m[1], purpose, db) : false;
}

/** The bot a key belongs to, if the key is live and opens this part of MKC Core: { code, personId }, or null. */
export async function botOfKey(request, part, db = DB) {
  if (!KEY_PARTS[part] || !KEY_PARTS[part].ready) return null;
  for (const [purpose, p] of Object.entries(PURPOSES)) {
    if (!p.bot || !(p.opens || []).includes(part) || !(await checkKey(request, purpose, db))) continue;
    const [a] = await db.select('core', 'agents', `select=code,status,person_id&code=eq.${p.bot}`) || [];
    return a && a.person_id && !['paused', 'retired'].includes(a.status) ? { code: a.code, personId: a.person_id } : null;
  }
  return null;
}

/** Whether a key (as given, e.g. in an X-Form-Secret header) is a live one for this purpose. */
export async function keyMatches(key, purpose, db = DB) {
  if (!/^mkc_[0-9a-f]{48}$/.test(String(key || ''))) return false;
  let rows;
  try {
    rows = await db.select('core', 'api_keys', `select=id,purpose,revoked_at&key_hash=eq.${hashOf(key)}`) || [];
  } catch (e) {
    if (notApplied(e)) return false;
    throw e;
  }
  const hit = rows.find((r) => r.purpose === purpose && !r.revoked_at);
  if (!hit) return false;
  // "Last used" to the minute is plenty: one write a minute at most.
  const now = Date.now();
  if (!lastTouch.has(hit.id) || now - lastTouch.get(hit.id) > 60_000) {
    lastTouch.set(hit.id, now);
    try { await db.patch('core', 'api_keys', `id=eq.${hit.id}`, { last_used_at: new Date(now).toISOString() }); } catch (e) { console.error('key last_used failed', e && e.message); }
  }
  return true;
}
