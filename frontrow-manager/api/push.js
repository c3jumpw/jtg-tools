import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { publicKey, subscribe, unsubscribe, devices, saveChoices, notify, nextFor, meetingCall } from '../lib/push.js';

/* Push notifications (lib/push.js): each person's devices and what they want to hear about.
 *
 *   GET  ?op=key                       the public key a browser subscribes with
 *   GET  ?op=meeting&id=               a team meeting you were called to (its Join page)
 *   GET  (no op)                       your devices, choices and last notifications
 *   POST { op: 'next', endpoint }      what a woken device shows (sw.js asks this)
 *   POST { op: 'subscribe', subscription, label, replaces? }   this device on
 *   POST { op: 'unsubscribe', endpoint | id }       a device off
 *   POST { op: 'choices', notify?: { input, work, due, meeting, inbox, requests }, quiet?, details?, badge? }
 *   POST { op: 'test' }                a test notification to all your devices */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (!session.personId) return json(400, { error: 'Your profile isn’t set up yet. Sign out and back in.' });
  const url = new URL(request.url);
  if (request.method === 'GET') {
    const op = url.searchParams.get('op');
    if (op === 'key') return json(200, { publicKey: await publicKey() });
    if (op === 'meeting') return json(200, await meetingCall(session, url.searchParams.get('id')));
    return json(200, await devices(session));
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 4000);
  if (error) return error;
  if (body.op === 'subscribe') return json(200, await subscribe(session, body));
  if (body.op === 'unsubscribe') return json(200, await unsubscribe(session, body));
  if (body.op === 'next') return json(200, await nextFor(session, String(body.endpoint || '').slice(0, 1000)));
  if (body.op === 'choices') return json(200, await saveChoices(session, body));
  if (body.op === 'test') {
    const r = await notify([session.personId], { kind: 'test', title: 'It works', body: 'This is how MKC Core will let you know.', url: '/#/profile/settings' });
    return json(200, r);
  }
  return json(400, { error: 'Unknown action.' });
});
