/* Every pop-up and panel can be closed on a phone.
 *
 *   node guide/phone.js        (part of npm test)
 *
 * Opens each kind at phone size on the sample data, scrolls it to its end, and
 * closes it the way a thumb would: × or Close must be on the screen, with
 * nothing over it, 40px or more, and it must work. Also while a panel is still
 * loading, when it couldn't load, and with the largest text. (MK, Jan 1: a
 * deal's × was past the edge of his iPhone, and the only way out was to quit.)
 * Add a line to POPUPS for a new kind of pop-up. */
import { start } from '../harness/server.js';
import { SALE, CO, PEOPLE } from '../harness/fixtures.js';

let chromium;
try { ({ chromium } = await import('playwright')); } catch { console.log('Phone check skipped: Playwright isn’t installed here (npm install). GitHub runs it.'); process.exit(0); }

const tap = (sel) => (p) => p.locator(sel).first().click();
const LOADS = /api\/(sales|work)\?view=(record|item)/;
const deal = `#/pipeline/p/${SALE.deal}`;
/** name: [address, how it opens, what opens] */
const POPUPS = {
  deal: [deal, null, '.wk-panel'],
  'deal, still loading': [deal, null, '.wk-panel', (r) => new Promise((ok) => { setTimeout(ok, 4000); }).then(() => r.continue()).catch(() => null)],
  'deal that didn’t load': [deal, null, '.wk-panel', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"It didn’t load."}' })],
  lead: [`#/leads/p/${SALE.lead}`, null, '.wk-panel'],
  contact: [`#/contacts/p/${SALE.contact}`, null, '.wk-panel'],
  task: ['#/work', async (p, { url, task }) => { await p.goto(`${url}/${task}`); }, '.wk-panel'],
  'pop-up with a form': [deal, tap('[data-tour="sales-edit"]'), '.modal'],
  message: [deal, tap('[data-tour="sales-message"]'), '.modal'],
  search: ['#/dashboard', async (p) => { await p.locator('.tabbar button', { hasText: 'Search' }).click(); await p.fill('.sr-head input', 'su'); await p.waitForSelector('.sr-list'); }, '.sr-modal'],
  menu: ['#/dashboard', tap('[data-tour="mobile-more"]'), '.msheet'],
  'Team Chat': ['#/dashboard', tap('.chat-top'), '.chat-panel'],
  tour: ['#/guide', tap('button:has-text("Start the tour")'), '.sheet'],
  'What’s new': ['#/guide', tap('button:has-text("What’s")'), '.sheet'],
  picture: ['#/work', async (p, { url, photos }) => { await p.goto(`${url}/${photos}`); await p.locator('.rt img').first().click(); }, '.rt-back'],
  portfolio: [`#/clients/${CO.bakery}/portfolio`, async (p) => { await p.click('.pf-views a:has-text("Client View")'); await p.locator('.pf-client .pf-open').first().click(); }, '.pf-back'],
  'one at a time': ['#/work', tap('button:has-text("one by one")'), '.mw-stepper']
};

/** Scrolls what opened to its end and looks for a way out that's really on the screen. */
function wayOut(sel) {
  const root = [...document.querySelectorAll(sel)].pop();
  for (const e of [root, ...root.querySelectorAll('*')]) if (e.scrollHeight > e.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight;
  const outs = [...root.querySelectorAll('button, a')].filter((e) => /^(close|cancel|done|got it|skip tour|stop here|×)$/i.test(e.textContent.trim()) || /^close/i.test(e.getAttribute('aria-label') || ''));
  for (const e of outs) {
    const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, top = document.elementFromPoint(x, y);
    if (r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1 && Math.min(r.width, r.height) >= 40 && top && (e === top || e.contains(top))) return { x, y };
  }
  return null;
}
const showing = (sel) => [...document.querySelectorAll(sel)].some((e) => e.getClientRects().length);

const app = await start();
for (const who of ['boss', 'manager', 'am']) app.backend.db['core.tool_access'].push({ person_id: PEOPLE[who].id, tool: 'chat', role: 'member' });
const page6 = app.backend.db['core.notebook_pages'].find((g) => /!\[/.test(g.body || '') && /file:/.test(g.body || ''));
const item = app.backend.db['core.work_items'].find((i) => !i.parent_id && !i.closed && i.project_id);
const at = { url: app.url, photos: `#/notebook/${page6.notebook_id}/${page6.id}`, task: `#/work/p/${item.project_id}/${item.id}` };
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
let bad = 0, n = 0;
try {
  for (const text of ['', 'largest']) {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, timezoneId: 'America/New_York', locale: 'en-US' });
    await ctx.addCookies([{ name: 'harness_frontrow_mgr_sid', value: 'boss-token', url: app.url, httpOnly: true, sameSite: 'Lax' }]);
    await ctx.addInitScript((t) => { try { localStorage.setItem('push.nudge', '1'); } catch { /* fine */ } if (t) new MutationObserver(() => { const r = document.documentElement; if (r && r.getAttribute('data-text') !== t) r.setAttribute('data-text', t); }).observe(document, { attributes: true, childList: true, subtree: true }); }, text);
    for (const [name, [hash, open, sel, loads]] of Object.entries(POPUPS)) {
      const page = await ctx.newPage(), label = `${name}${text ? ', largest text' : ''}`;
      page.setDefaultTimeout(8000);
      n++;
      try {
        if (loads) await page.route(LOADS, loads);
        await page.goto(`${app.url}/${hash}`);
        await page.waitForFunction(() => document.querySelector('#main') && !document.querySelector('#app > .loading'));
        if (!loads) await page.waitForFunction(() => !document.querySelector('#main .loading'));
        if (open) await open(page, at);
        await page.waitForFunction(showing, sel);
        if (!loads) await page.waitForFunction(() => !document.querySelector('#main .loading'));
        await page.waitForTimeout(350);
        const out = await page.evaluate(wayOut, sel);
        if (!out) throw new Error('no way to close it on the screen');
        await page.touchscreen.tap(out.x, out.y);
        await page.waitForFunction((s) => ![...document.querySelectorAll(s)].some((e) => e.getClientRects().length), sel, { timeout: 4000 }).catch(() => { throw new Error('tapping close didn’t close it'); });
      } catch (e) { bad++; console.error(`✗ ${label}: ${e.message.split('\n')[0]}`); }
      await page.close();
    }
    await ctx.close();
  }
} finally { await browser.close(); await app.close(); }
if (bad) { console.error(`Phone check: ${bad} of ${n} can’t be closed on a phone.`); process.exit(1); }
console.log(`Phone check passed: ${n} pop-ups and panels close on a phone.`);
process.exit(0);
