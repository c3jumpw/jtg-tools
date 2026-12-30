/* MKC Core — who a lead came through (brand) and what they did (action).
 *
 * Moved from the MKC CRM's api/_lib/activities.ts (Dec 15, 2026) so the JTG
 * sites' intake can live in MKC Core once the CRM closes. Every Systeme.io tag
 * and every CRM activity line is made from it, so a tag's name, its
 * description and the CRM fields it sets can't drift apart.
 *
 * Tag names are "<BRAND> · <Action>", e.g. "BMS · Brand brief started". Brand
 * codes are the CRM's Sub-Branch codes. Each brand's contacts go to one
 * Systeme.io sub-account (lib/systeme.js): Jump Tech Group's, unless the brand
 * says systeme: 'UNYWEBS' or 'MAMBAYCO'. Systeme.io tags have no description,
 * so each tag's descriptor lives here, is written on the contact as its "Last
 * action", and is served by GET /api/lead-activity?catalog=1. */

export const BRANDS = {
  F5: { code: 'F5', name: 'The Fortune 5 Agency', branch: 'JTG', subBranch: 'F5', site: 'befortune5.com' },
  F5CEO: { code: 'F5 CEO', name: 'Fortune 5 CEO', branch: 'JTG', subBranch: 'F5 CEO', site: 'fortune5ceo.com' },
  BMS: { code: 'BMS', name: 'Build My Startup', branch: 'JTG', subBranch: 'BMS', site: 'buildmystart-up.com' },
  PD: { code: 'PD', name: 'The Party Designers', branch: 'JTG', subBranch: 'PD', site: 'wearepartydesigners.com' },
  BB: { code: 'BB', name: 'Bar Boost', branch: 'JTG', subBranch: 'BB', site: 'barboost.j-tgroup.com' },
  BLK: { code: 'BLK', name: 'Blanket Label', branch: 'JTG', subBranch: 'BLK', site: 'blanket-label.j-tgroup.com' },
  BLM: { code: 'BLM', name: 'Blloom', branch: 'JTG', subBranch: 'BLM', site: 'bloom.j-tgroup.com' },
  ACAD: { code: 'ACAD', name: 'Acad Branding', branch: 'JTG', subBranch: 'ACAD', site: 'acad.j-tgroup.com' },
  SD: { code: 'SD', name: 'Seeder', branch: 'JTG', subBranch: 'SD', site: 'seeder.j-tgroup.com' },
  BC: { code: 'BC', name: 'BC Agency', branch: 'JTG', subBranch: 'BC', site: 'bc-agency.j-tgroup.com' },
  MBC: { code: 'MBC', name: 'Media BC', branch: 'JTG', subBranch: 'MBC', site: 'media-bc.j-tgroup.com' },
  JW: { code: 'JW', name: 'Jumpwebs', branch: 'JTG', subBranch: null, site: 'jumpwebs.j-tgroup.com' },
  JTG: { code: 'JTG', name: 'Jump Tech Group', branch: 'JTG', subBranch: null, site: 'j-tgroup.com' },
  ANVIL: { code: 'Anvil', name: 'The Anvil', branch: 'MCO', subBranch: 'Anvil', site: 'mambaykanu.com', systeme: 'MAMBAYCO' },
  CRAFT: { code: 'Brand Craftsman', name: 'Brand Craftsman', branch: 'MCO', subBranch: null, site: '', systeme: 'MAMBAYCO' },
  UNY: { code: 'UNY', name: 'Unywebs', branch: 'UNY', subBranch: null, site: 'unywebs.com', systeme: 'UNYWEBS' }
};

