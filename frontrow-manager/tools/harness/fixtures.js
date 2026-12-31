/* Invented sample data for the tour pictures. Every name, company and
 * address here is made up; never put real records in this file. Emails use
 * example.com, which can't receive mail. */

const day = (n) => new Date(Date.UTC(2026, 11, 7) - n * 86400000).toISOString();
// My Work counts from the real today (New York), so its sample items do too.
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
const rel = (n) => new Date(Date.parse(`${TODAY}T12:00:00Z`) + n * 864e5).toISOString();
const nextMon = () => { const w = new Date(`${TODAY}T12:00:00Z`).getUTCDay(); return w === 0 ? 1 : 8 - w; };

/** Bea's Google calendars (invented), for a fake Google (test/fake-google.js): what's on around the real today, New York's. */
export function googleSample() {
  const NY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
  const on = (n) => NY.format(new Date(Date.now() + n * 864e5));
  const at = (n, hhmm) => {
    const guess = Date.parse(`${on(n)}T${hhmm}:00Z`), shown = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', day: '2-digit' }).formatToParts(new Date(guess)).reduce((o, p) => ({ ...o, [p.type]: Number(p.value) }), {});
    const [h, m] = hhmm.split(':').map(Number), back = ((h - shown.hour + 24) % 24) * 60 + (m - shown.minute);
    return { dateTime: new Date(guess + back * 6e4).toISOString() };
  };
  const me = 'bea.boss@example.com', pro = 'bea-professional@group.example', own = 'bea-personal@group.example', crm = 'crm@group.example', team = 'jtg-team@group.example';
  const guest = (email, displayName, responseStatus) => ({ email, displayName, responseStatus });
  return {
    email: me,
    calendars: [{ id: me, name: 'Bea’s Outside Calendars', color: '#9a9cff', primary: true }, { id: own, name: 'Bea - Personal', color: '#f691b2' }, { id: pro, name: 'Bea - Professional', color: '#16a765' }, { id: crm, name: 'CRM', color: '#4986e7' },
      { id: 'birthdays@group.example', name: 'Birthdays and Anniversaries', color: '#fbe983' }, { id: team, name: 'JTG Team', color: '#ffad46', role: 'reader' }, { id: 'en.usa#holiday@group.v.calendar.google.com', name: 'Holidays in the United States', color: '#16a765', role: 'reader' }],
    events: [
      [pro, { summary: 'Leadership check-in', start: at(0, '09:30'), end: at(0, '10:00'), hangoutLink: 'https://meet.google.com/abc-defg-hij' }],
      [crm, { summary: 'Brightside Bakery: monthly review', description: 'Bring the booking numbers and the holiday campaign results.', location: '12 Mill Street, Atlanta, GA', start: at(0, '14:00'), end: at(0, '15:00'), hangoutLink: 'https://meet.google.com/kqp-wxyz-rst',
        attendees: [{ email: me, self: true, responseStatus: 'accepted' }, guest('dana@brightside.example', 'Dana Cole', 'accepted'), guest('lee@brightside.example', 'Lee Park', 'tentative'), guest('morgan.lee@example.com', 'Morgan Lee', 'needsAction')] }],
      [own, { summary: 'Pick up Theo from practice', start: at(0, '17:45'), end: at(0, '18:15') }],
      [pro, { summary: 'Budget planning', start: at(1, '10:00'), end: at(1, '11:00') }], [me, { summary: 'Chamber breakfast', organizer: { email: 'events@chamber.example' }, location: 'Main Street Hall', start: at(1, '08:00'), end: at(1, '09:30') }],
      [team, { summary: 'Team standup', organizer: { email: team }, start: at(1, '09:00'), end: at(1, '09:15') }], [own, { summary: 'Dentist', start: at(3, '11:30'), end: at(3, '12:15') }],
      [crm, { summary: 'Harbor Fitness: kickoff', start: at(4, '13:00'), end: at(4, '14:00'), location: 'https://us02web.zoom.us/j/8885550100' }], [own, { summary: 'Family trip', start: { date: on(6) }, end: { date: on(9) } }],
      [pro, { summary: 'Quarterly planning', start: { date: on(-3) }, end: { date: on(-2) } }], ['birthdays@group.example', { summary: 'Morgan’s birthday', start: { date: on(2) }, end: { date: on(3) } }],
      [pro, { summary: 'Vendor call', start: at(-4, '15:30'), end: at(-4, '16:00') }]
    ]
  };
}

export const NB = { deal: '63000000-0000-4000-8000-000000000001', bea: '63000000-0000-4000-8000-000000000002', contact: '63000000-0000-4000-8000-000000000003', task: '63000000-0000-4000-8000-000000000004',
  page: (n) => `64000000-0000-4000-8000-${String(n).padStart(12, '0')}`, file: (n) => `65000000-0000-4000-8000-${String(n).padStart(12, '0')}` };
export const PEOPLE = {
  boss: { id: '10000000-0000-4000-8000-000000000001', email: 'bea.boss@example.com', full_name: 'Bea Boss', phone: '(404) 555-0100', role: 'super_admin' },
  manager: { id: '10000000-0000-4000-8000-000000000002', email: 'morgan.lee@example.com', full_name: 'Morgan Lee', phone: '(404) 555-0101', role: 'manager' },
  am: { id: '10000000-0000-4000-8000-000000000003', email: 'avery.stone@example.com', full_name: 'Avery Stone', phone: '(404) 555-0102', role: 'account_manager' },
  advisor: { id: '10000000-0000-4000-8000-000000000004', email: 'sam.rivera@example.com', full_name: 'Sam Rivera', phone: '(404) 555-0103', role: 'supervisor' }
};

const O = {
  jtg: '20000000-0000-4000-8000-000000000001', mco: '20000000-0000-4000-8000-000000000002',
  uny: '20000000-0000-4000-8000-000000000003', mkc: '20000000-0000-4000-8000-000000000004'
};
const B = { f5: '21000000-0000-4000-8000-000000000001', bms: '21000000-0000-4000-8000-000000000002', anvil: '21000000-0000-4000-8000-000000000003' };
export const CO = {
  bakery: '30000000-0000-4000-8000-000000000001', dental: '30000000-0000-4000-8000-000000000002',
  fitness: '30000000-0000-4000-8000-000000000003', logistics: '30000000-0000-4000-8000-000000000004',
  realty: '30000000-0000-4000-8000-000000000005', studio: '30000000-0000-4000-8000-000000000006',
  coffee: '30000000-0000-4000-8000-000000000007'
};
export const ORG_IDS = O;
// MKC Core's Work space (task management). Invented spaces, projects and items.
export const WK = {
  sa: '30000000-0000-4000-8000-000000000001', jtg: '30000000-0000-4000-8000-000000000002', uny: '30000000-0000-4000-8000-000000000003',
  jtgTasks: '31000000-0000-4000-8000-000000000001', jtgContent: '31000000-0000-4000-8000-000000000002', saTasks: '31000000-0000-4000-8000-000000000003',
  jtgIdeas: '31000000-0000-4000-8000-000000000004', jtgFolder: '36000000-0000-4000-8000-000000000001',
  // A space brought in from ClickUp, members-only (lib/space-import.js). Invented.
  studio: '30000000-0000-4000-8000-000000000004', studioList: '31000000-0000-4000-8000-000000000010', studioFolder: '36000000-0000-4000-8000-000000000002', studioImport: '37000000-0000-4000-8000-000000000001',
  // A project with a dashboard (sql/052). Invented.
  dash: '31000000-0000-4000-8000-000000000011',
  // A second big project (lib/work-big.js). Invented.
  sites: '31000000-0000-4000-8000-000000000012'
};
export const UP = {
  results: '50000000-0000-4000-8000-000000000001', task: '50000000-0000-4000-8000-000000000002',
  draft: '50000000-0000-4000-8000-000000000004', review: '50000000-0000-4000-8000-000000000006'
};

const company = (id, name, org, branch, status = 'active', extra = {}) => ({
  id, name, organization_id: org, branch_id: branch, active: status === 'active', branding: {}, source: 'clickup', statements_on: id === CO.logistics,
  clickup_account_id: `86b${id.slice(-3)}`, clickup_status: status, demo: false, synced_at: day(0),
  cadence: 'none', requires_review: false, monthly_report: false, reminded_at: null, ...extra
});
const contact = (n, email, full_name) => ({ id: `40000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`, email, full_name, clickup_contact_id: `86c0${n}`, active: true });
const K = [
  contact(1, 'jamie@brightside.example.com', 'Jamie Brooks'), contact(2, 'priya@brightside.example.com', 'Priya Nair'),
  contact(3, 'dr.ortiz@cedarlane.example.com', 'Elena Ortiz'), contact(4, 'coach@harborfit.example.com', 'Marcus Hale'),
  contact(5, 'ops@northwind.example.com', 'Dana Whitfield'), contact(6, 'lee@maplestreet.example.com', 'Lee Kim'),
  contact(7, 'hello@orchid.example.com', 'Ava Chen'), contact(8, 'owner@quarry.example.com', 'Rob Quinn')
];

const page = (h1, p) => `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:system-ui,sans-serif;padding:28px;color:#1f2937;line-height:1.5}h1{font-size:26px;margin:0 0 8px}.card{border:1px solid #e5e7eb;border-radius:12px;padding:16px;background:#f9fafb}</style></head><body><h1>${h1}</h1><p>${p}</p><div class="card"><b>Next steps</b><ol><li>Review the new menu photos.</li><li>Approve the holiday hours post.</li></ol></div></body></html>`;

// Lists in MKC Core's copy: [row id, name, kind, staff code].
const CORE_LISTS = [
  ['c1000000-0000-4000-8000-000000000001', 'Leads', 'crm_leads'],
  ['c1000000-0000-4000-8000-000000000002', 'Pipeline', 'crm_pipeline'],
  ['c1000000-0000-4000-8000-000000000003', 'Contacts', 'crm_contacts'],
  ['c1000000-0000-4000-8000-000000000004', 'Companies & Accounts', 'crm_accounts'],
  ['c1000000-0000-4000-8000-000000000005', 'Master CRM Tasks', 'crm_tasks'],
  ['c1000000-0000-4000-8000-000000000006', 'Daily Sync', 'office_daily_sync'],
  ['c1000000-0000-4000-8000-000000000007', 'Requests', 'office_requests'],
  ['c1000000-0000-4000-8000-000000000008', 'Run Log', 'office_run_log'],
  ['c1000000-0000-4000-8000-000000000009', 'Clean-up Projects', 'office_cleanup'],
  ['c1000000-0000-4000-8000-000000000010', 'Staff · Nova (NOVA)', 'staff_home', 'nova']
];

const UA = {
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15'
};

