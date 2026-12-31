import { select, insert, patch, remove } from './core.js';
import { sanitizeHtml } from './sanitize.js';

/* The demo client: a sample company with one contact and a few published
 * updates, so super admins can open the client portal and see what clients
 * see, and preview the Manager as a lower role with something to look at.
 *
 * Walled off from real work:
 *   - companies.demo = true and source 'manual', so the ClickUp sync (which
 *     only touches source 'clickup') never changes or hides it;
 *   - the contact's address is on a reserved .invalid domain, so lib/mail.js
 *     never sends it anything, and it has no ClickUp id, so no notes are
 *     written to ClickUp for it;
 *   - everything here is invented (no real client data).
 */

export const DEMO = {
  company: 'Sample Client (demo)',
  contactName: 'Sam Sample',
  email: 'sample.client@frontrow-demo.invalid'
};

const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1f2937;line-height:1.55;margin:0;padding:28px;max-width:720px}
h1{font-size:26px;margin:0 0 6px}h2{font-size:18px;margin:26px 0 8px}.lead{color:#4b5563;font-size:17px;margin:0 0 18px}
.card{border:1px solid #e5e7eb;border-radius:12px;padding:16px 18px;margin:14px 0;background:#f9fafb}
.stat{display:inline-block;min-width:140px;margin:6px 14px 6px 0}.stat b{display:block;font-size:24px}
ol li,ul li{margin:6px 0}.tag{display:inline-block;background:#eef2ff;color:#3730a3;border-radius:999px;padding:2px 10px;font-size:13px}
</style></head><body>${body}</body></html>`;

/** Sample updates, oldest first. Invented content only. */
export const DEMO_UPDATES = [
  {
    type: 'update', title: 'Welcome to your client portal',
    summary: 'Where you will find every update, task and guide from your team.',
    body: page('Welcome', `<h1>Welcome to your client portal</h1><p class="lead">Everything your team sends you lands here, newest first.</p>
<div class="card"><h2>What you will see</h2><ul><li><b>Updates</b>: progress, results and next steps.</li><li><b>Tasks</b>: the one thing we need from you, with a due date.</li><li><b>Guides</b>: step-by-step how-tos.</li></ul></div>
<p>Questions? Reply to any email from your account manager.</p>`)
  },
  {
    type: 'report', title: 'November results at a glance',
    summary: 'Leads, calls booked and what we are changing next month.',
    body: page('November results', `<h1>November results</h1><p class="lead">A sample report: all figures are invented.</p>
<div class="card"><span class="stat"><b>48</b>new leads</span><span class="stat"><b>12</b>calls booked</span><span class="stat"><b>25%</b>booked from leads</span></div>
<h2>What worked</h2><ul><li>The new landing page brought in twice as many sign-ups.</li><li>Follow-up texts within an hour doubled bookings.</li></ul>
<h2>Next month</h2><ol><li>Test a shorter sign-up form.</li><li>Add a reminder the day before each call.</li></ol>`)
  },
  {
    type: 'task', title: 'Send us your logo files',
    summary: 'We need your logo as a PNG or SVG to finish the new pages.',
    body: page('Your task', `<h1>Send us your logo files</h1><p class="lead"><span class="tag">Your task</span> Due by Friday.</p>
<div class="card"><ol><li>Find your logo as a PNG (transparent background) or SVG.</li><li>Reply to your account manager's email with the files attached.</li><li>Tell us if you have a light version for dark backgrounds.</li></ol></div>`)
  },
  {
    type: 'guide', title: 'Add Frontrow to your phone',
    summary: 'Open your portal like an app, straight from your home screen.',
    body: page('Add to your phone', `<h1>Add Frontrow to your phone</h1><p class="lead">Two taps, and your portal opens like an app.</p>
<h2>iPhone</h2><ol><li>Open your portal in Safari.</li><li>Tap Share, then <b>Add to Home Screen</b>.</li></ol>
<h2>Android</h2><ol><li>Open your portal in Chrome.</li><li>Tap the menu, then <b>Install app</b>.</li></ol>`)
  }
];

const DEFAULT_DB = { select, insert, patch, remove };

export async function findDemo(db = DEFAULT_DB) {
  const companies = await db.select('frontrow', 'companies', 'select=id,name,organization_id,active&demo=eq.true&order=active.desc,created_at.asc') || [];
  const contacts = await db.select('frontrow', 'contacts', `select=id,email,full_name&email=eq.${encodeURIComponent(DEMO.email)}`) || [];
  return { company: companies[0] || null, contact: contacts[0] || null };
}

/** Creates the demo client, or brings it back to its starting state, in the
 *  given organization. Safe to run again: it never makes a second one. */
export async function setupDemo(organizationId, personId, db = DEFAULT_DB) {
  let { company, contact } = await findDemo(db);
  if (company) {
    await db.patch('frontrow', 'companies', `id=eq.${company.id}`, { organization_id: organizationId, active: true, name: DEMO.company });
  } else {
    company = (await db.insert('frontrow', 'companies', {
      name: DEMO.company, organization_id: organizationId, source: 'manual', demo: true, active: true, branding: {}
    }))[0];
  }
  if (contact) {
    await db.patch('frontrow', 'contacts', `id=eq.${contact.id}`, { active: true, full_name: DEMO.contactName });
  } else {
    contact = (await db.insert('frontrow', 'contacts', { email: DEMO.email, full_name: DEMO.contactName, active: true }))[0];
  }
  await db.insert('frontrow', 'contact_companies', { contact_id: contact.id, company_id: company.id, role: 'owner', source: 'manual' },
    { onConflict: 'contact_id,company_id' });
  // Sample updates: replaced each time, so the portal always shows the set
  // above, one day apart and newest last.
  await db.remove('frontrow', 'updates', `company_id=eq.${company.id}`);
  const start = Date.now() - DEMO_UPDATES.length * 86400000;
  for (const [i, u] of DEMO_UPDATES.entries()) {
    const at = new Date(start + i * 86400000).toISOString();
    await db.insert('frontrow', 'updates', {
      company_id: company.id, type: u.type, title: u.title, summary: u.summary, notes: '',
      body_html: sanitizeHtml(u.body), status: 'published', published_at: at,
      created_by: personId || null, published_by: personId || null
    });
  }
  return { company: { ...company, organization_id: organizationId }, contact };
}

/** Removes the demo client and everything hanging off it. Once it has a site request, whose record is never deleted (sql/062), it's switched off instead. */
export async function removeDemo(db = DEFAULT_DB) {
  const { company, contact } = await findDemo(db);
  if (company && (await db.select('frontrow', 'requests', `select=id&company_id=eq.${company.id}&limit=1`) || []).length) {
    await db.patch('frontrow', 'companies', `id=eq.${company.id}&demo=eq.true`, { active: false, requests_on: false });
    if (contact) {
      for (const t of ['account_tokens', 'client_sessions', 'accounts']) await db.remove('frontrow', t, `contact_id=eq.${contact.id}`);
      await db.patch('frontrow', 'contacts', `id=eq.${contact.id}`, { active: false });
    }
    return true;
  }
  if (company) {
    for (const t of ['updates', 'contact_companies', 'staff_company_assignments']) {
      await db.remove('frontrow', t, `company_id=eq.${company.id}`);
    }
    await db.remove('frontrow', 'companies', `id=eq.${company.id}&demo=eq.true`);
  }
  if (contact) {
    for (const t of ['account_tokens', 'client_sessions', 'accounts', 'contact_companies']) {
      await db.remove('frontrow', t, `contact_id=eq.${contact.id}`);
    }
    await db.remove('frontrow', 'contacts', `id=eq.${contact.id}`);
  }
  return Boolean(company || contact);
}
