import { esc, route } from '../lib/core.js';
import { requireClient } from '../lib/client-auth.js';
import { fileFor } from '../lib/client-requests.js';
import { fileLink, readFile } from '../lib/request-kit.js';
import { asDocument, SEALED_HEADERS } from '../lib/sanitize.js';

/* GET ?id=<file>    a file on one of the client's site requests
 * GET ?page=<page>  our picture of a page they can ask about
 *
 * Checked against their companies every time. A picture goes to a link that
 * lasts five minutes; a PDF is saved, never opened here; their marked-up page,
 * which our own server wrote, is served sealed (SEALED_HEADERS). Not theirs,
 * removed or made up: the same "not available". */

const page = (status, title, message) => new Response(asDocument(`<h1>${esc(title)}</h1><p>${esc(message)}</p>`, title).replace(/<style>[\s\S]*?<\/style>/, ''), { status, headers: SEALED_HEADERS });

export default route(async (request) => {
  if (request.method !== 'GET') return page(405, 'Not available', 'Open this from your portal.');
  let client;
  try { client = await requireClient(request); } catch { return page(401, 'Signed out', 'Sign in to your portal again to see this.'); }
  const q = new URL(request.url).searchParams;
  const gone = () => page(404, 'Not available', 'This isn’t available.');
  const f = await fileFor(client, { id: q.get('id'), pageId: q.get('page') });
  if (!f) return gone();
  if (f.type === 'text/html') {
    const bytes = await readFile(f.path);
    return bytes ? new Response(bytes, { status: 200, headers: SEALED_HEADERS }) : gone();
  }
  const link = await fileLink(f.path, { download: f.type === 'application/pdf' ? f.name : '' });
  return link ? new Response(null, { status: 302, headers: { Location: link, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } }) : gone();
});
