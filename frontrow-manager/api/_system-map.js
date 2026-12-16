/* Frontrow backend map, for Admin Console → System map (super admins only).
 *
 * The map is data: MAP below. The page, the HTML download and the PDF are all
 * drawn from it by renderMapPage(), so to change the map, change MAP only.
 * test/system-map.test.js fails when a server route or an outside service in
 * the code is missing from MAP, so the map can't quietly fall behind.
 *
 * This file sits under api/ with a leading underscore: Vercel neither turns
 * it into a route nor serves it as a public file. The map is only handed out
 * by /api/system-map, to super admins.
 *
 * Never put secret values here: name environment variables only.
 */

export const MAP = {
  title: 'Frontrow: how the pieces connect',
  checked: '2026-12-16',
  summary: 'Two apps on Vercel share one Supabase database. Clients read updates, reply and mark tasks done in the portal; the MKC team writes, reviews and publishes in the Manager, directly or from the CRM’s Add to Frontrow. Both apps note client activity in ClickUp (so it shows in the CRM) and send email through Resend; the Manager uses Gemini for short writing help and runs two daily jobs. The Manager also hosts MKC Core’s server functions: a copy of the CRM and MKC office lists from ClickUp (webhooks plus a nightly pass) in the core schema, and the MKC office’s one door to it. Both deploy from GitHub c3jumpw/jtg-tools on every push to main.',
  width: 1870,
  height: 980,
  // kind: person | app | data | service (sets the colour)
  nodes: [
    { id: 'clients', kind: 'person', x: 30, y: 0, w: 240, h: 80, title: 'Clients', lines: ['on a phone or computer'] },
    { id: 'team', kind: 'person', x: 980, y: 0, w: 240, h: 80, title: 'MKC team', lines: ['Manager users, by role'] },
    { id: 'crm', kind: 'app', x: 1270, y: 0, w: 260, h: 110, title: 'MKC CRM', lines: ['jtg-tools.mkcworkspace.com/mkc-crm', 'GitHub Pages'] },
    {
      id: 'portal', kind: 'app', x: 0, y: 205, w: 300, h: 300, title: 'Frontrow (client portal)',
      lines: ['frontrow.mkcworkspace.com', 'Vercel: jtg-tools-frontrow · folder frontrow/', 'Sign in (password or email link), read updates (read receipts), reply, mark tasks done, choose emails'],
      routes: ['access', 'access-confirm', 'login', 'manifest', 'me', 'page', 'replies', 'set-password', 'token', 'updates', 'view'],
      env: ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'CLICKUP_API_TOKEN', 'RESEND_API_KEY', 'FROM_EMAIL', 'FRONTROW_URL', 'MANAGER_URL']
    },
    {
      id: 'db', kind: 'data', x: 450, y: 200, w: 340, h: 400, title: 'Supabase · MKC-Admin project',
      lines: [
        'frontrow schema: organizations, branches, companies (with rhythm and review), contacts, accounts, sign-in links, client sessions, updates, update reads, update replies, email choices, access requests, staff assignments, staff seen, settings, sync runs',
        'core schema, shared with MKC Admin: people, tool access, staff sessions, magic links, audit log',
        'MKC Core Message: core.message_templates (seeded from the CRM) and core.messages (sent and scheduled); pg_cron job core-tick every 5 minutes',
        'MKC Core Inbox: core.inbox_lines, core.inbox_line_people (who else sees a line), core.inbox_items (texts, calls, voicemails), core.inbox_settings (the Quo webhook and its signing key)',
        'MKC Core team profiles: core.person_profiles (position, HR details, main organization, Quo line, theme) and frontrow.staff_org_assignments (the organizations each person is part of)',
        'MKC Core (core schema): lists, tasks, task comments, task links, mirror runs, mirror state, the Sales outbox and ClickUp edits to moved lists — the copy of ClickUp work, and where each list lives (ClickUp, or MKC Core once moved)',
        'MKC Core Work (core schema): spaces, folders, projects, items, assignees, space members, the day’s lineup and the office desk’s places',
        'MKC Core keys (core.api_keys): fingerprints of the keys other MKC services use to call MKC Core',
        'MKC Core digital team (core schema): agents, agent activity, agent files and versions; private storage bucket agent-files. Assistants write from their Claude chats through the Supabase connector; each has a people row (no sign-in) so Work items can be assigned to it'
      ]
    },
    {
      id: 'manager', kind: 'app', x: 940, y: 205, w: 320, h: 340, title: 'Frontrow Manager',
      lines: ['core.mkcworkspace.com (also frontrow-manager.mkcworkspace.com)', 'Vercel: mkc-core · folder frontrow-manager/', 'Dashboard, clients, review and publishing, client conversations, team, settings', 'Templates (templates): the client portal invite, copied, emailed through Resend or texted through Quo from the sender’s own Quo line, to one typed address or number', 'Message (messages): texts and emails from a Sales record, from templates or AI, now or scheduled; logged on the record. Scheduled ones go out on a 5-minute timer (Supabase pg_cron → messages?op=tick, key in the vault)', 'Inbox (inbox, quo-webhook): Quo’s texts, calls and voicemails in, signed; matched to records by phone, logged, replied to. Capture (capture): notes, tasks, dates and leads from what someone says, confirmed first; Summarize on a record', 'For the JTG sites and the booking system, moved from the CRM (team-directory, lead-activity, booking-created): the team list and booking links, form actions and bookings into the CRM lists here, Systeme.io tags. X-Form-Secret: FORM_SECRET, INTAKE_SECRET or a forms key; they take the CRM part once the lists live in MKC Core', 'Team profiles (team, profile): position, organizations, accounts, HR details and theme; super admins edit everyone, each person their own basics', 'My Work as a private calendar link (calendar; Google, Apple or Outlook Calendar fetch it, no sign-in, only its hash kept)', 'Daily jobs (Vercel cron): ClickUp sync, then MKC Core’s copy, 07:17 UTC; reminders, weekly summaries and report drafts 12:41 UTC', 'Assistants (agent-files): each Digital Team assistant’s files and versions; managers upload pictures and PDFs straight from the browser to the private Storage bucket agent-files at a one-time address (CSP connect-src allows the Supabase project), then it is recorded as the next version; opening a stored file hands out a 5-minute signed link', 'MKC Core: ClickUp webhooks in (core-hook; edits to a list that lives in MKC Core are logged, not copied), the office’s door (core-office), which answers from the Work space now that the office files in MKC Core (Dec 14), and the CRM’s web-form intake (core-intake, with a key made in Admin Console → MKC Core → Connections)'],
      routes: ['accounts', 'activity', 'assignments', 'assist', 'auth-callback', 'auth-me', 'auth-request', 'companies', 'contacts', 'core-hook', 'core-intake', 'core-office', 'core-sync', 'daily', 'dashboard', 'demo', 'orgs', 'replies', 'requests', 'settings', 'sync', 'system-map', 'team', 'updates', 'view', 'work', 'sales', 'calendar', 'templates', 'profile', 'messages', 'inbox', 'quo-webhook', 'capture', 'team-directory', 'lead-activity', 'booking-created', 'agent-files'],
      env: ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'CLICKUP_API_TOKEN', 'RESEND_API_KEY', 'FROM_EMAIL', 'CLIENT_FROM_EMAIL', 'FRONTROW_URL', 'SITE_URL', 'PORTAL_ADMIN_EMAILS', 'CRON_SECRET', 'GEMINI_API_KEY', 'OFFICE_CORE_KEY', 'QUO_API_KEY', 'FORM_SECRET', 'INTAKE_SECRET', 'SYSTEME_API_KEY']
    },
    { id: 'clickup', kind: 'service', x: 24, y: 640, w: 460, h: 132, title: 'ClickUp API (the CRM’s workspace)', hosts: ['api.clickup.com', 'app.clickup.com'], lines: ['CRM lists and the office’s SA - Digital Team lists. In: daily sync, MKC Core’s copy (webhooks, nightly, and a morning comment catch-up), activity. MKC Core moves CRM records between lists with ClickUp’s v3 API. Out: [FRONTROW] notes, new contacts, the office’s approved changes.'] },
    {
      id: 'office', kind: 'app', x: 1560, y: 225, w: 290, h: 300, title: 'MKC office',
      lines: ['mkp-office.mkcworkspace.com', 'Vercel: mkp-tools-office · repo c3jumpw/mkp-tools', 'MK’s assistants. Reads the team’s lists and makes the changes MK approves, through MKC Core’s office door (server to server, OFFICE_CORE_KEY)', 'Its own data and Mission Control stay in the mkp-tools project']
    },
    { id: 'resend', kind: 'service', x: 530, y: 640, w: 460, h: 132, title: 'Resend (email)', hosts: ['api.resend.com'], lines: ['To clients: sign-in links, new-update emails, replies, weekly summaries. To the team: sign-in links, client replies, tasks done, reviews, due reminders, report drafts.'] },
    { id: 'quo', kind: 'service', x: 1560, y: 640, w: 290, h: 132, title: 'Quo (texts, calls)', hosts: ['api.quo.com'], lines: ['Out: texts from a person’s Quo line (Templates, Message, Inbox replies); the account’s numbers. In: a webhook to quo-webhook for the Inbox. Key: QUO_API_KEY.'] },
    { id: 'systeme', kind: 'service', x: 24, y: 812, w: 460, h: 132, title: 'Systeme.io (Jump Tech Group)', hosts: ['api.systeme.io'], lines: ['Form actions and bookings that come to MKC Core (lead-activity, booking-created): the contact is added or updated and tagged “<BRAND> · <Action>”, with a Last action line. Key: SYSTEME_API_KEY (a Jump Tech Group sub-account key).'] },
    { id: 'gemini', kind: 'service', x: 1036, y: 640, w: 470, h: 132, title: 'Gemini API (Google)', hosts: ['generativelanguage.googleapis.com'], lines: ['Short writing help only: titles, summaries, email notes, reply drafts, tidying ClickUp activity. Level set in Admin Console → AI drafting. Key: GEMINI_API_KEY.'] }
  ],
  groups: [{ title: 'Outside services', x: 0, y: 616, w: 1870, h: 352 }],
  // from/to: a node id with a side (top | right | bottom | left), or [x, y]
  links: [
    { from: 'clients:bottom', to: 'portal:top', label: 'sign in, read updates' },
    { from: 'team:bottom', to: 'manager:top', label: 'sign in by email link' },
    { from: 'crm:bottom', to: [1220, 205], label: 'Add to Frontrow' },
    { from: 'office:left', to: 'manager:right', label: 'office door', both: true },
    { from: 'portal:right', to: 'db:left', label: 'reads, writes', both: true },
    { from: 'manager:left', to: 'db:right', label: 'reads, writes', both: true },
    { from: 'portal:bottom', to: [150, 616], label: 'ClickUp, Resend' },
    { from: 'manager:bottom', to: [1100, 616], label: 'ClickUp, Resend, Gemini, Quo (both ways), Systeme.io' }
  ]
};

