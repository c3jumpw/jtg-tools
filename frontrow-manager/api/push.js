import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { publicKey, subscribe, unsubscribe, devices, setKinds, notify, nextFor } from '../lib/push.js';

/* Push notifications (lib/push.js): each person's devices and what they want to hear about.
 *
 *   GET  ?op=key                       the public key a browser subscribes with
 *   GET  ?op=next                      what a woken device shows (sw.js asks this)
 *   GET  (no op)                       your devices and which kinds are on
 *   POST { op: 'subscribe', subscription, label }   this device on
 *   POST { op: 'unsubscribe', endpoint | id }       a device off
 *   POST { op: 'kinds', notify: { inbox, requests, work } }
 *   POST { op: 'test' }                a test notification to all your devices */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (!session.personId) return json(400, { error: 'Your profile isn’t set up yet. Sign out and back in.' });
  const url = new URL(request.url);
  if (request.method === 'GET') {
    const op = url.searchParams.get('op');
    if (op === 'key') return json(200, { publicKey: await publicKey() });
    if (op === 'next') return json(200, await nextFor(session));
    return json(200, await devices(session));
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 4000);
  if (error) return error;
  if (body.op === 'subscribe') return json(200, await subscribe(session, body));
  if (body.op === 'unsubscribe') return json(200, await unsubscribe(session, body));
  if (body.op === 'kinds') return json(200, await setKinds(session, body));
  if (body.op === 'test') {
    const r = await notify([session.personId], { kind: 'test', title: 'MKC Core notifications are on', body: 'You’ll hear about your Inbox, change requests and Work here.', url: '/#/profile/notifications' });
    return json(200, r);
  }
  return json(400, { error: 'Unknown action.' });
});
