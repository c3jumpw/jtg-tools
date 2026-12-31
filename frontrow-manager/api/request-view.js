import { route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { fileFor } from '../lib/site-requests.js';
import { SEALED_HEADERS } from '../lib/sanitize.js';

/* GET ?id=<file> · ?page=<page>: a file on a client's site request, or our
 * picture of a page, for someone who may see that account. Pictures go to a
 * link that lasts five minutes; a PDF is saved, never opened here; the page our
 * server wrote from a client's marks is served sealed. */

const gone = (status = 404) => new Response('<!doctype html><title>Not available</title><p>This isn’t available.</p>', { status, headers: SEALED_HEADERS });

export default route(async (request) => {
  if (request.method !== 'GET') return gone(405);
  let session;
  try { session = await requireSession(request); } catch { return gone(401); }
  const q = new URL(request.url).searchParams;
  const f = await fileFor(session, { id: q.get('id'), pageId: q.get('page') });
  if (f && f.html) return new Response(f.html, { status: 200, headers: SEALED_HEADERS });
  return f && f.link ? new Response(null, { status: 302, headers: { Location: f.link, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } }) : gone();
});
