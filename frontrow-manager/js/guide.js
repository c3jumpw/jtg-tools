/* The MKC Core tour and picture guide.
 *
 * Each step is one slide of the first-sign-in tour and one card on the Guide
 * page. `min` is the lowest role that sees it (RANK below), `route` is where
 * "Show me" goes, and the picture is guide/<id>.jpg, retaken from invented
 * sample data by tools/guide/make.js on every change (see tools/README.md).
 *
 * Add a step when you add a screen, a client tab, a Settings section or a
 * pop-up, with `since` set to the day it goes live. `covers` names what it
 * explains; npm test fails when something in the app has no step.
 */

export const RANK = { supervisor: 1, account_manager: 2, manager: 3, super_admin: 4 };

export const GUIDE_DECKS = [
  { id: 'start', title: 'Getting started' },
  { id: 'clients', title: 'Working with clients' },
  { id: 'admin', title: 'Running MKC Core' },
  { id: 'settings', title: 'Admin Console (super admins)' }
];

export const GUIDE_STEPS = [
  {
    id: 'welcome', deck: 'start', min: 1, route: '#/clients', since: '2026-12-07', covers: [],
    title: 'Welcome to MKC Core',
    body: 'MKC Core is the MKC team’s app: your work and projects, plus the updates clients see in their Frontrow portal. This short tour shows what your role can do. Open it again any time from Guides in the menu.'
  },
  {
    id: 'dashboard', deck: 'start', min: 1, route: '#/dashboard', since: '2026-12-07', covers: ['nav:dashboard'],
    title: 'Your Dashboard',
    body: 'Where to start each day: clients whose update is due or overdue, unread client messages, updates waiting for review, and tasks waiting on clients. Managers also see how each team member is doing.'
  },
  {
    id: 'clients', deck: 'start', min: 1, route: '#/clients', since: '2026-12-07', covers: ['nav:clients'],
    title: 'Your accounts',
    body: 'Accounts, grouped by organization and branch. Each one is the CRM account and its client portal in one place. Managers and super admins see every account; account managers and advisors see the accounts assigned to them. Search, then open an account.'
  },
  {
    id: 'client-portfolio', deck: 'clients', min: 1, route: '#/clients', since: '2026-12-22', covers: ['tab:portfolio', 'client-portfolio'],
    title: 'A client’s portfolio',
    body: 'Every account has a Portfolio: the work done for it, month by month, for the client and the account’s team. Drafts come in on their own: finished Work in the account’s lists (Where Work Comes From), the assistants’ strategies and reports for it, and new files in its GitHub folder: each account has its own private repository, or brings its own (pictures an email shows come in inside it, and a folder inside a month is one project). In To Review, open each piece and say what it did for the client, then publish them together, or hide what isn’t worth showing. A piece with no picture can ask the creative assistant for one: Needs a Visual makes them a Work task, done when the picture is saved on the piece or in the account’s repository under the name the task gives. Each Monday the team is reminded; clients who chose an email for every update get one when pieces are published.'
  },
  {
    id: 'client-portfolio-view', deck: 'clients', min: 1, route: '#/clients', since: '2026-12-22', covers: [],
    title: 'What the client sees',
    body: 'Client View is the account’s Portfolio page in their portal: the year in numbers, then each month grouped by value: Strategy & planning, Creative, Campaigns & content, Systems & setup, Reports & meetings, and the tasks done. Work without a picture (a strategy, a setup, a report) gets a designed cover with what it did, so it shows its value next to the flyers. A piece opens in a viewer with its pictures, email or file.'
  },
  {
    id: 'client-statement', deck: 'clients', min: 3, route: '#/clients', since: '2026-12-26', covers: ['tab:statement', 'client-statement'],
    title: 'A project’s statement',
    body: 'Statement is an optional page for a client: one project’s finished work, item by item, with what was agreed, billed and paid. Start a project from its deal and choose how the money works: a lump sum, as you go, monthly or courtesy. Add items as they’re finished (one at a time, a pasted list, or from the Portfolio), check them in To Review and publish. The digital team’s assistants can add drafts there too, marked with who added them and a team note; the price and the publishing stay with you. Agreed Money holds the price, deposit, months, extras and credits. Only an agreed amount ever counts as owed, and an amount the client has seen stays as it was. Share the project and turn statements on for the account, then send its link with your updates: it never changes. It isn’t an invoice; a line can carry the number and link of the real one.'
  },
  {
    id: 'client-statement-view', deck: 'clients', min: 3, route: '#/clients', since: '2026-12-26', covers: ['deal-statement'],
    title: 'What the client sees on a statement',
    body: 'Client View is the statement as the client sees it: the balance first, then what was agreed, then every finished item, latest first or by section, with new ones marked. It never shows drafts, the deal or its stage, or your own estimate on included work. In the Pipeline, a deal’s page shows the project it became with what’s agreed, paid and due, or a button to start one.'
  },
  {
    id: 'client-updates', deck: 'clients', min: 1, route: '#/clients', since: '2026-12-07', covers: ['tab:updates'],
    title: 'A client’s updates',
    body: 'Everything published to the client, plus drafts and updates in review. “With the client” shows how many people opened each one, whether a task is done, and new messages.'
  },
  {
    id: 'composer', deck: 'clients', min: 2, route: '#/clients', since: '2026-12-07', covers: ['view:compose'],
    title: 'Write an update',
    body: 'Paste your notes, or Pull From the CRM to start from the client’s recent calls, emails and tasks. Choose how visual and detailed the page should be, Copy prompt into Gemini, Claude or ChatGPT, and paste the page it writes. Gemini can suggest a title and write the summary.'
  },
  {
    id: 'publish', deck: 'clients', min: 2, route: '#/clients', since: '2026-12-07', covers: ['publish-dialog'],
    title: 'Publish, and tell the client',
    body: 'Publishing can email the client’s people, with a short note from you (Gemini can write it), and sends a notification to those who turned that on in their portal’s Settings. People who chose a weekly summary or no emails aren’t emailed. Clients that need review get “Submit for review” instead.'
  },
  {
    id: 'conversation', deck: 'clients', min: 1, route: '#/dashboard', since: '2026-12-07', covers: ['client-panel'],
    title: 'With the client',
    body: 'On a published update: who opened it and when, whether a task was marked done, and the conversation. Clients ask questions under each update; reply here (Gemini can draft it) and they get it by email too.'
  },
  {
    id: 'review', deck: 'admin', min: 3, route: '#/dashboard', since: '2026-12-07', covers: ['review'],
    title: 'Review before publishing',
    body: 'For clients set to need review, account managers submit updates instead of publishing. Managers approve and publish, or send them back with a note; everyone involved gets an email.'
  },
  {
    id: 'client-people', deck: 'clients', min: 1, route: '#/clients', since: '2026-12-07', covers: ['tab:people'],
    title: 'People',
    body: 'The client’s contacts who can sign in to the portal. Account managers and up add people and send set-up links.'
  },
  {
    id: 'client-staff', deck: 'clients', min: 1, route: '#/clients', since: '2026-12-08', covers: ['tab:staff'],
    title: 'Staff',
    body: 'Who at MKC works on this client, which decides the clients account managers and advisors see. People assigned on the account’s CRM record are added by themselves; managers can add others here.'
  },
  {
    id: 'client-settings', deck: 'clients', min: 3, route: '#/clients', since: '2026-12-07', covers: ['tab:settings'],
    title: 'Client settings',
    body: 'Organization, branch, colours and whether the client is on. Also its update rhythm (weekly, every two weeks or monthly), whether updates need review, and whether a monthly report draft is started for it.'
  },
  {
    id: 'portal-users', deck: 'clients', min: 1, route: '#/accounts', since: '2026-12-07', covers: ['nav:accounts'],
    title: 'Portal Users',
    body: 'Every client contact who can (or could) sign in to a portal, and when they last did. Formerly called Client accounts.'
  },
  {
    id: 'prompts', deck: 'clients', min: 1, route: '#/prompts', since: '2026-12-07', covers: ['nav:prompts'],
    title: 'Templates & Prompts',
    body: 'Templates are messages you send often, ready to go: the client portal invite for each organization you work in, with its sign-in link. Copy the message or the link, or type an email address and MKC Core sends it in the organization’s colours; type a phone number and MKC Core texts it from your Quo line (without one, your phone’s messages app opens with the text ready). Below are the prompts that turn rough notes into a polished update, task or guide in Gemini, Claude or ChatGPT.'
  },
  {
    id: 'work', deck: 'admin', min: 3, route: '#/work', since: '2026-12-11', covers: ['nav:work'],
    title: 'Work: tasks and projects',
    body: 'Your tasks and lists in MKC Core, arranged as Space › Folder › List. The sidebar shows the spaces you can see, their folders (open one to see its lists) and how many items are open in each list; Lightbulb lists fold away at the bottom of each space, since ideas get their own tool. + New makes a list, a folder or (for super admins) a space; a list’s ⋯ menu moves it into a folder. « at the top of the sidebar hides it for more room. Search, at the top of the sidebar or with Ctrl K (⌘K on a Mac), finds Work items and Sales records. Open a list as a list, a board or a calendar: rename items and change assignees, priority, due date and status right in the list, group and sort, tick several items to change them together, save the filters you use most as a view, drag cards across the board or to another day. Click an item and it opens in a panel beside the list, with its checklist, time, sub-items, custom fields, repeats, linked CRM records and comments. Super admins choose who works in a space with Team Members in the space’s ⋯ menu: in a shared space, which account managers and supervisors (managers see every shared space); in a private space, exactly who, of any role (assistants too), since only its members and super admins see it. Tick Members only there and super admins who aren’t on it stop seeing it as well, everywhere in MKC Core; such a space is marked Members only, and keeps at least one super admin to manage it. The Super Admin space stays super admins only.'
  },
  {
    id: 'my-work', deck: 'admin', min: 3, route: '#/work', since: '2026-12-14', covers: [],
    title: 'My Work: run the day',
    body: 'My Work opens on Today. Pick up to five things for today with ☆ and they sit at the top as your lineup. Anything overdue shows as one line with Review one by one and Move all, instead of filling the page. The Next 14 days chart shows how much is due each day: click a day to see and move it, drag one day onto another, or spread a heavy day over the week. Each row has its own ⋯ to move it to today, tomorrow, this week, next week or a day you pick. Beside it, super admins see the decisions waiting on them, routines (repeating items and today’s Daily Sync), the digital team and the office’s tasks for them, so assistants’ paperwork never fills the list. Upcoming lists what’s ahead day by day, Delegated what you gave to others, Done what you closed in the last two weeks, and Calendar a month you can drag on.'
  },
  {
    id: 'my-work-inbox', deck: 'admin', min: 3, route: '#/work/t/inbox', since: '2026-12-14', covers: [],
    title: 'Unscheduled: give everything a day',
    body: 'Anything assigned to you with no due date waits in Unscheduled, out of Today and Upcoming. (It used to be called Inbox; the one Inbox now is for messages.) Give it a day with Today, This week or Next week, or put it away for Someday, which keeps it on file without nagging you. Sort them one at a time goes through the lot with the keyboard: T today, W this week, N next week, S someday, L lineup, K skip.'
  },
  {
    id: 'work-item-tools', deck: 'admin', min: 3, route: '#/work', since: '2026-12-15', covers: ['work-item-more', 'work-item-expand', 'work-item-status'],
    title: 'An item, with fewer buttons',
    body: 'An item’s tools sit in its top right corner: ⋯ holds Watch, Duplicate, Move to Another List and Delete, which puts it in the Trash; the arrows turn the side panel into a window in the middle of the page and back (MKC Core remembers which you like); × closes it, and so does Esc or a click on the page beside it. Its status is under the title, in its color; click the title to rename it.'
  },
  {
    id: 'email-ok', deck: 'admin', min: 4, route: '#/work/t/input', since: '2026-12-23', covers: ['ask-email'],
    title: 'Emails the assistants write wait for you',
    body: 'When an assistant writes to a client, the email waits in Needs Input with who it’s from, who gets it and every word. Send It sends it as it stands. Change it first lets you edit it, and Don’t Send stops it; add why, and the assistant sees that. Nothing an assistant writes reaches a client without this. If an email can’t go, it stays here with the reason.'
  },
  {
    id: 'office-yes', deck: 'admin', min: 4, route: '#/work/t/input', since: '2026-12-28', covers: ['ask-gate'],
    title: 'Go-lives wait for MK’s yes here',
    body: 'When an assistant wants to put something live, change access or do anything hard to undo, it asks first. MK sees that request here, in Needs Input, with what will change and when the request runs out, so everything is answered in one place. Yes, Go Ahead records the yes in the office, where the assistant picks it up; No stops it, and Add a Note says why. What is hard to undo asks once more. Only MK sees these, signed in as MK. It can’t be undone here, because the assistant may act on it right away.'
  },
  {
    id: 'needs-input', deck: 'admin', min: 3, route: '#/work/t/input', since: '2026-12-22', covers: ['mywork-input', 'work-ask'],
    title: 'Needs Input: answer in a tap',
    body: 'Everything waiting on you is under My Work → Needs Input, one question at a time: who asks, what to decide, and what helps you decide. Tap a choice, Yes or No, or write a reply; Next shows the one after. Not Now brings a question back on a morning you pick, and Skip closes it: an assistant won’t ask again unless something changes. The assistants together may send MK at most five questions a day, and two more if they’re due that day; the rest wait in a list on the task. Undo is under Answered Lately until someone has acted on it. The same card sits at the top of the task. Pass It On makes a private link for someone who isn’t in MKC Core: they see only the words you write for them, answer without an account, and you choose whether to use what they say.'
  },
  {
    id: 'ask-take', deck: 'admin', min: 3, route: '#/work/t/input', since: '2026-12-23', covers: ['ask-take'],
    title: 'I’ll Do It: a question becomes your task',
    body: 'When the answer is that you’ll handle it, tap I’ll Do It and pick a day. It becomes a task of yours in My Work, on the same list as the question, so whoever sees that task sees yours. The assistant is told it’s yours and not to do it for you; leave the box ticked and it gets things ready first, like the draft or the link, and adds them to your task. You’re reminded the morning it’s due, and when you mark it done, the assistant carries on. Undo, under Answered Lately, takes the task away too.'
  },
  {
    id: 'work-log', deck: 'admin', min: 3, route: '#/work', since: '2026-12-22', covers: ['work-log', 'work-add'],
    title: 'Ask for Input, and the activity log',
    body: 'On a task, Ask for Input asks one question of someone on the team or outside, with choices, a yes or no, or their own words. The other buttons beside it add a checklist, a sub-item or time; a part shows once it holds something. The Activity Log keeps everything that happened, newest first: each note says its point and its next step, Full Note opens the rest, and repeated reminders fold behind the newest one. On a phone, Details holds the priority, dates, people and tags.'
  },
  {
    id: 'work-description', deck: 'admin', min: 3, route: '#/work', since: '2026-12-22', covers: ['work-description'],
    title: 'Descriptions you can read at a glance',
    body: 'A description shows formatted: headings, bold, bullets, numbers, checklists you can tick, tables, separators, and links as short names like “Canva design”. Tap the text, or Edit, to change it. The buttons above add the formatting for you; it saves when you click away, or with Done, and Cancel puts it back. Add pictures with the picture button, by pasting a screenshot or by dropping files in; tap one to see it large, and again for full size. PDFs can be added the same way. Only people who can see the item can open its pictures. Assistants write in the same format.'
  },
  {
    id: 'work-dashboard', deck: 'admin', min: 3, route: '#/work', since: '2026-12-27', covers: ['work-dashboard', 'work-dashboard-on', 'work-dashboard-edit', 'work-milestones', 'work-timeline', 'work-progress'],
    title: 'A dashboard for a big project',
    body: 'A project can have its own dashboard: the goal and end date, how much is finished, what waits on MK, what’s blocked and what was finished lately, all read from the project’s own items. A manager or super admin turns it on with Add a Dashboard in the project’s ⋯ menu and picks up to six numbers. Core counts most of them, or you type one with the day it was true. The project then opens on it, with List, Board and Calendar beside it. Everyone who can open the project sees it. Up to five milestones put it on a timeline. Any other list shows how much of it is finished, above its items.'
  },
  {
    id: 'work-big', deck: 'admin', min: 3, route: '#/work/big', since: '2026-12-29', covers: ['work-big', 'work-big-nav', 'work-big-add', 'work-big-suggested'],
    title: 'Big Projects',
    body: 'The few projects that matter most, five at most, on one timeline against today. Each has a goal, an end date and three to five milestones. A milestone can count the work in a list or everything with one label: when that work is finished, so is the milestone, and nobody updates it by hand. Done, On pace and Late come from the days and the work. Add a Big Project picks a list you already have; nothing moves, and you can start from another project’s milestones. Under them, Core and your assistants suggest what looks like a big project, by one short test, and you say yes or no.'
  },
  {
    id: 'notebook', deck: 'admin', min: 1, route: '#/work', since: '2026-12-23', covers: ['tab:notebook', 'notebook-tab', 'notebook-start', 'notebook-add', 'notebook-old'],
    title: 'Notebooks: the things worth keeping',
    body: 'Leads, contacts, deals, accounts, CRM tasks and Work items each have a Notebook tab. Tap + and it opens with the pages that kind of entry needs. Activity tells the story; the notebook keeps the meeting notes, plans, prompts and files, and nothing in it sends a notification or adds to the activity. Everyone who can open the entry shares its notebook. The + beside its name adds another, shared or only yours. When a lead becomes a contact, its notebook goes along, and a deal’s notebook shows on its account. A record with a notebook from before MKC Core offers to bring it in.'
  },
  {
    id: 'notebook-write', deck: 'admin', min: 1, route: '#/notebooks', since: '2026-12-23', covers: ['notebook-page', 'notebook-page-more', 'notebook-versions', 'notebook-copy'],
    title: 'Writing a page',
    body: 'Tap the words to change them; it saves as you type. The buttons make headings, lists, checklists, tables and code, and add pictures and any file up to 50 MB; on a phone they sit on the keyboard. Typing / lists everything you can add, and what you paste from Google Docs, ClickUp or a web page keeps its formatting. Add a Page offers a blank page, a meeting, a plan, a process, a prompt (with a Copy button) or media and copy. ⋯ has Past Versions, Move, Pin and Show on Another Entry.'
  },
  {
    id: 'notebook-export', deck: 'admin', min: 1, route: '#/notebooks', since: '2026-12-23', covers: ['notebook-more', 'notebook-export'],
    title: 'Export a page, a section or a selection',
    body: 'Export, in the notebook’s ⋯ menu or a page’s, makes a PDF, a web page or Markdown from the pages you tick. Ticking a section takes the pages under it. Pictures go in; tick Put the Attached Files in Too for a ZIP with the rest. On a phone it opens the share sheet, to save or send. Pages nobody has written on stay out.'
  },
  {
    id: 'notebooks', deck: 'admin', min: 1, route: '#/notebooks', since: '2026-12-23', covers: ['nav:notebooks'],
    title: 'Every notebook in one place',
    body: 'Notebooks, in the menu, shows pinned pages, the latest ones and your private notebooks, and finds any word in any page you may open, meeting transcripts too. Search (Ctrl K) finds pages as well. You only ever see notebooks on entries you can open.'
  },
  {
    id: 'work-colors', deck: 'admin', min: 3, route: '#/work', since: '2026-12-15', covers: ['work-colors'],
    title: 'Colors for spaces, lists and statuses',
    body: 'A space’s ⋯ menu has Colors: pick a color for the space (super admins), each folder and list, and each status of a list; a list’s ⋯ menu has Colors & Statuses for that one list. The sidebar’s dots, My Work’s rows and every status dropdown use them, so lists and statuses are easy to tell apart. ∅ goes back to the default.'
  },
  {
    id: 'work-room', deck: 'admin', min: 3, route: '#/work', since: '2026-12-15', covers: ['work-fold', 'work-resize'],
    title: 'More room on a desktop',
    body: 'Fold at the foot of the menu folds it down to its icons, and « at the top of Work’s spaces list hides it (☰ Spaces & Lists brings it back). Drag the edge of the spaces list to make it wider or narrower; double-click the edge to put it back. MKC Core remembers all three in this browser.'
  },
  {
    id: 'work-fold-all', deck: 'admin', min: 1, route: '#/work', since: '2026-12-29', covers: ['work-fold-all'],
    title: 'A shorter Spaces & Lists menu',
    body: 'In Work’s Spaces & Lists menu, the arrow beside a space folds it to one line, and a folder folds from its name. Open All and Fold All do every one at once. A folded space or folder shows how many items are open inside, and the list you’re on always stays in view. MKC Core remembers what you folded in this browser.'
  },
  {
    id: 'mobile-more', deck: 'start', min: 1, route: '#/dashboard', since: '2026-12-15', covers: ['mobile-more'],
    title: 'The menu on a phone',
    body: 'On a phone the menu is a row of icons at the bottom: My Work, Leads, Accounts and Search (what your role uses), and More for everything else, in its groups, with Admin Console and Sign Out.'
  },
  {
    id: 'work-folders', deck: 'admin', min: 3, route: '#/work', since: '2026-12-14', covers: [],
    title: 'Folders and new spaces',
    body: 'A space’s page shows its lists folder by folder. Managers make folders with New Folder in the space’s ⋯ menu (or + New in the sidebar), rename or archive an empty one, add a list straight into a folder with + List here, and move a list with Move to a Folder in its ⋯ menu. Super admins add spaces from + New › Space; a private space is seen by super admins only. Nothing is imported empty: make lists and folders as the work needs them.'
  },
  {
    id: 'work-archived', deck: 'admin', min: 3, route: '#/work', since: '2026-12-14', covers: ['work-archived'],
    title: 'Archiving a project',
    body: 'When a project is finished, a manager or super admin opens it and chooses Archive project. Only a project with nothing open can be archived; it leaves Work with its items, and nothing is deleted. The space’s Archived button lists its archived projects, each with Restore. Projects marked Office desk stay even while they’re empty: the office’s assistants file their work there.'
  },
  {
    id: 'sales', deck: 'admin', min: 3, route: '#/leads', since: '2026-12-12', covers: ['nav:leads', 'nav:contacts', 'nav:crm-tasks'],
    title: 'Sales & Operations: the CRM in MKC Core',
    body: 'Leads, Contacts, Accounts and CRM tasks are the CRM’s own records, so the CRM and MKC Core always agree. Search a list (press / to jump to the search box), filter by status, by who it’s assigned to or by when its next action is due (the overdue count shows those at a click, and Clear filters starts over), click a column’s heading to sort by it, save the filters and sort you use most as a named view under Views, change a record’s status, priority and next action or due date right in the list or tick several to change them together, and click a record to open it in a panel beside the list for its details, activity and related records, so you keep your place (Escape, × or a click on the page beside it closes it; the arrows by × open it as a window). Every list also opens as a board, with a column for each status: use List and Board above the list, and drag a card to change its status. Changes save in MKC Core first and reach the CRM moments later.'
  },
  {
    id: 'mywork-events', deck: 'admin', min: 3, route: '#/work/t/calendar', since: '2026-12-23', covers: ['mywork-events', 'mywork-new-event'],
    title: 'Events in My Work',
    body: 'My Work → Calendar shows your events beside what’s due, a month at a time. Tap an event for its place, guests, notes and a Join button; Edit changes it, and on a computer you can drag it to another day. New Event adds one: a time or all day, where or a link, when to remind you, and which space sees it. Everyone’s shows the rest of what your spaces hold. If your Google Calendar is connected, what you save here is on it at once. Guests are only emailed when you tick the box.'
  },
  {
    id: 'mywork-schedule', deck: 'admin', min: 3, route: '#/work', since: '2026-12-23', covers: ['mywork-schedule'],
    title: 'Today’s schedule',
    body: 'Today starts with what’s on: each event with its time and place, a Join button for calls, and a line for tomorrow. What’s over fades, and what’s on now says Now. Tap one for its guests and notes. It shows once you have an event, or your Google Calendar is connected.'
  },
  {
    id: 'mywork-calendar', deck: 'admin', min: 3, route: '#/work', since: '2026-12-15', covers: ['mywork-calendar'],
    title: 'My Work in any calendar app',
    body: 'Calendar link at the top of My Work makes a private link for Google, Apple or Outlook Calendar: your open items with a due date, each on its day and linking back here. It’s shown once; make a new one any time and the old one stops, or stop it. Anyone with the link can see those titles, so keep it to yourself.'
  },
  {
    id: 'mywork-sales', deck: 'admin', min: 3, route: '#/work', since: '2026-12-15', covers: ['mywork-sales'],
    title: 'Sales in My Work',
    body: 'My Work’s Today now has a Sales card, the CRM’s Today and Action Hub: the leads, contacts and deals assigned to you whose next action date has come (late ones in red, with their next action), and your CRM tasks due this week. Super admins also see the ones nobody is assigned to, so nothing falls through. Click one to open it.'
  },
  {
    id: 'sales-changes', deck: 'admin', min: 3, route: '#/pipeline', since: '2027-01-01', covers: ['sales-changes'],
    title: 'See what a change was',
    body: 'Each save on a deal, lead, contact or account is one line in its activity, and the line says what matters: amounts, statuses, the close date and the next action date, old to new. Smaller edits are grouped, like “Contact info updated (phone, email)”. Open the line for every field it changed, with what it said before. Long text, like Details, says only that it was edited. Lines from before this was added still say “Profile updated”. Clients never see any of it.'
  },
  {
    id: 'sales-edit', deck: 'admin', min: 3, route: '#/contacts', since: '2026-12-15', covers: ['sales-edit'],
    title: 'Edit a record',
    body: 'Edit on a record changes its name, any of its fields (with their choices) and its details, as the CRM’s entry window does. The activity gets one line that says what changed, like “Opportunity $500 → $750 · Contact info updated (3 fields)”. Open the line for every field, old to new. Emptying a field clears it.'
  },
  {
    id: 'sales-message', deck: 'admin', min: 3, route: '#/leads', since: '2026-12-15', covers: ['sales-message'],
    title: 'Message a lead, contact or deal',
    body: 'Message, at the top of a record, is where the CRM’s CRM Actions now live. Choose who to send to: a phone number gets a text from your Quo line, an email address an email with your name. Start from one of the CRM’s templates (filled in from the record and your profile), let AI write one, or follow up on the recent activity. Fill in any [bracketed] parts, then send now or schedule it. Every message is logged on the record.'
  },
  {
    id: 'message-templates', deck: 'admin', min: 4, route: '#/prompts', since: '2026-12-15', covers: ['message-templates'],
    title: 'Message templates',
    body: 'Templates & Prompts lists the message templates the Message button starts from: the CRM’s own, for Leads and Contacts and for the Pipeline. Super admins add, edit and switch them off. Fields in {{ }} fill in from the record and the sender’s profile, including each person’s booking links.'
  },
  {
    id: 'inbox', deck: 'admin', min: 3, route: '#/inbox', since: '2026-12-15', covers: ['nav:inbox'],
    title: 'Inbox: texts, calls and voicemails',
    body: 'The Inbox, under Sales & Operations, is where the CRM’s Activity Inbox now lives. Texts, calls (with Quo’s call summary) and voicemails arrive from Quo as they happen, one conversation per number, matched to the lead, contact or deal with that phone number. You see your own Quo line, any line shared with you, and anything about the records assigned to you. Log on Record puts the conversation in the record’s history; New Lead makes a lead from an unknown number; Link to Record picks another record; Suggest lets AI say which to do. Reply texts back from the same line. Done clears it from Needs You; Archive puts it away. The number beside Inbox in the menu is what’s waiting on you.'
  },
  {
    id: 'inbox-lines', deck: 'admin', min: 4, route: '#/inbox/lines', since: '2026-12-15', covers: ['inbox-lines'],
    title: 'Lines & Quo',
    body: 'Super admins: Lines & Quo, at the top of the Inbox, connects MKC Core to Quo (a webhook in your Quo account; its signing key stays on the server) and lists the account’s numbers. Each line belongs to whoever has it as the Quo line on their profile; Share lets other managers see a line and reply from it, such as a main office number. Send Test checks that Quo can reach MKC Core: the time of the last event updates when it lands.'
  },
  {
    id: 'capture', deck: 'admin', min: 3, route: '#/work', since: '2026-12-15', covers: ['capture'],
    title: 'Capture: say what happened',
    body: 'Capture, under the menu (the round button on a phone), is the CRM’s assistant and Quick Capture in one. Say or type what happened, like “Called Dana at Brightside, wants a quote for three sites, follow up Thursday”, and AI turns it into notes on the right records, CRM tasks, next action dates and new leads, or catches you up on someone. Each one shows the record it matched: change anything, untick what’s wrong, then Save. Nothing is saved before that, and a new lead who’s already in MKC Core is flagged so there are no duplicates.'
  },
  {
    id: 'sales-summarize', deck: 'admin', min: 3, route: '#/leads', since: '2026-12-15', covers: ['sales-summarize'],
    title: 'Summarize a record',
    body: 'Summarize, beside a record’s Activity, catches you up in a few lines: where things stand, the last contact and what was said, anything promised, and the next step with its date. It reads only the record’s fields and history, so check anything important against the history itself.'
  },
  {
    id: 'sales-move', deck: 'admin', min: 3, route: '#/leads', since: '2026-12-15', covers: ['sales-move'],
    title: 'Move a lead to Contacts',
    body: 'Move to Contacts, in a lead’s ⋯ menu, asks what the person is (client, supporter, partner…) and moves the same record, with its history, fields and links, as the CRM does. A lead that isn’t a fit stays in Leads as Churned/Disqualified. It needs an email or phone first.'
  },
  {
    id: 'sales-close', deck: 'admin', min: 3, route: '#/pipeline', since: '2026-12-15', covers: ['sales-close'],
    title: 'Close a deal won or lost',
    body: 'Closed Won, in a deal’s ⋯ menu, logs the CRM’s Closed/Won line (deposit, remaining balance, terms, date of service, invoice status, notes), fills its Deposit Amount, Remaining Balance and Invoice Status and sets it to Closed / Won. Closed Lost logs the reason and sets Closed / Lost. Tick Archive to archive the deal instead. Void the Deal is for one that’s called off or not being charged: it’s logged as voided and archived.'
  },
  {
    id: 'deal-message', deck: 'admin', min: 3, route: '#/pipeline', since: '2027-01-01', covers: ['deal-message'],
    title: 'Tell the client when a deal closes',
    body: 'Closing a deal as won or lost opens a message to the client, already drafted. Choose a text or an email, pick a reason if there is one, like “We waived the cost”, and change any of the words. Nothing goes out unless you press Send; Don’t Send leaves the deal closed and tells nobody. Message to the client, in the close window, picks which message, or none. A voided deal starts on none. Moving a deal to Closed from the list or the board offers it too. Changing several at once never does.'
  },
  {
    id: 'status-messages', deck: 'admin', min: 4, route: '#/prompts', since: '2027-01-01', covers: ['status-messages'],
    title: 'Choose which statuses offer a message',
    body: 'When a Status Changes, in Templates & Prompts under Message Templates, lists every status of your deals, leads, contacts and accounts. Each one stays quiet, or offers a message that starts from a template you pick. It starts with Closed / Won and Closed / Lost. An offer only opens the message: someone still reads it and presses Send.'
  },
  {
    id: 'sales-export', deck: 'admin', min: 3, route: '#/leads', since: '2026-12-15', covers: ['sales-export'],
    title: 'Download a list as a spreadsheet',
    body: 'Download CSV at the top of each Sales list saves every record in it, archived ones too, with all of their fields: dates as days, amounts as numbers, linked records by name. It opens in Excel or Google Sheets, and each download is recorded in the audit log.'
  },
  {
    id: 'sales-new', deck: 'admin', min: 3, route: '#/contacts', since: '2026-12-14', covers: ['sales-new'],
    title: 'New leads, deals, contacts, accounts and tasks',
    body: 'New lead (or deal, contact, account, CRM task) at the top of each Sales list makes a record: a name, a status and the list’s own fields, with their choices. New CRM task on a record makes a task linked to it, as the CRM links them.'
  },
  {
    id: 'pipeline', deck: 'admin', min: 3, route: '#/pipeline', since: '2026-12-12', covers: ['nav:pipeline'],
    title: 'Pipeline',
    body: 'Your open deals as a board by stage, with each stage’s total, or as a list. Drag a deal to another stage to move it. Turn on Show closed to see won and lost deals too.'
  },
  {
    id: 'sales-record', deck: 'admin', min: 3, route: '#/leads', since: '2026-12-12', covers: ['tab:crm'],
    title: 'A lead, deal, contact or account',
    body: 'It opens with what matters: a deal’s Opportunity amount and the latest note, then status and next action. Change the status or next action date, and log a call, email, meeting or note, just like the CRM’s Log Activity, setting the next action date in the same step. The arrows in the top right corner move through the list you came from, in the order it was filtered and sorted; Edit and the ⋯ menu are beside them. Related records link to each other, and New work item adds a task about this record to Work. An account’s CRM record is the Account tab on its Accounts page.'
  },
  {
    id: 'sales-link', deck: 'admin', min: 3, route: '#/pipeline', since: '2026-12-15', covers: ['sales-link'],
    title: 'Link records',
    body: 'Link a Record, under Related on any lead, contact, deal, account or CRM task, finds another record by name and joins the two through the CRM’s own field: a deal’s Main Contact or Associated Account, an account’s Deals, a CRM task’s related lead or deal. The link shows on both records and is logged. × beside a related record unlinks it; neither record is deleted.'
  },
  {
    id: 'client-chats', deck: 'admin', min: 3, route: '#/pipeline', since: '2027-01-01', covers: ['client-chats-add'],
    title: 'A client’s AI chats',
    body: 'Chats, beside an account, contact, deal or lead, lists the AI chats about that client, newest first, with one line on each. Click one to open it. Records linked to each other share their chats, so an account shows its deals’ too. New Claude Chat opens Claude with the client’s name already on the first line, which files the chat here the next time the office’s library is brought up to date. Add a Chat files one right away from its link. × takes a chat off the client; the chat itself stays. Only managers and super admins see this, never clients. A chat opens only for people who have it in Claude.'
  },
  {
    id: 'sales-conversations', deck: 'admin', min: 3, route: '#/leads', since: '2026-12-15', covers: ['sales-conversations'],
    title: 'A record’s conversations',
    body: 'Conversations, beside a lead, contact, deal or account, lists its texts, calls and voicemails from the Inbox, newest first, with how many are new or not logged yet. Click one to open it in the Inbox, to log it or reply. You see the ones your Inbox shows you.'
  },
  {
    id: 'leads-spam', deck: 'admin', min: 3, route: '#/leads', since: '2026-12-24', covers: ['leads-spam', 'sales-spam'],
    title: 'Keeping spam out of Leads',
    body: 'When leads in the list look like spam, a line above it says how many. Review shows each one with the reason, ticked; untick the real ones and move the rest. Mark as Spam, in a lead’s ⋯ menu, also keeps its sender out from then on. A new lead that is plainly spam goes to Trash, under Spam, by itself, and Not Spam brings it back.'
  },
  {
    id: 'portal-signin', deck: 'admin', min: 3, route: '#/accounts', since: '2026-12-24', covers: ['portal-activate', 'portal-unlinked'],
    title: 'Why someone can’t sign in to their portal',
    body: 'Portal Users says it in words: not linked to an account yet, or waiting on an account that is Pre-Deal or Inactive. Make Active, right there, turns the account on; Link to Client ties the person to one. People can sign in while their account is Active, and a change to an account or a contact reaches its portal at once.'
  },
  {
    id: 'requests', deck: 'admin', min: 3, route: '#/requests', since: '2026-12-07', covers: ['nav:requests'],
    title: 'Access Requests',
    body: 'People who asked for portal access from a sign-in page and confirmed their email. Each one gets a contact record with a note.'
  },
  {
    id: 'orgs', deck: 'admin', min: 1, route: '#/orgs', since: '2026-12-07', covers: ['nav:orgs'],
    title: 'My Organizations',
    body: 'The organizations you work in: managers and super admins see them all, account managers and advisors those of their assigned clients. Each has its own branded sign-in page; copy its link to share with clients. Nothing is changed here: super admins edit organizations in the Admin Console.'
  },
  {
    id: 'team-requests', deck: 'settings', min: 4, route: '#/team', since: '2026-12-15', covers: ['team-requests'],
    title: 'Profile changes to review',
    body: 'When a manager or team member changes their own details, it waits at the top of Team for a super admin: each field, what it was and what they asked for. Approve saves it on their profile; Decline leaves it as it was, with a note if you like. Either way they’re told, by email and push. The number beside Team in the menu is how many are waiting.'
  },
  {
    id: 'team-chat', deck: 'start', min: 4, route: '#/dashboard', since: '2026-12-27', covers: ['team-chat'],
    title: 'Team Chat',
    body: 'Team Chat, under Capture (in the top bar on a phone), is for talk and nudges between the team and the assistants. It opens over whatever page you’re on. Tag someone with @ and they get one notification for that room until they read it; everything else only raises the count. Rest on a message to reply or leave a reaction (on a phone, use its ⋯ menu); that menu also makes a task in Work, or asks a question on a linked task. A mark by each name says who’s here: green has the chat open, amber has MKC Core open, gray is out, and a purple ring is an assistant, which comes by on its own schedule. Tap the names at the top of a room to see everyone. Longer Text folds a prompt or a report under your message. A message or a reaction is never a yes: decisions stay in the question cards. You see the button once a super admin switches Team Chat on for you.'
  },
  {
    id: 'team-chat-access', deck: 'settings', min: 4, route: '#/team', since: '2026-12-27', covers: ['team-chat-access'],
    title: 'Team Chat: rooms and access',
    body: 'Rooms and Access, at the top of Team Chat, has a switch for each person and each assistant, and the rooms with who is in them. The switch opens the chat and nothing else in MKC Core, and works at once both ways. An assistant sees only messages from after it joined a room. A Grok bot runs on a computer all Grok bots share, so it can only join a room marked “shared computer”, where client names are refused. A bot outside Claude gets its own key in Admin Console → MKC Core → Connections; that key opens the chat alone. Wake-Ups, the third tab, starts a bot’s run when it’s tagged, and Duet can wake Pam any time within a daily limit; everything there is off until a super admin saves the bot’s address and key and switches it on. Plainly: the Claude assistants reach MKC Core through a database connection with full rights, so for them these limits are a rule they follow, not a wall.'
  },
  {
    id: 'team', deck: 'admin', min: 3, route: '#/team', since: '2026-12-07', covers: ['nav:team'],
    title: 'Team',
    body: 'Everyone who can use MKC Core: their position, role, main organization, phone and email. Super admins add people and change roles; everyone signs in with an emailed link.'
  },
  {
    id: 'assistants', deck: 'admin', min: 3, route: '#/assistants', since: '2026-12-16', covers: ['nav:assistants'],
    title: 'Assistants and their files',
    body: 'Assistants, under Team, lists each Digital Team assistant’s files: strategies, playbooks, reports and deliverables, with every version kept. The assistants save text files themselves from their Claude chats. Pictures and PDFs can’t travel that way, so Upload a File puts them in the assistant’s private file store, for MKC or for a client; a title the assistant already has becomes its next version. Click a file to open it (an uploaded file opens through a link that lasts five minutes).'
  },
  {
    id: 'team-member', deck: 'settings', min: 4, route: '#/team', since: '2026-12-15', covers: ['team-member'],
    title: 'A team member’s page',
    body: 'Super admins open anyone from Team. Overview shows their work, organizations, accounts and contact details. Details & Work edits their name, sign-in email (changing it signs them out), phone, position, department, type, status, dates, who they report to and the Quo line their template texts come from. Organizations & Accounts sets the organizations they’re part of, their main one, and the client accounts they see. Personal holds personal contact, birthday, time zone and an emergency contact; HR Notes are for super admins only, never the person.'
  },
  {
    id: 'changelog', deck: 'admin', min: 3, route: '#/changelog', since: '2026-12-07', covers: ['nav:changelog'],
    title: 'Change log',
    body: 'Every change to Frontrow, newest first. What’s new shows each person the changes that apply to them, once, the next time they sign in.'
  },
  {
    id: 'settings-orgs', deck: 'settings', min: 4, route: '#/admin/orgs', since: '2026-12-15', covers: ['settings:orgs'],
    title: 'Organizations and branches',
    body: 'Organizations are added and edited here, by super admins: the name, the sign-in page’s address, colours and logos, and each organization’s branches. Everyone else sees the organizations they work in, view-only, under My Organizations in the menu.'
  },
  {
    id: 'settings-roles', deck: 'settings', min: 4, route: '#/admin/roles', since: '2026-12-07', covers: ['admin-link', 'settings:roles'],
    title: 'Admin Console',
    body: 'Super admins open the Admin Console from the bottom of the menu. It holds who has access and the settings behind MKC Core and Frontrow. It opens on what each role can do, and who has it. Advisor is the read-only role (stored as supervisor).'
  },
  {
    id: 'settings-demo', deck: 'settings', min: 4, route: '#/admin/demo', since: '2026-12-07', covers: ['settings:demo', 'preview-bar'],
    title: 'Demo and testing',
    body: 'Set up the sample client and open its portal as the client in one click. Preview the Manager as a Manager, Account manager or Advisor; a bar at the top lets you stop.'
  },
  {
    id: 'settings-notify', deck: 'settings', min: 4, route: '#/admin/notify', since: '2026-12-07', covers: ['settings:notify'],
    title: 'Notifications',
    body: 'Team-wide email settings: whether “email the client” starts ticked, which day weekly summaries go out, due-update reminders for the team, the day monthly report drafts start, and a morning email of each person’s Work items that are overdue or due today.'
  },
  {
    id: 'notify-preview', deck: 'settings', min: 4, route: '#/admin/notify', since: '2026-12-14', covers: ['work-email-preview'],
    title: 'Preview the morning Work emails',
    body: 'Before switching the morning Work email on, Preview today’s Work emails shows who would get one today and exactly what it would say, plus any items due with nobody assigned. Nothing is sent from the preview.'
  },
  {
    id: 'settings-ai', deck: 'settings', min: 4, route: '#/admin/ai', since: '2026-12-07', covers: ['settings:ai'],
    title: 'AI drafting',
    body: 'Choose the Gemini level used for writing help (Free, Standard or Premium), see the model behind each, and check whether Google accepts the key, with steps to fix it if not.'
  },
  {
    id: 'settings-core', deck: 'settings', min: 4, route: '#/admin/core', since: '2026-12-10', covers: ['settings:core'],
    title: 'MKC Core',
    body: 'MKC’s own copy of the CRM lists and the MKC office’s team lists from ClickUp, with every comment. See what is copied and when, how many Sales changes are waiting to reach ClickUp, copy now, and check that ClickUp sends changes as they happen.'
  },
  {
    id: 'core-keys', deck: 'settings', min: 4, route: '#/admin/core', since: '2026-12-15', covers: ['core-keys', 'core-key-make', 'core-key-show', 'core-key-revoke'],
    title: 'Connections: keys for other MKC services',
    body: 'Connections lists the keys other MKC services use to reach MKC Core: the CRM’s web-form intake, and the forms and booking pages once they point here. Make a key shows it once, with where to paste it; MKC Core keeps only a fingerprint and shows the key’s last four characters and when it was last used. Making a new key stops the old one; Revoke stops it at once.'
  },
  {
    id: 'core-cutover', deck: 'settings', min: 4, route: '#/admin/core', since: '2026-12-15', covers: ['core-cutover'],
    title: 'Retiring the CRM',
    body: 'Retiring the CRM, at the top of Admin Console → MKC Core, is the cut-over checklist: Quo connected, Quo lines and booking links on profiles, the CRM’s intake asking MKC Core first, the five CRM lists moved here, MKC Core ready for the sites’ forms and bookings (with Systeme.io), the sites pointed here, and the CRM closed. Each step is checked live from MKC Core; the last ones happen outside it. Secrets are only ever shown as set or not set.'
  },
  {
    id: 'core-refused', deck: 'settings', min: 4, route: '#/admin/core', since: '2026-12-15', covers: ['core-refused'],
    title: 'Changes ClickUp refused',
    body: 'When ClickUp says no to a change made in Sales (a status its list doesn’t have, say), it’s listed under Copy of ClickUp work with its record and ClickUp’s reason. MKC Core shows ClickUp’s version meanwhile. Try again sends it once more; Drop lets ClickUp’s version stand. A change a later one has replaced can only be dropped.'
  },
  {
    id: 'core-homes', deck: 'settings', min: 4, route: '#/admin/core', since: '2026-12-14', covers: ['core-homes', 'core-leave', 'core-strays', 'core-leave-crm'],
    title: 'Moving lists off ClickUp',
    body: 'Take It Off ClickUp, at the top of Admin Console → MKC Core, moves the CRM’s lists here in one press: from then on new leads, contacts, deals and tasks are made in MKC Core only, and the old CRM app is no longer up to date. Where each list lives shows every copied list, and whether it lives in ClickUp or in MKC Core. Move off ClickUp moves one list here: MKC Core stops copying it, changes made here stay here, and ClickUp keeps its copy as the archive. An edit someone still makes in ClickUp is listed as a ClickUp edit, to bring in or dismiss. Back to ClickUp undoes the move and sends the changes made here.'
  },
  {
    id: 'core-import', deck: 'settings', min: 4, route: '#/admin/core', since: '2026-12-17', covers: ['core-import', 'core-import-start'],
    title: 'Bringing a ClickUp space into Work',
    body: 'Bring a ClickUp space into Work, in Admin Console → MKC Core, copies a whole ClickUp space into a private Work space: its folders, lists, tasks and sub-tasks with their statuses, dates, assignees (matched by email), custom fields, checklists and comments. Bring a Space In asks which space, who is on it, and whether it is members-only. It only reads ClickUp and runs on MKC Core’s server in the background; the card shows how far it is, with counts only. Bring In Changes (or the nightly tick box) adds what is new and updates what changed in ClickUp, and keeps anything edited in MKC Core. Files and Docs stay in ClickUp.'
  },
  {
    id: 'settings-map', deck: 'settings', min: 4, route: '#/admin/map', since: '2026-12-07', covers: ['settings:map'],
    title: 'System map',
    body: 'How MKC Core’s and Frontrow’s apps, database and outside services connect. Below the map: the database, with how it’s protected, the scheduled jobs and every table and what it holds. Download it as HTML or save it as a PDF; copy the update prompt to have an AI refresh it from the code.'
  },
  {
    id: 'admin-setup', deck: 'settings', min: 4, route: '#/admin/setup', since: '2026-12-23', covers: ['settings:setup', 'admin-setup'],
    title: 'Set Up: add a domain or an account, step by step',
    body: 'Set Up walks you through a new sending domain, a Resend account or a Systeme.io sub-account, one step at a time. For a domain, MKC Core adds it to the Resend account with the most room, gives you each DNS record to copy, looks for them in the domain’s own DNS, and marks each one found. Then you choose who clients see and send yourself a test. Keys are pasted in Vercel, never here; the page tells you the exact name and checks that the key works. Stop whenever you like: Not Finished lists what’s left, and each page picks up where things stand.'
  },
  {
    id: 'setup-systeme', deck: 'settings', min: 4, route: '#/admin/setup', since: '2026-12-30', covers: ['setup-systeme-connect'],
    title: 'Connect Systeme.io, and see what comes back',
    body: 'In Set Up, open one of MKC’s own Systeme.io accounts and choose Connect: from then on its sign-ups, sales and cancellations show in Funnels. With a key set, MKC Core does it for you. Without one, it shows an address and a secret, once, to paste in Systeme.io. Disconnect stops new events right away and keeps what came in. Only MKC’s own accounts can be connected, never a client’s.'
  },
  {
    id: 'google-calendar', deck: 'settings', min: 4, route: '#/profile/settings/calendars', since: '2026-12-23', covers: ['settings-calendars', 'settings-routes'],
    title: 'Google Calendar and MKC Core, in step',
    body: 'My Profile → Settings → Calendars connects your Google Calendar. MKC Core makes a first guess from each calendar’s name; tap one to choose how it works (both ways, into Core only, or off) and who sees its events. Where New Things Go says which calendar gets personal, client and other events. Nothing moves until you press Start. After that the two are compared every five minutes: a change in one shows in the other, an event deleted in Google is cancelled here, and your tasks with a time show in Google as free. If both changed, MKC Core’s version stays. Someone else’s meeting is only changed in Google.'
  },
  {
    id: 'setup-google', deck: 'settings', min: 4, route: '#/admin/setup/google', since: '2026-12-23', covers: ['setup-google'],
    title: 'Set up Google Calendar, once',
    body: 'Before anyone can connect, MKC Core needs its own app at Google: Admin Console → Set Up → Google Calendar walks you through it in about ten minutes, with each page to open and each value to copy. The two keys Google gives you go in Vercel, never here. Publish the app, or Google ends every connection after seven days.'
  },
  {
    id: 'brand-senders', deck: 'settings', min: 4, route: '#/admin/keys', since: '2026-12-23', covers: ['keys-brands'],
    title: 'Who clients hear from, brand by brand',
    body: 'Keys and Domains starts with each brand’s own sender: the name and address clients see, and where their replies go. While a brand has no inbox, replies go to whoever sent or approved the email. Message picks the sender from the record’s brand, and so do the assistants. Can It Send? says whether one of MKC’s Resend accounts sends for that domain, and what’s missing if not; a brand that can’t send never goes out from another brand’s address. Marketing email also needs the brand’s mailing address, a recorded yes from the person, and carries an unsubscribe link.'
  },
  {
    id: 'settings-keys', deck: 'settings', min: 4, route: '#/admin/keys', since: '2026-12-17', covers: ['settings:keys', 'keys-senders', 'keys-systeme', 'keys-settings'],
    title: 'Keys and domains',
    body: 'The reference for what MKC Core is connected with. Email: MKC’s Resend accounts (A, B, C…), the sending domains verified in each, whether its key RESEND_API_KEY_<letter> is set, what Resend itself says, and who sends through it. Add an Account or Edit one to add a domain; Test a sending address shows which account would send it. Systeme.io: each sub-account, its key and the brands sent there (the main account needs no key). Then every server setting MKC Core reads from Vercel, grouped, with what it’s for and where it comes from: only whether each is set, never a value.'
  },
  {
    id: 'profile', deck: 'start', min: 1, route: '#/profile', since: '2026-12-15', covers: ['my-profile'],
    title: 'My Profile',
    body: 'Click your name at the bottom of the menu (on a phone: More, then My Profile). It shows your position, organizations, accounts and contact details. Changes to your details (the name you go by, phones, personal contact, birthday, emergency contact, booking links, the address your emails go out as) are sent to a super admin to approve; you see what’s waiting, and can take it back. Super admins’ own changes save at once. Your position, organizations and accounts are set by super admins.'
  },
  {
    id: 'my-settings', deck: 'start', min: 1, route: '#/profile/settings', since: '2026-12-23', covers: ['my-settings'],
    title: 'Settings: MKC Core your way',
    body: 'Settings is beside your name at the bottom of the menu (on a phone: More, then Settings). Choose notifications, the look, text size, your time zone, 12- or 24-hour times, the day your week starts, and the page MKC Core opens on. It also lists where you’re signed in, so you can sign out a device you don’t know. Everything saves as you change it. Text size and notifications belong to the device you’re on; the rest follows you.'
  },
  {
    id: 'profile-notifications', deck: 'start', min: 1, route: '#/profile/settings', since: '2026-12-23', covers: ['profile-notifications'],
    title: 'Notifications on your phone and computer',
    body: 'Turn on the switch in Settings on each phone or computer you want to hear from. You hear about questions waiting on you, Work assigned to you, texts and calls in your Inbox, and profile changes; switch off any you don’t want. Team meetings is MK’s call from the digital team: tap it and the office opens at that meeting, or, on an iPhone, a page with a Join button. Quiet hours hold everything until morning, and you can keep names and messages off the lock screen. On an iPhone, add MKC Core to your Home Screen first, open it from its icon, and sign in with the code from the email: a link would open Safari instead.'
  },
  {
    id: 'themes', deck: 'start', min: 1, route: '#/profile/appearance', since: '2026-12-15', covers: ['themes'],
    title: 'The look: themes and text size',
    body: 'Settings has three looks: Sky (bright, the default), Midnight (dark navy) and Sand (warm, with teal). Match My Device uses Sky by day and Midnight when your phone or computer goes dark. Make the text larger there too, for the device you’re on.'
  },
  {
    id: 'funnels', deck: 'admin', min: 3, route: '#/funnels', since: '2026-12-30', covers: ['nav:funnels', 'funnels', 'funnels-questions'],
    title: 'Funnels: sign-ups and sales',
    body: 'Funnels, in the menu, has one line for each funnel: its brand and state, sign-ups in the last 7 days and in all, sales, and the last sign-up. Check It marks a live one that’s been quiet for 14 days. A person counts once for a brand, however often they sign up, and form robots are kept aside. Super admins also see amounts, and answer “Which brand is this?” when something comes in from a page MKC Core doesn’t know.'
  },
  {
    id: 'trash', deck: 'start', min: 1, route: '#/trash', since: '2026-12-24', covers: ['nav:trash', 'trash', 'sales-delete', 'work-delete'],
    title: 'The Trash',
    body: 'Delete, in the ⋯ menu of a record or a task, or on several you tick in a list, moves it to the Trash with its notes, notebook and sub-items. Undo is right there, and Restore in the Trash puts it back exactly as it was, whenever. Nothing is erased by itself; only a super admin can delete something forever.'
  },
  {
    id: 'guide', deck: 'start', min: 1, route: '#/guide', since: '2026-12-07', covers: ['nav:guide', 'whats-new', 'tour'],
    title: 'Guides and What’s New',
    body: 'Guides, in the menu, has this tour and a picture of every screen, in tabs (Getting Started, Working With Clients…) with a box to find one. When something changes that affects you, What’s new tells you once, the next time you sign in.'
  }
];

/** What each power in lib/access.js lets a role do, for Admin Console → Roles. */
export const POWERS = [
  { id: 'seeAll', label: 'See every client', help: 'Without it, only the clients you are assigned to.' },
  { id: 'edit', label: 'Write drafts and manage people', help: 'Write and edit updates, add client contacts, send set-up links, switch portal access.' },
  { id: 'publish', label: 'Publish to clients', help: 'Publish, take down and archive what clients see.' },
  { id: 'assist', label: 'Writing help from Gemini', help: 'Titles, summaries, email notes, reply drafts and tidied CRM notes (when the key is set). Pages come from Copy prompt.' },
  { id: 'manageClients', label: 'Manage clients', help: 'Add clients, assign staff, client settings (rhythm and review), approve updates in review, organizations and branches, access requests, updating the portals. Also opens the Change log and the team on the Dashboard.' },
  { id: 'manageTeam', label: 'Manage the team', help: 'Add team members and change roles, add organizations, and Settings (roles, demo and testing, system map).' }
];
