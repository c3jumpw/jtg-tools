/* MKC Core — single-page staff tool.
 *
 * Writes and publishes client portal updates. Every rule about who may see or
 * change what lives on the server (lib/access.js); this file only hides
 * buttons a role can't use, so a stale or edited page still can't do more.
 * Stored client pages are never inserted into this document: they are shown
 * through /api/view in a sandboxed iframe.
 */
import { viewNotebook, viewNotebooks, openNotebook } from './notebook.js';
import { viewTrash } from './trash.js';
import { viewMeeting } from './meeting.js';
import { FORMATS, buildPrompt, formatById, PROMPT_VERSION, MODEL_LEVELS, VISUALS, DEPTHS, DEFAULT_OPTIONS, MAX_REQUESTS } from './prompts.js';
import { GUIDE_STEPS, GUIDE_DECKS, RANK, POWERS } from './guide.js';
import { viewWork, openSearch } from './work.js';
import { titleCase } from './text.js';
import { icon, withIcon, TAB_ICONS } from './icons.js';
import { viewSetup } from './setup.js';
import { viewSales, SALES_KEYS, viewAccountRecord } from './sales.js';
import { viewPerson, avatar } from './people.js';
import { applyTheme, applyTimeZone, applyClock } from './look.js';
import { setWeekStart } from './calendar.js';
import { CORE_APP, pushOffer } from './my-settings.js';
import { keepOn, turnOff, onTap, setBadge, isIos, isStandalone } from './push-client.js';
import { viewInbox, inboxCount } from './inbox.js';
import { captureDialog } from './capture.js';
import { mountChat, chatButton, chatTopButton, openChat, chatPage, forgetChat, forgetChatPage } from './chat.js';
import { viewAssistants } from './assistants.js';
import { viewAccess, partPicker } from './access.js';
import { PARTS, partOfPage } from './parts.js';
import { tabPortfolio } from './portfolio.js';
import { tabStatement } from './statements.js';

const app = document.getElementById('app');
const live = document.getElementById('live');

const state = {
  me: null,
  dirty: false,        // unsaved composer changes
  renderSeq: 0         // guards against a slow response painting over a newer view
};

const AI_LINKS = [
  { label: 'Gemini', url: 'https://gemini.google.com/app' },
  { label: 'Claude', url: 'https://claude.ai/new' },
  { label: 'ChatGPT', url: 'https://chatgpt.com/' }
];

const ROLE_LABELS = {
  super_admin: 'Super Admin',
  manager: 'Manager',
  account_manager: 'Account Manager',
  supervisor: 'Advisor'      // stored as 'supervisor'; shown as Advisor since Dec 2026
};
const ROLE_HELP = {
  super_admin: 'Everything, including who has access.',
  manager: 'Every client: write, publish, add clients and assign staff.',
  account_manager: 'Assigned clients only: write and publish.',
  supervisor: 'Assigned clients only: read-only.'
};
const TYPE_LABELS = { update: 'Update', task: 'Task', guide: 'Guide', report: 'Report', meeting: 'Meeting recap' };
// Which prompt suits each update type by default.
const TYPE_FORMAT = { update: 'update', report: 'update', meeting: 'update', task: 'task', guide: 'guide' };
const CONTACT_ROLES = { owner: 'Owner', member: 'Member', viewer: 'Viewer' };
// One-line descriptions for the composer's format picker (the library shows the full blurb).
const FORMAT_SHORT = { update: 'Progress, results and next steps', task: 'One thing the client needs to do', guide: 'A step-by-step how-to' };

const can = (power) => Boolean(state.me && state.me.can && state.me.can[power]);
/** Whether a part of MKC Core is switched on for this person (js/parts.js). The server decides; this only hides what it would refuse. */
const partOn = (part) => (part === 'chat' ? Boolean(state.me && state.me.chat) : Boolean(state.me && state.me.parts && state.me.parts[part]));

/* ---------- DOM helpers ---------- */

function h(tag, attrs, kids) {
  const el = document.createElement(tag);
  let value;
  // Every menu option reads in Title Case (js/text.js); what it stands for doesn't change.
  const option = tag === 'option';
  if (option && attrs && attrs.value === undefined && typeof kids === 'string') el.setAttribute('value', kids);
  // Buttons read in Title Case too (MK, Dec 15), like options and tabs: "New Deal", "Copy Link".
  const cls = attrs && typeof attrs.class === 'string' ? attrs.class : '';
  const titled = option || /(^|\s)btn(\s|$)/.test(cls) || (tag === 'button' && !cls);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'label' && tag === 'optgroup') el.setAttribute('label', titleCase(v));
    else if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'value') value = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const kid of [].concat(kids == null ? [] : kids)) {
    if (kid == null || kid === false) continue;
    el.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(titled ? titleCase(String(kid)) : String(kid)) : kid);
  }
  // Set after children so a <select>'s options exist first.
  if (value !== undefined) el.value = value;
  return el;
}

/** replaceChildren that skips null/false, which replaceChildren would print
 *  as the text "null" (optional sections are written as cond ? el : null). */
function fill(el, ...kids) {
  el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
}

function announce(msg) {
  live.textContent = '';
  setTimeout(() => { live.textContent = msg; }, 30);
}

/** action: { label, run } puts a button in it (Undo). */
function toast(msg, kind = 'ok', ms = 4500, action = null) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = h('div', { class: `toast ${kind}`, role: kind === 'err' ? 'alert' : 'status' }, action ? [h('span', {}, msg), h('button', { type: 'button', class: 'toast-act', onclick: () => { t.remove(); action.run(); } }, action.label)] : msg);
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

function fmtDate(iso, withTime = true) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const opts = { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}) };
  return d.toLocaleString('en-US', opts);
}

function badge(text, cls) { return h('span', { class: `badge ${cls || ''}` }, text); }
const STATUS_WORDS = { draft: 'Draft', in_review: 'In review', published: 'Published', archived: 'Archived' };
const CADENCES = [['none', 'No rhythm'], ['weekly', 'Weekly'], ['biweekly', 'Every two weeks'], ['monthly', 'Monthly']];
const CADENCE_DAYS = { weekly: 7, biweekly: 14, monthly: 30 };
/** Same rule as lib/rhythm.js: overdue, soon (two days or less), ok. */
function dueState(cadence, lastAt) {
  const days = CADENCE_DAYS[cadence];
  if (!days) return null;
  if (!lastAt) return { state: 'overdue', label: 'No update yet' };
  const due = new Date(lastAt).getTime() + days * 86400000;
  const left = due < Date.now() ? -Math.max(1, Math.floor((Date.now() - due) / 86400000)) : Math.floor((due - Date.now()) / 86400000);
  if (due < Date.now()) return { state: 'overdue', label: `Overdue by ${-left} day${left === -1 ? '' : 's'}`, due };
  return { state: left <= 2 ? 'soon' : 'ok', label: left === 0 ? 'Due today' : `Due in ${left} day${left === 1 ? '' : 's'}`, due };
}
function dueBadge(cadence, lastAt) {
  const d = dueState(cadence, lastAt);
  return d ? badge(d.label, d.state === 'overdue' ? 'off' : d.state === 'soon' ? 'draft' : 'published') : null;
}

function field(labelText, input, hint, opt) {
  const id = input.id || `f-${Math.random().toString(36).slice(2, 9)}`;
  input.id = id;
  return h('div', { class: 'field' }, [
    h('label', { for: id }, [labelText, opt ? h('span', { class: 'opt' }, ` ${opt}`) : null]),
    input,
    hint ? h('div', { class: 'hint' }, hint) : null
  ]);
}

/* ---------- clipboard ---------- */

// Synchronous copy, so it still counts as part of the click (some browsers
// refuse clipboard writes once a promise has resolved or focus has moved).
function copySync(text) {
  const ta = h('textarea', { readonly: true, 'aria-hidden': 'true', style: 'position:fixed;top:0;left:-9999px;opacity:0' });
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through */ }
  return copySync(text);
}

/* ---------- API ---------- */

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (opts.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
    // A last save as the page closes. Browsers let only small ones finish.
    if (opts.keepalive && init.body.length < 60000) init.keepalive = true;
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw Object.assign(new Error('Can’t reach the server. Check your connection and try again.'), { status: 0 });
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    if (data && data.code === 'part_off') switchesChanged();
    throw Object.assign(new Error((data && data.error) || `Request failed (${res.status}).`), { status: res.status, data });
  }
  return data;
}

/** A part was switched off while they were in it: ask what's open now, and show that. */
let asking = false;
async function switchesChanged() {
  if (asking || !state.me || state.me.chatOnly) return;
  asking = true;
  try {
    const me = await api('/api/auth-me');
    if (me && me.authenticated && JSON.stringify(me.parts) !== JSON.stringify(state.me.parts)) { state.me = me; renderApp(); }
  } catch { /* the page already says it couldn't */ } finally { asking = false; }
}

/** Shows an API failure. A lost session sends you to sign-in — unless there
 *  is unsaved work on screen, which would be thrown away. */
function fail(err) {
  if (err && err.status === 401) {
    if (state.dirty) {
      toast('You’ve been signed out. Copy anything you need, then reload to sign in again.', 'err', 12000);
    } else {
      state.me = null;
      forgetChat();
      renderLogin('Your session ended. Sign in again to continue.');
    }
    return;
  }
  toast((err && err.message) || 'Something went wrong.', 'err', 7000);
}

/* ---------- router ---------- */

/** The list a page shows, with or without a side panel open on it: a Work project, space or My work, or a Sales list. */
function listBase(c) {
  if (c.route === 'work') return c.a === 'p' || c.a === 's' ? `work/${c.a}/${c.b}` : c.a === 'i' ? null : 'work';
  if (SALES_KEYS.includes(c.route) && c.route !== 'companies') return !c.a || c.a === 'p' ? c.route : null;
  return null;
}
let lastListBase = null;

function parseHash() {
  const parts = (location.hash || '').replace(/^#\/?/, '').split('/').filter(Boolean);
  // Old #/settings links (bookmarks, the tour before Dec 2026) open the Admin Console.
  if (parts[0] === 'settings') parts[0] = 'admin';
  return { route: parts[0] || 'dashboard', a: parts[1] || null, b: parts[2] || null, c: parts[3] || null };
}

let current = parseHash();
let lastHash = location.hash;
let ignoreNextHash = false;

window.addEventListener('hashchange', () => {
  if (ignoreNextHash) { ignoreNextHash = false; return; }
  if (state.dirty && !confirm('You have unsaved changes. Leave without saving?')) {
    ignoreNextHash = true;
    location.hash = lastHash;
    return;
  }
  state.dirty = false;
  lastHash = location.hash;
  current = parseHash();
  if (state.me) renderApp();
});

// Ctrl+K or ⌘K opens search (js/work.js) for those who see Work (Sales records only for managers and super admins), if Tasks or the CRM is on.
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && String(e.key).toLowerCase() === 'k' && state.me && rank() >= RANK.supervisor && canSearch()) {
    e.preventDefault();
    openSearch(WORK_KIT);
  }
});

// A notification tapped while MKC Core is open goes to its page here, keeping unsaved work safe (the hashchange above asks first).
onTap((to) => { if (to.hash && to.hash !== location.hash) location.hash = to.hash; });

window.addEventListener('beforeunload', (e) => {
  if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
});

/** Change the URL without re-rendering (after a new draft gets its id). */
function replaceRoute(hash) {
  history.replaceState(null, '', hash);
  lastHash = hash;
  current = parseHash();
}

/* ---------- boot + sign-in ---------- */

// Clients who land here by mistake go to their own sign-in page.
const CLIENT_SIGNIN = 'https://frontrow.mkcworkspace.com/signin';

const LOGIN_ERRORS = {
  badlink: 'That sign-in link isn’t valid. Ask for a new one.',
  used: 'That link has already been used. Ask for a new one.',
  expired: 'That link expired. Ask for a new one.',
  notallowed: 'That email doesn’t have MKC Core access. Ask a super admin to add you.',
  server: 'Something went wrong signing you in. Try again.'
};

const LINK_CODES = {
  badlink: LOGIN_ERRORS.badlink,
  used: LOGIN_ERRORS.used,
  expired: LOGIN_ERRORS.expired,
  notallowed: LOGIN_ERRORS.notallowed,
  slow: 'Too many sign-in attempts. Wait a few minutes and try again.',
  badcode: 'That code doesn’t match. Check the newest email and try again.',
  codegone: 'That code is no longer good. Send yourself a new one.'
};

/** Arrived from an email link (/#signin=<token>). The token is wiped from the
 *  address bar at once and only spent when the person taps Continue, so a
 *  mail scanner that opens the link can't use it up. */
function renderFinishSignin(token) {
  document.title = 'Sign in · MKC Core';
  const btn = h('button', { class: 'btn btn-primary', type: 'submit', style: 'width:100%;padding:12px' }, 'Continue to MKC Core');
  const msg = h('div', { class: 'login-msg', role: 'status', 'aria-live': 'polite' });
  const form = h('form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      if (btn.disabled) return;
      btn.disabled = true; btn.textContent = 'Signing you in…';
      try {
        await api('/api/auth-callback', { method: 'POST', body: { t: token } });
        waitingFor('');
        boot();
      } catch (err) {
        const code = err.data && err.data.code;
        renderLogin(LINK_CODES[code] || err.message);
      }
    }
  }, [btn]);
  fill(app, h('main', { class: 'login-shell' }, h('div', { class: 'login-card' }, [
    h('div', { class: 'brand' }, coreBrand(true)),
    h('h1', {}, 'Finish signing in'),
    h('p', {}, 'Tap below to open MKC Core on this device.'),
    form,
    msg
  ])));
  setTimeout(() => btn.focus(), 0);
}

async function boot() {
  const link = location.hash.match(/^#signin=([A-Za-z0-9_-]{20,64})$/);
  if (link) {
    history.replaceState(null, '', location.pathname);
    lastHash = ''; current = parseHash();
    renderFinishSignin(link[1]);
    return;
  }
  const qs = new URLSearchParams(location.search);
  let loginMsg = null;
  if (qs.get('e')) {
    loginMsg = LOGIN_ERRORS[qs.get('e')] || 'Something went wrong. Try again.';
    history.replaceState(null, '', location.pathname + location.hash);
  }
  try {
    const me = await api('/api/auth-me');
    if (me && me.authenticated) {
      state.me = me;
      applyTheme(me.theme);
      applyTimeZone(me.timezone);
      applyClock((me.prefs || {}).clock);
      setWeekStart((me.prefs || {}).week);
      // Team Chat and nothing else: the chat is the whole page (js/chat.js). The server refuses them everywhere else.
      if (me.chatOnly) { renderChatOnly(); return; }
      await loadOrgs().catch(() => null);
      // Came from the CRM's "Add to Frontrow" while signed out: go there now.
      const next = (() => { try { return localStorage.getItem('frm_next'); } catch { return null; } })();
      if (next) { try { localStorage.removeItem('frm_next'); } catch { /* ignore */ } if (/^#\/add\/[a-z0-9]+$/i.test(next) && location.hash !== next) { location.hash = next; return; } }
      // Opened with no page named: the one chosen in Settings.
      const first = (me.prefs || {}).start;
      if (first && /^#?\/?$/.test(location.hash) && first !== 'dashboard') { history.replaceState(null, '', `#/${first}`); lastHash = location.hash; current = parseHash(); }
      renderApp();
      welcomeOrNews();
      keepOn(api, CORE_APP);
      return;
    }
    if (/^#\/add\/[a-z0-9]+$/i.test(location.hash)) { try { localStorage.setItem('frm_next', location.hash); } catch { /* ignore */ } }
    renderLogin(me && me.revoked ? 'Your MKC Core access has been removed. Ask a super admin if that’s a mistake.' : loginMsg);
  } catch (e) {
    renderLogin(e.message || 'Can’t reach the server right now.');
  }
}

// MKC Core's own mark and name. Frontrow keeps its own logo for clients.
function coreBrand(onLight) {
  return [
    h('img', { class: 'brand-mark', src: 'assets/brand/core-mark.png', alt: '', width: 34, height: 34 }),
    // The logo's lockup: CORE, with MKC small beneath. Read aloud as "MKC Core".
    h('span', { class: onLight ? 'brand-word brand-word-dark' : 'brand-word', role: 'img', 'aria-label': 'MKC Core' }, [h('span', { 'aria-hidden': 'true' }, 'CORE'), h('small', { 'aria-hidden': 'true' }, 'MKC')])
  ];
}

// The address a sign-in email went to, kept 15 minutes: a phone may reload the app while you're in Mail.
const WAITING = 'signin.email';
function waitingFor(email) {
  try {
    if (email === undefined) { const w = JSON.parse(localStorage.getItem(WAITING) || 'null'); return w && Date.now() - w.at < 15 * 60000 ? w.email : ''; }
    if (email) localStorage.setItem(WAITING, JSON.stringify({ email, at: Date.now() })); else localStorage.removeItem(WAITING);
  } catch { /* private mode */ }
  return email || '';
}

function loginCard(kids) {
  document.title = 'Sign in · MKC Core';
  fill(app, h('main', { class: 'login-shell' }, h('div', { class: 'login-card' }, [h('div', { class: 'brand' }, coreBrand(true)), ...kids])));
}

function renderLogin(message) {
  const pending = waitingFor();
  if (pending && !message) { renderCode(pending); return; }
  const email = h('input', { type: 'email', name: 'email', autocomplete: 'email', required: true, placeholder: 'you@company.com', inputmode: 'email' });
  const submit = h('button', { class: 'btn btn-primary', type: 'submit', style: 'width:100%;padding:12px' }, 'Email Me a Sign-In Link');
  const msg = h('div', { class: `login-msg${message ? ' err' : ''}`, role: 'status', 'aria-live': 'polite' }, message || '');
  if (pending) email.value = pending;
  let busy = false;
  const form = h('form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      if (busy) return;
      const value = email.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
        msg.className = 'login-msg err'; msg.textContent = 'Please check that email address.'; email.focus(); return;
      }
      busy = true; submit.disabled = true; submit.textContent = 'Sending…';
      try {
        await api('/api/auth-request', { method: 'POST', body: { email: value } });
        waitingFor(value);
        renderCode(value);
      } catch (err) {
        busy = false; submit.disabled = false; submit.textContent = 'Email Me a Sign-In Link';
        msg.className = 'login-msg err'; msg.textContent = err.message;
      }
    }
  }, [field('Work email', email), submit]);
  loginCard([
    h('h1', {}, 'Sign in'),
    h('p', {}, 'For the team: work, client portals, people, organizations and updates. We’ll email you a sign-in link — no password needed.'),
    form,
    msg,
    h('p', { class: 'login-alt' }, ['Are you a client? ', h('a', { href: CLIENT_SIGNIN }, 'Client sign in →')])
  ]);
  setTimeout(() => email.focus(), 0);
}

/** After the email went: tap its link, or type its code here. In the app on an iPhone's Home Screen only the code works, since the link opens Safari. */
function renderCode(email) {
  const inApp = isIos() && isStandalone();
  const code = h('input', { type: 'text', name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 11, placeholder: '8 digits', class: 'login-code' });
  const go = h('button', { class: 'btn btn-primary', type: 'submit', style: 'width:100%;padding:12px' }, 'Sign In');
  const msg = h('div', { class: 'login-msg', role: 'status', 'aria-live': 'polite' });
  const say = (text, err) => { msg.className = `login-msg${err ? ' err' : ''}`; msg.textContent = text; };
  const enter = async () => {
    const digits = code.value.replace(/\D/g, '');
    if (go.disabled) return;
    if (digits.length !== 8) { say('The code has 8 digits.', true); code.focus(); return; }
    go.disabled = true; go.textContent = 'Signing you in…'; say('');
    try {
      await api('/api/auth-callback', { method: 'POST', body: { email, code: digits } });
      waitingFor('');
      boot();
    } catch (err) {
      const why = err.data && err.data.code;
      go.disabled = false; go.textContent = 'Sign In';
      say(LINK_CODES[why] || err.message, true);
      code.value = ''; code.focus();
    }
  };
  code.addEventListener('input', () => { if (code.value.replace(/\D/g, '').length === 8) enter(); });
  const again = h('button', { type: 'button', class: 'btn btn-link', onclick: async () => {
    again.disabled = true;
    try { await api('/api/auth-request', { method: 'POST', body: { email } }); waitingFor(email); say('Sent again. Use the newest email.'); } catch (err) { say(err.message, true); }
    setTimeout(() => { again.disabled = false; }, 20000);
  } }, 'Send It Again');
  loginCard([
    h('h1', {}, 'Check your email'),
    h('p', {}, ['If ', h('b', {}, email), ' has access, a sign-in email is on its way. ', inApp ? 'Type the code from it here. (The link in it opens Safari, not this app.)' : 'Tap the link in it, or type its code here.']),
    h('form', { novalidate: true, onsubmit: (e) => { e.preventDefault(); enter(); } }, [field('Sign-in code', code), go]),
    msg,
    h('div', { class: 'login-more' }, [again, h('button', { type: 'button', class: 'btn btn-link', onclick: () => { waitingFor(''); renderLogin(); } }, 'Use Another Email')])
  ]);
  setTimeout(() => code.focus(), 0);
}

/** The page of someone who has Team Chat and no role in MKC Core. */
function renderChatOnly() {
  document.title = 'Team Chat · MKC Core';
  const bar = previewNote();
  const main = h('main', { class: bar ? 'chat-page chat-previewed' : 'chat-page', id: 'main' });
  fill(app, bar, main);
  chatPage(WORK_KIT, main, signOut);
}

async function signOut() {
  if (state.dirty && !confirm('You have unsaved changes. Sign out anyway?')) return;
  state.dirty = false;
  // This device's notifications stop with the sign-in.
  await turnOff(api).catch(() => null);
  try { await api('/api/auth-me?action=logout', { method: 'POST' }); } catch { /* cookie is cleared server-side either way */ }
  state.me = null;
  forgetChat();
  renderLogin('You’re signed out.');
}

/* ---------- shell ---------- */

// The everyday menu, in groups. Each person sees only what their role can
// use, and a group with nothing in it is left out. Settings for MKC Core and
// Frontrow live in the Admin Console (super admins), not here.
const NAV_GROUPS = [
  { id: 'day', label: 'My Day' },
  { id: 'sales', label: 'Sales & Operations' },
  { id: 'clients', label: 'Client Management' },
  // Still part of Client Management: the client portal's own pages, under a sub-heading (MK, Dec 15).
  { id: 'frontrow', label: 'Front Row', sub: true },
  { id: 'team', label: 'Team' }
];

function navItems() {
  return [
    partOn('clients') ? { id: 'dashboard', label: 'Dashboard', group: 'day' } : null,
    rank() >= RANK.supervisor && partOn('tasks') ? { id: 'work', label: 'Work', group: 'day' } : null,
    rank() >= RANK.supervisor && partOn('tasks') ? { id: 'notebooks', label: 'Notebooks', group: 'day' } : null,
    // The CRM's lists, read from MKC Core's copy (js/sales.js). The CRM's
    // Accounts and the portal's clients are one Accounts page (route
    // 'clients'); the old 'companies' route opens an account there.
    // Quo's texts, calls and voicemails, matched to the records (js/inbox.js).
    rank() >= RANK.manager && partOn('crm') ? { id: 'inbox', label: 'Inbox', group: 'sales' } : null,
    rank() >= RANK.manager && partOn('crm') ? { id: 'leads', label: 'Leads', group: 'sales' } : null,
    rank() >= RANK.manager && partOn('crm') ? { id: 'pipeline', label: 'Pipeline', group: 'sales' } : null,
    rank() >= RANK.manager && partOn('crm') ? { id: 'contacts', label: 'Contacts', group: 'sales' } : null,
    rank() >= RANK.manager && partOn('crm') ? { id: 'crm-tasks', label: 'CRM Tasks', group: 'sales' } : null,
    partOn('clients') ? { id: 'clients', label: 'Accounts', group: 'clients' } : null,
    partOn('clients') ? { id: 'prompts', label: 'Templates & Prompts', group: 'clients' } : null,
    can('manageClients') && partOn('clients') ? { id: 'requests', label: 'Access Requests', group: 'frontrow' } : null,
    partOn('clients') ? { id: 'accounts', label: 'Portal Users', group: 'frontrow' } : null,
    partOn('clients') ? { id: 'orgs', label: 'My Organizations', group: 'frontrow' } : null,
    (can('manageClients') || can('manageTeam')) ? { id: 'team', label: 'Team', group: 'team' } : null,
    // The Digital Team assistants' files: what they saved, and pictures and PDFs uploaded for them (js/assistants.js).
    can('seeAll') && partOn('clients') ? { id: 'assistants', label: 'Assistants', group: 'team' } : null,
    rank() >= RANK.manager ? { id: 'changelog', label: 'Change Log', group: 'team' } : null,
    { id: 'guide', label: 'Guides', group: 'team' },
    // What's been deleted, and the leads kept out as spam (js/trash.js).
    rank() >= RANK.supervisor && (partOn('tasks') || (partOn('crm') && rank() >= RANK.manager)) ? { id: 'trash', label: 'Trash', group: 'team' } : null
  ].filter(Boolean);
}

/** Searching Work, notebooks and the CRM needs one of them; Capture reads with Gemini and writes to the CRM. */
const canSearch = () => navItems().some((i) => i.id === 'work' || i.id === 'leads');
const canCapture = () => rank() >= RANK.manager && partOn('crm') && partOn('gemini');

/** The first page that's open to them: the first part in the menu, or Team Chat, or the guides. */
function firstPage() {
  const part = navItems().find((i) => partOfPage(`#/${i.id}`));
  return part ? part.id : partOn('chat') ? 'chat' : 'guide';
}

/** The menu items in their groups, leaving out empty groups. */
function navGroups(items) {
  return NAV_GROUPS.map((g) => ({ ...g, items: items.filter((i) => i.group === g.id) })).filter((g) => g.items.length);
}

/** Where the logo leads: Accounts, or the first page that's open to them. */
const homePage = () => (partOn('clients') ? 'clients' : firstPage());

function activeNav() {
  if (current.route === 'companies') return 'clients';
  if (current.route === 'notebook') return 'notebooks';
  return ['compose', 'edit', 'add'].includes(current.route) ? (current.route === 'add' ? 'accounts' : 'clients') : current.route;
}

function renderApp() {
  if (state.me.chatOnly) { renderChatOnly(); return; }
  // A Team Chat notification opens the panel on its room, over the Dashboard.
  const items = navItems();
  const inConsole = current.route === 'admin' && isSuper();
  const home = firstPage();
  // Nothing but Team Chat is on for them: it's their first page, whole.
  const elsewhere = ['profile', 'meeting'].includes(current.route) || inConsole || items.some((i) => i.id === activeNav());
  if (home === 'chat' && !elsewhere) { renderChatOnly(); return; }
  if (current.route === 'chat') { const room = current.a; replaceRoute(`#/${home}`); setTimeout(() => openChat(WORK_KIT, room), 0); }
  forgetChatPage();
  if (!['profile', 'meeting'].includes(current.route) && !(current.route === 'add' && partOn('clients')) && !inConsole && !items.some((i) => i.id === activeNav())) { current = { route: home, a: null, b: null }; }
  const active = activeNav();
  const me = state.me;

  // On a desktop the menu can fold down to its icons, for more room (remembered in this browser).
  const mini = readPref('nav.mini') === '1';
  const sidebar = h('aside', { class: 'sidebar', 'aria-label': 'Main' }, [
    h('a', { class: 'brand', href: `#/${homePage()}` }, coreBrand(false)),
    h('nav', {}, navGroups(items).map((g) => h('div', { class: g.sub ? 'nav-group nav-sub' : 'nav-group' }, [
      h('div', { class: 'nav-group-label', id: `nav-g-${g.id}` }, g.label),
      h('div', { role: 'group', 'aria-labelledby': `nav-g-${g.id}` }, g.items.map((i) => h('a', { href: `#/${i.id}`, 'aria-current': i.id === active ? 'page' : null, title: mini ? i.label : null, 'data-nav': i.id }, [
        h('span', { class: 'icon' }, icon(i.id)), h('span', { class: 'nav-label' }, i.label)
      ])))
    ]))),
    // Capture: say or type what happened; AI proposes notes, tasks and dates (js/capture.js).
    canCapture() ? h('button', { type: 'button', class: 'capture-btn', 'data-tour': 'capture', title: mini ? 'Capture' : null, onclick: () => captureDialog(WORK_KIT) }, [
      h('span', { class: 'icon' }, icon('capture')), h('span', { class: 'nav-label' }, 'Capture')
    ]) : null,
    // Team Chat: a panel over any page, for people with its switch on (js/chat.js).
    chatButton(WORK_KIT, mini),
    h('div', { class: 'foot' }, [
      // Your name opens My Profile (js/people.js): your details and the theme.
      h('a', { class: 'me-link', href: '#/profile', 'data-tour': 'profile-link', 'aria-current': current.route === 'profile' ? 'page' : null, title: mini ? 'My Profile' : null }, [
        avatar(PEOPLE_KIT, me.fullName || me.email, me.personId, 'sm'),
        h('span', { class: 'me-text' }, [
          h('span', { class: 'who' }, me.fullName || me.email),
          h('span', { class: 'role' }, me.previewing ? `${ROLE_LABELS[me.role] || me.role} (preview)` : (ROLE_LABELS[me.role] || me.role))
        ])
      ]),
      // Super admins only. The server refuses every Admin Console action to
      // anyone else, so this link is never the only lock.
      isSuper() ? h('a', { class: 'admin-link', href: '#/admin', 'aria-current': inConsole ? 'page' : null, title: mini ? 'Admin Console' : null }, [
        h('span', { class: 'icon' }, icon('admin')), h('span', { class: 'nav-label' }, 'Admin Console')
      ]) : null,
      h('div', { class: 'foot-row' }, [
        h('a', { class: 'foot-settings', href: '#/profile/settings', 'data-tour': 'nav-settings', title: mini ? 'Settings' : null, 'aria-label': 'Settings' }, [icon('settings', 16), h('span', { class: 'nav-label' }, 'Settings')]),
        h('button', { type: 'button', class: 'signout', onclick: signOut }, 'Sign Out'),
        h('button', {
          type: 'button', class: 'nav-fold', 'aria-pressed': String(mini), 'aria-label': mini ? 'Show the menu’s names' : 'Fold the menu to its icons',
          title: mini ? 'Show the menu’s names' : 'Fold the menu to its icons',
          onclick: () => { writePref('nav.mini', mini ? '' : '1'); renderApp(); }
        }, mini ? icon('unfold', 16) : [icon('fold', 16), 'Fold'])
      ])
    ])
  ]);

  // On a phone: a bar of icons at the bottom (js/app.js tabBar) and a slim bar on top.
  const mobilenav = h('div', { class: 'mobilenav' }, [
    h('a', { class: 'mobile-brand', href: `#/${homePage()}`, 'aria-label': 'MKC Core home' }, coreBrand(false)),
    h('span', { class: 'mobile-here' }, inConsole ? 'Admin Console' : current.route === 'profile' ? (['settings', 'appearance', 'notifications'].includes(current.a) ? 'Settings' : 'My Profile') : current.route === 'meeting' ? 'Team Meeting' : ((items.find((i) => i.id === active) || {}).label || '')),
    chatTopButton(WORK_KIT)
  ]);
  const tabs = tabBar(items, active, inConsole);

  const main = h('main', { class: 'main', id: 'main', tabindex: '-1' }, h('div', { class: 'loading' }, 'Loading…'));
  const previewBar = previewNote();
  // On a phone, Capture is a round button above the bottom bar.
  const fab = canCapture() ? h('button', { type: 'button', class: 'capture-fab', 'aria-label': 'Capture', onclick: () => captureDialog(WORK_KIT) }, icon('capture', 24)) : null;
  fill(app, h('div', { class: `app-shell${mini ? ' nav-mini' : ''}` }, [sidebar, h('div', {}, [previewBar, mobilenav, main]), tabs, fab]));
  if (items.some((i) => i.id === 'inbox')) showInboxCount();
  if (isSuper()) showTeamCount();
  mountChat(WORK_KIT);

  const seq = ++state.renderSeq;
  const views = {
    clients: () => (current.a ? viewClient(main, seq, current.a, current.b || '') : viewClients(main, seq)),
    compose: () => viewComposer(main, seq, { companyId: current.a }),
    edit: () => viewComposer(main, seq, { updateId: current.a }),
    prompts: () => viewPrompts(main, seq, current.a),
    team: () => (current.a === 'access' && isSuper() ? viewAccess(main, seq, { ...WORK_KIT, roleLabels: ROLE_LABELS }) : current.a ? viewPerson(main, seq, PEOPLE_KIT, current.a, current.b) : viewTeam(main, seq)),
    profile: () => viewPerson(main, seq, PEOPLE_KIT, null, current.a, current.b, current.c),
    accounts: () => viewAccounts(main, seq),
    requests: () => viewRequests(main, seq),
    orgs: () => viewOrgs(main, seq),
    add: () => viewAdd(main, seq, current.a),
    dashboard: () => viewDashboard(main, seq),
    changelog: () => viewChangelog(main, seq),
    admin: () => viewAdmin(main, seq, current.a || 'roles', current.b, current.c),
    guide: () => viewGuide(main, seq, current.a),
    work: () => viewWork(main, seq, WORK_KIT, current.a, current.b, current.c),
    inbox: () => viewInbox(main, seq, WORK_KIT, current.a, current.b),
    notebooks: () => viewNotebooks(main, seq, WORK_KIT),
    notebook: () => viewNotebook(main, seq, WORK_KIT, current.a, current.b),
    trash: () => viewTrash(main, seq, WORK_KIT, current.a),
    assistants: () => viewAssistants(main, seq, WORK_KIT, current.a),
    meeting: () => viewMeeting(main, seq, WORK_KIT, current.a),
    ...Object.fromEntries(SALES_KEYS.map((k) => [k, () => viewSales(main, seq, WORK_KIT, k, current.a, current.b)])),
    companies: () => openCrmAccount(main, seq, current.a)
  };
  // Opening or closing a side panel, or saving a change in a list, keeps your place in the list; anything else starts at the top.
  const base = listBase(current);
  const keep = base && base === lastListBase ? window.scrollY : 0;
  lastListBase = base;
  const shown = (views[current.route] || views.clients)();
  window.scrollTo(0, 0);
  if (keep) Promise.resolve(shown).then(() => { if (!stale(seq)) window.scrollTo(0, keep); }).catch(() => {});
}

/** The bar while previewing a role, and what's switched on in it. */
function previewNote() {
  const me = state.me;
  if (!me.previewing) return null;
  const on = PARTS.filter((p) => partOn(p.id)).map((p) => p.label);
  return h('div', { class: 'preview-bar', role: 'status' }, [
    h('span', {}, ['Previewing as ', h('b', {}, ROLE_LABELS[me.role] || me.role), on.length === PARTS.length ? '' : ` with ${on.length ? on.join(', ') : 'nothing'} on`, '. You see what they see, plus the demo client.']),
    h('button', { class: 'btn btn-sm', type: 'button', onclick: () => setPreview('') }, 'Stop preview')
  ]);
}

const stale = (seq) => seq !== state.renderSeq;

/* Team's count beside its menu item, for super admins: profile changes waiting for them. */
const teamBadge = { at: 0, n: 0, asking: null };
function paintTeamCount() {
  for (const a of document.querySelectorAll('[data-nav="team"]')) {
    const old = a.querySelector('.nav-count');
    if (old) old.remove();
    if (teamBadge.n) a.appendChild(h('span', { class: 'nav-count', 'aria-label': `${teamBadge.n} to review` }, String(teamBadge.n)));
  }
}
function showTeamCount() {
  paintTeamCount();
  if (Date.now() - teamBadge.at < 120000 || teamBadge.asking) return;
  teamBadge.asking = api('/api/team?op=requests').then((d) => { teamBadge.n = (d.requests || []).length; }).catch(() => null).finally(() => { teamBadge.at = Date.now(); teamBadge.asking = null; paintTeamCount(); });
}

/* The Inbox's count beside its menu item: threads waiting on you, asked for at most once a minute. */
const inboxBadge = { at: 0, n: 0, asking: null };
function showInboxCount() {
  const paint = () => {
    for (const a of document.querySelectorAll('[data-nav="inbox"]')) {
      const old = a.querySelector('.nav-count');
      if (old) old.remove();
      if (inboxBadge.n) a.appendChild(h('span', { class: 'nav-count', 'aria-label': `${inboxBadge.n} new` }, inboxBadge.n > 99 ? '99+' : String(inboxBadge.n)));
    }
  };
  paint();
  if (Date.now() - inboxBadge.at < 60000 || inboxBadge.asking) return;
  inboxBadge.asking = inboxCount(WORK_KIT).then((n) => { inboxBadge.n = n; inboxBadge.at = Date.now(); inboxBadge.asking = null; paint(); });
}

/* ---------- the phone menu: icons along the bottom ---------- */

const tabIcon = (name) => icon(name, 22);

/** Up to four places this person uses most, then More (everything, in its groups). */
function tabBar(items, active, inConsole) {
  const has = (id) => items.some((i) => i.id === id);
  const picks = [has('work') ? 'work' : 'dashboard', has('leads') ? 'leads' : null, has('work') ? null : 'inbox', 'clients', 'guide'].filter((id, n, all) => id && has(id) && all.indexOf(id) === n).filter((id, n, all) => id !== 'guide' || all.length === 1);
  const label = (id) => ({ work: 'My Work' }[id] || (items.find((i) => i.id === id) || {}).label || id);
  const inMore = !inConsole && !picks.includes(active);
  return h('nav', { class: 'tabbar', 'aria-label': 'Main' }, [
    ...picks.map((id) => h('a', { href: `#/${id}`, 'aria-current': !inConsole && id === active ? 'page' : null }, [tabIcon(id), h('span', {}, label(id))])),
    canSearch() ? h('button', { type: 'button', onclick: () => openSearch(WORK_KIT) }, [tabIcon('search'), h('span', {}, 'Search')]) : null,
    h('button', { type: 'button', 'data-tour': 'mobile-more', 'aria-haspopup': 'dialog', 'aria-current': inMore || inConsole ? 'page' : null, onclick: () => moreSheet(items, active, inConsole) }, [tabIcon('more'), h('span', {}, 'More')])
  ]);
}

/** Everything in the menu, in its groups, as a sheet from the bottom. */
function moreSheet(items, active, inConsole) {
  if (document.querySelector('.modal-back')) return;
  const prevFocus = document.activeElement;
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); if (prevFocus && prevFocus.focus) prevFocus.focus(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const go = (e) => { if (e.target.closest('a')) close(); };
  const sheet = h('div', { class: 'msheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Menu', onclick: go }, [
    h('div', { class: 'msheet-head' }, [h('b', {}, 'Menu'), h('button', { type: 'button', class: 'btn btn-link', onclick: close }, 'Close')]),
    ...navGroups(items).map((g) => h('div', { class: g.sub ? 'msheet-group msheet-sub' : 'msheet-group' }, [
      h('div', { class: 'msheet-label' }, g.label),
      ...g.items.map((i) => h('a', { href: `#/${i.id}`, 'aria-current': !inConsole && i.id === active ? 'page' : null, 'data-nav': i.id }, [h('span', { class: 'icon' }, icon(i.id, 20)), i.label]))
    ])),
    isSuper() ? h('div', { class: 'msheet-group' }, [h('div', { class: 'msheet-label' }, 'Super Admins'), h('a', { href: '#/admin', 'aria-current': inConsole ? 'page' : null }, [h('span', { class: 'icon' }, icon('admin', 20)), 'Admin Console'])]) : null,
    h('div', { class: 'msheet-foot' }, [h('a', { class: 'me-link', href: '#/profile' }, [avatar(PEOPLE_KIT, state.me.fullName || state.me.email, state.me.personId, 'sm'), h('span', {}, ['My Profile', h('span', { class: 'muted msheet-me' }, state.me.fullName || state.me.email)])]), h('a', { class: 'btn btn-secondary btn-sm', href: '#/profile/settings' }, [icon('settings', 16), 'Settings']), h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => { close(); signOut(); } }, 'Sign Out')])
  ]);
  const back = h('div', { class: 'modal-back msheet-back', onclick: (e) => { if (e.target === back) close(); } }, sheet);
  document.body.appendChild(back);
  document.addEventListener('keydown', onKey);
  if (items.some((i) => i.id === 'inbox')) showInboxCount();
  if (isSuper()) showTeamCount();
  const first = sheet.querySelector('a[aria-current=page]') || sheet.querySelector('a');
  if (first) first.focus();
}

