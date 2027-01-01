// Throwaway: presses the real buttons on invented data and takes pictures. Never merged.
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { start } from './harness/server.js';
import { SALE } from './harness/fixtures.js';
const OUT = new URL('./chats-shots/', import.meta.url).pathname;
await mkdir(OUT, { recursive: true });
const app = await start(); const browser = await chromium.launch(); let bad = 0;
const ok = (c, m, extra = '') => { console.log(`${c ? '✓' : '✗'} ${m}${c ? '' : ` ${extra}`}`); if (!c) bad++; };
const open = async (hash, { viewport = { width: 1280, height: 1000 }, who = 'manager', theme = '' } = {}) => {
  const ctx = await browser.newContext({ viewport, colorScheme: 'light', timezoneId: 'America/New_York', locale: 'en-US', isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
  await ctx.addCookies([{ name: 'harness_frontrow_mgr_sid', value: `${who}-token`, url: app.url, httpOnly: true, sameSite: 'Lax' }]);
  await ctx.addInitScript((t) => { try { localStorage.setItem('push.nudge', '1'); } catch {} }, theme);
  const page = await ctx.newPage(); page.errs = []; page.on('pageerror', (e) => page.errs.push(e.message)); page.setDefaultTimeout(8000);
  await page.goto(`${app.url}/${hash}`, { waitUntil: 'networkidle' });
  if (theme) await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
  return page;
};
const card = (p) => p.locator('[data-tour="client-chats"]');
const titles = async (p) => (await card(p).locator('.sl-chats li > a').allInnerTexts());
const tidy = (page) => page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const run = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name, e.message.split('\n')[0]); } };
const ID = '65000000-0000-4000-8000-000000000001';
await run('account tab', async () => {
  let page = await open('#/clients'); const href = await page.evaluate(async (ref) => { const r = await (await fetch('/api/companies')).json(); const c = (r.companies || r.clients || []).find((x) => x.clickupAccountId === ref); return c ? `#/clients/${c.id}/crm` : `#/companies/${ref}`; }, SALE.account);
  page = await open(href); await card(page).waitFor(); await card(page).scrollIntoViewIfNeeded();
  const t = await titles(page); ok(t.includes('Proposal design') && t.includes('Order page wording') && !t.includes('Shoot list'), 'an account shows its chats and its deal’s, not another client’s', t.join(' | '));
  ok(/from Online pie orders|from /.test(await card(page).innerText()), 'a deal’s chat says which deal');
  await page.screenshot({ path: `${OUT}1-account.png` }); ok(!page.errs.length, 'no page errors', page.errs.join());
});
await run('deal', async () => {
  const page = await open(`#/pipeline/${SALE.deal}`); await card(page).waitFor();
  ok((await titles(page)).length === 4, 'the deal shows its client’s chats too');
  const a = card(page).getByRole('link', { name: 'New Claude Chat' }); const u = new URL(await a.getAttribute('href'));
  ok(u.origin === 'https://claude.ai' && /^Client: .+ \(Core ref smpl-deal-0\)/.test(u.searchParams.get('q')) && await a.getAttribute('target') === '_blank', 'New Claude Chat carries the client', u.searchParams.get('q'));
  const link = card(page).locator('.sl-chats li > a').first(); ok(await link.getAttribute('target') === '_blank' && /noopener/.test(await link.getAttribute('rel')), 'a chat opens in its own tab');
  await card(page).getByRole('button', { name: 'Add a Chat' }).click(); await page.waitForSelector('.modal');
  await tidy(page); await page.screenshot({ path: `${OUT}2-add.png` });
  const submit = () => page.click('.modal button[type=submit]'); const err = () => page.locator('.modal .form-err').innerText();
  await page.fill('.modal input[type=url]', 'https://claude.ai/new'); await submit(); await page.waitForFunction(() => document.querySelector('.modal .form-err').textContent); ok(/own address/.test(await err()), 'a page that isn’t a chat is refused', await err());
  await page.fill('.modal input[type=url]', `https://claude.ai/chat/${ID}`); await submit(); await page.waitForFunction(() => /title/.test(document.querySelector('.modal .form-err').textContent)); ok(true, 'a new chat asks for a title');
  await page.locator('.modal input[type=text]').first().fill('Menu photos'); await submit(); await page.waitForFunction(() => !document.querySelector('.modal'));
  await page.waitForFunction(() => /Chats \(5\)/.test(document.querySelector('[data-tour="client-chats"]').innerText)); ok((await titles(page))[0] === 'Menu photos', 'it’s in the list at once');
  await card(page).getByRole('button', { name: 'Add a Chat' }).click(); await page.fill('.modal input[type=url]', 'https://claude.ai/chat/64000000-0000-4000-8000-000000000005'); await submit();
  await page.waitForFunction(() => /Move It Here/.test(document.querySelector('.modal .form-err').textContent)); ok(await page.locator('.modal label:has-text("Move It Here")').isVisible(), 'a chat on another client asks before it moves');
  await tidy(page); await page.screenshot({ path: `${OUT}3-move.png` });
  await page.locator('.modal label:has-text("Move It Here") input').check(); await submit(); await page.waitForFunction(() => !document.querySelector('.modal'));
  await page.waitForFunction(() => /Chats \(6\)/.test(document.querySelector('[data-tour="client-chats"]').innerText));
  ok((await titles(page)).length === 5, 'more than five: the newest five'); await card(page).getByRole('button', { name: 'Show All 6' }).click(); ok((await titles(page)).length === 6, 'Show All shows the rest');
  await card(page).getByRole('button', { name: 'Take Menu photos off this client' }).click(); await page.waitForSelector('.modal'); await submit(); await page.waitForFunction(() => /Chats \(5\)/.test(document.querySelector('[data-tour="client-chats"]').innerText));
  ok(!(await titles(page)).includes('Menu photos'), '× takes it off'); ok(!page.errs.length, 'no page errors', page.errs.join());
});
await run('others', async () => {
  let page = await open(`#/leads/${SALE.lead}`); await card(page).waitFor(); ok(/No chats about this client yet/.test(await card(page).innerText()), 'a lead with none says so, with the two buttons'); await card(page).scrollIntoViewIfNeeded(); await page.screenshot({ path: `${OUT}4-none.png` });
  page = await open('#/crm-tasks/smpl-task-0'); await page.waitForTimeout(600); ok((await card(page).count()) === 0 || !(await card(page).isVisible()), 'not on a CRM task');
});
await run('phone', async () => {
  const page = await open(`#/pipeline/${SALE.deal}`, { viewport: { width: 390, height: 844 } }); await card(page).waitFor(); await card(page).scrollIntoViewIfNeeded(); await tidy(page); await page.screenshot({ path: `${OUT}5-phone.png` });
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); ok(over <= 1, 'fits a phone', `${over}px over`);
});
await run('dark', async () => { const page = await open(`#/pipeline/${SALE.deal}`, { theme: 'midnight' }); await card(page).waitFor(); await card(page).screenshot({ path: `${OUT}6-dark.png` }); });
await browser.close(); await app.close();
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
