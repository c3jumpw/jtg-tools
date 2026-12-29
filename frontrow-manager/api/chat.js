import { json, originAllowed, route, rateLimited, readJson } from '../lib/core.js';
import { requireChat } from '../lib/auth.js';
import { overview, count, readRoom, longText, adminView, act } from '../lib/chat.js';

/* MKC Core — Team Chat (lib/chat.js, sql/051). Open to people with the chat
 * switch, whatever their role; a role alone doesn't open it.
 *
 *   GET                          rooms with what's unread, people to write to, who's here, what you can do
 *   GET ?view=count              { unread, tagged }: the number on the button
 *   GET ?view=room&id=           a room's newest messages; &before= older ones; &since= what changed
 *                                (&place=core with either: the chat is open but nobody has touched it for a while)
 *   GET ?view=long&id=           a message's folded text
 *   GET ?view=admin              who has the switch, and the rooms (super admins)
 *
 *   POST { op: 'send', room, text, long?, longTitle?, reply?, item?, ref? }
 *   POST { op: 'read', room, upto? }          read up to a message
 *   POST { op: 'edit', message, text }        your own, for 15 minutes
 *   POST { op: 'remove', message }            your own; any, for super admins
 *   POST { op: 'react', message, emoji, on }  one of six reactions, or taking yours back
 *   POST { op: 'dm', person }                 the direct message with someone
 *   POST { op: 'task', message, room, project, title, body?, due?, assignees? }   a Work item from a message
 *   POST { op: 'room', room?, name, topic, shared, archived? }                    super admins
 *   POST { op: 'member', room, person, on }                                       super admins
 *   POST { op: 'switch', person, on }         the chat switch                     super admins
 *   POST { op: 'wake-key', bot, way: grok | claude, url, key }   how a bot is woken, into Supabase Vault (sql/053)
 *   POST { op: 'wake-switch', bot?, on, nextLook? }   a bot's wake-ups, or all of them with no bot   super admins
 *   POST { op: 'wake-test', bot }             one test wake-up, counted like any other   super admins */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireChat(request);
  if (request.method === 'GET') {
    const q = new URL(request.url).searchParams;
    const view = q.get('view') || '';
    if (view === 'count') return json(200, await count(session));
    if (view === 'room') return json(200, await readRoom(session, { room: q.get('id'), before: q.get('before'), since: q.get('since'), place: q.get('place') }));
    if (view === 'long') return json(200, await longText(session, q.get('id')));
    if (view === 'admin') return json(200, await adminView(session));
    if (view) return json(400, { error: 'Unknown view.' });
    return json(200, await overview(session, undefined, q.get('place')));
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  if (rateLimited(`chat:${session.personId}`, 120, 60_000)) return json(429, { error: 'That’s a lot at once. Wait a minute and try again.' });
  const { body, error } = await readJson(request, 60000);
  if (error) return error;
  return json(200, await act(session, body));
});
