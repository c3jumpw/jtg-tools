/* Frontrow backend map, for Admin Console → System map (super admins only).
 *
 * The map is data: MAP below. The page, the HTML download and the PDF are all
 * drawn from it by renderMapPage(), so to change the map, change MAP only.
 * test/system-map.test.js fails when a server route or an outside service in
 * the code is missing from MAP, so the map can't quietly fall behind.
 *
 * This file sits under api/ with a leading underscore: Vercel neither turns
 * it into a route nor serves it as a public file. The map is only handed out
 * by /api/system-map, to super admins.
 *
 * Never put secret values here: name environment variables only.
 */

export const MAP = {
  title: 'Frontrow: how the pieces connect',
  checked: '2026-12-16',
  summary: 'Two apps on Vercel share one Supabase database. Clients read updates, reply and mark tasks done in the portal; the MKC team writes, reviews and publishes in the Manager, directly or from the CRM’s Add to Frontrow. Both apps note client activity in ClickUp (so it shows in the CRM) and send email through Resend; the Manager uses Gemini for short writing help and runs two daily jobs. The Manager also hosts MKC Core’s server functions: a copy of the CRM and MKC office lists from ClickUp (webhooks plus a nightly pass) in the core schema, and the MKC office’s one door to it. Both deploy from GitHub c3jumpw/jtg-tools on every push to main.',
  width: 1870,
  height: 980,
  // kind: person | app | data | service (sets the colour)
  nodes: [
    { id: 'clients', kind: 'person', x: 30, y: 0, w: 240, h: 80, title: 'Clients', lines: ['on a phone or computer'] },
    { id: 'team', kind: 'person', x: 980, y: 0, w: 240, h: 80, title: 'MKC team', lines: ['Manager users, by role'] },
    { id: 'crm', kind: 'app', x: 1270, y: 0, w: 260, h: 110, title: 'MKC CRM', lines: ['jtg-tools.mkcworkspace.com/mkc-crm', 'GitHub Pages'] },
    {
      id: 'portal', kind: 'app', x: 0, y: 205, w: 300, h: 300, title: 'Frontrow (client portal)',
      lines: ['frontrow.mkcworkspace.com', 'Vercel: jtg-tools-frontrow · folder frontrow/', 'Sign in (password or email link), read updates (read receipts), reply, mark tasks done, choose emails', 'Portfolio (portfolio): each company’s published work by month, grouped by value (strategy, creative, campaigns, systems, reports); emails open sandboxed like updates', 'Statement (statement): for accounts with statements on, each shared project’s finished work and what was agreed, billed and paid', 'Requests (site-requests, request-view): for accounts with site requests on, a client asks for a change to their website, marks it on a picture, says yes to our read-back and approves before and after. Pictures and PDFs go straight to the private bucket request-files at a one-time address, are checked on the server, and open by a five-minute link'],
      routes: ['access', 'access-confirm', 'login', 'manifest', 'me', 'page', 'portfolio', 'push', 'replies', 'request-view', 'set-password', 'site-requests', 'statement', 'token', 'updates', 'view'],
      env: ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'CLICKUP_API_TOKEN', 'RESEND_API_KEY', 'FROM_EMAIL', 'FRONTROW_URL', 'MANAGER_URL']
    },
    {
      id: 'db', kind: 'data', x: 450, y: 200, w: 340, h: 400, title: 'Supabase · MKC-Admin project',
      lines: [
        'frontrow schema: organizations, branches, companies (with rhythm and review), contacts, accounts, sign-in links, client sessions, updates, update reads, update replies, email choices, access requests, staff assignments, staff seen, settings, sync runs',
        'core schema, shared with MKC Admin: people, tool access, staff sessions, magic links, audit log',
        'MKC Core Message: core.message_templates (seeded from the CRM) and core.messages (sent and scheduled); pg_cron job core-tick every 5 minutes',
        'MKC Core Inbox: core.inbox_lines, core.inbox_line_people (who else sees a line), core.inbox_items (texts, calls, voicemails), core.inbox_settings (the Quo webhook and its signing key)',
        'MKC Core team profiles: core.person_profiles (position, HR details, main organization, Quo line, theme) and frontrow.staff_org_assignments (the organizations each person is part of)',
        'MKC Core (core schema): lists, tasks, task comments, task links, mirror runs, mirror state, the Sales outbox and ClickUp edits to moved lists — the copy of ClickUp work, and where each list lives (ClickUp, or MKC Core once moved)',
        'MKC Core Work (core schema): spaces, folders, projects, items, assignees, space members, the day’s lineup and the office desk’s places',
        'MKC Core keys (core.api_keys): fingerprints of the keys other MKC services use to call MKC Core',
        'MKC Core digital team (core schema): agents, agent activity, agent files and versions; private storage bucket agent-files. Assistants write from their Claude chats through the Supabase connector; each has a people row (no sign-in) so Work items can be assigned to it'
      ]
    },
    {
      id: 'manager', kind: 'app', x: 940, y: 205, w: 320, h: 340, title: 'Frontrow Manager',
      lines: ['core.mkcworkspace.com (also frontrow-manager.mkcworkspace.com)', 'Vercel: mkc-core · folder frontrow-manager/', 'Dashboard, clients, review and publishing, client conversations, team, settings', 'Templates (templates): the client portal invite, copied, emailed through Resend or texted through Quo from the sender’s own Quo line, to one typed address or number', 'Message (messages): texts and emails from a Sales record, from templates or AI, now or scheduled; logged on the record. Scheduled ones go out on a 5-minute timer (Supabase pg_cron → messages?op=tick, key in the vault)', 'Inbox (inbox, quo-webhook): Quo’s texts, calls and voicemails in, signed; matched to records by phone, logged, replied to. Capture (capture): notes, tasks, dates and leads from what someone says, confirmed first; Summarize on a record', 'Needs Input (My Work, and on each task): one question to a card, answered in a tap; passed to someone outside by a private link that opens ask.html and answers through ask-link, with no sign-in. Their reply waits for the team to use it. I’ll Do It makes the question a task of theirs (core.ask_take), and the assistant that asked is told when it’s done','Site Requests (site-requests, request-view; each account’s Sites tab): every client website request, whose turn it is, the read-back, before and after, and each yes to one exact version; MK’s two yeses are cards in Needs Input. Off for every account until a super admin turns it on. Assistants work on them through core.request_queue, request_read, request_draft and request_move, and can’t record a client’s yes or MK’s','Reminders: the 5-minute timer runs core.remind_due first, which writes down reminders at their time and each person’s morning line at 8 in their own time zone; the push goes out in the same run', 'Notebooks (notebooks): pages and files kept on a CRM record or a Work item, shared by whoever can open it or private to one person; apart from activity and notifications. PDF, HTML and Markdown exports are made in the browser', 'Calendar (My Work; events, google): events and trips, kept in step with each super admin’s Google Calendar on a timer of its own', 'Work descriptions: formatted text with pictures. The team’s go straight to Storage; an assistant’s come in through attach, with a one-time code from core.hub_attach', 'For the JTG sites and the booking system, moved from the CRM (team-directory, lead-activity, booking-created): the team list and booking links, form actions and bookings into the CRM lists here, Systeme.io tags. X-Form-Secret: FORM_SECRET, INTAKE_SECRET or a forms key; they take the CRM part once the lists live in MKC Core', 'Team profiles (team, profile): position, organizations, accounts, HR details, theme and time zone; super admins edit everyone; others’ changes to their own details go to super admins as requests', 'Push notifications (push, sw.js): each person’s devices; an empty push signed with MKC Core’s own VAPID key, then the device fetches what to show with its sign-in. Message emails go out as the person’s own address through the Resend account for its domain (RESEND_API_KEY_<letter>), else MKC Core’s sender', 'My Work as a private calendar link (calendar; Google, Apple or Outlook Calendar fetch it, no sign-in, only its hash kept)', 'Keys and domains (keys; Admin Console, super admins): every setting MKC Core reads, set or not (never values); MKC’s Resend accounts and the sending domains of each, edited there and checked with Resend; the Systeme.io sub-accounts and their brands', 'Funnels (funnels, systeme-webhook): sign-ups, sales and cancellations from MKC’s own Systeme.io accounts, by brand; a yes to a brand’s email is recorded from an opt-in, and never over a no. Connected on Set Up','Set Up (setup; Admin Console, super admins): adds a sending domain to one of the Resend accounts, looks for its records in the domain’s own DNS (asked of 1.1.1.1 and 8.8.8.8), checks a Resend or Systeme.io key by using it, and sends a test to the person’s own email. Nothing about progress is stored','Bringing a ClickUp space into Work (space-import; super admins): a whole space read from ClickUp in passes (folders, lists, tasks, checklists, comments) into a private Work space, members-only if chosen; the page asks for passes while open, and a second 5-minute timer (Supabase pg_cron → space-import?op=tick, the same vault key) keeps it going and brings in the nightly changes. Read-only on ClickUp; an import’s row holds counts, never content', 'Portfolio (portfolio; each account’s Portfolio tab): drafts from finished Work in the account’s lists, the assistants’ saved strategies and reports, and its GitHub folders; the team adds what each did and publishes; clients emailed per their choice', 'Daily jobs (Vercel cron): ClickUp sync, then MKC Core’s copy, 07:17 UTC; reminders, weekly summaries, report drafts, every account’s Frontrow page and the portfolio (drafts in; Mondays: publish or remind; the monthly recap) 12:41 UTC', 'Assistants (agent-files): each Digital Team assistant’s files and versions; managers upload pictures and PDFs straight from the browser to the private Storage bucket agent-files at a one-time address (CSP connect-src allows the Supabase project), then it is recorded as the next version; opening a stored file hands out a 5-minute signed link', 'MKC Core: ClickUp webhooks in (core-hook; edits to a list that lives in MKC Core are logged, not copied), the office’s door (core-office), which answers from the Work space now that the office files in MKC Core (Dec 14), and the CRM’s web-form intake (core-intake, with a key made in Admin Console → MKC Core → Connections)', 'Team Chat (chat): rooms and direct messages for the team and the assistants, with its own switch for each person and assistant; asked for every few seconds while the panel is open. chat-connector is its door for bots outside Claude: a small MCP server with one key for each bot, which opens the chat and nothing else'],
      routes: ['accounts', 'activity', 'assignments', 'assist', 'auth-callback', 'auth-me', 'auth-request', 'companies', 'contacts', 'core-hook', 'core-intake', 'core-office', 'core-sync', 'daily', 'dashboard', 'demo', 'orgs', 'portfolio', 'statements', 'replies', 'requests', 'settings', 'sync', 'system-map', 'team', 'unsubscribe', 'updates', 'view', 'work', 'sales', 'calendar', 'templates', 'profile', 'messages', 'inbox', 'quo-webhook', 'capture', 'team-directory', 'lead-activity', 'booking-created', 'agent-files', 'push', 'keys', 'setup', 'space-import', 'attach', 'funnels', 'systeme-webhook', 'ask-link', 'google', 'events', 'notebooks', 'trash', 'chat', 'chat-connector', 'site-requests', 'request-view'],
      env: ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'CLICKUP_API_TOKEN', 'RESEND_API_KEY', 'FROM_EMAIL', 'CLIENT_FROM_EMAIL', 'FRONTROW_URL', 'SITE_URL', 'PORTAL_ADMIN_EMAILS', 'CRON_SECRET', 'GEMINI_API_KEY', 'OFFICE_CORE_KEY', 'QUO_API_KEY', 'FORM_SECRET', 'INTAKE_SECRET', 'SYSTEME_API_KEY_JTG', 'SYSTEME_API_KEY_UNYWEBS', 'SYSTEME_API_KEY_MAMBAYCO', 'RESEND_API_KEY_A…H', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']
    },
    { id: 'clickup', kind: 'service', x: 24, y: 640, w: 460, h: 132, title: 'ClickUp API (the CRM’s workspace)', hosts: ['api.clickup.com', 'app.clickup.com'], lines: ['CRM lists and the office’s SA - Digital Team lists. In: MKC Core’s copy of the lists that still live there (webhooks, nightly, and a morning comment catch-up), and old notebooks being brought in (Docs, v3 API; their files from clickup-attachments.com). Out, only for lists that still live there: Sales changes, portal notes, new contacts, the office’s approved changes. The client portals follow MKC Core’s own records.'] },
    {
      id: 'office', kind: 'app', x: 1560, y: 225, w: 290, h: 300, title: 'MKC office', hosts: ['gnhrdsndmjswkmcmoamr.supabase.co'],
      lines: ['mkp-office.mkcworkspace.com', 'Vercel: mkp-tools-office · repo c3jumpw/mkp-tools', 'MK’s assistants. Reads the team’s lists and makes the changes MK approves, through MKC Core’s office door (server to server, OFFICE_CORE_KEY)', 'Its own data and Mission Control stay in the mkp-tools project. MKC Core shows MK the go-live asks waiting there and writes the answer back (its Supabase, key in the vault)']
    },
    { id: 'resend', kind: 'service', x: 530, y: 640, w: 460, h: 132, title: 'Resend (email)', hosts: ['api.resend.com'], lines: ['To clients: sign-in links, new-update emails, replies, weekly summaries. To the team: sign-in links, client replies, tasks done, reviews, due reminders, report drafts, profile requests. Message emails as the person’s own address, through the Resend account that has its domain (RESEND_API_KEY_<letter>; which account has which domain: core.email_senders, Admin Console → Keys and domains).'] },
    { id: 'quo', kind: 'service', x: 1560, y: 640, w: 290, h: 132, title: 'Quo (texts, calls)', hosts: ['api.quo.com'], lines: ['Out: texts from a person’s Quo line (Templates, Message, Inbox replies); the account’s numbers. In: a webhook to quo-webhook for the Inbox. Key: QUO_API_KEY.'] },
    { id: 'systeme', kind: 'service', x: 24, y: 812, w: 460, h: 132, title: 'Systeme.io (a sub-account per entity)', hosts: ['api.systeme.io'], lines: ['Form actions and bookings that come to MKC Core (lead-activity, booking-created): the contact is added or updated and tagged “<BRAND> · <Action>”, with a Last action line, in its brand’s sub-account. Keys made inside each: SYSTEME_API_KEY (Jump Tech Group), SYSTEME_API_KEY_UNYWEBS, SYSTEME_API_KEY_MAMBAYCO, and SYSTEME_API_KEY_<ID> for ones added on Set Up.', 'And back: MKC’s own accounts call /api/systeme-webhook (signed, and kept once) when someone signs up, buys or cancels; the Funnels page shows it. A nightly check, read only, looks for unsubscribes and missed sign-ups.'] },
    { id: 'push', kind: 'service', x: 530, y: 812, w: 460, h: 132, title: 'Push services (Apple, Google, Mozilla, Microsoft)', hosts: ['fcm.googleapis.com', 'web.push.apple.com'], lines: ['Each device’s own push service: MKC Core and the client portal send it an empty, signed push (lib/web-push.js); the device then asks the app what to show. Nothing readable passes through them.'] },
    { id: 'github', kind: 'service', x: 1036, y: 812, w: 470, h: 132, title: 'GitHub and jsDelivr (portfolio folders)', hosts: ['api.github.com', 'data.jsdelivr.com', 'cdn.jsdelivr.net', 'raw.githubusercontent.com'], lines: ['In: each account’s GitHub folder of media, read nightly for new portfolio drafts: its own private repository in c3jumpw (files copied into the portfolio bucket), or a public one it brings (shown from jsDelivr, pinned to the commit; jsDelivr also answers when GitHub is busy).', 'Out: creates each active account’s private repository and its README, even for an account that also brings its own (GITHUB_REPOS_TOKEN: Repository creation and Contents). A picture saved there as …-visual-<piece> goes onto the piece that asked for it. Optional read-only key: GITHUB_TOKEN.'] },
    { id: 'gemini', kind: 'service', x: 1036, y: 640, w: 470, h: 132, title: 'Gemini API (Google)', hosts: ['generativelanguage.googleapis.com'], lines: ['Short writing help only: titles, summaries, email notes, reply drafts, tidying ClickUp activity. Level set in Admin Console → AI drafting. Key: GEMINI_API_KEY.'] },
    { id: 'gcal', kind: 'service', x: 1560, y: 812, w: 290, h: 132, title: 'Google Calendar', hosts: ['accounts.google.com', 'oauth2.googleapis.com', 'www.googleapis.com'], lines: ['Both ways, every 5 minutes, for people who connect theirs in Settings: events in and out, their timed tasks out. MKC’s own Google app: GOOGLE_CLIENT_ID and _SECRET.'] }
  ],
  groups: [{ title: 'Outside services', x: 0, y: 616, w: 1870, h: 352 }],
  // from/to: a node id with a side (top | right | bottom | left), or [x, y]
  links: [
    { from: 'clients:bottom', to: 'portal:top', label: 'sign in, read updates' },
    { from: 'team:bottom', to: 'manager:top', label: 'sign in by email link' },
    { from: 'crm:bottom', to: [1220, 205], label: 'Add to Frontrow' },
    { from: 'office:left', to: 'manager:right', label: 'office door', both: true },
    { from: 'portal:right', to: 'db:left', label: 'reads, writes', both: true },
    { from: 'manager:left', to: 'db:right', label: 'reads, writes', both: true },
    { from: 'portal:bottom', to: [150, 616], label: 'ClickUp, Resend' },
    { from: 'manager:bottom', to: [1100, 616], label: 'ClickUp, Resend, Gemini, Quo and Google Calendar (both ways), Systeme.io, push' }
  ]
};

