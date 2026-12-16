/* MKC Core — people (MK, Dec 15, 2026).
 *
 *   viewPerson(main, seq, x, personId, tab)   My Profile (personId null) or a team member's page
 *   applyTheme(theme)                          switches the look at once; kept in this browser too
 *
 * One page for both: everyone sees and edits the basics of their own profile
 * and picks a theme; super admins open anyone from Team and edit everything,
 * including organizations, accounts, the Quo line and HR details.
 * The server decides what each person may see and change (lib/people.js). */

export const THEMES = [
  { id: 'sky', name: 'Sky', what: 'Bright and airy: white workspace, soft grey around it, the logo’s royal blue.', paper: '#F3F6FA', surface: '#FFFFFF', side: '#F3F6FA', line: '#E1E6EE', accent: '#2152C4', ink: '#12263F', meta: '#F3F6FA' },
  { id: 'midnight', name: 'Midnight', what: 'Dark navy from the logo, easy on the eyes at night, with bright blue highlights.', paper: '#0B1322', surface: '#111B2D', side: '#0B1322', line: '#22314A', accent: '#5B93FF', ink: '#E6EDF7', meta: '#0B1322' },
  { id: 'sand', name: 'Sand', what: 'Warm linen and paper tones with a calm deep teal.', paper: '#F3EEE6', surface: '#FFFDF9', side: '#F3EEE6', line: '#E6DDCF', accent: '#12706A', ink: '#2A2420', meta: '#F3EEE6' }
];

/* ---- time zone (My Profile → Appearance) ----
 * Every time MKC Core shows (toLocaleString, toLocaleDateString,
 * toLocaleTimeString) is shown in the person's chosen time zone. Code that
 * names its own time zone (a date-only due date shown in UTC, New York for
 * the daily emails) keeps it. Unset: the browser's own zone. */
let ZONE = null;
export const validZone = (tz) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return Boolean(tz); } catch { return false; } };
export function applyTimeZone(tz) {
  ZONE = tz && validZone(tz) ? tz : null;
  if (Date.prototype.toLocaleString.mkcZoned) return;
  const wrap = (fn) => {
    const zoned = function zoned(locales, opts) { return fn.call(this, locales, ZONE && !(opts && opts.timeZone) ? { ...(opts || {}), timeZone: ZONE } : opts); };
    zoned.mkcZoned = true;
    return zoned;
  };
  Date.prototype.toLocaleString = wrap(Date.prototype.toLocaleString);
  Date.prototype.toLocaleDateString = wrap(Date.prototype.toLocaleDateString);
  Date.prototype.toLocaleTimeString = wrap(Date.prototype.toLocaleTimeString);
}
export const myZone = () => ZONE || Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A datetime-local value ("2027-01-12T09:30"), read in the person's time zone, as an ISO instant. */
export function zonedToIso(value, tz = myZone()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(value || ''));
  if (!m) return null;
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  // The zone's offset at that moment, found by formatting it there; twice, for days the clocks change.
  const offset = (t) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - t;
  };
  let t = asUtc - offset(asUtc);
  t = asUtc - offset(t);
  return new Date(t).toISOString();
}

export function applyTheme(theme) {
  const t = THEMES.find((x) => x.id === theme) || THEMES[0];
  if (t.id === 'sky') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t.id);
  try { if (t.id === 'sky') localStorage.removeItem('theme'); else localStorage.setItem('theme', t.id); } catch { /* private mode */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t.meta);
}

const EMPLOYMENT = [['', '—'], ['full_time', 'Full-Time'], ['part_time', 'Part-Time'], ['contractor', 'Contractor'], ['intern', 'Intern'], ['volunteer', 'Volunteer']];
const STATUS = [['active', 'Active'], ['on_leave', 'On Leave'], ['former', 'Former']];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ZONES_FALLBACK = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu', 'America/Puerto_Rico', 'America/Toronto', 'Europe/London', 'Europe/Paris', 'Africa/Lagos', 'Africa/Johannesburg', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Manila', 'Asia/Singapore', 'Australia/Sydney'];
const label = (pairs, v) => (pairs.find((p) => p[0] === v) || [v, v || '—'])[1];