/** A per-browser setting (folded menus, the item window); storage can be off, so never fatal. */
function readPref(key) { try { return localStorage.getItem(key) || ''; } catch { return ''; } }
function writePref(key, v) { try { if (v) localStorage.setItem(key, v); else localStorage.removeItem(key); } catch { /* fine */ } }

// What the Work space (js/work.js) and Sales (js/sales.js) borrow from this file.
const WORK_KIT = { h, fill, api, toast, copyButton, fail, modal, pushOffer: () => pushOffer(WORK_KIT), setBadge: (n) => setBadge((state.me || {}).badge === false ? 0 : n), field, pageHead, badge, fmtDate, readPref, writePref, titleCase, icon, stale: (seq) => stale(seq), showError: (m, e) => showError(m, e), renderApp: () => renderApp(), me: () => state.me, inboxChanged: () => { inboxBadge.at = 0; }, canOpen: (id) => navItems().some((i) => i.id === id), partOn };
// What the profile pages (js/people.js) borrow on top of that.
const PEOPLE_KIT = { ...WORK_KIT, roleLabels: ROLE_LABELS, orgs: () => ORGS.list, isSuper: () => isSuper(), loadOrgs: () => loadOrgs() };

function showError(main, err) {
  if (err && err.status === 401) { fail(err); return; }
  fill(main, 
    h('div', { class: 'err-box', role: 'alert' }, (err && err.message) || 'Something went wrong.'),
    h('p', {}, partOn('clients') ? h('a', { href: '#/clients' }, '← Back to accounts') : h('a', { href: `#/${firstPage()}` }, '← Back'))
  );
}

function pageHead(title, sub, actions, crumbs) {
  return h('div', {}, [
    crumbs ? h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, crumbs) : null,
    h('div', { class: 'page-head' }, [
      h('div', {}, [h('h1', {}, title), sub ? h('div', { class: 'sub' }, sub) : null]),
      actions && actions.length ? h('div', { class: 'actions' }, actions) : null
    ])
  ]);
}

/* ---------- modal ---------- */

function modal({ title, sub, body, submitLabel = 'Save', submitClass = 'btn-primary', onSubmit, cancel = true, cancelLabel = 'Cancel' }) {
  const prevFocus = document.activeElement;
  const errBox = h('div', { class: 'form-err', role: 'alert' });
  const submitBtn = h('button', { class: `btn ${submitClass}`, type: 'submit' }, submitLabel);
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); if (prevFocus && prevFocus.focus) prevFocus.focus(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const form = h('form', {
    class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'modal-title', novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      if (submitBtn.disabled) return;
      errBox.textContent = '';
      submitBtn.disabled = true;
      const label = submitBtn.textContent;
      submitBtn.textContent = 'Working…';
      try {
        await onSubmit();
        close();
      } catch (err) {
        if (err && err.status === 401) { close(); fail(err); return; }
        errBox.textContent = (err && err.message) || 'Something went wrong.';
        submitBtn.disabled = false; submitBtn.textContent = label;
      }
    }
  }, [
    h('h2', { id: 'modal-title' }, title),
    sub ? h('p', { class: 'sub' }, sub) : null,
    h('div', { class: 'form-body' }, body),
    errBox,
    h('div', { class: 'modal-actions' }, [
      // A dialog that only shows something has one button: cancel false.
      cancel ? h('button', { class: 'btn btn-secondary', type: 'button', onclick: close }, cancelLabel) : null,
      submitBtn
    ])
  ]);
  const back = h('div', { class: 'modal-back', onclick: (e) => { if (e.target === back) close(); } }, form);
  document.body.appendChild(back);
  document.addEventListener('keydown', onKey);
  const first = form.querySelector('input, select, textarea, button[type=submit]');
  setTimeout(() => first && first.focus(), 0);
  return close;
}

/* ---------- organizations (loaded once after sign-in) ---------- */

const ORGS = { list: [], byId: new Map() };
async function loadOrgs() {
  const d = await api('/api/orgs');
  ORGS.list = d.organizations || [];
  ORGS.byId = new Map(ORGS.list.map((o) => [o.id, o]));
}
const orgOf = (id) => ORGS.byId.get(id) || null;
const branchOf = (orgId, branchId) => { const o = orgOf(orgId); return (o && o.branches.find((b) => b.id === branchId)) || null; };
const HEX = /^#[0-9a-f]{6}$/i;

function orgBadge(org) {
  if (!org) return badge('No organization', 'off');
  const accent = HEX.test((org.branding || {}).accent || '') ? org.branding.accent : '#334155';
  return h('span', { class: 'badge org', style: `color:${accent};border-color:${accent}33;background:${accent}12` }, org.clickupLabel || org.name);
}

/** A button that copies `text` and says so. */
function copyButton(text, label = 'Copy link', cls = 'btn btn-secondary btn-sm') {
  const b = h('button', {
    class: cls, type: 'button',
    onclick: async () => {
      const value = typeof text === 'function' ? await text() : text;
      if (!value) return;
      if (await copyText(value)) { b.textContent = 'Copied ✓'; setTimeout(() => { b.textContent = label; }, 2200); }
      else showLinkModal('Copy this link', value);
    }
  }, label);
  return b;
}

function showLinkModal(title, url, sub) {
  const input = h('input', { type: 'text', readonly: true, value: url, onfocus: (e) => e.target.select() });
  input.value = url;
  modal({ title, sub: sub || 'Your browser blocked copying. Select the link and copy it.', body: [input], submitLabel: 'Done', onSubmit: async () => {} });
}

function syncLine(info) {
  if (!info) return null;
  const last = (info.runs || [])[0];
  if (!last) return h('div', { class: 'note', style: 'margin:-8px 0 16px' }, 'The portals haven’t been set up from your accounts and contacts yet. Update Portals does it.');
  const c = last.counts || {};
  const text = last.status === 'ok'
    ? `Portals updated ${fmtDate(last.finished_at)} · ${c.activeCompanies || 0} active of ${c.companies || 0} accounts · ${c.contacts || 0} contacts${c.contactsWithoutEmail ? ` (${c.contactsWithoutEmail} without an email)` : ''}${c.accountsWithoutOrganization ? ` · ${c.accountsWithoutOrganization} accounts with no Branch` : ''}`
    : last.status === 'running' ? 'The portals are being updated…' : `The last portal update failed ${fmtDate(last.started_at)}: ${last.error || 'unknown error'}`;
  return h('div', { class: `note${last.status === 'failed' ? ' warn' : ''}`, style: 'margin:-8px 0 16px' }, text);
}

async function runSyncNow(btn) {
  btn.disabled = true; btn.textContent = 'Updating…';
  try {
    const r = await api('/api/sync', { method: 'POST', body: {} });
    toast(`Portals updated: ${r.counts.companies} accounts, ${r.counts.contacts} contacts.`);
    await loadOrgs();
    renderApp();
  } catch (err) { btn.disabled = false; btn.textContent = 'Update Portals'; fail(err); }
}

/* ---------- Clients ---------- */