export const ACTIONS = {
  booked_call: { label: 'Booked call', description: 'Booked a call with {brand} on its booking page.', leadSource: 'inquiry', contactType: 'potential client' },
  requested_time: { label: 'Requested a time', description: 'Asked {brand} for a meeting time because no open time suited them or nobody was bookable yet.', leadSource: 'inquiry', contactType: 'potential client' },
  discovery_form: { label: 'Discovery form', description: 'Submitted the brand discovery form for {brand}, the business intake that starts a project.', leadSource: 'inquiry', contactType: 'potential client' },
  start_form: { label: 'Start form', description: 'Submitted the "Start your build" intake form for {brand}.', leadSource: 'inquiry', contactType: 'potential client' },
  brand_brief_started: { label: 'Brand brief started', description: 'Saved at least one session of the Personal Brand Kickoff brief ({brand}); may not have finished all three.', leadSource: 'inquiry', contactType: 'potential client' },
  brand_brief_complete: { label: 'Brand brief complete', description: 'Finished all three sessions of the Personal Brand Kickoff brief ({brand}).', leadSource: 'inquiry', contactType: 'potential client' },
  contact_form: { label: 'Contact form', description: 'Sent {brand} a message through the contact form on {site}.', leadSource: 'inquiry', contactType: 'potential client' },
  design_request: { label: 'Design request', description: 'Requested a design from {brand} through the "Tell us about it" form.', leadSource: 'inquiry', contactType: 'potential client' },
  updates_signup: { label: 'Updates sign-up', description: 'Signed up for {brand} updates and news.', leadSource: 'opted-in', contactType: 'supporter' }
};

/* Which consent a brand's sign-ups are recorded under in core.email_consents:
 * the slug of its sender (core.brand_senders, Admin Console → Keys & Domains).
 * A brand with no sender of its own gets a slug of its own, never a wider
 * brand's: a yes to The Anvil isn't a yes to all of Mambay Co. Such a yes
 * lets nothing out until that brand has a sender with this slug. */
const CONSENT = { F5: 'f5', F5CEO: 'f5ceo', BMS: 'bms', PD: 'pd', JTG: 'jtg', UNY: 'uny', CRAFT: 'craftsman' };
export const isBrand = (key) => typeof key === 'string' && Object.hasOwn(BRANDS, key);
export const consentSlug = (key) => (isBrand(key) ? CONSENT[key] || key.toLowerCase() : null);

/** A tag MKC Core writes itself: "<BRAND> · <Action>". */
export function ownTag(name) {
  const t = String(name || '').trim().toLowerCase();
  return Object.values(BRANDS).some((b) => Object.values(ACTIONS).some((a) => tagName(b, a).toLowerCase() === t));
}

/** The Systeme.io sub-account a brand's contacts go to. */
export const systemeAccountOf = (brand) => brand.systeme || 'JTG';

export const tagName = (brand, action) => `${brand.code} · ${action.label}`;
export const describe = (brand, action) => action.description.replace('{brand}', brand.name).replace('{site}', brand.site);

/** A brand by its key or code, any case or spacing ("f5 ceo" → Fortune 5 CEO); null when unknown. */
export function findBrand(raw) {
  const k = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return BRANDS[k] || Object.values(BRANDS).find((b) => b.code.replace(/[^A-Z0-9]/g, '') === k) || null;
}

// Which actions each brand actually has a form for, so the guide lists the tags that can occur.
const BRAND_ACTIONS = {
  F5: ['booked_call', 'requested_time', 'discovery_form', 'contact_form'],
  BMS: ['booked_call', 'requested_time', 'start_form', 'brand_brief_started', 'brand_brief_complete', 'contact_form'],
  'F5 CEO': ['updates_signup', 'contact_form'],
  PD: ['design_request', 'contact_form'],
  'Brand Craftsman': ['updates_signup'],
  UNY: ['updates_signup', 'contact_form']
};
export function actionApplies(brand, action) {
  const list = BRAND_ACTIONS[brand.code];
  return list ? list.includes(action) : action === 'contact_form' || action === 'updates_signup';
}

/** The tag guide: every tag that can occur, with its description. */
export function catalog() {
  const tags = [];
  for (const b of Object.values(BRANDS)) {
    for (const [key, a] of Object.entries(ACTIONS)) {
      if (actionApplies(b, key)) tags.push({ tag: tagName(b, a), brand: b.name, action: key, description: describe(b, a) });
    }
  }
  return tags;
}
