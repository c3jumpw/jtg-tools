// Throwaway: presses the real buttons on invented data and takes pictures. Never merged.
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { start } from './harness/server.js';
import { SALE } from './harness/fixtures.js';
const OUT = new URL('./close-shots/', import.meta.url).pathname;
await mkdir(OUT, { recursive: true });
const app = await start(); app.backend.db['core.lists'].forEach((l) => { l.home = 'core'; }); const browser = await chromium.launch(); let bad = 0;
const ok = (c, m, extra = '') => { console.log(`${c ? '✓' : '✗'} ${m}${c ? '' : ` ${extra}`}`); if (!c) bad++; };
const sent = () => app.backend.sent.texts.length + app.backend.sent.emails.length;
const open = async (hash, viewport = { width: 1280, height: 900 }) => {
  const ctx = await browser.newContext({ viewport, colorScheme: 'light', timezoneId: 'America/New_York', locale: 'en-US', isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
  await ctx.addCookies([{ name: 'harness_frontrow_mgr_sid', value: 'boss-token', url: app.url, httpOnly: true, sameSite: 'Lax' }]);
  await ctx.addInitScript(() => { try { localStorage.setItem('push.nudge', '1'); localStorage.setItem('sales.view.pipeline', localStorage.getItem('sales.view.pipeline') || 'board'); } catch {} });
  const page = await ctx.newPage(); page.errs = []; page.on('pageerror', (e) => page.errs.push(e.message));
  page.setDefaultTimeout(8000);
  await page.goto(`${app.url}/${hash}`, { waitUntil: 'networkidle' });
  return page;
};
const menu = async (page, label) => { await page.click('[data-tour="sales-more"] > summary'); await page.getByRole('button', { name: label, exact: true }).or(page.getByRole('menuitem', { name: label, exact: true })).first().click(); await page.waitForSelector('.modal'); };
const reason = '.modal select[aria-label="Reason"]', body = '.modal textarea';
const run = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name, e.message.split('\n')[0]); } };
const shot = (page, n) => page.screenshot({ path: `${OUT}${n}.png` });
const tidy = (page) => page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));