async function viewClients(main, seq) {
  document.title = 'Accounts · MKC Core';
  let data; let sync = null; let crm = null;
  try {
    [data, sync, crm] = await Promise.all([
      api('/api/companies'),
      can('manageClients') ? api('/api/sync').catch(() => null) : Promise.resolve(null),
      // Managers also see the CRM's accounts that have no client portal yet.
      rank() >= RANK.manager && partOn('crm') ? api('/api/sales?view=list&key=companies').catch(() => null) : Promise.resolve(null)
    ]);
  } catch (e) { if (!stale(seq)) showError(main, e); return; }
  if (stale(seq)) return;
  const companies = data.companies || [];
  const inPortal = new Set(companies.map((c) => c.clickupAccountId).filter(Boolean));
  const crmOnly = crm && crm.copied ? crm.records.filter((r) => !inPortal.has(r.clickup_id)) : [];

  const actions = [];
  if (can('manageClients') && sync && sync.connected) {
    const b = h('button', { class: 'btn btn-secondary', type: 'button', title: 'Brings every client portal in step with your accounts and contacts. It also happens every night, and as you change them.', onclick: () => runSyncNow(b) }, 'Update Portals');
    actions.push(b);
  }
  if (can('manageClients')) actions.push(h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openClientModal() }, '+ Add account'));
  const head = pageHead('Accounts', can('seeAll') ? 'Every account: its CRM record and its client portal, by organization and branch.' : 'The accounts assigned to you.', actions);
  const crmSection = crmOnly.length ? h('section', { class: 'card group', style: 'padding:6px 8px' }, [
    h('div', { class: 'group-head' }, [h('h2', {}, 'In the CRM only'), h('span', { class: 'muted group-count' }, `${crmOnly.length} account${crmOnly.length === 1 ? '' : 's'} with no client portal yet: Update Portals gives them one`)]),
    h('div', { class: 'table-wrap' }, h('table', { class: 'data stackable' }, [
      h('thead', {}, h('tr', {}, ['Account', 'Status', 'Assigned'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, crmOnly.map((r) => h('tr', { class: 'clickable', onclick: (e) => { if (e.target.closest('a')) return; location.hash = `#/companies/${encodeURIComponent(r.clickup_id)}`; } }, [
        h('td', { class: 'primary-cell' }, h('a', { href: `#/companies/${encodeURIComponent(r.clickup_id)}` }, r.name)),
        h('td', { 'data-label': 'Status' }, r.status),
        h('td', { 'data-label': 'Assigned' }, r.assignees.length ? r.assignees.join(', ') : h('span', { class: 'muted' }, '—'))
      ])))
    ]))
  ]) : null;

  if (companies.length === 0) {
    fill(main, head, syncLine(sync), crmSection || h('div', { class: 'empty' }, can('manageClients')
      ? ['No accounts yet. Add one, or press Update Portals.']
      : 'No accounts are assigned to you yet. Ask a manager to assign you.'));
    return;
  }

  let orgFilter = 'all';
  let branchFilter = 'all';
  let showInactive = false;
  const search = h('input', { type: 'search', placeholder: 'Search accounts', 'aria-label': 'Search accounts' });
  const branchSel = h('select', { 'aria-label': 'Branch', style: 'max-width:220px', hidden: true, onchange: (e) => { branchFilter = e.target.value; apply(); } });
  const inactiveToggle = h('input', { type: 'checkbox', id: 'show-inactive', onchange: (e) => { showInactive = e.target.checked; apply(); } });
  const inactiveCount = companies.filter((c) => !c.active).length;
  const countLine = h('div', { class: 'muted', role: 'status', style: 'font-size:13px;color:var(--steel)' });

  const groups = [];
  const orgIds = [...new Set(companies.map((c) => c.organizationId))]
    .sort((a, b) => ((orgOf(a) || {}).name || '').localeCompare((orgOf(b) || {}).name || ''));
  for (const orgId of orgIds) {
    const org = orgOf(orgId);
    const list = companies.filter((c) => c.organizationId === orgId).sort((a, b) =>
      (((branchOf(orgId, a.branchId) || {}).sort ?? 999) - ((branchOf(orgId, b.branchId) || {}).sort ?? 999)) || a.name.localeCompare(b.name));
    const rows = list.map((c) => {
      const br = branchOf(orgId, c.branchId);
      const tr = h('tr', { class: 'clickable', onclick: (e) => { if (e.target.closest('a,button')) return; location.hash = `#/clients/${c.id}`; } }, [
        h('td', { class: 'primary-cell' }, [h('a', { href: `#/clients/${c.id}` }, c.name), c.demo ? [' ', badge('Demo', 'gem')] : null, c.active ? null : [' ', badge(c.clickupStatus || 'Inactive', 'off')]].flat()),
        h('td', { 'data-label': 'Branch' }, br ? br.name : h('span', { class: 'muted' }, '—')),
        h('td', { 'data-label': 'People' }, c.contacts ? `${c.accounts} of ${c.contacts} signed up` : h('span', { class: 'muted' }, 'None yet')),
        h('td', { 'data-label': 'Drafts' }, c.drafts ? badge(`${c.drafts} draft${c.drafts === 1 ? '' : 's'}`, 'draft') : h('span', { class: 'muted' }, '—')),
        h('td', { 'data-label': 'Last published' }, [fmtDate(c.lastPublishedAt, false), c.cadence && c.cadence !== 'none' ? [' ', dueBadge(c.cadence, c.lastPublishedAt)] : null].flat()),
        h('td', { 'data-label': 'Owner' }, c.owner ? c.owner.name : h('span', { class: 'muted' }, 'Unassigned'))
      ]);
      tr._match = `${c.name} ${c.clickupAccountId || ''} ${br ? br.name : ''}`.toLowerCase();
      tr._branch = c.branchId || '';
      tr._active = c.active;
      return tr;
    });
    const section = h('section', { class: 'card group', style: 'padding:6px 8px' }, [
      h('div', { class: 'group-head' }, [
        orgBadge(org), h('h2', {}, org ? org.name : 'Unknown organization'),
        h('span', { class: 'muted group-count' }),
        org ? h('span', { class: 'group-link' }, [h('span', { class: 'muted' }, org.portalUrl.replace(/^https:\/\//, '')), copyButton(org.portalUrl, 'Copy portal link')]) : null
      ]),
      h('div', { class: 'table-wrap' }, h('table', { class: 'data stackable' }, [
        h('thead', {}, h('tr', {}, ['Account', 'Branch', 'People', 'Drafts', 'Last published', 'Owner'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, rows)
      ]))
    ]);
    groups.push({ orgId, rows, section });
  }

  function apply() {
    const q = search.value.trim().toLowerCase();
    let shown = 0; let total = 0;
    for (const g of groups) {
      let n = 0;
      const orgOk = orgFilter === 'all' || g.orgId === orgFilter;
      for (const tr of g.rows) {
        total++;
        const ok = orgOk && (!q || tr._match.includes(q)) && (branchFilter === 'all' || tr._branch === branchFilter) && (showInactive || tr._active);
        tr.hidden = !ok;
        if (ok) { n++; shown++; }
      }
      g.section.hidden = n === 0;
      g.section.querySelector('.group-count').textContent = `${n} account${n === 1 ? '' : 's'}`;
    }
    countLine.textContent = `Showing ${shown} of ${total}`;
  }
  search.addEventListener('input', apply);

  function setOrg(id) {
    orgFilter = id; branchFilter = 'all';
    const org = orgOf(id);
    if (org && org.branches.length) {
      fill(branchSel, h('option', { value: 'all' }, 'All branches'), org.branches.map((b) => h('option', { value: b.id }, b.name)));
      branchSel.value = 'all'; branchSel.hidden = false;
    } else branchSel.hidden = true;
    apply();
  }
  const seg = orgIds.length > 1 ? h('div', { class: 'seg', role: 'group', 'aria-label': 'Organization' },
    ['all', ...orgIds].map((id) => h('button', {
      type: 'button', 'aria-pressed': id === orgFilter ? 'true' : 'false',
      onclick: (e) => {
        e.currentTarget.parentNode.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b === e.currentTarget ? 'true' : 'false'));
        setOrg(id);
      }
    }, id === 'all' ? 'All' : ((orgOf(id) || {}).clickupLabel || (orgOf(id) || {}).name || '?')))) : null;
  if (orgIds.length === 1) setOrg(orgIds[0]);

  fill(main,
    head,
    syncLine(sync),
    h('div', { class: 'toolbar' }, [search, seg, branchSel,
      inactiveCount ? h('label', { for: 'show-inactive', class: 'check' }, [inactiveToggle, ` Show inactive (${inactiveCount})`]) : null,
      countLine]),
    h('div', { class: 'stack' }, [...groups.map((g) => g.section), crmSection])
  );
  apply();
}

/** An old CRM Accounts link (#/companies/<ClickUp id>): open that account's page,
 *  or, for an account with no client portal, its CRM record on its own. */
async function openCrmAccount(main, seq, clickupId) {
  if (!clickupId) { replaceRoute('#/clients'); renderApp(); return; }
  let data;
  try { data = await api('/api/companies'); } catch (e) { if (!stale(seq)) showError(main, e); return; }
  if (stale(seq)) return;
  const c = (data.companies || []).find((x) => x.clickupAccountId === clickupId);
  if (c) { replaceRoute(`#/clients/${c.id}/crm`); renderApp(); return; }
  viewSales(main, seq, WORK_KIT, 'companies', clickupId);
}

function orgAndBranchFields(orgId, branchId, { disabled = false } = {}) {
  const org = h('select', { disabled }, [h('option', { value: '' }, 'Choose…'), ...ORGS.list.map((o) => h('option', { value: o.id }, o.name))]);
  const branch = h('select', { disabled });
  function fillBranches(selected) {
    const o = orgOf(org.value);
    fill(branch, h('option', { value: '' }, o && o.branches.length ? 'No branch' : '—'), (o ? o.branches : []).map((b) => h('option', { value: b.id }, b.name)));
    branch.value = selected || '';
    branch.disabled = disabled || !o || !o.branches.length;
  }
  org.value = orgId || '';
  org.addEventListener('change', () => fillBranches(''));
  fillBranches(branchId);
  return { org, branch };
}

function openClientModal() {
  const name = h('input', { type: 'text', maxlength: 200, autocomplete: 'off' });
  const { org, branch } = orgAndBranchFields(ORGS.list.length === 1 ? ORGS.list[0].id : '', '');
  modal({
    title: 'Add client',
    sub: 'For a client portal with no account record. For everyone else, make a new account in the CRM; its portal is made with it.',
    body: [field('Client name', name), field('Organization', org, 'Decides which sign-in page their people use.'), field('Branch', branch, null, '(optional)')],
    submitLabel: 'Add client',
    onSubmit: async () => {
      if (!name.value.trim()) { name.focus(); throw new Error('Enter the client’s name.'); }
      if (!org.value) { org.focus(); throw new Error('Choose an organization.'); }
      const d = await api('/api/companies', { method: 'POST', body: { name: name.value, organizationId: org.value, branchId: branch.value || null } });
      toast('Client added. Next: add the people who should see their portal.');
      location.hash = `#/clients/${d.id}/people`;
    }
  });
}

/* ---------- One client ---------- */

async function viewClient(main, seq, companyId, tab) {
  let detail;
  try { detail = await api(`/api/companies?id=${encodeURIComponent(companyId)}`); } catch (e) { if (!stale(seq)) showError(main, e); return; }
  if (stale(seq)) return;
  const c = detail.company;
  const org = orgOf(c.organizationId);
  const br = branchOf(c.organizationId, c.branchId);
  document.title = `${c.name} · MKC Core`;

  // The CRM record of this account (js/sales.js), for those who see Sales.
  const crmTab = rank() >= RANK.manager && partOn('crm') && c.clickupAccountId && !c.demo;
  const tabs = [
    crmTab ? { id: 'crm', label: 'Account' } : null,
    crmTab && partOn('tasks') ? { id: 'notebook', label: 'Notebook' } : null,
    { id: 'updates', label: 'Updates' },
    // Every account has one, with or without clients in the portal yet (lib/portfolio.js).
    { id: 'portfolio', label: 'Portfolio' },
    // Optional for each account (lib/statements.js): managers always have the tab; the rest of the team once it's in use.
    c.statements || can('manageClients') ? { id: 'statement', label: 'Statement' } : null,
    { id: 'people', label: 'People' },
    { id: 'staff', label: 'Staff' },
    can('manageClients') ? { id: 'settings', label: 'Settings' } : null
  ].filter(Boolean);
  if (tab === 'contacts') tab = 'people';
  if (!tabs.some((t) => t.id === tab)) tab = tabs[0].id;

  const actions = can('edit') ? [h('a', { class: 'btn btn-primary', href: `#/compose/${c.id}` }, '+ New update')] : [];
  const head = pageHead(c.name, null, actions, [h('a', { href: '#/clients' }, 'Accounts'), h('span', { 'aria-hidden': 'true' }, '›'), h('span', {}, c.name)]);
  head.querySelector('h1').append(' ', orgBadge(org), c.demo ? badge('Demo', 'gem') : '', c.active === false ? badge(c.clickupStatus || 'Inactive', 'off') : '', dueBadge(c.cadence, c.lastPublishedAt) || '');
  const meta = h('div', { class: 'client-meta' }, [
    br ? h('span', {}, `Branch: ${br.name}`) : null,
    c.demo ? h('span', {}, 'Sample client for testing: invented data, never emailed, not in the CRM') : c.source === 'clickup' ? null : h('span', {}, 'Added by hand'),
    c.portalUrl ? h('span', { class: 'group-link' }, ['Portal: ', h('span', { class: 'muted' }, c.portalUrl.replace(/^https:\/\//, '')), copyButton(c.portalUrl, 'Copy portal link')]) : null
  ]);
  const inactiveNote = c.active === false ? h('div', { class: 'note warn acct-off', style: 'margin-bottom:14px' }, [
    h('span', {}, `This account is ${statusWord(c.clickupStatus)}, so its people can’t sign in to their portal.`), activateButton({ id: c.id, name: c.name, crm: c.source === 'clickup' })]) : null;

  const body = h('div', {}, h('div', { class: 'loading' }, 'Loading…'));
  fill(main, head, meta, inactiveNote,
    h('nav', { class: 'tabs', 'aria-label': 'Account sections' }, tabs.map((t) => h('a', { href: `#/clients/${c.id}/${t.id}`, 'aria-current': t.id === tab ? 'page' : null }, withIcon(TAB_ICONS.account[t.id], titleCase(t.label))))),
    body);

  if (tab === 'crm') return viewAccountRecord(body, seq, WORK_KIT, c.clickupAccountId);
  if (tab === 'notebook') return openNotebook(WORK_KIT, body, { kind: 'record', ref: c.clickupAccountId, key: `record:${c.clickupAccountId}` });
  if (tab === 'updates') return tabUpdates(body, seq, c);
  if (tab === 'portfolio') return tabPortfolio(body, seq, c, WORK_KIT);
  if (tab === 'statement') return tabStatement(body, seq, c, WORK_KIT);
  if (tab === 'people') return tabPeople(body, seq, c);
  if (tab === 'staff') return tabStaff(body, c, detail.staff);
  if (tab === 'settings') return tabSettings(body, c, detail.statuses);
}

async function tabUpdates(body, seq, c) {
  let data;
  try { data = await api(`/api/updates?companyId=${c.id}`); } catch (e) { if (!stale(seq)) showError(body, e); return; }
  if (stale(seq)) return;
  const updates = data.updates || [];
  if (updates.length === 0) {
    fill(body, h('div', { class: 'empty' }, [
      `No updates for ${c.name} yet.`,
      can('edit') ? [h('br'), h('a', { class: 'btn btn-primary', href: `#/compose/${c.id}` }, 'Write the first update')] : null
    ].flat()));
    return;
  }
  let filter = 'all';
  const counts = { draft: 0, in_review: 0, published: 0, archived: 0 };
  updates.forEach((u) => { counts[u.status] = (counts[u.status] || 0) + 1; });
  const rows = updates.map((u) => {
    const tr = h('tr', { class: 'clickable', onclick: (e) => { if (e.target.closest('a')) return; location.hash = `#/edit/${u.id}`; } }, [
      h('td', { class: 'primary-cell' }, [
        h('a', { href: `#/edit/${u.id}` }, u.title || 'Untitled'),
        u.summary ? h('div', { class: 'muted' }, u.summary.length > 140 ? `${u.summary.slice(0, 140)}…` : u.summary) : null
      ]),
      h('td', { 'data-label': 'Type' }, TYPE_LABELS[u.type] || u.type),
      h('td', { 'data-label': 'Status' }, [badge(STATUS_WORDS[u.status] || u.status, u.status), u.reviewNote && u.status === 'draft' ? [' ', badge('Sent back', 'off')] : null].flat()),
      h('td', { 'data-label': 'With the client' }, u.status !== 'published' ? h('span', { class: 'muted' }, '—') : h('div', { class: 'client-cell' }, [
        h('span', {}, `Opened by ${u.reads} of ${data.people || 0}`),
        u.type === 'task' ? badge(u.taskDoneAt ? 'Done' : 'To do', u.taskDoneAt ? 'published' : 'draft') : null,
        u.replies ? badge(`${u.replies} message${u.replies === 1 ? '' : 's'}${u.unread ? `, ${u.unread} new` : ''}`, u.unread ? 'gem' : '') : null
      ])),
      h('td', { 'data-label': 'Published' }, u.publishedAt ? fmtDate(u.publishedAt) : h('span', { class: 'muted' }, '—'))
    ]);
    tr._status = u.status;
    return tr;
  });
  const apply = () => rows.forEach((tr) => { tr.hidden = filter !== 'all' && tr._status !== filter; });
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Show' }, [
    ['all', `All (${updates.length})`], ['draft', `Drafts (${counts.draft})`], ...(counts.in_review ? [['in_review', `In review (${counts.in_review})`]] : []), ['published', `Published (${counts.published})`], ['archived', `Archived (${counts.archived})`]
  ].map(([id, label]) => h('button', {
    type: 'button', 'aria-pressed': id === filter ? 'true' : 'false',
    onclick: (e) => {
      filter = id;
      e.currentTarget.parentNode.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b === e.currentTarget ? 'true' : 'false'));
      apply();
    }
  }, label)));
  fill(body, 
    h('div', { class: 'toolbar' }, seg),
    h('div', { class: 'card', style: 'padding:6px 8px' }, h('div', { class: 'table-wrap' }, h('table', { class: 'data stackable' }, [
      h('thead', {}, h('tr', {}, ['Update', 'Type', 'Status', 'With the client', 'Published'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, rows)
    ])))
  );
}

async function tabStaff(body, c, staff) {
  const manage = can('manageClients');
  const list = staff.length === 0
    ? h('div', { class: 'empty' }, 'No staff assigned. Managers and super admins can still see this client. People assigned to the account’s CRM record are added here too.')
    : h('div', { class: 'table-wrap' }, h('table', { class: 'data' }, [
      h('tbody', {}, staff.map((s) => h('tr', {}, [
        h('td', { class: 'primary-cell' }, [s.name, s.isPrimary ? [' ', badge('Primary', 'published')] : null, s.fromCrm ? [' ', h('span', { class: 'muted', title: 'Assigned on the account’s CRM record' }, '· from the CRM')] : null].flat()),
        manage ? h('td', { class: 'row-actions' }, [
          s.isPrimary ? null : h('button', {
            class: 'btn btn-link', type: 'button',
            onclick: async () => {
              try { await api('/api/assignments', { method: 'POST', body: { companyId: c.id, personId: s.personId, isPrimary: true } }); toast(`${s.name} is now the primary contact.`); renderApp(); }
              catch (err) { fail(err); }
            }
          }, 'Make primary'),
          h('button', {
            class: 'btn btn-danger btn-sm', type: 'button',
            onclick: async () => {
              if (!confirm(s.fromCrm ? `${s.name} is assigned on ${c.name}’s CRM record, so they come back here tonight unless that changes too. Unassign here anyway?` : `Unassign ${s.name} from ${c.name}?`)) return;
              try { await api(`/api/assignments?companyId=${c.id}&personId=${s.personId}`, { method: 'DELETE' }); toast('Unassigned.'); renderApp(); }
              catch (err) { fail(err); }
            }
          }, 'Unassign')
        ]) : null
      ])))
    ]));

  const parts = [h('div', { class: 'card' }, [
    h('h2', {}, 'Staff on this account'),
    h('p', { class: 'sub' }, 'Account managers and advisors only see clients they are assigned to here.'),
    list
  ])];
  if (manage) {
    let team = [];
    try { team = ((await api('/api/team')).team || []).filter((p) => p.active !== false); } catch (err) { fail(err); }
    const assigned = new Set(staff.map((s) => s.personId));
    const options = team.filter((p) => !assigned.has(p.personId));
    if (options.length) {
      const who = h('select', {}, [h('option', { value: '' }, 'Choose a team member…'), ...options.map((p) => h('option', { value: p.personId }, `${p.fullName || p.email} — ${ROLE_LABELS[p.role] || p.role}`))]);
      const primary = h('input', { type: 'checkbox', id: 'asg-primary' });
      const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Assign');
      parts.push(h('form', {
        class: 'card', novalidate: true,
        onsubmit: async (e) => {
          e.preventDefault();
          if (!who.value) { toast('Choose a team member.', 'err'); who.focus(); return; }
          btn.disabled = true;
          try { await api('/api/assignments', { method: 'POST', body: { companyId: c.id, personId: who.value, isPrimary: primary.checked } }); toast('Assigned.'); renderApp(); }
          catch (err) { btn.disabled = false; fail(err); }
        }
      }, [
        h('h2', {}, 'Assign staff'),
        h('div', { class: 'stack' }, [
          field('Team member', who),
          h('label', { for: 'asg-primary', style: 'display:flex;gap:8px;align-items:center;font-weight:600' }, [primary, 'Primary contact for this client']),
          h('div', {}, btn)
        ])
      ]));
    }
  }
  fill(body, ...parts);
}

/* ---------- People and account links ---------- */

function accountBadge(p) {
  const a = p.account;
  if (!p.eligible) return badge('Can’t sign in yet', 'off');
  if (!a || !a.hasPassword) return badge('Not set up', 'draft');
  if (a.status === 'disabled') return badge('Switched off', 'off');
  return badge('Active', 'published');
}

function accountLine(p) {
  const a = p.account;
  if (a && a.hasPassword) return a.lastSignInAt ? `Last signed in ${fmtDate(a.lastSignInAt)}` : `Set up ${fmtDate(a.activatedAt)}`;
  return 'Hasn’t set a password yet';
}

const statusWord = (s) => (s ? titleCase(String(s)) : 'not active');
/** What keeps someone from signing in, in plain words: '' when nothing does. */
function signInBlock(p) {
  if (p.eligible) return '';
  if (p.active === false) return 'Their contact is switched off';
  const off = (p.companies || [])[0];
  return off ? `Waits on ${off.name}, which is ${statusWord(off.status)}` : 'Not linked to an account yet';
}
/** Makes an account Active from here, so its people can sign in: on its CRM record when it has one. */
function activateButton(co, done = renderApp) {
  if (!can('manageClients')) return null;
  return h('button', {
    class: 'btn btn-secondary btn-sm', type: 'button', 'data-tour': 'portal-activate',
    onclick: () => modal({
      title: `Make ${co.name} active?`,
      body: [h('p', {}, 'Its people can sign in to their portal once they have a password. Nobody is emailed.')],
      submitLabel: 'Make Active',
      onSubmit: async () => { await api(`/api/companies?id=${co.id}`, { method: 'PATCH', body: co.crm ? { status: 'Active' } : { active: true } }); toast(`${co.name} is active.`); done(); }
    })
  }, 'Make Active');
}

/** "Email link" / "Copy link" for one person. */
function linkButtons(p, companyId) {
  if (!can('edit') || !p.eligible || (p.account && p.account.status === 'disabled')) return [];
  const reset = p.account && p.account.hasPassword;
  const send = h('button', {
    class: 'btn btn-secondary btn-sm', type: 'button',
    onclick: async () => {
      if (!confirm(`Email ${reset ? 'a password reset link' : 'a setup link'} to ${p.email}?`)) return;
      send.disabled = true;
      try {
        await api('/api/accounts?action=invite', { method: 'POST', body: { contactId: p.contactId || p.id, companyId, send: true } });
        toast(`${reset ? 'Reset' : 'Setup'} link emailed to ${p.email}.`);
      } catch (err) {
        if (err.data && err.data.url) showLinkModal('The email didn’t send', err.data.url, 'Copy the link and send it yourself.');
        else fail(err);
      } finally { send.disabled = false; }
    }
  }, reset ? 'Email reset link' : 'Email setup link');
  // Reset links are only ever emailed to the person, never shown to staff.
  if (reset) return [send];
  const copy = copyButton(async () => {
    try {
      const r = await api('/api/accounts?action=invite', { method: 'POST', body: { contactId: p.contactId || p.id, companyId, send: false } });
      toast('Setup link copied. It works once and lasts 7 days.', 'ok', 6000);
      return r.url;
    } catch (err) { fail(err); return null; }
  }, 'Copy link');
  return [send, copy];
}

async function tabPeople(body, seq, c) {
  let data;
  try { data = await api(`/api/contacts?companyId=${c.id}`); } catch (e) { if (!stale(seq)) showError(body, e); return; }
  if (stale(seq)) return;
  const people = (data.contacts || []).map((p) => ({ ...p, contactId: p.id, eligible: c.active && p.active !== false, companies: [{ id: c.id, name: c.name, active: c.active, status: c.clickupStatus }] }));
  const editable = can('edit');

  const list = people.length === 0
    ? h('div', { class: 'empty' }, 'No one is linked to this client yet. Add someone below, or link a contact on the account’s CRM record.')
    : h('div', { class: 'table-wrap' }, h('table', { class: 'data stackable' }, [
      h('thead', {}, h('tr', {}, ['Person', 'Account', 'Role', ''].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, people.map((p) => {
        const role = h('select', {
          'aria-label': `Role for ${p.email}`, disabled: !editable,
          onchange: async (e) => {
            try { await api(`/api/contacts?contactId=${p.id}&companyId=${c.id}`, { method: 'PATCH', body: { role: e.target.value } }); toast('Role updated.'); }
            catch (err) { e.target.value = p.role; fail(err); }
          }
        }, Object.entries(CONTACT_ROLES).map(([v, l]) => h('option', { value: v }, l)));
        role.value = p.role;
        const remove = editable && (p.source === 'manual' || can('manageClients')) ? h('button', {
          class: 'btn btn-link', type: 'button',
          onclick: async () => {
            if (!confirm(`Remove ${p.email} from ${c.name}? They will no longer see this client’s portal.${p.source === 'clickup' ? ' Their link to the account in the CRM goes too.' : ''}`)) return;
            try { await api(`/api/contacts?contactId=${p.id}&companyId=${c.id}`, { method: 'DELETE' }); toast('Removed.'); renderApp(); }
            catch (err) { fail(err); }
          }
        }, 'Remove') : null;
        return h('tr', {}, [
          h('td', { class: 'primary-cell' }, [
            h('div', {}, p.fullName || p.email),
            p.fullName ? h('div', { class: 'muted', style: 'overflow-wrap:anywhere' }, p.email) : null,
            h('div', { class: 'muted' }, p.source === 'clickup' ? 'Linked in the CRM' : 'Added by hand')
          ]),
          h('td', { 'data-label': 'Account' }, [accountBadge(p), h('div', { class: 'muted' }, signInBlock(p) || accountLine(p))]),
          h('td', { 'data-label': 'Role' }, role),
          h('td', { class: 'row-actions' }, h('div', { class: 'btn-row' }, [...linkButtons(p, c.id), remove]))
        ]);
      }))
    ]));

  let addForm = null;
  if (editable) {
    const email = h('input', { type: 'email', autocomplete: 'off', placeholder: 'name@client.com', required: true });
    const name = h('input', { type: 'text', autocomplete: 'off', maxlength: 120 });
    const role = h('select', {}, Object.entries(CONTACT_ROLES).map(([v, l]) => h('option', { value: v }, l)));
    role.value = 'member';
    const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Add person');
    addForm = h('form', {
      class: 'card', novalidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        if (btn.disabled) return;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim())) { toast('Enter a valid email address.', 'err'); email.focus(); return; }
        btn.disabled = true;
        try {
          const r = await api('/api/contacts', { method: 'POST', body: { companyId: c.id, email: email.value, fullName: name.value, role: role.value } });
          toast(r.created ? 'Added, with a new record in Contacts.' : 'Added.');
          renderApp();
        } catch (err) { btn.disabled = false; fail(err); }
      }
    }, [
      h('h2', {}, 'Add someone'),
      h('p', { class: 'sub' }, 'If they aren’t in Contacts yet, a contact is made for them.'),
      h('div', { class: 'stack' }, [
        h('div', { class: 'row' }, [field('Email', email), field('Name', name, null, '(optional)')]),
        h('div', { class: 'row' }, [field('Role', role), h('div', { style: 'align-self:end' }, btn)])
      ])
    ]);
  }
  const signedUp = people.filter((p) => p.account && p.account.hasPassword).length;
  fill(body,
    h('div', { class: 'card' }, [
      h('h2', {}, 'Who can see this portal'),
      h('p', { class: 'sub' }, `${people.length} ${people.length === 1 ? 'person' : 'people'} · ${signedUp} signed up. A setup link lets someone choose their password; it works once and lasts 7 days.`),
      list
    ]),
    addForm);
}

function tabSettings(body, c, statuses = []) {
  const fromCrm = c.source === 'clickup';
  // The account's own status, on its CRM record.
  const now = statuses.find((s) => s.toLowerCase() === String(c.clickupStatus || '').toLowerCase()) || '';
  const status = statuses.length ? h('select', {}, [now ? null : h('option', { value: '' }, 'Not set'), ...statuses.map((s) => h('option', { value: s }, s))]) : null;
  if (status) status.value = now;
  const name = h('input', { type: 'text', maxlength: 200, value: c.name, disabled: fromCrm });
  name.value = c.name;
  const { org, branch } = orgAndBranchFields(c.organizationId, c.branchId, { disabled: fromCrm });
  const accentText = h('input', { type: 'text', maxlength: 7, placeholder: 'Organization colour', spellcheck: 'false', style: 'max-width:180px' });
  accentText.value = c.accent || '';
  const active = h('input', { type: 'checkbox', id: 'set-active', disabled: fromCrm });
  active.checked = c.active !== false;
  const cadence = h('select', {}, CADENCES.map(([v, l]) => h('option', { value: v }, l)));
  cadence.value = c.cadence || 'none';
  const review = h('input', { type: 'checkbox', id: 'set-review' });
  review.checked = Boolean(c.requiresReview);
  const report = h('input', { type: 'checkbox', id: 'set-report' });
  report.checked = Boolean(c.monthlyReport);
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save settings');
  fill(body, h('form', {
    class: 'card', novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      if (btn.disabled) return;
      btn.disabled = true;
      const payload = { accent: accentText.value.trim(), cadence: cadence.value, requiresReview: review.checked, monthlyReport: report.checked };
      if (!fromCrm) Object.assign(payload, { name: name.value, organizationId: org.value, branchId: branch.value || null, active: active.checked });
      try {
        await api(`/api/companies?id=${c.id}`, { method: 'PATCH', body: payload });
        if (fromCrm && status && status.value && status.value !== now) await api(`/api/companies?id=${c.id}`, { method: 'PATCH', body: { status: status.value } });
        toast('Settings saved.'); renderApp();
      }
      catch (err) { btn.disabled = false; fail(err); }
    }
  }, [
    h('h2', {}, 'Client settings'),
    fromCrm ? h('p', { class: 'note' }, ['Name, organization and branch come from the account’s record. ', h('a', { href: `#/clients/${c.id}/crm` }, 'Change them on the Account tab'), '.']) : null,
    h('div', { class: 'stack', style: 'margin-top:12px' }, [
      field('Client name', name),
      h('div', { class: 'row' }, [field('Organization', org), field('Branch', branch)]),
      field('Accent colour', accentText, 'Used in prompts for this client. Leave empty to use the organization’s colour.', '(optional)'),
      fromCrm && status
        ? field('Account status', status, 'Its people can sign in and see published updates while it’s Active.')
        : h('label', { for: 'set-active', class: 'check' }, [active, ' Active — its people can sign in and see published updates']),
      h('h3', { class: 'mini-h', style: 'margin-top:8px' }, 'Update rhythm and review'),
      field('How often this client hears from us', cadence, 'Sets when the next update is due. The Dashboard shows who’s due, and the team gets an email reminder.'),
      h('label', { for: 'set-review', class: 'check' }, [review, ' Account managers’ updates need a manager’s approval before they’re published']),
      h('label', { for: 'set-report', class: 'check' }, [report, ' Start a monthly report draft, with last month’s CRM activity in its notes']),
      h('div', {}, btn)
    ])
  ]));
}

/* ---------- Accounts (everyone, across clients) ---------- */

async function viewAccounts(main, seq) {
  document.title = 'Accounts · MKC Core';
  const search = h('input', { type: 'search', placeholder: 'Search by name or email', 'aria-label': 'Search people' });
  const results = h('div', {}, h('div', { class: 'loading' }, 'Loading…'));
  let companies = [];
  fill(main,
    pageHead('Portal users', 'The client people who can — or could — sign in to a portal, across the clients you can see.'),
    h('div', { class: 'toolbar' }, [search]),
    results);
  let timer;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 300); });
  try { companies = (await api('/api/companies')).companies || []; } catch { companies = []; }
  load();

  async function load() {
    let data;
    try { data = await api(`/api/accounts?q=${encodeURIComponent(search.value.trim())}`); } catch (e) { if (!stale(seq)) showError(results, e); return; }
    if (stale(seq)) return;
    const people = data.accounts || [];
    const loose = data.unlinked || [];
    if (!people.length && !loose.length) { fill(results, h('div', { class: 'empty' }, search.value ? 'No one matches that search.' : 'No people yet. Add people on a client’s People tab.')); return; }
    const active = people.filter((p) => p.account && p.account.hasPassword && p.account.status === 'active').length;
    const waiting = people.filter((p) => p.eligible && !(p.account && p.account.hasPassword)).length;
    fill(results,
      h('p', { class: 'muted', style: 'margin:0 0 10px' }, `${people.length} people · ${active} signed up · ${waiting} eligible but not set up${people.length === 500 ? ' · showing the first 500 — search to narrow' : ''}`),
      h('div', { class: 'card', style: 'padding:6px 8px' }, h('div', { class: 'table-wrap' }, h('table', { class: 'data stackable' }, [
        h('thead', {}, h('tr', {}, ['Person', 'Clients', 'Account', ''].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, people.map((p) => h('tr', {}, [
          h('td', { class: 'primary-cell' }, [h('div', {}, p.fullName || p.email), p.fullName ? h('div', { class: 'muted', style: 'overflow-wrap:anywhere' }, p.email) : null]),
          h('td', { 'data-label': 'Clients' }, h('div', { class: 'chips' }, p.companies.map((co) => h('a', { class: `chip-link${co.active ? '' : ' off'}`, href: `#/clients/${co.id}/people`, title: co.active ? 'Active' : 'Not active' }, co.name)))),
          h('td', { 'data-label': 'Account' }, [accountBadge(p), h('div', { class: 'muted' }, signInBlock(p) || accountLine(p))]),
          h('td', { class: 'row-actions' }, h('div', { class: 'btn-row' }, [
            ...linkButtons(p, null),
            !p.eligible && p.active !== false && p.companies[0] ? activateButton(p.companies[0], load) : null,
            can('edit') ? h('button', { class: 'btn btn-link', type: 'button', onclick: () => linkToClient(p, companies) }, 'Link to client') : null,
            can('manageClients') && p.account && p.account.hasPassword ? h('button', {
              class: 'btn btn-link', type: 'button',
              onclick: async () => {
                const off = p.account.status === 'active';
                if (!confirm(off ? `Switch off ${p.email}? They’ll be signed out everywhere.` : `Switch ${p.email} back on?`)) return;
                try { await api('/api/accounts?action=status', { method: 'POST', body: { contactId: p.contactId, status: off ? 'disabled' : 'active' } }); toast(off ? 'Switched off.' : 'Switched back on.'); load(); }
                catch (err) { fail(err); }
              }
            }, p.account.status === 'active' ? 'Switch off' : 'Switch on') : null
          ]))
        ])))
      ]))),
      loose.length ? h('details', { class: 'card', style: 'margin-top:16px', 'data-tour': 'portal-unlinked' }, [
        h('summary', { style: 'cursor:pointer;font-weight:700' }, `Contacts Not Linked to an Account (${loose.length})`),
        h('p', { class: 'sub', style: 'margin-top:8px' }, 'They have no portal until you link them to their account. Most need nothing: they’re contacts, not clients.'),
        h('ul', { class: 'tr-list' }, loose.map((p) => h('li', {}, [
          h('div', { class: 'tr-main' }, [h('b', {}, p.fullName || p.email), p.fullName ? h('span', { class: 'muted' }, p.email) : null]),
          h('div', { class: 'tr-acts' }, h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => linkToClient(p, companies) }, 'Link to an Account'))
        ])))
      ]) : null);
  }
}

function linkToClient(p, companies) {
  const options = companies.filter((co) => !p.companies.some((x) => x.id === co.id)).sort((a, b) => a.name.localeCompare(b.name));
  const sel = h('select', {}, [h('option', { value: '' }, 'Choose a client…'), ...options.map((co) => h('option', { value: co.id }, `${co.name}${co.active ? '' : ' (not active)'} — ${(orgOf(co.organizationId) || {}).clickupLabel || ''}`))]);
  modal({
    title: `Link ${p.fullName || p.email} to a client`,
    sub: 'They’ll see that client’s published updates. The link goes on their CRM record too.',
    body: [field('Client', sel)],
    submitLabel: 'Link',
    onSubmit: async () => {
      if (!sel.value) throw new Error('Choose a client.');
      await api('/api/accounts?action=link', { method: 'POST', body: { contactId: p.contactId, companyId: sel.value } });
      toast('Linked.');
      renderApp();
    }
  });
}

/* ---------- Access requests ---------- */

async function viewRequests(main, seq) {
  document.title = 'Requests · MKC Core';
  let data; let companies = [];
  try { [data, companies] = await Promise.all([api('/api/requests'), api('/api/companies').then((d) => d.companies || [])]); }
  catch (e) { if (!stale(seq)) showError(main, e); return; }
  if (stale(seq)) return;
  const waiting = (data.requests || []).filter((r) => r.status === 'confirmed');
  const handled = (data.requests || []).filter((r) => r.status !== 'confirmed').slice(0, 30);
  const card = (r) => h('article', { class: 'card request' }, [
    h('div', { class: 'request-head' }, [h('h2', {}, r.fullName || r.email), r.organization ? badge(r.organization, 'blue') : null, h('span', { class: 'muted' }, fmtDate(r.confirmedAt || r.createdAt))]),
    h('p', { class: 'muted', style: 'margin:0 0 6px;overflow-wrap:anywhere' }, [r.email, r.companyName ? ` · ${r.companyName}` : '']),
    r.message ? h('blockquote', {}, r.message) : null,
    h('div', { class: 'btn-row' }, [
      r.status === 'confirmed' ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => approve(r) }, 'Approve…') : badge(r.status, r.status === 'approved' ? 'published' : 'archived'),
      r.status === 'confirmed' ? h('button', {
        class: 'btn btn-secondary btn-sm', type: 'button',
        onclick: async () => {
          if (!confirm(`Dismiss the request from ${r.email}?`)) return;
          try { await api(`/api/requests?action=dismiss&id=${r.id}`, { method: 'POST', body: {} }); toast('Dismissed.'); renderApp(); } catch (err) { fail(err); }
        }
      }, 'Dismiss') : null,
      r.contactRecord && rank() >= RANK.manager && partOn('crm') ? h('a', { class: 'btn btn-link', href: `#/contacts/${encodeURIComponent(r.contactRecord)}` }, 'Open Contact') : null
    ])
  ]);
  function approve(r) {
    const pool = companies.filter((co) => co.active && (!r.organizationId || co.organizationId === r.organizationId));
    const sel = h('select', {}, [h('option', { value: '' }, 'Choose their client…'), ...pool.sort((a, b) => a.name.localeCompare(b.name)).map((co) => h('option', { value: co.id }, co.name))]);
    modal({
      title: `Approve ${r.fullName || r.email}`,
      sub: 'They’re linked to the client you choose and emailed a setup link.',
      body: [field('Client', sel, pool.length ? null : 'No active clients in this organization. Open the account and make it Active first.')],
      submitLabel: 'Approve and email link',
      onSubmit: async () => {
        if (!sel.value) throw new Error('Choose a client.');
        await api(`/api/requests?action=approve&id=${r.id}`, { method: 'POST', body: { companyId: sel.value } });
        toast(`Approved. Setup link emailed to ${r.email}.`);
        renderApp();
      }
    });
  }
  fill(main,
    pageHead('Access requests', 'People who asked for a portal from a sign-in page and confirmed their email. Each one has a contact record with a note.'),
    waiting.length ? h('div', { class: 'stack' }, waiting.map(card)) : h('div', { class: 'empty' }, 'No requests waiting.'),
    handled.length ? h('details', { class: 'card', style: 'margin-top:16px' }, [h('summary', { style: 'cursor:pointer;font-weight:700' }, `Handled (${handled.length})`), h('div', { class: 'stack', style: 'margin-top:12px' }, handled.map(card))]) : null);
}

/* ---------- Organizations ---------- */

/** My Organizations: the organizations this person works in, to look at and to share their
 *  sign-in pages. Nothing is changed here; super admins edit them in the Admin Console (MK, Dec 15). */