/** The Funnels page's sample rows: every funnel, address and amount is made up. */
function funnelSamples() {
  // Counted back from today, as the page counts its last 7 days.
  const day = (n) => new Date(Date.now() - n * 864e5 - 36e5).toISOString();
  const id = (n) => `6f000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
  const base = { systeme_name: null, pages: [], live_at: null, owner_person_id: null, work_item_id: null, created_by: null };
  const signs = (funnel, brand, from, dates, more = {}) => dates.map((d, i) => ({
    id: id(from + i), email: `guest${from + i}@example.com`, brand, funnel_id: id(funnel), funnels: { [id(funnel)]: { first: day(d), latest: day(d) } }, first_at: day(d), latest_at: day(d),
    times: 1, counted: [], via: 'opt-in', status: 'active', why: '', nameless: false, asked_again_at: null, person_task_id: null, version: 1, updated_at: day(d), ...more
  }));
  const sale = (n, funnel, amount, d, status = 'paid') => ({ id: id(n), workspace: 'JTG', order_ref: String(9000 + n), email: `guest${n}@example.com`, product: 'Starter Kit', amount_minor: amount, currency: 'USD', status, sold_at: day(d), changed_at: null, items: {}, funnel_id: id(funnel), systeme_funnel_id: null, person_task_id: null, version: 1, updated_at: day(d) });
  return {
    'core.systeme_hooks': [{ workspace: 'JTG', webhook_id: '900', door: 'sample', how: 'api', signed: true, connected_at: day(40), connected_by: null, disconnected_at: null, last_event_at: day(0), checked_at: day(0), check_note: '2 newly unsubscribed.', funnels: [{ id: '41', name: 'Founders newsletter' }, { id: '42', name: 'Launch checklist' }] }],
    'core.funnels': [
      { ...base, id: id(1), name: 'Founders newsletter', brand: 'F5', workspace: 'JTG', systeme_funnel_id: '41', sign_up_tag: 'Founders-Subscriber', page_address: 'studio.example.com/founders', state: 'live', live_at: day(40), created_at: day(60), updated_at: day(40) },
      { ...base, id: id(2), name: 'Launch checklist', brand: 'BMS', workspace: 'JTG', systeme_funnel_id: '42', sign_up_tag: 'Checklist', page_address: 'studio.example.com/checklist', state: 'live', live_at: day(50), created_at: day(60), updated_at: day(50) },
      { ...base, id: id(3), name: 'Craft notes', brand: 'CRAFT', workspace: 'MAMBAYCO', systeme_funnel_id: null, sign_up_tag: 'Notes-Subscriber', page_address: null, state: 'building', created_at: day(5), updated_at: day(5) }
    ],
    'core.funnel_signups': [...signs(1, 'F5', 10, [0, 1, 2, 4, 6, 9, 15, 22, 30]), ...signs(2, 'BMS', 30, [21, 24, 33, 39]), ...signs(1, 'F5', 40, [3], { status: 'suspect', why: 'A web address where the name goes' }), ...signs(2, 'BMS', 41, [1], { status: 'unsubscribed', asked_again_at: day(1) })],
    'core.funnel_sales': [sale(50, 1, 4900, 2), sale(51, 1, 4900, 8), sale(52, 1, 4900, 12, 'refunded'), sale(53, 2, 12900, 23)],
    'core.systeme_events': [1, 2, 3].map((n) => ({ id: id(60 + n), workspace: 'JTG', kind: 'opt-in', message_key: `id:sample-${n}`, happened_at: day(0), received_at: day(0), status: 'question', reason: '', place: 'page:studio.example.com/winter-guide', place_name: 'studio.example.com/winter-guide', order_ref: null, tries: 0, lease_until: null, done_at: null,
      body: JSON.stringify({ contact: { email: `guest${70 + n}@example.com`, sourceURL: 'https://studio.example.com/winter-guide', fields: [], tags: [] } }) }))
  };
}

export function seed() {
  const P = PEOPLE;
  return {
    'frontrow.organizations': [
      { id: O.jtg, slug: 'jtg', name: 'Jump Tech Group', clickup_label: 'JTG', custom_domain: null, active: true, branding: { accent: '#2E3192', tagline: 'One group. Twelve specialist teams.' } },
      { id: O.mco, slug: 'mco', name: 'MCO', clickup_label: 'MCO', custom_domain: null, active: true, branding: { accent: '#1F3A5F' } },
      { id: O.uny, slug: 'uny', name: 'UNY', clickup_label: 'UNY', custom_domain: null, active: true, branding: { accent: '#0F766E' } },
      { id: O.mkc, slug: 'mkc', name: 'MKC', clickup_label: 'MKC SA', custom_domain: null, active: true, branding: { accent: '#B5361A' } }
    ],
    'frontrow.branches': [
      { id: B.f5, organization_id: O.jtg, name: 'Fortune 5 Agency', clickup_value: 'F5', logo: null, tile: 'light', sort: 10, active: true },
      { id: B.bms, organization_id: O.jtg, name: 'Build My Start-Up', clickup_value: 'BMS', logo: null, tile: 'light', sort: 20, active: true },
      { id: B.anvil, organization_id: O.mco, name: 'Anvil', clickup_value: 'Anvil', logo: null, tile: 'light', sort: 20, active: true }
    ],
    // The team, and the assistant Juno's own row (no sign-in), so Work items and private spaces can be hers.
    'core.people': [...Object.values(P).map(({ role, ...p }) => ({ ...p, active: true })), { id: '61000000-0000-4000-8000-0000000000a1', email: 'helper@assistants.mkc.invalid', full_name: 'Juno (assistant)', active: true }],
    'core.tool_access': Object.values(P).filter((p) => p.role !== 'super_admin').map((p) => ({ person_id: p.id, tool: 'frontrow', role: p.role })),
    'core.sessions': Object.entries(P).map(([k, p]) => ({ token_hash: null, _raw: `${k}-token`, email: p.email, person_id: p.id, expires_at: '2099-01-01T00:00:00Z', created_at: day(6), last_seen_at: day(0), user_agent: UA.windows }))
      // Settings → Where You're Signed In: a phone's app and an old laptop.
      .concat([['am-app', P.am, UA.iphone, 9, 0], ['am-old', P.am, UA.mac, 25, 21], ['boss-app', P.boss, UA.iphone, 4, 0]].map(([k, p, user_agent, made, seen]) => ({ token_hash: null, _raw: k, email: p.email, person_id: p.id, expires_at: '2099-01-01T00:00:00Z', created_at: day(made), last_seen_at: day(seen), user_agent }))),
    // Tour finished and every change seen, so no pop-up covers a picture.
    'frontrow.staff_seen': Object.values(P).map((p) => ({ person_id: p.id, tour: 'super_admin,manager,account_manager,supervisor', changes: '9999-12-31|9999' })),
    'frontrow.companies': [
      company(CO.bakery, 'Brightside Bakery', O.jtg, B.f5, 'active', { cadence: 'monthly', monthly_report: true }),
      company(CO.dental, 'Cedar Lane Dental', O.jtg, B.bms, 'active', { cadence: 'weekly', requires_review: true }),
      company(CO.fitness, 'Harbor Fitness', O.jtg, B.f5, 'active', { cadence: 'biweekly' }),
      company(CO.logistics, 'Northwind Logistics', O.mco, B.anvil, 'active', { cadence: 'monthly' }),
      company(CO.realty, 'Maple Street Realty', O.uny, null), company(CO.studio, 'Orchid Studio', O.mkc, null),
      company(CO.coffee, 'Quarry Coffee', O.jtg, null, 'pre-deal')
    ],
    // Sam Rivers isn't tied to an account, so has no portal (Portal Users).
    'frontrow.contacts': [...K, contact(9, 'sam@riverbend.example.com', 'Sam Rivers')],
    'frontrow.contact_companies': [
      [0, CO.bakery, 'owner'], [1, CO.bakery, 'member'], [2, CO.dental, 'owner'], [3, CO.fitness, 'owner'],
      [4, CO.logistics, 'owner'], [5, CO.realty, 'owner'], [6, CO.studio, 'owner'], [7, CO.coffee, 'owner']
    ].map(([i, company_id, role]) => ({ contact_id: K[i].id, company_id, role, source: 'clickup' })),
    'frontrow.accounts': [
      { contact_id: K[0].id, status: 'active', password_hash: 'scrypt$x', activated_at: day(20), last_sign_in_at: day(1), failed_attempts: 0 },
      { contact_id: K[2].id, status: 'active', password_hash: null, activated_at: day(9), last_sign_in_at: day(3), failed_attempts: 0 },
      { contact_id: K[4].id, status: 'active', password_hash: 'scrypt$x', activated_at: day(14), last_sign_in_at: day(6), failed_attempts: 0 }
    ],
    // Team profiles (js/people.js): invented positions, phones and dates. Quo numbers use 555-01xx.
    'core.person_profiles': [
      { person_id: P.boss.id, position: 'Managing Director', department: 'Leadership', employment_type: 'full_time', status: 'active', start_date: '2021-03-01', main_org_id: O.mkc, quo_line: '+14045550100', timezone: 'America/New_York', birthday: '04-12', theme: 'sky' },
      { person_id: P.manager.id, position: 'Operations Manager', department: 'Operations', employment_type: 'full_time', status: 'active', start_date: '2022-06-13', reports_to: P.boss.id, main_org_id: O.jtg, quo_line: '+14045550101', timezone: 'America/Chicago', theme: 'sky', intro_call_link: 'https://book.example.com/morgan-lee' },
      { person_id: P.am.id, known_as: 'Avery', position: 'Account Manager', department: 'Client Success', employment_type: 'full_time', status: 'active', start_date: '2024-01-08', reports_to: P.manager.id, main_org_id: O.jtg, quo_line: '+14045550102', personal_email: 'avery.home@example.com', personal_phone: '(470) 555-0142', birthday: '09-30', timezone: 'America/New_York', emergency_name: 'Jordan Stone', emergency_phone: '(470) 555-0199', emergency_relation: 'Partner', hr_notes: 'Six-month review done Jul 2024: strong client feedback.', theme: 'sky' },
      { person_id: P.advisor.id, position: 'Client Advisor', department: 'Client Success', employment_type: 'part_time', status: 'on_leave', start_date: '2025-02-03', reports_to: P.manager.id, main_org_id: O.jtg, timezone: 'Asia/Manila', theme: 'sky' }
    ],
    // Message templates (lib/messages.js): a few of the CRM's own, as Core seeds them (sql/022).
    'core.message_templates': [
      {"id":"invite_intro_call","kind":"lead","group_name":"Appointments","label":"Invite to Intro Call","body":"Hi {{firstName}}, it's {{senderFirstName}}. We help business owners turn their expertise into a brand that actually brings in clients — {{recentOptIn}} is exactly the kind of thing that tells me you're already thinking that way. I'd love to grab 20 minutes for a quick intro call to see where you're at and whether we're a fit; either way you'll walk away with a clearer next step. Here's my calendar: {{introCallLink}}","sort":10,"active":true},
      {"id":"attempt_warm_1","kind":"lead","group_name":"Follow-Up","label":"Attempt Warm Outreach","body":"Hi {{firstName}}, it's {{senderFirstName}} again — following up on {{recentOptIn}}. Still a good time to connect for a quick call this week?","sort":20,"active":true},
      {"id":"followup_missed_call","kind":"lead","group_name":"Follow-Up","label":"Follow Up — Missed Call","body":"Hi {{firstName}}, sorry we missed each other on the phone! What's the best time to try again — or happy to switch to text/email if that's easier for you.","sort":30,"active":true},
      {"id":"nurture_checkin","kind":"lead","group_name":"Nurture","label":"Nurture — Simple Check-In","body":"Hey {{firstName}}, just checking in — no agenda, just wanted to see how things have been going on your end.","sort":40,"active":true},
      {"id":"disruptor_2_lead","kind":"lead","group_name":"Reactivation","label":"Send Disruptor Message 2","body":"Hi {{firstName}} — honest question: have you given up on [the goal they came to us for]? No wrong answer either way — if it's a no for now, I'll stop reaching out. If it's still a yes, I'd love to help you pick it back up.","sort":50,"active":true},
      {"id":"invite_discovery_call","kind":"deal","group_name":"Appointments","label":"Invite to Discovery Call","body":"Hi {{firstName}}, it's {{senderFirstName}} — let's find some time for a discovery call so I can get a clear picture of what you're working with and where we can actually help. Here's my calendar: {{discoveryCallLink}}","sort":60,"active":true},
      {"id":"reminder_1","kind":"deal","group_name":"Sales Follow-Up","label":"Send Reminder 1","body":"Hi {{firstName}}, just a friendly nudge on the proposal I sent over — any questions on my end I can answer? Here it is again for easy reference: {{nextActionLink}}","sort":70,"active":true}
    ],
    // A profile change waiting for a super admin (lib/people.js), and what people were told (lib/push.js).
    'core.profile_requests': [{ id: '1c000000-0000-4000-8000-000000000001', person_id: P.am.id, status: 'pending', requested_at: day(0), changes: { phone: '(404) 555-0188', intro_call_link: 'https://book.example.com/avery' }, diff: [
      { field: 'intro_call_link', label: 'Intro call link', from: '', to: 'https://book.example.com/avery' },
      { field: 'phone', label: 'Work phone', from: '(404) 555-0102', to: '(404) 555-0188' }
    ] }],
    // Who clients see email from (lib/brand-mail.js): invented mailing addresses, MKC's own domains.
    'core.brand_senders': [
      { slug: 'f5', name: 'Fortune 5 Agency', organization_id: O.jtg, branch_id: B.f5, from_name: 'Pia at Fortune 5', from_email: 'pia@befortune5.com', reply_to: 'inbox@example.com', mailing_address: '100 Sample St, Atlanta, GA 30301', is_default: false, active: true },
      { slug: 'bms', name: 'Build My Start-Up', organization_id: O.jtg, branch_id: B.bms, from_name: 'Pia at Build My Start-Up', from_email: 'pia@buildmystart-up.com', reply_to: 'inbox@example.com', mailing_address: '', is_default: false, active: true },
      { slug: 'jtg', name: 'Jump Tech Group', organization_id: O.jtg, branch_id: null, from_name: 'Pia at Jump Tech Group', from_email: 'pia@j-tgroup.com', reply_to: 'inbox@example.com', mailing_address: '', is_default: true, active: true }
    ],
    'core.email_consents': [],
    // Funnels (sql/061): invented funnels, sign-ups and sales. One account is connected.
    ...funnelSamples(),
    'core.messages': [{ id: '1d000000-0000-4000-8000-000000000001', clickup_id: null, person_id: null, sender_name: 'Pia at Fortune 5', channel: 'email', to_addr: 'dana@brightside.example', from_addr: 'pia@befortune5.com', reply_to: 'inbox@example.com', subject: 'Your January photos', body: 'Hi Dana,\n\nThe new photos for the January menu are ready. Could you pick your three favorites by Friday? We’ll build the flyer around them.\n\nThank you,\nPia', label: 'Written by an assistant', status: 'draft', brand: 'f5', purpose: 'personal', drafted_by: 'design', about: 'The January flyer needs its photos by Friday.', send_at: new Date().toISOString(), created_at: new Date(Date.now() - 3600000).toISOString() }],
    'core.notifications': [
      { id: '1e000000-0000-4000-8000-000000000001', person_id: P.am.id, kind: 'input', title: 'Sloane needs your input', body: 'Which photo should lead the January flyer?', url: '/#/work/t/input', created_at: day(0), ready_at: day(0), sent_at: day(0), shown_at: day(0) },
      { id: '1e000000-0000-4000-8000-000000000002', person_id: P.am.id, kind: 'work', title: 'Assigned to you: Holiday hours page', body: 'Morgan Lee assigned you this in Admin Tasks & Projects.', url: '/#/work', created_at: day(1), ready_at: day(1), sent_at: day(1), shown_at: day(1) },
      // A team meeting the digital team called the owner to (js/meeting.js).
      { id: '1e000000-0000-4000-8000-000000000003', person_id: P.boss.id, kind: 'meeting', title: 'Pia and Sloane are meeting', body: 'Morning check-in: today’s plan and what needs you.', url: 'https://mkp-office.mkcworkspace.com/', from_code: 'pa', called_for: day(0), created_at: day(0), ready_at: day(0), sent_at: day(0), shown_at: day(0) }
    ],
    // Nobody's devices, except Avery's computer and phone (Settings).
    'core.push_subscriptions': [{ id: '1f000000-0000-4000-8000-000000000002', person_id: P.am.id, endpoint: 'https://fcm.googleapis.com/fcm/send/sample-computer', p256dh: 'B'.repeat(87), auth: 'a'.repeat(22), label: 'Chrome on Windows', failures: 0, created_at: day(6), last_sent_at: day(1), last_shown_at: day(1) },
      { id: '1f000000-0000-4000-8000-000000000001', person_id: P.am.id, endpoint: 'https://web.push.apple.com/sample-phone', p256dh: 'B'.repeat(87), auth: 'a'.repeat(22), label: 'MKC Core app on iPhone', failures: 0, created_at: day(9), last_sent_at: day(0), last_shown_at: day(0) }],
    // Inbox (lib/inbox.js): two invented Quo lines and a few texts, calls and a voicemail, as Quo sends them.
    'core.inbox_lines': [
      { number: '+14045550100', quo_id: 'PNsample1', name: 'Main line', active: true, synced_at: day(0) },
      { number: '+14045550101', quo_id: 'PNsample2', name: 'Morgan Lee', active: true, synced_at: day(0) }
    ],
    'core.inbox_line_people': [],
    'core.inbox_settings': [{ id: 'quo', webhook_id: 'WHsample', signing_key: 'whsec_c2FtcGxlLW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw', connected_at: day(1), connected_by: P.boss.id, last_event_at: ago(12) }],
    'core.inbox_items': inboxItems(),
    // Assistants (lib/agent-files.js): two invented Digital Team assistants, their files and versions.
    ...chatSample(),
    'core.agents': [
      { id: '61000000-0000-4000-8000-000000000001', code: 'helper', name: 'Juno', title: 'Personal Assistant', team: 'digital', reports_to: 'mk', status: 'active', platform: 'claude_project', claude_project_url: null, client: null, notes: '', person_id: '61000000-0000-4000-8000-0000000000a1', created_at: day(20), updated_at: day(2) },
      { id: '61000000-0000-4000-8000-000000000002', code: 'design', name: 'Kit', title: 'Designer', team: 'digital', reports_to: 'helper', status: 'onboarding', platform: 'claude_project', claude_project_url: null, client: 'Sample Bakery', notes: '', person_id: null, created_at: day(10), updated_at: day(1) }
    ],
    'core.agent_files': [
      { id: '62000000-0000-4000-8000-000000000001', agent_id: '61000000-0000-4000-8000-000000000001', client: '', title: 'Weekly planning playbook', kind: 'playbook', current_version: 3, archived: false, created_at: day(18), updated_at: day(1) },
      { id: '62000000-0000-4000-8000-000000000002', agent_id: '61000000-0000-4000-8000-000000000001', client: 'Sample Bakery', title: 'Spring menu flyer', kind: 'deliverable', current_version: 2, archived: false, created_at: day(6), updated_at: day(0) },
      { id: '62000000-0000-4000-8000-000000000003', agent_id: '61000000-0000-4000-8000-000000000001', client: 'Sample Bakery', title: 'November results', kind: 'report', current_version: 1, archived: false, created_at: day(4), updated_at: day(4) }
    ],
    'core.agent_file_versions': [
      { id: 1, file_id: '62000000-0000-4000-8000-000000000001', version: 1, body: 'Sample playbook text.', storage_path: null, link: null, note: '', chat_url: null, created_at: day(18) },
      { id: 2, file_id: '62000000-0000-4000-8000-000000000001', version: 2, body: 'Sample playbook text, revised.', storage_path: null, link: null, note: 'Added Friday review', chat_url: null, created_at: day(9) },
      { id: 3, file_id: '62000000-0000-4000-8000-000000000001', version: 3, body: 'Sample playbook text, revised again.', storage_path: null, link: null, note: '', chat_url: null, created_at: day(1) },
      { id: 4, file_id: '62000000-0000-4000-8000-000000000002', version: 1, body: null, storage_path: 'agents/helper/sample-bakery/00000000-0000-4000-8000-000000000001-spring-menu-flyer.png', link: null, note: 'Uploaded by Morgan Lee', chat_url: null, created_at: day(6) },
      { id: 5, file_id: '62000000-0000-4000-8000-000000000002', version: 2, body: null, storage_path: 'agents/helper/sample-bakery/00000000-0000-4000-8000-000000000002-spring-menu-flyer.pdf', link: null, note: 'Uploaded by Morgan Lee: print version', chat_url: null, created_at: day(0) },
      { id: 6, file_id: '62000000-0000-4000-8000-000000000003', version: 1, body: null, storage_path: null, link: 'https://example.com/sample-report', note: '', chat_url: null, created_at: day(4) }
    ],
    'frontrow.staff_org_assignments': [
      { person_id: P.boss.id, organization_id: O.mkc }, { person_id: P.boss.id, organization_id: O.jtg }, { person_id: P.boss.id, organization_id: O.mco }, { person_id: P.boss.id, organization_id: O.uny },
      { person_id: P.manager.id, organization_id: O.jtg }, { person_id: P.manager.id, organization_id: O.mco },
      { person_id: P.am.id, organization_id: O.jtg }, { person_id: P.advisor.id, organization_id: O.jtg }
    ],
    'frontrow.staff_company_assignments': [
      { person_id: P.am.id, company_id: CO.bakery, is_primary: true }, { person_id: P.am.id, company_id: CO.dental, is_primary: true },
      { person_id: P.advisor.id, company_id: CO.bakery, is_primary: false }, { person_id: P.manager.id, company_id: CO.logistics, is_primary: true }
    ],
    // Brightside Bakery's portfolio (invented; pictures drawn for the tour in tools/harness/samples/).
    'frontrow.portfolio_items': (() => {
      const S = '/tools/harness/samples/';
      const pid = (n) => `38000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
      const piece = (n, kind, title, ago, over = {}) => ({
        id: pid(n), company_id: CO.bakery, kind, title, impact: null, note: null, done_on: day(ago).slice(0, 10), status: 'published',
        image_path: null, file_path: null, file_type: null, image_url: null, file_url: null, link_url: null, source: 'manual', source_ref: null,
        part_of: null, work_item_id: null, sort: 0, created_by: P.am.id, published_at: day(ago - 1), published_by: P.am.id, created_at: day(ago), updated_at: day(ago), ...over
      });
      return [
        piece(1, 'strategy', 'Holiday season marketing strategy', 20, { impact: 'One plan for December across the shop, email and social' }),
        piece(2, 'plan', '2027 content calendar', 3, { impact: 'Twelve months of posts and emails, mapped to the bakery’s seasons' }),
        piece(3, 'print', 'Holiday Pie Week flyer', 4, { image_url: `${S}bakery-flyer.jpg`, impact: 'Pre-orders opened a week earlier than last year' }),
        piece(4, 'email', 'Winter menu email', 2, { image_url: `${S}bakery-email.jpg`, file_type: 'text/html', file_url: 'https://cdn.jsdelivr.net/gh/sample-bakery/media@1/winter-menu.html', impact: 'Sent to 2,400 customers', source: 'github', source_ref: 'sample-bakery/media:2026/12/winter-menu.html' }),
        piece(5, 'design', 'Pie product shot', 2, { image_url: `${S}bakery-pie.jpg`, part_of: pid(4), source: 'github', source_ref: 'sample-bakery/media:2026/12/pie.jpg' }),
        piece(6, 'social', 'Sourdough Fridays post', 1, { image_url: `${S}bakery-social.jpg`, impact: 'The week’s most shared post' }),
        piece(7, 'setup', 'Online pre-orders with confirmation emails', 10, { impact: 'Orders land in one inbox and every customer gets a receipt', source: 'work' }),
        piece(8, 'report', 'November results', 6, { impact: 'Foot traffic up on both promo days' }),
        piece(9, 'duty', 'Updated holiday hours on Google', 5, { source: 'work' }),
        piece(10, 'duty', 'Replaced the menu photos on the website', 8, { source: 'work' }),
        piece(11, 'duty', 'Answered this month’s reviews', 25, { source: 'work' }),
        // Waiting for the team.
        piece(12, 'setup', 'Gift card sales on the website', 1, { status: 'draft', published_at: null, published_by: null, source: 'work', source_ref: 'sample-work-1' }),
        piece(13, 'social', 'Holiday pie week story', 0, { status: 'draft', published_at: null, published_by: null, image_url: `${S}bakery-pie.jpg`, source: 'github', source_ref: 'sample-bakery/media:2026/12/story.jpg' }),
        piece(14, 'plan', 'January promotions plan', 0, { status: 'draft', published_at: null, published_by: null, source: 'assistant', source_ref: '9001', impact: 'Three slow weeks turned into a loyalty push', needs_visual: true }),
        piece(15, 'design', 'Old logo', 30, { status: 'hidden', published_at: null, published_by: null, source: 'github', source_ref: 'sample-bakery/media:logo-old.png' })
      ];
    })(),
    'frontrow.portfolio_sources': [{ id: '39000000-0000-4000-8000-000000000001', company_id: CO.bakery, kind: 'github', repo: 'sample-owner/client-brightside-bakery', branch: 'main', path: '', skip: [], private: true, managed: true, last_run_at: day(0), last_sha: 'a'.repeat(40), last_counts: { files: 14, added: 3, parts: 1, copied: 3 }, last_error: null, created_by: P.am.id, created_at: day(20), updated_at: day(0) }],
    'frontrow.portfolio_recaps': [],
    ...statements(),
    'frontrow.updates': [
      { company_id: CO.bakery, type: 'report', title: 'November results', summary: 'Orders up 18% after the new menu page.', status: 'published', published_at: day(2), body_html: page('November results', 'Online orders rose 18% after the new menu page went live.') },
      { company_id: CO.bakery, type: 'task', title: 'Approve the holiday hours post', summary: 'One click to approve before Friday.', status: 'published', published_at: day(5), body_html: page('Approve the holiday hours post', 'We drafted the post for your holiday hours.') },
      { company_id: CO.bakery, type: 'guide', title: 'Updating your menu photos', summary: 'Three steps, about five minutes.', status: 'published', published_at: day(12), body_html: page('Updating your menu photos', 'Here is how to swap a photo on your menu page.') },
      { company_id: CO.bakery, type: 'meeting', title: 'Kick-off call recap', summary: '', status: 'draft', published_at: null, notes: 'Talked about goals for Q1.', body_html: '' },
      { company_id: CO.dental, type: 'update', title: 'New booking page is live', summary: 'Patients can now book cleanings online.', status: 'published', published_at: day(4), body_html: page('New booking page is live', 'Patients can now book cleanings online.') },
      { company_id: CO.dental, type: 'guide', title: 'How to confirm appointments by text', summary: 'Two steps to switch on text confirmations.', status: 'in_review', published_at: null, submitted_by: P.am.id, submitted_at: day(1), body_html: page('How to confirm appointments by text', 'Two steps to switch on text confirmations.') }
    ].map((u, i) => ({
      id: `50000000-0000-4000-8000-0000000000${String(i + 1).padStart(2, '0')}`, notes: 'Bookings up 20% after the new menu page. Need holiday hours by Friday.',
      created_by: P.am.id, published_by: u.status === 'published' ? P.am.id : null,
      review_note: '', client_message: '', notified_at: u.status === 'published' ? u.published_at : null, notified_count: u.status === 'published' ? 2 : 0,
      task_done_at: null, task_done_by: null, auto_created: '', submitted_by: null, submitted_at: null, reviewed_by: null, reviewed_at: null, ...u
    })),
    'frontrow.update_reads': [
      { update_id: UP.results, contact_id: K[0].id, first_viewed_at: day(2), last_viewed_at: day(1), views: 3 },
      { update_id: UP.results, contact_id: K[1].id, first_viewed_at: day(1), last_viewed_at: day(1), views: 1 },
      { update_id: UP.task, contact_id: K[0].id, first_viewed_at: day(4), last_viewed_at: day(4), views: 1 }
    ],
    'frontrow.update_replies': [
      { id: '60000000-0000-4000-8000-000000000001', update_id: UP.results, company_id: CO.bakery, contact_id: K[0].id, person_id: null, body: 'This is great news! Could we see the same numbers for the weekend menu next month?', created_at: day(1), read_at: day(1) },
      { id: '60000000-0000-4000-8000-000000000002', update_id: UP.results, company_id: CO.bakery, contact_id: null, person_id: P.am.id, body: 'Absolutely. We’ll add a weekend breakdown to the December report.', created_at: day(1), read_at: null },
      { id: '60000000-0000-4000-8000-000000000003', update_id: UP.results, company_id: CO.bakery, contact_id: K[1].id, person_id: null, body: 'Thanks! Also, can we move our next call to Thursday?', created_at: day(0), read_at: null }
    ],
    'frontrow.notification_prefs': [
      { contact_id: K[1].id, push_enabled: true, email_enabled: true, email_mode: 'weekly', last_digest_at: null, updated_at: day(3) }
    ],
    'frontrow.settings': [],
    'frontrow.access_requests': [
      { organization_id: O.jtg, email: 'sofia@sunrise.example.com', full_name: 'Sofia Grant', company_name: 'Sunrise Yoga', message: 'We just signed up with Fortune 5 and would like portal access.', status: 'confirmed', created_at: day(1), confirmed_at: day(1) },
      { organization_id: O.uny, email: 'tom@pinecrest.example.com', full_name: 'Tom Alvarez', company_name: 'Pinecrest HOA', message: '', status: 'approved', created_at: day(8), confirmed_at: day(8), handled_at: day(7), handled_by: P.manager.id }
    ],
    'frontrow.sync_runs': [
      { started_at: day(0), finished_at: day(0), status: 'ok', counts: { companies: 7, activeCompanies: 6, contacts: 8, contactsWithoutEmail: 0, accountsWithoutOrganization: 0 } }
    ],
    // MKC Core's copy of ClickUp work (Settings → MKC Core). Invented lists and tasks.
    // Clean-up Projects and Contacts have moved off ClickUp (sql/015), with one ClickUp edit made since,
    // for the tour: the sample has no ClickUp, so the New contact form (lib/sales-new.js) works here.
    'core.lists': CORE_LISTS.map(([id, name, kind, code], i) => ({ id, clickup_list_id: `90000000${i}`, name, kind, staff_code: code || null, statuses: SALES_STATUSES[kind] || [], active: true, synced_at: day(0),
      ...(kind === 'office_cleanup' || kind === 'crm_contacts' ? { home: 'core', left_clickup_at: day(2), left_clickup_by: PEOPLE.boss.id } : { home: 'clickup', left_clickup_at: null, left_clickup_by: null }) })),
    'core.clickup_strays': [{ id: 'c2000000-0000-4000-8000-000000000001', list_id: CORE_LISTS.find((l) => l[2] === 'office_cleanup')[0], clickup_task_id: 'smpl-stray-1', task_id: null, event: 'taskCreated', times: 1, first_seen_at: day(1), last_seen_at: day(1), resolved_at: null, resolved_by: null, resolution: null }],
    // The CRM lists hold the invented Sales records below; the office lists, plain sample tasks.
    'core.tasks': [
      ...salesRecords(),
      ...CORE_LISTS.slice(5).flatMap(([listId], j) => Array.from({ length: [1, 6, 4, 3, 2][j] || 1 }, (_, n) => ({ id: `ce000000-0000-4000-8${String(j + 5).padStart(3, '0')}-${String(n).padStart(12, '0')}`, clickup_id: `smp${j + 5}x${n}`, list_id: listId, name: `Sample task ${n + 1}`, gone: false }))),
      // The office's items for Bea (invented): two decisions waiting on her, today's morning brief, and Nova's open work.
      ...[
        ['Approve the December newsletter draft', 9, ['waiting-on-mk'], rel(-1)],
        ['Choose a photo for the spring flyer', 9, ['waiting-on-mk'], rel(1)],
        ['Morning brief', 5, [], rel(0)],
        ['Midday sweep', 5, [], rel(0)]
      ].map(([name, list, tags, due], n) => ({
        id: `ce000000-0000-4000-8099-${String(n).padStart(12, '0')}`, clickup_id: `smpl-office-${n}`, list_id: CORE_LISTS[list][0], name, description: '', status: 'to do', status_type: 'open', closed: false,
        priority: null, due_at: due, assignees: [], assignee_ids: [PEOPLE.boss.id], tags, custom_fields: [], url: `https://app.clickup.com/t/smpl-office-${n}`, gone: false, archived: false,
        clickup_created_at: day(2), clickup_updated_at: day(1), comments_stale: false, synced_at: day(0)
      })),
    ],
    'core.trash': [
      ...TRASHED.map(([n, cid, name, spam, why], i) => ({ id: `1f100000-0000-4000-8000-00000000000${i + 1}`, kind: 'record', entry_id: `ce000000-0000-4000-8000-${String(n).padStart(12, '0')}`, ref: cid, type: 'leads', name, place: 'Leads', space_id: null, reason: spam ? 'spam' : 'deleted', caught: spam, why, with_id: null, deleted_by: spam ? null : P.manager.id, deleted_at: day(1), restored_at: null, erased_at: null })),
      { id: '1f100000-0000-4000-8000-000000000009', kind: 'item', entry_id: '32000000-0000-4000-8000-000000000999', ref: '32000000-0000-4000-8000-000000000999', type: 'item', name: 'Old idea: printed coupons', place: 'JTG › Admin Tasks & Projects', space_id: WK.jtg, reason: 'deleted', caught: false, why: '', with_id: null, deleted_by: P.boss.id, deleted_at: day(3), restored_at: null, erased_at: null }
    ],
    'core.blocked_senders': [{ id: '1f200000-0000-4000-8000-000000000001', kind: 'email', value: 'dealsdaily@example.com', shown: 'deals.daily@example.com', blocked_by: P.manager.id, blocked_at: day(6), hits: 3, last_hit_at: day(1) }],
    'core.notebook_imports': [],
    'core.task_comments': salesActivity(),
    'core.task_links': salesLinks(),
    // One Sales change ClickUp refused (Admin Console → MKC Core), on a deal no other picture opens.
    'core.outbox': [{ id: '36000000-0000-4000-8000-000000000001', task_id: salesRecords().find((r) => r.clickup_id === 'smpl-deal-3').id, change: 'status', payload: { value: 'on hold' }, state: 'failed', tries: 1, last_error: '“on hold” isn’t a status on Pipeline in ClickUp.', next_try_at: day(1), actor_person_id: PEOPLE.boss.id, created_at: day(1), sent_at: null }],
    ...workSeed(),
    'core.mirror_runs': [
      { kind: 'full', started_at: day(0), finished_at: day(0), status: 'ok', counts: { lists: 10, tasks: 63, comments: 412, logs: 188, gone: 1, commentTasks: 63, commentTasksLeft: 0 } }
    ],
    'core.mirror_state': [
      { key: 'webhooks', value: { endpoint: 'https://frontrow-manager.mkcworkspace.com/api/core-hook', checked_at: day(0), hooks: ['crm_leads', 'crm_pipeline', 'crm_contacts', 'crm_accounts', 'crm_tasks', 'office_folder'].map((name, i) => ({ name, id: `sample-hook-${i}`, secret: 'sample-not-a-secret' })) } },
      { key: 'webhook_seen', value: { at: day(0), event: 'taskUpdated' } }
    ]
  };
}

