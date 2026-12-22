// Help: the Getting started tour, the What's new pop-up and the Change log.
// The tour's slides are GUIDE_STEPS (guide.js); the change log is
// ../changelog.json. What each browser has seen is kept in localStorage
// ("cutroom.seen"), since CutRoom has no accounts.
import { GUIDE_DECKS, GUIDE_STEPS } from './guide.js';
import { icon } from './icons.js';
import { el, downloadBlob } from './util.js';

const SEEN_KEY = 'cutroom.seen';
const LOG_URL = new URL('../changelog.json', import.meta.url).href;
const shot = id => new URL(`../media/guide/d/${id}.jpg`, import.meta.url).href;
const TYPE_LABEL = { new: 'New', improved: 'Improved', fixed: 'Fixed', security: 'Security', baseline: 'Where it started' };
const AUDIENCE_LABEL = { everyone: 'Everyone', ai: 'AI features (passcode)' };

let logCache = null;
export async function loadChangelog() {
  if (!logCache) {
    logCache = fetch(LOG_URL, { cache: 'no-cache' }).then(r => (r.ok ? r.json() : { entries: [] })).catch(() => ({ entries: [] }));
  }
  return logCache;
}

function readSeen() {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) || 'null'); } catch { return null; }
}
function writeSeen(seen) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* private mode */ }
}
const today = () => new Date().toISOString().slice(0, 10);
const niceDate = d => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * @param opts {
 *   setMode(mode): switch to 'trim' or 'edit'   (for "Show me")
 *   showShortcuts(): the keyboard shortcuts dialog
 *   aiUnlocked(): true when this browser has the AI passcode
 *   hasHistory(): Promise<boolean>, true if this browser has used CutRoom before
 *   version: the running version
 * }
 */