export const UPDATE_PROMPT = `You are updating the Frontrow backend map in the GitHub repo c3jumpw/jtg-tools, file frontrow-manager/api/_system-map.js.

The map is data: the MAP object (nodes, groups and links). The page, the HTML download and the PDF are all drawn from MAP, so change MAP only and leave renderMapPage() alone.

1. Read the code of both apps: every file in frontrow/api, frontrow/lib, frontrow-manager/api and frontrow-manager/lib, both vercel.json files (routes, crons), the SQL migrations in frontrow-manager/sql/, and both SETUP.md files.
2. List: each app and its address; each server route (the files in api/, without .js; skip files starting with _); the database schemas and their tables; every outside service the code calls (search for https:// hosts); scheduled jobs; links to other MKC tools; and the environment variable NAMES each app reads.
3. Compare that list with MAP. Add what is missing, remove what no longer exists, fix wording that is wrong. Keep each node's kind (person, app, data, service). Keep the layout on the ${MAP.width} × ${MAP.height} grid with at least 24 units between boxes, 64 where an arrow runs between them and 144 where the arrow has a label, and make boxes tall enough for their words (about 22 units per line at 16px, 40 characters per 300 units of width).
4. Never write a secret value into the map: environment variable names only.
5. Set MAP.checked to today's date (YYYY-MM-DD).
6. Run: cd frontrow-manager && npm test. The map test fails if a route or outside host in the code is missing from MAP.
7. Add a change-log entry for the update (see the root CLAUDE.md), audience "super", announce false.

Reply with the complete updated file and a short list of what changed on the map.`;

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const COLORS = {
  person: { fill: '#ffffff', stroke: '#94a3b8' },
  app: { fill: '#dbeafe', stroke: '#3b82f6' },
  data: { fill: '#dcfce7', stroke: '#16a34a' },
  service: { fill: '#ffedd5', stroke: '#f97316' }
};