// The Inbox's sample conversations, minutes before the harness starts (so they read as today's).
const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
function inboxItems() {
  const rec = (cid) => salesRecords().find((r) => r.clickup_id === cid);
  const jordan = rec(SALE.lead), priya = rec('smpl-lead-1'), marcus = rec('smpl-lead-2');
  const it = (n, kind, direction, line, contact, body, min, extra = {}) => ({
    id: `1b000000-0000-4000-8000-${String(n).padStart(12, '0')}`, quo_id: `smpl-quo-${n}`, kind, direction, line, contact, body, call_status: null, duration: null, summary: null,
    occurred_at: ago(min), task_id: null, clickup_id: null, matched_by: null, state: direction === 'in' ? 'new' : 'done', logged_at: null, handled_by: null, handled_at: null, created_at: ago(min), ...extra
  });
  const on = (r) => ({ task_id: r.id, clickup_id: r.clickup_id, matched_by: 'phone' });
  const M = '+14045550101', MAIN = '+14045550100';
  return [
    it(1, 'text', 'out', M, '+14045550110', 'Thanks Jordan! I’ll put the booking page quote together and send it by Friday.', 26 * 60, { ...on(jordan), logged_at: ago(25 * 60) }),
    it(2, 'text', 'in', M, '+14045550110', 'Hi Morgan, did you get a chance to put the quote together? We’d love to launch before the spring menu.', 95, on(jordan)),
    it(3, 'call', 'in', M, '+14045550110', 'Incoming call · completed · 6 min', 60, { ...on(jordan), call_status: 'completed', duration: 372, summary: 'Jordan wants online booking and a gift card page. Budget is about $5k; the spring menu launches in March.\nNext steps: Send the quote by Friday; book a walkthrough next week' }),
    it(4, 'voicemail', 'in', M, '+16785550199', 'Voicemail · 1 min', 34, { summary: 'Voicemail: Hi, this is Casey from Riverbend Yoga. We need help with our website and class bookings. Could you call me back at this number? Thanks!' }),
    it(5, 'text', 'in', MAIN, '+14045550111', 'Thanks for the info! I’ll talk it over with my partner and circle back next week.', 12, on(priya)),
    it(6, 'text', 'in', M, '+14045550112', 'Got it, see you Tuesday.', 3 * 24 * 60, { ...on(marcus), state: 'done', logged_at: ago(3 * 24 * 60 - 30) })
  ];
}