export function initHelp(opts) {
  const btn = document.getElementById('btn-help');
  const menu = document.getElementById('help-menu');
  let overlay = null;

  // ---------------------------------------------------------------- menu
  btn.addEventListener('click', e => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    if (!menu.hidden) refreshBadge();
  });
  document.addEventListener('click', e => { if (!menu.hidden && !menu.contains(e.target)) menu.hidden = true; });
  menu.addEventListener('click', e => {
    const b = e.target.closest('[data-action]');
    if (!b) return;
    menu.hidden = true;
    ({ guide: () => openTour(), 'whats-new': () => openWhatsNew({ all: true }), changelog: openChangelog, shortcuts: opts.showShortcuts })[b.dataset.action]?.();
  });

  async function unseenEntries() {
    const log = await loadChangelog();
    const seen = readSeen();
    const ids = new Set(seen?.ids || []);
    return (log.entries || []).filter(e => e.announce && applies(e) && !ids.has(e.id));
  }
  const applies = e => e.audience === 'everyone' || (e.audience === 'ai' && opts.aiUnlocked());

  async function refreshBadge() {
    const n = (await unseenEntries()).length;
    const dot = menu.querySelector('[data-action="whats-new"] .help-count');
    if (dot) { dot.textContent = n ? String(n) : ''; dot.hidden = !n; }
    btn.classList.toggle('has-news', n > 0);
  }

  async function markAllSeen() {
    const log = await loadChangelog();
    const prev = readSeen();
    // "before" is the previous visit's day: tour slides newer than it are labelled New.
    const before = prev?.at === today() ? (prev.before || null) : (prev?.at || null);
    writeSeen({ ids: (log.entries || []).map(e => e.id), at: today(), before, version: opts.version });
    refreshBadge();
  }

  // ---------------------------------------------------------------- overlay shell
  function openOverlay(kind, content, { wide = false } = {}) {
    closeOverlay();
    overlay = el('div', { class: `help-overlay help-${kind}`, role: 'dialog', 'aria-modal': 'true' },
      el('div', { class: `help-panel${wide ? ' wide' : ''}` }, content));
    overlay.addEventListener('pointerdown', e => { if (e.target === overlay) closeOverlay(); });
    document.body.append(overlay);
    requestAnimationFrame(() => overlay?.classList.add('in'));
    return overlay;
  }
  function closeOverlay() {
    if (!overlay) return;
    const o = overlay;
    overlay = null;
    o.onClose?.();
    o.remove();
  }
  // While a Help window is open, keys belong to it, not to the Trimmer or Editor.
  window.addEventListener('keydown', e => {
    if (!overlay) return;
    if (e.target.closest?.('input, textarea, select') && e.key !== 'Escape') { e.stopPropagation(); return; }
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); closeOverlay(); return; }
    overlay.onKey?.(e);
  }, true);

  const closeBtn = () => {
    const b = el('button', { class: 'btn ghost icon-only help-x', type: 'button', 'aria-label': 'Close', title: 'Close (Esc)', html: icon('x') });
    b.addEventListener('click', closeOverlay);
    return b;
  };

  // ---------------------------------------------------------------- tour
  function openTour(startId = null, { firstVisit = false } = {}) {
    const seen = readSeen();
    const newSince = seen?.before || seen?.at || null;
    let i = Math.max(0, GUIDE_STEPS.findIndex(s => s.id === startId));
    const nav = el('nav', { class: 'tour-nav', 'aria-label': 'Tour chapters' });
    const img = el('img', { class: 'tour-img', alt: '' });
    const imgWrap = el('div', { class: 'tour-shot' }, img);
    const title = el('h2', { class: 'tour-title' });
    const body = el('p', { class: 'tour-body' });
    const badge = el('span', { class: 'tour-badge' });
    const count = el('span', { class: 'tour-count' });
    const back = el('button', { class: 'btn', type: 'button' }, 'Back');
    const next = el('button', { class: 'btn primary', type: 'button' }, 'Next');
    const showMe = el('button', { class: 'btn ghost', type: 'button', title: 'Close the tour and go to this screen' }, 'Show me');
    const dots = el('div', { class: 'tour-dots', 'aria-hidden': 'true' });

    for (const deck of GUIDE_DECKS) {
      const steps = GUIDE_STEPS.filter(s => s.deck === deck.id);
      nav.append(el('div', { class: 'tour-deck' },
        el('b', {}, deck.label), el('span', { class: 'muted small' }, deck.blurb),
        el('ol', {}, ...steps.map(s => {
          const li = el('li', {}, el('button', { type: 'button', 'data-step': s.id }, s.title,
            newSince && s.since > newSince ? el('span', { class: 'tour-new' }, 'New') : null));
          return li;
        }))));
    }
    nav.addEventListener('click', e => { const b = e.target.closest('[data-step]'); if (b) go(GUIDE_STEPS.findIndex(s => s.id === b.dataset.step)); });
    GUIDE_STEPS.forEach(() => dots.append(el('i')));

    const intro = firstVisit
      ? el('p', { class: 'tour-intro' }, 'Welcome to CutRoom. Here’s a quick tour; reopen it any time from ', el('b', {}, 'Help → Getting started'), '.')
      : null;
    const content = el('div', { class: 'tour' },
      el('header', { class: 'help-head' }, el('span', { class: 'help-icon', html: icon('sparkle') }), el('h1', {}, 'Getting started'), closeBtn()),
      intro,
      el('div', { class: 'tour-main' }, nav,
        el('section', { class: 'tour-stage' }, imgWrap,
          el('div', { class: 'tour-text' }, el('div', { class: 'tour-meta' }, badge, count), title, body),
          el('footer', { class: 'tour-foot' }, dots, el('span', { class: 'grow' }), showMe, back, next))));
    const o = openOverlay('tour', content, { wide: true });

    function go(n) {
      i = Math.max(0, Math.min(GUIDE_STEPS.length - 1, n));
      const s = GUIDE_STEPS[i];
      const deck = GUIDE_DECKS.find(d => d.id === s.deck);
      img.src = shot(s.id);
      img.alt = `Screenshot: ${s.title}`;
      imgWrap.classList.remove('missing');
      img.onerror = () => imgWrap.classList.add('missing');
      title.textContent = s.title;
      body.innerHTML = s.body;
      badge.textContent = deck?.label || '';
      count.textContent = `${i + 1} of ${GUIDE_STEPS.length}`;
      back.disabled = i === 0;
      next.textContent = i === GUIDE_STEPS.length - 1 ? 'Done' : 'Next';
      nav.querySelectorAll('[data-step]').forEach(b => b.classList.toggle('on', b.dataset.step === s.id));
      nav.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
      dots.querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', k === i));
      showMe.hidden = !s.mode;
    }
    back.addEventListener('click', () => go(i - 1));
    next.addEventListener('click', () => (i === GUIDE_STEPS.length - 1 ? closeOverlay() : go(i + 1)));
    showMe.addEventListener('click', () => { const s = GUIDE_STEPS[i]; closeOverlay(); opts.setMode(s.mode); });
    o.onKey = e => {
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); go(i + 1); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(i - 1); }
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(GUIDE_STEPS.length - 1);
    };
    o.onClose = () => markAllSeen();
    go(i);
    next.focus();
  }

  // ---------------------------------------------------------------- What's new
  async function openWhatsNew({ all = false } = {}) {
    const log = await loadChangelog();
    let list = all ? [] : await unseenEntries();
    // From the menu: what's unseen, or else the latest announced changes that apply.
    if (all) {
      const unseen = await unseenEntries();
      list = unseen.length ? unseen : (log.entries || []).filter(e => e.announce && applies(e)).slice(-6);
    }
    if (!list.length) return false;
    list = [...list].reverse();
    const cards = list.map(e => {
      const slide = (e.slides || []).find(id => GUIDE_STEPS.some(s => s.id === id));
      const pic = slide ? el('button', { class: 'wn-pic', type: 'button', title: 'Show me how', 'data-slide': slide }, el('img', { src: shot(slide), alt: '', loading: 'lazy', onerror: ev => ev.target.parentElement?.remove() })) : null;
      return el('article', { class: `wn-card t-${e.type}` },
        pic,
        el('div', { class: 'wn-text' },
          el('div', { class: 'wn-meta' }, el('span', { class: `log-type t-${e.type}` }, TYPE_LABEL[e.type] || e.type),
            e.audience !== 'everyone' ? el('span', { class: 'log-aud' }, AUDIENCE_LABEL[e.audience] || e.audience) : null,
            el('span', { class: 'muted small' }, niceDate(e.date))),
          el('h3', {}, e.title),
          el('p', {}, e.summary),
          slide ? el('button', { class: 'link small', type: 'button', 'data-slide': slide }, 'Show me how →') : null));
    });
    const latest = list[0];
    const content = el('div', { class: 'wn' },
      el('header', { class: 'help-head wn-head' },
        el('span', { class: 'help-icon', html: icon('sparkle') }),
        el('div', {}, el('h1', {}, 'What’s new in CutRoom'), el('span', { class: 'muted small' }, `Version ${opts.version}${latest ? ` · ${niceDate(latest.date)}` : ''}`)),
        closeBtn()),
      el('div', { class: 'wn-list' }, ...cards),
      el('footer', { class: 'wn-foot' },
        el('button', { class: 'link small', type: 'button', 'data-log': '' }, 'See every change in the change log'),
        el('span', { class: 'grow' }),
        el('button', { class: 'btn primary', type: 'button', 'data-ok': '' }, 'Got it')));
    const o = openOverlay('whatsnew', content);
    content.addEventListener('click', e => {
      const s = e.target.closest('[data-slide]');
      if (s) { openTour(s.dataset.slide); return; }
      if (e.target.closest('[data-log]')) { openChangelog(); return; }
      if (e.target.closest('[data-ok]')) closeOverlay();
    });
    o.onClose = () => markAllSeen();
    content.querySelector('[data-ok]').focus();
    return true;
  }

  // ---------------------------------------------------------------- Change log
  async function openChangelog() {
    const log = await loadChangelog();
    const entries = log.entries || [];
    const state = { q: '', type: 'all', order: 'newest' };
    const search = el('input', { class: 'text-input', type: 'search', placeholder: 'Search changes', 'aria-label': 'Search changes' });
    const types = el('div', { class: 'seg log-types', role: 'group', 'aria-label': 'Type of change' },
      ...[['all', 'All'], ['new', 'New'], ['improved', 'Improved'], ['fixed', 'Fixed'], ['security', 'Security']].map(([v, l]) =>
        el('button', { type: 'button', 'data-type': v, class: v === 'all' ? 'on' : '' }, l)));
    const order = el('select', { class: 'select sm', 'aria-label': 'Order' },
      el('option', { value: 'newest' }, 'Newest first'), el('option', { value: 'oldest' }, 'Oldest first'));
    const dl = el('div', { class: 'log-dl' },
      el('button', { class: 'btn ghost sm', type: 'button', 'data-dl': 'csv', html: `${icon('download')}CSV` }),
      el('button', { class: 'btn ghost sm', type: 'button', 'data-dl': 'json', html: `${icon('download')}JSON` }));
    const listEl = el('div', { class: 'log-list' });
    const countEl = el('span', { class: 'muted small' });
    const content = el('div', { class: 'log' },
      el('header', { class: 'help-head' }, el('span', { class: 'help-icon', html: icon('list') }),
        el('div', {}, el('h1', {}, 'Change log'), el('span', { class: 'muted small' }, 'Every change to CutRoom since it began, with the day it went live.')),
        closeBtn()),
      el('div', { class: 'log-tools' }, search, types, order, dl),
      countEl,
      listEl);
    openOverlay('changelog', content, { wide: true });

    function render() {
      const q = state.q.trim().toLowerCase();
      let rows = entries.filter(e => (state.type === 'all' || e.type === state.type)
        && (!q || [e.title, e.summary, ...(e.details || []), e.version, e.date].join(' ').toLowerCase().includes(q)));
      if (state.order === 'newest') rows = [...rows].reverse();
      countEl.textContent = `${rows.length} of ${entries.length} changes`;
      const groups = [];
      for (const e of rows) {
        const key = `${e.version || ''}|${e.date}`;
        let g = groups[groups.length - 1];
        if (!g || g.key !== key) { g = { key, version: e.version, date: e.date, items: [] }; groups.push(g); }
        g.items.push(e);
      }
      listEl.replaceChildren(...(groups.length ? groups.map(g => el('section', { class: 'log-group' },
        el('h2', {}, g.version ? `Version ${g.version}` : 'Update', el('span', { class: 'muted' }, ` · ${niceDate(g.date)}`)),
        ...g.items.map(e => el('article', { class: 'log-item' },
          el('div', { class: 'wn-meta' }, el('span', { class: `log-type t-${e.type}` }, TYPE_LABEL[e.type] || e.type),
            e.audience !== 'everyone' ? el('span', { class: 'log-aud' }, AUDIENCE_LABEL[e.audience] || e.audience) : null),
          el('h3', {}, e.title),
          el('p', {}, e.summary),
          e.details?.length ? el('details', {}, el('summary', {}, 'More detail'), el('ul', {}, ...e.details.map(d => el('li', {}, d)))) : null,
          (e.slides || []).filter(id => GUIDE_STEPS.some(s => s.id === id)).length
            ? el('div', { class: 'log-links' }, ...(e.slides || []).filter(id => GUIDE_STEPS.some(s => s.id === id)).map(id =>
              el('button', { class: 'link small', type: 'button', 'data-slide': id }, `See “${GUIDE_STEPS.find(s => s.id === id).title}” in the tour`)))
            : null))))
        : [el('p', { class: 'muted' }, 'No changes match.')]));
    }
    search.addEventListener('input', () => { state.q = search.value; render(); });
    types.addEventListener('click', e => {
      const b = e.target.closest('[data-type]');
      if (!b) return;
      state.type = b.dataset.type;
      types.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      render();
    });
    order.addEventListener('change', () => { state.order = order.value; render(); });
    listEl.addEventListener('click', e => { const s = e.target.closest('[data-slide]'); if (s) openTour(s.dataset.slide); });
    dl.addEventListener('click', e => {
      const b = e.target.closest('[data-dl]');
      if (!b) return;
      if (b.dataset.dl === 'json') downloadBlob(new Blob([JSON.stringify(log, null, 2)], { type: 'application/json' }), 'cutroom-changelog.json');
      else {
        const cols = ['date', 'version', 'type', 'audience', 'title', 'summary', 'details'];
        const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const csv = [cols.join(','), ...entries.map(e => cols.map(c => cell(c === 'details' ? (e.details || []).join(' | ') : e[c])).join(','))].join('\r\n');
        downloadBlob(new Blob(['\ufeff' + csv], { type: 'text/csv' }), 'cutroom-changelog.csv');
      }
    });
    render();
    search.focus();
  }

  // ---------------------------------------------------------------- first open
  /** On load: a first visit gets the tour; a returning visitor gets What's new for unseen changes. */
  async function showOnStart() {
    const seen = readSeen();
    if (!seen) {
      if (await opts.hasHistory()) {
        if (!(await openWhatsNew())) markAllSeen();
      } else {
        openTour(null, { firstVisit: true });
      }
      return;
    }
    if (seen.at !== today()) writeSeen({ ...seen, before: seen.at, at: today() });
    await openWhatsNew();
    refreshBadge();
  }

  refreshBadge();
  return { openTour, openWhatsNew, openChangelog, showOnStart, isOpen: () => !!overlay, close: closeOverlay };
}
