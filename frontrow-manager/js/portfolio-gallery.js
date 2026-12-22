/* Frontrow — an account's portfolio, drawn (lib/portfolio-view.js gives the data).
 * Shared by the client portal's Portfolio page and MKC Core's Portfolio tab
 * (its drafts and its client view); copied, and a test keeps the copies identical.
 *
 * Every piece is a card. A piece with a picture shows it; one without (a
 * strategy, a setup, a report) gets a designed cover in its group's color,
 * with its kind, title and what it did for the client, so thinking and
 * running work sits in the gallery as plainly as a flyer does (MK, Dec 21:
 * "cleverly position even things like strategies, so that it can be
 * comprehensive of value of work"). A card opens the viewer: the picture,
 * video, email or file, what it did, and the pictures inside it.
 *
 * Self-contained: its own element helper, no imports, styles in css/portfolio.css. */

function el(tag, attrs, kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.setAttribute('style', v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else e.setAttribute(k, v);
  }
  for (const kid of [].concat(kids == null ? [] : kids)) {
    if (kid == null || kid === false) continue;
    e.append(typeof kid === 'string' ? document.createTextNode(kid) : kid);
  }
  return e;
}

// One line drawing per group, 24×24, stroked with the card's color.
const GLYPHS = {
  strategy: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/><path d="M12 3v2M21 12h-2"/>',
  creative: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-8 9"/>',
  content: '<path d="M3 11v2a1 1 0 001 1h3l6 4V6L7 10H4a1 1 0 00-1 1z"/><path d="M17 9a4 4 0 010 6"/>',
  systems: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  reporting: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  other: '<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6"/>',
  duty: '<path d="M4 12l5 5L20 6"/>'
};
function glyph(group, color, size = 24) {
  const span = el('span', { class: 'pf-glyph', 'aria-hidden': 'true' });
  // A fixed drawing from the list above: no outside text goes in.
  span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="${/^#[0-9a-f]{6}$/i.test(color) ? color : '#475569'}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${GLYPHS[group] || GLYPHS.other}</svg>`;
  return span;
}

const fmtDay = (d) => { const t = new Date(`${d}T12:00:00Z`); return Number.isNaN(t.getTime()) ? '' : t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); };
const tint = (hex, a) => { const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || ''); return m ? `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})` : `rgba(71,85,105,${a})`; };

/** A piece's cover: its picture, or a designed cover for work without one. */
export function cover(item) {
  if (item.imageUrl) {
    return el('div', { class: 'pf-cover pf-cover-img' }, [
      el('img', { src: item.imageUrl, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }),
      item.kind === 'video' ? el('span', { class: 'pf-play', 'aria-hidden': 'true' }, '▶') : null
    ]);
  }
  return el('div', { class: 'pf-cover pf-cover-made', style: `--pf-c:${item.color};background:linear-gradient(150deg, ${tint(item.color, 0.16)}, ${tint(item.color, 0.04)})` }, [
    el('div', { class: 'pf-made-top' }, [glyph(item.group, item.color, 22), el('span', { class: 'pf-made-kind' }, item.kindLabel)]),
    el('div', { class: 'pf-made-title' }, item.title),
    item.impact ? el('div', { class: 'pf-made-impact' }, item.impact) : null
  ]);
}

/** One card. opts: { onOpen(item), select: { checked, onChange }, badge: element, foot: element } */
export function card(item, opts = {}) {
  const box = el('article', { class: `pf-card${opts.select && opts.select.checked ? ' is-picked' : ''}`, style: `--pf-c:${item.color}` });
  const open = el('button', { class: 'pf-open', type: 'button', 'aria-label': `Open ${item.title}`, onclick: () => opts.onOpen && opts.onOpen(item) }, cover(item));
  const pick = opts.select ? el('label', { class: 'pf-pick', title: 'Choose' }, [
    el('input', { type: 'checkbox', checked: opts.select.checked || null, 'aria-label': `Choose ${item.title}`, onchange: (e) => { box.classList.toggle('is-picked', e.target.checked); opts.select.onChange(e.target.checked); } })
  ]) : null;
  box.append(pick || '', open, el('div', { class: 'pf-body' }, [
    el('div', { class: 'pf-meta' }, [el('span', { class: 'pf-kind' }, item.kindLabel), el('time', { datetime: item.doneOn }, fmtDay(item.doneOn)), opts.badge || null]),
    // A designed cover already carries the title in large type.
    el('h3', { class: `pf-title${item.imageUrl ? '' : ' pf-sr'}` }, item.title),
    // On a designed cover the impact is on the cover; on a phone it moves down here.
    item.impact ? el('p', { class: `pf-impact${item.imageUrl ? '' : ' pf-impact-made'}` }, item.impact) : null,
    item.parts && item.parts.length ? el('p', { class: 'pf-parts' }, `${item.parts.length} picture${item.parts.length === 1 ? '' : 's'} inside`) : null,
    opts.foot || null
  ]));
  return box;
}