// Sales: invented CRM records (Leads, Pipeline, Contacts, Accounts, CRM tasks).
const st = (name, type, color) => ({ name, type, color });
const SALES_STATUSES = {
  crm_leads: [st('pre-engagement', 'open', '#87909e'), st('initial contact made', 'custom', '#1090e0'), st('nurturing', 'custom', '#5f55ee'), st('attention needed', 'custom', '#f76808'), st('ready for pipeline', 'custom', '#008844'), st('churned/disqualified', 'closed', '#a18072')],
  crm_pipeline: [st('opportunity', 'open', '#87909e'), st('discovery', 'custom', '#1090e0'), st('proposal sent', 'custom', '#5f55ee'), st('negotiation', 'custom', '#f76808'), st('closed / won', 'closed', '#008844'), st('closed / lost', 'closed', '#a18072')],
  crm_contacts: [st('listed', 'open', '#1090e0'), st('burnt', 'custom', '#a18072'), st('archived', 'closed', '#87909e')],
  crm_accounts: [st('listed', 'open', '#1090e0'), st('burnt', 'custom', '#a18072'), st('complete', 'closed', '#008844')],
  crm_tasks: [st('to do', 'open', '#87909e'), st('in progress', 'custom', '#5f55ee'), st('for review', 'custom', '#ee5e99'), st('completed/approved', 'closed', '#008844')]
};
const ms = (n) => String(Date.UTC(2026, 11, 7) - n * 864e5 + 5 * 36e5); // midnight in New York, n days before Dec 7
const SL = CORE_LISTS.slice(0, 5).map(([id]) => id);
// coreLead was made in MKC Core (never in ClickUp), so the tour can move it to Contacts without ClickUp.
export const SALE = { lead: 'smpl-lead-0', deal: 'smpl-deal-0', account: 'smpl-acct-0', contact: 'smpl-cont-0', coreLead: 'core:5a3e1f0c9b7d4e2a8c6f1b0d3e5a7c9f' };
// [number, id, name, spam, why]
const TRASHED = [[22, 'smpl-trash-1', 'Duplicate of Lena Ortiz', false, ''], [23, 'smpl-trash-2', 'g.e.tri.ch.n.ow.5@gmail.com: Sign-up', true, 'A Gmail address broken up with dots, as sign-up bots write them']];
const f = (name, type, value) => ({ id: `fld-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`, name, type, value });
const rec = (list, n, clickup_id, name, status, type, fields, extra = {}) => ({
  id: `ce000000-0000-4000-8${String(list).padStart(3, '0')}-${String(n).padStart(12, '0')}`, clickup_id, list_id: SL[list], name, description: '', status, status_type: type, closed: type === 'closed',
  priority: null, due_at: null, assignees: [{ clickup_id: '1', name: 'Morgan Lee', email: 'morgan.lee@example.com' }], assignee_ids: [], tags: [], custom_fields: fields,
  url: `https://app.clickup.com/t/${clickup_id}`, clickup_created_at: day(40 - n), clickup_updated_at: day(n), archived: false, gone: false, ...extra
});
function salesRecords() {
  const leads = [
    ['Jordan Avila', 'initial contact made', 'custom', 'jordan@sunrise.example.com', 'Website form', 'JTG', -1],
    ['Priya Desai', 'nurturing', 'custom', 'priya@cedarlane.example.com', 'Referral', 'MCO', 2],
    ['Marcus Bell', 'attention needed', 'custom', 'marcus@harborfit.example.com', 'Event', 'JTG', 3],
    ['Lena Ortiz', 'pre-engagement', 'open', 'lena@maplestreet.example.com', 'Website form', 'UNY', -4],
    ['Theo Grant', 'ready for pipeline', 'custom', 'theo@quarry.example.com', 'Referral', 'JTG', -2],
    ['Ava Chen', 'nurturing', 'custom', 'ava@orchid.example.com', 'Instagram', 'MCO', -6],
    ['Rob Quinn', 'pre-engagement', 'open', 'rob@northwind.example.com', 'Cold outreach', 'JTG', null],
    ['Sofia Grant', 'churned/disqualified', 'closed', 'sofia@pinecrest.example.com', 'Event', 'UNY', null]
  ].map(([name, status, type, email, source, branch, next], n) => rec(0, n, n === 6 ? SALE.coreLead : n ? `smpl-lead-${n}` : SALE.lead, name, status, type, [
    f('Primary Contact Email', 'email', email), f('Phone', 'phone', `+1 (404) 555-01${String(10 + n)}`),
    f('Lead Source', 'labels', [source]), f('Branch', 'labels', [branch]),
    ...(next === null ? [] : [f('Next Action Date', 'date', ms(next))]),
    f('Lead Source Notes', 'text', n ? '' : 'Asked about a new booking page after seeing the spring promotion.')
  ].filter((x) => x.value !== ''), n === 6 ? { url: '' } : {}));
  // Two that look like spam (js/trash.js), and what is in the Trash already: one deleted, one caught as it came in.
  leads.push(
    rec(0, 20, 'smpl-spam-1', 'w.in.pr.iz.e.77@gmail.com: Sign-up', 'pre-engagement', 'open', [], { assignees: [] }),
    rec(0, 21, 'smpl-spam-2', 'https://free-prizes.example', 'pre-engagement', 'open', [f('Primary Contact Email', 'email', 'promo@free-prizes.example')], { assignees: [] }),
    ...TRASHED.map(([n, cid, name]) => rec(0, n, cid, name, 'pre-engagement', 'open', [], { gone: true, trashed_at: day(1), assignees: [] }))
  );
  const deals = [
    ['Sunrise Bakery: website refresh', 'proposal sent', 'custom', 'Sunrise Bakery', 4800, 'Growth', 'Send proposal', -1],
    ['Harbor Fitness: lead follow-up system', 'discovery', 'custom', 'Harbor Fitness', 2400, 'Starter', 'Discovery call', 2],
    ['Cedar Lane Dental: monthly marketing', 'negotiation', 'custom', 'Cedar Lane Dental', 9600, 'Premium', 'Contract review', -3],
    ['Maple Street Realty: listings site', 'opportunity', 'open', 'Maple Street Realty', 3600, 'Growth', 'First meeting', -5],
    ['Orchid Studio: brand kit', 'opportunity', 'open', 'Orchid Studio', 1200, 'Starter', 'First meeting', -8],
    ['Northwind Logistics: client portal', 'discovery', 'custom', 'Northwind Logistics', 7200, 'Premium', 'Send questions', 1],
    ['Quarry Coffee: menu pages', 'closed / won', 'closed', 'Quarry Coffee', 1800, 'Starter', null, null],
    ['Northwind Logistics: tracking pages', 'closed / won', 'closed', 'Northwind Logistics', 1800, 'Growth', null, null]
  ].map(([name, status, type, co, amt, plan, next, when], n) => rec(1, n, n ? `smpl-deal-${n}` : SALE.deal, name, status, type, [
    f('Company/Account Name', 'short_text', co), f('Opportunity', 'currency', String(amt)), f('Plan', 'labels', [plan]),
    ...(next ? [f('Next Action', 'drop_down', next)] : []), ...(when === null ? [] : [f('Next Action Date', 'date', ms(when))]),
    ...(n ? [] : [f('Main Contact', 'list_relationship', [SALE.contact]), f('Associated Account', 'list_relationship', [SALE.account])]),
    // Its notebook from before MKC Core (lib/notebook-import.js).
    ...(n === 1 ? [f('Notebook Link', 'url', 'https://app.clickup.com/1/docs/sampl-1')] : [])
  ]));
  const contacts = [['Jamie Brooks', 'jamie@brightside.example.com', 'Client'], ['Elena Ortiz', 'dr.ortiz@cedarlane.example.com', 'Client'], ['Dana Whitfield', 'ops@northwind.example.com', 'Prospect'], ['Lee Kim', 'lee@maplestreet.example.com', 'Partner'], ['Ava Chen', 'hello@orchid.example.com', 'Prospect']]
    .map(([name, email, kind], n) => rec(2, n, n ? `smpl-cont-${n}` : SALE.contact, name, 'listed', 'open', [f('Primary Contact Email', 'email', email), f('Phone', 'phone', `+1 (678) 555-02${10 + n}`), f('Lead/Contact Type', 'labels', [kind]), f('Branch', 'labels', ['JTG'])]));
  const accounts = [['Sunrise Bakery', 'Food & drink', 'Active client'], ['Cedar Lane Dental', 'Health', 'Active client'], ['Harbor Fitness', 'Fitness', 'Prospect'], ['Northwind Logistics', 'Logistics', 'Prospect'], ['Quarry Coffee', 'Food & drink', 'Active client']]
    .map(([name, industry, state], n) => rec(3, n, n ? `smpl-acct-${n}` : SALE.account, name, 'listed', 'open', [f('Industry', 'drop_down', industry), f('Account Status', 'drop_down', state), f('Branch', 'labels', ['JTG']), ...(n ? [] : [f('Main Contact', 'list_relationship', [SALE.contact])])]));
  const tasks = [['Send the Sunrise proposal', 'in progress', 'custom', -1], ['Book a discovery call with Harbor Fitness', 'to do', 'open', 2], ['Check Cedar Lane’s contract edits', 'for review', 'custom', 0]]
    .map(([name, status, type, due], n) => rec(4, n, `smpl-task-${n}`, name, status, type, n ? [] : [f('Related Account', 'list_relationship', [SALE.account]), f('Related Deal', 'list_relationship', [SALE.deal])], { due_at: day(due) }));
  return [...leads, ...deals, ...contacts, ...accounts, ...tasks];
}
function salesActivity() {
  const lead = salesRecords()[0].id;
  const deal = salesRecords().find((r) => r.clickup_id === SALE.deal).id;
  const c = (n, task_id, body, author, at, log) => ({
    clickup_comment_id: `smpl-c${n}`, task_id, author_clickup_id: '1', author_name: author, author_email: null, body, posted_at: at,
    is_log: Boolean(log), log_what: log ? log[0] : null, log_who: log ? log[1] : null, log_ai: log ? Boolean(log[2]) : false, log_when: null
  });
  return [
    c(1, lead, '#call [2026-12-06] Talked through the booking page idea. Wants a quote by Friday. — Morgan Lee | 12/06/2026 | 10:12 AM\n\nResponse: Interested, send pricing', 'Morgan Lee', day(1)),
    c(2, lead, '[LOG] Status → initial contact made — Morgan Lee | 12/05/2026 | 3:40 PM', 'Morgan Lee', day(2), ['Status → initial contact made', 'Morgan Lee']),
    c(3, lead, '#email Sent the welcome email and the case study. — Morgan Lee | 12/04/2026 | 9:05 AM', 'Morgan Lee', day(3)),
    c(4, lead, '[LOG] Lead created from the website form — Nova (AI assistant) | 12/03/2026 | 8:00 AM', 'MKC Admin', day(4), ['Lead created from the website form', 'Nova', true]),
    c(5, deal, '#meeting Walked through the three page designs. — Morgan Lee | 12/05/2026 | 1:00 PM', 'Morgan Lee', day(2))
  ];
}
/** Project statements (sql/047): Northwind Logistics' fixed-price tracking pages, from its won deal, and some courtesy help. Invented. */
function statements() {
  const P = PEOPLE, co = CO.logistics;
  const id = (kind, n) => `7${kind}000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const base = (ago) => ({ created_by: P.manager.id, published_by: P.manager.id, created_at: day(ago), updated_at: day(ago), published_at: day(ago) });
  const project = (n, over) => ({ id: id(1, n), company_id: co, deal_id: null, name: '', intro: null, deal_type: 'lump_sum', started_on: null, closed_on: null, ...base(24), ...over });
  const item = (n, project_n, section, title, detail, ago, over = {}) => ({ id: id(2, n), project_id: id(1, project_n), company_id: co, section, title, detail, done_on: day(ago).slice(0, 10), billing: 'included', amount_cents: null, agreed_on: null, billed_on: null, paid_on: null, invoice_ref: null, invoice_url: null, status: 'published', portfolio_item_id: null, sort: n, submitted_at: null, submitted_by: null, ...base(ago), ...over });
  const charge = (n, kind, label, amount_cents, state, over = {}) => ({ id: id(3, n), project_id: id(1, 1), company_id: co, kind, label, note: null, month: null, amount_cents, agreed_on: day(24).slice(0, 10), due_on: null, state, billed_on: null, paid_on: null, invoice_ref: null, invoice_url: null, status: 'published', sort: n, ...base(24), ...over });
  const draft = { status: 'draft', published_at: null, published_by: null };
  return {
    'frontrow.statement_projects': [
      project(1, { deal_id: salesRecords().find((r) => r.clickup_id === 'smpl-deal-7').id, name: 'Tracking pages', intro: 'Pages where customers follow a shipment themselves, with a way for the office to post delays.', started_on: day(24).slice(0, 10) }),
      project(2, { name: 'Moving week help', deal_type: 'courtesy', closed_on: day(30).slice(0, 10), started_on: day(36).slice(0, 10), ...base(36) })
    ],
    'frontrow.statement_items': [
      item(1, 1, 'Planning', 'Kick-off and page plan', 'Agreed on the four pages and what each one needs', 23),
      item(2, 1, 'Design', 'Tracking page design', 'Laid out for phones first, with the delivery day on top', 17),
      item(3, 1, 'Design', 'Pickup request design', 'Sizes, times and addresses on one page', 14),
      item(4, 1, 'Website', 'Tracking page', 'Live on the site, with every stop and its time', 9),
      item(5, 1, 'Website', 'Pickup page with a request form', 'Requests go to the dispatch inbox with the date and size', 6),
      item(6, 1, 'Website', 'Search listing for each page', 'Titles and descriptions, so the pages show up in search', 5, { billing: 'courtesy', amount_cents: 12000 }),
      item(7, 1, 'Extras', 'Printable driver sheet', 'The day’s stops on one page', 3, { billing: 'agreed', amount_cents: 25000, agreed_on: day(7).slice(0, 10) }),
      item(8, 1, 'Training', 'How to post a delay', 'A two-minute recording for the office', 1),
      item(9, 1, 'Website', 'Delay notice on the home page', null, 0, draft),
      item(10, 2, 'Setup', 'Holiday hours on the map listing', null, 34, { billing: 'courtesy', amount_cents: 6000 }),
      item(11, 2, 'Setup', 'New warehouse sign-up sheet', null, 32, { billing: 'courtesy', amount_cents: 9000 })
    ],
    'frontrow.statement_charges': [
      charge(1, 'deposit', 'Deposit', 60000, 'paid', { due_on: day(22).slice(0, 10), billed_on: day(24).slice(0, 10), paid_on: day(21).slice(0, 10), invoice_ref: 'S-101' }),
      charge(2, 'milestone', 'Designs approved', 60000, 'billed', { due_on: day(-3).slice(0, 10), billed_on: day(12).slice(0, 10), invoice_ref: 'S-108' }),
      charge(3, 'final', 'Final payment', 60000, 'agreed', { note: 'When all four pages are live', due_on: day(-14).slice(0, 10) })
    ]
  };
}
/** Notebooks (sql/043): one on the bakery's deal, Bea's private one beside it, one on its contact, one on a task. Invented. */
function notebooks(task) {
  const P = PEOPLE;
  const id = (cid) => salesRecords().find((r) => r.clickup_id === cid).id;
  const book = (nid, kind, entry, extra = {}) => ({ id: nid, entry_kind: kind, entry_id: entry, title: '', main: true, private: false, owner_person_id: P.manager.id, template: kind === 'item' ? 'item' : 'pipeline', recorded_by: null, archived_at: null, created_at: day(12), updated_at: day(1), ...extra });
  const pg = (n, notebook_id, title, body = '', extra = {}) => ({ id: NB.page(n), notebook_id, parent_id: null, title, body, kind: 'page', state: null, pinned: false, sort: n, adds: null, blank: !body, hint: '', met_on: null, transcript: '', version: 3, created_by: P.manager.id, updated_by: body ? P.manager.id : null, recorded_by: null, archived_at: null, created_at: day(10), updated_at: day(n % 7 + 1), ...extra });
  const file = (n, name, sample, type = 'image/jpeg', size_bytes = 90000) => ({ id: NB.file(n), notebook_id: NB.deal, name, type, size_bytes, path: `notebooks/${NB.deal}/${NB.file(n)}-${sample}`, created_by: P.manager.id, uploaded_at: day(5), created_at: day(5) });
  return {
    'core.notebooks': [
      book(NB.deal, 'record', id(SALE.deal)), book(NB.bea, 'record', id(SALE.deal), { title: 'My Notes', main: false, private: true, owner_person_id: P.boss.id, template: '' }),
      // It began on a lead who is a contact now.
      book(NB.contact, 'record', id(SALE.contact), { template: 'leads' }), book(NB.task, 'item', task)
    ],
    'core.notebook_pages': [
      pg(1, NB.deal, 'Scope', '## Goal\n\nA new site that takes **pie orders online** before the November rush.\n\n## What’s Included\n\n- Home, Menu, Order and Contact pages\n- Photos of every pie\n  - Shot in the shop, morning light\n- Two rounds of changes\n\n## Steps\n\n- [x] Agree the pages\n- [x] Take the photos\n- [ ] Write the menu copy\n- [ ] Test an order on a phone\n\n| Part | Who | Price |\n| --- | --- | --- |\n| Design | Morgan | $1,800 |\n| Build | Avery | $2,400 |\n| Photos | Morgan | $600 |', { kind: 'plan', state: 'doing', pinned: true }),
      pg(2, NB.deal, 'Meetings & Workshops', '', { adds: 'meeting', hint: 'Meeting notes, kept as a reference for this record. Add one with +.' }),
      pg(3, NB.deal, 'Design walkthrough', '## Who Was There\n\nJamie, Morgan\n\n## What We Talked About\n\n- Jamie likes the second layout: the big pie photo first\n- Orders should close at 3 pm the day before pickup\n\n## Decisions\n\n- Layout B\n- Pickup only, no delivery yet\n\n## Next Steps\n\n- [x] Send the price list (Jamie, Monday)\n- [ ] Menu copy (Morgan, Friday)', { parent_id: NB.page(2), kind: 'meeting', met_on: day(2).slice(0, 10), transcript: 'Morgan: This is layout A, and this is B.\nJamie: B. The pie should be the first thing people see.\nMorgan: And orders?\nJamie: We need them by three the day before.' }),
      pg(4, NB.deal, 'First call', '## What We Talked About\n\n- The old site can’t take orders\n- They sell out every weekend in November', { parent_id: NB.page(2), kind: 'meeting', met_on: day(11).slice(0, 10) }),
      pg(5, NB.deal, 'Project Files', '', { adds: 'page', hint: 'Drafts and deliverables. Mark each page Idea, In Progress or Done.' }),
      pg(6, NB.deal, 'Photos and flyer', `The ones Jamie picked.\n\n![Cherry pie](file:${NB.file(1)})\n![Weekend flyer](file:${NB.file(2)})\n\n![Price list.pdf](file:${NB.file(3)})`, { parent_id: NB.page(5), kind: 'media', state: 'done' }),
      pg(7, NB.deal, 'Order form settings', 'What the order form checks before it sends.\n\n```js\nconst CLOSES = 15; // 3 pm the day before\nconst PICKUP_ONLY = true;\n```', { parent_id: NB.page(5), state: 'idea' }),
      pg(8, NB.bea, 'Things to ask Jamie', '- Who else decides?\n- Would she speak at the spring workshop?', { updated_by: P.boss.id, created_by: P.boss.id }),
      pg(9, NB.contact, 'Background', 'Met at the food fair. Runs the shop with her sister. Prefers a call before 10 am.', {}),
      pg(10, NB.task, 'What This Project Is', '## Goal\n\nOne page that shows what the campaign brought in, for the owner to read on a phone.', { kind: 'plan' }),
      pg(11, NB.task, 'Prompts', '', { adds: 'prompt', hint: 'Prompts used for this work, with their older versions.' }),
      pg(12, NB.task, 'Results summary', 'Write a one-page summary of a bakery’s spring campaign for its owner.\n\nPlain words, no jargon. Start with the number that matters most, then what we did, then what happens next.', { parent_id: NB.page(11), kind: 'prompt', updated_by: P.boss.id })
    ],
    'core.notebook_versions': [
      { id: '66000000-0000-4000-8000-000000000001', page_id: NB.page(12), title: 'Results summary', body: 'Write a summary of a bakery’s spring campaign.', saved_by: P.boss.id, by_name: '', saved_at: day(3) },
      { id: '66000000-0000-4000-8000-000000000002', page_id: NB.page(12), title: 'Results summary', body: 'Write a one-page summary of a bakery’s spring campaign for its owner. Plain words.', saved_by: P.manager.id, by_name: '', saved_at: day(2) }
    ],
    'core.notebook_files': [file(1, 'cherry-pie.jpg', 'bakery-pie.jpg'), file(2, 'weekend-flyer.jpg', 'bakery-flyer.jpg'), file(3, 'Price list.pdf', 'price-list.pdf', 'application/pdf', 182000)],
    'core.notebook_shown': [], 'core.notebook_templates': []
  };
}
function salesLinks() {
  const id = (cid) => salesRecords().find((r) => r.clickup_id === cid).id;
  return [
    { from_task_id: id(SALE.deal), to_clickup_id: SALE.contact, field_name: 'Main Contact' },
    { from_task_id: id(SALE.deal), to_clickup_id: SALE.account, field_name: 'Associated Account' },
    { from_task_id: id(SALE.account), to_clickup_id: SALE.contact, field_name: 'Main Contact' },
    { from_task_id: id('smpl-task-0'), to_clickup_id: SALE.account, field_name: 'Related Account' },
    { from_task_id: id('smpl-task-0'), to_clickup_id: SALE.deal, field_name: 'Related Deal' }
  ];
}