await run('won', async () => {
  const before = sent(); const page = await open(`#/pipeline/${SALE.deal}`);
  await menu(page, 'Closed Won');
  ok((await page.inputValue('[data-tour="deal-message"]')) === 'deal_won_start', 'won: starts on the welcome');
  await shot(page, '1-close');
  await page.click('.modal button[type=submit]'); await page.waitForSelector(reason);
  ok((await page.locator('.modal').count()) === 1, 'won: one pop-up at a time');
  const text = await page.inputValue(body);
  ok(/it’s official\. Welcome!/.test(text) && !/\{\{|\[/.test(text), 'won: opens the welcome, nothing left to fill in', text);
  await page.selectOption(reason, 'waived');
  ok(/we’re doing this\. We’ve waived the cost, so there’s nothing for you to pay\. Next, I’ll/.test(await page.inputValue(body)), 'the reason goes where the template wants it', await page.inputValue(body));
  await tidy(page); await shot(page, '2-message');
  await page.fill(body, `${await page.inputValue(body)} P.S. My own line.`);
  await page.selectOption(reason, 'own'); await page.locator('.modal input[aria-label="The reason, in your words"]').fill('It was on the house'); await page.keyboard.press('Tab');
  const edited = await page.inputValue(body);
  ok(/P\.S\. My own line\./.test(edited) && !/waived/.test(edited), 'changing the reason keeps your edits', edited);
  ok(sent() === before, 'nothing sent while writing');
  await page.click('.modal button:has-text("Don’t Send")');
  ok((await page.locator('.modal').count()) === 0 && sent() === before, 'Don’t Send: closed, nobody messaged');
  ok(/Closed/i.test(await page.locator('#main').innerText()), 'the deal stays closed');
  ok(!page.errs.length, 'no page errors', page.errs.join());
});
await run('finished', async () => {
  const page = await open('#/pipeline/smpl-deal-5'); await menu(page, 'Closed Won');
  await page.locator('.modal select').filter({ hasText: 'Overdue' }).selectOption('Paid');
  ok((await page.inputValue('[data-tour="deal-message"]')) === 'deal_won_done', 'paid: switches to “the work is finished”');
  await page.selectOption('[data-tour="deal-message"]', ''); await page.click('.modal button[type=submit]'); await page.waitForTimeout(900);
  ok((await page.locator('.modal').count()) === 0, 'No message: no pop-up');
});
await run('lost + send', async () => {
  const before = sent(); const page = await open('#/pipeline/smpl-deal-1');
  await menu(page, 'Closed Lost'); await page.click('.modal button[type=submit]'); await page.waitForSelector(reason);
  const text = await page.inputValue(body);
  ok(/No hard feelings at all/.test(text), 'lost: its own message', text);
  ok(/^\[First Name\],/.test(text), 'nobody linked: asks for the name', text);
  ok(await page.locator('.modal input[aria-label="Their phone number or email"]').isVisible(), 'nobody linked: a place to type who');
  await shot(page, '3-nobody-linked');
  await page.click('.modal button[type=submit]'); await page.waitForTimeout(300);
  ok(sent() === before && (await page.locator('.modal .form-err').innerText()).length > 5, 'won’t send with nobody to send to');
  await page.locator('.modal input[aria-label="Their phone number or email"]').fill('(470) 555-0142');
  await page.click('.modal button[type=submit]'); await page.waitForTimeout(300);
  ok(sent() === before && /bracket/.test(await page.locator('.modal .form-err').innerText()), 'won’t send with the name missing');
  await page.fill(body, text.replace('[First Name]', 'Sam')); await page.click('.modal button[type=submit]');
  await page.waitForFunction(() => !document.querySelector('.modal'));
  ok(sent() === before + 1, 'Send: one text goes', String(sent() - before));
  ok(/Text sent/.test(await page.locator('#main').innerText()), 'and it’s on the deal’s activity');
});
await run('void', async () => {
  const before = sent(); let page = await open('#/pipeline/smpl-deal-2');
  await menu(page, 'Void the Deal');
  ok((await page.inputValue('[data-tour="deal-message"]')) === '', 'void: starts on no message');
  await shot(page, '4-void');
  await page.click('.modal button[type=submit]'); await page.waitForTimeout(900);
  ok((await page.locator('.modal').count()) === 0 && sent() === before, 'void: no pop-up, nobody messaged');
  page = await open('#/pipeline/smpl-deal-4'); await menu(page, 'Void the Deal'); await page.selectOption('[data-tour="deal-message"]', 'deal_void');
  await page.click('.modal button[type=submit]'); await page.waitForSelector(reason);
  ok(/closed out your project/.test(await page.inputValue(body)), 'void, with a message: its own words');
});
await run('list', async () => {
  const before = sent(); const page = await open('#/pipeline'); await page.getByRole('button', { name: /^List/ }).first().click();
  const sel = () => page.locator('table select.wk-status');
  await sel().first().selectOption('negotiation'); await page.waitForTimeout(700);
  ok((await page.locator('.modal').count()) === 0, 'a step that isn’t chosen stays quiet');
  await sel().first().selectOption('closed / won'); await page.waitForSelector(reason);
  ok(true, 'the list’s status menu offers it'); await page.keyboard.press('Escape');
  console.log('  open deals left in the list:', await page.locator('tbody .wk-pick input').count());
});
await run('settings + lead', async () => {
  let page = await open('#/prompts'); await page.click('[data-tour="status-messages"] > summary');
  await page.getByLabel('Leads: when it becomes nurturing').selectOption('nurture_checkin'); await page.waitForTimeout(500);
  await tidy(page); await page.locator('[data-tour="status-messages"]').screenshot({ path: `${OUT}5-settings.png` });
  page = await open(`#/leads/${SALE.lead}`); await page.locator('.wk-item-side select.wk-status').selectOption('nurturing'); await page.waitForSelector('.modal textarea');
  const t = await page.inputValue(body); ok(/just checking in/.test(t), 'a lead’s status offers what was chosen', t);
  ok((await page.locator(reason).count()) === 0, 'and has no close reason');
  ok(!page.errs.length, 'no page errors', page.errs.join());
});
await run('several at once', async () => {
  const before = sent(); const page = await open('#/leads'); await page.getByRole('button', { name: /^List/ }).first().click();
  console.log('  leads in the list:', await page.locator('tbody .wk-pick input').count());
  for (const n of [0, 1]) { await page.locator('tbody .wk-pick input').nth(n).click(); await page.waitForTimeout(250); }
  ok((await page.locator('.wk-bulk').innerText()).includes('2 selected'), 'two leads ticked');
  await page.locator('.wk-bulk select').first().selectOption('nurturing'); await page.waitForTimeout(2000);
  const t = (await page.locator('.toast').allInnerTexts()).join(' '); ok(/on 2 leads/.test(t), 'both changed', t);
  ok((await page.locator('.modal').count()) === 0 && sent() === before, 'several at once: no pop-up, nobody messaged');
});
await run('phone', async () => {
  const page = await open('#/pipeline/smpl-deal-6', { width: 390, height: 844 });
  await page.locator('.wk-item-side select.wk-status').selectOption('closed / lost'); await page.waitForSelector(reason);
  await page.selectOption(reason, 'waived'); await tidy(page); await shot(page, '6-phone');
  const over = await page.evaluate(() => { const m = document.querySelector('.modal'); return m.scrollWidth - m.clientWidth; }); ok(over <= 1, 'fits a phone', `${over}px over`);
});
await browser.close(); await app.close();
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
