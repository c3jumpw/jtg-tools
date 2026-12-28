/* The access switches in a real browser (js/app.js, js/access.js), on the same
 * sample data as the pictures: with each ready-made choice, where a manager
 * lands, what the menu holds, and that no page breaks. guide/make.js runs it. */
import { PEOPLE } from '../harness/fixtures.js';

const WANT = {
  'tasks chat': { at: '#/work', nav: ['work', 'notebooks'], chat: true },
  'crm chat': { at: '#/inbox', nav: ['inbox', 'leads', 'pipeline', 'contacts', 'crm-tasks'], chat: true },
  'clients tasks chat': { at: '#/dashboard', nav: ['dashboard', 'work', 'notebooks', 'clients', 'prompts', 'requests', 'accounts', 'orgs', 'assistants'], chat: true },
  chat: { page: true },
  '': { at: '#/guide', nav: [] }
};
const PART_PAGES = ['dashboard', 'work', 'notebooks', 'inbox', 'leads', 'pipeline', 'contacts', 'crm-tasks', 'clients', 'prompts', 'requests', 'accounts', 'orgs', 'assistants'];

export async function checkSwitches(browser, app) {
  const db = app.backend.db, id = PEOPLE.manager.id, wrong = [];
  const kept = { access: db['core.tool_access'], parts: db['core.access_parts'] };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const width of [1280, 390]) for (const [on, want] of Object.entries(WANT)) {
    const has = on.split(' '), say = (t) => wrong.push(`“${on || 'nothing'}” at ${width}: ${t}`);
    db['core.tool_access'] = [...kept.access.filter((t) => t.tool !== 'chat'), ...(has.includes('chat') ? [{ person_id: id, tool: 'chat', role: 'member' }] : [])];
    db['core.access_parts'] = [...kept.parts.filter((r) => r.person_id !== id), { person_id: id, ...Object.fromEntries(['tasks', 'crm', 'clients', 'gemini'].map((p) => [p, has.includes(p)])) }];
    const ctx = await browser.newContext({ viewport: { width, height: 800 }, timezoneId: 'America/New_York', locale: 'en-US' });
    await ctx.addCookies([{ name: 'harness_frontrow_mgr_sid', value: 'manager-token', url: app.url, httpOnly: true, sameSite: 'Lax' }]);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => say(`page error: ${e.message}`));
    const settled = () => page.waitForFunction(() => document.querySelector('#main') && !document.querySelector('#main .loading'), null, { timeout: 10000 });
    try {
      await page.goto(app.url, { waitUntil: 'networkidle' });
      if (want.page) {
        await page.waitForSelector('main.chat-page .chat-list', { timeout: 10000 });
        if (await page.locator('.sidebar, .tabbar').count()) say('the menu shows beside the chat');
        await page.goto(`${app.url}/#/leads`); await page.waitForTimeout(200);
        if (!(await page.locator('main.chat-page').count())) say('a closed page opened');
        await page.locator('a[href="#/profile"]').first().click();
        await page.waitForSelector('.sidebar, .tabbar', { state: 'attached', timeout: 5000 }).catch(() => say('My Profile didn’t open')); await settled();
        if (await page.locator('.err-box').count()) say('My Profile shows an error');
        // And back: the logo leads to the chat again.
        await page.evaluate(() => { document.querySelector('a.brand').click(); });
        await page.waitForSelector('main.chat-page .chat-list', { timeout: 5000 }).catch(() => say('the logo didn’t lead back to the chat'));
      } else {
        await settled();
        const nav = (await page.locator('.sidebar nav a').evaluateAll((els) => els.map((e) => e.dataset.nav))).filter((n) => PART_PAGES.includes(n));
        if (!same(nav, want.nav)) say(`the menu holds ${nav.join(', ') || 'none'}`);
        const at = await page.evaluate(() => document.title);
        if (await page.locator('.err-box').count()) say(`an error on the first page (${at})`);
        if (await page.locator('.capture-btn:not(.chat-btn)').count()) say('Capture shows without Gemini');
        if (Boolean(await page.locator('.chat-btn').count()) !== Boolean(want.chat)) say('Team Chat’s button is wrong');
        // Every page in the menu opens; a closed one goes to the first page instead of an error.
        for (const p of [...want.nav, 'leads', 'clients', 'work', 'profile', 'profile/settings', 'guide']) {
          await page.evaluate((x) => { location.hash = `#/${x}`; }, p); await page.waitForTimeout(120); await settled();
          const err = page.locator('.err-box');
          if (await err.count()) say(`${p}: ${await err.first().innerText()}`);
        }
      }
    } catch (e) { say(e.message.split('\n')[0]); }
    await ctx.close();
  }
  db['core.tool_access'] = kept.access; db['core.access_parts'] = kept.parts;
  return wrong;
}