function workSeed() {
  const P = PEOPLE;
  const space = (id, slug, name, priv, sort) => ({ id, slug, name, team_id: null, private: priv, sort, archived: false, created_at: day(30) });
  const tasks = [
    { name: 'to do', type: 'open', color: '#87909e' }, { name: 'in progress', type: 'active', color: '#5f55ee' },
    { name: 'waiting', type: 'active', color: '#f76808' }, { name: 'in review', type: 'done', color: '#ee5e99' }, { name: 'done', type: 'closed', color: '#008844' }
  ];
  const content = [
    { name: 'idea', type: 'open', color: '#87909e' }, { name: 'copy in progress', type: 'active', color: '#5f55ee' },
    { name: 'design', type: 'active', color: '#ab4aba' }, { name: 'ready to post', type: 'done', color: '#ffc53d' }, { name: 'posted', type: 'closed', color: '#008844' }
  ];
  const proj = (id, space_id, name, kind, statuses, sort, fields = []) => ({ id, space_id, name, kind, statuses, description: '', fields, dashboard: null, clickup_list_id: null, sort, archived: false, created_by: P.boss.id, created_at: day(30) });
  const item = (n, project_id, title, status, type, extra = {}) => ({
    id: `32000000-0000-4000-8000-${String(n).padStart(12, '0')}`, project_id, parent_id: null, title, body: '', status, status_type: type, closed: type === 'closed',
    priority: null, due_at: null, due_has_time: false, start_at: null, tags: [], fields: {}, time_estimate_min: null, recurrence: null,
    sort: 100 - n, created_by: P.boss.id, completed_at: null, source: 'native', clickup_id: null, archived: false, created_at: day(10), updated_at: day(1), ...extra
  });
  const items = [
    item(1, WK.jtgTasks, 'Send the November results to Sunrise Bakery', 'in progress', 'active', { priority: 'high', due_at: day(-2), tags: ['client'], time_estimate_min: 60 }),
    item(2, WK.jtgTasks, 'Weekly pipeline review', 'to do', 'open', { due_at: day(-4), recurrence: 'weekly' }),
    item(3, WK.jtgTasks, 'Set up holiday hours on three client sites', 'waiting', 'active', { priority: 'normal', tags: ['websites'] }),
    item(4, WK.jtgTasks, 'Onboarding checklist for the new advisor', 'to do', 'open', { priority: 'urgent', due_at: day(1) }),
    item(5, WK.jtgTasks, 'Proposal page for Pinecrest HOA', 'in review', 'done', { priority: 'high' }),
    item(6, WK.jtgContent, 'Why small businesses lose leads after 5 PM', 'copy in progress', 'active', { tags: ['blog'] }),
    item(7, WK.jtgContent, 'Client story: a bakery that doubled bookings', 'idea', 'open'),
    item(8, WK.saTasks, 'Plan the first-quarter hiring', 'to do', 'open', { priority: 'high' }),
    // My Work's sample day, dated from the real today: one due today, a heavy Monday, two with no date, an idea.
    item(9, WK.jtgTasks, 'Call Harbor Bakery about the menu photos', 'to do', 'open', { due_at: rel(0) }),
    item(10, WK.jtgTasks, 'Draft the January newsletter', 'to do', 'open', { priority: 'high', due_at: rel(nextMon()) }),
    item(11, WK.jtgTasks, 'Renew the domain for Sunrise Yoga', 'to do', 'open', { due_at: rel(nextMon()) }),
    item(12, WK.saTasks, 'Review the new advisor’s first week', 'to do', 'open', { due_at: rel(nextMon()) }),
    item(13, WK.jtgTasks, 'Update the pricing page', 'in progress', 'active', { due_at: rel(nextMon()) }),
    item(14, WK.saTasks, 'Book a venue for the team day', 'to do', 'open', { priority: 'urgent', due_at: rel(nextMon()) }),
    item(15, WK.saTasks, 'Tidy the shared drive', 'to do', 'open'),
    item(16, WK.jtgTasks, 'Fix the booking confirmation emails', 'to do', 'open', { priority: 'high' }),
    item(17, WK.jtgIdeas, 'A short video series for new clients', 'idea', 'open'),
    item(18, WK.saTasks, 'Send the December invoices', 'to do', 'open', { due_at: rel(2), recurrence: 'monthly' }),
    // Brought in from ClickUp (invented): they keep their ClickUp ids.
    item(19, WK.studioList, 'Choose the launch date', 'in progress', 'active', { source: 'clickup', clickup_id: 'smplcu1', priority: 'high', due_at: rel(5) }),
    item(20, WK.studioList, 'Draft the announcement', 'to do', 'open', { source: 'clickup', clickup_id: 'smplcu2' }),
    item(21, WK.studioList, 'Book the photographer', 'to do', 'open', { source: 'clickup', clickup_id: 'smplcu3', due_at: rel(9) })
  ];
  // A project with a dashboard (sql/052): invented assistants, in every state it can show.
  const helper = (n, title, status, type, extra = {}) => items.push({ ...item(100 + n, WK.dash, title, status, type, extra), sort: n });
  helper(1, 'Nova: answers the front desk’s questions', 'live', 'closed', { completed_at: ago(30) });
  helper(2, 'Milo: writes up each meeting', 'live', 'closed', { completed_at: ago(2900) });
  helper(3, 'Wren: sorts the morning mail', 'tried', 'closed', { completed_at: ago(50) });
  helper(4, 'Kit: drafts the weekly flyer', 'tried', 'closed', { completed_at: ago(1500) });
  helper(5, 'Remy: writes the monthly client report', 'waits on MK', 'active', { due_at: rel(1) });
  helper(6, 'Scout: finds new leads', 'waits on MK', 'active');
  helper(7, 'Penny: watches the bills', 'built', 'active', { due_at: rel(2) });
  helper(8, 'Ivy: plans the week’s posts', 'built', 'active');
  helper(9, 'Otto: books the appointments', 'built', 'active');
  helper(10, 'Tess: checks every site each night', 'planned', 'open', { due_at: rel(4) });
  helper(11, 'Gus: orders the supplies', 'planned', 'open');
  helper(12, 'June: thanks new clients', 'planned', 'open');
  // Big Projects: a second one, whose milestones count labels, and one an assistant suggests (sql/060). Invented.
  const site = (n, title, label, status, type, extra = {}) => items.push({ ...item(200 + n, WK.sites, title, status, type, { tags: [label], ...extra }), sort: n });
  ['Sunrise Bakery', 'Harbor Bakery', 'Sunrise Yoga'].forEach((t, n) => site(n + 1, `New site for ${t}`, 'wave-1', 'done', 'closed', { completed_at: rel(-16 + n) }));
  site(4, 'New site for Pinecrest HOA', 'wave-2', 'done', 'closed', { completed_at: rel(-4) });
  site(5, 'New site for Harbor Fitness', 'wave-2', 'done', 'closed', { completed_at: rel(-1) });
  site(6, 'New site for Mill Street Dental', 'wave-2', 'in progress', 'active', { due_at: rel(6) });
  site(7, 'New site for Oak Lane Realty', 'wave-2', 'to do', 'open', { due_at: rel(12) });
  site(8, 'Pick the photos for Oak Lane Realty', 'wave-2', 'to do', 'open', { tags: ['wave-2', 'waiting-on-mk'], due_at: rel(3) });
  items.push(item(220, WK.saTasks, 'Big project? Spring open house', 'to do', 'open', { tags: ['big-project-idea'], recorded_by: 'juno', came_from: 'big-project', came_ref: 'open-house', fields: { big: { name: 'Spring open house', goal: 'Fifty local owners walk in, and ten ask for a proposal.', weeks: 5, tasks: 8, waiting: 'The venue' } } }));
  const dashItem = (n) => items.find((i) => i.id === `32000000-0000-4000-8000-${String(100 + n).padStart(12, '0')}`).id;
  // A task written the way the assistants are asked to: formatted, with pictures (invented; tools/harness/samples/).
  const WF = (n) => `39000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  items[4].body = `**Needs from you:** pick a cover and tick what’s settled.

![Cover A: the flyer](file:${WF(1)})
![Cover B: the photo](file:${WF(2)})

## What it’s for
A one-page proposal Pinecrest’s board can read on a phone before the **January 14** vote.

- Three prices, plainest first
- What the first 90 days look like
  - Week 1: new site live
  - Week 4: first report

## Still to do
- [x] Draft the three prices
- [ ] Confirm the start date with the board
- [ ] Swap in the new photos

---

| Part | Who | Link |
|---|---|---|
| Design | Avery | https://www.canva.com/design/sample |
| Budget | Bea | https://docs.google.com/spreadsheets/d/sample |

> “Keep it to one page.” Their board chair, on the last call.`;
  const workFiles = [[1, 'Cover A', 'bakery-flyer'], [2, 'Cover B', 'bakery-pie']].map(([n, name, file]) => ({
    id: WF(n), item_id: items[4].id, name, type: 'image/jpeg', size_bytes: 90000, path: `items/${items[4].id}/${WF(n)}-${file}.jpg`,
    created_by: P.am.id, recorded_by: null, code_hash: null, code_expires: null, uploaded_at: day(1), created_at: day(1)
  }));
  // What the assistants write on tasks (invented): two questions, one passed on and answered, and the log with its repeated reminders.
  items[4].fields = { ...(items[4].fields || {}), office_bot: 'design' };
  items[1].tags = [...(items[1].tags || []), 'waiting-on-mk'];
  items[1].fields = { ...(items[1].fields || {}), office_bot: 'design' };
  const CM = (n) => `3a000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const note = (n, item, bot, at, body, extra = {}) => ({ id: CM(n), item_id: items[item].id, author_person_id: null, author_name: `${bot.toUpperCase()} (AI assistant)`, body, is_log: false, created_at: at, kind: null, bot: null, headline: null, bullets: null, about: null,
    deadline: null, state: null, parent_id: null, answer: null, answered_by: null, answered_at: null, answer_source: null, acted_at: null, options: null, ask_person_id: null, ask_name: null, ...extra });
  const asks = (n, item, bot, at, headline, extra = {}) => note(n, item, bot, at, headline, { kind: 'question', bot, headline, bullets: [], state: 'open', ...extra });
  const workComments = [
    note(1, 4, 'design', day(6), 'Dec 15, 11:40: drafted two covers and the one-page layout. Both fit a phone without zooming. Prices are in the budget sheet. Next: Avery confirms the start date with the board.'),
    note(2, 4, 'helper', day(5), 'HELPER chase: waiting since Tue 10:54 am, owner Bea. Next step: pick a cover so the page can be finished. Nothing was sent.'),
    note(3, 4, 'helper', day(4), 'HELPER chase, 3:27 pm: still waiting, about 15 hours left. No reply from Kit since Tuesday. Next step: pick a cover so the page can be finished. Nothing was sent.'),
    { ...note(4, 4, 'x', day(3), 'The board likes the shorter version. Let’s keep it to one page.'), author_person_id: P.am.id, author_name: 'Avery Stone' },
    note(5, 4, 'helper', day(2), 'HELPER chase, midday: waiting since Tue 10:54 am (about 77 hours), owner Bea. Now 5 hours past its deadline; no reply from Kit. Next step: pick a cover so the page can be finished; if the date has moved, tell Kit. Nothing was sent.'),
    asks(6, 4, 'design', day(3), 'Which cover should we use?', { options: ['Cover A: the flyer', 'Cover B: the photo', 'Show me another'], bullets: ['Both are ready to print', 'The board votes January 14'], deadline: rel(1) }),
    asks(7, 4, 'helper', day(1), 'DECISION 1 of 1 · Pinecrest: send the board a reminder on January 7. A yes means I draft it for you to send.', { kind: 'approval' }),
    note(8, 1, 'design', day(2), 'Three layouts are drafted. Waiting on MK for: the headline, which photo to use, and where it will run.'),
    asks(9, 0, 'x', day(2), 'What size is the front window?', { author_person_id: P.boss.id, author_name: P.boss.full_name || 'Bea', bot: null, ask_name: 'Rosa Diaz' }),
    asks(10, 4, 'design', day(5), 'Is $1,200 the right starting price?', { kind: 'approval', state: 'approved', answer: 'Approved', answered_by: 'MK', answered_at: day(4), answer_source: 'duet', acted_at: day(4) }),
    { ...asks(12, 0, 'helper', ago(90), 'Which three clients should the first reports be for?', { bullets: ['The reports are drafted for a sample client'], deadline: rel(1) }), item_id: dashItem(5) },
    { ...note(11, 0, 'x', day(1), 'What size is the front window?\n\n48 by 60 inches. It faces the parking lot.'), author_name: 'Rosa Diaz (by private link)' }
  ];
  const askLinks = [{ id: '3b000000-0000-4000-8000-000000000001', comment_id: CM(9), to_name: 'Rosa Diaz', question: 'What size is your front window?', details: 'We’re printing the holiday poster this week.', options: [], from_name: 'Bea', token_hash: 'x', created_by: P.boss.id, created_at: day(2), expires_at: rel(12), opened_at: day(1), replied_at: day(1), reply: '48 by 60 inches. It faces the parking lot.', revoked_at: null }];
  const assign = [[1, 'manager'], [2, 'manager'], [3, 'am'], [4, 'manager'], [4, 'boss'], [5, 'am'], [6, 'manager'], [8, 'boss'],
    [1, 'boss'], [9, 'boss'], [10, 'boss'], [11, 'boss'], [12, 'boss'], [13, 'boss'], [14, 'boss'], [15, 'boss'], [16, 'boss'], [17, 'boss'], [18, 'boss']];
  return {
    'core.work_spaces': [space(WK.sa, 'super-admin', 'Super Admin', true, 0), space(WK.jtg, 'jtg', 'JTG', false, 2), space(WK.uny, 'unywebs', 'Unywebs', false, 3),
      { ...space(WK.studio, 'studio-projects', 'Studio Projects', true, 4), members_only: true, clickup_space_id: '90000001' }],
    // The names tools use for a space (sql/033).
    'core.hub_places': [{ key: 'personal', label: 'Personal', space_id: WK.studio }, { key: 'mkc', label: 'MKC', space_id: WK.sa }, { key: 'jtg', label: 'JTG', space_id: WK.jtg }],
    // Who is on the members-only space: Bea, Avery and the assistant Juno. Morgan (a manager) and other super admins are not.
    'core.work_space_members': [P.boss.id, P.am.id, '61000000-0000-4000-8000-0000000000a1'].map((person_id) => ({ space_id: WK.studio, person_id, added_by: P.boss.id, added_at: day(2) })),
    'core.space_imports': [{
      id: WK.studioImport, clickup_space_id: '90000001', name: 'Studio Projects', space_id: WK.studio, members_only: true, member_ids: [P.boss.id, P.am.id], keep_fresh: true,
      status: 'done', phase: 'comments', cursor: { lists: [{ id: '80000001', folder: WK.studioFolder }], li: 1 }, counts: { folders: 1, lists: 1, items: 3, subitems: 1, comments: 6, checklist: 4, members: 3, assignees_unmatched: 2 },
      error: null, runs: 2, lease_until: null, started_by: P.boss.id, started_at: day(2), finished_at: day(2), created_at: day(2), updated_at: day(2)
    }],
    'core.space_import_items': [],
    'core.work_projects': [
      { ...proj(WK.jtgTasks, WK.jtg, 'Admin Tasks & Projects', 'tasks', tasks, 0, [{ key: 'client_budget', name: 'Client budget', type: 'money' }]), folder_id: WK.jtgFolder },
      proj(WK.jtgContent, WK.jtg, 'Content Strategy', 'content', content, 1),
      proj(WK.saTasks, WK.sa, 'Projects & Tasks', 'tasks', tasks, 0),
      { ...proj(WK.jtgIdeas, WK.jtg, 'Lightbulb', 'ideas', [{ name: 'idea', type: 'open', color: '#87909e' }, { name: 'parked', type: 'closed', color: '#a18072' }], 6) },
      // Archived, to show JTG › Archived. Invented.
      { ...proj('31000000-0000-4000-8000-000000000009', WK.jtg, 'Holiday campaign 2025', 'tasks', tasks, 5), archived: true, updated_at: day(3) },
      { ...proj(WK.studioList, WK.studio, 'Spring launch', 'tasks', tasks, 0), folder_id: WK.studioFolder, clickup_list_id: '80000001' },
      { ...proj(WK.sites, WK.jtg, 'Client site refresh', 'tasks', tasks, 2), dashboard: {
        on: true, big: true, goal: 'Every client’s site is new, fast and easy to read on a phone.', starts_on: rel(-30).slice(0, 10), ends_on: rel(90).slice(0, 10), dates_draft: true, metrics: [],
        milestones: [
          { id: 's1', title: 'First three sites are live', due_on: rel(-12).slice(0, 10), counts: { label: 'wave-1' } },
          { id: 's2', title: 'The next five are live', due_on: rel(20).slice(0, 10), counts: { label: 'wave-2' } },
          { id: 's3', title: 'Every client had a walk-through', due_on: rel(55).slice(0, 10) },
          { id: 's4', title: 'The old servers are off', due_on: rel(88).slice(0, 10) }
        ] } },
      { ...proj(WK.dash, WK.sa, 'Digital helpers 1.0', 'tasks', [
        { name: 'planned', type: 'open', color: '#87909e' }, { name: 'built', type: 'active', color: '#3e63dd' }, { name: 'waits on MK', type: 'active', color: '#f76808' },
        { name: 'tried', type: 'closed', color: '#12a594' }, { name: 'live', type: 'closed', color: '#008844' }], 1), dashboard: {
        on: true, goal: 'Twelve assistants doing one job each, tried by a person before they count.', ends_on: rel(62).slice(0, 10), big: true, title: 'The digital helpers', starts_on: rel(-40).slice(0, 10),
        milestones: [
          { id: 's1', title: 'Every helper has one clear job', due_on: rel(-18).slice(0, 10), done_on: rel(-20).slice(0, 10) },
          { id: 's2', title: 'All twelve tried by a person', due_on: rel(12).slice(0, 10), counts: { list: WK.dash } },
          { id: 's3', title: 'All twelve live and on schedule', due_on: rel(62).slice(0, 10), counts: { list: WK.dash, status: 'live' } }
        ], metrics: [
          { id: 'm1', label: 'Built', source: 'status', statuses: ['built', 'waits on mk', 'tried', 'live'], target: 12 },
          { id: 'm2', label: 'Tried', source: 'status', statuses: ['tried', 'live'], target: 12 },
          { id: 'm3', label: 'Runs in the last day', source: 'runs_day' },
          { id: 'm4', label: 'Failed runs', source: 'failed_day' },
          { id: 'm5', label: 'Waits on you', source: 'waiting' },
          { id: 'm6', label: 'Hours saved a week', source: 'typed', value: 6.5, unit: 'h', as_of: rel(-1).slice(0, 10) }
        ] } }
    ],
    'core.work_items': items, 'core.work_files': workFiles, ...notebooks(items[0].id),
    // Folders (sql/014): JTG keeps its client lists in one.
    'core.work_folders': [{ id: WK.jtgFolder, space_id: WK.jtg, name: 'Client work', sort: 0, archived: false, created_by: P.boss.id, created_at: day(20), updated_at: day(20) },
      { id: WK.studioFolder, space_id: WK.studio, name: 'Launches', sort: 0, archived: false, created_by: P.boss.id, created_at: day(2), updated_at: day(2), clickup_folder_id: '70000001' }],
    // Bea's lineup for today.
    'core.work_lineup': [items[8], items[0], items[13]].map((i, n) => ({ person_id: P.boss.id, day: TODAY, ref_id: i.id, source: 'work', sort: n, added_at: rel(0) })),
    'core.work_assignees': assign.map(([n, who]) => ({ item_id: items[n - 1].id, person_id: P[who].id })),
    'core.work_checklist': [
      { id: '33000000-0000-4000-8000-000000000001', item_id: items[0].id, body: 'Pull the booking numbers', done: true, done_by: P.manager.id, done_at: day(1), sort: 1, created_at: day(2) },
      { id: '33000000-0000-4000-8000-000000000002', item_id: items[0].id, body: 'Write the summary', done: false, done_by: null, done_at: null, sort: 2, created_at: day(2) }
    ],
    'core.work_time_entries': [
      { id: '34000000-0000-4000-8000-000000000001', item_id: items[0].id, person_id: P.manager.id, minutes: 35, note: 'Numbers and charts', worked_on: day(1).slice(0, 10), created_at: day(1) }
    ],
    'core.work_watchers': [], 'core.work_comments': workComments, 'core.ask_links': askLinks,
    // How the helpers' runs went (sql/052 core.project_report).
    'core.agent_activity': ['ok', 'ok', 'ok', 'failed', 'ok', 'ok', 'ok'].map((status, n) => ({ id: n + 1, agent_id: '61000000-0000-4000-8000-000000000001', at: ago(60 + n * 120), kind: 'run', status, summary: 'Sample run', task_clickup_id: null, client: null, chat_url: null, file_id: null, detail: { project: WK.dash } })),
    'core.work_links': [{ id: '35000000-0000-4000-8000-000000000002', item_id: dashItem(9), core_task_id: null, company_id: null, other_item_id: dashItem(10), relation: 'blocked_by', created_by: P.boss.id, created_at: day(1) },
      { id: '35000000-0000-4000-8000-000000000001', item_id: items[0].id, core_task_id: salesRecords().find((r) => r.clickup_id === SALE.deal).id, company_id: null, other_item_id: null, relation: 'about', created_by: P.manager.id, created_at: day(1) }]
  };
}

