/* MKC IDs on the screen (lib/mkc-id.js, sql/064): the ID on each record with a
 * copy button, and the page a short link (/t/<MKC ID>) opens. */

import { showEvent } from './events.js';

/** A record's MKC ID, copied with a tap. Null when it has none. `whose` tells two on one page apart. */
export function mkcId(x, id, whose = '') {
  if (!id) return null;
  const { h } = x;
  const mark = h('span', { class: 'mkc-id-copy', 'aria-hidden': 'true' }, x.icon('copy', 15));
  return h('button', {
    class: 'mkc-id', type: 'button', 'data-tour': 'mkc-id', title: 'Copy this MKC ID', 'aria-label': `${whose ? `${whose} ` : ''}MKC ID ${id}. Copy it`,
    onclick: async (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!(await x.copyText(id))) { x.toast(`The browser didn’t allow copying. The MKC ID is ${id}.`, 'err'); return; }
      x.toast('MKC ID copied.');
      mark.replaceChildren(x.icon('done', 15));
      setTimeout(() => mark.replaceChildren(x.icon('copy', 15)), 1800);
    }
  }, [h('span', { class: 'mkc-id-word' }, whose ? `${whose} MKC ID` : 'MKC ID'), h('code', {}, id), mark]);
}

/** Opens the record a short link names, in place of this page. What can't be found and what isn't theirs to open read the same. */
export async function viewMkcId(main, seq, x, id) {
  const { h, fill } = x;
  const typed = (() => { try { return decodeURIComponent(id || ''); } catch { return id || ''; } })();
  let r;
  try { r = await x.api(`/api/work?view=mkc_id&id=${encodeURIComponent(typed)}`); }
  catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;
  if (r.found) {
    location.replace(r.found.href);
    // An event has no page of its own: it opens over the calendar.
    if (r.found.event) setTimeout(() => showEvent(x, r.found.event, () => x.renderApp()), 300);
    return;
  }
  document.title = 'MKC ID · MKC Core';
  fill(main, x.pageHead('Nothing to open'), h('div', { class: 'empty' }, [
    h('p', {}, [h('code', {}, typed.slice(0, 40)), ' isn’t the MKC ID of anything you can open here.']),
    h('p', {}, 'Check it letter by letter. If it’s right, the record may be in the Trash, or not shared with you.'),
    h('a', { class: 'btn btn-secondary', href: '#/dashboard' }, 'Go to the Dashboard')
  ]));
}