async function viewOrgs(main, seq) {
  document.title = 'My Organizations · MKC Core';
  try { await loadOrgs(); } catch (e) { if (!stale(seq)) showError(main, e); return; }
  if (stale(seq)) return;
  const mine = ORGS.list.filter((o) => o.mine !== false && o.active !== false);
  fill(main,
    pageHead('My Organizations', 'The organizations you work in. Each has its own branded sign-in page: share its link with clients.',
      isSuper() ? [h('a', { class: 'btn btn-secondary', href: '#/admin/orgs' }, 'Edit in the Admin Console')] : []),
    mine.length ? h('div', { class: 'stack' }, mine.map((o) => orgCard(o, false)))
      : h('div', { class: 'empty' }, 'You aren’t assigned to a client yet, so no organization shows here. A manager assigns you to clients.'));
}

/** Admin Console → Organizations: every organization and its branches, to add and edit. */
async function settingsOrgs(body, seq) {
  try { await loadOrgs(); } catch (e) { if (!stale(seq)) showError(body, e); return; }
  if (stale(seq)) return;
  fill(body,
    h('div', { class: 'org-admin-head' }, [
      h('p', { class: 'sub' }, 'Every organization and its branches: names, sign-in pages, colours and logos. The team sees their own, view-only, under My Organizations.'),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => editOrg(null) }, '+ Add organization')
    ]),
    h('div', { class: 'stack' }, ORGS.list.map((o) => orgCard(o, true))));
}

/** One organization's card. manage: with its Edit and Add buttons (the Admin Console). */
function orgCard(o, manage) {
  const b = o.branding || {};
  return h('section', { class: 'card org-card' }, [
    h('div', { class: 'org-top' }, [
      b.logo ? h('img', { class: 'org-logo', src: frontrowAsset(b.logo), alt: '' }) : h('span', { class: 'org-mono', style: `background:${b.ink || '#15161D'}` }, (o.clickupLabel || o.name).slice(0, 3)),
      h('div', { class: 'org-titles' }, [h('h2', {}, o.name), h('div', { class: 'muted' }, `${o.activeCompanies} active of ${o.companies} clients${manage ? ` · Branch: ${o.clickupLabel || '—'}` : ''}${o.active ? '' : ' · switched off'}`)]),
      manage ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => editOrg(o) }, 'Edit') : null
    ]),
    h('div', { class: 'org-link' }, [
      h('span', { class: 'label' }, 'Client sign-in page'),
      h('a', { href: o.portalUrl, target: '_blank', rel: 'noopener noreferrer' }, o.portalUrl.replace(/^https:\/\//, '')),
      copyButton(o.portalUrl, 'Copy link')
    ]),
    manage ? h('div', { class: 'swatches', 'aria-label': 'Colours' }, ['ink', 'accent', 'highlight'].map((k) => b[k] ? h('span', { class: 'swatch', title: `${k} ${b[k]}` }, [h('i', { style: `background:${b[k]}` }), k]) : null)) : null,
    h('h3', { class: 'branches-title' }, ['Branches ', h('span', { class: 'muted' }, `(${(manage ? o.branches : o.branches.filter((br) => br.active)).length})`)]),
    o.branches.length ? h('ul', { class: 'branch-list' }, (manage ? o.branches : o.branches.filter((br) => br.active)).map((br) => h('li', { class: br.active ? '' : 'off' }, [
      br.logo ? h('span', { class: `btile btile-${br.tile}` }, h('img', { src: frontrowAsset(br.logo), alt: '' })) : h('span', { class: 'btile btile-text' }, br.name.slice(0, 2)),
      h('span', { class: 'branch-name' }, [br.name, manage ? h('span', { class: 'muted' }, br.clickupValue ? ` · Sub-Branch: ${br.clickupValue}` : ' · no Sub-Branch set') : null]),
      manage ? h('button', { class: 'btn btn-link', type: 'button', onclick: () => editBranch(o, br) }, 'Edit') : null
    ]))) : h('p', { class: 'muted' }, 'No branches.'),
    manage ? h('button', { class: 'btn btn-link', type: 'button', onclick: () => editBranch(o, null) }, '+ Add branch') : null
  ]);
}

// Organization images live in the client app; show them from there.
function frontrowAsset(path) {
  if (/^https:\/\//.test(path)) return path;
  return `${(state.me && state.me.frontrowUrl) || ''}${path}`;
}

function editOrg(o) {
  const b = (o && o.branding) || {};
  const input = (v, attrs = {}) => { const el = h('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', ...attrs }); el.value = v || ''; return el; };
  const name = input(o && o.name, { maxlength: 120 });
  const slug = input('', { maxlength: 31, placeholder: 'e.g. jtg' });
  const label = input('', { maxlength: 60, placeholder: 'e.g. JTG' });
  const domain = input(o && o.customDomain, { placeholder: 'portal.example.com' });
  const ink = input(b.ink, { placeholder: '#16185A', maxlength: 7 });
  const accent = input(b.accent, { placeholder: '#2E3192', maxlength: 7 });
  const hi = input(b.highlight, { placeholder: '#00AEEF', maxlength: 7 });
  const logo = input(b.logo, { placeholder: '/assets/orgs/… or https://…' });
  const logoDark = input(b.logo_on_dark, { placeholder: '/assets/orgs/… or https://…' });
  const home = input(b.home_url, { placeholder: 'https://…' });
  const tagline = input(b.tagline, { maxlength: 120 });
  const active = h('input', { type: 'checkbox', id: 'org-active' }); active.checked = !o || o.active;
  modal({
    title: o ? `Edit ${o.name}` : 'Add organization',
    sub: o ? 'Changes show on its sign-in page straight away.' : 'Its sign-in page will be at /<link name>.',
    body: [
      field('Name', name),
      o ? null : h('div', { class: 'row' }, [field('Link name', slug, 'Lower-case letters, numbers, dashes.'), field('Branch label on accounts', label, 'Accounts with this Branch label belong here.')]),
      field('Own domain', domain, 'Only once its DNS points at Frontrow. Setup links will use it.', '(optional)'),
      h('div', { class: 'row3' }, [field('Dark colour', ink), field('Button colour', accent), field('Highlight', hi)]),
      field('Logo (on white)', logo, null, '(optional)'),
      field('Logo (on dark)', logoDark, 'Used in emails.', '(optional)'),
      field('Main website', home, 'A small link back to it on the sign-in page.', '(optional)'),
      field('Tagline', tagline, null, '(optional)'),
      o ? h('label', { for: 'org-active', class: 'check' }, [active, ' Active — its sign-in page works']) : null
    ],
    submitLabel: o ? 'Save' : 'Add organization',
    onSubmit: async () => {
      const branding = { ink: ink.value.trim(), accent: accent.value.trim(), highlight: hi.value.trim(), logo: logo.value.trim(), logo_on_dark: logoDark.value.trim(), home_url: home.value.trim(), tagline: tagline.value.trim(), font: b.font || 'default', icon: b.icon };
      if (o) await api(`/api/orgs?id=${o.id}`, { method: 'PATCH', body: { name: name.value, customDomain: domain.value, branding, active: active.checked } });
      else await api('/api/orgs', { method: 'POST', body: { name: name.value, slug: slug.value, clickupLabel: label.value, branding } });
      toast('Saved.');
      renderApp();
    }
  });
}

function editBranch(o, br) {
  const name = h('input', { type: 'text', maxlength: 120 }); name.value = br ? br.name : '';
  const value = h('input', { type: 'text', maxlength: 60, spellcheck: 'false', placeholder: 'e.g. F5' }); value.value = br ? br.clickupValue || '' : '';
  const logo = h('input', { type: 'text', spellcheck: 'false', placeholder: '/assets/brands/… or https://…' }); logo.value = br ? br.logo || '' : '';
  const tile = h('select', {}, [['light', 'White tile'], ['dark', 'Dark tile'], ['tint', 'Tinted tile']].map(([v, l]) => h('option', { value: v }, l))); tile.value = br ? br.tile : 'light';
  const active = h('input', { type: 'checkbox', id: 'br-active' }); active.checked = !br || br.active;
  modal({
    title: br ? `Edit ${br.name}` : `Add a branch to ${o.name}`,
    body: [field('Name', name), field('Sub-Branch on accounts', value, 'Accounts with this Sub-Branch belong to this branch.'), h('div', { class: 'row' }, [field('Logo', logo, null, '(optional)'), field('Tile', tile)]),
      br ? h('label', { for: 'br-active', class: 'check' }, [active, ' Show on the sign-in page']) : null],
    submitLabel: br ? 'Save' : 'Add branch',
    onSubmit: async () => {
      const payload = { name: name.value, clickupValue: value.value, logo: logo.value, tile: tile.value };
      if (br) await api(`/api/orgs?branchId=${br.id}`, { method: 'PATCH', body: { ...payload, active: active.checked } });
      else await api('/api/orgs?branch=1', { method: 'POST', body: { ...payload, organizationId: o.id } });
      toast('Saved.');
      renderApp();
    }
  });
}

/* ---------- Add to Frontrow (from the CRM) ---------- */

async function viewAdd(main, seq, clickupId) {
  document.title = 'Add to Frontrow · MKC Core';
  fill(main, pageHead('Add to Frontrow', 'Bringing this record in…'), h('div', { class: 'loading' }, 'One moment…'));
  let r;
  try { r = await api('/api/sync', { method: 'POST', body: { clickupId } }); }
  catch (e) { if (!stale(seq)) { fill(main, pageHead('Add to Frontrow'), h('div', { class: 'err-box', role: 'alert' }, e.message)); } return; }
  if (stale(seq)) return;
  await loadOrgs().catch(() => null);
  const people = r.contacts || [];
  const skipped = r.skipped || {};
  fill(main,
    pageHead('Add to Frontrow', r.kind === 'account' ? 'This account and its contacts are now in Frontrow.' : 'This contact is now in Frontrow.'),
    people.length ? h('div', { class: 'stack' }, people.map((p) => h('section', { class: 'card' }, [
      h('div', { class: 'request-head' }, [h('h2', {}, p.fullName || p.email), accountBadge(p)]),
      h('p', { class: 'muted', style: 'margin:0 0 10px;overflow-wrap:anywhere' }, p.email),
      p.companies.length ? h('div', { class: 'chips', style: 'margin-bottom:12px' }, p.companies.map((co) => h('a', { class: `chip-link${co.active ? '' : ' off'}`, href: `#/clients/${co.id}/people` }, `${co.name}${co.active ? '' : ` (${co.clickupStatus || 'not active'})`}`))) : null,
      p.eligible
        ? h('div', { class: 'btn-row' }, linkButtons(p, null))
        : h('div', { class: 'note warn' }, p.companies.length
          ? `They can’t sign in yet: ${p.companies[0].name} is ${statusWord(p.companies[0].clickupStatus)}. Open it and make it Active.`
          : 'They can’t sign in yet: link them to their account first, under Portal Users.')
    ]))) : h('div', { class: 'empty' }, r.kind === 'account' ? 'This account has no linked contacts with an email.' : 'This contact has no email. Add one on their record, then try again.'),
    (skipped.contactsWithoutEmail || []).length ? h('div', { class: 'note warn', style: 'margin-top:14px' }, `No email, so not added: ${skipped.contactsWithoutEmail.join(', ')}. Add one on their record.`) : null,
    (skipped.accountsWithoutOrganization || []).length ? h('div', { class: 'note warn', style: 'margin-top:14px' }, `These accounts have no Branch (JTG, MCO, UNY, MKC SA), so they weren’t added: ${skipped.accountsWithoutOrganization.join(', ')}.`) : null);
}

/* ---------- Composer ---------- */

async function viewComposer(main, seq, { companyId, updateId }) {
  let doc;
  let detail;
  let activity = { reads: [], thread: [], taskDoneBy: null };
  try {
    if (updateId) {
      const got = await api(`/api/updates?id=${encodeURIComponent(updateId)}`);
      doc = got.update;
      activity = { reads: got.reads || [], thread: got.thread || [], taskDoneBy: got.taskDoneBy || null };
      companyId = doc.companyId;
    } else {
      doc = { id: null, status: 'draft', type: 'update', title: '', summary: '', notes: '', bodyHtml: '', updatedAt: null };
    }
    detail = await api(`/api/companies?id=${encodeURIComponent(companyId)}`);
  } catch (e) { if (!stale(seq)) showError(main, e); return; }
  if (stale(seq)) return;
  const company = detail.company;
  const readOnly = !can('edit') || doc.status === 'archived';
  document.title = `${doc.id ? (doc.title || 'Untitled') : 'New update'} · ${company.name}`;

  // ----- inputs -----
  const type = h('select', { disabled: readOnly }, Object.entries(TYPE_LABELS).map(([v, l]) => h('option', { value: v }, l)));
  type.value = doc.type;
  const title = h('input', { type: 'text', maxlength: 200, value: doc.title, disabled: readOnly, placeholder: 'e.g. October results: leads up 32%' });
  const summary = h('textarea', { maxlength: 1000, rows: 2, value: doc.summary, disabled: readOnly, style: 'min-height:64px', placeholder: 'One or two sentences shown above the page in the client’s list.' });
  const notes = h('textarea', { class: 'notes', maxlength: 20000, value: doc.notes, disabled: readOnly, placeholder: 'Paste call notes, numbers, dates, links — anything the client needs to know. Rough is fine.' });
  const notesCount = h('div', { class: 'count', 'aria-live': 'off' });
  const bodyHtml = h('textarea', { class: 'code', value: doc.bodyHtml, disabled: readOnly, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', placeholder: '<!doctype html>\n<html>…the page from Gemini, Claude or ChatGPT…</html>' });
  const bodyCount = h('div', { class: 'count' });

  let format = TYPE_FORMAT[doc.type] || 'update';
  let formatChosen = false;

  function updateCounts() {
    notesCount.textContent = `${notes.value.length.toLocaleString('en-US')} / 20,000`;
    notesCount.classList.toggle('over', notes.value.length > 20000);
    const kb = new Blob([bodyHtml.value]).size / 1024;
    bodyCount.textContent = bodyHtml.value ? `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB` : '';
  }

  // ----- prompt helpers -----
  const promptCtx = () => ({
    company: { name: company.name, orgName: company.organization ? company.organization.name : '', accent: company.accent, orgAccent: company.orgAccent },
    title: title.value,
    notes: notes.value,
    sender: state.me.fullName && !state.me.fullName.includes('@') ? state.me.fullName : '',
    date: new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
    visuals: draftOpts.visuals,
    depth: draftOpts.depth,
    requests: requests.value
  });
  const promptPre = h('pre', {});
  const refreshPeek = () => { promptPre.textContent = buildPrompt(format, promptCtx()); };

  const formatCards = h('div', { class: 'format-cards', role: 'group', 'aria-label': 'Page format' }, FORMATS.map((f) => h('button', {
    type: 'button', class: 'format-card', 'aria-pressed': f.id === format ? 'true' : 'false', 'data-format': f.id,
    onclick: () => { format = f.id; formatChosen = true; syncFormatCards(); refreshPeek(); }
  }, [h('strong', {}, f.label), h('span', {}, FORMAT_SHORT[f.id] || f.blurb)])));
  function syncFormatCards() {
    formatCards.querySelectorAll('.format-card').forEach((b) => b.setAttribute('aria-pressed', b.dataset.format === format ? 'true' : 'false'));
  }

  // ----- draft options: visuals, detail, extra requests, Gemini model -----
  // Remembered per browser; extra requests are for this page only.
  const OPT_KEY = 'frm_draft_options';
  const draftOpts = (() => {
    try { return { ...DEFAULT_OPTIONS, ...JSON.parse(localStorage.getItem(OPT_KEY) || '{}') }; } catch { return { ...DEFAULT_OPTIONS }; }
  })();
  const saveOpts = () => { try { localStorage.setItem(OPT_KEY, JSON.stringify({ visuals: draftOpts.visuals, depth: draftOpts.depth })); } catch { /* private mode */ } };
  const optGroup = (name, list, key) => {
    const row = h('div', { class: 'seg-opts', role: 'radiogroup', 'aria-label': name }, list.map((o) => h('button', {
      type: 'button', class: 'seg-opt', role: 'radio', 'aria-checked': draftOpts[key] === o.id ? 'true' : 'false', 'data-v': o.id, title: o.blurb,
      onclick: () => {
        draftOpts[key] = o.id; saveOpts();
        row.querySelectorAll('.seg-opt').forEach((b) => b.setAttribute('aria-checked', b.dataset.v === o.id ? 'true' : 'false'));
        if (peek.open) refreshPeek();
      }
    }, o.label)));
    return h('div', { class: 'opt-group' }, [h('span', { class: 'opt-label' }, name), row]);
  };
  const requests = h('textarea', { rows: 3, maxlength: MAX_REQUESTS, disabled: readOnly, placeholder: 'Optional. For example: “Add a table comparing the three packages”, or “Keep it upbeat, this is a big win.”' });
  requests.addEventListener('input', () => { if (peek.open) refreshPeek(); });
  const draftOptions = h('div', { class: 'draft-options' }, [
    optGroup('Visuals', VISUALS, 'visuals'),
    optGroup('Detail', DEPTHS, 'depth'),
    h('details', { class: 'requests-box' }, [h('summary', {}, 'Extra requests for this page'), requests])
  ]);

  const copyBtn = h('button', {
    class: 'btn btn-primary', type: 'button',
    onclick: async () => {
      if (!notes.value.trim() && !confirm('Your notes are empty, so the prompt will only have a placeholder. Copy it anyway?')) return;
      const ok = await copyText(buildPrompt(format, promptCtx()));
      if (ok) {
        copyBtn.textContent = 'Copied ✓';
        setTimeout(() => { copyBtn.textContent = 'Copy prompt'; }, 2500);
        toast('Prompt copied. Paste it into Gemini, Claude or ChatGPT, then paste the page it writes into Page HTML.');
      } else {
        peek.open = true;
        toast('Your browser blocked copying. Select the prompt under “See the full prompt” and copy it by hand.', 'err', 7000);
      }
    }
  }, 'Copy prompt');

  // ----- Gemini writing help (short pieces only; pages come from Copy prompt) -----
  const gem = state.me.gemini || { available: false };
  const canWrite = can('assist') && gem.available && !readOnly;
  async function writeHelp(task, extra, btn) {
    const label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Writing…'; }
    try {
      return await api('/api/assist', { method: 'POST', body: {
        task, companyId: company.id, type: type.value, title: title.value, summary: summary.value, notes: notes.value, ...extra
      } });
    } catch (err) {
      if (err.data && err.data.paused) state.me.gemini = { ...gem, available: false };
      fail(err);
      return null;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  }
  const titleIdeas = h('div', { class: 'ideas', role: 'group', 'aria-label': 'Suggested titles' });
  const suggestBtn = h('button', { class: 'btn btn-link btn-sm gem-link', type: 'button', hidden: !canWrite, onclick: async (e) => {
    if (!notes.value.trim() && !title.value.trim()) { toast('Add some notes first: Gemini suggests a title from them.', 'err'); notes.focus(); return; }
    const d = await writeHelp('title', {}, e.currentTarget);
    if (!d) return;
    fill(titleIdeas, (d.options || []).map((t) => h('button', { class: 'idea', type: 'button', onclick: () => { title.value = t; markDirty(); fill(titleIdeas); title.focus(); } }, t)));
  } }, '✦ Suggest');
  const summaryBtn = h('button', { class: 'btn btn-link btn-sm gem-link', type: 'button', hidden: !canWrite, onclick: async (e) => {
    if (!notes.value.trim() && !title.value.trim()) { toast('Add some notes first: Gemini writes the summary from them.', 'err'); notes.focus(); return; }
    if (summary.value.trim() && !confirm('Replace the current summary?')) return;
    const d = await writeHelp('summary', {}, e.currentTarget);
    if (d && d.text) { summary.value = d.text; markDirty(); }
  } }, '✦ Write it');

  // ----- Pull From the CRM: recent activity and tasks into the notes -----
  function pullFromCrm() {
    let closeModal = null;
    const days = h('select', { 'aria-label': 'Period' }, [[7, 'Last 7 days'], [30, 'Last 30 days'], [60, 'Last 60 days'], [90, 'Last 90 days']].map(([v, l]) => h('option', { value: v }, l)));
    days.value = type.value === 'report' ? '30' : '30';
    const box = h('div', { class: 'pull-box' }, h('p', { class: 'muted' }, 'Loading…'));
    let found = null;
    const load = async () => {
      fill(box, h('p', { class: 'muted' }, 'Reading the CRM…'));
      try {
        found = await api(`/api/activity?companyId=${company.id}&days=${days.value}`);
        if (!found.notes) { fill(box, h('p', { class: 'muted' }, found.message || 'Nothing was logged in the CRM in this period.')); return; }
        fill(box, [
          h('p', { class: 'hint' }, `${found.done.length} task${found.done.length === 1 ? '' : 's'} done, ${found.activity.length} conversation${found.activity.length === 1 ? '' : 's'} and note${found.activity.length === 1 ? '' : 's'}, ${found.open.length} coming up.${(found.errors || []).length ? ` ${found.errors.join(' ')}` : ''}`),
          h('pre', { class: 'pull-preview' }, found.notes)
        ]);
      } catch (err) { fill(box, h('p', { class: 'form-err' }, err.message)); }
    };
    days.addEventListener('change', load);
    const add = (text) => { notes.value = notes.value.trim() ? `${notes.value.trim()}\n\n${text}` : text; markDirty(); updateCounts(); };
    const tidyBtn = canWrite ? h('button', { class: 'btn btn-gem btn-sm', type: 'button', onclick: async (e) => {
      if (!found || !found.notes) return;
      const d = await writeHelp('notes', { activity: found.notes }, e.currentTarget);
      if (d && d.text) { add(d.text); toast('Tidied notes added. Check them before you copy the prompt.'); if (closeModal) closeModal(); }
    } }, '✦ Tidy with Gemini, then add') : null;
    closeModal = modal({
      title: 'Pull From the CRM',
      sub: `Calls, texts, emails and notes on ${company.name}’s records, and its CRM tasks. Nothing changes there.`,
      body: [field('Period', days), box, tidyBtn ? h('div', { style: 'margin-top:10px' }, tidyBtn) : null],
      submitLabel: 'Add to notes',
      onSubmit: async () => {
        if (!found || !found.notes) throw new Error('There’s nothing to add for this period.');
        add(found.notes);
        toast('Added to your notes.');
      }
    });
    load();
  }
  const pullBtn = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', hidden: readOnly || !company.clickupAccountId || !partOn('crm'), onclick: pullFromCrm }, 'Pull From the CRM');

  const peek = h('details', { class: 'prompt-peek', ontoggle: () => { if (peek.open) refreshPeek(); } }, [h('summary', {}, 'See the full prompt'), promptPre]);

  // ----- preview -----
  let previewMode = 'phone';
  // Same sandbox as the server's CSP: no scripts or forms; links may open a new tab.
  const frame = h('iframe', { class: 'preview-frame phone', title: 'Client page preview', sandbox: 'allow-popups allow-popups-to-escape-sandbox', referrerpolicy: 'no-referrer', loading: 'lazy' });
  const previewEmpty = h('div', { class: 'preview-empty' }, 'Save to see the page exactly as the client will.');
  const previewBox = h('div', {});
  function refreshPreview() {
    if (!doc.id) { fill(previewBox, previewEmpty); return; }
    frame.src = `/api/view?id=${doc.id}&v=${Date.now()}`;
    if (!frame.isConnected) fill(previewBox, frame);
  }
  const modeSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Preview width' }, [['phone', 'Phone'], ['full', 'Full width']].map(([id, label]) => h('button', {
    type: 'button', 'aria-pressed': id === previewMode ? 'true' : 'false',
    onclick: (e) => {
      previewMode = id;
      frame.classList.toggle('phone', id === 'phone');
      e.currentTarget.parentNode.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b === e.currentTarget ? 'true' : 'false'));
    }
  }, label)));

  // ----- status + actions -----
  const statusText = h('span', {});
  const statusBadge = h('span', {});
  const saveBtn = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => save() });
  const needsReview = company.requiresReview && !can('manageClients');
  const publishBtn = h('button', { class: 'btn btn-go', type: 'button', onclick: () => publish(needsReview ? 'submit' : 'publish') }, needsReview ? 'Submit for review…' : 'Publish…');
  const approveBtn = h('button', { class: 'btn btn-go', type: 'button', onclick: () => publish('approve') }, 'Approve and publish…');
  const sendBackBtn = h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => sendBack() }, 'Send back…');
  const withdrawBtn = h('button', { class: 'btn btn-link', type: 'button', onclick: () => doTransition('withdraw') }, 'Withdraw from review');
  const unpublishBtn = h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => doTransition('unpublish') }, 'Unpublish');
  const archiveBtn = h('button', { class: 'btn btn-link', type: 'button', onclick: () => doTransition('archive') }, 'Archive');
  const restoreBtn = h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => doTransition('restore') }, 'Restore as draft');

  function renderStatus() {
    fill(statusBadge, badge(doc.id ? (STATUS_WORDS[doc.status] || doc.status) : 'new draft', doc.id ? doc.status : 'draft'));
    if (state.dirty) statusText.textContent = doc.status === 'published' ? 'Unsaved — this update is live, saving changes what the client sees' : 'Unsaved changes';
    else if (doc.updatedAt) statusText.textContent = `Saved ${fmtDate(doc.updatedAt)}`;
    else statusText.textContent = '';
    saveBtn.textContent = doc.status === 'published' ? 'Save live changes' : 'Save draft';
    saveBtn.hidden = readOnly;
    publishBtn.hidden = readOnly || !can(needsReview ? 'edit' : 'publish') || doc.status !== 'draft';
    approveBtn.hidden = readOnly || !can('manageClients') || doc.status !== 'in_review';
    sendBackBtn.hidden = approveBtn.hidden;
    withdrawBtn.hidden = readOnly || doc.status !== 'in_review' || can('manageClients');
    unpublishBtn.hidden = !can('publish') || doc.status !== 'published';
    archiveBtn.hidden = !can('publish') || !doc.id || doc.status === 'archived';
    restoreBtn.hidden = !can('edit') || doc.status !== 'archived';
  }

  function markDirty() { if (!state.dirty) { state.dirty = true; renderStatus(); } }

  let saving = false;
  async function save({ quiet = false } = {}) {
    if (saving) return false;
    if (!title.value.trim()) { toast('Add a title before saving.', 'err'); title.focus(); return false; }
    saving = true;
    saveBtn.disabled = true;
    const body = { type: type.value, title: title.value, summary: summary.value, notes: notes.value, bodyHtml: bodyHtml.value };
    try {
      if (!doc.id) {
        doc = (await api('/api/updates', { method: 'POST', body: { companyId: company.id, ...body } })).update;
        replaceRoute(`#/edit/${doc.id}`);
      } else {
        doc = (await api(`/api/updates?id=${doc.id}`, { method: 'PATCH', body: { ...body, expectedUpdatedAt: doc.updatedAt } })).update;
      }
      // The server sanitises the page; show what was actually stored.
      if (doc.bodyHtml !== undefined && doc.bodyHtml !== bodyHtml.value) {
        bodyHtml.value = doc.bodyHtml;
        if (!quiet) toast('Saved. Scripts, forms or embeds were removed from the page — they can’t run in the portal.', 'ok', 7000);
      } else if (!quiet) toast(doc.status === 'published' ? 'Saved — the client now sees this version.' : 'Draft saved.');
      state.dirty = false;
      document.title = `${doc.title || 'Untitled'} · ${company.name}`;
      renderStatus();
      updateCounts();
      refreshPreview();
      announce('Saved');
      return true;
    } catch (err) {
      fail(err);
      return false;
    } finally {
      saving = false;
      saveBtn.disabled = false;
    }
  }

  async function doTransition(action) {
    const confirmText = {
      unpublish: `Take “${doc.title}” off ${company.name}’s portal? It goes back to draft.`,
      archive: doc.status === 'published' ? `Archive “${doc.title}”? It will disappear from ${company.name}’s portal.` : `Archive “${doc.title}”?`
    }[action];
    if (confirmText && !confirm(confirmText)) return;
    if (state.dirty && action !== 'restore' && !(await save({ quiet: true }))) return;
    try {
      doc = { ...doc, ...(await api(`/api/updates?id=${doc.id}&action=${action}`, { method: 'POST' })).update };
      toast({ unpublish: 'Unpublished — back to draft.', archive: 'Archived.', restore: 'Restored as a draft.', withdraw: 'Withdrawn: back to draft.' }[action]);
      state.dirty = false;
      renderApp();
    } catch (err) { fail(err); }
  }

  // Publish, submit for review, or approve: one dialog. Publishing can email
  // the client's people (those who chose every update), with a short note.
  async function publish(action) {
    if (state.dirty || !doc.id) { if (!(await save({ quiet: true }))) return; }
    let people = [];
    try { people = (await api(`/api/contacts?companyId=${company.id}`)).contacts || []; } catch { people = []; }
    const active = people.filter((p) => p.active !== false);
    const n = active.filter((p) => p.account && p.account.status === 'active').length;
    const emailed = active.filter((p) => (p.emailMode || 'each') === 'each' && !/\.invalid$/i.test(p.email || '')).length;
    const others = active.length - emailed;
    // Clients who turned on notifications in their portal hear on their phone or computer too.
    const pushed = active.filter((p) => p.pushOn).length;
    const notify = h('input', { type: 'checkbox', checked: (state.me.defaults || {}).notifyOnPublish !== false && emailed + pushed > 0, disabled: !(emailed + pushed) });
    const message = h('textarea', { rows: 4, maxlength: 1500, value: doc.clientMessage || '', placeholder: 'Optional. A short personal note at the top of the email.' });
    const msgBtn = canWrite ? h('button', { class: 'btn btn-link btn-sm gem-link', type: 'button', onclick: async (e) => {
      if (message.value.trim() && !confirm('Replace your note?')) return;
      const d = await writeHelp('message', {}, e.currentTarget);
      if (d && d.text) message.value = d.text;
    } }, '✦ Write it with Gemini') : null;
    const submit = action === 'submit';
    modal({
      title: submit ? `Submit “${doc.title}” for review?` : action === 'approve' ? `Approve and publish to ${company.name}?` : `Publish to ${company.name}?`,
      sub: submit
        ? `Updates for ${company.name} need a manager’s approval. Managers get an email; you’ll get one when it’s approved or sent back.`
        : !company.active
          ? `${company.name} isn’t active, so nobody can sign in to see this until it is.`
          : `${n ? `${n} ${n === 1 ? 'person has' : 'people have'} portal access and will see “${doc.title}” straight away.` : `Nobody at ${company.name} has signed in yet; they’ll see this when they do.`}`,
      body: [
        h('label', { class: 'check-row' }, [notify, emailed
          ? ` ${submit ? 'When it’s approved, email' : 'Email'} ${emailed === 1 ? 'the 1 person' : `the ${emailed} people`} at ${company.name} who get an email for each update.${others ? ` ${others === 1 ? '1 other' : `${others} others`} chose a weekly summary or no emails.` : ''}${pushed ? ` ${pushed} also ${pushed === 1 ? 'gets' : 'get'} a notification on their phone or computer.` : ''}`
          : pushed ? ` ${submit ? 'When it’s approved, send' : 'Send'} a notification to the ${pushed === 1 ? '1 person' : `${pushed} people`} at ${company.name} with notifications on. Nobody there gets an email for each update.`
          : ` Nobody at ${company.name} gets an email for each update${others ? ' (they chose a weekly summary or no emails)' : ''}.`]),
        field('Note for the email', message, null, '(optional)'),
        msgBtn ? h('div', { class: 'help-row' }, msgBtn) : null,
        h('p', { style: 'margin:8px 0 0;font-size:14px;color:var(--steel)' }, 'Check the preview for any [to confirm] gaps first: that marker means the notes didn’t say.')
      ],
      submitLabel: submit ? 'Submit for review' : action === 'approve' ? 'Approve and publish' : 'Publish now',
      submitClass: 'btn-go',
      onSubmit: async () => {
        const r = await api(`/api/updates?id=${doc.id}&action=${action}`, { method: 'POST', body: { notify: notify.checked, message: message.value } });
        doc = { ...doc, ...r.update };
        doc._notifyWanted = notify.checked;
        const emailed = r.notified ? ` Emailed ${r.notified.sent} ${r.notified.sent === 1 ? 'person' : 'people'}${r.notified.pushed ? `, and ${r.notified.pushed} got a notification` : ''}.` : '';
        toast(submit ? 'Submitted for review.' : `Published to ${company.name}.${emailed}`);
        state.dirty = false;
        renderApp();
      }
    });
  }

  function sendBack() {
    const note = h('textarea', { rows: 4, maxlength: 2000, placeholder: 'What needs changing?' });
    modal({
      title: 'Send back for changes',
      sub: 'The writer gets an email with your note, and the update goes back to draft.',
      body: [field('Note', note)],
      submitLabel: 'Send back',
      onSubmit: async () => {
        doc = { ...doc, ...(await api(`/api/updates?id=${doc.id}&action=sendback`, { method: 'POST', body: { note: note.value } })).update };
        toast('Sent back with your note.');
        renderApp();
      }
    });
  }

  // ----- wire-up -----
  for (const el of [type, title, summary, notes, bodyHtml]) el.addEventListener('input', () => { markDirty(); updateCounts(); });
  type.addEventListener('change', () => {
    markDirty();
    if (!formatChosen) { format = TYPE_FORMAT[type.value] || 'update'; syncFormatCards(); }
  });
  let peekTimer;
  for (const el of [title, notes]) el.addEventListener('input', () => { clearTimeout(peekTimer); if (peek.open) peekTimer = setTimeout(refreshPeek, 300); });
  // Ctrl/Cmd+S saves.
  main.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !readOnly) { e.preventDefault(); save(); }
  });

  // ----- the client's side: who opened it, task done, conversation -----
  function clientPanel() {
    if (!doc.id || (doc.status !== 'published' && !activity.thread.length && !activity.reads.length)) return null;
    if (activity.thread.some((m) => m.unread)) {
      api('/api/replies?action=read', { method: 'POST', body: { updateId: doc.id } }).catch(() => {});
    }
    const list = h('ol', { class: 'thread' });
    const draw = () => fill(list, activity.thread.length
      ? activity.thread.map((m) => h('li', { class: `tmsg tmsg-${m.from}` }, [
        h('div', { class: 'tmsg-who' }, [h('b', {}, m.from === 'team' ? `${m.name} (team)` : m.name), h('span', {}, fmtDate(m.at)), m.unread ? badge('New', 'gem') : null]),
        h('p', {}, m.body)
      ]))
      : h('li', { class: 'muted' }, 'No messages yet. Clients can ask questions under each update in their portal.'));
    draw();
    const reply = h('textarea', { rows: 3, maxlength: 5000, placeholder: 'Reply to the client. They get it by email and in their portal.', disabled: !can('edit') || doc.status !== 'published' });
    const sendBtn = h('button', { class: 'btn btn-primary btn-sm', type: 'button', hidden: !can('edit') || doc.status !== 'published', onclick: async () => {
      if (!reply.value.trim()) { reply.focus(); return; }
      sendBtn.disabled = true;
      try {
        const r = await api('/api/replies', { method: 'POST', body: { updateId: doc.id, body: reply.value } });
        activity.thread.push({ id: r.reply.id, from: 'team', name: state.me.fullName || 'You', body: r.reply.body, at: r.reply.at });
        activity.thread.forEach((m) => { m.unread = false; });
        reply.value = ''; draw();
        toast(r.emailed ? `Reply sent and emailed to ${r.emailed}.` : 'Reply sent.');
      } catch (err) { fail(err); } finally { sendBtn.disabled = false; }
    } }, 'Send reply');
    const lastClient = [...activity.thread].reverse().find((m) => m.from === 'client');
    const draftBtn = canWrite && lastClient && doc.status === 'published' ? h('button', { class: 'btn btn-link btn-sm gem-link', type: 'button', onclick: async (e) => {
      const d = await writeHelp('reply', { thread: activity.thread.map((m) => `${m.from === 'team' ? 'Team' : 'Client'} (${m.name}): ${m.body}`).join('\n\n') }, e.currentTarget);
      if (d && d.text) { reply.value = d.text; reply.focus(); }
    } }, '✦ Draft a reply') : null;
    const seen = activity.reads.length
      ? h('ul', { class: 'seen-list' }, activity.reads.map((r) => h('li', {}, [h('b', {}, r.name), ` opened it ${r.views === 1 ? 'once' : `${r.views} times`}, last ${fmtDate(r.lastViewedAt)}`])))
      : h('p', { class: 'muted' }, doc.status === 'published' ? 'Nobody has opened it yet.' : 'Not published.');
    return h('section', { class: 'card client-panel', 'aria-labelledby': 'c-client' }, [
      h('h2', { id: 'c-client' }, 'With the client'),
      doc.notifiedCount ? h('p', { class: 'hint' }, `Emailed to ${doc.notifiedCount} ${doc.notifiedCount === 1 ? 'person' : 'people'} when published.`) : null,
      doc.type === 'task' ? h('p', {}, doc.taskDoneAt ? [badge('Done', 'published'), ` Marked done${activity.taskDoneBy ? ` by ${activity.taskDoneBy}` : ''} on ${fmtDate(doc.taskDoneAt)}.`] : [badge('To do', 'draft'), ' The client hasn’t marked this task done yet.']) : null,
      h('h3', { class: 'mini-h' }, 'Opened by'),
      seen,
      h('h3', { class: 'mini-h' }, 'Messages'),
      list,
      doc.status === 'published' && can('edit') ? h('div', { class: 'reply-box' }, [reply, h('div', { class: 'help-row' }, [draftBtn, h('span', { class: 'grow' }), sendBtn])]) : null
    ]);
  }

  const crumbs = [
    h('a', { href: '#/clients' }, 'Accounts'), h('span', { 'aria-hidden': 'true' }, '›'),
    h('a', { href: `#/clients/${company.id}` }, company.name), h('span', { 'aria-hidden': 'true' }, '›'),
    h('span', {}, doc.id ? 'Edit update' : 'New update')
  ];

  const left = h('div', { class: 'stack' }, [
    h('section', { class: 'card', 'aria-labelledby': 'c-details' }, [
      h('h2', { id: 'c-details' }, 'Details'),
      h('div', { class: 'stack', style: 'margin-top:10px' }, [
        h('div', { class: 'row-3' }, [field('Type', type), h('div', {}, [field('Title', title), h('div', { class: 'help-row' }, [suggestBtn]), titleIdeas])]),
        field('Summary', summary, null, '(optional)'),
        h('div', { class: 'help-row' }, [summaryBtn])
      ])
    ]),
    h('section', { class: 'card', 'aria-labelledby': 'c-notes' }, [
      h('div', { class: 'card-head-row' }, [h('h2', { id: 'c-notes' }, 'Your notes'), pullBtn]),
      h('p', { class: 'sub' }, 'Internal — clients never see these. They’re what the prompt turns into a page.'),
      notes, notesCount
    ]),
    readOnly ? null : h('section', { class: 'card', 'aria-labelledby': 'c-assist' }, [
      h('h2', { id: 'c-assist' }, 'Turn your notes into a page'),
      h('p', { class: 'sub' }, 'Pick a format and how the page should look. Copy prompt fills in your notes, the client, their colours and these choices.'),
      formatCards,
      draftOptions,
      h('div', { class: 'assist-actions' }, [copyBtn]),
      h('div', { class: 'paste-into' }, ['Paste into:', ...AI_LINKS.map((l) => h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer' }, `${l.label} ↗`))]),
      peek
    ]),
    h('section', { class: 'card', 'aria-labelledby': 'c-html' }, [
      h('h2', { id: 'c-html' }, 'Page HTML'),
      h('p', { class: 'sub' }, readOnly ? 'The stored page.' : 'Paste the complete page here. Scripts, forms and embeds are stripped when you save.'),
      bodyHtml, bodyCount
    ])
  ]);

  const right = h('section', { class: 'preview-col card', 'aria-labelledby': 'c-preview' }, [
    h('div', { class: 'preview-head' }, [
      h('h2', { id: 'c-preview', style: 'margin:0' }, 'Preview'),
      h('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' }, [
        modeSeg,
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => (state.dirty && !readOnly ? save() : refreshPreview()) }, state.dirty ? 'Save & refresh' : 'Refresh')
      ])
    ]),
    previewBox
  ]);

  const archivedNote = doc.status === 'archived' ? h('div', { class: 'note warn', style: 'margin-bottom:14px' }, 'This update is archived and read-only. Restore it as a draft to edit or republish.') : null;
  const reviewNote = doc.status === 'in_review'
    ? h('div', { class: 'note info', style: 'margin-bottom:14px' }, can('manageClients') ? `Waiting for your review (submitted ${fmtDate(doc.submittedAt)}). Approve it to publish, or send it back with a note.` : `Waiting for a manager’s review (submitted ${fmtDate(doc.submittedAt)}).`)
    : doc.status === 'draft' && doc.reviewNote ? h('div', { class: 'note warn', style: 'margin-bottom:14px' }, [h('strong', {}, 'Sent back: '), doc.reviewNote]) : null;
  const autoNote = doc.autoCreated && doc.status === 'draft' ? h('div', { class: 'note info', style: 'margin-bottom:14px' }, 'Started automatically with last month’s CRM activity in the notes. Check them, copy the prompt to build the page, then publish.') : null;
  const roNote = !can('edit') ? h('div', { class: 'note', style: 'margin-bottom:14px' }, 'Your role can read updates but not change them.') : null;

  fill(main, 
    pageHead(doc.id ? (doc.title || 'Untitled') : 'New update', `For ${company.name}`, [], crumbs),
    archivedNote, reviewNote, autoNote, roNote,
    h('div', { class: 'composer' }, [left, h('div', { class: 'stack composer-side' }, [right, clientPanel()])]),
    h('div', { class: 'action-bar' }, [
      h('div', { class: 'status', role: 'status' }, [statusBadge, statusText]),
      archiveBtn, restoreBtn, unpublishBtn, withdrawBtn, saveBtn, sendBackBtn, approveBtn, publishBtn
    ])
  );
  renderStatus();
  updateCounts();
  refreshPreview();
  if (!doc.id) setTimeout(() => title.focus(), 0);
}