export function initials(name) {
  const parts = String(name || '?').replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
  return ((parts[0] || '?')[0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
/** A steady colour per person, from the brand's blues and their neighbours. */
export function avatarColor(seed) {
  const colors = ['#2152C4', '#3C79F2', '#113960', '#0F766E', '#5B4BDB', '#B45309', '#BE185D', '#15803D'];
  let n = 0;
  for (const ch of String(seed || '')) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return colors[n % colors.length];
}
export function avatar(x, name, seed, size = 'md') {
  return x.h('span', { class: `avatar avatar-${size}`, style: `background:${avatarColor(seed || name)}`, 'aria-hidden': 'true' }, initials(name));
}

const fmtDay = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const fmtBirthday = (b) => (b ? `${MONTHS[Number(b.slice(0, 2)) - 1]} ${Number(b.slice(3))}` : '');

export async function viewPerson(main, seq, x, personId, tab) {
  const { h, fill, api } = x;
  const me = x.me();
  const self = !personId || personId === me.personId;
  const admin = x.isSuper();
  if (!self && !admin) { location.hash = '#/team'; return; }
  let person, team = [], lines = null, companies = null;
  try {
    person = (self ? await api('/api/profile') : await api(`/api/team?personId=${encodeURIComponent(personId)}`)).person;
    if (admin) {
      [team, companies] = await Promise.all([
        api('/api/team').then((d) => d.team || []).catch(() => []),
        api('/api/companies').then((d) => d.companies || []).catch(() => [])
      ]);
      lines = await api('/api/team?op=quo-lines').catch(() => ({ available: false, lines: [] }));
    }
  } catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;

  const base = self ? '#/profile' : `#/team/${person.personId}`;
  const tabs = [
    ['overview', 'Overview'],
    ['details', admin ? 'Details & Work' : 'Your Details'],
    admin ? ['access', 'Organizations & Accounts'] : null,
    ['personal', 'Personal'],
    admin ? ['hr', 'HR Notes'] : null,
    self ? ['appearance', 'Appearance'] : null,
    self ? ['notifications', 'Notifications'] : null
  ].filter(Boolean);
  if (tab === 'theme') tab = 'appearance';
  const on = tabs.find((t) => t[0] === tab) ? tab : 'overview';
  // Managers and team members ask for changes to their details; a super admin approves (lib/people.js).
  const asks = self && !admin;
  document.title = `${self ? 'My Profile' : person.fullName} · MKC Core`;

  /** Saves some fields, then shows the page again with what the server kept. */
  async function save(fields, btn, message = 'Saved.') {
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    try {
      const body = admin ? { op: 'profile', ...fields } : fields;
      const d = admin ? await api(`/api/team?personId=${person.personId}`, { method: 'PATCH', body }) : await api('/api/profile', { method: 'PATCH', body });
      person = d.person;
      x.toast(d.request ? 'Sent to a super admin for approval. You’ll hear when it’s decided.' : message);
      if (self && ('fullName' in fields || 'knownAs' in fields)) { x.me().fullName = person.fullName; x.me().knownAs = person.knownAs; }
      if ('orgIds' in fields || 'mainOrgId' in fields) await x.loadOrgs().catch(() => null);
      x.renderApp();
    } catch (err) {
      x.fail(err);
      if (btn) { btn.disabled = false; btn.textContent = 'Save Changes'; }
    }
  }
  const saveBtn = (getFields, msg) => {
    const b = h('button', { class: 'btn btn-primary', type: 'submit' }, asks ? 'Send for Approval' : 'Save Changes');
    return { btn: b, form: (children) => h('form', { class: 'card person-form', novalidate: true, onsubmit: (e) => { e.preventDefault(); let f; try { f = getFields(); } catch (err) { x.toast(err.message, 'err'); return; } save(f, b, msg); } }, [...children, h('div', { class: 'person-form-foot' }, b)]) };
  };
  const input = (value, attrs = {}) => h('input', { type: 'text', autocomplete: 'off', ...attrs, value: value || '' });
  const select = (pairs, value, attrs = {}) => { const s = h('select', attrs, pairs.map(([v, l]) => h('option', { value: v }, l))); s.value = value || ''; return s; };
  const kv = (rows) => h('dl', { class: 'kv' }, rows.filter((r) => r && r[1] !== null && r[1] !== undefined && r[1] !== '').flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
  const orgName = (id) => ((x.orgs().find((o) => o.id === id) || {}).name || '');

  /* ---- header ---- */
  const status = person.status && person.status !== 'active' ? x.badge(label(STATUS, person.status), person.status === 'former' ? 'off' : 'draft') : null;
  const hero = h('section', { class: 'card person-hero' }, [
    avatar(x, person.fullName, person.personId, 'lg'),
    h('div', { class: 'person-hero-main' }, [
      h('h1', {}, [person.fullName, self ? h('span', { class: 'muted person-you' }, ' (you)') : null]),
      h('div', { class: 'person-sub' }, [person.position || (admin ? 'No position yet' : ''), person.department ? ` · ${person.department}` : '', person.knownAs ? ` · Goes by ${person.knownAs}` : ''].join('')),
      h('div', { class: 'person-tags' }, [
        x.badge(x.roleLabels[person.role] || person.role || 'No access', 'blue'),
        person.mainOrgId ? x.badge(orgName(person.mainOrgId) || 'Main organization', 'org') : null,
        status
      ]),
      h('div', { class: 'person-contact' }, [
        h('a', { href: `mailto:${person.email}` }, person.email),
        person.phone ? h('a', { href: `tel:${person.phone.replace(/[^\d+]/g, '')}` }, person.phone) : null,
        person.quoLine ? h('span', { class: 'muted' }, `Texts from ${person.quoLine}`) : null
      ])
    ])
  ]);

  const tabNav = h('nav', { class: 'tabs', 'aria-label': 'Profile' }, tabs.map(([id, l]) => h('a', { href: `${base}/${id}`, 'aria-current': id === on ? 'page' : null, 'data-tour': id === 'appearance' ? 'profile-theme' : id === 'notifications' ? 'profile-notifications' : null }, l)));
  // A change waiting for a super admin: what it is, and a way to take it back.
  const waiting = person.request && (self || admin) && ['overview', 'details', 'personal'].includes(on) ? h('section', { class: 'card req-banner', role: 'status' }, [
    h('div', {}, [
      h('b', {}, self ? 'Waiting for approval' : `${person.fullName} asked to change`),
      h('ul', { class: 'req-list' }, person.request.diff.map((d) => h('li', {}, [h('span', { class: 'muted' }, `${d.label}: `), d.to === '' || d.to === null ? h('i', {}, 'remove it') : String(d.to)])))
    ]),
    self ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async () => {
      try { person = (await api('/api/profile?op=request', { method: 'DELETE' })).person; x.toast('Taken back.'); x.renderApp(); } catch (err) { x.fail(err); }
    } }, 'Take It Back') : h('a', { class: 'btn btn-secondary btn-sm', href: '#/team' }, 'Review in Team')
  ]) : null;

  /* ---- tabs ---- */
  let body;
  if (on === 'overview') {
    body = h('div', { class: 'person-grid' }, [
      h('section', { class: 'card' }, [h('h2', {}, 'Work'), kv([
        ['Position', person.position || '—'], ['Department', person.department], ['Type', label(EMPLOYMENT, person.employmentType)],
        ['Status', label(STATUS, person.status)], ['Started', fmtDay(person.startDate)], ['Ended', fmtDay(person.endDate)],
        ['Reports to', person.reportsTo ? person.reportsTo.name : ''], ['Role in MKC Core', x.roleLabels[person.role] || person.role]
      ])]),
      h('section', { class: 'card' }, [h('h2', {}, 'Organizations'),
        person.orgs.length ? h('ul', { class: 'chip-list' }, person.orgs.map((o) => h('li', {}, [o.name, o.id === person.mainOrgId ? h('span', { class: 'chip-main' }, 'Main') : null])))
          : h('p', { class: 'muted' }, admin ? 'None chosen. Set them under Organizations & Accounts.' : 'None chosen yet. A super admin sets them.'),
        h('h2', { class: 'person-h2' }, ['Accounts ', h('span', { class: 'muted' }, `(${person.accounts.length})`)]),
        person.accounts.length ? h('ul', { class: 'acct-list' }, person.accounts.map((a) => h('li', {}, [h('a', { href: `#/clients/${a.companyId}` }, a.name || 'Account'), a.primary ? h('span', { class: 'chip-main' }, 'Lead') : null, h('span', { class: 'muted' }, orgName(a.orgId))]))) : h('p', { class: 'muted' }, person.role === 'manager' || person.role === 'super_admin' ? 'Their role sees every account.' : 'No accounts assigned yet.')
      ]),
      h('section', { class: 'card' }, [h('h2', {}, 'Contact'), kv([
        ['Sign-in email', person.email], ['Work phone', person.phone], ['Quo line', person.quoLine], ['Personal email', person.personalEmail], ['Personal phone', person.personalPhone],
        ['Birthday', fmtBirthday(person.birthday)], ['Time zone', person.timezone ? person.timezone.replace(/_/g, ' ') : ''],
        ['Emergency contact', person.emergency.name ? [person.emergency.name, person.emergency.relation ? ` (${person.emergency.relation})` : '', person.emergency.phone ? ` · ${person.emergency.phone}` : ''].join('') : '']
      ])])
    ]);
  }

  if (on === 'details') {
    const name = input(person.fullName, { maxlength: 120, disabled: !admin });
    const known = input(person.knownAs, { maxlength: 60, placeholder: 'e.g. Sam' });
    const email = input(person.email, { type: 'email', maxlength: 200, disabled: !admin || self || person.bootstrap });
    const phone = input(person.phone, { type: 'tel', maxlength: 30, placeholder: '(470) 555-0100' });
    const kids = [
      h('h2', {}, admin ? 'Name and Sign-In' : 'Your Details'),
      h('div', { class: 'form-grid' }, [
        x.field('Full name', name, admin ? null : 'Set by super admins.'),
        x.field('Goes by', known, 'The name the team uses, if not their first name.', '(optional)'),
        x.field('Sign-in email', email, self ? 'Ask another super admin to change your sign-in email.' : person.bootstrap ? 'A built-in super admin: set on Vercel.' : admin ? 'Changing it signs them out; they sign in with the new address.' : 'Set by super admins.'),
        x.field('Work phone', phone, null, '(optional)')
      ])
    ];
    // Booking links fill the {{introCallLink}} and other call links in message templates.
    const links = person.links || {};
    const intro = input(links.intro, { type: 'url', maxlength: 300, placeholder: 'https://…' });
    const discovery = input(links.discovery, { type: 'url', maxlength: 300, placeholder: 'https://…' });
    const walkthrough = input(links.walkthrough, { type: 'url', maxlength: 300, placeholder: 'https://…' });
    kids.push(h('h2', { class: 'person-h2' }, 'Booking Links'), h('p', { class: 'sub' }, 'Messages use these where a template offers a call.'), h('div', { class: 'form-grid' }, [
      x.field('Intro call', intro, null, '(optional)'), x.field('Discovery call', discovery, null, '(optional)'), x.field('Walkthrough call', walkthrough, null, '(optional)')
    ]));
    // The address Message emails go out as (lib/senders.js), like the CRM's MKC Public Email.
    const sendFrom = input(person.sendFrom, { type: 'email', maxlength: 200, placeholder: 'name@befortune5.com' });
    kids.push(h('div', { class: 'form-grid' }, [x.field('Sends email as', sendFrom, 'Message emails go out from this address when one of MKC’s Resend accounts can send from its domain; otherwise from MKC Core’s address with your name, and replies come to you.', '(optional)')]));
    let work = null;
    if (admin) {
      const position = input(person.position, { maxlength: 80, placeholder: 'e.g. Account Manager' });
      const dept = input(person.department, { maxlength: 60, placeholder: 'e.g. Client Success' });
      const type = select(EMPLOYMENT, person.employmentType);
      const st = select(STATUS, person.status);
      const start = input(person.startDate, { type: 'date' });
      const end = input(person.endDate, { type: 'date' });
      const reports = select([['', 'No one'], ...team.filter((t) => t.personId !== person.personId).map((t) => [t.personId, t.fullName || t.email])], person.reportsTo ? person.reportsTo.id : '');
      const quoPairs = [['', 'No Quo Line'], ...((lines && lines.lines) || []).map((l) => [l.number, `${l.name ? `${l.name} · ` : ''}${l.number}`])];
      if (person.quoLine && !quoPairs.some((p) => p[0] === person.quoLine)) quoPairs.push([person.quoLine, person.quoLine]);
      const quo = lines && lines.available && lines.lines.length ? select(quoPairs, person.quoLine) : input(person.quoLine, { type: 'tel', placeholder: '+14705550100' });
      work = { position, dept, type, st, start, end, reports, quo };
      kids.push(h('h2', { class: 'person-h2' }, 'Work'), h('div', { class: 'form-grid' }, [
        x.field('Position', position), x.field('Department', dept, null, '(optional)'),
        x.field('Employment type', type), x.field('Status', st, 'On Leave and Former keep their history; remove access on Team to stop sign-in.'),
        x.field('Start date', start), x.field('End date', end, null, '(optional)'),
        x.field('Reports to', reports), h('div', { 'data-tour': 'team-quo' }, x.field('Quo line', quo, 'Templates text from this number when they type a phone number.'))
      ]));
    }
    const f = saveBtn(() => {
      const out = { knownAs: known.value, phone: phone.value, links: { intro: intro.value, discovery: discovery.value, walkthrough: walkthrough.value }, sendFrom: sendFrom.value };
      if (admin) {
        out.fullName = name.value;
        if (!email.disabled) out.email = email.value;
        Object.assign(out, { position: work.position.value, department: work.dept.value, employmentType: work.type.value, status: work.st.value, startDate: work.start.value, endDate: work.end.value, reportsTo: work.reports.value || null, quoLine: work.quo.value });
      }
      return out;
    });
    body = f.form(kids);
  }

  if (on === 'access') {
    const orgBoxes = x.orgs().map((o) => {
      const cb = h('input', { type: 'checkbox', value: o.id, checked: person.orgIds.includes(o.id) });
      return { o, cb, row: h('label', { class: 'check-row' }, [cb, h('span', {}, o.name), o.active === false ? h('span', { class: 'muted' }, ' (switched off)') : null]) };
    });
    const mainSel = select([['', 'None'], ...x.orgs().map((o) => [o.id, o.name])], person.mainOrgId);
    const have = new Set(person.accounts.map((a) => a.companyId));
    const find = h('input', { type: 'search', placeholder: 'Find an account', 'aria-label': 'Find an account' });
    const count = h('span', { class: 'muted' });
    const acctBoxes = (companies || []).map((c) => {
      const cb = h('input', { type: 'checkbox', value: c.id, checked: have.has(c.id) });
      return { c, cb, row: h('label', { class: 'check-row' }, [cb, h('span', {}, c.name), c.active === false ? h('span', { class: 'muted' }, ' (inactive)') : null]) };
    });
    const acctList = h('div', { class: 'pick-list' });
    const draw = () => {
      const q = find.value.trim().toLowerCase();
      const shown = acctBoxes.filter((a) => !q || a.c.name.toLowerCase().includes(q));
      const groups = x.orgs().map((o) => ({ o, items: shown.filter((a) => a.c.organizationId === o.id) })).filter((g) => g.items.length);
      fill(acctList, groups.length ? groups.map((g) => h('div', { class: 'pick-group' }, [h('div', { class: 'pick-label' }, g.o.name), ...g.items.map((a) => a.row)])) : h('p', { class: 'muted' }, 'No accounts match.'));
      count.textContent = `${acctBoxes.filter((a) => a.cb.checked).length} chosen`;
    };
    find.addEventListener('input', draw);
    acctList.addEventListener('change', draw);
    draw();
    const seesAll = person.role === 'manager' || person.role === 'super_admin';
    const f = saveBtn(() => ({
      orgIds: orgBoxes.filter((b) => b.cb.checked).map((b) => b.o.id),
      mainOrgId: mainSel.value || null,
      accountIds: acctBoxes.filter((a) => a.cb.checked).map((a) => a.c.id)
    }), 'Organizations and accounts saved.');
    body = f.form([
      h('div', { class: 'person-grid two' }, [
        h('div', {}, [
          h('h2', {}, 'Organizations'),
          h('p', { class: 'sub' }, 'The organizations they’re part of: their My Organizations page and the templates they get. Their main organization comes first.'),
          h('div', { class: 'pick-list short' }, orgBoxes.map((b) => b.row)),
          x.field('Main organization', mainSel, 'Added to their organizations if it isn’t ticked.')
        ]),
        h('div', {}, [
          h('h2', {}, ['Accounts ', count]),
          h('p', { class: 'sub' }, seesAll ? 'Their role already sees every account. Assigning accounts still shows them on each account’s staff list.' : 'The client accounts they see and work on. Everything else stays hidden from them.'),
          find, acctList
        ])
      ])
    ]);
  }

  if (on === 'personal') {
    const pEmail = input(person.personalEmail, { type: 'email', maxlength: 200 });
    const pPhone = input(person.personalPhone, { type: 'tel', maxlength: 30 });
    const month = select([['', 'Month'], ...MONTHS.map((m, i) => [String(i + 1).padStart(2, '0'), m])], (person.birthday || '').slice(0, 2), { 'aria-label': 'Birthday month' });
    const day = select([['', 'Day'], ...Array.from({ length: 31 }, (_, i) => [String(i + 1).padStart(2, '0'), String(i + 1)])], (person.birthday || '').slice(3), { 'aria-label': 'Birthday day' });
    let zones = ZONES_FALLBACK;
    try { if (Intl.supportedValuesOf) zones = Intl.supportedValuesOf('timeZone'); } catch { /* older browser */ }
    if (person.timezone && !zones.includes(person.timezone)) zones = [person.timezone, ...zones];
    const tz = select([['', 'Choose…'], ...zones.map((z) => [z, z.replace(/_/g, ' ')])], person.timezone);
    const eName = input(person.emergency.name, { maxlength: 120 });
    const eRel = input(person.emergency.relation, { maxlength: 40, placeholder: 'e.g. Spouse' });
    const ePhone = input(person.emergency.phone, { type: 'tel', maxlength: 30 });
    const f = saveBtn(() => {
      if (Boolean(month.value) !== Boolean(day.value)) throw new Error('Choose both a month and a day for the birthday, or neither.');
      return { personalEmail: pEmail.value, personalPhone: pPhone.value, birthday: month.value && day.value ? `${month.value}-${day.value}` : '', ...(self ? {} : { timezone: tz.value }), emergency: { name: eName.value, relation: eRel.value, phone: ePhone.value } };
    });
    body = f.form([
      h('h2', {}, 'Personal'),
      h('p', { class: 'sub' }, self ? 'Only you and super admins see this.' : 'Only super admins and this person see this.'),
      h('div', { class: 'form-grid' }, [
        x.field('Personal email', pEmail, null, '(optional)'), x.field('Personal phone', pPhone, null, '(optional)'),
        h('div', { class: 'field' }, [h('label', {}, ['Birthday ', h('span', { class: 'opt' }, '(month and day)')]), h('div', { class: 'two-up' }, [month, day])]),
        // Your own time zone is a preference, under Appearance; super admins set others' here.
        self ? null : x.field('Time zone', tz)
      ]),
      h('h2', { class: 'person-h2' }, 'Emergency contact'),
      h('div', { class: 'form-grid' }, [x.field('Name', eName), x.field('Relationship', eRel), x.field('Phone', ePhone)])
    ]);
  }

  if (on === 'hr') {
    const notes = h('textarea', { rows: 10, maxlength: 4000, placeholder: 'Reviews, agreements, time off, anything HR should remember.' }, person.hrNotes || '');
    const f = saveBtn(() => ({ hrNotes: notes.value }), 'HR notes saved.');
    body = f.form([h('h2', {}, 'HR Notes'), h('p', { class: 'sub' }, 'Only super admins see these, never the person.'), notes]);
  }

  if (on === 'appearance') {
    body = h('div', { class: 'stack' }, [h('section', { class: 'card' }, [
      h('h2', {}, 'Theme'),
      h('p', { class: 'sub' }, 'Pick the look you like. It changes at once and follows you to any device you sign in on.'),
      h('div', { class: 'theme-cards', role: 'radiogroup', 'aria-label': 'Theme' }, THEMES.map((t) => h('button', {
        type: 'button', class: 'theme-card', role: 'radio', 'aria-checked': String((person.theme || 'sky') === t.id),
        onclick: async () => {
          applyTheme(t.id);
          x.me().theme = t.id;
          try { person = (await api('/api/profile', { method: 'PATCH', body: { theme: t.id } })).person; x.toast(`${t.name} it is.`); x.renderApp(); }
          catch (err) { x.fail(err); }
        }
      }, [
        h('span', { class: 'theme-pic', style: `background:${t.paper};border-color:${t.line}` }, [
          h('span', { class: 'tp-side', style: `background:${t.side}` }, [h('i', { style: `background:${t.accent}` }), h('i', { style: `background:${t.line}` }), h('i', { style: `background:${t.line}` })]),
          h('span', { class: 'tp-sheet', style: `background:${t.surface};border-color:${t.line}` }, [h('b', { style: `background:${t.ink}` }), h('i', { style: `background:${t.line}` }), h('i', { style: `background:${t.line}` }), h('u', { style: `background:${t.accent}` })])
        ]),
        h('span', { class: 'theme-name' }, t.name),
        h('span', { class: 'theme-what' }, t.what)
      ])))
    ]), appearanceZone()]);
  }

  if (on === 'notifications') body = notificationsCard(x);

  fill(main,
    x.pageHead(self ? 'My Profile' : 'Team Member', self ? 'Your details, organizations and the look of MKC Core.' : null, [], self ? null : [h('a', { href: '#/team' }, 'Team'), ' › ', person.fullName]),
    hero, tabNav, waiting, body);

  /** Time zone: how every time in MKC Core is shown to you, saved at once. */
  function appearanceZone() {
    let zones = ZONES_FALLBACK;
    try { if (Intl.supportedValuesOf) zones = Intl.supportedValuesOf('timeZone'); } catch { /* older browser */ }
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (person.timezone && !zones.includes(person.timezone)) zones = [person.timezone, ...zones];
    const tz = select([['', `This device’s (${here.replace(/_/g, ' ')})`], ...zones.map((z) => [z, z.replace(/_/g, ' ')])], person.timezone, { 'aria-label': 'Time zone' });
    const now = h('p', { class: 'muted tz-now' });
    const show = () => { now.textContent = `Right now that’s ${new Date().toLocaleString('en-US', { timeZone: tz.value || here, weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}.`; };
    tz.addEventListener('change', async () => {
      show();
      try {
        person = (await api('/api/profile', { method: 'PATCH', body: { timezone: tz.value } })).person;
        applyTimeZone(tz.value);
        x.me().timezone = tz.value;
        x.toast('Time zone saved.');
      } catch (err) { x.fail(err); }
    });
    show();
    return h('section', { class: 'card', 'data-tour': 'profile-timezone' }, [
      h('h2', {}, 'Time Zone'),
      h('p', { class: 'sub' }, 'Every date and time MKC Core shows you, and the time you pick when scheduling a message, is in this time zone. Daily emails and due days still follow New York time, as the team does.'),
      x.field('Time zone', tz), now
    ]);
  }
}

/* ---- Notifications (lib/push.js, sw.js) ---- */

const b64ToBytes = (b64) => { const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4)); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
/** "Chrome on Windows", "Safari on iPhone"…: enough to tell your devices apart. */
function deviceLabel() {
  const ua = navigator.userAgent;
  const app = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'this device';
  return `${app} on ${os}`;
}

function notificationsCard(x) {
  const { h, fill, api } = x;
  const box = h('div', { class: 'stack' }, h('div', { class: 'loading' }, 'Loading…'));
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const iosBrowser = /iPhone|iPad/.test(navigator.userAgent) && !(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  (async function draw() {
    let d, sub = null;
    try {
      d = await api('/api/push');
      if (supported) { const reg = await navigator.serviceWorker.getRegistration('/'); sub = reg ? await reg.pushManager.getSubscription() : null; }
    } catch (e) { fill(box, h('p', { class: 'form-err' }, e.message || 'Couldn’t load your notifications.')); return; }
    const here = sub && d.devices.some((v) => v.endpoint === sub.endpoint);
    const turnOn = async (btn) => {
      btn.disabled = true;
      try {
        if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked for MKC Core in this browser’s settings. Allow them there, then try again.');
        const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        await navigator.serviceWorker.ready;
        const { publicKey } = await api('/api/push?op=key');
        const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
        await api('/api/push', { method: 'POST', body: { op: 'subscribe', subscription: s.toJSON(), label: deviceLabel() } });
        x.toast('On for this device. Sending a test…');
        await api('/api/push', { method: 'POST', body: { op: 'test' } });
        draw();
      } catch (e) { x.fail(e); btn.disabled = false; }
    };
    const turnOff = async (btn) => {
      btn.disabled = true;
      try {
        if (sub) { await api('/api/push', { method: 'POST', body: { op: 'unsubscribe', endpoint: sub.endpoint } }); await sub.unsubscribe(); }
        x.toast('Off for this device.');
        draw();
      } catch (e) { x.fail(e); btn.disabled = false; }
    };
    const status = !supported
      ? h('p', { class: 'muted' }, iosBrowser ? 'On iPhone and iPad, add MKC Core to your Home Screen first (Share → Add to Home Screen), open it from there, then come back here.' : 'This browser can’t show notifications from websites.')
      : here ? h('p', {}, ['On for this device (', deviceLabel(), ').']) : h('p', { class: 'muted' }, 'Off for this device.');
    const onBtn = h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: (e) => turnOn(e.target) }, 'Turn On for This Device');
    const offBtn = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: (e) => turnOff(e.target) }, 'Turn Off for This Device');
    const testBtn = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async (e) => { e.target.disabled = true; try { const r = await api('/api/push', { method: 'POST', body: { op: 'test' } }); x.toast(r.pushed ? `Sent to ${r.pushed} ${r.pushed === 1 ? 'device' : 'devices'}.` : 'No device took it. Turn it on again here.'); } catch (err) { x.fail(err); } e.target.disabled = false; } }, 'Send a Test');
    const kinds = d.kinds.map((k) => {
      const cb = h('input', { type: 'checkbox', checked: k.on || null, onchange: async () => {
        try { await api('/api/push', { method: 'POST', body: { op: 'kinds', notify: { [k.kind]: cb.checked } } }); x.toast('Saved.'); } catch (err) { cb.checked = !cb.checked; x.fail(err); }
      } });
      return h('label', { class: 'check-row' }, [cb, ` ${k.label}`]);
    });
    fill(box, [
      h('section', { class: 'card' }, [
        h('h2', {}, 'Push Notifications'),
        h('p', { class: 'sub' }, 'A notification on your phone or computer when something needs you. The push itself carries no text: your device asks MKC Core what to show, with your sign-in.'),
        status,
        supported ? h('div', { class: 'ib-actions' }, [here ? offBtn : onBtn, d.devices.length ? testBtn : null]) : null
      ]),
      h('section', { class: 'card' }, [h('h2', {}, 'Tell Me About'), h('div', { class: 'stack-sm' }, kinds)]),
      d.devices.length ? h('section', { class: 'card' }, [
        h('h2', {}, 'Your Devices'),
        h('ul', { class: 'wk-list' }, d.devices.map((v) => h('li', {}, [
          h('span', {}, [v.label, sub && v.endpoint === sub.endpoint ? h('span', { class: 'muted' }, ' (this one)') : null]),
          h('span', { class: 'muted' }, v.last_sent_at ? `last notified ${new Date(v.last_sent_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : 'not notified yet'),
          h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: async () => { try { await api('/api/push', { method: 'POST', body: { op: 'unsubscribe', id: v.id } }); draw(); } catch (err) { x.fail(err); } } }, 'Remove')
        ])))
      ]) : null
    ]);
  })();
  return h('div', { 'data-tour': 'profile-notify-card' }, box);
}
