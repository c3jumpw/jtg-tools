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
  'work-big': { as: 'boss', hash: '#/work/big', then: async (page) => { await page.waitForSelector('.wb-hints'); await page.waitForTimeout(200); } },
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

const missing = GUIDE_STEPS.filter((s) => !SHOTS[s.id]).map((s) => s.id);
if (missing.length) { console.error(`No picture set-up for: ${missing.join(', ')}. Add them to SHOTS in tools/guide/make.js.`); process.exit(1); }

await mkdir(OUT, { recursive: true });
const app = await start();
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
let failed = 0;
try {
  for (const step of GUIDE_STEPS.filter((g) => ['work-big', 'work-dashboard'].includes(g.id))) {
    const shot = SHOTS[step.id];
    const access = app.backend.db['core.tool_access'];
    app.backend.db['core.tool_access'] = [...access.filter((t) => t.tool !== 'chat'), ...(shot.chat || []).map((w) => ({ person_id: PEOPLE[w].id, tool: 'chat', role: 'member' }))];
    const ctx = await browser.newContext({ viewport: shot.viewport || { width: 1280, height: 800 }, deviceScaleFactor: 1, colorScheme: 'light', timezoneId: 'America/New_York', locale: 'en-US' });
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
  const EXTRA = [
    ['big', '#/work/big', async (p) => { await p.waitForSelector('.wb-hints'); }],
    ['tip', '#/work/big', async (p) => { await p.waitForSelector('.wb-hints'); await p.focus('button.wt-mark.wt-late, button.wt-mark.wt-pace'); }],
    ['edit', '#/work/big', async (p) => { await p.waitForSelector('.wb-hints'); await p.click('.wb-head button'); await p.waitForSelector('.modal .wt-edit-main'); }, '.modal'],
    ['idea', '#/work/big', async (p) => { await p.waitForSelector('.wb-hints'); await p.click('.wb-act .btn-secondary'); await p.waitForSelector('.modal .wt-edit-main, .modal'); await p.click('.modal >> text=Add a milestone'); }, '.modal'],
    ['pick', '#/work/big', async (p) => { await p.click('[data-tour="work-big-add"]'); await p.waitForSelector('.modal select'); }],
    ['list', `#/work/p/${WK.jtgTasks}`, async (p) => { await p.waitForSelector('.wk-prog'); }],
    ['dash', `#/work/p/${WK.dash}`, async (p) => { await p.waitForSelector('.wt'); }]
  ];
  for (const theme of ['']) for (const [size, viewport] of [['phone', { width: 390, height: 844 }], ['computer', { width: 1280, height: 800 }]]) for (const [name, hash, then] of theme ? EXTRA.slice(0, 1) : EXTRA) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: size === 'phone' ? 2 : 1, colorScheme: 'light', timezoneId: 'America/New_York', locale: 'en-US', isMobile: size === 'phone', hasTouch: size === 'phone' });
    await ctx.addCookies([{ name: 'harness_frontrow_mgr_sid', value: 'boss-token', url: app.url, httpOnly: true, sameSite: 'Lax' }]);
    await ctx.addInitScript(() => { try { localStorage.setItem('push.nudge', '1'); } catch { /* fine */ } });
    const page = await ctx.newPage(); const errors = [];
    page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    try {
      if (name === 'big' && size === 'phone') await page.setViewportSize({ width: 390, height: 2080 });
      await page.goto(`${app.url}/${hash}`, { waitUntil: 'networkidle' });
      if (theme) await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await then(page); await page.waitForTimeout(350);
      const wide = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth, [...document.querySelectorAll('.wt *, .wb *, .wb-hints *, .modal *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && getComputedStyle(e).visibility !== 'hidden' && (r.right > innerWidth + 1 || r.left < -1); }).slice(0, 5).map((e) => e.className || e.tagName)]);
      await page.screenshot({ path: `${OUT}_x-${name}-${size}${theme ? `-${theme}` : ''}.jpg`, type: 'jpeg', quality: 80, fullPage: !['tip', 'edit', 'idea', 'pick'].includes(name) });
      console.log(`EXTRA ${name} ${size} ${theme} width ${wide[0]}/${wide[1]} out: ${JSON.stringify(wide[2])} errors: ${JSON.stringify(errors)}`);
    } catch (e) { console.log(`EXTRA FAILED ${name} ${size} ${theme}: ${e.message} ${JSON.stringify(errors)}`); }
    await ctx.close();
  }
  { // Using it, on the sample data: turn down, set up a suggestion, add a list with copied milestones, a refusal, an edit.
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/New_York', locale: 'en-US' });
    await ctx.addCookies([{ name: 'harness_frontrow_mgr_sid', value: 'boss-token', url: app.url, httpOnly: true, sameSite: 'Lax' }]);
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const db = app.backend.db; const step = async (n, f) => { try { console.log(`FLOW ${n}: ${JSON.stringify(await f())}`); } catch (e) { console.log(`FLOW FAILED ${n}: ${e.message.slice(0, 300)}`); } };
    const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    const go = async () => { await p.goto(`${app.url}/#/work/big`, { waitUntil: 'networkidle' }); await p.reload({ waitUntil: 'networkidle' }); await p.waitForSelector('.wb'); await p.waitForTimeout(500); };
    await step('idea', async () => {
      await go(); await p.click('.wb-hints .wb-act .btn-secondary'); await p.waitForSelector('.modal');
      await p.click('.modal button[type=submit]'); await p.waitForTimeout(600); const said = `${await p.textContent('.modal .form-err')} / lists made: ${db['core.work_projects'].filter((x) => x.name === 'Spring open house').length}`;
      await p.fill('.modal input[type=date]', day(80));
      for (let i = 0; i < 3; i++) { await p.click('.modal >> text=Add a milestone'); await p.locator('.wt-edit-main input[type=text]').nth(i).fill(`Step ${i + 1}`); await p.locator('.wt-edit-main input[type=date]').nth(i).fill(day(20 + i * 20)); }
      await p.click('.modal button[type=submit]'); await p.waitForTimeout(1200);
      const made = db['core.work_projects'].filter((x) => x.name === 'Spring open house'); const first = made.length;
      // The real database gives a new list an empty dashboard column; the stand-in leaves it out.
      if (made[0] && made[0].dashboard === undefined) { made[0].dashboard = null; await p.click('.modal button[type=submit]'); await p.waitForTimeout(1200); }
      return { said, first, lists: db['core.work_projects'].filter((x) => x.name === 'Spring open house').length, big: made[0] && made[0].dashboard && made[0].dashboard.big, closed: db['core.work_items'].find((i) => i.title.startsWith('Big project?')).closed, cards: await p.locator('.wb').count(), hints: await p.locator('.wb-hints li').count() };
    });
    await step('add with copy', async () => {
      await go(); await p.click('[data-tour="work-big-add"]'); await p.waitForSelector('.modal select');
      await p.locator('.modal select').first().selectOption(WK.jtgContent); await p.locator('.modal select').nth(1).selectOption(WK.sites);
      await p.click('.modal button[type=submit]'); await p.waitForSelector('.modal .wt-edit-main'); const rows = await p.locator('.wt-edit-main').count();
      await p.fill('.modal textarea', 'A steady plan'); await p.click('.modal button[type=submit]'); await p.waitForTimeout(1200);
      const d = db['core.work_projects'].find((x) => x.name === 'Content Strategy').dashboard; return { rows, big: d.big, ends: d.ends_on, ms: d.milestones.map((m) => m.due_on), metrics: d.metrics.length, cards: await p.locator('.wb').count() };
    });
    await step('edit', async () => {
      await go(); await p.click('[aria-label="Edit Client site refresh"]'); await p.waitForSelector('.modal .wt-edit-main');
      await p.locator('.wt-edit-by select').nth(3).selectOption('label'); await p.locator('.wt-edit-by input[type=text]').nth(2).fill('Wave-2'); await p.click('.modal button[type=submit]'); await p.waitForTimeout(1200);
      const d = db['core.work_projects'].find((x) => x.name === 'Client site refresh').dashboard; return { draft: d.dates_draft, ms: d.milestones.map((m) => m.counts || null), starts: d.starts_on };
    });
    await step('take off', async () => {
      await go(); await p.click('[aria-label="Edit Content Strategy"]'); await p.waitForSelector('.modal'); await p.click('text=Show on Big Projects'); await p.click('.modal button[type=submit]'); await p.waitForTimeout(1200);
      return { cards: await p.locator('.wb').count(), on: db['core.work_projects'].find((x) => x.name === 'Content Strategy').dashboard.on };
    });
    console.log(`FLOW page errors: ${JSON.stringify(errs)}`); await ctx.close();
  }
} finally {
  await browser.close();
  await app.close();
}
if (failed) { console.error(`${failed} picture(s) failed.`); process.exit(1); }
console.log(`Pictures saved in frontrow-manager/guide/ (${GUIDE_STEPS.length}).`);
