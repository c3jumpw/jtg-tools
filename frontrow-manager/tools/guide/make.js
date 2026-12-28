/* Throwaway: pictures of the dashboard for review, on this branch only. */
import { chromium } from 'playwright';
import { start } from '../harness/server.js';
import { WK } from '../harness/fixtures.js';
const OUT = new URL('../../guide/', import.meta.url).pathname;
const app = await start(); const browser = await chromium.launch(); let bad = 0;
const at = `#/work/p/${WK.dash}`;
const SIZES = { wide: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const settings = async (page) => { await page.click('[data-tour="work-dashboard-edit"]'); await page.waitForSelector('.wd-row'); await page.waitForTimeout(300); };
const SHOTS = [
  ['dash', at, null, true], ['guide', at, null, false], ['settings', at, settings, false], ['settings-end', at, async (p) => { await settings(p); await p.evaluate(() => { const m = document.querySelector('.modal'); m.scrollTop = m.scrollHeight; document.querySelector('.modal-back').scrollTop = 99999; }); await p.waitForTimeout(200); }, false],
  ['list', at, async (p) => { await p.click('.view-seg [data-mode="list"]'); await p.waitForTimeout(300); }, true],
  ['panel', `${at}/32000000-0000-4000-8000-000000000105`, async (p) => { await p.waitForSelector('.wk-panel h1'); await p.waitForTimeout(400); }, false],
  ['menu', `#/work/p/${WK.jtgTasks}`, async (p) => { await p.locator('[aria-label="List settings"]').click(); await p.waitForTimeout(200); }, false],
  ['turned-on', `#/work/p/${WK.jtgTasks}`, async (p) => { await p.locator('[aria-label="List settings"]').click(); await p.getByRole('menuitem', { name: 'Add a Dashboard' }).click(); await p.waitForSelector('.wd-row'); await p.locator('.modal textarea').fill('Every client site ready for the new year.'); await p.locator('.modal [type=submit]').click(); await p.waitForSelector('.wd-goal-text'); await p.waitForTimeout(400); }, true],
  ['dark', at, async (p) => { await p.evaluate(() => document.documentElement.setAttribute('data-theme', 'midnight')); await p.waitForTimeout(200); }, true]
];
for (const [size, viewport] of Object.entries(SIZES)) for (const [name, hash, then, fullPage, who] of SHOTS) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: size === 'phone' ? 2 : 1, colorScheme: 'light', timezoneId: 'America/New_York', locale: 'en-US', isMobile: size === 'phone', hasTouch: size === 'phone' });
  await ctx.addCookies([{ name: 'harness_frontrow_mgr_sid', value: `${who || 'boss'}-token`, url: app.url, httpOnly: true, sameSite: 'Lax' }]);
  await ctx.addInitScript(() => { localStorage.setItem('push.nudge', '1'); });
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  try {
    await page.goto(`${app.url}/${hash}`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => !document.querySelector('#main .loading'), null, { timeout: 10000 });
    if (then) await then(page);
    await page.screenshot({ path: `${OUT}zz-${name}-${size}.jpg`, type: 'jpeg', quality: 85, fullPage });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    console.log(name, size, 'overflow', wide, errors.join(' | '));
  } catch (e) { bad++; console.error('✗', name, size, e.message, errors.join(' | ')); await page.screenshot({ path: `${OUT}zz-${name}-${size}-failed.jpg`, type: 'jpeg', quality: 70 }).catch(() => {}); }
  await ctx.close();
}
await browser.close(); await app.close(); process.exit(0);
