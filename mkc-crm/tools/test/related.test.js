// Related records: link and unlink leads, contacts, deals and accounts from a record's Related tab,
// and tie a new deal to an existing account and contact while creating it.
const { chromium } = require('playwright');
const assert = require('assert');
const { newPage, FX } = require('../harness/mock');
const FILE = process.argv[2] || require('../harness/mock').APP;
const L = { leads: '901710477809', pipe: '901710326878', contacts: '901710477009', accounts: '901710481777' };
const deal = FX.lists[L.pipe].filter(t => !t.parent)[0];
const [contact, contact2] = FX.lists[L.contacts].filter(t => !t.parent);
const account = FX.lists[L.accounts].filter(t => !t.parent)[0];
const lead = FX.lists[L.leads].filter(t => !t.parent)[0];
// Pipeline has Relationship fields to Accounts (by linked list) and Contacts (by name); Contacts has none for Leads.
const listFields = {
  [L.pipe]: [
    { id: 'rel-acct', name: 'Associated Account', type: 'list_relationship', type_config: { subcategory_id: L.accounts } },
    { id: 'rel-contact', name: 'Main Contact', type: 'list_relationship', type_config: {} },
    { id: '123d310a-e7f1-4d26-a951-622cdf169915', name: 'Next Action', type: 'drop_down', type_config: { options: [{ id: 'na-admin', name: 'Awaiting Admin', orderindex: 0 }, { id: 'na-ds', name: 'Schedule a Discovery Session', orderindex: 1 }] } }
  ],
  [L.contacts]: [{ id: 'rel-deals', name: 'Deals', type: 'list_relationship', type_config: { subcategory_id: L.pipe } }],
  [L.accounts]: [], [L.leads]: []
};