/* The database, table by table (MK, Dec 15, 2026: "a reminder of how the
 * database is set up"). Shown under the map. test/settings.test.js fails when
 * a table made in sql/ isn't here, so the list stays complete. */
export const DATA = {
  project: 'Supabase project MKC-Admin (symbmscaajjmgywbifhv), Postgres. Two schemas: frontrow (the client portal and Manager) and core (MKC Core, shared with MKC Admin).',
  protection: [
    'Every table has row-level security on and nothing granted to the public, anon or signed-in Supabase roles: browsers never read or write the database directly.',
    'Only the server functions on Vercel (jtg-tools-frontrow and mkc-core) reach it, with the service role key, after checking who is signed in and what their role allows.',
    'The digital team’s assistants write their own rows from their Claude chats through the Supabase connector.',
    'Secrets kept inside the database never leave it: the timer’s key (Supabase vault, core_tick_key), the secrets Systeme.io signs with (Supabase vault, one an account), the Quo webhook’s signing key (core.inbox_settings), the push key (core.push_keys), and each person’s Google Calendar key (Supabase vault, one a person). API keys are kept only as fingerprints (core.api_keys).',
    'Files: private Storage buckets agent-files (the assistants’ files, 5-minute signed links), request-files (site requests: what clients send, before and after, page pictures; 5-minute signed links, pictures and PDFs up to 10 MB), portfolio (pieces uploaded to an account’s portfolio or copied from its private repository, hour-long signed links) work-files (pictures and PDFs in Work descriptions, hour-long signed links for whoever may see the item) and notebook-files (any file up to 50 MB in a notebook page, hour-long signed links for whoever may open the notebook).'
  ],
  jobs: [
    'Supabase pg_cron core-tick, every 5 minutes: sends scheduled messages, and notifications that waited for quiet hours or that the database wrote down; and for site requests, emails about what assistants did and one Work item for each confirmed request (POST /api/messages?op=tick).',
    'Supabase pg_cron core-calendar, every 5 minutes, two minutes after core-tick: Google Calendar and MKC Core brought in step for everyone who started it (POST /api/google?op=tick).',
    'Supabase pg_cron core-wake, every 5 minutes, only while a wake-up is open: what a bot’s address answered, and retries (core.wake_check). The database itself calls grok.com, x.ai, cursor.com, cursor.sh or api.anthropic.com, and nowhere else.',
    'Supabase pg_cron core-office-sweep, every 15 minutes: the office’s duty sweep.',
    'Supabase pg_cron core-space-import, every 5 minutes, only while an import is waiting or a nightly one is due: a pass over the ClickUp space being brought into Work (POST /api/space-import?op=tick).',
    'Supabase pg_cron core-notebook-import, every 5 minutes, only while an old ClickUp notebook is waiting to come in (POST /api/notebooks?op=tick).',
    'Supabase pg_cron core-systeme, every 5 minutes, only while something is left to do: Systeme.io events that weren’t worked on, clearing their raw bodies after 90 days, and between 2 and 6 AM New York the nightly check of each connected account (POST /api/funnels?op=tick).',
    'Vercel cron, 07:17 UTC: the client portals brought in step with the CRM’s accounts and contacts, then MKC Core’s copy of what still lives in ClickUp. 12:41 UTC: reminders, weekly summaries and report drafts.'
  ],
  migrations: 'Each change is a numbered file in frontrow-manager/sql (001 onward), additive where it can be, applied to the project by hand when the code that needs it ships.',
  groups: [
    { title: 'People, sign-in and profiles', tables: [
      ['core.people', 'Everyone: team members, and the assistants (no sign-in). Name, sign-in email, work phone. Shared with MKC Admin.'],
      ['core.tool_access', 'Who can use MKC Core, and their role. Shared with MKC Admin.'],
      ['core.sessions, core.magic_links', 'Staff sign-ins and sign-in links. Shared with MKC Admin.'],
      ['core.signin_codes', 'The code in each sign-in email, for the app on a phone’s Home Screen: kept as a keyed fingerprint, 15 minutes, five tries.'],
      ['core.audit_log', 'Who changed what, when. Shared with MKC Admin.'],
      ['core.person_profiles', 'Each person’s profile: position, HR details, main organization, Quo line, booking links, sending address, theme, time zone, which notifications they want.'],
      ['core.profile_requests', 'Changes people asked for on their own profile, until a super admin approves or declines.'],
      ['core.api_keys', 'Fingerprints of the keys other MKC services and bots use to call MKC Core (CRM intake, forms, Team Chat).'],
      ['core.chat_rooms, core.chat_members', 'Team Chat: its rooms and direct messages, and who is in each with what they’ve read. Who may use the chat is a “chat” row in core.tool_access, apart from roles.'],
      ['core.chat_messages, core.chat_mentions', 'Team Chat’s messages and who each one tags. Talk only: nothing reads a message as a yes. A removed message loses its words.'],
      ['core.chat_reactions, core.chat_presence', 'Team Chat’s reactions, never read as a yes; and when the chat and MKC Core were last in front of each person, one row each and no history.'],
      ['core.wake_main, core.wake_bots, core.wakes, core.wake_reasons', 'Wake-ups: the main switch, how each bot is woken and its switch, whether Duet can wake it any time (sql/059, only Pam), each call and what came of it, and which message asked. Each bot’s address and key are in the Supabase vault, never here.'],
      ['frontrow.staff_org_assignments', 'The organizations each person is part of.'],
      ['frontrow.staff_company_assignments', 'The client accounts each person is assigned.'],
      ['frontrow.staff_seen', 'Which tour and change-log entries each person has seen.']
    ] },
    { title: 'Client portal (Frontrow)', tables: [
      ['frontrow.organizations, frontrow.branches', 'MKC’s organizations and their branches, with branding and portal addresses.'],
      ['frontrow.companies', 'Client accounts, with their update rhythm and review settings.'],
      ['frontrow.contacts, frontrow.contact_companies, frontrow.accounts', 'Client people, the accounts they belong to, and their portal sign-ins.'],
      ['frontrow.account_tokens, frontrow.client_sessions', 'Client sign-in links and sessions.'],
      ['frontrow.updates, frontrow.update_reads, frontrow.update_replies', 'Updates published to clients, who read them, and their replies.'],
      ['frontrow.portfolio_items, frontrow.portfolio_sources, frontrow.portfolio_recaps', 'Every account’s portfolio: each piece of work (draft, published or hidden) with what it did for the client and any visual asked of the creative assistant (a Work task; visual_ref is the repository file it came from), the GitHub folders drafts come from (private or public; managed when MKC Core created the repository), and each month’s recap (frozen after the next month’s first week). core.work_projects.client_company_id says which Work lists belong to an account.'],
      ['frontrow.statement_projects, frontrow.statement_items, frontrow.statement_charges', 'Project statements, for accounts with companies.statements_on: a client project with the CRM deal behind it (deal_id, team only) and how its money works (lump sum, as you go, monthly, courtesy); its finished items; and the agreed lines that aren’t one item (price, deposit, milestones, months, extras, credits). Only agreed amounts count as owed. A database guard keeps amounts the client has seen as they were. Real invoices live in the tool that sends them: a line only carries the number and link. Assistants propose finished work and tool checks as drafts only (core.office_statements, core.office_statement_draft, core.office_statement_note): they can’t set a price, share or publish, and the same work comes in once.'],
      ['frontrow.requests', 'What a client asked us to change on their website, one row a request: their words, our read-back, whose turn it is, and who confirmed, checked, approved and released which exact version. The database refuses a step out of order (request_guard).'],
      ['frontrow.request_events', 'The record of each request: every step, message and note, who and when. Lines are only ever added.'],
      ['frontrow.sites, frontrow.site_pages', 'Each account’s websites and the pages its people can choose, what’s safe to change on a page, what comes to MK first, and its picture.'],
      ['frontrow.files, frontrow.access_requests', 'Files on updates and on site requests, and requests for portal access.'],
      ['frontrow.notification_prefs, frontrow.push_subscriptions', 'How each client wants to hear about updates, and the phones and computers they turned notifications on for.'],
      ['frontrow.notifications', 'What each client’s devices were told: updates, replies and portfolio pieces. The devices fetch these when a push arrives.'],
      ['frontrow.tasks_mirror, frontrow.sync_runs', 'The client tasks copied from ClickUp for the portal, and each sync run.'],
      ['frontrow.settings', 'Team-wide settings.']
    ] },
    { title: 'ClickUp copy and Sales', tables: [
      ['core.lists', 'Every copied ClickUp list (CRM lists, office lists), its kind, where it lives (ClickUp, or MKC Core once moved), and its own fields with their choices.'],
      ['core.tasks', 'The records: leads, contacts, deals, accounts, CRM tasks and office items, with their custom fields and assignees.'],
      ['core.task_comments, core.task_links', 'Each record’s history (activity and logs) and its links to other records.'],
      ['core.mirror_runs, core.mirror_state', 'Each copy run from ClickUp, and the webhooks’ state.'],
      ['core.outbox', 'Sales changes saved in MKC Core first, waiting to be sent to ClickUp (and any ClickUp refused).'],
      ['core.clickup_strays', 'Edits someone made in ClickUp to a list that now lives in MKC Core, to bring in or dismiss.'],
      ['core.trash', 'What was deleted (records and Work items), by whom and why, until it’s put back. trashed_at on the record or item keeps it out of every list. One deleted forever leaves only its id, so a copy can’t make it again.'],
      ['core.blocked_senders', 'Addresses and numbers marked as spam: a new lead from one goes straight to the Trash. The spam check also catches Gmail addresses broken up with dots, links for names, and crowds from one form.']
    ] },
    { title: 'Work', tables: [
      ['core.work_spaces, core.work_space_members, core.work_folders, core.work_projects', 'Work’s spaces (shared, private, or members-only: seen by their members alone), who is in them, folders and projects (with their statuses, fields and, for one with a dashboard, its goal, numbers, milestones and whether it’s on Big Projects).'],
      ['core.work_items, core.work_assignees, core.work_watchers', 'Work items, who they’re assigned to, and who follows them.'],
      ['core.work_checklist, core.work_comments, core.work_links, core.work_time_entries', 'Checklists, comments, links (to records, clients, other items) and time tracked.'],
      ['core.ask_links', 'A question passed to someone outside by private link (ask.html): the words they see, when they opened it, and their reply. Only the link’s fingerprint is kept. The question itself is a comment in core.work_comments (options: choices to tap; ask_person_id or ask_name: who it waits on, MK when empty). Assistants ask with core.hub_ask; answers go in through core.ask_answer and come out with core.ask_reopen.'],
      ['core.work_files', 'Pictures and PDFs in Work descriptions, written there as ![caption](file:<id>). An assistant adds one with core.hub_attach: a one-time code, kept only as a fingerprint, to send the picture to /api/attach.'],
      ['core.notebooks', 'Notebooks on CRM records and Work items: the shared one, and others beside it. A private one is its owner’s alone, until their account is switched off.'],
      ['core.notebook_pages, core.notebook_versions', 'Their pages, kept as Markdown, a meeting’s transcript with it, and what each page said before. The assistants read and add pages in shared notebooks through core.hub_notebook, hub_page and hub_page_write.'],
      ['core.notebook_files', 'Files in pages, written there as ![name](file:<id>).'],
      ['core.notebook_imports', 'Old ClickUp notebooks being brought into a record’s notebook: where each is up to, with counts only.'],
      ['core.notebook_shown', 'Pages kept on one entry and shown on another too.'],
      ['core.notebook_templates', 'The starting pages for a kind of entry, when a super admin changed the built-in ones.'],
      ['core.work_lineup', 'Each person’s line-up for the day (My Work).'],
      ['core.calendar_feeds', 'Private calendar links (only their fingerprints).'],
      ['core.events', 'Events, trips and dated notes, seen by whoever sees their space. Tasks and reminders are core.work_items (remind_at, and who recorded it and where it came from).'],
      ['core.calendar_links', 'Which Google Calendar entry is which event or Work item, so neither is made twice, and what each side looked like when they last agreed.'],
      ['core.google_accounts', 'Google accounts connected for Calendar, one a person, and how the last sync went. The key itself is in the vault.'],
      ['core.calendars', 'Their Google calendars: both ways, into Core only or off, and the space that sees each.'],
      ['core.calendar_routes', 'Which Google calendar new things in Core go to, by label, list, space, client or everything else.'],
      ['core.hub_places', 'The space names tools use when they record something (personal, mkc, mco, jtg, uny) and the list its tasks go to. The assistants record, change and read through core.hub_record, hub_update, hub_find and hub_brief (server key only).'],
      ['core.office_places', 'Where the office desk’s places are in the Work space.'],
      ['core.agent_projects', 'Projects whose items one named assistant may keep up to date though the office didn’t file them: status and notes only (core.office_update).'],
      ['core.space_imports, core.space_import_items', 'ClickUp spaces brought into Work: where each import is up to and its counts, and for each item how it was when it came in, so edits made in MKC Core are kept. core.work_assigned is a view of each person’s assigned items.']
    ] },
    { title: 'Messages, Inbox and notifications', tables: [
      ['core.message_templates, core.messages', 'Message templates (from the CRM), and every text and email sent or scheduled from a record.'],
      ['core.inbox_lines, core.inbox_line_people', 'MKC’s Quo lines, and who else sees each one.'],
      ['core.inbox_items', 'Texts, calls and voicemails from Quo, matched to records, with whether they were logged.'],
      ['core.inbox_settings', 'The Quo webhook MKC Core made, and its signing key.'],
      ['core.notifications', 'What each person was told (questions waiting on them, Inbox, change requests, Work): their devices fetch these when a push arrives. An assistant’s question is written here by the database (ask_tell), and its call to a team meeting by core.office_call: MK only, at most 3 a day each, linking only to mkp-office.mkcworkspace.com.'],
      ['core.brand_senders', 'Who clients see email from, brand by brand: sender name, sending address, where replies go, mailing address (Admin Console → Keys & Domains).'],
      ['core.email_consents', 'Marketing email: each address’s recorded yes and how it was given, or their no. A no always wins.'],
      ['core.push_subscriptions, core.push_keys', 'The browsers and phones each person turned push on for, and MKC Core’s push key pair.'],
      ['core.email_senders', 'MKC’s Resend accounts (A, B, C…) and the sending domains in each; their keys are Vercel settings, never here.'],
      ['core.systeme_accounts', 'Systeme.io sub-accounts added on Admin Console → Set Up, and the brands sent to each; keys are Vercel settings, never here.'],
      ['core.systeme_hooks', 'MKC’s own Systeme.io accounts that are connected, a fingerprint of the address each one calls, and its last nightly check. The signing secrets are in the Supabase vault.'],
      ['core.systeme_events', 'Every accepted delivery from Systeme.io, once: what kind, when, and what came of it. What it said is cleared after 90 days.'],
      ['core.funnels', 'MKC’s funnels: brand, account, state, owner, and the page, tag and number they’re recognized by.'],
      ['core.funnel_signups', 'Who signed up, one row for an address and a brand, through which funnels and when. Likely robots are kept aside.'],
      ['core.funnel_sales', 'Orders from Systeme.io, one row each, with refunds and cancellations on the same row.']
    ] },
    { title: 'Digital team', tables: [
      ['core.agents, core.agent_activity', 'The assistants, who each one acts for, and what they did. A run reported on a project (core.project_report) counts on that project’s dashboard.'],
      ['core.agent_files, core.agent_file_versions', 'Their files and every version (the files themselves are in the agent-files bucket).']
    ] }
  ]
};

