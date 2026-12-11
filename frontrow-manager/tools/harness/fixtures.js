/* Invented sample data for the tour pictures. Every name, company and
 * address here is made up; never put real records in this file. Emails use
 * example.com, which can't receive mail. */

const day = (n) => new Date(Date.UTC(2026, 11, 7) - n * 86400000).toISOString();

export const PEOPLE = {
  boss: { id: '10000000-0000-4000-8000-000000000001', email: 'bea.boss@example.com', full_name: 'Bea Boss', role: 'super_admin' },
  manager: { id: '10000000-0000-4000-8000-000000000002', email: 'morgan.lee@example.com', full_name: 'Morgan Lee', role: 'manager' },
  am: { id: '10000000-0000-4000-8000-000000000003', email: 'avery.stone@example.com', full_name: 'Avery Stone', role: 'account_manager' },
  advisor: { id: '10000000-0000-4000-8000-000000000004', email: 'sam.rivera@example.com', full_name: 'Sam Rivera', role: 'supervisor' }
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
  jtgTasks: '31000000-0000-4000-8000-000000000001', jtgContent: '31000000-0000-4000-8000-000000000002', saTasks: '31000000-0000-4000-8000-000000000003'
};
export const UP = {
  results: '50000000-0000-4000-8000-000000000001', task: '50000000-0000-4000-8000-000000000002',
  draft: '50000000-0000-4000-8000-000000000004', review: '50000000-0000-4000-8000-000000000006'
};

const company = (id, name, org, branch, status = 'active', extra = {}) => ({
  id, name, organization_id: org, branch_id: branch, active: status === 'active', branding: {}, source: 'clickup',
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
    'core.people': Object.values(P).map(({ role, ...p }) => ({ ...p, active: true })),
    'core.tool_access': Object.values(P).filter((p) => p.role !== 'super_admin').map((p) => ({ person_id: p.id, tool: 'frontrow', role: p.role })),
    'core.sessions': Object.entries(P).map(([k, p]) => ({ token_hash: null, _raw: `${k}-token`, email: p.email, person_id: p.id, expires_at: '2099-01-01T00:00:00Z' })),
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
    'frontrow.contacts': K,
    'frontrow.contact_companies': [
      [0, CO.bakery, 'owner'], [1, CO.bakery, 'member'], [2, CO.dental, 'owner'], [3, CO.fitness, 'owner'],
      [4, CO.logistics, 'owner'], [5, CO.realty, 'owner'], [6, CO.studio, 'owner'], [7, CO.coffee, 'owner']
    ].map(([i, company_id, role]) => ({ contact_id: K[i].id, company_id, role, source: 'clickup' })),
    'frontrow.accounts': [
      { contact_id: K[0].id, status: 'active', password_hash: 'scrypt$x', activated_at: day(20), last_sign_in_at: day(1), failed_attempts: 0 },
      { contact_id: K[2].id, status: 'active', password_hash: null, activated_at: day(9), last_sign_in_at: day(3), failed_attempts: 0 },
      { contact_id: K[4].id, status: 'active', password_hash: 'scrypt$x', activated_at: day(14), last_sign_in_at: day(6), failed_attempts: 0 }
    ],
    'frontrow.staff_company_assignments': [
      { person_id: P.am.id, company_id: CO.bakery, is_primary: true }, { person_id: P.am.id, company_id: CO.dental, is_primary: true },
      { person_id: P.advisor.id, company_id: CO.bakery, is_primary: false }, { person_id: P.manager.id, company_id: CO.logistics, is_primary: true }
    ],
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
    'core.lists': CORE_LISTS.map(([id, name, kind, code], i) => ({ id, clickup_list_id: `90000000${i}`, name, kind, staff_code: code || null, statuses: [], active: true, synced_at: day(0) })),
    'core.tasks': CORE_LISTS.flatMap(([listId], i) => Array.from({ length: [12, 5, 9, 7, 14, 1, 6, 4, 3, 2][i] || 1 }, (_, n) => ({ id: `ce000000-0000-4000-8${String(i).padStart(3, '0')}-${String(n).padStart(12, '0')}`, clickup_id: `smp${i}x${n}`, list_id: listId, name: `Sample task ${n + 1}`, gone: false }))),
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
  const proj = (id, space_id, name, kind, statuses, sort, fields = []) => ({ id, space_id, name, kind, statuses, description: '', fields, clickup_list_id: null, sort, archived: false, created_by: P.boss.id, created_at: day(30) });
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
    item(8, WK.saTasks, 'Plan the first-quarter hiring', 'to do', 'open', { priority: 'high' })
  ];
  const assign = [[1, 'manager'], [2, 'manager'], [3, 'am'], [4, 'manager'], [4, 'boss'], [5, 'am'], [6, 'manager'], [8, 'boss']];
  return {
    'core.work_spaces': [space(WK.sa, 'super-admin', 'Super Admin', true, 0), space(WK.jtg, 'jtg', 'JTG', false, 2), space(WK.uny, 'unywebs', 'Unywebs', false, 3)],
    'core.work_projects': [
      proj(WK.jtgTasks, WK.jtg, 'Admin Tasks & Projects', 'tasks', tasks, 0, [{ key: 'client_budget', name: 'Client budget', type: 'money' }]),
      proj(WK.jtgContent, WK.jtg, 'Content Strategy', 'content', content, 1),
      proj(WK.saTasks, WK.sa, 'Projects & Tasks', 'tasks', tasks, 0)
    ],
    'core.work_items': items,
    'core.work_assignees': assign.map(([n, who]) => ({ item_id: items[n - 1].id, person_id: P[who].id })),
    'core.work_checklist': [
      { id: '33000000-0000-4000-8000-000000000001', item_id: items[0].id, body: 'Pull the booking numbers', done: true, done_by: P.manager.id, done_at: day(1), sort: 1, created_at: day(2) },
      { id: '33000000-0000-4000-8000-000000000002', item_id: items[0].id, body: 'Write the summary', done: false, done_by: null, done_at: null, sort: 2, created_at: day(2) }
    ],
    'core.work_time_entries': [
      { id: '34000000-0000-4000-8000-000000000001', item_id: items[0].id, person_id: P.manager.id, minutes: 35, note: 'Numbers and charts', worked_on: day(1).slice(0, 10), created_at: day(1) }
    ],
    'core.work_watchers': [], 'core.work_comments': [], 'core.work_links': []
  };
}