function anchor(map, end) {
  if (Array.isArray(end)) return { x: end[0], y: end[1], side: null };
  const [id, side] = end.split(':');
  const n = map.nodes.find((x) => x.id === id);
  if (!n) throw new Error(`system map: no node "${id}"`);
  const pt = {
    top: { x: n.x + n.w / 2, y: n.y }, bottom: { x: n.x + n.w / 2, y: n.y + n.h },
    left: { x: n.x, y: n.y + n.h / 2 }, right: { x: n.x + n.w, y: n.y + n.h / 2 }
  }[side];
  if (!pt) throw new Error(`system map: bad side "${side}" on ${id}`);
  return { ...pt, side };
}

/** Right-angle route between two anchors, and where its label goes. */
export function route(map, link) {
  const a = anchor(map, link.from);
  const b = anchor(map, link.to);
  const vertical = (s) => s === 'top' || s === 'bottom';
  let pts;
  if (vertical(a.side) && (b.side === null || vertical(b.side))) {
    const midY = link.via != null ? link.via : (a.y + b.y) / 2;
    pts = a.x === b.x ? [a, b] : [a, { x: a.x, y: midY }, { x: b.x, y: midY }, b];
  } else if (!vertical(a.side) && (b.side === null || !vertical(b.side)) && b.side !== null) {
    const midX = link.via != null ? link.via : (a.x + b.x) / 2;
    pts = a.y === b.y ? [a, b] : [a, { x: midX, y: a.y }, { x: midX, y: b.y }, b];
  } else if (vertical(a.side)) {
    pts = [a, { x: a.x, y: b.y }, b];
  } else {
    pts = [a, { x: b.x, y: a.y }, b];
  }
  // Label on the longest segment.
  let best = 0; let len = -1;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.abs(pts[i + 1].x - pts[i].x) + Math.abs(pts[i + 1].y - pts[i].y);
    if (l > len) { len = l; best = i; }
  }
  const label = { x: (pts[best].x + pts[best + 1].x) / 2, y: (pts[best].y + pts[best + 1].y) / 2 };
  return { d: 'M' + pts.map((p) => `${p.x},${p.y}`).join(' L'), label };
}

