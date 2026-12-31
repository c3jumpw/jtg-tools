import { json, readJson, originAllowed, rateLimited, route } from '../lib/core.js';
import { requireClient } from '../lib/client-auth.js';
import { overview, detail, act } from '../lib/client-requests.js';

/* Changes a client asks for on their own website (lib/client-requests.js, sql/062).
 * Not api/requests in MKC Core: that one is people asking for portal access.
 *
 *   GET                        their sites and pages, and every request in one list
 *   GET ?id=                   one request
 *   POST { op: 'send', pageId, what, instead, needBy?, urgent? }
 *   POST { op: 'file-start', id, name, type, size, forBoard? }   where to put one file
 *   POST { op: 'file-done', id, fileId }                         it's there: check it
 *   POST { op: 'board', id, picture: 'page' | file id, marks }   their marks; we write the page
 *   POST { op: 'yes', id, words, answer? }       "Yes, that's it", to the words on screen
 *   POST { op: 'not-quite', id, words, text }
 *   POST { op: 'good', id, version }             "Looks good", to the version on screen
 *   POST { op: 'change', id, version, text }
 *   POST { op: 'message', id, text } · { op: 'withdraw', id } */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const client = await requireClient(request);
  if (request.method === 'GET') {
    const id = new URL(request.url).searchParams.get('id');
    return json(200, id === null ? await overview(client) : await detail(client, id));
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  if (rateLimited(`fr-site-requests:${client.contactId}`, 240, 60 * 60 * 1000)) return json(429, { error: 'That’s a lot in an hour. Please wait a little.' });
  const { body, error } = await readJson(request, 60000);
  if (error) return error;
  return json(200, await act(client, body));
});