function renderData(data = DATA) {
  const list = (items) => `<ul>${items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
  return `<section class="data"><h2>The database</h2><p>${esc(data.project)}</p>
<h3>How it’s protected</h3>${list(data.protection)}
<h3>Scheduled jobs</h3>${list(data.jobs)}
<h3>What’s stored where</h3>
${data.groups.map((g) => `<h4>${esc(g.title)}</h4><table>${g.tables.map(([t, what]) => `<tr><th>${esc(t)}</th><td>${esc(what)}</td></tr>`).join('')}</table>`).join('\n')}
<h3>Changes</h3><p>${esc(data.migrations)}</p></section>`;
}

export const UPDATE_PROMPT = `You are updating the Frontrow backend map in the GitHub repo c3jumpw/jtg-tools, file frontrow-manager/api/_system-map.js.

The map is data: the MAP object (nodes, groups and links). The page, the HTML download and the PDF are all drawn from MAP, so change MAP only and leave renderMapPage() alone.

1. Read the code of both apps: every file in frontrow/api, frontrow/lib, frontrow-manager/api and frontrow-manager/lib, both vercel.json files (routes, crons), the SQL migrations in frontrow-manager/sql/, and both SETUP.md files.
2. List: each app and its address; each server route (the files in api/, without .js; skip files starting with _); the database schemas and their tables; every outside service the code calls (search for https:// hosts); scheduled jobs; links to other MKC tools; and the environment variable NAMES each app reads.
3. Compare that list with MAP. Add what is missing, remove what no longer exists, fix wording that is wrong. Keep each node's kind (person, app, data, service). Keep the layout on the ${MAP.width} × ${MAP.height} grid with at least 24 units between boxes, 64 where an arrow runs between them and 144 where the arrow has a label, and make boxes tall enough for their words (about 22 units per line at 16px, 40 characters per 300 units of width).
4. Never write a secret value into the map: environment variable names only.
5. Set MAP.checked to today's date (YYYY-MM-DD).
6. Run: cd frontrow-manager && npm test. The map test fails if a route or outside host in the code is missing from MAP.
7. Add a change-log entry for the update (see the root CLAUDE.md), audience "super", announce false.

Reply with the complete updated file and a short list of what changed on the map.`;

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const COLORS = {
  person: { fill: '#ffffff', stroke: '#94a3b8' },
  app: { fill: '#dbeafe', stroke: '#3b82f6' },
  data: { fill: '#dcfce7', stroke: '#16a34a' },
  service: { fill: '#ffedd5', stroke: '#f97316' }
};

function anchor(map, end) {
  if (Array.isArray(end)) return { x: end[0], y: end[1], side: null };
  const [id, side] = end.split(':');
  const n = map.nodes.find((x) => x.id === id);
  if (!n) throw new Error(`system map: no node "${id}"`);
  const pt = {
    top: { x: n.x + n.w / 2, y: n.y }, bottom: { x: n.x + n.w / 2, y: n.y + n.h },
    left: { x: n.x, y: n.y + n.h / 2 }, right: { x: n.x + n.w, y: n.y + n.h / 2 }
  }[side];
  if (!pt) throw new Error(`system map: bad side "${side}" on ${id}`);
  return { ...pt, side };
}

/** Right-angle route between two anchors, and where its label goes. */
export function route(map, link) {
  const a = anchor(map, link.from);
  const b = anchor(map, link.to);
  const vertical = (s) => s === 'top' || s === 'bottom';
  let pts;
  if (vertical(a.side) && (b.side === null || vertical(b.side))) {
    const midY = link.via != null ? link.via : (a.y + b.y) / 2;
    pts = a.x === b.x ? [a, b] : [a, { x: a.x, y: midY }, { x: b.x, y: midY }, b];
  } else if (!vertical(a.side) && (b.side === null || !vertical(b.side)) && b.side !== null) {
    const midX = link.via != null ? link.via : (a.x + b.x) / 2;
    pts = a.y === b.y ? [a, b] : [a, { x: midX, y: a.y }, { x: midX, y: b.y }, b];
  } else if (vertical(a.side)) {
    pts = [a, { x: a.x, y: b.y }, b];
  } else {
    pts = [a, { x: b.x, y: a.y }, b];
  }
  // Label on the longest segment.
  let best = 0; let len = -1;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.abs(pts[i + 1].x - pts[i].x) + Math.abs(pts[i + 1].y - pts[i].y);
    if (l > len) { len = l; best = i; }
  }
  const label = { x: (pts[best].x + pts[best + 1].x) / 2, y: (pts[best].y + pts[best + 1].y) / 2 };
  return { d: 'M' + pts.map((p) => `${p.x},${p.y}`).join(' L'), label };
}

export function renderSvg(map = MAP) {
  const groups = (map.groups || []).map((g) =>
    `<rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="14" fill="none" stroke="#cbd5e1" stroke-width="2" stroke-dasharray="6 6"/>` +
    `<text x="${g.x + g.w - 4}" y="${g.y - 10}" text-anchor="end" font-size="18" font-weight="700" fill="#334155">${esc(g.title)}</text>`).join('');
  const links = map.links.map((l) => {
    const r = route(map, l);
    const w = Math.round(l.label.length * 7.4 + 14);
    const text = l.label ? `<rect x="${r.label.x - w / 2}" y="${r.label.y - 12}" width="${w}" height="24" rx="6" fill="#ffffff"/>` +
      `<text x="${r.label.x}" y="${r.label.y + 5}" text-anchor="middle" font-size="14" fill="#0f172a">${esc(l.label)}</text>` : '';
    return `<path d="${r.d}" fill="none" stroke="#334155" stroke-width="2" marker-end="url(#head)"${l.both ? ' marker-start="url(#tail)"' : ''}/>${text}`;
  }).join('');
  const nodes = map.nodes.map((n) => {
    const c = COLORS[n.kind] || COLORS.app;
    const extra = n.routes ? `<p class="small"><b>Routes</b> /api/${n.routes.map(esc).join(' · ')}</p>` : '';
    return `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${n.kind === 'data' ? 26 : 12}" fill="${c.fill}" stroke="${c.stroke}" stroke-width="2"/>` +
      `<foreignObject x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}"><div xmlns="http://www.w3.org/1999/xhtml" class="node${n.kind === 'person' ? ' center' : ''}">` +
      `<p class="t">${esc(n.title)}</p>${(n.lines || []).map((x) => `<p>${esc(x)}</p>`).join('')}${extra}</div></foreignObject>`;
  }).join('');
  return `<svg viewBox="-4 -8 ${map.width + 8} ${map.height + 16}" width="100%" role="img" aria-label="${esc(map.title)}" xmlns="http://www.w3.org/2000/svg">` +
    `<defs><marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#334155"/></marker>` +
    `<marker id="tail" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#334155"/></marker></defs>` +
    groups + nodes + links + '</svg>';
}

