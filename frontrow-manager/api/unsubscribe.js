import { route, rateLimited, clientIp, esc } from '../lib/core.js';
import { unsubscribe } from '../lib/brand-mail.js';

/* The way out of a brand's marketing email (lib/brand-mail.js). No sign-in:
 * the link in the email is the key.
 *
 *   GET  ?t=   a page with one button. Opening it changes nothing, so a mail
 *              scanner that follows the link can't unsubscribe someone.
 *   POST ?t=   stops them: from the button, or the mail app's own
 *              Unsubscribe (List-Unsubscribe-Post, one click). */

const page = (title, inner, status = 200) => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F3F6FA;color:#12263F;font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}main{background:#fff;border:1px solid #E1E6EE;border-radius:16px;padding:32px 28px;margin:20px;max-width:420px}h1{font-size:22px;line-height:1.3;margin:0 0 8px}p{margin:0 0 20px;color:#4A5870;overflow-wrap:anywhere}button{width:100%;min-height:48px;border:0;border-radius:999px;background:#2152C4;color:#fff;font:600 16px inherit;cursor:pointer}p:last-child{margin:0}</style></head><body><main>${inner}</main></body></html>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });

export default route(async (request) => {
  if (rateLimited(`unsub:${clientIp(request)}`, 60, 10 * 60_000)) return page('Try again soon', '<h1>Try again in a few minutes</h1><p>That was a lot of requests at once.</p>', 429);
  const token = new URL(request.url).searchParams.get('t');
  const stop = request.method === 'POST';
  if (!stop && request.method !== 'GET') return page('Not found', '<h1>Open the link from your email</h1>', 405);
  const r = await unsubscribe(token, stop);
  if (!r) return page('Link not found', '<h1>This link doesn’t work</h1><p>Reply to the email you got and ask to be taken off. We’ll do it.</p>', 404);
  if (stop) return page('You’re unsubscribed', `<h1>You’re unsubscribed</h1><p>${esc(r.email)} won’t get marketing email from ${esc(r.brand)} any more.</p>`);
  return page('Unsubscribe', `<h1>Stop emails from ${esc(r.brand)}?</h1><p>${esc(r.email)} won’t get marketing email from ${esc(r.brand)}. People you work with there can still write to you.</p><form method="post"><button type="submit">Unsubscribe</button></form>`);
});
