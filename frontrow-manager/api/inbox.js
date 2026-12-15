import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { threads, thread, act, newCount, recordConversations, settings, connectQuo, disconnectQuo, testQuo, lineAccess } from '../lib/inbox.js';

/* Inbox: Quo calls and texts, matched to Sales records (lib/inbox.js).
 *
 *   GET ?filter=new|all|archived&q=     the threads you can see
 *   GET ?thread=<key>                   one thread
 *   GET ?record=<id>                    a Sales record's conversations (its page)
 *   GET ?op=count                       how many items need you (the menu's number)
 *   GET ?op=settings                    super admins: Quo connection and lines
 *   POST { op: 'log'|'link'|'lead'|'done'|'archive'|'unarchive'|'reply'|'suggest', key, … }
 *   POST { op: 'connect'|'disconnect'|'test'|'line-people', … }   super admins */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  const url = new URL(request.url);
  if (request.method === 'GET') {
    const op = url.searchParams.get('op');
    if (op === 'count') return json(200, { new: await newCount(session) });
    if (op === 'settings') return json(200, await settings(session));
    if (url.searchParams.has('record')) return json(200, await recordConversations(session, url.searchParams.get('record')));
    if (url.searchParams.has('thread')) return json(200, await thread(session, url.searchParams.get('thread')));
    return json(200, await threads(session, url.searchParams.get('filter') || 'new', url.searchParams.get('q') || ''));
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 8000);
  if (error) return error;
  if (body.op === 'connect') return json(200, await connectQuo(session));
  if (body.op === 'disconnect') return json(200, await disconnectQuo(session));
  if (body.op === 'test') return json(200, await testQuo(session));
  if (body.op === 'line-people') return json(200, await lineAccess(session, body));
  return json(200, await act(session, body));
});