/** Team Chat (sql/051): invented rooms and talk. Nobody has the switch to start with, so the button
 *  shows only in the chat's own pictures (guide/make.js). */
export const CHAT = { team: '66000000-0000-4000-8000-000000000001', desk: '66000000-0000-4000-8000-000000000002' };
export function chatSample() {
  const P = PEOPLE, juno = '61000000-0000-4000-8000-0000000000a1';
  const at = (mins) => new Date(Date.now() - mins * 60000).toISOString();
  const room = (id, name, topic, shared = false) => ({ id, kind: 'room', name, topic, shared, dm_key: null, created_at: at(9000), archived_at: null });
  const inIt = (room_id, ids) => ids.map((person_id) => ({ room_id, person_id, from_id: 0, read_id: 0, notified_at: null }));
  const say = (id, room_id, author_id, mins, body, more = {}) => ({ id: 109 - id, room_id, author_id, via: 'app', body, long_title: '', long_text: '', reply_to: null, item_id: null, client_ref: null, created_at: at(mins), edited_at: null, removed_at: null, changed_at: at(mins), ...more });
  return {
    'core.chat_rooms': [room(CHAT.team, 'Team', 'Everyone on the team'), room(CHAT.desk, 'Digital Team', 'The assistants', true)],
    'core.chat_members': [...inIt(CHAT.team, [P.boss.id, P.manager.id, P.am.id]), ...inIt(CHAT.desk, [P.boss.id, juno]).map((m) => (m.person_id === juno ? { ...m, read_at: at(26) } : m))],
    // Reactions and who's here (sql/057). Avery's chat is open and stays open; Morgan has MKC Core open.
    'core.chat_reactions': [[101, P.am.id, '👀'], [102, P.manager.id, '👍'], [103, P.manager.id, '👍'], [103, P.am.id, '👍'], [103, P.am.id, '🎉']].map(([message_id, person_id, emoji]) => ({ message_id, person_id, emoji })),
    'core.chat_presence': [{ person_id: P.am.id, chat_at: at(-600), core_at: at(-600) }, { person_id: P.manager.id, chat_at: null, core_at: at(-600) }],
    'core.chat_messages': [
      say(8, CHAT.team, P.manager.id, 64, 'Morning! The spring menu photos are in. Can someone look before they go to the client?'),
      say(7, CHAT.team, P.am.id, 58, 'I’ll take them. @Bea Boss, do you want the wide shots too?'),
      say(6, CHAT.team, P.boss.id, 41, 'Yes please, both. I’ll look after lunch.', { reply_to: 102 }),
      say(5, CHAT.team, P.manager.id, 12, 'The booking page needs a new time zone line. Not urgent.'),
      say(4, CHAT.desk, P.boss.id, 30, '@Juno, how did the weekly check go?'),
      say(3, CHAT.desk, juno, 26, 'All clear. The full list is below.', { long_title: 'Weekly check, all sites', long_text: 'Sample report text.\n'.repeat(60) })
    ],
    'core.chat_mentions': [{ message_id: 102, person_id: P.boss.id }, { message_id: 105, person_id: juno }]
  };
}

