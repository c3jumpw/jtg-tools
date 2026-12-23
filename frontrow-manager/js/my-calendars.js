/* My Profile → Settings → Calendars (lib/calendars.js): connect Google
 * Calendar, look over what takes part, start it, and see how it's going.
 * Changes save as they're made, like the rest of Settings. */

import { settingsKit, ago } from './notify-settings.js';
import { withIcon } from './icons.js';

/** What Google's page or the way back said (the last word of the address). */
const BACK = {
  denied: ['Google wasn’t connected: you chose not to allow it. Nothing changed.', 1],
  scopes: ['Google asks about two permissions, each with its own tick box, and one was left empty. Connect again and tick both.', 1],
  nokey: ['Google didn’t give MKC Core a lasting connection. Connect again.', 1],
  state: ['That sign-in took too long or came from another window. Connect again.', 1],
  google: ['Google didn’t finish the sign-in. Connect again in a minute.', 1],
  list: ['Connected, but Google didn’t list your calendars. Choose “Check for new calendars” below.', 1],
  other: ['That’s a different Google account from the one connected here. Disconnect the first one to change it.', 1],
  notready: ['Google Calendar isn’t set up for MKC Core yet.', 1],
  notallowed: ['Google Calendar is open to super admins for now.', 1],
  back: ['Connected again. It picks up where it stopped.', 0]
};
const MODE = { both: 'Both ways', in: 'Into Core only', off: 'Off' };

