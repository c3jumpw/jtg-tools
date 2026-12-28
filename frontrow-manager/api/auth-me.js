import { select, insert, patch, json, route, originAllowed, readJson } from '../lib/core.js';
import { readCookie, hashToken, sessionCookie, COOKIE_NAME, requireSession, requireChat, hasChat, previewCookie, PREVIEW_ROLES, PREVIEW_COOKIE } from '../lib/auth.js';
import { audit } from '../lib/pipeline.js';
import { CAN } from '../lib/access.js';
import { opens } from '../lib/parts.js';
import { PARTS } from '../js/parts.js';
import { geminiConfig, levelModels } from '../lib/gemini.js';
import { getSettings } from '../lib/settings.js';
import { seenNow } from '../lib/my-sessions.js';
import { leave } from '../lib/chat.js';

export default route(async (request) => {
  const action = (new URL(request.url).searchParams.get('action') || '').toLowerCase();

  if (request.method === 'POST' && action === 'logout') {
    // Cross-site pages may not sign people out.
    if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
    const token = readCookie(request, COOKIE_NAME);
    if (token) {
      // Expire rather than delete, so the session stays in the record.
      try {
        const [gone] = await patch('core', 'sessions', `token_hash=eq.${hashToken(token)}`, { expires_at: new Date(Date.now() - 1000).toISOString() }) || [];
        if (gone) await leave(gone.person_id);
      }
      catch (e) { /* signing out still clears the cookie */ }
    }
    return json(200, { ok: true }, { 'Set-Cookie': sessionCookie('', { clear: true }) });
  }

  // Preview the Manager as a lower role, with any set of access switches
  // (super admins only). An empty role ends the preview.
  if (request.method === 'POST' && action === 'preview') {
    if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
    const session = await requireSession(request);
    if (session.realRole !== 'super_admin') return json(403, { error: 'Only super admins can preview roles.' });
    const { body, error } = await readJson(request, 400);
    if (error) return error;
    const role = PREVIEW_ROLES.includes(body.role) ? body.role : '';
    const parts = role && Array.isArray(body.parts) ? PARTS.map((p) => p.id).filter((p) => body.parts.includes(p)) : null;
    await audit(session, role ? 'staff.preview_start' : 'staff.preview_stop', session.personId, role ? { role, ...(parts ? { parts } : {}) } : {});
    return json(200, { ok: true, role: role || null, parts }, { 'Set-Cookie': previewCookie(role, parts) });
  }

  // What's new and the tour: remember what this person has been shown.
  if (request.method === 'POST' && action === 'seen') {
    if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
    const session = await requireSession(request);
    if (!session.personId) return json(200, { ok: true });
    const { body, error } = await readJson(request, 500);
    if (error) return error;
    const row = { person_id: session.personId, updated_at: new Date().toISOString() };
    if (typeof body.tour === 'string' && /^[a-z0-9_,.-]{0,200}$/.test(body.tour)) row.tour = body.tour;
    if (typeof body.changes === 'string' && /^(\d{4}-\d{2}-\d{2}\|\d{4})?$/.test(body.changes)) row.changes = body.changes;
    await insert('frontrow', 'staff_seen', row, { onConflict: 'person_id' });
    return json(200, { ok: true });
  }

  if (request.method !== 'GET') return json(405, { error: 'Method not allowed.' });

  let session;
  try {
    session = await requireSession(request);
  } catch (e) {
    if (e instanceof Response && (e.status === 401 || e.status === 403)) {
      const only = e.status === 403 ? await chatOnly(request) : null;
      if (only) return only;
      return json(200, { authenticated: false, revoked: e.status === 403 });
    }
    throw e;
  }
  await seenNow(request);
  const teamSettings = await getSettings();
  const g = geminiConfig(process.env, teamSettings.ai_level);
  let seen = { tour: '', changes: '' };
  if (session.personId) {
    try {
      const rows = await select('frontrow', 'staff_seen', `select=tour,changes&person_id=eq.${session.personId}`);
      if (rows && rows[0]) seen = { tour: rows[0].tour || '', changes: rows[0].changes || '' };
    } catch (e) { console.error('staff_seen read failed', e.message); }
  }
  // Their theme and the name they go by (My Profile).
  let profile = { theme: 'sky', knownAs: '', timezone: '', prefs: {}, badge: true };
  if (session.personId) {
    try {
      const rows = await select('core', 'person_profiles', `select=theme,known_as,timezone,prefs,notify&person_id=eq.${session.personId}`);
      if (rows && rows[0]) profile = { theme: rows[0].theme || 'sky', knownAs: rows[0].known_as || '', timezone: rows[0].timezone || '', prefs: rows[0].prefs || {}, badge: (rows[0].notify || {}).badge !== false };
    } catch (e) { console.error('person_profiles read failed', e.message); }
  }
  const res = json(200, {
    authenticated: true,
    email: session.email,
    fullName: session.fullName,
    knownAs: profile.knownAs,
    theme: profile.theme,
    // Times are shown in this zone (js/people.js applyTimeZone); empty: the browser's.
    timezone: profile.timezone,
    // Which page opens first, 12- or 24-hour times, the week's first day (My Profile → Settings).
    prefs: profile.prefs,
    // The number on the app's icon: questions waiting on them.
    badge: profile.badge,
    personId: session.personId,
    role: session.role,
    // Team Chat has its own switch (lib/chat.js).
    chat: session.chat && await hasChat(session.email),
    // Which parts of MKC Core are switched on for them (lib/parts.js). The menu follows it; the server decides.
    parts: session.parts,
    can: { ...CAN[session.role], assist: CAN[session.role].assist && opens(session, 'gemini') },
    gemini: { available: g.available && opens(session, 'gemini'), level: g.level, model: g.model, reason: g.reason, levels: levelModels() },
    defaults: { notifyOnPublish: teamSettings.notify_on_publish },
    frontrowUrl: (process.env.FRONTROW_URL || 'https://frontrow.mkcworkspace.com').replace(/\/$/, ''),
    realRole: session.realRole,
    previewing: session.previewing,
    seen,
    // The whole role table, for Settings → Roles and permissions.
    roles: session.realRole === 'super_admin' ? CAN : undefined
  });
  // A preview cookie left from before someone lost super admin does nothing
  // (lib/auth.js ignores it); clear it so it can't come back to life.
  if (!session.previewing && readCookie(request, PREVIEW_COOKIE)) res.headers.append('Set-Cookie', previewCookie(''));
  return res;
});

/** Someone with Team Chat and no role: who they are, and nothing else of MKC Core (js/app.js opens the chat alone). */
async function chatOnly(request) {
  let s;
  try { s = await requireChat(request); } catch (e) { if (e instanceof Response) return null; throw e; }
  await seenNow(request);
  return json(200, { authenticated: true, chat: true, chatOnly: true, email: s.email, fullName: s.fullName, personId: s.personId, role: null, realRole: null, can: {}, theme: 'sky', prefs: {} });
}
