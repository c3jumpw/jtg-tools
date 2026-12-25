/* A team meeting MK is called to (core.office_call, sql/045): where a tapped
 * notification lands on an iPhone, an iPad or in Safari, which may not open
 * another site from a notification. Join does it with a tap of his own. */

import { icon } from './icons.js';

const OFFICE = 'https://mkp-office.mkcworkspace.com';
const officeLink = (raw) => { try { const u = new URL(raw); return u.origin === OFFICE ? u.href : ''; } catch { return ''; } };
const when = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };

export async function viewMeeting(main, seq, x, id) {
  const { h, fill } = x;
  document.title = 'Team meeting · MKC Core';
  let m;
  try { m = await x.api(`/api/push?op=meeting&id=${encodeURIComponent(id || '')}`); } catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;
  const url = officeLink(m.url);
  fill(main, h('section', { class: 'card meet', 'data-tour': 'meeting-join' }, [
    h('span', { class: 'meet-icon', 'aria-hidden': 'true' }, icon('accounts', 28)),
    h('h1', {}, m.title),
    m.body ? h('p', { class: 'sub' }, m.body) : null,
    h('p', { class: 'muted' }, when(m.at)),
    url ? h('a', { class: 'btn btn-primary meet-join', href: url, target: '_blank', rel: 'noopener' }, 'Join') : h('p', { class: 'note warn' }, 'This meeting has no link.'),
    h('p', {}, h('a', { href: '#/profile/settings' }, 'Notification Settings'))
  ]));
}
