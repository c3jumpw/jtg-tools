/* Retakes the tour and Guide pictures (frontrow-manager/guide/<step id>.jpg)
 * from the real Manager running on invented sample data (../harness).
 *
 *   cd frontrow-manager/tools && npm install && npx playwright install chromium
 *   node guide/make.js
 *
 * CI (.github/workflows/frontrow-tour.yml) runs this on every change to
 * Frontrow and commits the new pictures, so the guide never goes stale. */
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { start } from '../harness/server.js';
import { CO, UP, SALE, WK, NB, PEOPLE } from '../harness/fixtures.js';
import { GUIDE_STEPS } from '../../js/guide.js';

const OUT = new URL('../../guide/', import.meta.url).pathname;

// Notifications: the picture's browser has no push service, so this stands in for one that is on.
const PUSH_ON = () => {
  const reg = { pushManager: { getSubscription: async () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/sample-computer' }) } };
  Object.defineProperty(window, 'Notification', { value: { permission: 'granted' } });
  Object.defineProperty(navigator, 'serviceWorker', { value: { getRegistration: async () => reg, register: async () => reg, ready: Promise.resolve(reg), addEventListener() {} } });
};

// Who takes each picture, and where. `then` runs on the page before the shot.
const SHOTS = {
  welcome: { as: 'manager', hash: '#/dashboard' },
  dashboard: { as: 'manager', hash: '#/dashboard' },
  publish: {
    as: 'manager', hash: `#/edit/${UP.draft}`,
    then: async (page) => { await page.locator('button.btn-go:visible').first().click(); await page.waitForSelector('.modal'); await page.waitForTimeout(200); }
  },
  conversation: {
    as: 'am', hash: `#/edit/${UP.results}`,
    then: async (page) => { await page.waitForSelector('.client-panel .tmsg'); await page.evaluate(() => { const el = document.getElementById('c-client'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24); }); await page.waitForTimeout(200); }
  },
  review: { as: 'manager', hash: `#/edit/${UP.review}` },
  'settings-notify': { as: 'boss', hash: '#/admin/notify' },
  'notify-preview': {
    as: 'boss', hash: '#/admin/notify',
    // The sample people's addresses end in example.com, which never takes
    // mail, so the real preview would list nobody. For the picture only, the
    // preview answers with an invented email in the same shape.
    then: async (page) => {
      await page.route('**/api/settings?view=work-preview', (r) => r.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          on: false, today: new Date().toISOString().slice(0, 10), sends: 'about 7:41 AM New York time (8:41 AM in summer)',
          emails: [{ name: 'Morgan Lee', email: 'morgan.lee@example.com', overdue: 2, dueToday: 1, subject: 'Your Work today: 2 overdue, 1 due today', intro: 'These Work items assigned to you are overdue or due today:',
            lines: ['Weekly pipeline review (Admin Tasks & Projects): overdue by 4 days', 'Send the November results to Sunrise Bakery (Admin Tasks & Projects): overdue by 2 days', 'Onboarding checklist for the new advisor (Admin Tasks & Projects): due today'] }],
          unassigned: 1, skipped: []
        })
      }));
      await page.getByRole('button', { name: 'Preview today’s Work emails' }).click();
      await page.waitForSelector('.modal .preview-mail');
      await page.waitForTimeout(200);
    }
  },
  clients: { as: 'manager', hash: '#/clients' },
  'client-updates': { as: 'am', hash: `#/clients/${CO.bakery}/updates` },
  composer: {
    as: 'am', hash: `#/compose/${CO.bakery}`,
    then: async (page) => {
      await page.fill('textarea.notes', 'Bookings up 20% in November after the new menu page. Need their holiday hours by Friday.');
      await page.evaluate(() => { const r = document.querySelector('.seg-opt[data-v="rich"]'); if (r) r.click(); document.getElementById('c-assist').scrollIntoView({ block: 'start' }); });
    }
  },
  'client-portfolio': { as: 'am', hash: `#/clients/${CO.bakery}/portfolio`, settle: 400 },
  'client-portfolio-view': { as: 'am', hash: `#/clients/${CO.bakery}/portfolio`, settle: 400, then: async (page) => { await page.click('.pf-views a:has-text("Client View")'); await page.waitForSelector('.pf-client .pf-month'); await page.evaluate(() => { const el = document.querySelector('.pf-client .pf-stats'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 16); }); await page.waitForTimeout(400); } },
  'client-statement': { as: 'manager', hash: `#/clients/${CO.logistics}/statement`, settle: 400, then: async (page) => { await page.waitForSelector('.stm-rows li'); await page.getByRole('button', { name: /^Published/ }).click(); await page.evaluate(() => { const el = document.querySelector('.stm-card'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24); }); await page.waitForTimeout(250); } },
  'client-statement-view': { as: 'manager', hash: `#/clients/${CO.logistics}/statement`, settle: 400, then: async (page) => { await page.click('.pf-views a:has-text("Client View")'); await page.waitForSelector('.sm .sm-lines li'); await page.evaluate(() => { const el = document.querySelector('.sm'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24); }); await page.waitForTimeout(300); } },
  'client-people': { as: 'am', hash: `#/clients/${CO.bakery}/people` },
  'client-staff': { as: 'manager', hash: `#/clients/${CO.bakery}/staff` },
  'client-settings': { as: 'manager', hash: `#/clients/${CO.bakery}/settings` },
  'portal-users': { as: 'manager', hash: '#/accounts' },
  prompts: { as: 'am', hash: '#/prompts', then: async (page) => { await page.waitForSelector('.tpl-card'); } },
  requests: { as: 'manager', hash: '#/requests' },
  work: { as: 'manager', hash: `#/work/p/${WK.jtgTasks}`, then: async (page) => { await page.waitForSelector('table.data tbody tr'); await page.waitForTimeout(200); } },
  'my-work': { as: 'boss', hash: '#/work', then: async (page) => { await page.waitForSelector('.mw-grid'); await page.waitForTimeout(200); } },
  'my-work-inbox': { as: 'boss', hash: '#/work/t/inbox', then: async (page) => { await page.waitForSelector('.mw-intro'); await page.waitForTimeout(200); } },
  'work-item-tools': {
    as: 'manager', hash: `#/work/p/${WK.jtgTasks}`,
    then: async (page) => {
      await page.waitForSelector('table.data tbody tr');
      await page.locator('table.data tbody tr a').first().click();
      await page.waitForSelector('.wk-panel [data-tour="work-item-more"]');
      await page.click('.wk-panel [data-tour="work-item-more"] > summary');
      await page.waitForTimeout(200);
    }
  },
  'office-yes': { as: 'boss', hash: '#/work/t/input', then: async (page) => { await page.waitForSelector('.ask-card'); for (let i = 0; i < 12 && !(await page.$('[data-tour="ask-gate"]')); i++) { await page.click('.ask-step:last-child'); await page.waitForTimeout(80); } await page.waitForTimeout(200); } },
  'email-ok': { as: 'boss', hash: '#/work/t/input', then: async (page) => { await page.waitForSelector('.ask-card'); for (let i = 0; i < 12 && !(await page.$('.ask-mail')); i++) { await page.click('.ask-step:last-child'); await page.waitForTimeout(80); } await page.waitForTimeout(200); } },
  'admin-setup': { as: 'boss', hash: '#/admin/setup/domain/befortune5.com', settle: 500, then: async (page) => { await page.evaluate(() => fetch('/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'domain-add', domain: 'newbrand.com', letter: 'A' }) })); await page.evaluate(() => { location.hash = '#/admin/setup/domain/newbrand.com'; }); await page.waitForSelector('.su-recs'); await page.waitForTimeout(400); } },
  'brand-senders': { as: 'boss', hash: '#/admin/keys', settle: 500, then: async (page) => { await page.waitForSelector('[data-tour="keys-brands"] tbody tr'); } },
  'needs-input': {
    as: 'boss', hash: '#/work/t/input',
    then: async (page) => { await page.waitForSelector('.ask-card'); await page.click('.ask-step:last-child'); await page.waitForTimeout(300); }
  },
  'ask-take': { as: 'boss', hash: '#/work/t/input', then: async (page) => { await page.waitForSelector('.ask-card'); await page.click('.ask-step:last-child'); await page.waitForTimeout(150); await page.getByRole('button', { name: 'I’ll Do It' }).first().click(); await page.waitForSelector('.ask-take'); await page.waitForTimeout(250); } },
  'work-log': {
    as: 'manager', hash: '#/work/i/32000000-0000-4000-8000-000000000005',
    then: async (page) => {
      await page.waitForSelector('.log-item');
      await page.evaluate(() => { const el = document.querySelector('.wk-add'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 16); });
      await page.waitForTimeout(400);
    }
  },
  'work-description': {
    as: 'manager', hash: '#/work/i/32000000-0000-4000-8000-000000000005',
    then: async (page) => {
      await page.waitForSelector('.rt-pics img');
      await page.evaluate(() => { const el = document.querySelector('.rt-card'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 16); });
      await page.waitForTimeout(400);
    }
  },
  'work-dashboard': { as: 'boss', hash: `#/work/p/${WK.dash}`, then: async (page) => { await page.waitForSelector('.wd-tiles'); await page.waitForTimeout(200); } },
  notebook: {
    as: 'manager', hash: `#/pipeline/${SALE.deal}`,
    then: async (page) => { await page.click('[data-tour="notebook-tab"]'); await page.waitForSelector('.nb-card'); await page.waitForTimeout(250); }
  },
  'notebook-write': {
    as: 'manager', hash: `#/notebook/${NB.deal}/${NB.page(1)}`,
    then: async (page) => { await page.waitForSelector('.nb-body .rt'); await page.click('.nb-tools .btn-primary'); await page.waitForSelector('.ed'); await page.click('.ed-bar [aria-label="More to add"]'); await page.waitForTimeout(250); }
  },
  'notebook-export': {
    as: 'manager', hash: `#/notebook/${NB.deal}`,
    then: async (page) => { await page.waitForSelector('.nb-card'); await page.click('[data-tour="notebook-more"] summary'); await page.click('[data-tour="notebook-export"]'); await page.waitForSelector('.nb-form'); await page.waitForTimeout(250); }
  },
  trash: { as: 'boss', hash: '#/trash', then: async (page) => { await page.waitForSelector('.tr-list li'); await page.waitForTimeout(200); } },
  'leads-spam': { as: 'manager', hash: '#/leads', then: async (page) => { await page.waitForSelector('.tr-note'); await page.click('.tr-note button'); await page.waitForSelector('.tr-suspects li'); await page.waitForTimeout(250); } },
  'portal-signin': { as: 'manager', hash: '#/accounts', then: async (page) => { await page.waitForSelector('[data-tour="portal-activate"]'); await page.evaluate(() => { const el = document.querySelector('[data-tour="portal-activate"]').closest('tr'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 220); }); await page.waitForTimeout(250); } },
  notebooks: { as: 'boss', hash: '#/notebooks', then: async (page) => { await page.waitForSelector('.nb-card'); await page.waitForTimeout(200); } },
  'work-colors': {
    as: 'boss', hash: `#/work/s/${WK.jtg}`,
    then: async (page) => {
      await page.click('[data-tour="work-colors"] > summary');
      await page.getByRole('menuitem', { name: 'Colors' }).click();
      await page.waitForSelector('.modal .wk-swatches');
      await page.waitForTimeout(200);
    }
  },
  'work-room': {
    as: 'boss', hash: '#/work',
    then: async (page) => {
      await page.evaluate(() => { localStorage.setItem('nav.mini', '1'); localStorage.setItem('work.nav', 'folded'); });
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('.mw-grid');
      await page.waitForTimeout(200);
    }
  },
  'mobile-more': {
    as: 'manager', hash: '#/dashboard', viewport: { width: 760, height: 475 },
    then: async (page) => { await page.click('[data-tour="mobile-more"]'); await page.waitForSelector('.msheet'); await page.waitForTimeout(250); }
  },
  'work-folders': {
    as: 'manager', hash: `#/work/s/${WK.jtg}`,
    then: async (page) => { await page.waitForSelector('.wk-folder'); await page.locator('.wk-nav-newmenu > summary').click(); await page.waitForTimeout(200); }
  },
  'work-archived': {
    as: 'manager', hash: '#/work/s/30000000-0000-4000-8000-000000000002',
    then: async (page) => { await page.locator('.wk-more > summary').first().click(); await page.getByRole('menuitem', { name: /^Archived Lists/ }).click(); await page.waitForSelector('.modal .wk-arch-row'); await page.waitForTimeout(200); }
  },
  sales: { as: 'manager', hash: '#/leads', then: async (page) => { await page.waitForSelector('table.data tbody tr'); } },
  pipeline: { as: 'manager', hash: '#/pipeline', then: async (page) => { await page.evaluate(() => localStorage.removeItem('sales.pipeline')); await page.waitForSelector('.wk-card'); } },
  'sales-record': { as: 'manager', hash: `#/pipeline/${SALE.deal}`, then: async (page) => { await page.waitForSelector('.sl-fields'); } },
  orgs: { as: 'manager', hash: '#/orgs' },
  team: { as: 'boss', hash: '#/team' },
  assistants: { as: 'manager', hash: '#/assistants/helper', then: async (page) => { await page.waitForSelector('.as-files'); } },
  'team-member': { as: 'boss', hash: '#/team/10000000-0000-4000-8000-000000000003', then: async (page) => { await page.waitForSelector('.person-hero'); } },
  profile: { as: 'am', hash: '#/profile', then: async (page) => { await page.waitForSelector('.person-hero'); } },
  'my-settings': { as: 'am', hash: '#/profile/settings', push: true, then: async (page) => { await page.waitForSelector('.st-main'); await page.waitForSelector('.st-page .st-list'); await page.evaluate(() => document.getElementById('set-appearance').scrollIntoView({ block: 'start' })); await page.waitForTimeout(200); } },
  'profile-notifications': { as: 'am', hash: '#/profile/settings', push: true, then: async (page) => { await page.waitForSelector('.st-main'); await page.waitForTimeout(200); } },
  themes: { as: 'am', hash: '#/profile/appearance', then: async (page) => { await page.waitForSelector('.theme-card'); await page.waitForTimeout(600); await page.hover('.theme-card:nth-child(2)'); } },
  'team-requests': { as: 'boss', hash: '#/team', then: async (page) => { await page.waitForSelector('[data-tour="team-requests"]'); } },
  changelog: { as: 'boss', hash: '#/changelog' },
  'settings-roles': { as: 'boss', hash: '#/admin/roles' },
  'settings-orgs': { as: 'boss', hash: '#/admin/orgs', then: async (page) => { await page.waitForSelector('.org-card'); } },
  'settings-demo': { as: 'boss', hash: '#/admin/demo' },
  'settings-ai': { as: 'boss', hash: '#/admin/ai' },
  'settings-core': { as: 'boss', hash: '#/admin/core' },
  'core-refused': {
    as: 'boss', hash: '#/admin/core',
    then: async (page) => { const el = page.locator('[data-tour="core-refused"]'); await el.waitFor(); await el.scrollIntoViewIfNeeded(); await page.waitForTimeout(200); }
  },
  'mywork-events': { as: 'boss', hash: '#/work/t/calendar', settle: 400, then: async (page) => { await page.waitForSelector('.cal-today .ev-chip'); await page.evaluate(() => document.querySelector('.cal-today').scrollIntoView({ block: 'center' })); } },
  'mywork-schedule': { as: 'boss', hash: '#/work', then: async (page) => { await page.waitForSelector('[data-tour="mywork-schedule"] .ev-row'); } },
  'google-calendar': { as: 'boss', hash: '#/profile/settings/calendars', settle: 700, then: async (page) => { await page.waitForSelector('.gc-row'); await page.waitForTimeout(500); await page.evaluate(() => document.getElementById('set-calendars').scrollIntoView({ block: 'start' })); } },
  // As it looks before the two keys are in Vercel.
  'setup-google': { as: 'boss', hash: '#/dashboard', then: async (page) => { const was = process.env.GOOGLE_CLIENT_ID; process.env.GOOGLE_CLIENT_ID = ''; await page.evaluate(() => { location.hash = '#/admin/setup/google'; }); await page.waitForSelector('.su-steps'); process.env.GOOGLE_CLIENT_ID = was; } },
  'mywork-calendar': {
    as: 'boss', hash: '#/work',
    then: async (page) => {
      await page.waitForSelector('[data-tour="mywork-calendar"]');
      await page.click('[data-tour="mywork-calendar"]');
      await page.waitForSelector('.modal .modal-actions .btn-primary');
      await page.click('.modal .modal-actions .btn-primary');
      await page.waitForSelector('.modal .mw-cal-link input');
      // A fixed sample link, so the picture doesn't change with every new random one.
      await page.$eval('.modal .mw-cal-link input', (el) => { el.value = 'https://core.mkcworkspace.com/api/calendar?t=cal_sample-link-for-the-tour'; el.scrollLeft = 0; el.blur(); });
      await page.waitForTimeout(200);
    }
  },
  'sales-edit': {
    as: 'boss', hash: '#/contacts',
    then: async (page) => {
      await page.waitForSelector('table.data tbody tr');
      await page.locator('table.data tbody tr a').first().click();
      await page.waitForSelector('.wk-panel [data-tour="sales-edit"]');
      await page.click('.wk-panel [data-tour="sales-edit"]');
      await page.waitForSelector('.modal input[type="text"]');
      await page.waitForTimeout(200);
    }
  },
  'sales-export': {
    as: 'boss', hash: '#/leads',
    then: async (page) => { await page.waitForSelector('[data-tour="sales-export"]'); await page.waitForSelector('table.data tbody tr'); }
  },
  'sales-message': {
    as: 'manager', hash: `#/leads/${encodeURIComponent(SALE.lead)}`,
    then: async (page) => {
      await page.click('[data-tour="sales-message"]');
      await page.waitForSelector('.modal textarea');
      await page.selectOption('.modal select[aria-label="Start from"]', 'invite_intro_call');
      await page.waitForTimeout(200);
    }
  },
  'message-templates': { as: 'boss', hash: '#/prompts', then: async (page) => { await page.waitForSelector('[data-tour="message-templates"] .tpl-msg'); await page.evaluate(() => { const el = document.querySelector('[data-tour="message-templates"]'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24); }); await page.waitForTimeout(200); } },
  inbox: { as: 'manager', hash: '#/inbox/new/4045550101-4045550110', then: async (page) => { await page.waitForSelector('.ib-thread .ib-items'); } },
  'inbox-lines': { as: 'boss', hash: '#/inbox/lines', then: async (page) => { await page.waitForSelector('.ib-lines'); } },
  // Team Chat: switched on for these pictures alone (`chat`), so the button isn't in all the others.
  'team-chat': {
    as: 'boss', hash: '#/dashboard', chat: ['boss', 'manager', 'am'],
    then: async (page) => {
      await page.click('[data-tour="team-chat"]');
      await page.click('.chat-row:has(.chat-row-name:text-is("Team"))');
      await page.waitForSelector('.chat-msg');
      const last = page.locator('.chat-msg').last();
      await last.hover();
      await last.locator('.wk-more > summary').click();
      await last.locator('[data-tour="chat-task"]').click();
      await page.waitForSelector('.modal select');
      await page.fill('.modal input[type="text"]', 'Add a time zone line to the booking page');
      await page.click('.modal button[type="submit"]');
      await page.waitForSelector('.chat-task');
      await page.waitForFunction(() => !document.querySelector('.modal-back'));
      await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
      await page.fill('.chat-write textarea', 'Thanks @Mor');
      await page.waitForSelector('.chat-hit');
    }
  },
  'team-chat-access': {
    as: 'boss', hash: '#/dashboard', chat: ['boss', 'manager', 'am'],
    then: async (page) => {
      await page.click('[data-tour="team-chat"]');
      await page.waitForSelector('.chat-who:not([hidden])');
      await page.click('.chat-who');
      await page.waitForSelector('.chat-access-list li');
    }
  },
  capture: {
    as: 'manager', hash: '#/work',
    // The harness has no AI, so for the picture Capture answers with proposals made from the invented records.
    then: async (page) => {
      await page.route('**/api/capture', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ today: '2026-12-15', items: [
        { n: 0, type: 'note', who: 'Jordan Avila', tag: '#call', text: 'Called Jordan. Wants online booking and a gift card page before the spring menu; budget about $5k.', candidates: [{ id: 'smpl-lead-0', name: 'Jordan Avila', key: 'leads', why: 'name', sure: true }], record: 'smpl-lead-0' },
        { n: 1, type: 'next_action', who: 'Jordan Avila', date: '2026-12-18', candidates: [{ id: 'smpl-lead-0', name: 'Jordan Avila', key: 'leads', why: 'name', sure: true }], record: 'smpl-lead-0' },
        { n: 2, type: 'lead', who: 'Casey Hart', phone: '678-555-0199', email: null, text: 'Riverbend Yoga: website and class bookings. Met at the expo.', candidates: [], record: null }
      ] }) }));
      await page.click('[data-tour="capture"]');
      await page.fill('.modal textarea', 'Called Jordan Avila, wants online booking and a gift card page before the spring menu, about 5k. Follow up Friday. Also met Casey Hart from Riverbend Yoga at the expo, 678-555-0199, needs a website and class bookings.');
      await page.click('.modal button[type="submit"]');
      await page.waitForSelector('.modal .cap-card');
      await page.waitForTimeout(200);
    }
  },
  'sales-summarize': {
    as: 'manager', hash: `#/leads/${encodeURIComponent(SALE.lead)}`,
    then: async (page) => {
      await page.route('**/api/capture', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ record: SALE.lead, name: 'Jordan Avila', text: '- Initial contact made; Jordan came in through the website form.\n- Last contact Dec 6 by phone: wants a booking page and asked for a quote by Friday.\n- Promised: pricing by Friday.\n- Next step: send the quote (next action date Dec 8).' }) }));
      await page.click('[data-tour="sales-summarize"]');
      await page.waitForSelector('.modal .cap-recap .sl-text');
      await page.waitForTimeout(200);
    }
  },
  'sales-link': {
    as: 'manager', hash: `#/pipeline/${SALE.deal}`,
    then: async (page) => {
      await page.click('[data-tour="sales-link"]');
      await page.fill('.modal input[type="search"]', 'Lee Kim');
      await page.waitForSelector('.modal .sl-link-row');
      await page.locator('.modal .sl-link-row input').first().check();
      await page.waitForTimeout(200);
    }
  },
  'sales-conversations': {
    as: 'manager', hash: `#/leads/${encodeURIComponent(SALE.lead)}`,
    then: async (page) => { await page.waitForSelector('[data-tour="sales-conversations"]:not([hidden]) .sl-convos'); await page.evaluate(() => { const el = document.querySelector('[data-tour="sales-conversations"]'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24); }); await page.waitForTimeout(200); }
  },
  'core-cutover': { as: 'boss', hash: '#/admin/core', then: async (page) => { await page.waitForSelector('[data-tour="core-cutover"] .cut-steps'); await page.evaluate(() => { const el = document.querySelector('[data-tour="core-cutover"]'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24); }); await page.waitForTimeout(200); } },
  'mywork-sales': { as: 'manager', hash: '#/work', then: async (page) => { await page.waitForSelector('[data-tour="mywork-sales"]'); await page.evaluate(() => { const el = document.querySelector('[data-tour="mywork-sales"]'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24); }); await page.waitForTimeout(200); } },
  'sales-move': {
    as: 'boss', hash: `#/leads/${encodeURIComponent(SALE.coreLead)}`,
    then: async (page) => {
      await page.click('[data-tour="sales-more"] > summary');
      await page.click('[data-tour="sales-move"]');
      await page.waitForSelector('.modal .sl-choice');
      await page.locator('.modal .sl-new-checks input[value="Client"]').check();
      await page.waitForTimeout(200);
    }
  },
  'sales-close': {
    as: 'boss', hash: `#/pipeline/${SALE.deal}`,
    then: async (page) => {
      await page.click('[data-tour="sales-more"] > summary');
      await page.click('[data-tour="sales-close"]');
      await page.waitForSelector('.modal input[type="checkbox"]');
      await page.locator('.modal input[type="checkbox"]').first().check();
      await page.locator('.modal input[inputmode="decimal"]').first().fill('$1,200');
      await page.locator('.modal input[inputmode="decimal"]').nth(1).fill('3,600');
      await page.waitForTimeout(200);
    }
  },
  'sales-new': {
    as: 'boss', hash: '#/contacts',
    then: async (page) => {
      await page.waitForSelector('table.data tbody tr');
      await page.click('[data-tour="sales-new"]');
      await page.waitForSelector('.modal input[type="text"]');
      await page.fill('.modal input[type="text"]', 'Jordan Ellis');
      await page.waitForTimeout(200);
    }
  },
  'core-keys': {
    as: 'boss', hash: '#/admin/core',
    then: async (page) => {
      const card = page.locator('[data-tour="core-keys"]');
      await card.scrollIntoViewIfNeeded();
      await card.getByRole('button', { name: /Make a/ }).first().click();
      await page.waitForSelector('.modal .note');
      await page.waitForTimeout(200);
    }
  },
  'core-homes': {
    as: 'boss', hash: '#/admin/core',
    then: async (page) => {
      await page.waitForSelector('[data-tour="core-homes"]');
      const row = page.locator('[data-tour="core-homes"] tr', { hasText: 'Master CRM Tasks' });
      await row.getByRole('button', { name: 'Move off ClickUp…' }).click();
      await page.waitForSelector('.modal .core-move-list');
      await page.waitForTimeout(200);
    }
  },
  'core-import': { as: 'boss', hash: '#/admin/core', settle: 400, then: async (page) => { await page.waitForSelector('[data-tour="core-import"] .imp-row'); await page.evaluate(() => { const el = document.querySelector('[data-tour="core-import"]'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24); }); } },
  'settings-map': { as: 'boss', hash: '#/admin/map', settle: 800 },
  'settings-keys': { as: 'boss', hash: '#/admin/keys', settle: 500, then: async (page) => { await page.waitForSelector('[data-tour="keys-senders"] tbody tr'); await page.evaluate(() => document.querySelector('[data-tour="keys-senders"]').scrollIntoView({ block: 'start' })); } },
  guide: { as: 'boss', hash: '#/guide' }
};