export function renderSvg(map = MAP) {
  const groups = (map.groups || []).map((g) =>
    `<rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="14" fill="none" stroke="#cbd5e1" stroke-width="2" stroke-dasharray="6 6"/>` +
    `<text x="${g.x + g.w - 4}" y="${g.y - 10}" text-anchor="end" font-size="18" font-weight="700" fill="#334155">${esc(g.title)}</text>`).join('');
  const links = map.links.map((l) => {
    const r = route(map, l);
    const w = Math.round(l.label.length * 7.4 + 14);
    const text = l.label ? `<rect x="${r.label.x - w / 2}" y="${r.label.y - 12}" width="${w}" height="24" rx="6" fill="#ffffff"/>` +
      `<text x="${r.label.x}" y="${r.label.y + 5}" text-anchor="middle" font-size="14" fill="#0f172a">${esc(l.label)}</text>` : '';
    return `<path d="${r.d}" fill="none" stroke="#334155" stroke-width="2" marker-end="url(#head)"${l.both ? ' marker-start="url(#tail)"' : ''}/>${text}`;
  }).join('');
  const nodes = map.nodes.map((n) => {
    const c = COLORS[n.kind] || COLORS.app;
    const extra = n.routes ? `<p class="small"><b>Routes</b> /api/${n.routes.map(esc).join(' · ')}</p>` : '';
    return `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${n.kind === 'data' ? 26 : 12}" fill="${c.fill}" stroke="${c.stroke}" stroke-width="2"/>` +
      `<foreignObject x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}"><div xmlns="http://www.w3.org/1999/xhtml" class="node${n.kind === 'person' ? ' center' : ''}">` +
      `<p class="t">${esc(n.title)}</p>${(n.lines || []).map((x) => `<p>${esc(x)}</p>`).join('')}${extra}</div></foreignObject>`;
  }).join('');
  return `<svg viewBox="-4 -8 ${map.width + 8} ${map.height + 16}" width="100%" role="img" aria-label="${esc(map.title)}" xmlns="http://www.w3.org/2000/svg">` +
    `<defs><marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#334155"/></marker>` +
    `<marker id="tail" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#334155"/></marker></defs>` +
    groups + nodes + links + '</svg>';
}

/** The whole page: self-contained, no scripts, prints to one landscape page. */
export function renderMapPage(map = MAP) {
  const key = Object.entries({ person: 'People', app: 'Our apps', data: 'Where data lives', service: 'Outside services' })
    .map(([k, label]) => `<span class="key"><i style="background:${COLORS[k].fill};border-color:${COLORS[k].stroke}"></i>${label}</span>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(map.title)}</title><style>
@page{size:landscape;margin:10mm}
*{box-sizing:border-box}body{margin:0;padding:24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;background:#fff}
h1{font-size:26px;margin:0 0 6px}.sum{max-width:1100px;color:#334155;margin:0 0 10px;line-height:1.45}
.meta{color:#64748b;font-size:13px;margin:0 0 14px}.keys{margin:0 0 16px}.key{display:inline-flex;align-items:center;gap:6px;margin-right:16px;font-size:13px;color:#334155}
.key i{display:inline-block;width:16px;height:12px;border:2px solid;border-radius:3px}
.node{padding:10px 12px;font-size:14px;line-height:1.35;height:100%;overflow:hidden}.node.center{text-align:center}
.node p{margin:0 0 5px}.node .t{font-weight:700;font-size:16px}.node .small{font-size:12px;color:#334155}
@media print{body{padding:0}.sum{font-size:12px}}
</style></head><body>
<h1>${esc(map.title)}</h1>
<p class="sum">${esc(map.summary)}</p>
<p class="meta">Checked against the code on ${esc(map.checked)} · source: frontrow-manager/api/_system-map.js · super admins only</p>
<div class="keys">${key}</div>
${renderSvg(map)}
</body></html>`;
}