/* ---------- Prompt library ---------- */

function viewPrompts(main, seq, focusId) {
  document.title = 'Templates & Prompts · MKC Core';
  const sender = state.me.fullName && !state.me.fullName.includes('@') ? state.me.fullName : '';
  const cards = FORMATS.map((f) => {
    const text = buildPrompt(f.id, { sender });
    const btn = h('button', {
      class: 'btn btn-primary', type: 'button',
      onclick: async () => {
        const ok = await copyText(text);
        if (ok) { btn.textContent = 'Copied ✓'; setTimeout(() => { btn.textContent = 'Copy prompt'; }, 2500); toast('Copied. Replace the [placeholders] and paste your notes at the end.'); }
        else toast('Your browser blocked copying. Select the prompt below and copy it by hand.', 'err', 7000);
      }
    }, 'Copy prompt');
    const linkBtn = h('button', {
      class: 'btn btn-secondary', type: 'button',
      onclick: async () => {
        const url = `${location.origin}${location.pathname}#/prompts/${f.id}`;
        if (await copyText(url)) toast('Link to this prompt copied.'); else toast(url, 'ok', 8000);
      }
    }, 'Copy link');
    return h('section', { class: 'card prompt-card', id: `prompt-${f.id}`, 'aria-labelledby': `ph-${f.id}`, tabindex: '-1', style: focusId === f.id ? 'box-shadow:0 0 0 3px var(--blue)' : null }, [
      h('h2', { id: `ph-${f.id}` }, f.label),
      h('p', { class: 'sub' }, f.blurb),
      h('div', { class: 'assist-actions' }, [btn, linkBtn]),
      h('div', { class: 'paste-into' }, ['Paste into:', ...AI_LINKS.map((l) => h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer' }, `${l.label} ↗`))]),
      h('pre', {}, text)
    ]);
  });
  // Templates: ready-made messages to copy or send (lib/templates.js), filled in once they load.
  const templates = h('div', { class: 'tpl-list', 'data-tour': 'templates' }, h('div', { class: 'loading' }, 'Loading…'));
  // Message templates (lib/messages.js): what the Message button on a Sales record starts from. Sales people only.
  const msgSection = h('section', { 'data-tour': 'message-templates', hidden: true });
  api('/api/messages?op=templates').then((d) => { if (!stale(seq)) { msgSection.hidden = false; fill(msgSection, ...messageTemplates(d, () => renderApp())); } }).catch(() => {});
  api('/api/templates').then((d) => { if (!stale(seq)) fill(templates, templateCards(d)); }).catch((e) => { if (!stale(seq)) fill(templates, h('p', { class: 'form-err' }, (e && e.message) || 'The templates didn’t load.')); });
  fill(main,
    pageHead('Templates & Prompts', 'Messages you send often, ready to copy or send, and the prompts that turn rough notes into a client-ready page.'),
    h('h2', { class: 'section-h' }, 'Templates'),
    templates,
    msgSection,
    h('h2', { class: 'section-h' }, ['Prompts ', h('span', { class: 'muted' }, `version ${PROMPT_VERSION}`)]),
    h('section', { class: 'card', style: 'margin-bottom:16px' }, [
      h('h2', {}, 'Fastest way: from inside an update'),
      h('ol', { class: 'steps', style: 'margin-top:8px' }, [
        h('li', {}, 'Open a client and start a new update. Paste your notes.'),
        h('li', {}, 'Pick a format and press Copy prompt — the client, their colours, your name and your notes are filled in.'),
        h('li', {}, 'Paste it into Gemini, Claude or ChatGPT and copy the HTML page it writes.'),
        h('li', {}, 'Paste that into Page HTML, save, check the preview, then publish.')
      ]),
      h('div', { class: 'note' }, 'Copying from this page gives the bare template: replace the [placeholders] and put your notes between <notes> and </notes>.')
    ]),
    h('div', { class: 'prompt-grid' }, cards)
  );
  if (focusId && formatById(focusId)) {
    const el = document.getElementById(`prompt-${focusId}`);
    if (el) setTimeout(() => { el.scrollIntoView({ block: 'start' }); el.focus({ preventScroll: true }); }, 0);
  }
}

/** Message Templates: grouped by Leads and Contacts, and Pipeline; super admins add, edit and switch them off. */
function messageTemplates(d, reload) {
  const KIND = { lead: 'Leads and Contacts', deal: 'Pipeline' };
  const edit = (t) => {
    const kind = h('select', {}, [h('option', { value: 'lead' }, KIND.lead), h('option', { value: 'deal' }, KIND.deal)]);
    kind.value = t ? t.kind : 'lead';
    const group = h('input', { type: 'text', maxlength: 60, value: t ? t.group : 'Follow-Up' });
    const label = h('input', { type: 'text', maxlength: 80, value: t ? t.label : '' });
    const body = h('textarea', { rows: 7, maxlength: 1600 }, t ? t.body : '');
    const active = h('input', { type: 'checkbox', checked: t ? t.active : true });
    modal({
      title: t ? 'Edit Message Template' : 'New Message Template',
      body: [
        field('For', kind), field('Group', group, 'Groups it in the Message list, e.g. Follow-Up, Appointments, Nurture.'), field('Name', label),
        field('Message', body, h('span', { class: 'tpl-fields' }, ['Fields: ', ...d.fields.map((f) => h('code', {}, `{{${f}}}`))])),
        h('label', { class: 'check' }, [active, ' In use'])
      ],
      submitLabel: 'Save',
      onSubmit: async () => {
        await api('/api/messages', { method: 'POST', body: { op: 'template-save', id: t ? t.id : undefined, kind: kind.value, group: group.value, label: label.value, body: body.value, active: active.checked, sort: t ? t.sort : undefined } });
        toast('Template saved.');
        reload();
      }
    });
  };
  const card = (t) => h('div', { class: 'tpl-msg' }, [
    h('h4', {}, [t.label, t.active ? null : badge('Not in use', 'off')]),
    h('p', {}, t.body),
    d.can_edit ? h('div', { class: 'tpl-actions' }, [
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => edit(t) }, 'Edit'),
      h('button', { class: 'btn btn-link', type: 'button', onclick: async () => { if (!confirm(`Delete “${t.label}”?`)) return; try { await api('/api/messages', { method: 'POST', body: { op: 'template-delete', id: t.id } }); toast('Deleted.'); reload(); } catch (e) { fail(e); } } }, 'Delete')
    ]) : null
  ]);
  const kinds = ['lead', 'deal'].map((k) => ({ k, items: d.templates.filter((t) => t.kind === k) })).filter((g) => g.items.length);
  return [
    h('div', { class: 'org-admin-head' }, [
      h('h2', { class: 'section-h', style: 'margin:0' }, 'Message Templates'),
      d.can_edit ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => edit(null) }, '+ New Template') : null
    ]),
    h('p', { class: 'sub' }, 'What the Message button on a lead, contact or deal starts from. Fields in {{ }} fill in from the record and your profile.'),
    ...kinds.map(({ k, items }) => h('details', { class: 'card msg-kind', open: k === 'lead' }, [
      h('summary', {}, [h('b', {}, KIND[k]), h('span', { class: 'muted' }, ` · ${items.length}`)]),
      ...[...new Set(items.map((t) => t.group))].map((g) => h('div', { class: 'tpl-msg-group' }, [h('div', { class: 'pick-label' }, g), h('div', { class: 'tpl-msg-list' }, items.filter((t) => t.group === g).map(card))]))
    ]))
  ];
}

/** The template cards: the message, Copy, and a box to send it to an email or a phone. */
function templateCards(d) {
  if (!d.templates.length) return h('div', { class: 'empty' }, 'Templates show for the organizations you work in. You aren’t assigned to a client yet.');
  return d.templates.map((t) => {
    const to = h('input', { type: 'text', inputmode: 'email', autocomplete: 'off', placeholder: 'Email or phone number', 'aria-label': `Send “${t.title}” to an email or phone number` });
    const name = h('input', { type: 'text', autocomplete: 'off', maxlength: 80, placeholder: 'Their first name (optional)', 'aria-label': 'Their first name (optional)' });
    const sendBtn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Send');
    const form = h('form', { class: 'tpl-send', onsubmit: async (e) => {
      e.preventDefault();
      const v = to.value.trim();
      if (!v) { to.focus(); return; }
      const digits = v.replace(/[^\d+]/g, '');
      if (!v.includes('@') && digits.replace(/\D/g, '').length >= 7 && !d.can_text) {
        // A phone number, and no Quo line for this person: the text opens in this device's own messages app.
        const text = name.value.trim() ? t.text.replace(/^Hello,/, `Hi ${name.value.trim().split(/\s+/)[0]},`) : t.text;
        location.href = `sms:${digits}?&body=${encodeURIComponent(text)}`;
        toast('Opened your messages app with the text ready. On a computer without one, copy the message instead.');
        return;
      }
      if (!d.can_send) { toast('Your role can copy this but not send it. Copy the message instead.', 'err'); return; }
      sendBtn.disabled = true;
      try {
        const r = await api('/api/templates', { method: 'POST', body: { op: 'send', template: t.id, org: t.org.id, to: v, name: name.value.trim() } });
        toast(r.channel === 'text' ? `Texted ${r.to} from your Quo line.` : `Emailed ${r.to}.`);
        to.value = ''; name.value = '';
      } catch (err) { fail(err); } finally { sendBtn.disabled = false; }
    } }, [to, name, sendBtn]);
    return h('section', { class: 'card tpl-card' }, [
      h('h3', {}, t.title),
      h('p', { class: 'sub' }, t.what),
      h('pre', { class: 'tpl-text' }, t.text),
      h('div', { class: 'assist-actions' }, [copyButton(t.text, 'Copy message'), copyButton(t.link, 'Copy link')]),
      form,
      h('p', { class: 'hint' }, d.can_text
        ? `An email goes from MKC Core, in the organization’s colours. A phone number gets a text from your Quo line (${d.quo_line}).`
        : 'An email goes from MKC Core, in the organization’s colours. A phone number opens your own messages app with the text ready; a super admin can give you a Quo line in Team to text from MKC Core.')
    ]);
  });
}

/* ---------- Team ---------- */

async function viewTeam(main, seq) {
  document.title = 'Team · MKC Core';
  let data;
  try { data = await api('/api/team'); } catch (e) { if (!stale(seq)) showError(main, e); return; }
  if (stale(seq)) return;
  const team = data.team || [];
  const manage = can('manageTeam');

  const roleSelect = (value, attrs = {}) => {
    const s = h('select', attrs, Object.entries(ROLE_LABELS).map(([v, l]) => h('option', { value: v }, l)));
    s.value = value;
    return s;
  };

  // Team Chat's own switch: it opens the chat and nothing else, and works at once (sql/051).
  const rows = team.map((p) => {
    const self = p.personId === state.me.personId;
    const locked = !manage || self || p.bootstrap;
    const sel = roleSelect(p.role, {
      'aria-label': `Role for ${p.fullName || p.email}`, disabled: locked,
      onchange: async (e) => {
        try { await api(`/api/team?personId=${p.personId}`, { method: 'PATCH', body: { role: e.target.value } }); toast('Role updated.'); }
        catch (err) { e.target.value = p.role; fail(err); }
      }
    });
    // Super admins open anyone's page (js/people.js); everyone opens their own.
    const opens = isSuper() || self;
    const nameText = [p.fullName || p.email, self ? ' (you)' : ''].join('');
    const mainOrg = p.mainOrgId && ORGS.byId.get(p.mainOrgId);
    return h('tr', {}, [
      h('td', { class: 'primary-cell' }, h('div', { class: 'team-who' }, [
        avatar(PEOPLE_KIT, p.fullName || p.email, p.personId, 'sm'),
        h('div', {}, [
          opens ? h('a', { href: self ? '#/profile' : `#/team/${p.personId}`, 'data-tour': self ? null : 'team-open' }, nameText) : h('span', {}, nameText),
          p.bootstrap ? [' ', badge('Owner', 'blue')] : null,
          p.status === 'on_leave' ? [' ', badge('On Leave', 'draft')] : p.status === 'former' ? [' ', badge('Former', 'off')] : null,
          p.active === false ? [' ', badge('Inactive', 'off')] : null,
          h('div', { class: 'muted team-pos' }, p.position || (isSuper() ? 'No position yet' : ''))
        ].flat())
      ])),
      h('td', { 'data-label': 'Role' }, locked ? (ROLE_LABELS[p.role] || p.role) : sel),
      h('td', { 'data-label': 'Main Org' }, mainOrg ? mainOrg.name : h('span', { class: 'muted' }, '—')),
      h('td', { 'data-label': 'Phone' }, p.phone ? h('a', { href: `tel:${p.phone.replace(/[^\d+]/g, '')}` }, p.phone) : h('span', { class: 'muted' }, '—')),
      h('td', { 'data-label': 'Email', style: 'overflow-wrap:anywhere' }, h('a', { href: `mailto:${p.email}` }, p.email)),
      manage ? h('td', { class: 'row-actions' }, locked ? (p.bootstrap ? h('span', { class: 'muted', title: 'Set in the PORTAL_ADMIN_EMAILS setting' }, 'Set in Vercel') : null) : h('button', {
        class: 'btn btn-danger btn-sm', type: 'button',
        onclick: async () => {
          if (!confirm(`Remove ${p.fullName || p.email}’s MKC Core access? Their client assignments are removed too.`)) return;
          try { await api(`/api/team?personId=${p.personId}`, { method: 'DELETE' }); toast('Access removed.'); renderApp(); }
          catch (err) { fail(err); }
        }
      }, 'Remove')) : null
    ]);
  });

  const actions = manage ? [h('button', {
    class: 'btn btn-primary', type: 'button',
    onclick: () => {
      const email = h('input', { type: 'email', autocomplete: 'off' });
      const name = h('input', { type: 'text', maxlength: 120, autocomplete: 'off' });
      const role = roleSelect('account_manager');
      role.appendChild(h('option', { value: 'chat' }, 'Team Chat Only'));
      const help = h('div', { class: 'hint' }, ROLE_HELP.account_manager);
      // Nothing is on for someone new until it's chosen (lib/switches.js).
      const opens = partPicker(WORK_KIT, '');
      const opensField = h('div', { class: 'field', hidden: !data.switches }, [h('span', { class: 'wk-label' }, 'What they open'), opens.el, h('div', { class: 'hint' }, 'Only what’s on opens for them. Change it any time in Team, Access.')]);
      role.addEventListener('change', () => { help.textContent = ROLE_HELP[role.value] || 'Team Chat and nothing else: no menu, clients, tasks or team list.'; opensField.hidden = !data.switches || role.value === 'chat' || role.value === 'super_admin'; });
      modal({
        title: 'Add team member',
        sub: 'They sign in with a link sent to this email.',
        body: [field('Email', email), field('Name', name, null, '(optional)'), h('div', { class: 'field' }, [h('label', { for: role.id = 'tm-role' }, 'Role'), role, help]), opensField],
        submitLabel: 'Add',
        onSubmit: async () => {
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim())) { email.focus(); throw new Error('Enter a valid email address.'); }
          if (!opensField.hidden && !opens.chosen()) throw new Error('Choose what they open.');
          const d = await api('/api/team', { method: 'POST', body: { email: email.value, fullName: name.value, role: role.value, ...(opensField.hidden ? {} : { parts: opens.values() }) } });
          if (d.chatOnly) { toast('Added to Team Chat. Now put them in a room: Team Chat, Rooms and Access.'); renderApp(); return; }
          toast('Added. Now set their position, organizations and accounts.');
          location.hash = `#/team/${d.personId}/details`;
        }
      });
    }
  }, '+ Add team member'), h('a', { class: 'btn btn-secondary', href: '#/team/access', 'data-tour': 'team-access-link' }, 'Access')] : [];

  // Profile changes people asked for (lib/people.js): super admins approve or decline them here.
  let requests = [];
  if (isSuper()) { try { requests = (await api('/api/team?op=requests')).requests || []; } catch { /* the rest of Team still shows */ } }
  if (stale(seq)) return;
  if (isSuper()) { teamBadge.n = requests.length; teamBadge.at = Date.now(); }
  const decide = (r, decision) => {
    const note = h('textarea', { rows: 2, maxlength: 500, placeholder: decision === 'decline' ? 'Why, so they know (optional)' : 'A note for them (optional)' });
    modal({
      title: `${decision === 'approve' ? 'Approve' : 'Decline'} ${r.name}’s change?`,
      sub: decision === 'approve' ? 'Saves these on their profile now. They’re told it was approved.' : 'Nothing on their profile changes. They’re told it was declined.',
      body: [field('Note', note, null, '(optional)')],
      submitLabel: decision === 'approve' ? 'Approve' : 'Decline', submitClass: decision === 'approve' ? 'btn-primary' : 'btn-danger',
      onSubmit: async () => { await api('/api/team?op=decide', { method: 'POST', body: { id: r.id, decision, note: note.value } }); teamBadge.at = 0; toast(decision === 'approve' ? 'Approved and saved.' : 'Declined.'); renderApp(); }
    });
  };
  const shown = (v) => (v === '' || v === null || v === undefined ? h('span', { class: 'muted' }, '(empty)') : String(v));
  const requestsCard = requests.length ? h('section', { class: 'card team-requests', 'data-tour': 'team-requests' }, [
    h('h2', {}, `Profile changes to review (${requests.length})`),
    h('p', { class: 'sub' }, 'Managers and team members ask; nothing changes on their profile until a super admin approves.'),
    ...requests.map((r) => h('div', { class: 'req' }, [
      h('div', { class: 'req-head' }, [avatar(PEOPLE_KIT, r.name, r.personId, 'sm'), h('b', {}, r.name), h('span', { class: 'muted' }, ` · asked ${fmtDate(r.requestedAt)}`)]),
      h('table', { class: 'data req-diff' }, h('tbody', {}, r.diff.map((d) => h('tr', {}, [h('th', { scope: 'row' }, d.label), h('td', { class: 'req-from' }, shown(d.from)), h('td', { class: 'req-arrow', 'aria-hidden': 'true' }, '→'), h('td', {}, shown(d.to))])))),
      h('div', { class: 'req-actions' }, [
        h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => decide(r, 'approve') }, 'Approve'),
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => decide(r, 'decline') }, 'Decline'),
        h('a', { class: 'btn btn-link btn-sm', href: `#/team/${r.personId}` }, 'Open Their Profile')
      ])
    ]))
  ]) : null;

  fill(main, 
    pageHead('Team', isSuper() ? 'Who can use MKC Core and what each role can do. Open someone to edit their profile, organizations, accounts and HR details.' : 'Who can use MKC Core, and what each role can do.', actions),
    requestsCard,
    h('div', { class: 'card', style: 'padding:6px 8px' }, team.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'data stackable' }, [
      h('thead', {}, h('tr', {}, ['Name', 'Role', 'Main Org', 'Phone', 'Email', manage ? '' : null].filter((t) => t !== null).map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, rows)
    ])) : h('div', { class: 'empty' }, 'No one yet.')),
    (data.chatOnly || []).length ? h('section', { class: 'card' }, [
      h('h2', {}, 'Team Chat only'),
      h('p', { class: 'sub' }, 'They sign in to the chat and see nothing else of MKC Core.'),
      h('table', { class: 'data stackable' }, h('tbody', {}, data.chatOnly.map((p) => h('tr', {}, [
        h('td', { class: 'primary-cell' }, p.fullName || p.email), h('td', { 'data-label': 'Email', style: 'overflow-wrap:anywhere' }, p.email)
      ]))))
    ]) : null,
    h('section', { class: 'card' }, [
      h('h2', {}, 'Roles'),
      h('table', { class: 'data' }, h('tbody', {}, Object.entries(ROLE_LABELS).map(([k, l]) => h('tr', {}, [h('td', { style: 'font-weight:700;white-space:nowrap' }, l), h('td', {}, ROLE_HELP[k])]))))
    ])
  );
}