(async () => {
  const browser = await chromium.launch();
  const { page, errors } = await newPage(browser, { mobile: false, opts: { listFields } });
  await page.goto('file://' + FILE);
  await page.waitForFunction(() => /Synced/.test(document.getElementById('sync-label').textContent));
  const calls = async () => page.evaluate(() => window.__calls.map(x => ({ key: x.key, b: x.b })));
  const reset = () => page.evaluate(() => { window.__calls.length = 0; });
  const openRelated = async (id, type) => {
    await page.evaluate(([i, t]) => openProfile(i, t), [id, type]); await page.waitForTimeout(400);
    await page.evaluate(() => renderPfRelated(S.currentEntry.task, document.getElementById('pf-body')));
  };
  // The same person can be both a lead and a contact, so pick by kind too.
  const linkTo = async (text, name, kind) => {
    const opt = `#rel-results .rel-opt:has(.badge:text-is("${kind}")):has-text("${name}")`;
    await page.fill('#rel-search', text);
    await page.waitForSelector(opt);
    await reset();
    await page.locator(opt).first().dispatchEvent('mousedown');
    await page.waitForFunction(n => [...document.querySelectorAll('#rel-section .related-item')].some(e => e.textContent.includes(n)), name);
  };

  // A deal: the account goes on the field that points at Accounts, the contact on the one named for contacts.
  await openRelated(deal.id, 'pipeline');
  assert.match(await page.textContent('#rel-section'), /Nothing linked yet/);
  await page.fill('#rel-search', 'zz-no-such');
  assert.match(await page.textContent('#rel-results'), /No lead, contact, deal or account matches/);
  await linkTo(account.name.slice(0, 5), account.name, 'Account');
  let cs = await calls();
  assert.deepStrictEqual(cs.find(x => x.key.endsWith(`POST /task/${deal.id}/field/rel-acct`)).b.value, { add: [account.id], rem: [] });
  assert.ok(cs.some(x => x.key.endsWith(`POST /task/${deal.id}/comment`) && x.b.comment_text.startsWith(`[LOG] Linked to Account: ${account.name}`)));
  await linkTo(contact.name.slice(0, 5), contact.name, 'Contact');
  cs = await calls();
  assert.deepStrictEqual(cs.find(x => x.key.endsWith(`POST /task/${deal.id}/field/rel-contact`)).b.value, { add: [contact.id], rem: [] });
  // Already-linked records are not offered again.
  await page.fill('#rel-search', account.name.slice(0, 5));
  await page.waitForTimeout(150);
  assert.ok(!(await page.textContent('#rel-results')).includes(account.name));

  // Unlink takes it off the same field.
  await reset();
  await page.locator(`#rel-section .related-item:has-text("${account.name}") .rel-x`).click();
  await page.waitForFunction(n => ![...document.querySelectorAll('#rel-section .related-item')].some(e => e.textContent.includes(n)), account.name);
  cs = await calls();
  assert.deepStrictEqual(cs.find(x => x.key.endsWith(`POST /task/${deal.id}/field/rel-acct`)).b.value, { add: [], rem: [account.id] });

  // From the other side: a contact has no field for Deals→ it does ("Deals"); for a lead it has none, so a task link is used.
  await openRelated(contact2.id, 'contacts');
  await linkTo(lead.name.slice(0, 5), lead.name, 'Lead');
  cs = await calls();
  assert.ok(cs.some(x => x.key.endsWith(`POST /task/${contact2.id}/link/${lead.id}`)), 'falls back to a ClickUp task link');
  // …and it shows on the lead too, opening the right kind of record.
  await openRelated(lead.id, 'leads');
  assert.ok((await page.textContent('#rel-section')).includes(contact2.name));
  await page.locator(`#rel-section .related-item:has-text("${contact2.name}")`).click(); await page.waitForTimeout(400);
  assert.strictEqual(await page.evaluate(() => S.currentEntry.type), 'contacts');

  // New deal: typing finds the account and contact; saving links both and fills the email.
  await page.evaluate(() => { closeProfile(); openNewEntryModal('Deal'); });
  await page.waitForSelector('#nf-rel-contact');
  await page.fill('#nf-dealname', 'Hive ordering system');
  await page.fill('#nf-acctname', account.name.slice(0, 5));
  await page.locator(`#nf-rel-account-results .rel-opt:has-text("${account.name}")`).first().dispatchEvent('mousedown');
  assert.strictEqual(await page.inputValue('#nf-acctname'), account.name);
  assert.match(await page.textContent('#nf-rel-account-picked'), /Will be linked to this account/);
  await page.fill('#nf-rel-contact', contact.name.slice(0, 5));
  await page.locator(`#nf-rel-contact-results .rel-opt:has(.badge:text-is("Contact")):has-text("${contact.name}")`).first().dispatchEvent('mousedown');
  const email = await page.evaluate(id => { const c = getCF(S.entries.contacts.find(t => t.id === id)); return c['primary contact email'] || c.email || ''; }, contact.id);
  if (email) assert.strictEqual(await page.inputValue('#nf-email'), email);
  await reset();
  await page.click('#em-submit');
  await page.waitForFunction(() => window.__calls.some(x => /\/field\/rel-contact$/.test(x.key)), null, { timeout: 15000 });
  cs = await calls();
  const made = cs.find(x => x.key.endsWith(`POST /list/${L.pipe}/task`));
  assert.strictEqual(made.b.name, 'Hive ordering system');
  assert.strictEqual(cs.find(x => x.key.endsWith('/field/123d310a-e7f1-4d26-a951-622cdf169915')).b.value, 'na-ds', 'a new deal starts with its Next Action');
  const linkCalls = cs.filter(x => /\/field\/rel-(acct|contact)$/.test(x.key));
  assert.deepStrictEqual(linkCalls.map(x => [x.key.split('/').pop(), x.b.value.add[0]]).sort(), [['rel-acct', account.id], ['rel-contact', contact.id]]);

  // Typing over a pick drops it: free text creates no link.
  await page.waitForTimeout(800);
  await page.evaluate(() => { openNewEntryModal('Deal'); });
  await page.waitForSelector('#nf-rel-contact');
  await page.fill('#nf-acctname', account.name.slice(0, 5));
  await page.locator(`#nf-rel-account-results .rel-opt`).first().dispatchEvent('mousedown');
  await page.fill('#nf-acctname', 'A brand new company');
  assert.strictEqual(await page.evaluate(() => Object.keys(S._nfRel).length), 0);

  // Unlinking asks first; that prompt is the only dialog.
  assert.deepStrictEqual(errors.filter(e => e.kind === 'dialog').length, 1);
  const real = errors.filter(e => e.kind !== 'dialog');
  assert.deepStrictEqual(real, [], 'page errors: ' + JSON.stringify(real));
  await browser.close();
  console.log('related.test.js: ok');
})().catch(err => { console.error(err); process.exit(1); });
