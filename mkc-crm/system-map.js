/* MKC CRM backend map, for Settings → System map (super admins only).
 *
 * The map is data: MAP below. The Settings section, the HTML download and
 * the PDF are all drawn from it by renderMapPage(), so to change the map,
 * change MAP only. tools/test/system-map.test.js fails when a server function
 * in api/ or an outside address the code calls is missing from MAP.
 *
 * Loaded by index.html only when a super admin opens Settings. The CRM is a
 * static page, so this file is public like the rest of it: never put a
 * secret value here, only the names of settings.
 */
(function () {
  const MAP = {
    title: 'MKC CRM: how the pieces connect',
    checked: '2026-12-15',
    summary: 'The CRM is one page on GitHub Pages that holds no keys. It signs people in and does all its work through a Cloudflare Worker, which keeps the ClickUp key, the Activity Inbox and the Outbox. The Worker hands AI and sending to server functions on Vercel, which also take in leads and bookings from JTG’s forms. ClickUp holds the records. The Worker’s code is not in the jtg-tools repo, so its part comes from how the CRM calls it.',
    width: 1530,
    height: 1060,
    nodes: [
      { id: 'team', kind: 'person', x: 50, y: 0, w: 220, h: 90, title: 'MKC team', lines: ['reps, admins, super admins'] },
      { id: 'forms', kind: 'person', x: 1020, y: 0, w: 380, h: 90, title: 'JTG forms and booking', lines: ['Fortune 5, Build My Startup, branch sites, Party Designers, start.befortune5.com'] },
      {
        id: 'page', kind: 'app', x: 0, y: 230, w: 320, h: 250, title: 'MKC CRM (the page)',
        lines: ['jtg-tools.mkcworkspace.com/mkc-crm (/crm forwards here)', 'GitHub Pages: mkc-crm/index.html', 'Holds no keys: every call goes through the Worker with the person’s 8-hour session'],
        hosts: ['raw.githubusercontent.com', 'github.com', 'calendar.google.com']
      },
      {
        id: 'worker', kind: 'app', x: 480, y: 230, w: 380, h: 250, title: 'Cloudflare Worker: mkc-crm',
        lines: ['mkc-crm.c3-jumpw.workers.dev', 'Sign-in (MKC ID and passcode), ClickUp and Sheets proxy, Activity Inbox, Outbox, message templates, AI bridge', 'Own D1 database for the Inbox and Outbox. Timers: Outbox every 5 min, Quo digest every 30 min'],
        routes: ['/auth/directory', '/auth/login', '/api/clickup', '/api/sheets', '/api/staging', '/api/scheduled-messages', '/api/action-templates', '/api/ai'],
        hosts: ['mkc-crm.c3-jumpw.workers.dev']
      },
      {
        id: 'vercel', kind: 'app', x: 1020, y: 230, w: 380, h: 250, title: 'Vercel: jtg-tools-mkc-crm (api/)',
        lines: ['AI helpers: assistant, triage, quick capture, catch-up, compose, personalize, summaries, bulk import', 'send-message: texts by Quo, email by Resend', 'Intake: lead-activity, booking-created, team-directory'],
        routes: ['assistant', 'booking-created', 'capture-classify', 'catchup-summary', 'compose-message', 'lead-activity', 'parse-import', 'personalize-message', 'send-message', 'summarize-email', 'summarize-thread', 'team-directory', 'team-directory/[clickupId]', 'triage-classify']
      },
      { id: 'frontrow', kind: 'app', x: 0, y: 630, w: 320, h: 140, title: 'MKC Core (Frontrow Manager)', lines: ['core.mkcworkspace.com', 'opens at #/add/<ClickUp id>; web-form leads go here once the CRM lists live in MKC Core'], hosts: ['frontrow-manager.mkcworkspace.com', 'core.mkcworkspace.com'] },
      { id: 'clickup', kind: 'data', x: 450, y: 620, w: 440, h: 170, title: 'ClickUp: the CRM’s records', lines: ['Leads, Pipeline, Contacts, Accounts and Tasks lists. Team Directory holds the logins.'], hosts: ['api.clickup.com', 'app.clickup.com'] },
      { id: 'sheets', kind: 'service', x: 24, y: 924, w: 232, h: 106, title: 'Google Sheets', lines: ['read and written by the Worker'], hosts: ['sheets.googleapis.com'] },
      { id: 'zoho', kind: 'service', x: 274, y: 924, w: 232, h: 106, title: 'Zoho Mail', lines: ['email into the Inbox'] },
      { id: 'quo', kind: 'service', x: 524, y: 924, w: 232, h: 106, title: 'Quo', lines: ['calls and texts into the Inbox; texts sent'], hosts: ['api.quo.com'] },
      { id: 'gemini', kind: 'service', x: 774, y: 924, w: 232, h: 106, title: 'Gemini API', lines: ['every AI helper'], hosts: ['generativelanguage.googleapis.com'] },
      { id: 'resend', kind: 'service', x: 1024, y: 924, w: 232, h: 106, title: 'Resend', lines: ['email as each rep; keys A–H, picked by domain'], hosts: ['api.resend.com'] },
      { id: 'systeme', kind: 'service', x: 1274, y: 924, w: 232, h: 106, title: 'Systeme.io', lines: ['Jump Tech Group contacts and tags'], hosts: ['api.systeme.io'] }
    ],
    groups: [{ title: 'Outside services', x: 0, y: 900, w: 1530, h: 154, titleAlign: 'left' }],
    links: [
      { from: 'team:bottom', to: 'page:top', label: 'MKC ID and passcode' },
      { from: 'forms:bottom', to: 'vercel:top', label: 'new leads, bookings' },
      { from: 'page:right', to: 'worker:left', label: 'every call' },
      { from: 'worker:right', to: 'vercel:left', label: 'AI, sending' },
      { from: 'page:bottom', to: 'frontrow:top', label: 'Add to Frontrow' },
      { from: 'worker:bottom', to: 'clickup:top', label: 'reads, writes', both: true },
      { from: 'vercel:bottom', to: 'clickup:right', label: 'new leads, comments' },
      { from: 'worker:bottom', to: [385, 900], via: 520, labelSeg: 1, label: 'Sheets, Quo, Zoho' },
      { from: 'vercel:right', to: [1440, 900], label: 'AI, email, texts, tags' }
    ]
  };

  const UPDATE_PROMPT = `You are updating the MKC CRM backend map in the GitHub repo c3jumpw/jtg-tools, file mkc-crm/system-map.js.

The map is data: the MAP object (nodes, groups and links). The Settings section, the HTML download and the PDF are all drawn from MAP, so change MAP only and leave the drawing code alone.

1. Read: mkc-crm/index.html (WORKER_BASE, authFetch and aiFetch calls, FRONTROW_MANAGER_URL, every https:// address), every file in api/ and api/_lib/ (the Vercel functions), and the root vercel.json if there is one.
2. The Cloudflare Worker's code is not in this repo. If I give you its code or its settings (routes, D1 database, timers/crons, environment variable NAMES), use them; otherwise keep the Worker's box as it is and only change what the CRM's own calls show.
3. List each app and its address; each Vercel function (files in api/, not api/_lib); the Worker routes the CRM calls; where records live; every outside service the code calls; timers; links to other MKC tools.
4. Compare that list with MAP. Add what is missing, remove what no longer exists, fix wording that is wrong. Keep each node's kind (person, app, data, service). Keep the layout on the ${MAP.width} × ${MAP.height} grid with at least 24 units between boxes, 64 where an arrow runs between them and 144 where the arrow has a label, and make boxes tall enough for their words.
5. Never write a secret value into the map: names of settings only. This file is public.
6. Set MAP.checked to today's date (YYYY-MM-DD).
7. Run: cd mkc-crm/tools && npm test. The map test fails if a function or outside address in the code is missing from MAP.
8. Add a change-log entry to mkc-crm/changelog.json (see the root CLAUDE.md): type "improved", audience "super", announce false.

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
    return { x: pt.x, y: pt.y, side };
  }

  /** Right-angle route between two ends, and where its label goes. */
  function route(map, link) {
    const a = anchor(map, link.from);
    const b = anchor(map, link.to);
    const vertical = (s) => s === 'top' || s === 'bottom';
    let pts;
    if (vertical(a.side) && (b.side === null || vertical(b.side))) {
      const midY = link.via != null ? link.via : (a.y + b.y) / 2;
      pts = a.x === b.x ? [a, b] : [a, { x: a.x, y: midY }, { x: b.x, y: midY }, b];
    } else if (!vertical(a.side) && b.side !== null && !vertical(b.side)) {
      const midX = link.via != null ? link.via : (a.x + b.x) / 2;
      pts = a.y === b.y ? [a, b] : [a, { x: midX, y: a.y }, { x: midX, y: b.y }, b];
    } else if (vertical(a.side)) {
      pts = [a, { x: a.x, y: b.y }, b];
    } else {
      pts = [a, { x: b.x, y: a.y }, b];
    }
    let best = 0; let len = -1;
    for (let i = 0; i < pts.length - 1; i++) {
      const l = Math.abs(pts[i + 1].x - pts[i].x) + Math.abs(pts[i + 1].y - pts[i].y);
      if (l > len) { len = l; best = i; }
    }
    if (link.labelSeg != null && link.labelSeg < pts.length - 1) best = link.labelSeg;
    const label = { x: (pts[best].x + pts[best + 1].x) / 2, y: (pts[best].y + pts[best + 1].y) / 2 };
    return { d: 'M' + pts.map((p) => `${p.x},${p.y}`).join(' L'), label };
  }

  function renderSvg(map) {
    const groups = (map.groups || []).map((g) =>
      `<rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="14" fill="none" stroke="#cbd5e1" stroke-width="2" stroke-dasharray="6 6"/>` +
      (g.titleAlign === 'left'
        ? `<text x="${g.x + 4}" y="${g.y - 10}" font-size="18" font-weight="700" fill="#334155">${esc(g.title)}</text>`
        : `<text x="${g.x + g.w - 4}" y="${g.y - 10}" text-anchor="end" font-size="18" font-weight="700" fill="#334155">${esc(g.title)}</text>`)).join('');
    const links = map.links.map((l) => {
      const r = route(map, l);
      const w = Math.round((l.label || '').length * 7.4 + 14);
      const text = l.label ? `<rect x="${r.label.x - w / 2}" y="${r.label.y - 12}" width="${w}" height="24" rx="6" fill="#ffffff"/>` +
        `<text x="${r.label.x}" y="${r.label.y + 5}" text-anchor="middle" font-size="14" fill="#0f172a">${esc(l.label)}</text>` : '';
      return `<path d="${r.d}" fill="none" stroke="#334155" stroke-width="2" marker-end="url(#head)"${l.both ? ' marker-start="url(#head)"' : ''}/>${text}`;
    }).join('');
    const nodes = map.nodes.map((n) => {
      const c = COLORS[n.kind] || COLORS.app;
      const extra = n.routes ? `<p class="small"><b>Routes</b> ${n.routes.map(esc).join(' · ')}</p>` : '';
      return `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${n.kind === 'data' ? 26 : 12}" fill="${c.fill}" stroke="${c.stroke}" stroke-width="2"/>` +
        `<foreignObject x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}"><div xmlns="http://www.w3.org/1999/xhtml" class="node${n.kind === 'person' ? ' center' : ''}">` +
        `<p class="t">${esc(n.title)}</p>${(n.lines || []).map((x) => `<p>${esc(x)}</p>`).join('')}${extra}</div></foreignObject>`;
    }).join('');
    return `<svg viewBox="-4 -8 ${map.width + 8} ${map.height + 16}" width="100%" role="img" aria-label="${esc(map.title)}" xmlns="http://www.w3.org/2000/svg">` +
      '<defs><marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#334155"/></marker></defs>' +
      groups + nodes + links + '</svg>';
  }

  /** The whole page: self-contained, no scripts, prints to one landscape page. */
  function renderMapPage(map) {
    map = map || MAP;
    const key = Object.entries({ person: 'People', app: 'Our apps', data: 'Where records live', service: 'Outside services' })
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
<p class="meta">Checked against the code on ${esc(map.checked)} · source: mkc-crm/system-map.js · super admins only</p>
<div class="keys">${key}</div>
${renderSvg(map)}
</body></html>`;
  }

  const api = { MAP, UPDATE_PROMPT, renderMapPage, route };
  if (typeof window !== 'undefined') window.CRM_SYSTEM_MAP = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