/* ---------- roles, preview ---------- */

function rank() { return RANK[state.me && state.me.role] || 0; }
/** Super admin and not previewing: the Admin Console, demo and the system map. */
function isSuper() { return Boolean(state.me && state.me.realRole === 'super_admin' && !state.me.previewing); }

/** parts: which are on in the preview; left out, all of them. */
async function setPreview(role, parts) {
  try {
    await api('/api/auth-me?action=preview', { method: 'POST', body: { role, ...(parts ? { parts } : {}) } });
    forgetChat();
    state.me = await api('/api/auth-me');
    location.hash = role ? `#/${homePage()}` : '#/admin/demo';
    renderApp();
    toast(role ? `Previewing as ${ROLE_LABELS[role]}.` : 'Preview ended.');
  } catch (e) { fail(e); }
}

/* ---------- change log and What's new ---------- */
// changelog.json (next to index.html) lists every change to Frontrow, oldest
// first. Managers and super admins read it all on the Change log page. Anyone
// signing in after announced changes that apply to their role gets What's
// new, once. The first sign-in in a role gets that role's tour instead, and
// starts the What's new clock from there. Both are remembered per person on
// the server (frontrow.staff_seen), so they follow people across devices.

const CL = { entries: [], about: '', loaded: false };
const CL_TYPES = { new: 'New', improved: 'Improved', fixed: 'Fixed', security: 'Security' };
const CL_AUDIENCE = { everyone: 'Everyone', admin: 'Managers and super admins', super: 'Super admins' };
const CL_RANK = { everyone: 1, admin: RANK.manager, super: RANK.super_admin };
const CL_APP = { manager: 'Manager', portal: 'Client portal', both: 'Both apps' };

async function loadChangelog() {
  if (CL.loaded) return CL;
  try {
    const r = await fetch('changelog.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    CL.entries = (d.entries || []).map((e, i) => ({ ...e, key: `${e.date}|${String(i).padStart(4, '0')}` }));
    CL.about = d.about || '';
    CL.loaded = true;
  } catch (e) { console.warn('change log', e.message); }
  return CL;
}
const clForMe = (e) => rank() >= (CL_RANK[e.audience] || 1);
const clLatest = () => CL.entries.reduce((m, e) => (e.key > m ? e.key : m), '');
function clDate(d) { const [y, m, day] = d.split('-').map(Number); return new Date(y, m - 1, day).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }
async function markSeen(changes) { try { await api('/api/auth-me?action=seen', { method: 'POST', body: changes }); } catch { /* best effort */ } }

let welcomed = false;
/** After sign-in: this role's tour the first time, otherwise What's new. */
async function welcomeOrNews() {
  if (welcomed || !state.me || state.me.previewing) return;
  welcomed = true;
  await loadChangelog();
  const seen = state.me.seen || { tour: '', changes: '' };
  const toured = seen.tour.split(',').filter(Boolean);
  if (!toured.includes(state.me.role)) {
    openTour({ first: true, onDone: () => {
      const tour = [...toured, state.me.role].join(',');
      state.me.seen = { tour, changes: seen.changes || clLatest() };
      markSeen({ tour, changes: state.me.seen.changes });
    } });
    return;
  }
  const mark = seen.changes || '';
  const fresh = CL.entries.filter((e) => e.announce && newsForMe(e) && e.key > mark);
  if (fresh.length) openNews(fresh.slice(-6).reverse(), 'new');
}

function stepById(id) { return GUIDE_STEPS.find((s) => s.id === id); }
/** The parts a step is about: said on the step, or read from its page. Every one has to be on. */
const stepOn = (s) => rank() >= s.min && (s.parts || [partOfPage(s.route)]).every((p) => !p || partOn(p));
const stepsForMe = () => GUIDE_STEPS.filter(stepOn);
/** A change is news to someone if any screen it's about is theirs, or it names none. */
const newsForMe = (e) => { const about = (e.slides || []).map(stepById).filter(Boolean); return clForMe(e) && (!about.length || about.some(stepOn)); };
const stepImg = (s) => `guide/${s.id}.jpg`;

/** A dialog shell shared by the tour and What's new. */
function sheet({ label, className, build, onClose }) {
  const prevFocus = document.activeElement;
  const box = h('div', { class: `sheet ${className || ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': label });
  const back = h('div', { class: 'modal-back sheet-back' }, box);
  const close = () => {
    back.remove(); document.removeEventListener('keydown', onKey);
    if (onClose) onClose();
    if (prevFocus && prevFocus.focus) prevFocus.focus();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') {
      const f = [...box.querySelectorAll('button, a[href]')].filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  };
  build(box, close);
  document.body.appendChild(back);
  document.addEventListener('keydown', onKey);
  return close;
}

function openTour({ first = false, onDone } = {}) {
  const steps = stepsForMe();
  let i = 0;
  sheet({
    label: 'MKC Core tour', className: 'tour', onClose: onDone,
    build: (box, close) => {
      const draw = () => {
        const s = steps[i];
        const last = i === steps.length - 1;
        fill(box,
          h('div', { class: 'tour-pic' }, h('img', { src: stepImg(s), alt: '', onerror: (e) => { e.target.parentElement.classList.add('nopic'); } })),
          h('div', { class: 'tour-body' }, [
            h('div', { class: 'tour-count' }, `${first && i === 0 ? `Hi ${(state.me.fullName || '').split(' ')[0] || 'there'} · ` : ''}${i + 1} of ${steps.length}`),
            h('h2', {}, s.title),
            h('p', {}, s.body),
            h('div', { class: 'tour-actions' }, [
              h('button', { class: 'btn btn-link', type: 'button', onclick: close }, last ? 'Close' : 'Skip tour'),
              h('span', { class: 'grow' }),
              i > 0 ? h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => { i--; draw(); } }, 'Back') : null,
              h('button', { class: 'btn btn-primary', type: 'button', onclick: () => { if (last) close(); else { i++; draw(); } } }, last ? 'Done' : 'Next')
            ])
          ]));
        const next = box.querySelector('.btn-primary');
        if (next) next.focus({ preventScroll: true });
      };
      draw();
    }
  });
}

function openNews(items, mode) {
  sheet({
    label: 'What’s new', className: 'news',
    onClose: () => { if (mode === 'new') { const changes = clLatest(); state.me.seen = { ...(state.me.seen || {}), changes }; markSeen({ changes }); } },
    build: (box, close) => {
      fill(box,
        h('div', { class: 'news-head' }, [h('h2', {}, 'What’s new'), h('p', { class: 'muted' }, mode === 'new' ? `Since you last signed in · ${items.length} change${items.length === 1 ? '' : 's'} for you` : 'The latest changes that apply to you')]),
        h('div', { class: 'news-list' }, items.map((e) => {
          const s = (e.slides || []).map(stepById).find((x) => x && stepOn(x));
          return h('article', { class: `news-card t-${e.type}` }, [
            s ? h('div', { class: 'news-pic' }, h('img', { src: stepImg(s), alt: '', loading: 'lazy', onerror: (ev) => ev.target.parentElement.remove() })) : null,
            h('div', {}, [
              h('div', { class: 'news-meta' }, [badge(CL_TYPES[e.type] || e.type, e.type === 'fixed' ? 'published' : e.type === 'security' ? 'off' : 'gem'), h('span', {}, clDate(e.date)), e.app ? h('span', {}, CL_APP[e.app] || e.app) : null]),
              h('h3', {}, e.title),
              h('p', {}, e.summary),
              s ? h('a', { class: 'news-show', href: s.route, onclick: () => close() }, 'Show me →') : null
            ])
          ]);
        })),
        h('div', { class: 'tour-actions' }, [
          rank() >= RANK.manager ? h('a', { class: 'btn btn-link', href: '#/changelog', onclick: () => close() }, 'Full change log') : null,
          h('span', { class: 'grow' }),
          h('button', { class: 'btn btn-primary', type: 'button', onclick: close }, 'Got it')
        ]));
      setTimeout(() => { const b = box.querySelector('.btn-primary'); if (b) b.focus({ preventScroll: true }); }, 0);
    }
  });
}

async function viewChangelog(main, seq) {
  document.title = 'Change log · MKC Core';
  await loadChangelog();
  if (stale(seq)) return;
  if (!CL.loaded) { showError(main, new Error('The change log couldn’t be loaded. Reload to try again.')); return; }
  const q = h('input', { type: 'search', placeholder: 'Search changes', 'aria-label': 'Search changes' });
  const type = h('select', { 'aria-label': 'Type' }, [h('option', { value: '' }, 'All types'), ...Object.entries(CL_TYPES).map(([v, l]) => h('option', { value: v }, l))]);
  const aud = h('select', { 'aria-label': 'Who it applies to' }, [h('option', { value: '' }, 'Everyone it applies to'), ...Object.entries(CL_AUDIENCE).map(([v, l]) => h('option', { value: v }, l))]);
  const order = h('select', { 'aria-label': 'Order' }, [h('option', { value: 'newest' }, 'Newest first'), h('option', { value: 'oldest' }, 'Oldest first')]);
  const count = h('span', { class: 'muted' });
  const list = h('div', { class: 'cl-list' });
  const draw = () => {
    const term = q.value.trim().toLowerCase();
    let rows = CL.entries.filter((e) => (!type.value || e.type === type.value) && (!aud.value || e.audience === aud.value) &&
      (!term || [e.title, e.summary, e.version, e.date, ...(e.details || [])].join(' ').toLowerCase().includes(term)));
    if (order.value === 'newest') rows = rows.slice().reverse();
    count.textContent = `${rows.length} of ${CL.entries.length} changes`;
    fill(list, rows.length ? rows.map((e) => h('article', { class: 'card cl-entry' }, [
      h('div', { class: 'news-meta' }, [badge(CL_TYPES[e.type] || e.type, e.type === 'fixed' ? 'published' : e.type === 'security' ? 'off' : 'gem'), h('span', {}, clDate(e.date)), e.version ? h('span', {}, `v${e.version}`) : null, e.app ? h('span', {}, CL_APP[e.app] || e.app) : null, h('span', {}, CL_AUDIENCE[e.audience] || e.audience), e.announce ? null : h('span', { class: 'muted' }, 'not announced')]),
      h('h2', {}, e.title),
      h('p', {}, e.summary),
      (e.details || []).length ? h('ul', {}, e.details.map((d) => h('li', {}, d))) : null
    ])) : h('div', { class: 'empty' }, 'No changes match.'));
  };
  [q, type, aud, order].forEach((el) => el.addEventListener('input', draw));
  fill(main,
    pageHead('Change log', CL.about || 'Every change to Frontrow, and who it applies to.', [h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => openNews(CL.entries.filter((e) => e.announce && newsForMe(e)).slice(-6).reverse(), 'recent') }, 'What’s new')]),
    h('div', { class: 'toolbar' }, [q, type, aud, order, count]),
    list);
  draw();
}

/* ---------- Dashboard ---------- */

async function viewDashboard(main, seq) {
  document.title = 'Dashboard · MKC Core';
  fill(main, pageHead('Dashboard', 'What needs doing across your clients.'), h('div', { class: 'loading' }, 'Loading…'));
  let d;
  try { d = await api('/api/dashboard'); } catch (e) { if (!stale(seq)) showError(main, e); return; }
  if (stale(seq)) return;
  const due = d.rhythm.filter((r) => r.state !== 'ok');
  const tile = (n, label, tone) => h('div', { class: `stat-tile ${tone || ''}` }, [h('b', {}, String(n)), h('span', {}, label)]);
  const empty = (t) => h('p', { class: 'muted', style: 'margin:0' }, t);
  const panel = (id, title, sub, content) => h('section', { class: 'card dash-panel', 'aria-labelledby': id }, [h('h2', { id }, title), sub ? h('p', { class: 'sub' }, sub) : null, content]);
  const table = (cols, rows) => h('div', { class: 'table-wrap' }, h('table', { class: 'data stackable' }, [
    h('thead', {}, h('tr', {}, cols.map((c) => h('th', { scope: 'col' }, c)))), h('tbody', {}, rows)
  ]));
  const cadenceWord = Object.fromEntries(CADENCES);
  fill(main,
    pageHead('Dashboard', 'What needs doing across your clients.'),
    pushOffer(WORK_KIT),
    h('div', { class: 'stat-row' }, [
      tile(d.rhythm.filter((r) => r.state === 'overdue').length, 'updates overdue', d.rhythm.some((r) => r.state === 'overdue') ? 'bad' : ''),
      tile(d.rhythm.filter((r) => r.state === 'soon').length, 'due in two days'),
      tile(d.review.length, 'waiting for review', d.review.length && can('manageClients') ? 'warn' : ''),
      tile(d.replies.length, 'unread client messages', d.replies.length ? 'warn' : ''),
      tile(d.waiting.length, 'tasks waiting on clients'),
      tile(d.portal.people ? `${Math.round((d.portal.signedUp / d.portal.people) * 100)}%` : '—', `of client people use the portal (${d.portal.signedUp} of ${d.portal.people})`),
      tile(d.portal.published30 ? `${d.portal.opened30}/${d.portal.published30}` : '—', 'updates opened, last 30 days')
    ]),
    h('div', { class: 'dash-grid' }, [
      panel('d-due', 'Updates due', 'Clients on a rhythm whose next update is overdue or due within two days. Set a rhythm in each client’s Settings tab.',
        due.length ? table(['Client', 'Rhythm', 'Next update', 'Team'], due.map((r) => h('tr', {}, [
          h('td', { class: 'primary-cell' }, h('a', { href: `#/clients/${r.companyId}` }, r.name)),
          h('td', { 'data-label': 'Rhythm' }, cadenceWord[r.cadence] || r.cadence),
          h('td', { 'data-label': 'Next update' }, dueBadge(r.cadence, r.lastPublishedAt)),
          h('td', { 'data-label': 'Team' }, r.team.join(', ') || h('span', { class: 'muted' }, 'Nobody assigned'))
        ]))) : empty(d.rhythm.length ? 'Every client on a rhythm is up to date.' : 'No client has an update rhythm yet.')),
      panel('d-replies', 'Client messages', 'Unread questions and replies from clients. Open the update to answer.',
        d.replies.length ? h('ul', { class: 'dash-list' }, d.replies.map((r) => h('li', {}, [
          h('a', { href: `#/edit/${r.updateId}` }, `${r.name} on “${r.title}”`), h('span', { class: 'muted' }, ` · ${r.companyName} · ${fmtDate(r.at)}`),
          h('p', {}, r.excerpt)
        ]))) : empty('No unread messages.')),
      panel('d-review', 'Waiting for review', can('manageClients') ? 'Approve to publish, or send back with a note.' : 'Updates you or others submitted, waiting for a manager.',
        d.review.length ? h('ul', { class: 'dash-list' }, d.review.map((r) => h('li', {}, [
          h('a', { href: `#/edit/${r.updateId}` }, r.title), h('span', { class: 'muted' }, ` · ${r.companyName} · by ${r.submittedBy || 'someone'} · ${fmtDate(r.submittedAt)}`)
        ]))) : empty('Nothing waiting.')),
      panel('d-waiting', 'Tasks waiting on clients', 'Published tasks the client hasn’t marked done (last 90 days).',
        d.waiting.length ? h('ul', { class: 'dash-list' }, d.waiting.map((t) => h('li', {}, [
          h('a', { href: `#/edit/${t.updateId}` }, t.title), h('span', { class: 'muted' }, ` · ${t.companyName} · sent ${fmtDate(t.publishedAt)}`), ' ', t.opened ? badge('Opened', 'published') : badge('Not opened', 'draft')
        ]))) : empty('No open client tasks.'))
    ]),
    d.canSeeTeam && d.team ? panel('d-team', 'Team', 'Each team member’s clients, last 30 days.',
      d.team.length ? table(['Name', 'Role', 'Clients', 'Published', 'Overdue', 'Unread messages'], d.team.map((p) => h('tr', {}, [
        h('td', { class: 'primary-cell' }, p.name),
        h('td', { 'data-label': 'Role' }, ROLE_LABELS[p.role] || p.role || '—'),
        h('td', { 'data-label': 'Clients' }, String(p.clients)),
        h('td', { 'data-label': 'Published' }, String(p.published30)),
        h('td', { 'data-label': 'Overdue' }, p.overdue ? badge(String(p.overdue), 'off') : '0'),
        h('td', { 'data-label': 'Unread messages' }, p.unread ? badge(String(p.unread), 'gem') : '0')
      ]))) : empty('No team members yet.')) : null
  );
}

/* ---------- Guide ---------- */

function viewGuide(main, seq, deckId) {
  document.title = 'Guides · MKC Core';
  const steps = stepsForMe();
  // One tab per guide, so a section is a click away instead of a long scroll (MK, Dec 15).
  const decks = GUIDE_DECKS.map((d) => ({ ...d, steps: steps.filter((s) => s.deck === d.id) })).filter((d) => d.steps.length);
  const deck = decks.find((d) => d.id === deckId) || decks[0];
  const find = h('input', { type: 'search', placeholder: 'Find a guide', 'aria-label': 'Find a guide' });
  const grid = h('div', { class: 'guide-grid' });
  const card = (s) => h('article', { class: 'card guide-card', id: `guide-${s.id}` }, [
    h('a', { class: 'guide-pic', href: stepImg(s), target: '_blank', rel: 'noopener', 'aria-label': `${s.title}: open the picture full size` }, h('img', { src: stepImg(s), alt: '', loading: 'lazy' })),
    h('h3', {}, s.title),
    h('p', {}, s.body),
    h('div', { class: 'guide-foot' }, [
      h('span', { class: 'muted' }, s.min <= 1 ? 'Everyone' : `${ROLE_LABELS[Object.keys(RANK).find((k) => RANK[k] === s.min)]} and up`),
      h('a', { href: s.route }, 'Show me →')
    ])
  ]);
  const draw = () => {
    const q = find.value.trim().toLowerCase();
    // Searching looks through every guide, not only the open tab.
    const shown = q ? steps.filter((s) => `${s.title} ${s.body}`.toLowerCase().includes(q)) : (deck ? deck.steps : []);
    fill(grid, shown.length ? shown.map(card) : h('p', { class: 'muted' }, `Nothing matches “${find.value.trim()}”.`));
    tabs.hidden = Boolean(q);
  };
  const tabs = h('nav', { class: 'tabs', 'aria-label': 'Guides' }, decks.map((d) => h('a', { href: `#/guide/${d.id}`, 'aria-current': deck && d.id === deck.id ? 'page' : null }, [...withIcon(TAB_ICONS.guides[d.id], titleCase(d.title)), h('span', { class: 'tab-n' }, String(d.steps.length))])));
  find.addEventListener('input', draw);
  fill(main,
    pageHead('Guides', `A picture of every screen you can use as ${ROLE_LABELS[state.me.role] || state.me.role}, in ${decks.length} guides. Pictures are retaken from sample data whenever MKC Core changes.`, [
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openTour() }, 'Start the tour'),
      h('button', { class: 'btn btn-secondary', type: 'button', onclick: async () => { await loadChangelog(); const items = CL.entries.filter((e) => e.announce && newsForMe(e)).slice(-6).reverse(); if (items.length) openNews(items, 'recent'); else toast('Nothing new for you right now.'); } }, 'What’s new')
    ]),
    h('div', { class: 'toolbar' }, [find]),
    tabs, grid);
  draw();
}

/* ---------- Admin Console (super admins) ---------- */

async function viewAdmin(main, seq, section, kind = '', id = '') {
  if (!isSuper()) { location.hash = '#/dashboard'; return; }
  document.title = 'Admin Console · MKC Core';
  const sections = [
    { id: 'roles', label: 'Roles and permissions' },
    { id: 'demo', label: 'Demo and testing' },
    { id: 'notify', label: 'Notifications' },
    { id: 'ai', label: 'AI drafting' },
    { id: 'orgs', label: 'Organizations' },
    { id: 'core', label: 'MKC Core' },
    { id: 'setup', label: 'Set up' },
    { id: 'map', label: 'System map' },
    { id: 'keys', label: 'Keys and domains' }
  ];
  if (!sections.some((x) => x.id === section)) section = 'roles';
  const body = h('div', {}, h('div', { class: 'loading' }, 'Loading…'));
  fill(main,
    pageHead('Admin Console', 'Super admins only: who has access, and the settings behind MKC Core and Frontrow.'),
    h('nav', { class: 'tabs', 'aria-label': 'Admin Console sections' }, sections.map((x) => h('a', { href: `#/admin/${x.id}`, 'aria-current': x.id === section ? 'page' : null }, withIcon(TAB_ICONS.admin[x.id], titleCase(x.label))))),
    body);
  // On a phone the tabs scroll sideways: keep the open one in view.
  const current = main.querySelector('.tabs a[aria-current]');
  if (current && current.parentNode.scrollWidth > current.parentNode.clientWidth) current.parentNode.scrollLeft = Math.max(0, current.offsetLeft - 16);
  if (section === 'roles') return settingsRoles(body, seq);
  if (section === 'demo') return settingsDemo(body, seq);
  if (section === 'ai') return settingsAi(body, seq);
  if (section === 'notify') return settingsNotify(body, seq);
  if (section === 'orgs') return settingsOrgs(body, seq);
  if (section === 'core') return settingsCore(body, seq);
  if (section === 'setup') return viewSetup(body, seq, WORK_KIT, kind, id);
  if (section === 'keys') return settingsKeys(body, seq);
  return settingsMap(body, seq);
}

/* ---------- Keys & Domains (lib/keys.js) ----------
 * The reference for every server setting, MKC's Resend accounts and their
 * domains, and the Systeme.io sub-accounts. Values are never shown. */
