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
    self ? ['theme', 'Theme'] : null
  ].filter(Boolean);
  const on = tabs.find((t) => t[0] === tab) ? tab : 'overview';
  document.title = `${self ? 'My Profile' : person.fullName} · MKC Core`;

  /** Saves some fields, then shows the page again with what the server kept. */
  async function save(fields, btn, message = 'Saved.') {
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    try {
      const body = admin ? { op: 'profile', ...fields } : fields;
      const d = admin ? await api(`/api/team?personId=${person.personId}`, { method: 'PATCH', body }) : await api('/api/profile', { method: 'PATCH', body });
      person = d.person;
      x.toast(message);
      if (self && ('fullName' in fields || 'knownAs' in fields)) { x.me().fullName = person.fullName; x.me().knownAs = person.knownAs; }
      if ('orgIds' in fields || 'mainOrgId' in fields) await x.loadOrgs().catch(() => null);
      x.renderApp();
    } catch (err) {
      x.fail(err);
      if (btn) { btn.disabled = false; btn.textContent = 'Save Changes'; }
    }
  }
  const saveBtn = (getFields, msg) => {
    const b = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save Changes');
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

  const tabNav = h('nav', { class: 'tabs', 'aria-label': 'Profile' }, tabs.map(([id, l]) => h('a', { href: `${base}/${id}`, 'aria-current': id === on ? 'page' : null, 'data-tour': id === 'theme' ? 'profile-theme' : null }, l)));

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
      const out = { knownAs: known.value, phone: phone.value, links: { intro: intro.value, discovery: discovery.value, walkthrough: walkthrough.value } };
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
      return { personalEmail: pEmail.value, personalPhone: pPhone.value, birthday: month.value && day.value ? `${month.value}-${day.value}` : '', timezone: tz.value, emergency: { name: eName.value, relation: eRel.value, phone: ePhone.value } };
    });
    body = f.form([
      h('h2', {}, 'Personal'),
      h('p', { class: 'sub' }, self ? 'Only you and super admins see this.' : 'Only super admins and this person see this.'),
      h('div', { class: 'form-grid' }, [
        x.field('Personal email', pEmail, null, '(optional)'), x.field('Personal phone', pPhone, null, '(optional)'),
        h('div', { class: 'field' }, [h('label', {}, ['Birthday ', h('span', { class: 'opt' }, '(month and day)')]), h('div', { class: 'two-up' }, [month, day])]),
        x.field('Time zone', tz)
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

  if (on === 'theme') {
    body = h('section', { class: 'card' }, [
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
    ]);
  }

  fill(main,
    x.pageHead(self ? 'My Profile' : 'Team Member', self ? 'Your details, organizations and the look of MKC Core.' : null, [], self ? null : [h('a', { href: '#/team' }, 'Team'), ' › ', person.fullName]),
    hero, tabNav, body);
}