/** The viewer: the piece itself, what it did, its pictures, and a way to open or download it. */
export function openViewer(item, { emailFrame = true } = {}) {
  const prev = document.activeElement;
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); if (prev && prev.focus) prev.focus(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  let stage;
  if (item.isEmail && emailFrame) stage = el('iframe', { class: 'pf-frame', src: item.fileUrl, title: item.title, sandbox: 'allow-popups allow-popups-to-escape-sandbox', referrerpolicy: 'no-referrer' });
  else if (item.kind === 'video' && item.fileUrl) stage = el('video', { class: 'pf-video', src: item.fileUrl, controls: true, preload: 'metadata', poster: item.imageUrl || null, playsinline: true });
  else if (item.imageUrl) stage = el('img', { class: 'pf-big', src: item.imageUrl, alt: item.title, referrerpolicy: 'no-referrer' });
  else stage = cover(item);
  const isPdf = item.fileType === 'application/pdf' || /\.pdf(\?|$)/i.test(item.fileUrl || '');
  const actions = [
    item.fileUrl && !item.isEmail && item.kind !== 'video' ? el('a', { class: 'pf-btn', href: item.fileUrl, target: '_blank', rel: 'noopener noreferrer' }, isPdf ? 'Open the PDF' : 'Open the file') : null,
    item.isEmail ? el('a', { class: 'pf-btn', href: item.fileUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Open the email') : null,
    item.linkUrl ? el('a', { class: 'pf-btn', href: item.linkUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Open the link') : null
  ].filter(Boolean);
  const dialog = el('div', { class: 'pf-viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': item.title, style: `--pf-c:${item.color}` }, [
    el('button', { class: 'pf-x', type: 'button', 'aria-label': 'Close', onclick: close }, '×'),
    el('div', { class: 'pf-stage' }, stage),
    el('div', { class: 'pf-side' }, [
      el('div', { class: 'pf-side-kind' }, [glyph(item.group, item.color, 18), `${item.groupLabel} · ${item.kindLabel}`]),
      el('h2', {}, item.title),
      el('p', { class: 'pf-side-date' }, fmtDay(item.doneOn)),
      item.impact ? el('div', { class: 'pf-side-impact' }, [el('strong', {}, 'What it did'), el('p', {}, item.impact)]) : null,
      item.note ? el('p', { class: 'pf-side-note' }, item.note) : null,
      actions.length ? el('div', { class: 'pf-actions' }, actions) : null,
      item.parts && item.parts.length ? el('div', { class: 'pf-side-parts' }, [
        el('strong', {}, 'Pictures inside'),
        el('div', { class: 'pf-thumbs' }, item.parts.filter((p) => p.imageUrl).slice(0, 40).map((p) => el('a', { href: p.imageUrl, target: '_blank', rel: 'noopener noreferrer', title: p.title }, el('img', { src: p.imageUrl, alt: p.title, loading: 'lazy', referrerpolicy: 'no-referrer' }))))
      ]) : null
    ])
  ]);
  const back = el('div', { class: 'pf-back', onclick: (e) => { if (e.target === back) close(); } }, dialog);
  document.body.append(back);
  document.addEventListener('keydown', onKey);
  setTimeout(() => dialog.querySelector('.pf-x').focus(), 0);
  return close;
}

/** The whole portfolio, as the client sees it. data: { months, totals } from clientPortfolio. */
export function renderPortfolio(data, { companyName = '', empty = 'Your team’s work will show here as it’s delivered.' } = {}) {
  const months = (data && data.months) || [];
  const root = el('div', { class: 'pf' });
  if (!months.length) {
    root.append(el('div', { class: 'pf-empty' }, [glyph('creative', '#64748B', 32), el('strong', {}, 'Nothing here yet'), el('span', {}, empty)]));
    return root;
  }
  const t = data.totals || {};
  const stat = (n, word) => el('div', { class: 'pf-stat' }, [el('b', {}, Number(n || 0).toLocaleString('en-US')), el('span', {}, word)]);
  root.append(el('div', { class: 'pf-stats', role: 'group', 'aria-label': companyName ? `${companyName} in numbers` : 'In numbers' }, [
    stat(t.deliverables, t.deliverables === 1 ? 'piece of work' : 'pieces of work'),
    stat(t.duties, t.duties === 1 ? 'task done' : 'tasks done'),
    stat(t.updates, t.updates === 1 ? 'update posted' : 'updates posted'),
    stat(months.length, months.length === 1 ? 'month' : 'months')
  ]));

  // Filters by group: only the ones there is work in.
  const groups = [];
  for (const m of months) for (const g of m.groups) if (!groups.some((x) => x.id === g.id)) groups.push({ id: g.id, label: g.label, color: g.color });
  let only = '';
  const body = el('div', { class: 'pf-months' });
  const chips = groups.length > 1 ? el('div', { class: 'pf-filters', role: 'group', 'aria-label': 'Show' }, [
    el('button', { type: 'button', class: 'pf-chip', 'aria-pressed': 'true', onclick: (e) => setFilter('', e.currentTarget) }, 'All work'),
    ...groups.map((g) => el('button', { type: 'button', class: 'pf-chip', 'aria-pressed': 'false', style: `--pf-c:${g.color}`, onclick: (e) => setFilter(g.id, e.currentTarget) }, g.label))
  ]) : null;
  function setFilter(id, btn) {
    only = id;
    for (const b of chips.querySelectorAll('button')) b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
    draw();
  }
  function draw() {
    body.replaceChildren(...months.map((m) => {
      const gs = m.groups.filter((g) => !only || g.id === only);
      const duties = !only ? m.duties : [];
      if (only && !gs.length) return null;
      const line = [m.summary, m.updates ? `${m.updates} update${m.updates === 1 ? '' : 's'} posted` : ''].filter(Boolean).join(' · ');
      return el('section', { class: 'pf-month', 'aria-labelledby': `pf-m-${m.month}` }, [
        el('header', { class: 'pf-month-head' }, [el('h2', { id: `pf-m-${m.month}` }, m.label), line ? el('p', {}, line) : null]),
        m.note ? el('p', { class: 'pf-month-note' }, m.note) : null,
        // One grid a month, strategy first; each card's color and kind say its group.
        gs.length ? el('div', { class: 'pf-grid' }, gs.flatMap((g) => g.items).map((i) => card(i, { onOpen: (x) => openViewer(x) }))) : null,
        duties.length ? dutyList(duties) : null
      ].filter(Boolean));
    }).filter(Boolean));
  }
  draw();
  if (chips) root.append(chips);
  root.append(body);
  return root;
}

function dutyList(duties) {
  const SHOW = 8;
  const list = el('ul', { class: 'pf-duties' });
  const fill = (all) => list.replaceChildren(...(all ? duties : duties.slice(0, SHOW)).map((d) => el('li', {}, [glyph('duty', '#16A34A', 16), el('span', {}, d.title), el('time', { datetime: d.doneOn }, fmtDay(d.doneOn))])));
  fill(false);
  const more = duties.length > SHOW ? el('button', { type: 'button', class: 'pf-more', onclick: (e) => { fill(true); e.currentTarget.remove(); } }, `Show all ${duties.length}`) : null;
  return el('div', { class: 'pf-group pf-group-duty' }, [el('h3', { class: 'pf-group-head', style: '--pf-c:#475569' }, [glyph('duty', '#475569', 16), 'Tasks done', el('span', {}, String(duties.length))]), list, more]);
}
