import { json, route, rateLimited, clientIp, readJson } from '../lib/core.js';
import { readLink, replyLink } from '../lib/asks.js';

/* POST /api/ask-link — what a private link to one question opens (ask.html,
 * lib/asks.js). No sign-in: the link is the key, good for one question, and
 * shows only the words written for that person. Always a POST with the key in
 * the body, so it is never in an address or a log.
 *   { key }                  the question, its choices and pictures
 *   { key, choice?, text? }  their answer, once */

export default route(async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'Open the link you were sent.' });
  if (rateLimited(`ask-link:${clientIp(request)}`, 60, 10 * 60_000)) return json(429, { error: 'Too many tries. Wait a few minutes and open the link again.' });
  const { body, error } = await readJson(request, 12_000);
  if (error) return error;
  if (body.choice !== undefined || body.text !== undefined) return json(200, await replyLink(body.key, body));
  return json(200, await readLink(body.key));
});