/** The whole page: self-contained, no scripts, prints to one landscape page. */
export function renderMapPage(map = MAP) {
  const key = Object.entries({ person: 'People', app: 'Our apps', data: 'Where data lives', service: 'Outside services' })
    .map(([k, label]) => `<span class="key"><i style="background:${COLORS[k].fill};border-color:${COLORS[k].stroke}"></i>${label}</span>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(map.title)}</title><style>
@page{size:landscape;margin:10mm}
*{box-sizing:border-box}body{margin:0;padding:24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;background:#fff}
h1{font-size:26px;margin:0 0 6px}.sum{max-width:1100px;color:#334155;margin:0 0 10px;line-height:1.45}
.meta{color:#64748b;font-size:13px;margin:0 0 14px}.keys{margin:0 0 16px}.key{display:inline-flex;align-items:center;gap:6px;margin-right:16px;font-size:13px;color:#334155}
.key i{display:inline-block;width:16px;height:12px;border:2px solid;border-radius:3px}
.node{padding:10px 12px;font-size:14px;line-height:1.35;height:100%;overflow:hidden}.node.center{text-align:center}
.node p{margin:0 0 5px}.node .t{font-weight:700;font-size:16px}.node .small{font-size:12px;color:#334155}
.data{max-width:1100px;margin:28px 0 0;font-size:14px;line-height:1.45;color:#1e293b}.data h2{font-size:22px;margin:0 0 6px}.data h3{font-size:16px;margin:18px 0 6px}.data h4{font-size:14px;margin:14px 0 4px;color:#334155}
.data ul{margin:0;padding-left:20px}.data table{border-collapse:collapse;width:100%}.data th{text-align:left;font-weight:600;font-family:ui-monospace,Menlo,monospace;font-size:12.5px;padding:5px 12px 5px 0;vertical-align:top;width:34%;color:#0f172a}.data td{padding:5px 0;border-top:1px solid #e2e8f0}.data tr:first-child td{border-top:0}
@media print{body{padding:0}.sum{font-size:12px}.data{page-break-before:always}}
</style></head><body>
<h1>${esc(map.title)}</h1>
<p class="sum">${esc(map.summary)}</p>
<p class="meta">Checked against the code on ${esc(map.checked)} · source: frontrow-manager/api/_system-map.js · super admins only</p>
<div class="keys">${key}</div>
${renderSvg(map)}
${renderData()}
</body></html>`;
}