const TEAM = '66000000-0000-4000-8000-000000000001', DESK = '66000000-0000-4000-8000-000000000002', JUNO = '61000000-0000-4000-8000-0000000000a1';
const ALL = ['boss', 'manager', 'am'], PHONE = { width: 390, height: 800 };
const ago = (mins) => new Date(Date.now() - mins * 60000).toISOString();
let seeded = false;
/* More invented talk: older days, a few in a row, direct messages, three more assistants. */
function more() {
  if (seeded) return; seeded = true;
  const db = app.backend.db, P = PEOPLE;
  const say = (id, room_id, author_id, mins, body, x = {}) => { db['core.chat_messages'].push({ id, room_id, author_id, via: 'app', body, long_title: '', long_text: '', reply_to: null, item_id: null, client_ref: null, created_at: ago(mins), edited_at: null, removed_at: null, changed_at: ago(mins), ...x }); db['core.chat_messages'].sort((a, b) => a.id - b.id); };
  say(20, TEAM, P.am.id, 60 * 24 * 6, 'Kickoff moved to Friday.');
  say(21, TEAM, P.boss.id, 60 * 24 * 6 - 4, 'Thanks, that works.');
  say(40, TEAM, P.manager.id, 60 * 26, 'Sent the draft menu over.');
  say(41, TEAM, P.manager.id, 60 * 26 - 1, 'The prices on page two are still last season’s.');
  say(42, TEAM, P.manager.id, 60 * 26 - 3, 'I’ll fix those tonight.');
  for (const [m, w, e] of [[41, P.boss.id, '👀'], [42, P.boss.id, '👍'], [42, P.am.id, '❤️']]) db['core.chat_reactions'].push({ message_id: m, person_id: w, emoji: e });
  const bot = (n, name, read) => { const id = `6f000000-0000-4000-8000-00000000000${n}`; db['core.people'].push({ id, email: `b${n}@assistants.mkc.invalid`, full_name: name, active: true }); db['core.agents'].push({ id: `6e000000-0000-4000-8000-00000000000${n}`, code: `sample${n}`, name, title: 'Sample', status: 'active', platform: 'claude_project', person_id: id }); db['core.chat_members'].push({ room_id: DESK, person_id: id, from_id: 0, read_id: 0, read_at: read, notified_at: null }); return id; };
  const b1 = bot(1, 'Otis', ago(2)), b2 = bot(2, 'Mabel', ago(60 * 9)), b3 = bot(3, 'Quill', null);
  bots.push(b1, b2, b3);
  say(107, DESK, b1, 2, 'On it. I’ll post the list when it’s done.');
  db['core.chat_reactions'].push({ message_id: 106, person_id: b1, emoji: '👀' }, { message_id: 106, person_id: P.boss.id, emoji: '✅' });
  const dm = (n, other, mins, body, read = null) => { const id = `66000000-0000-4000-8000-0000000000d${n}`; db['core.chat_rooms'].push({ id, kind: 'dm', name: '', topic: '', shared: false, dm_key: `x${n}`, created_at: ago(9000), archived_at: null }); for (const w of [P.boss.id, other]) db['core.chat_members'].push({ room_id: id, person_id: w, from_id: 0, read_id: w === P.boss.id && n > 1 ? 999 : 0, read_at: w === other ? read : null, notified_at: null }); say(200 + n, id, other, mins, body); };
  dm(1, P.am.id, 9, 'Can you look at the wide shots?'); dm(2, P.manager.id, 60 * 24 * 2, 'All set for Friday.'); dm(3, JUNO, 60 * 24 * 12, 'The monthly report is ready.', ago(26));
}
const bots = [];
const X = (page, sel) => page.waitForSelector(sel);
const openIt = async (page) => { await page.locator('.chat-btn:visible, .chat-top:visible').first().click(); await X(page, '.chat-row'); };
const into = async (page, name) => { await openIt(page); await page.click(`.chat-row:has(.chat-row-name:text-is("${name}"))`); await X(page, '.chat-msg'); };
const msg = (page, text) => page.locator('.chat-msg', { hasText: text }).first();
const say = (ok, what) => { console.log(`${ok ? '  ok' : '  WRONG'}: ${what}`); if (!ok) wrong.push(what); };
const wrong = [];
const base = { as: 'boss', hash: '#/dashboard', chat: ALL };
Object.assign(SHOTS, {
  'x-list': { ...base, then: openIt },
  'x-room': { ...base, then: async (p) => { await into(p, 'Team'); await p.evaluate(() => { document.querySelector('.chat-log').scrollTop = 0; }); await msg(p, 'prices on page two').hover(); await p.waitForTimeout(200); } },
  'x-room-end': { ...base, then: async (p) => { await into(p, 'Team'); await p.mouse.move(300, 300); } },
  'x-picker': { ...base, then: async (p) => {
    await into(p, 'Team'); const m = msg(p, 'wide shots too'); await m.hover(); await m.locator('.chat-act[title="React"]').click(); await X(p, '.chat-picker');
    say(await p.evaluate(() => document.activeElement.className === 'chat-pick-one'), 'the picker takes the focus');
    await p.waitForTimeout(6500); say(await p.locator('.chat-picker').count() === 1, 'and stays through the next look');
  } },
  'x-react': { ...base, then: async (p) => {
    await into(p, 'Team'); const m = msg(p, 'time zone line'); await m.hover(); await m.locator('.chat-act[title="React"]').click(); await p.click('.chat-picker [title="Heart"]');
    await X(p, '.chat-msg:has-text("time zone line") .chat-react[aria-pressed="true"]');
    say(await p.locator('.chat-picker').count() === 0, 'the picker shuts');
    say(app.backend.db['core.chat_reactions'].some((r) => r.message_id === 104 && r.person_id === PEOPLE.boss.id && r.emoji === '❤️'), 'the heart is kept');
    // Someone else's arrives by itself.
    app.backend.db['core.chat_reactions'].push({ message_id: 104, person_id: PEOPLE.am.id, emoji: '❤️' }); app.backend.db['core.chat_messages'].find((c) => c.id === 104).changed_at = new Date().toISOString();
    await p.waitForFunction(() => /2/.test((document.querySelector('.chat-msg[data-id="104"] .chat-react') || {}).textContent || ''), null, { timeout: 9000 });
    say(await p.locator('.chat-down:visible').count() === 0, 'a reaction isn’t a new message');
    await m.locator('.chat-react').click(); await p.waitForFunction(() => /1/.test(document.querySelector('.chat-msg[data-id="104"] .chat-react').textContent));
    say(await m.locator('.chat-react').getAttribute('aria-pressed') === 'false', 'a second tap takes it back');
    await m.locator('.chat-act[title="Reply"]').click(); say(await p.locator('.chat-replying:visible').count() === 1, 'Reply starts an answer to that message');
    await p.fill('.chat-write textarea', 'On it.'); await p.press('.chat-write textarea', 'Enter'); await X(p, '.chat-msg:has-text("On it.") .chat-reply'); await p.mouse.move(300, 300);
  } },
  'x-menu': { ...base, then: async (p) => {
    await into(p, 'Team'); const m = p.locator('.chat-msg').last(); await m.hover(); await m.locator('.wk-more > summary').click();
    await p.waitForTimeout(6000); say(await p.locator('.chat-msg .wk-more[open]').count() === 1, 'an open menu stays');
    const inside = await p.evaluate(() => { const a = document.querySelector('.wk-more[open] .wk-more-menu').getBoundingClientRect(), b = document.querySelector('.chat-log').getBoundingClientRect(); return a.bottom <= b.bottom + 1 && a.top >= b.top - 1; }); say(inside, 'and is all on the screen');
  } },
  'x-who': { ...base, then: async (p) => { await into(p, 'Digital Team'); await p.click('.chat-members'); await X(p, '.chat-here-list li'); } },
  'x-digital': { ...base, then: async (p) => { await into(p, 'Digital Team'); } },
  'x-dm': { ...base, then: async (p) => { await into(p, 'Avery Stone'); } },
  'x-dark': { ...base, then: async (p) => { await p.evaluate(() => document.documentElement.setAttribute('data-theme', 'midnight')); await into(p, 'Team'); await msg(p, 'Yes please, both').hover(); await p.waitForTimeout(200); } },
  'x-dark-list': { ...base, then: async (p) => { await p.evaluate(() => document.documentElement.setAttribute('data-theme', 'midnight')); await openIt(p); } },
  'x-phone-list': { ...base, viewport: PHONE, touch: true, then: openIt },
  'x-phone-room': { ...base, viewport: PHONE, touch: true, then: async (p) => { await into(p, 'Team'); await p.evaluate(() => { document.querySelector('.chat-log').scrollTop = 120; }); await msg(p, 'prices on page two').locator('.chat-text').tap(); await p.waitForTimeout(200); say(await msg(p, 'prices on page two').evaluate((e) => getComputedStyle(e.querySelector('.chat-gap')).opacity) === '1', 'a tap shows the time'); } },
  'x-phone-menu': { ...base, viewport: PHONE, touch: true, then: async (p) => { await into(p, 'Team'); const m = msg(p, 'Yes please, both'); await m.locator('.wk-more > summary').tap(); await p.waitForTimeout(200); } },
  'x-phone-react': { ...base, viewport: PHONE, touch: true, then: async (p) => { await into(p, 'Team'); const m = msg(p, 'wide shots too'); await m.locator('.wk-more > summary').tap(); await m.locator('.chat-menu-reacts button').nth(1).tap(); await X(p, '.chat-msg:has-text("wide shots too") .chat-react[aria-pressed="true"]'); } },
  'x-phone-who': { ...base, viewport: PHONE, touch: true, then: async (p) => { await into(p, 'Digital Team'); await p.tap('.chat-members'); await X(p, '.chat-here-list li'); } }
});
const STEPS = ['team-chat', ...Object.keys(SHOTS).filter((k) => k.startsWith('x-'))].map((id) => ({ id }));

