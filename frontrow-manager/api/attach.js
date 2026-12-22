import { json, route, rateLimited, clientIp } from '../lib/core.js';
import { receive, ATTACH_BYTES } from '../lib/work-files.js';

/* POST /api/attach — a picture or PDF for a Work description, from an
 * assistant (lib/work-files.js). The file is the request's body; the
 * one-time code from core.hub_attach goes in X-Upload-Code. No sign-in:
 * the code is good for one file on one item, for 30 minutes. */

export default route(async (request) => {
  if (request.method !== 'POST' && request.method !== 'PUT') return json(405, { error: 'Send the file with POST.' });
  if (rateLimited(`attach:${clientIp(request)}`, 60, 10 * 60_000)) return json(429, { error: 'Too many files at once. Try again in a few minutes.' });
  if (Number(request.headers.get('content-length')) > ATTACH_BYTES + 1024) return json(413, { error: 'That file is over 4 MB. Make it smaller and send it again.' });
  const bytes = new Uint8Array(await request.arrayBuffer());
  return json(200, await receive(request.headers.get('x-upload-code'), bytes));
});