export function calendarSettings(x, note) {
  const { h, fill, api } = x;
  const { row, section } = settingsKit(h);
  const box = h('div', {}, h('p', { class: 'st-hint' }, 'Loading…'));
  const told = BACK[note];
  let st = null;
  const post = async (body, words) => { st = { ...st, ...(await api('/api/google', { method: 'POST', body })) }; if (words) x.toast(words); draw(); };
  const act = (label, cls, fn, busy) => { const b = h('button', { type: 'button', class: `btn ${cls}`, onclick: async () => { b.disabled = true; b.textContent = busy || 'Working…'; try { await fn(); } catch (e) { x.fail(e); b.disabled = false; b.textContent = label; } } }, label); return b; };
  const pick = (pairs, value, change, label) => { const s = h('select', { 'aria-label': label }, pairs.map(([v, l]) => h('option', { value: v }, l))); s.value = value || ''; s.addEventListener('change', async () => { s.disabled = true; try { await change(s.value); } catch (e) { x.fail(e); draw(); } }); return s; };
  const spaceName = (id) => (st.spaces.find((s) => s.id === id) || {}).name || 'a space';
  let open = null;

  const calendar = (c) => h('details', { class: 'gc-row', open: open === c.id || null, ontoggle: (e) => { if (e.target.open) open = c.id; else if (open === c.id) open = null; } }, [
    h('summary', {}, [h('span', { class: 'gc-dot', style: c.color ? `background:${c.color}` : null }), h('span', { class: 'gc-name' }, [h('b', {}, c.name), h('span', { class: 'st-hint' }, c.error ? c.error : c.mode === 'off' ? 'Not used' : `${MODE[c.mode]} · seen by ${spaceName(c.space_id)}`)])]),
    h('div', { class: 'gc-body' }, [
      row('How it works', c.can_write ? 'Both ways: a change in either place shows in the other. Into Core only: you see it here and change it in Google.' : 'Google only lets you look at this one, so it can come in but not be changed here.',
        pick([...(c.can_write ? [['both', MODE.both]] : []), ['in', MODE.in], ['off', MODE.off]], c.mode, (mode) => post({ op: 'save', calendars: [{ id: c.id, mode }] }, 'Saved.'), `How ${c.name} works`), { class: 'st-row st-wide' }),
      c.mode === 'off' ? null : row('Who sees its events', 'Everyone who can open this space. Events marked private in Google stay in yours.', pick(st.spaces.map((s) => [s.id, s.id === st.home ? `${s.name} (yours)` : s.name]), c.space_id, (space_id) => post({ op: 'save', calendars: [{ id: c.id, space_id }] }, 'Saved.'), `Who sees ${c.name}`), { class: 'st-row st-wide' })
    ])
  ]);
  const route = (key, title, hint) => row(title, hint, pick([['', 'Keep in Core only'], ...st.calendars.filter((c) => c.mode === 'both').map((c) => [c.id, c.name])], st.routes[key], (id) => post({ op: 'save', routes: { [key]: id || null } }, 'Saved.'), title), { class: 'st-row st-wide' });

  const counted = (n) => {
    const parts = [[n.in, 'brought in'], [n.out, 'sent to Google'], [(n.changed_in || 0) + (n.changed_out || 0), 'updated'], [n.cancelled, 'cancelled']].filter(([v]) => v).map(([v, l]) => `${v} ${l}`);
    return `${parts.length ? parts.join(', ') : 'Nothing new'}${n.more ? '. The rest follows in a few minutes' : ''}${n.failed ? `. ${n.failed} didn’t go through and will be tried again` : ''}.`;
  };
  const connectLink = (label, cls = 'btn-primary') => h('a', { class: `btn ${cls}`, href: '/api/google?op=connect' }, label);

  function draw() {
    const a = st.account, title = withIcon('calendar', 'Calendars', 18);
    const said = told ? h('p', { class: `gc-said${told[1] ? ' gc-bad' : ''}`, role: 'status' }, told[0]) : null;
    if (!st.configured || st.applied === false) {
      return fill(box, section(title, 'See your Google calendars in My Work, and have what you add here show on your phone’s calendar.', [said, h('p', { class: 'st-hint' }, 'It needs a one-time setup with Google first, about ten minutes.'), h('div', { class: 'st-actions' }, h('a', { class: 'btn btn-primary', href: '#/admin/setup/google' }, 'Set Up Google Calendar'))], { 'data-tour': 'settings-calendars' }));
    }
    if (!a) {
      return fill(box, section(title, 'See your Google calendars in My Work, and have what you add here show on your phone’s calendar.', [
        said,
        h('ul', { class: 'gc-facts' }, [h('li', {}, 'You choose which calendars take part, and who sees each.'), h('li', {}, 'Nothing moves until you’ve looked them over and pressed Start.'), h('li', {}, 'Your guests are never emailed unless you ask for it on an event.'), h('li', {}, 'MKC Core can’t see your email or files.')]),
        h('p', { class: 'st-hint' }, ['Google will say it hasn’t verified MKC Core, because it’s your own private app. Choose ', h('b', {}, 'Advanced'), ', then ', h('b', {}, 'Go to MKC Core'), ', and tick both boxes.']),
        h('div', { class: 'st-actions' }, connectLink('Connect Google Calendar'))
      ], { 'data-tour': 'settings-calendars' }));
    }
    const used = st.calendars.filter((c) => c.mode !== 'off'), off = st.calendars.filter((c) => c.mode === 'off');
    const n = (m) => st.calendars.filter((c) => c.mode === m).length;
    const status = a.error ? h('div', { class: 'gc-said gc-bad', role: 'alert' }, [h('p', {}, a.error), connectLink('Connect Again', 'btn-secondary btn-sm')])
      : a.started ? h('p', { class: 'gc-said' }, [h('b', {}, a.last_sync_at ? `In step ${ago(a.last_sync_at)}. ` : 'Starting. '), st.ran && !st.ran.busy ? counted(st.ran) : 'It checks every five minutes.']) : null;
    fill(box, section(title, `Google Calendar, connected as ${a.email}.`, [
      said, status,
      a.started ? null : h('p', { class: 'gc-said' }, [h('b', {}, 'Look these over, then start. '), 'MKC Core guessed from each calendar’s name. Tap one to change it.']),
      h('div', { class: 'gc-list' }, used.map(calendar)),
      off.length ? h('details', { class: 'gc-off', open: off.some((c) => c.id === open) || null }, [h('summary', {}, `Not used (${off.length})`), ...off.map(calendar)]) : null,
      h('details', { class: 'gc-off', 'data-tour': 'settings-routes' }, [h('summary', {}, 'Where new things go'), h('p', { class: 'st-hint' }, 'Events you or your assistants add in MKC Core, and tasks of yours with a time. You can pick another calendar on any event.'),
        route('personal', 'Personal', `What’s in ${spaceName(st.home)}.`), route('client', 'Clients', 'Events linked to a client.'), route('else', 'Everything else', null), ...st.labels.map((l) => route(l.key, l.label, 'By its label.'))]),
      h('div', { class: 'st-actions' }, [
        a.started ? act('Sync Now', 'btn-secondary', () => post({ op: 'sync' }), 'Checking Google…') : act('Start', 'btn-primary', () => post({ op: 'start' }, 'Started.'), 'Bringing them in…'),
        act('Check for New Calendars', 'btn-secondary', () => post({ op: 'reread' }, 'Checked.')),
        h('button', { type: 'button', class: 'btn btn-link', onclick: () => x.modal({ title: 'Disconnect Google Calendar?', sub: 'Events stay in both places and stop updating each other. You can connect again any time without doubles.', submitLabel: 'Disconnect', submitClass: 'btn-danger', onSubmit: async () => { await post({ op: 'disconnect' }, 'Disconnected.'); } }) }, 'Disconnect')
      ]),
      a.started ? null : h('p', { class: 'st-hint' }, `${n('both')} both ways, ${n('in')} into Core only, ${n('off')} not used. The first run brings in the last week and the next four months. No guest is emailed.`)
    ], { 'data-tour': 'settings-calendars' }));
  }
  api('/api/google').then((d) => { st = d; draw(); }).catch((e) => fill(box, section(withIcon('calendar', 'Calendars', 18), null, h('p', { class: 'form-err' }, e.message || 'Couldn’t load your calendars.'))));
  return box;
}