async function settingsKeys(body, seq) {
  let d;
  try { d = await api('/api/keys'); } catch (e) { if (!stale(seq)) showError(body, e); return; }
  if (stale(seq)) return;
  const setBadge = (ok, need) => ok ? badge('Set', 'published') : need === 'required' ? badge('Missing', 'off') : need === 'cutover' ? badge('Needed for the cut-over', 'draft') : badge('Not set', 'archived');
  const post = async (b, msg) => { d = await api('/api/keys', { method: 'POST', body: b }); if (msg) toast(msg); draw(); };

  const senderDialog = (a) => {
    const fresh = !a;
    const used = new Set(d.senders.accounts.map((x) => x.letter));
    const next = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find((l) => !used.has(l)) || '';
    const letter = h('input', { type: 'text', maxlength: 1, value: a ? a.letter : next, disabled: !fresh || null, style: 'max-width:5em;text-transform:uppercase' });
    const label = h('input', { type: 'text', maxlength: 80, value: a ? a.label : '', placeholder: 'e.g. Resend · Fortune 5 (MK’s login)' });
    const domains = h('textarea', { rows: 5, placeholder: 'befortune5.com\nbuildmystart-up.com' }, a ? a.domains.join('\n') : '');
    const notes = h('textarea', { rows: 2, maxlength: 500, placeholder: 'Which login owns it, anything to remember (optional)' }, a ? a.notes : '');
    modal({
      title: fresh ? 'Add a Resend account' : `Resend account ${a.letter}`,
      sub: 'Type the domains verified in this Resend account, one per line. Its key goes in Vercel as the setting shown; it’s never typed here.',
      body: [
        h('div', { class: 'form-grid' }, [field('Letter', letter, 'Its key is RESEND_API_KEY_ plus this letter.'), field('Name', label, null, '(optional)')]),
        field('Sending domains', domains, 'Exactly as verified in Resend: a subdomain like bcm.mambaykanu.com is its own line.'),
        field('Notes', notes, null, '(optional)')
      ],
      submitLabel: 'Save',
      onSubmit: () => post({ op: 'sender-save', letter: letter.value, label: label.value, domains: domains.value.split(/[\s,]+/), notes: notes.value }, 'Saved.')
    });
  };

  // Who clients see email from, brand by brand (lib/brand-mail.js).
  const brandDialog = (b) => {
    const at = b ? (b.branch_id ? `b:${b.branch_id}` : b.organization_id ? `o:${b.organization_id}` : '') : '';
    const orgName = (id) => (d.brands.orgs.find((o) => o.id === id) || {}).name || '';
    const covers = h('select', {}, [h('option', { value: '' }, 'Neither: chosen by hand'), ...d.brands.orgs.map((o) => h('option', { value: `o:${o.id}` }, `${o.name} (whole organization)`)), ...d.brands.branches.map((br) => h('option', { value: `b:${br.id}` }, `${br.name} (${orgName(br.organization_id)})`))]);
    covers.value = at;
    const name = h('input', { type: 'text', maxlength: 80, value: b ? b.name : '', placeholder: 'Fortune 5 Agency' });
    const fromName = h('input', { type: 'text', maxlength: 80, value: b ? b.from_name : '', placeholder: 'Pia at Fortune 5' });
    const fromEmail = h('input', { type: 'email', maxlength: 200, value: b ? b.from_email : '', placeholder: 'pia@befortune5.com' });
    const replyTo = h('input', { type: 'email', maxlength: 200, value: b ? b.reply_to || '' : '' });
    const address = h('input', { type: 'text', maxlength: 200, value: b ? b.mailing_address : '', placeholder: '100 Main St, Atlanta, GA 30301' });
    const main = h('input', { type: 'checkbox', checked: b && b.is_default ? true : null });
    modal({
      title: b ? b.name : 'Add a brand sender',
      sub: 'Clients of this brand get their email from this address.',
      body: [
        h('div', { class: 'form-grid' }, [field('Brand', name), field('Used for clients of', covers), field('Sender name', fromName), field('Sends from', fromEmail)]),
        field('Replies go to', replyTo, 'An inbox someone reads. Leave it empty until there is one: replies then go to whoever sent or approved the email.', '(optional)'),
        field('Mailing address', address, 'Only shown in marketing email. US law asks for one there.', '(optional)'),
        h('label', { class: 'check-row' }, [main, ' Use for clients of brands that aren’t listed'])
      ],
      submitLabel: 'Save',
      onSubmit: () => post({ op: 'brand-save', slug: b ? b.slug : '', name: name.value, fromName: fromName.value, fromEmail: fromEmail.value, replyTo: replyTo.value, mailingAddress: address.value, isDefault: main.checked, organizationId: covers.value.startsWith('o:') ? covers.value.slice(2) : null, branchId: covers.value.startsWith('b:') ? covers.value.slice(2) : null }, 'Saved.')
    });
  };
  const brandsCard = () => {
    const rows = d.brands.rows;
    const coversText = (b) => b.branch_id ? (d.brands.branches.find((x) => x.id === b.branch_id) || {}).name : b.organization_id ? (d.brands.orgs.find((o) => o.id === b.organization_id) || {}).name : 'Chosen by hand';
    return h('section', { class: 'card', 'data-tour': 'keys-brands' }, [
      h('h2', {}, 'Email: who clients hear from'),
      h('p', { class: 'sub' }, 'Each brand’s own sender. Message picks it from the record’s brand, and the assistants’ emails use it too. An assistant’s email always waits for your OK in Needs Input.'),
      h('div', { class: 'keys-head-actions' }, [h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => brandDialog(null) }, 'Add a Brand')]),
      rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'data stackable keys-brands' }, [
        h('thead', {}, h('tr', {}, ['Brand', 'Clients see', 'Replies go to', 'Can it send?', ''].map((c) => h('th', { scope: 'col' }, c)))),
        h('tbody', {}, rows.map((b) => h('tr', {}, [
          h('td', { class: 'primary-cell' }, [b.name, b.is_default ? [' ', badge('For the rest', 'blue')] : null, h('div', { class: 'hint' }, coversText(b) === b.name ? null : `For ${coversText(b)}`)].flat()),
          h('td', { 'data-label': 'Clients see' }, [b.from_name, h('div', { class: 'hint' }, b.from_email)]),
          h('td', { 'data-label': 'Replies go to' }, b.reply_to || 'Whoever sent it'),
          h('td', { 'data-label': 'Can it send?' }, b.ready ? [h('span', { class: 'brand-ok' }, 'Yes'), h('div', { class: 'hint' }, `Account ${b.account}${b.confirmed ? ', confirmed by Resend' : ', from the list below'}${b.mailing_address ? '' : '. Personal email only: no mailing address'}`)] : [h('span', { class: 'brand-no' }, 'Not yet'), h('div', { class: 'hint' }, b.why)]),
          h('td', {}, h('div', { class: 'keys-actions' }, [h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => brandDialog(b) }, 'Edit'), h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => modal({ title: `Take ${b.name} off?`, sub: 'Its clients then hear from the brand used for the rest.', body: [], submitLabel: 'Take It Off', submitClass: 'btn-danger', onSubmit: () => post({ op: 'brand-delete', slug: b.slug }, 'Taken off.') }) }, 'Remove')]))
        ])))
      ])) : h('p', { class: 'muted' }, 'No brand senders yet. Until there are, Message emails go in the sender’s own name.')
    ]);
  };

  const tester = h('input', { type: 'email', placeholder: 'name@befortune5.com', 'aria-label': 'A sending address to test' });
  const testOut = h('p', { class: 'muted', 'aria-live': 'polite' });
  const testBtn = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async () => {
    try {
      const r = await api('/api/keys', { method: 'POST', body: { op: 'sender-test', email: tester.value } });
      testOut.textContent = r.ok ? `Sends through account ${r.account} (${r.variable})${r.how === 'resend' ? ', as Resend itself confirms' : ''}.` : `${r.error} Message emails from it go from MKC Core’s address, with the person’s name.`;
    } catch (e) { fail(e); }
  } }, 'Test');

  function draw() {
    const groups = [...new Set(d.settings.map((s) => s.group))];
    const accountsTable = h('div', { class: 'table-wrap' }, h('table', { class: 'data keys-table keys-senders' }, [
      h('thead', {}, h('tr', {}, ['Account', 'Sending domains', 'Key on MKC Core', 'Checked with Resend', 'Used by', ''].map((c) => h('th', { scope: 'col' }, c)))),
      h('tbody', {}, d.senders.accounts.map((a) => h('tr', {}, [
        h('th', { scope: 'row' }, [h('div', { class: 'keys-letter' }, a.letter), a.label ? h('div', { class: 'hint' }, a.label) : null, a.notes ? h('div', { class: 'hint' }, a.notes) : null]),
        h('td', {}, a.domains.length ? h('ul', { class: 'keys-domains' }, a.domains.map((dm) => h('li', {}, [dm, a.notVerified.includes(dm) ? [' ', badge('Not verified there', 'off')] : null].flat()))) : h('span', { class: 'muted' }, a.listed ? 'No domains yet' : 'Key set, not listed: add its domains')),
        h('td', {}, [h('code', {}, a.variable), h('div', {}, setBadge(a.keySet, 'optional'))]),
        h('td', {}, a.check === 'checked'
          ? (a.notVerified.length || a.notListed.length ? h('div', {}, [a.notListed.length ? h('div', {}, ['Also verified there: ', a.notListed.join(', ')]) : null, a.notVerified.length ? h('div', {}, 'Some listed domains aren’t verified in this account.') : null]) : h('span', {}, '✓ Matches Resend'))
          : h('span', { class: 'muted' }, a.check === 'sending-only' ? 'Sending-only key: Resend doesn’t say' : 'Needs its key')),
        h('td', {}, a.people.length ? a.people.map((p) => h('div', {}, [p.name, h('span', { class: 'muted' }, ` · ${p.email}`)])) : h('span', { class: 'muted' }, 'Nobody yet')),
        h('td', {}, h('div', { class: 'keys-actions' }, [
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => senderDialog(a) }, 'Edit'),
          a.check === 'checked' && (a.notListed.length || a.notVerified.length) ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', title: 'Make this list the domains Resend says are verified in the account', onclick: () => post({ op: 'sender-match', letter: a.letter }, `Account ${a.letter} now lists what Resend has verified.`).catch(fail) }, 'Match Resend') : null,
          a.listed ? h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => modal({ title: `Take account ${a.letter} off the list?`, sub: `Its domains stop sending as people’s own addresses${a.keySet ? `; its key stays in Vercel (${a.variable}) until you remove it there` : ''}.`, body: [], submitLabel: 'Take It Off', submitClass: 'btn-danger', onSubmit: () => post({ op: 'sender-delete', letter: a.letter }, 'Taken off.') }) }, 'Remove') : null
        ]))
      ])))
    ]));
    fill(body,
      brandsCard(),
      h('section', { class: 'card', 'data-tour': 'keys-senders' }, [
        h('h2', {}, 'Email: MKC’s Resend accounts'),
        h('p', { class: 'sub' }, 'Each Resend account sends from the domains verified in it. When someone’s profile says Sends email as name@domain, Message emails go out through the account that has that domain, with its key RESEND_API_KEY_<letter> on MKC Core. No account for a domain: MKC Core’s own address, with their name, replies to them.'),
        h('div', { class: 'keys-head-actions' }, [h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => senderDialog(null) }, 'Add an Account')]),
        accountsTable,
        d.senders.own ? h('p', { class: 'hint' }, [
          'MKC Core’s own key, RESEND_API_KEY (no letter), stays as it is: it sends sign-in links, team emails and client emails',
          d.senders.own.domains.length ? ` from ${d.senders.own.domains.map((x) => `${x.domain}${x.account ? ` (account ${x.account})` : ''}`).join(' and ')}` : '',
          d.senders.own.keySet ? '.' : '. It isn’t set.', ' The lettered keys are only for emails sent as a person’s own address.'
        ]) : null,
        d.senders.unmatched.length ? h('p', { class: 'wk-warn' }, ['Sending addresses no account covers yet: ', d.senders.unmatched.map((u) => `${u.name} (${u.email})`).join(', '), '.']) : null,
        h('div', { class: 'keys-test' }, [field('Test a sending address', tester), testBtn]), testOut,
        h('details', { class: 'keys-how' }, [h('summary', {}, 'Adding a domain or an account'), h('p', {}, [h('a', { href: '#/admin/setup' }, 'Set Up'), ' walks you through it and checks each step. By hand:']), h('ol', {}, [
          h('li', {}, 'Verify the domain in a Resend account (Resend → Domains).'),
          h('li', {}, 'Here: Edit that account and add the domain, or Add an Account for a new one (the next letter).'),
          h('li', {}, 'New account: make a key in it (Full access lets MKC Core check its domains), then in Vercel → mkc-core → Settings → Environment Variables add RESEND_API_KEY_<letter>, mark it Sensitive, Production, and redeploy.'),
          h('li', {}, 'Set Sends email as on each person’s profile, then test their address above.')
        ])])
      ]),
      h('section', { class: 'card', 'data-tour': 'keys-systeme' }, [
        h('h2', {}, 'Systeme.io sub-accounts'),
        h('p', { class: 'sub' }, 'Each brand’s form and booking contacts go to one sub-account, with a key made inside it. The main account (where Unybase lives) needs no key: a main-account key would tag into the wrong workspace.'),
        h('div', { class: 'table-wrap' }, h('table', { class: 'data keys-table keys-systeme' }, [
          h('thead', {}, h('tr', {}, ['Sub-account', 'Setting', 'Key', 'Brands sent there'].map((c) => h('th', { scope: 'col' }, c)))),
          h('tbody', {}, d.systeme.map((x) => h('tr', {}, [h('th', { scope: 'row' }, x.name), h('td', {}, h('code', {}, x.variable)), h('td', {}, setBadge(x.set, x.id === 'JTG' ? 'cutover' : 'optional')), h('td', {}, x.brands.length ? x.brands.join(', ') : h('span', { class: 'muted' }, 'None yet'))])))
        ]))
      ]),
      h('section', { class: 'card', 'data-tour': 'keys-settings' }, [
        h('h2', {}, 'Every server setting'),
        h('p', { class: 'sub' }, 'What MKC Core reads from Vercel → mkc-core → Settings → Environment Variables. Only whether each is set is shown, never a value. Secrets should be marked Sensitive there; after adding or changing one, redeploy.'),
        ...groups.map((g) => h('div', { class: 'keys-group' }, [
          h('h3', {}, g),
          h('div', { class: 'table-wrap' }, h('table', { class: 'data keys-table keys-settings' }, h('tbody', {}, d.settings.filter((s) => s.group === g).map((s) => h('tr', {}, [
            h('th', { scope: 'row' }, [h('code', {}, s.name), s.members && s.members.length ? h('div', { class: 'hint' }, s.members.join(', ')) : null, s.as ? h('div', { class: 'hint' }, `Set as ${s.as}`) : null]),
            h('td', {}, setBadge(s.set, s.need)),
            h('td', {}, [h('div', {}, s.what), h('div', { class: 'hint' }, s.where)])
          ])))))
        ]))
      ]));
  }
  draw();
}

async function settingsRoles(body, seq) {
  let team = [];
  try { team = (await api('/api/team')).team || []; } catch (e) { if (!stale(seq)) fail(e); }
  if (stale(seq)) return;
  const table = state.me.roles || {};
  const order = ['super_admin', 'manager', 'account_manager', 'supervisor'];
  const yes = (v) => h('td', { class: v ? 'yes' : 'no', 'aria-label': v ? 'Yes' : 'No' }, v ? '✓' : '—');
  fill(body,
    h('section', { class: 'card' }, [
      h('h2', {}, 'What each role can do'),
      h('p', { class: 'sub' }, 'The server checks every action against this table, so hiding a button is never the only lock.'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'data perm-table' }, [
        h('thead', {}, h('tr', {}, [h('th', { scope: 'col' }, 'Can'), ...order.map((r) => h('th', { scope: 'col' }, ROLE_LABELS[r]))])),
        h('tbody', {}, [
          ...POWERS.map((p) => h('tr', {}, [h('th', { scope: 'row' }, [h('div', {}, p.label), h('div', { class: 'hint' }, p.help)]), ...order.map((r) => yes(table[r] && table[r][p.id]))])),
          h('tr', {}, [h('th', { scope: 'row' }, [h('div', {}, 'Admin Console: settings, demo client, system map'), h('div', { class: 'hint' }, 'This page.')]), ...order.map((r) => yes(r === 'super_admin'))])
        ])
      ])),
      h('p', { class: 'hint', style: 'margin-top:10px' }, 'Advisor is stored as “supervisor”; only the name on screen changed.')
    ]),
    h('section', { class: 'card' }, [
      h('h2', {}, 'Who has each role'),
      h('div', { class: 'role-groups' }, order.map((r) => {
        const people = team.filter((p) => p.role === r);
        return h('div', { class: 'role-group' }, [
          h('h3', {}, `${ROLE_LABELS[r]} (${people.length})`),
          h('p', { class: 'hint' }, ROLE_HELP[r]),
          people.length ? h('ul', {}, people.map((p) => h('li', {}, [p.fullName || p.email, p.bootstrap ? [' ', badge('Owner', 'blue')] : null].flat()))) : h('p', { class: 'muted' }, 'No one.')
        ]);
      })),
      h('p', { style: 'margin-top:12px' }, h('a', { href: '#/team' }, 'Change roles on the Team page →'))
    ]));
}

async function settingsDemo(body, seq) {
  let d;
  try { d = await api('/api/demo'); } catch (e) { if (!stale(seq)) showError(body, e); return; }
  if (stale(seq)) return;
  const orgSel = h('select', { 'aria-label': 'Organization for the demo client' }, ORGS.list.map((o) => h('option', { value: o.id }, o.name)));
  if (d.demo) orgSel.value = d.demo.organizationId;
  const busy = async (btn, label, fn) => { btn.disabled = true; const t = btn.textContent; btn.textContent = label; try { await fn(); } catch (e) { fail(e); } finally { btn.disabled = false; btn.textContent = t; } };
  const setupBtn = h('button', { class: 'btn btn-primary', type: 'button' }, d.demo ? 'Reset demo client' : 'Set up demo client');
  setupBtn.onclick = () => busy(setupBtn, 'Working…', async () => {
    await api('/api/demo', { method: 'POST', body: { action: 'setup', organizationId: orgSel.value } });
    toast('Demo client ready.'); settingsDemo(body, seq);
  });
  const openBtn = h('button', { class: 'btn btn-go', type: 'button', disabled: !d.demo }, 'Open the client portal as Sam Sample ↗');
  openBtn.onclick = async () => {
    // Open the tab inside the click, so pop-up blockers allow it.
    const tab = window.open('', '_blank');
    const label = openBtn.textContent;
    openBtn.disabled = true; openBtn.textContent = 'Opening…';
    try {
      const r = await api('/api/demo', { method: 'POST', body: { action: 'open' } });
      if (tab) { tab.opener = null; tab.location.href = r.url; }
      else showLinkModal('Open this link', r.url, 'Your browser blocked the new tab. Copy this one-time link and open it (15 minutes, works once).');
    } catch (e) { if (tab) tab.close(); fail(e); }
    finally { openBtn.disabled = false; openBtn.textContent = label; }
  };
  const removeBtn = h('button', { class: 'btn btn-danger btn-sm', type: 'button', disabled: !d.demo }, 'Remove demo client');
  removeBtn.onclick = () => { if (confirm('Remove the demo client and its sample updates?')) busy(removeBtn, 'Removing…', async () => { await api('/api/demo', { method: 'POST', body: { action: 'remove' } }); toast('Demo client removed.'); settingsDemo(body, seq); }); };

  const picker = partPicker(WORK_KIT, 'all');
  fill(body,
    h('section', { class: 'card' }, [
      h('h2', {}, 'Demo client'),
      h('p', { class: 'sub' }, 'A sample client with four published updates, for seeing what clients see. Everything in it is invented. It isn’t in the CRM, and its contact’s address can’t receive email, so nothing is sent to anyone.'),
      d.demo ? h('p', {}, [badge('Ready', 'published'), ' ', h('a', { href: `#/clients/${d.demo.companyId}` }, d.demo.name), ` · ${d.demo.updates} published updates · contact ${d.demo.contactName || 'Sam Sample'} (${d.email})`])
        : h('p', { class: 'muted' }, 'Not set up yet.'),
      h('div', { class: 'btn-row start' }, [h('label', { class: 'inline-field' }, ['Show it in ', orgSel]), setupBtn]),
      h('div', { class: 'btn-row start', style: 'margin-top:12px' }, [openBtn, removeBtn]),
      h('p', { class: 'hint', style: 'margin-top:10px' }, 'Opening signs a new tab in to the client portal with a one-time link (15 minutes). The portal is a different site from the Manager, so your Manager session stays as it is. Reset puts the four sample updates back after testing.')
    ]),
    h('section', { class: 'card' }, [
      h('h2', {}, 'Preview the Manager as another role'),
      h('p', { class: 'sub' }, 'See exactly what a Manager, Account Manager or Advisor sees and can do. While previewing, the demo client counts as assigned to you, and the Admin Console is hidden; a bar at the top ends the preview. Anything you do in a preview is real, so try changes on the demo client.'),
      h('div', { class: 'btn-row start' }, ['manager', 'account_manager', 'supervisor'].map((r) => h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => setPreview(r, picker.wanted()) }, `Preview as ${ROLE_LABELS[r]}`))),
      h('div', { class: 'preview-parts', 'data-tour': 'preview-parts' }, [h('h3', {}, 'With these parts on'), picker.el]),
      d.demo ? null : h('p', { class: 'hint', style: 'margin-top:10px' }, 'Set up the demo client first, so Account Manager and Advisor previews have a client to show.')
    ]));
}

async function settingsAi(body, seq) {
  let g;
  try { g = await api('/api/assist'); } catch (e) { if (!stale(seq)) showError(body, e); return; }
  if (stale(seq)) return;
  const levels = g.levels || [];
  const result = h('div', { class: 'ai-result', role: 'status', 'aria-live': 'polite' });
  const status = (lv) => h('td', { class: 'lv-status' }, lv.available === undefined ? h('span', { class: 'muted' }, 'Not tested') : lv.available ? badge('Available', 'published') : badge('Not available to this key', 'off'));
  const table = (rows) => h('div', { class: 'table-wrap' }, h('table', { class: 'data' }, [
    h('thead', {}, h('tr', {}, ['Level', 'Model', 'Good for', 'This key'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, rows.map((lv) => h('tr', {}, [
      h('td', { style: 'font-weight:700' }, lv.label),
      h('td', {}, h('code', {}, lv.model)),
      h('td', {}, (MODEL_LEVELS.find((m) => m.id === lv.id) || {}).blurb || ''),
      status(lv)
    ])))
  ]));
  const tableBox = h('div', {}, table(levels));
  let teamLevel = g.level || 'standard';
  const levelSel = h('select', { 'aria-label': 'Level used for writing help', onchange: async () => {
    try { await api('/api/settings', { method: 'PATCH', body: { ai_level: levelSel.value } }); teamLevel = levelSel.value; toast(`Writing help now uses ${levelSel.options[levelSel.selectedIndex].text}.`); }
    catch (err) { levelSel.value = teamLevel; fail(err); }
  } }, levels.map((l) => h('option', { value: l.id }, `${l.label} (${l.model})`)));
  levelSel.value = teamLevel;
  const levelPick = h('div', { class: 'field', style: 'max-width:420px;margin:6px 0 14px' }, [h('label', {}, 'Level used for writing help'), levelSel]);
  const testBtn = h('button', { class: 'btn btn-primary', type: 'button' }, 'Test the key');
  testBtn.onclick = async () => {
    testBtn.disabled = true; testBtn.textContent = 'Testing…';
    try {
      const r = await api('/api/assist?action=test');
      fill(result, h('div', { class: `note${r.ok ? '' : ' warn'}` }, [
        h('strong', {}, r.ok ? 'Google accepts the key. ' : `Google rejected the key${r.status ? ` (${r.status}${r.reason ? ` ${r.reason}` : ''})` : ''}. `),
        r.message
      ]));
      fill(tableBox, table(r.levels || levels));
    } catch (e) { fail(e); }
    finally { testBtn.disabled = false; testBtn.textContent = 'Test the key'; }
  };
  fill(body,
    h('section', { class: 'card' }, [
      h('h2', {}, 'Gemini writing help'),
      h('p', { class: 'sub' }, g.available
        ? 'On. Gemini helps with short pieces only: title ideas, summaries, the note in client emails, reply drafts, and tidying CRM activity into notes. Update pages are built outside the Manager from Copy prompt.'
        : g.reason === 'switched_off' ? 'Switched off (GEMINI_PAUSED is set on Vercel).' : 'Off: GEMINI_API_KEY isn’t set on the Manager’s Vercel project. Copy prompt still works.'),
      levelPick,
      tableBox,
      h('div', { class: 'btn-row start', style: 'margin-top:14px' }, [testBtn]),
      result
    ]),
    h('section', { class: 'card' }, [
      h('h2', {}, 'If the key is rejected'),
      h('ol', { class: 'steps-list' }, [
        h('li', {}, ['In ', h('a', { href: 'https://aistudio.google.com/apikey', target: '_blank', rel: 'noopener noreferrer' }, 'Google AI Studio → API keys ↗'), ', create a key. Under its restrictions, choose “Gemini API”.']),
        h('li', {}, 'Copy the whole key, with nothing before or after it.'),
        h('li', {}, 'In Vercel, open mkc-core → Settings → Environment Variables, and set GEMINI_API_KEY (Sensitive, Production) to the key.'),
        h('li', {}, 'Redeploy the Manager in Vercel, then come back here and press Test the key.')
      ]),
      h('p', { class: 'hint' }, 'To change the model behind a level without a code change, set GEMINI_MODEL_FREE, GEMINI_MODEL_STANDARD or GEMINI_MODEL_PREMIUM on Vercel. Premium costs several times more per draft than Standard.')
    ]));
}

async function settingsNotify(body, seq) {
  let d;
  try { d = await api('/api/settings'); } catch (e) { if (!stale(seq)) showError(body, e); return; }
  if (stale(seq)) return;
  const s = d.settings;
  const save = async (changes, okText) => {
    try { Object.assign(s, (await api('/api/settings', { method: 'PATCH', body: changes })).settings); toast(okText || 'Saved.'); }
    catch (err) { fail(err); settingsNotify(body, seq); }
  };
  const check = (key, label, help) => {
    const box = h('input', { type: 'checkbox', checked: Boolean(s[key]), onchange: () => save({ [key]: box.checked }) });
    return h('div', { class: 'set-row' }, [h('label', { class: 'check' }, [box, ` ${label}`]), help ? h('p', { class: 'hint' }, help) : null]);
  };
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const weekday = h('select', { onchange: () => save({ digest_weekday: Number(weekday.value) }, `Weekly summaries go out on ${DAYS[weekday.value]}s.`) }, DAYS.map((n, i) => h('option', { value: i }, n)));
  weekday.value = String(s.digest_weekday);
  const reportDay = h('select', { onchange: () => save({ report_day: Number(reportDay.value) }, 'Report day saved.') }, Array.from({ length: 28 }, (_, i) => h('option', { value: i + 1 }, String(i + 1))));
  reportDay.value = String(s.report_day);
  fill(body,
    h('section', { class: 'card' }, [
      h('h2', {}, 'Emails to clients'),
      check('notify_on_publish', 'When publishing, “Email the client’s people” starts ticked', 'Whoever publishes can still untick it. Each client person chooses in their portal: every update, a weekly summary, or none.'),
      h('div', { class: 'field', style: 'max-width:280px' }, [h('label', {}, 'Weekly summaries go out on'), weekday]),
      h('p', { class: 'hint' }, 'In the morning (New York time), to people who chose a weekly summary, listing the week’s new updates.')
    ]),
    h('section', { class: 'card' }, [
      h('h2', {}, 'Reminders and report drafts for the team'),
      check('reminders', 'Email the team when a client’s update is due or overdue', 'Goes by each client’s rhythm (client Settings tab), to the staff assigned to that client and its owner, at most every three days per client.'),
      check('work_reminders', 'Email each person their Work items that are overdue or due today', 'One email each morning (New York time) to everyone with Work items assigned to them that are overdue or due that day. Nobody with nothing due gets one.'),
      h('div', { class: 'set-row' }, h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: previewWorkEmails }, 'Preview today’s Work emails')),
      h('div', { class: 'field', style: 'max-width:280px' }, [h('label', {}, 'Monthly report drafts start on day'), reportDay]),
      h('p', { class: 'hint' }, 'For clients with “Start a monthly report draft” ticked: a draft with last month’s CRM activity in its notes, and an email to their team.')
    ]));
}