export const SR = { site: '6a000000-0000-4000-8000-000000000001', visit: '6b000000-0000-4000-8000-000000000001', plants: '6b000000-0000-4000-8000-000000000002', q: (n) => `6c000000-0000-4000-8000-${String(n).padStart(12, '0')}`, file: (n) => `6d000000-0000-4000-8000-${String(n).padStart(12, '0')}` };
/** Site requests (sql/062) for the demo client, so nothing here looks like a real one: an invented garden shop's site, two pages and five requests. */
export function siteSamples(db, demo) {
  const co = demo.company.id, who = demo.contact.id, ago2 = (h) => new Date(Date.now() - h * 36e5).toISOString();
  Object.assign(db['frontrow.companies'].find((c) => c.id === co), { requests_on: true, billed: false, small_per_month: 4, max_open: 3, request_bot: 'helper', trust_step: 1, primary_owner_person_id: PEOPLE.am.id });
  db['frontrow.sites'].push({ id: SR.site, company_id: co, name: 'Sample Garden Shop', url: 'https://garden-shop.example.com', repo: 'sample-owner/garden-shop', folder: 'site', active: true, sort: 0 });
  const page = (id, title, path, more = {}) => ({ id, site_id: SR.site, title, path, safe: 'Words, hours and pictures', ask_first: 'Prices', always_ask: false, shot_path: 'pages/x/00000000-0000-4000-8000-000000000001-site-before.jpg', shot_at: ago2(300), active: true, sort: 0, ...more });
  db['frontrow.site_pages'].push(page(SR.visit, 'Visit', '/visit'), page(SR.plants, 'Plants', '/plants', { always_ask: true, safe: 'Pictures', ask_first: 'Prices and what’s in stock', shot_path: null, shot_at: null }));
  const V = (c, start = '') => (start + c.repeat(40)).slice(0, 40), none = { need_by: null, urgent: false, size: 'unsorted', ask_first: [], readback: '', question: '', choices: [], answer: '', readback_by: null, readback_at: null, confirmed_at: null, confirmed_by: null, start_ok_at: null, start_ok_by: null, preview_ref: null, checked_ref: null, checked_at: null, checked_by: null, approved_ref: null, approved_at: null, approved_by: null, release_ok_ref: null, release_ok_at: null, release_ok_by: null, live_ref: null, live_at: null, undone_at: null, closed_at: null, closed_why: null, work_item_id: null, title: '', instead: '' };
  let ev = 0;
  const add = (n, h, more, events, files = []) => {
    db['frontrow.requests'].push({ id: SR.q(n), company_id: co, contact_id: who, number: n, site_id: SR.site, page_id: SR.visit, status: 'received', waiting_on: 'team', created_at: ago2(h), updated_at: ago2(h - 1), ...none, ...more });
    for (const [kind, by, at, body = '', x = {}] of [['sent', 'c', h], ...events]) db['frontrow.request_events'].push({ id: ++ev, request_id: SR.q(n), kind, from_status: null, to_status: null, body, contact_id: by === 'c' ? who : null, person_id: by === 'am' ? PEOPLE.am.id : by === 'boss' ? PEOPLE.boss.id : by === 'mgr' ? PEOPLE.manager.id : null, bot: by === 'bot' ? 'helper' : null, client_sees: by === 'c', at: ago2(at), ...x });
    for (const [k, at, name, x = {}] of files) db['frontrow.files'].push({ id: SR.file(n * 10 + ({ before: 1, after: 2, board: 3 })[k]), company_id: co, request_id: SR.q(n), kind: k, category: 'request', storage_path: `companies/x/00000000-0000-4000-8000-000000000001-${name}`, name, type: k === 'board' ? 'text/html' : 'image/jpeg', state: 'ready', size_bytes: 9e4, marks: [], removed_at: null, created_at: ago2(at), ...x });
  };
  const hours = 'On the Visit page, Saturday changes from “10 to 4” to “7 to 2”. The other days stay as they are.';
  add(4, 5, { urgent: true, title: 'Directions button opens the wrong map', body: 'The directions button takes people to the old shop!! Someone just called us from there.', instead: 'It should open 10 Sample Street.', size: 'our_fix', readback: 'The “Get directions” button on the Visit page opens a map of 10 Sample Street instead of the old address. Nothing else on the page changes.', readback_by: 'helper', waiting_on: 'mk' },
    [['readback', 'bot', 4, 'The “Get directions” button on the Visit page opens a map of 10 Sample Street instead of the old address. Nothing else on the page changes.']],
    [['board', 5, 'site-before.jpg', { type: 'image/jpeg', name: 'Marked-up page', marks: [{ k: 'circle', x: 0.5, y: 0.6, X: 0.8, Y: 0.7 }, { k: 'note', x: 0.6, y: 0.65, text: 'This one goes to the old shop' }] }]]);
  add(2, 74, { title: 'A page for our spring workshops', page_id: SR.plants, body: 'We’re starting Saturday workshops in March. Can people see the dates and sign up on the website?', instead: 'A list of six dates with a sign-up button.', size: 'new_work', readback: 'A new page, Workshops, linked from the menu. It lists six Saturday dates in March and April, with a Sign Up button that opens your booking form. Prices aren’t shown.', question: 'Should people pay when they sign up?', choices: ['Yes', 'No, at the shop'], answer: 'No, at the shop', status: 'confirmed', waiting_on: 'mk', readback_at: ago2(50), confirmed_at: ago2(28), confirmed_by: who },
    [['readback', 'boss', 50, 'A new page, Workshops, linked from the menu.', { client_sees: true }], ['confirmed', 'c', 28, 'A new page, Workshops, linked from the menu.']]);
  add(1, 120, { title: 'Saturday hours on the Visit page', body: 'Our Saturday hours are changing, please update.', instead: '7 to 2', size: 'small', readback: hours, status: 'ready', waiting_on: 'mk', readback_at: ago2(110), confirmed_at: ago2(98), confirmed_by: who, preview_ref: V('4', '4f1c9d2'), checked_ref: V('4', '4f1c9d2'), checked_at: ago2(30), checked_by: PEOPLE.manager.email, approved_ref: V('4', '4f1c9d2'), approved_at: ago2(6), approved_by: who },
    [['readback', 'boss', 110, hours, { client_sees: true }], ['confirmed', 'c', 98, hours], ['status', 'am', 60, '', { from_status: 'confirmed', to_status: 'in_progress', client_sees: true }], ['preview', 'am', 40, V('4', '4f1c9d2')], ['checked', 'mgr', 30, V('4', '4f1c9d2')], ['status', 'mgr', 30, '', { from_status: 'in_progress', to_status: 'ready', client_sees: true }], ['message', 'c', 7, 'Looks right. Can it be up before this Saturday?'], ['approved', 'c', 6, V('4', '4f1c9d2')]],
    [['before', 39, 'site-before.jpg'], ['after', 38, 'site-after.jpg']]);
  add(3, 46, { title: 'New photo at the top of the Visit page', body: 'Can we use the picture of the greenhouse instead?', size: 'small', readback: 'The picture at the top of the Visit page changes to the greenhouse photo you sent. The words stay the same.', status: 'in_progress', readback_at: ago2(44), confirmed_at: ago2(40), confirmed_by: who, preview_ref: V('8', '8be03a5') },
    [['readback', 'boss', 44, 'The picture at the top of the Visit page changes.', { client_sees: true }], ['confirmed', 'c', 40, 'The picture at the top of the Visit page changes.'], ['preview', 'am', 20, V('8', '8be03a5')]], [['before', 21, 'site-before.jpg']]);
  add(5, 400, { title: 'Fix the phone number in the footer', body: 'The footer still has our old number.', size: 'small', readback: 'The phone number at the bottom of every page changes to (404) 555-0144.', status: 'live', waiting_on: null, readback_at: ago2(390), confirmed_at: ago2(380), confirmed_by: who, preview_ref: V('c'), checked_ref: V('c'), checked_at: ago2(360), checked_by: PEOPLE.manager.email, approved_ref: V('c'), approved_at: ago2(350), approved_by: who, release_ok_ref: V('c'), release_ok_at: ago2(345), release_ok_by: PEOPLE.boss.id, live_ref: V('c'), live_at: ago2(340) },
    [['readback', 'boss', 390, 'The phone number changes.', { client_sees: true }], ['confirmed', 'c', 380, 'The phone number changes.'], ['live', 'mgr', 340, V('c'), { client_sees: true }]]);
}
