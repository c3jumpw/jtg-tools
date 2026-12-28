import { select, insert, patch, remove, json, UUID_RE } from './core.js';
import { pushFor, publicKey, vapidHeader } from './web-push.js';
import { openTo } from './notify.js';
import { opens, partOfPage } from './parts.js';

/* MKC Core — push notifications for the team (MK, Dec 15, 2026: "enable push
 * notifications"; settings, Dec 23). Each person turns them on for each phone
 * or computer in My Profile → Settings. How a push works, quiet hours and
 * private previews are in lib/web-push.js, shared with the client portal.
 *
 *   subscribe / unsubscribe / devices     a person's devices and choices
 *   saveChoices(session, b)               kinds, quiet hours, details, the icon's number
 *   notify(personIds, { kind, … })        tell people, best effort: never throws
 *   nextFor(session, endpoint)            what a woken device should show
 *   meetingCall(session, id)              a team meeting they were called to, for its Join page
 *   release(opts)                         the timer: quiet hours that are over */

const DB = { select, insert, patch, remove };
export const KINDS = {
  input: 'Questions waiting on you',
  work: 'Work assigned to you',
  due: 'Reminders, and what’s due each morning at 8',
  meeting: 'Team meetings',
  inbox: 'Texts and calls in your Inbox',
  requests: 'Profile change requests',
  chat: 'Team Chat: when someone tags you or writes to you',
  test: 'Tests'
};
const team = pushFor({
  schema: 'core', owner: 'person_id', kinds: KINDS,
  hidden: { input: 'A question is waiting on you', work: 'Something new in Work', due: 'Something is due', meeting: 'A team meeting is starting', inbox: 'Something new in your Inbox', requests: 'A profile request', chat: 'New in Team Chat' },
  prefs: { schema: 'core', table: 'person_profiles', col: 'notify' }
});
export { publicKey, vapidHeader };

/** MK's office, the one other site a notification may open (core.office_call, sql/045; sw.js checks it again). */
const OFFICE_LINK = /^https:\/\/mkp-office\.mkcworkspace\.com\/[^\s<>"\\]*$/;
/** A meeting's own page in MKC Core, with its Join button (js/meeting.js). */
const meetingPage = (r) => `/#/meeting/${r.id}`;

const me = (session) => { if (!session.personId) throw json(400, { error: 'Your profile isn’t set up yet. Sign out and back in.' }); return session.personId; };

export const subscribe = (session, b, db = DB) => team.subscribe(me(session), b, db);
export const unsubscribe = (session, b, db = DB) => team.unsubscribe(me(session), b, db);
export const keepOnly = (session, endpoint, db = DB) => team.keepOnly(me(session), endpoint, db);
export const saveChoices = (session, b, db = DB) => team.save(me(session), b, db).then(() => devices(session, db));
/** The part a notification is about: where its link leads, or its kind's. Tests, meetings and profile requests
 *  belong to none, and the chat only ever tells its own members. */
const PART_OF_KIND = { input: 'tasks', work: 'tasks', due: 'tasks', inbox: 'crm' };
const partOfNote = (n) => (['chat', 'meeting', 'test', 'requests'].includes(n.kind) ? null : partOfPage(n.url) || PART_OF_KIND[n.kind] || null);
const canOpenNote = (session) => (r) => { const p = partOfNote(r); return !p || opens(session, p); };

export async function notify(personIds, note, opts = {}) {
  const part = partOfNote(note);
  return team.notify(part ? await openTo(personIds || [], part, opts.db || DB) : personIds, note, opts);
}
export const release = (opts = {}) => team.release(opts);

export async function devices(session, db = DB) {
  const d = await team.devices(me(session), db);
  return { ...d, recent: (await team.recent(me(session), db)).filter(canOpenNote(session)).map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, url: r.kind === 'meeting' ? meetingPage(r) : r.url || '/', at: r.created_at })) };
}

/** What a woken device shows, and the number for the app's icon: questions waiting on this person. */
export async function nextFor(session, endpoint = '', db = DB, now = Date.now()) {
  const id = me(session);
  // One written before a part was switched off isn't shown after.
  const notifications = (await team.nextFor(id, endpoint, db, now)).notifications.filter(canOpenNote(session));
  // Several questions at once are one notification: "4 questions are waiting on you".
  const asked = notifications.filter((r) => r.kind === 'input');
  if (asked.length > 2) notifications.splice(0, notifications.length, ...notifications.filter((r) => r.kind !== 'input'), { id: asked[asked.length - 1].id, kind: 'input', title: `${asked.length} questions are waiting on you`, body: asked.map((r) => r.body).filter(Boolean).slice(0, 2).join(' · '), url: '/#/work/t/input' });
  const out = { notifications: notifications.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, url: r.kind === 'more' ? '/#/profile/settings' : r.kind === 'meeting' && !OFFICE_LINK.test(r.url) ? meetingPage(r) : r.url || '/', ...(r.kind === 'meeting' ? { page: meetingPage(r) } : {}) })) };
  const [p] = await db.select('core', 'person_profiles', `select=notify&person_id=eq.${id}`) || [];
  if ((!p || (p.notify || {}).badge !== false) && opens(session, 'tasks')) {
    // Asked for here, not at the top: lib/asks.js itself uses this file.
    try { const { openAsks } = await import('./asks.js'); out.badge = (await openAsks(session, { db, now })).asks.length; } catch (e) { console.error('badge count failed', e && e.message); }
  }
  return out;
}

/** One of this person's own team meetings: { title, body, url, at }. */
export async function meetingCall(session, id, db = DB) {
  const [r] = UUID_RE.test(String(id || '')) ? await db.select('core', 'notifications', `select=title,body,url,called_for,created_at&id=eq.${id}&person_id=eq.${me(session)}&kind=eq.meeting`) || [] : [];
  if (!r) throw json(404, { error: 'That meeting isn’t here any more.' });
  return { title: r.title, body: r.body, url: OFFICE_LINK.test(r.url) ? r.url : '', at: r.called_for || r.created_at };
}

/** Super admins, for change requests: by their access, and the built-in ones by email. */
export async function superAdminIds(db = DB, env = process.env) {
  const rows = await db.select('core', 'tool_access', 'select=person_id&tool=eq.frontrow&role=eq.super_admin') || [];
  const ids = new Set(rows.map((r) => r.person_id));
  const boot = String(env.PORTAL_ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (boot.length) {
    const people = await db.select('core', 'people', 'select=id,email,active') || [];
    for (const p of people) if (p.active !== false && boot.includes(String(p.email).toLowerCase())) ids.add(p.id);
  }
  return [...ids];
}