const missing = GUIDE_STEPS.filter((s) => !SHOTS[s.id]).map((s) => s.id);
if (missing.length) { console.error(`No picture set-up for: ${missing.join(', ')}. Add them to SHOTS in tools/guide/make.js.`); process.exit(1); }

await mkdir(OUT, { recursive: true });
const app = await start();
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
let failed = 0;
try {
  for (const step of STEPS) {
    const shot = SHOTS[step.id]; if (step.id.startsWith('x-')) more();
    const access = app.backend.db['core.tool_access'];
    app.backend.db['core.tool_access'] = [...access.filter((t) => t.tool !== 'chat'), ...(shot.chat || []).map((w) => ({ person_id: PEOPLE[w].id, tool: 'chat', role: 'member' })), ...(step.id.startsWith('x-') ? [JUNO, ...bots] : []).map((person_id) => ({ person_id, tool: 'chat', role: 'member' }))];
    const ctx = await browser.newContext({ viewport: shot.viewport || { width: 1280, height: 800 }, ...(shot.touch ? { isMobile: true, hasTouch: true } : {}), deviceScaleFactor: step.id.startsWith('x-') ? 2 : 1, colorScheme: 'light', timezoneId: 'America/New_York', locale: 'en-US' });
    await ctx.addCookies([{ name: 'harness_frontrow_mgr_sid', value: `${shot.as}-token`, url: app.url, httpOnly: true, sameSite: 'Lax' }]);
    // The offer to turn on notifications (js/notify-settings.js) would cover part of the page.
    await ctx.addInitScript(() => { try { localStorage.setItem('push.nudge', '1'); } catch { /* fine */ } });
    if (shot.push) await ctx.addInitScript(PUSH_ON);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      await page.goto(`${app.url}/${shot.hash}`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => !document.querySelector('#main .loading') && !document.querySelector('#app > .loading'), null, { timeout: 10000 });
      if (shot.then) await shot.then(page);
      await page.waitForTimeout(shot.settle || 250);
      await page.screenshot({ path: `${OUT}${step.id}.jpg`, type: 'jpeg', quality: 82 });
      if (errors.length) throw new Error(errors.join('; '));
      console.log(`✓ ${step.id}`);
    } catch (e) {
      failed++;
      console.error(`✗ ${step.id}: ${e.message}`);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  await app.close();
}
if (failed) console.error('failed', failed); if (wrong.length) console.error('WRONG:', wrong.join('; '));
console.log(`Pictures saved in frontrow-manager/guide/ (${GUIDE_STEPS.length}).`);