/** Who would get the morning Work email today, and what it would say. Nothing is sent. */
async function previewWorkEmails() {
  let d;
  try { d = await api('/api/settings?view=work-preview'); } catch (e) { fail(e); return; }
  const day = new Date(`${d.today}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const n = d.emails.length;
  modal({
    title: 'Morning Work emails: preview',
    sub: `${day} · nothing is sent from here`,
    body: [
      h('p', {}, [
        d.on ? 'Switched on: these go out ' : 'Switched off. If it were on, these would go out ',
        `${d.sends}, one per person.`
      ]),
      n ? null : h('div', { class: 'empty' }, 'Nobody has Work items overdue or due today, so nobody would get one.'),
      ...d.emails.map((e) => h('section', { class: 'card preview-mail' }, [
        h('p', { class: 'muted' }, `To ${e.name} <${e.email}>`),
        h('h3', {}, e.subject),
        h('p', {}, e.intro),
        h('ul', {}, e.lines.map((l) => h('li', {}, l)))
      ])),
      d.unassigned ? h('p', { class: 'hint' }, `${d.unassigned} item${d.unassigned === 1 ? ' is' : 's are'} overdue or due today with nobody assigned, so nobody is told about ${d.unassigned === 1 ? 'it' : 'them'}.`) : null,
      ...d.skipped.map((x) => h('p', { class: 'hint' }, `${x.name} has ${x.items} due but no email address that takes mail.`))
    ],
    submitLabel: 'Close',
    cancel: false,
    onSubmit: async () => {}
  });
}

const CORE_KINDS = {
  crm_leads: 'CRM · Leads', crm_pipeline: 'CRM · Pipeline', crm_contacts: 'CRM · Contacts', crm_accounts: 'CRM · Accounts', crm_tasks: 'CRM · Tasks',
  office_daily_sync: 'Office · Daily Sync', office_requests: 'Office · Requests', office_run_log: 'Office · Run Log', office_reports: 'Office · Reports',
  office_cleanup: 'Office · Clean-up Projects', office_other: 'Office · other', staff_home: 'Office · assistant’s home list', other: 'Other'
};

const coreRefresh = () => viewAdmin(document.getElementById('main'), ++state.renderSeq, 'core');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Admin Console → MKC Core → Where each list lives: ClickUp or MKC Core (sql/015, lib/leave-clickup.js). */
/** The CRM cut-over, step by step (lib/cutover.js): what MKC Core can see done, and what's left. */
function coreCutoverCard(c) {
  const mark = { done: ['✓', 'Done'], todo: ['○', 'To do'], later: ['…', 'Later'] };
  return h('section', { class: 'card', 'data-tour': 'core-cutover' }, [
    h('h2', {}, 'Retiring the CRM'),
    h('p', { class: 'sub' }, `${c.done} of ${c.total} steps done. Checked live from MKC Core each time this page opens; the last steps happen outside it.`),
    h('ol', { class: 'cut-steps' }, c.steps.map((s) => h('li', { class: `cut-${s.state}` }, [
      h('span', { class: 'cut-mark', 'aria-label': mark[s.state][1] }, mark[s.state][0]),
      h('div', {}, [h('b', {}, s.title), h('div', { class: 'muted' }, s.detail)])
    ])))
  ]);
}

/** The CRM's lists, off ClickUp in one press (lib/leave-clickup.js leaveCrm). */
function coreLeaveCrmBox(left) {
  return h('div', { class: 'note core-leave-crm', 'data-tour': 'core-leave-crm' }, [
    h('div', {}, [h('b', {}, 'Take the CRM off ClickUp'), h('p', {}, `${left.map((l) => (CORE_KINDS[l.kind] || l.name).replace(/^CRM · /, '')).join(', ')} still ${left.length === 1 ? 'lives' : 'live'} in ClickUp, so new entries are made there too.`)]),
    h('button', { class: 'btn btn-primary', type: 'button', onclick: () => modal({
      title: 'Take the CRM off ClickUp?',
      sub: `${plural(left.reduce((n, l) => n + l.records, 0), 'record')} in ${plural(left.length, 'list')}. It takes a minute or two.`,
      body: [h('ul', { class: 'core-move-list' }, [
        h('li', {}, 'New leads, contacts, deals and tasks are made in MKC Core only. The site forms and bookings keep working.'),
        h('li', {}, 'The old MKC CRM app stops being up to date. Everyone works in MKC Core from now on.'),
        h('li', {}, 'ClickUp keeps its copy as it is today, as the archive.'),
        h('li', {}, 'You can move a list back at any time, from the table below.')
      ])],
      submitLabel: 'Take It Off ClickUp',
      onSubmit: async () => {
        const r = await api('/api/core-sync', { method: 'POST', body: { op: 'leave_crm' } });
        coreRefresh();
        if (!r.done) throw new Error(`${r.moved.length ? `${r.moved.join(', ')} moved. ` : ''}${r.why} Press the button again to carry on.`);
        toast('The CRM lives in MKC Core now.');
      }
    }) }, 'Take It Off ClickUp…')
  ]);
}

function coreHomesCard(d) {
  const ready = Boolean(d.homes_ready);
  const changes = (l) => {
    if (l.home === 'core') return l.kept ? `${l.kept} kept here` : '—';
    const parts = [l.waiting ? `${l.waiting} waiting` : '', l.failed ? `${l.failed} refused` : ''].filter(Boolean);
    return parts.join(', ') || '—';
  };
  const row = (l) => h('tr', {}, [
    h('td', { class: 'primary-cell' }, [
      h('div', {}, [l.name, l.active ? null : [' ', badge('No longer in ClickUp', 'off')]].flat()),
      h('div', { class: 'muted cl-small' }, CORE_KINDS[l.kind] || l.kind)
    ]),
    h('td', {}, String(l.records)),
    h('td', {}, l.home === 'core'
      ? [badge('MKC Core', 'published'), h('div', { class: 'muted cl-small' }, `since ${fmtDate(l.left_clickup_at)}${l.left_by ? ` · ${l.left_by}` : ''}`)]
      : badge('ClickUp', 'draft')),
    h('td', {}, changes(l)),
    h('td', {}, l.last_clickup_change ? fmtDate(l.last_clickup_change) : '—'),
    h('td', { class: 'core-home-actions' }, !ready ? null : l.home === 'core'
      ? [
        l.strays ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => coreStraysDialog(l) }, plural(l.strays, 'ClickUp edit')) : null,
        h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => coreRejoinDialog(l) }, 'Back to ClickUp…')
      ]
      : l.active ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => coreLeaveDialog(l) }, 'Move off ClickUp…') : null)
  ]);
  const moved = d.lists.filter((l) => l.home === 'core').length;
  return h('section', { class: 'card', 'data-tour': 'core-homes' }, [
    h('h2', {}, 'Where each list lives'),
    h('p', { class: 'sub' }, ready
      ? 'A list lives in ClickUp until you move it here. Once it lives in MKC Core, it isn’t copied from ClickUp any more and changes made here stay here; ClickUp keeps its copy as an archive. Lists move one at a time, and each move can be undone.'
      : 'Every list lives in ClickUp and is copied here. Moving lists off ClickUp, one at a time, switches on once migration 015 is applied.'),
    ready && d.lists.length ? h('p', {}, `${moved} of ${plural(d.lists.filter((l) => l.active || l.home === 'core').length, 'list')} ${moved === 1 ? 'lives' : 'live'} in MKC Core. ClickUp can drop to its Free plan once the CRM and Digital Team lists have all moved.`) : null,
    d.lists.length
      ? h('div', { class: 'table-wrap' }, h('table', { class: 'data' }, [
        h('thead', {}, h('tr', {}, ['List', 'Records', 'Lives in', 'Changes', 'Last change in ClickUp', ''].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, d.lists.map(row))
      ]))
      : h('p', { class: 'muted' }, 'No lists yet.')
  ]);
}

const REFUSED_WORDS = { status: 'Status', priority: 'Priority', due: 'Due date', next_action: 'Next action date', note: 'Activity note', name: 'Name', description: 'Details', field: 'Field' };

/** The Sales changes ClickUp refused: each with its record, to send again or drop (lib/outbox.js). */
/* Bring a whole ClickUp space into Work (lib/space-import.js). The card loads itself, and while an
 * import is running it asks the server for another pass until it's done or the card is gone. */
function coreImportCard() {
  const box = h('div', {}, h('div', { class: 'loading' }, 'Loading…'));
  const card = h('section', { class: 'card', 'data-tour': 'core-import' }, [
    h('h2', {}, 'Bring a ClickUp space into Work'),
    h('p', { class: 'sub' }, 'Copies a whole ClickUp space into a private Work space: its folders, lists, tasks and sub-tasks with their statuses, dates, assignees, custom fields, checklists and comments. It only reads ClickUp, and runs on MKC Core’s server in the background, so you can close this page. Files and Docs stay in ClickUp.'),
    box
  ]);
  const n = (v) => Number(v || 0).toLocaleString('en-US');
  let d = null;
  let pumping = false;
  const act = async (body, msg) => {
    try { const r = await api('/api/space-import', { method: 'POST', body }); if (msg) toast(msg); return r; }
    catch (e) { fail(e); return null; }
  };
  const load = async () => {
    try { d = await api('/api/space-import'); } catch (e) { fill(box, h('p', { class: 'wk-warn' }, (e && e.message) || 'Couldn’t load.')); return; }
    draw();
    pump();
  };
  // One pass after another while something is running and this card is still on the page.
  const pump = async () => {
    if (pumping) return;
    pumping = true;
    try {
      while (card.isConnected) {
        const job = (d.jobs || []).find((j) => ['queued', 'running'].includes(j.status));
        if (!job) break;
        let r;
        try { r = await api('/api/space-import', { method: 'POST', body: { op: 'run', id: job.id } }); }
        catch { await new Promise((res) => setTimeout(res, 15000)); continue; }
        d.jobs = d.jobs.map((j) => (j.id === r.job.id ? r.job : j));
        if (card.isConnected) draw();
        if (r.job.status === 'done') toast(`${r.job.name} is in Work.`);
      }
    } finally { pumping = false; }
  };
  const words = { queued: 'Waiting to start', running: 'Bringing it in', done: 'In Work', failed: 'Stopped', cancelled: 'Cancelled' };
  const jobRow = (j) => {
    const c = j.counts || {};
    const live = ['queued', 'running'].includes(j.status);
    const parts = [
      c.lists ? `${n(c.lists)} list${c.lists === 1 ? '' : 's'}` : null,
      c.items || c.subitems ? `${n((c.items || 0) + (c.subitems || 0))} new item${(c.items || 0) + (c.subitems || 0) === 1 ? '' : 's'}${c.subitems ? ` (${n(c.subitems)} sub-item${c.subitems === 1 ? '' : 's'})` : ''}` : null,
      c.updated ? `${n(c.updated)} updated` : null,
      c.same ? `${n(c.same)} unchanged` : null,
      c.kept ? `${n(c.kept)} kept as edited in MKC Core` : null,
      c.comments ? `${n(c.comments)} comment${c.comments === 1 ? '' : 's'}` : null,
      c.checklist ? `${n(c.checklist)} checklist line${c.checklist === 1 ? '' : 's'}` : null
    ].filter(Boolean);
    const where = j.status === 'queued' ? 'Starts within a few minutes.'
      : j.phase === 'lists' && live ? `List ${n(Math.min(j.listsDone + 1, j.listsTotal))} of ${n(j.listsTotal)}.`
      : j.phase === 'comments' && live ? `Lists done. Comments for ${j.commentsLeft >= 1000 ? '1,000+' : n(j.commentsLeft)} item${j.commentsLeft === 1 ? '' : 's'} to go.`
      : j.status === 'done' && j.finishedAt ? `Finished ${fmtDate(j.finishedAt)}.` : '';
    const notes = [
      c.assignees_unmatched ? `${n(c.assignees_unmatched)} assignment${c.assignees_unmatched === 1 ? '' : 's'} left off: those ClickUp people aren’t in MKC Core (matched by email).` : null,
      c.fields_skipped ? `${n(c.fields_skipped)} custom field${c.fields_skipped === 1 ? '' : 's'} stayed in ClickUp (people, relationship, formula and file fields).` : null,
      c.lists_elsewhere ? `${n(c.lists_elsewhere)} list${c.lists_elsewhere === 1 ? ' is' : 's are'} already in another Work space, and stayed there.` : null,
      j.error ? `${j.status === 'failed' ? 'It stopped' : 'Last try'}: ${j.error}` : null
    ].filter(Boolean);
    const fresh = h('input', { type: 'checkbox', checked: j.keepFresh });
    fresh.onchange = async () => { const r = await act({ op: 'fresh', id: j.id, on: fresh.checked }, fresh.checked ? 'It will bring in ClickUp’s changes every night.' : 'Nightly changes are off.'); if (!r) fresh.checked = !fresh.checked; };
    return h('div', { class: 'imp-row' }, [
      h('div', { class: 'imp-head' }, [
        h('strong', {}, j.name || 'ClickUp space'), ' ',
        badge(j.membersOnly ? 'Members only' : 'Private', 'archived'), ' ',
        badge(words[j.status] || j.status, j.status === 'done' ? 'published' : j.status === 'failed' ? 'off' : 'draft')
      ]),
      live && j.listsTotal ? h('progress', { max: j.listsTotal + 1, value: j.phase === 'comments' ? j.listsTotal + 0.5 : j.listsDone, 'aria-label': 'How far along it is' }) : null,
      h('p', {}, [where, parts.length ? ` ${parts.join(' · ')}.` : '']),
      ...notes.map((t) => h('p', { class: 'hint' }, t)),
      h('div', { class: 'imp-actions' }, [
        j.space && !j.space.archived ? h('a', { class: 'btn btn-secondary btn-sm', href: `#/work/s/${j.space.id}` }, 'Open in Work') : null,
        !live ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async () => { if (await act({ op: 'again', id: j.id }, 'Bringing in what changed in ClickUp…')) load(); } }, j.status === 'done' ? 'Bring In Changes' : 'Try Again') : null,
        live ? h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: async () => { if (await act({ op: 'cancel', id: j.id }, 'Stopped. What came over stays in Work.')) load(); } }, 'Stop') : null,
        h('label', { class: 'check-row imp-fresh' }, [fresh, ' Bring in ClickUp’s changes every night'])
      ])
    ]);
  };
  const startDialog = () => {
    const pick = h('select', {}, d.spaces.map((s) => h('option', { value: s.id }, s.name)));
    const name = h('input', { type: 'text', maxlength: 80, placeholder: 'Same as in ClickUp' });
    const only = h('input', { type: 'checkbox', checked: true });
    const fresh = h('input', { type: 'checkbox' });
    const ROLE = { super_admin: 'Super admin', manager: 'Manager', account_manager: 'Account manager', supervisor: 'Supervisor', assistant: 'Assistant' };
    const boxes = d.people.map((p) => {
      const input = h('input', { type: 'checkbox', value: p.id, checked: p.id === d.me, disabled: p.id === d.me || null });
      const row = h('label', { class: 'check-row' }, [input, ` ${p.name} `, h('span', { class: 'muted' }, p.id === d.me ? 'You' : ROLE[p.role] || '')]);
      row.dataset.role = p.role;
      return row;
    });
    const show = () => { for (const r of boxes.filter((b) => b.dataset.role === 'super_admin')) r.hidden = !only.checked; };
    only.onchange = show;
    show();
    modal({
      title: 'Bring a ClickUp space in',
      sub: 'It becomes a private Work space with the same folders and lists. Nothing changes in ClickUp.',
      body: [
        h('div', { class: 'form-grid' }, [field('ClickUp space', pick), field('Name in Work', name, null, '(optional)')]),
        h('label', { class: 'check-row' }, [only, ' Members only: just the people ticked below see it. Other super admins don’t, anywhere in MKC Core. Unticked, every super admin sees it.']),
        h('fieldset', { class: 'field imp-who' }, [h('legend', {}, 'Who is on it'), h('div', { class: 'wk-people' }, boxes)]),
        h('label', { class: 'check-row' }, [fresh, ' Keep bringing in ClickUp’s changes every night, until I switch it off. Anything edited in MKC Core is kept.'])
      ],
      submitLabel: 'Bring It In',
      onSubmit: async () => {
        const members = boxes.filter((b) => !b.hidden).map((b) => b.querySelector('input')).filter((i) => i.checked).map((i) => i.value);
        await api('/api/space-import', { method: 'POST', body: { op: 'start', space: pick.value, name: name.value, membersOnly: only.checked, members, keepFresh: fresh.checked } });
        toast('Started. It runs in the background; this card shows how far it is.');
        load();
      }
    });
  };
  function draw() {
    if (!d.ready) { fill(box, h('p', { class: 'wk-warn' }, 'This switches on once the database change (sql/028) is applied.')); return; }
    fill(box,
      d.connected ? null : h('div', { class: 'note warn' }, 'ClickUp isn’t connected (CLICKUP_API_TOKEN), so nothing can be brought in.'),
      d.jobs.length ? h('div', { class: 'imp-list' }, d.jobs.map(jobRow)) : h('p', { class: 'muted' }, 'Nothing brought in yet.'),
      d.spacesError ? h('p', { class: 'hint' }, d.spacesError) : null,
      h('div', { class: 'btn-row start' }, [
        h('button', { class: 'btn btn-primary', type: 'button', disabled: !d.connected || !d.spaces.length || null, onclick: startDialog }, 'Bring a Space In'),
        d.connected && !d.spaces.length && !d.spacesError ? h('span', { class: 'muted' }, 'Every ClickUp space you can bring in is already here.') : null
      ]));
  }
  load();
  return card;
}

function coreRefusedList(rows) {
  const act = (op, id, btn, done) => async () => {
    btn.disabled = true;
    try {
      const r = await api('/api/core-sync', { method: 'POST', body: { op, id } });
      toast(done(r), r.state === 'failed' ? 'err' : undefined);
      viewAdmin(document.getElementById('main'), ++state.renderSeq, 'core');
    } catch (e) { fail(e); btn.disabled = false; }
  };
  return h('div', { class: 'core-refused', 'data-tour': 'core-refused' }, [
    h('h3', {}, 'Refused by ClickUp'),
    h('p', { class: 'hint' }, 'MKC Core shows ClickUp’s version of these. Try again sends the change once more, from the start; Drop lets ClickUp’s version stand.'),
    h('ul', { class: 'wk-list' }, rows.map((r) => {
      const retry = h('button', { class: 'btn btn-secondary btn-sm', type: 'button' }, 'Try again');
      const drop = h('button', { class: 'btn btn-link btn-sm', type: 'button' }, 'Drop');
      retry.onclick = act('refused_retry', r.id, retry, (x) => (x.state === 'sent' ? 'Sent to ClickUp.' : x.state === 'failed' ? `ClickUp refused it again: ${x.error || 'no reason given'}` : 'Sent again; ClickUp gets it as soon as it answers.'));
      drop.onclick = act('refused_drop', r.id, drop, () => 'Dropped. ClickUp’s version stands.');
      const what = r.change === 'field' ? `${r.label || 'A field'}` : REFUSED_WORDS[r.change] || r.change;
      const rec = r.record ? (r.record.key ? h('a', { href: `#/${r.record.key}/${encodeURIComponent(r.record.id)}` }, r.record.name) : r.record.name) : 'a record MKC Core no longer has';
      return h('li', {}, [
        h('span', {}, [`${what} on `, rec, r.record && r.record.list ? h('span', { class: 'muted' }, ` (${r.record.list})`) : null, h('br'), h('small', { class: 'muted' }, `${fmtDate(r.at)} · ${r.error || 'No reason given'}`)]),
        h('span', { class: 'btn-row' }, [retry, drop])
      ]);
    }))
  ]);
}

/** Admin Console → MKC Core → Connections: keys other MKC services use to call MKC Core (sql/017, lib/api-keys.js). */
function coreKeysCard(d) {
  const k = d.keys || { ready: false, keys: [] };
  return h('section', { class: 'card', 'data-tour': 'core-keys' }, [
    h('h2', {}, 'Connections'),
    h('p', { class: 'sub' }, k.ready
      ? 'Keys other MKC services use to reach MKC Core. A key is shown once, when it is made; MKC Core keeps only a fingerprint of it.'
      : 'Keys for other MKC services switch on once migration 017 is applied.'),
    k.ready ? h('ul', { class: 'core-keys' }, k.keys.map((x) => h('li', { class: 'core-key' }, [
      h('div', {}, [
        h('div', { class: 'primary-cell' }, x.label),
        h('div', { class: 'muted cl-small' }, x.what),
        h('div', { class: 'cl-small' }, x.live
          ? `Key ending ${x.live.hint}, made ${fmtDate(x.live.created_at)} · ${x.live.last_used_at ? `last used ${fmtDate(x.live.last_used_at)}` : 'not used yet'}`
          : 'No key yet.')
      ]),
      h('div', { class: 'btn-row' }, [
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => coreKeyMake(x) }, x.live ? 'Make a new key…' : 'Make a key…'),
        x.live ? h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => coreKeyRevoke(x) }, 'Revoke…') : null
      ])
    ]))) : null
  ]);
}

function coreKeyMake(x) {
  modal({
    title: `Make a ${x.label} key?`,
    sub: x.what,
    body: [
      h('p', {}, 'MKC Core shows the key once, on the next screen. Copy it straight into its place:'),
      h('p', { class: 'note' }, x.where),
      x.live ? h('div', { class: 'note warn' }, `The key ending ${x.live.hint} stops working as soon as this one is made.`) : null
    ],
    submitLabel: 'Make the key',
    onSubmit: async () => {
      const r = await api('/api/core-sync', { method: 'POST', body: { op: 'key_create', purpose: x.purpose } });
      const box = h('input', { type: 'text', readonly: true, value: r.key, class: 'core-key-value', 'aria-label': `${x.label} key` });
      const copy = h('button', { class: 'btn btn-primary btn-sm', type: 'button' }, 'Copy');
      copy.onclick = async () => {
        try { await navigator.clipboard.writeText(r.key); copy.textContent = 'Copied'; } catch { box.select(); }
      };
      setTimeout(() => modal({
        title: `${x.label} key`,
        sub: 'Shown once. Copy it now; MKC Core can’t show it again.',
        body: [h('div', { class: 'core-key-show' }, [box, copy]), h('p', { class: 'note' }, r.where)],
        submitLabel: 'Done',
        cancel: false,
        onSubmit: async () => { coreRefresh(); }
      }), 0);
    }
  });
}

function coreKeyRevoke(x) {
  modal({
    title: `Revoke the ${x.label} key?`,
    sub: `The key ending ${x.live.hint} stops working at once.`,
    body: [h('p', {}, x.purpose === 'crm-intake' ? 'The CRM’s intake goes back to writing into ClickUp until a new key is in place.' : 'The service that uses it can’t reach MKC Core until a new key is in place.')],
    submitLabel: 'Revoke',
    onSubmit: async () => {
      await api('/api/core-sync', { method: 'POST', body: { op: 'key_revoke', purpose: x.purpose } });
      toast(`${x.label} key revoked.`);
      coreRefresh();
    }
  });
}

function coreLeaveDialog(l) {
  const crm = String(l.kind).startsWith('crm_');
  const office = String(l.kind).startsWith('office_') || l.kind === 'staff_home';
  modal({
    title: `Move ${l.name} off ClickUp?`,
    sub: `${plural(l.records, 'record')}${l.last_clickup_change ? ` · last changed in ClickUp ${fmtDate(l.last_clickup_change)}` : ''}`,
    body: [
      h('ul', { class: 'core-move-list' }, [
        h('li', {}, 'MKC Core stops copying it from ClickUp, and changes made here stay here.'),
        h('li', {}, 'ClickUp keeps the list as it is now, as the archive.'),
        h('li', {}, 'An edit someone still makes in ClickUp isn’t copied. It shows here as a ClickUp edit, for you to bring in or dismiss.'),
        h('li', {}, 'You can move it back. Changes made here in the meantime are then sent to ClickUp.')
      ]),
      crm ? h('div', { class: 'note' }, 'The old MKC CRM app still reads and writes this list in ClickUp. Once it moves, the team works on it in MKC Core’s Sales screens.') : null,
      office ? h('div', { class: 'note warn' }, 'The MKC office’s assistants file into this list in ClickUp until the office’s routing map points at MKC Core. Switch the office first, or their work waits here as ClickUp edits.') : null,
      l.waiting ? h('div', { class: 'note warn' }, `${plural(l.waiting, 'change')} to this list still ${l.waiting === 1 ? 'waits' : 'wait'} to reach ClickUp. Copy now sends them; then move the list.`) : null,
      l.failed ? h('p', { class: 'hint' }, `ClickUp refused ${plural(l.failed, 'earlier change')}; ${l.failed === 1 ? 'it stays' : 'they stay'} as shown on each record.`) : null
    ],
    submitLabel: 'Move off ClickUp',
    onSubmit: async () => {
      const r = await api('/api/core-sync', { method: 'POST', body: { op: 'leave', list: l.id } });
      toast(`${r.list.name} now lives in MKC Core.`);
      coreRefresh();
    }
  });
}

function coreRejoinDialog(l) {
  modal({
    title: `Move ${l.name} back to ClickUp?`,
    sub: `In MKC Core since ${fmtDate(l.left_clickup_at)}`,
    body: [
      h('p', {}, l.kept
        ? `MKC Core sends the ${plural(l.kept, 'change')} made here since then to ClickUp, then copies the list from ClickUp again, every night and as it changes.`
        : 'Nothing was changed here since it moved. MKC Core copies the list from ClickUp again, every night and as it changes.'),
      l.strays ? h('p', {}, `The ${plural(l.strays, 'edit')} made in ClickUp meanwhile ${l.strays === 1 ? 'comes' : 'come'} in with the next copy, under the changes made here.`) : null,
      l.made_here ? h('div', { class: 'note' }, `${plural(l.made_here, 'record')} made in MKC Core since then ${l.made_here === 1 ? 'stays' : 'stay'} here only: ClickUp never had ${l.made_here === 1 ? 'it' : 'them'}.`) : null
    ],
    submitLabel: 'Move back to ClickUp',
    onSubmit: async () => {
      const r = await api('/api/core-sync', { method: 'POST', body: { op: 'rejoin', list: l.id } });
      toast(`${r.list.name} lives in ClickUp again${r.released ? `; ${plural(r.released, 'change')} on the way there` : ''}.`);
      coreRefresh();
    }
  });
}

async function coreStraysDialog(l) {
  let d;
  try { d = await api(`/api/core-sync?view=strays&list=${encodeURIComponent(l.id)}`); } catch (e) { fail(e); return; }
  let changed = false;
  const line = (s) => {
    const result = h('span', { class: 'muted' });
    const act = async (action, btns) => {
      btns.forEach((b) => { b.disabled = true; });
      try {
        await api('/api/core-sync', { method: 'POST', body: { op: 'stray', id: s.id, action } });
        changed = true;
        btns.forEach((b) => b.remove());
        result.textContent = action === 'bring' ? 'Brought in' : 'Dismissed';
      } catch (e) { btns.forEach((b) => { b.disabled = false; }); fail(e); }
    };
    const bring = h('button', { class: 'btn btn-primary btn-sm', type: 'button', title: 'Copy ClickUp’s version here. Changes made in MKC Core since the move stay on top.' }, 'Bring in');
    const dismiss = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', title: 'Keep MKC Core as it is.' }, 'Dismiss');
    bring.onclick = () => act('bring', [bring, dismiss]);
    dismiss.onclick = () => act('dismiss', [bring, dismiss]);
    return h('li', { class: 'core-stray' }, [
      h('div', {}, [
        h('div', { class: 'primary-cell' }, s.name || 'A task made in ClickUp after the move'),
        h('div', { class: 'muted cl-small' }, `${s.what}${s.times > 1 ? ` · ${s.times} times` : ''} · ${fmtDate(s.last_seen_at)} · `, ),
        h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', class: 'cl-small' }, 'Open in ClickUp ↗')
      ]),
      h('div', { class: 'btn-row' }, [bring, dismiss, result])
    ]);
  };
  const close = modal({
    title: `ClickUp edits to ${d.list.name}`,
    sub: 'Made in ClickUp after the list moved to MKC Core. Nothing is copied until you decide.',
    body: [
      d.open.length ? h('ul', { class: 'core-strays' }, d.open.map(line)) : h('p', { class: 'muted' }, 'None waiting.'),
      d.handled.length ? h('details', {}, [
        h('summary', {}, `Handled (${d.handled.length})`),
        h('ul', { class: 'core-strays' }, d.handled.map((s) => h('li', { class: 'core-stray' }, [
          h('div', {}, [h('div', {}, s.name || s.clickup_id), h('div', { class: 'muted cl-small' }, `${s.what} · ${{ brought: 'brought in', dismissed: 'dismissed', rejoined: 'came back with the list' }[s.resolution] || s.resolution} ${fmtDate(s.resolved_at)}`)])
        ])))
      ]) : null
    ],
    submitLabel: 'Close',
    cancel: false,
    onSubmit: async () => { if (changed) coreRefresh(); }
  });
  return close;
}

/** Admin Console → MKC Core: the copy of ClickUp work, its webhooks and the office door. */
async function settingsCore(body, seq) {
  let d;
  try { d = await api('/api/core-sync'); } catch (e) { if (!stale(seq)) showError(body, e); return; }
  if (stale(seq)) return;
  const last = (d.runs || [])[0];
  const c = (last && last.counts) || {};
  const runWords = { ok: 'Complete', partial: 'Partly done', failed: 'Failed', running: 'Running' };
  const runBadge = (st) => badge(runWords[st] || st, st === 'ok' ? 'published' : st === 'failed' ? 'off' : 'draft');
  const copyBtn = h('button', { class: 'btn btn-primary', type: 'button', disabled: !d.connected }, 'Copy now');
  const hookBtn = h('button', { class: 'btn btn-secondary', type: 'button', disabled: !d.connected }, d.webhooks.hooks.length ? 'Check webhooks' : 'Connect webhooks');
  const busy = async (btn, label, fn) => {
    const was = btn.textContent;
    btn.disabled = true; btn.textContent = label;
    try { await fn(); viewAdmin(document.getElementById('main'), ++state.renderSeq, 'core'); }
    catch (e) { fail(e); btn.disabled = false; btn.textContent = was; }
  };
  copyBtn.onclick = () => busy(copyBtn, 'Copying…', async () => {
    const r = await api('/api/core-sync', { method: 'POST', body: { op: 'run' } });
    const k = r.counts || {};
    const o = r.outbox || {};
    toast(`${o.sent ? `Sent ${o.sent} Sales ${o.sent === 1 ? 'change' : 'changes'} to ClickUp. ` : ''}Copied ${k.lists || 0} lists and ${k.tasks || 0} tasks${k.commentTasksLeft ? `; comments for ${k.commentTasksLeft} tasks wait for the next pass` : ''}.`);
  });
  hookBtn.onclick = () => busy(hookBtn, 'Checking…', async () => {
    const r = await api('/api/core-sync', { method: 'POST', body: { op: 'webhooks' } });
    const made = r.hooks.filter((x) => x.status !== 'kept').length;
    toast(made ? `ClickUp now sends changes for ${r.hooks.length} lists and folders (${made} set up just now).` : 'All webhooks are healthy.');
  });
  const crmLeft = d.homes_ready ? d.lists.filter((l) => /^crm_/.test(l.kind) && l.active && l.home !== 'core') : [];
  fill(body,
    crmLeft.length ? coreLeaveCrmBox(crmLeft) : null,
    h('section', { class: 'card' }, [
      h('h2', {}, 'Copy of ClickUp work'),
      h('p', { class: 'sub' }, d.outbox && d.outbox.ready
        ? 'MKC’s own database keeps the CRM lists and the MKC office’s team lists, with every comment. Changes made in Sales are saved here first and sent on to ClickUp; changes made in ClickUp follow within seconds through webhooks, and a full pass runs every night after the Frontrow sync.'
        : 'MKC’s own database keeps a copy of the CRM lists and the MKC office’s team lists, with every comment. ClickUp is still where changes are made; the copy follows within seconds through webhooks, and a full pass runs every night after the Frontrow sync.'),
      d.outbox && d.outbox.ready && (d.outbox.waiting || d.outbox.failed)
        ? h('div', { class: `note${d.outbox.failed ? ' warn' : ''}` }, `${d.outbox.waiting ? `${d.outbox.waiting} Sales ${d.outbox.waiting === 1 ? 'change is' : 'changes are'} waiting to reach ClickUp; Copy now sends them. ` : ''}${d.outbox.failed ? `ClickUp refused ${d.outbox.failed} ${d.outbox.failed === 1 ? 'change' : 'changes'}; they’re listed below.` : ''}`)
        : null,
      (d.refused || []).length ? coreRefusedList(d.refused) : null,
      d.connected ? null : h('div', { class: 'note warn' }, 'ClickUp isn’t connected (CLICKUP_API_TOKEN), so nothing can be copied.'),
      last
        ? h('p', {}, [runBadge(last.status), ' ', `Last pass ${fmtDate(last.started_at)}: ${c.lists || 0} lists, ${c.tasks || 0} tasks, ${c.comments || 0} comments (${c.logs || 0} activity lines)${c.gone ? `, ${c.gone} no longer in ClickUp` : ''}.`,
          c.commentTasksLeft ? ` Comments for ${c.commentTasksLeft} tasks wait for the next pass.` : '', last.error ? ` ${last.error}` : ''])
        : h('p', { class: 'muted' }, 'Nothing copied yet. Copy now makes the first copy; it can take a few minutes, and the comments of a large workspace come over a few passes.'),
      h('div', { class: 'btn-row start' }, [copyBtn, hookBtn])
    ]),
    d.cutover ? coreCutoverCard(d.cutover) : null,
    coreHomesCard(d),
    coreImportCard(),
    coreKeysCard(d),
    h('section', { class: 'card' }, [
      h('h2', {}, 'Live changes and the office door'),
      h('p', {}, d.webhooks.hooks.length
        ? `ClickUp sends changes for ${d.webhooks.hooks.length} lists and folders${d.webhooks.checked_at ? ` (checked ${fmtDate(d.webhooks.checked_at)})` : ''}.${d.lastEvent ? ` Last change arrived ${fmtDate(d.lastEvent)}.` : ''}`
        : 'Webhooks aren’t connected yet, so the copy only refreshes every night. Connect webhooks fixes that; the nightly job also checks them.'),
      h('p', {}, d.officeDoor
        ? 'The MKC office’s door is open: the office can read the copy and make the changes MK approves.'
        : 'The MKC office’s door is closed until OFFICE_CORE_KEY is set on this Vercel project (and the same value on the office’s).')
    ]));
}

async function settingsMap(body, seq) {
  let d;
  try { d = await api('/api/system-map'); } catch (e) { if (!stale(seq)) showError(body, e); return; }
  if (stale(seq)) return;
  const frame = h('iframe', { class: 'map-frame', title: 'Frontrow backend map' });
  frame.srcdoc = d.html;
  const prompt = h('textarea', { class: 'code', readonly: true, rows: 10, 'aria-label': 'Update prompt' });
  prompt.value = d.prompt;
  const download = () => {
    const url = URL.createObjectURL(new Blob([d.html], { type: 'text/html' }));
    const a = h('a', { href: url, download: `frontrow-backend-map-${d.checked}.html` });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  const print = () => {
    try { frame.contentWindow.focus(); frame.contentWindow.print(); }
    catch { toast('Download the HTML, open it, then print it to PDF.', 'err'); }
  };
  fill(body,
    h('section', { class: 'card' }, [
      h('div', { class: 'map-head' }, [
        h('div', {}, [h('h2', {}, 'Frontrow backend map'), h('p', { class: 'sub' }, `How the apps, database and outside services connect. Checked against the code on ${clDate(d.checked)}.`)]),
        h('div', { class: 'btn-row' }, [
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: download }, 'Download HTML'),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: print }, 'Save as PDF')
        ])
      ]),
      frame
    ]),
    h('section', { class: 'card' }, [
      h('h2', {}, 'Update the map with AI'),
      h('p', { class: 'sub' }, 'Paste this into Claude (or another AI that can read the GitHub repo) after a change to Frontrow’s setup. It reads the code, updates the map’s data and runs the check that keeps the map honest.'),
      prompt,
      h('div', { class: 'btn-row start', style: 'margin-top:10px' }, [copyButton(d.prompt, 'Copy prompt')])
    ]));
}

boot();
