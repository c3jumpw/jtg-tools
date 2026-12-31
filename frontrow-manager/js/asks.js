/* What needs someone's input, one question to a card (MK, Dec 22: "items
 * requiring input need to be more easily fed to the external party (we have
 * to be objective with this tool)"). The same card sits on the task and in My
 * Work › Needs Input. It says who asks, who it waits on, and what to decide,
 * with the choices to tap. A question can be passed to someone outside by a
 * private link (ask.html); their reply comes back to the card, where the team
 * uses it or not. The server is lib/asks.js. */

import { parse, render } from './richtext.js';
import { readAsk, needOf, plainTitle, waited, dueText, whenText } from './notes.js';
import { icon, withIcon } from './icons.js';
import { avatarColor } from './people.js';
import { siteCard } from './site-requests.js';

/* ---------- days ---------- */

const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayFrom = (n, from = new Date()) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + n);
/** The days worth one tap: today, tomorrow, then Friday or Monday when they are neither. */
export function quickDays(now = new Date(), { today = true } = {}) {
  const out = [];
  if (today) out.push({ day: isoOf(now), label: 'Today' });
  out.push({ day: isoOf(dayFrom(1, now)), label: 'Tomorrow' });
  for (const [wd, name] of [[5, 'Friday'], [1, 'Monday']]) {
    const n = (wd - now.getDay() + 7) % 7;
    if (n > 1) out.push({ day: isoOf(dayFrom(n, now)), label: name });
  }
  return out;
}
/** A day in words: today, tomorrow, Friday, Jan 6. */
export function dayWords(day, now = new Date()) {
  const [y, m, d] = String(day).slice(0, 10).split('-').map(Number);
  const at = new Date(y, m - 1, d);
  const n = Math.round((at - dayFrom(0, now)) / 864e5);
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n > 1 && n < 7 ? at.toLocaleDateString('en-US', { weekday: 'long' }) : at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
/** Words that say the person will do it: "I'll send the draft", "Yes, let me handle it". */
export const soundsMine = (text) => /(^|[\s,.;:–—-])(i[’']ll|i will|i[’']m going to|i am going to|let me|leave it (to|with) me|i[’']ve got (it|this)|i got (it|this))\b/i.test(String(text || '')) && !/\bi[’']ll (take|go with|have|pick|choose|pass)\b|\blet me know\b/i.test(String(text || ''));

const DONE_WORD = { answered: 'Answered', approved: 'Yes', denied: 'No', skipped: 'Skipped', resolved: 'Nothing needed' };

/** A round initial: tinted for an assistant, coloured for a person, outlined for someone outside. */
export function face(x, who, kind = 'person') {
  const letter = String(who || '?').trim()[0]?.toUpperCase() || '?';
  return x.h('span', { class: `nt-face nt-${kind}`, style: kind === 'person' ? `background:${avatarColor(who)}` : null, 'aria-hidden': 'true' }, letter);
}

/** Words that may hold links and bold, on one line's worth of elements. */
export function words(x, text) { return x.h('div', { class: 'rt nt-words' }, render(x.h, parse(text))); }

const post = (x, body) => x.api('/api/work', { method: 'POST', body });

/**
 * An email an assistant wrote (sql/039 hub_email): who it's from, who gets it
 * and every word, with Send It and Don't Send side by side. It can be changed
 * first. Nothing goes to a client without this.
 */
function mailCard(x, a, { onDone } = {}) {
  const { h, toast } = x;
  const m = a.email;
  const age = waited(a.asked_at);
  let busy = false, subject = null, body = null;
  const note = h('input', { type: 'text', maxlength: 300, placeholder: `Tell ${a.by.name} why (optional)`, 'aria-label': 'Why not' });
  const noteRow = h('div', { class: 'ask-write', hidden: true }, note);
  const act = async (action, button) => {
    if (busy) return;
    busy = true;
    card.classList.add('ask-busy');
    button.setAttribute('aria-busy', 'true');
    try {
      await x.api('/api/messages', { method: 'POST', body: { op: 'email-decide', id: a.id, action, ...(action === 'send' && body ? { subject: subject.value, body: body.value } : {}), ...(action === 'decline' ? { note: note.value } : {}) } });
      toast(action === 'send' ? `Sent to ${m.to}.` : 'Not sent.');
      if (onDone) onDone({ id: a.id, action: action === 'send' ? 'approve' : 'deny', text: '', kept: false });
    } catch (e) {
      busy = false;
      card.classList.remove('ask-busy');
      button.removeAttribute('aria-busy');
      trouble.textContent = (e && e.message) || 'That didn’t go through. Try again.';
      trouble.hidden = false;
    }
  };
  const words = h('div', { class: 'ask-mail-body' }, m.body);
  const title = h('p', { class: 'ask-mail-subject' }, m.subject);
  const long = m.body.length > 700 || m.body.split('\n').length > 14;
  if (long) words.classList.add('ask-mail-cut');
  const all = long ? h('button', { class: 'ask-small', type: 'button', onclick: () => { words.classList.remove('ask-mail-cut'); all.remove(); } }, 'Show the whole email') : null;
  const change = h('button', { class: 'ask-small', type: 'button', onclick: () => {
    subject = h('input', { type: 'text', maxlength: 200, value: m.subject, 'aria-label': 'Subject' });
    body = h('textarea', { rows: Math.min(16, Math.max(8, m.body.split('\n').length + 2)), maxlength: 6000, 'aria-label': 'Message' });
    body.value = m.body;
    title.replaceWith(subject); words.replaceWith(body);
    if (all) all.remove();
    change.remove();
    body.focus();
  } }, 'Change it first');
  const why = h('button', { class: 'ask-small', type: 'button', onclick: () => { noteRow.hidden = false; why.remove(); note.focus(); } }, 'Say why not');
  const trouble = h('p', { class: 'ask-mail-trouble', role: 'alert', hidden: !m.trouble }, m.trouble);
  const big = (label, action, cls = '') => { const b = h('button', { class: `ask-choice ${cls}`, type: 'button' }, label); b.addEventListener('click', () => act(action, b)); return b; };
  const card = h('section', { class: 'ask-card', 'data-tour': 'ask-email', 'aria-label': a.question }, [
    h('div', { class: 'ask-top' }, [face(x, a.by.name, 'ai'), h('span', { class: 'ask-who' }, [h('b', {}, a.by.name), ' wrote an email']), h('span', { class: 'ask-age' }, age === 'today' ? 'Today' : `Waiting ${age}`)]),
    h('h2', { class: 'ask-q' }, a.question),
    a.about ? h('p', { class: 'ask-about' }, a.about) : null,
    h('div', { class: 'ask-mail' }, [
      h('dl', {}, [h('dt', {}, 'From'), h('dd', {}, m.from), h('dt', {}, 'To'), h('dd', {}, [m.to, m.marketing ? h('span', { class: 'ask-mail-tag' }, 'Marketing') : null]), m.reply_to && !m.from.includes(m.reply_to) ? h('dt', {}, 'Replies') : null, m.reply_to && !m.from.includes(m.reply_to) ? h('dd', {}, `go to ${m.reply_to}`) : null]),
      title, words, all
    ]),
    trouble,
    h('div', { class: 'ask-choices ask-yesno', role: 'group', 'aria-label': 'Send it or not' }, [big('Send It', 'send'), big('Don’t Send', 'decline')]),
    noteRow,
    h('div', { class: 'ask-more' }, [change, why])
  ]);
  return card;
}

/**
 * A go-live ask from the office's gate (lib/office-gate.js, MK only): what will
 * change, whether it can be undone, a preview, and Yes and No side by side.
 * What is hard to undo takes a second tap. It can't be taken back here: the
 * assistant may act on a yes at once.
 */
function gateCard(x, a, { onDone, onChange } = {}) {
  const { h, toast } = x;
  const g = a.gate;
  const age = waited(a.asked_at);
  const hard = g.risk === 'high';
  let busy = false, sure = false;
  const note = h('input', { type: 'text', maxlength: 300, placeholder: `Tell ${a.by.name} something (optional)`, 'aria-label': `Note for ${a.by.name}` });
  const noteRow = h('div', { class: 'ask-write', hidden: true }, note);
  const trouble = h('p', { class: 'ask-mail-trouble', role: 'alert', hidden: true });
  const act = async (action, button) => {
    if (busy) return;
    if (action === 'approve' && hard && !sure) { sure = true; button.textContent = 'Yes, I’m Sure'; button.focus(); hint.hidden = false; return; }
    busy = true;
    card.classList.add('ask-busy');
    button.setAttribute('aria-busy', 'true');
    try {
      const { answer: r } = await post(x, { op: 'gate', id: a.id, action, note: note.value, sure });
      if (!r.done) { toast(r.message, 'err'); if (onChange) onChange(); return; }
      toast(action === 'approve' ? `Yes, recorded in the office. ${a.by.name} goes ahead on the next run.` : `No, recorded in the office. ${a.by.name} won’t do it.`);
      if (onDone) onDone({ id: a.id, action, text: '', kept: false });
    } catch (e) {
      busy = false;
      card.classList.remove('ask-busy');
      button.removeAttribute('aria-busy');
      trouble.textContent = (e && e.message) || 'That didn’t go through. Refresh to see whether it’s still waiting.';
      trouble.hidden = false;
    }
  };
  const big = (label, action) => { const b = h('button', { class: 'ask-choice', type: 'button' }, label); b.addEventListener('click', () => act(action, b)); return b; };
  const hint = h('p', { class: 'ask-hint', role: 'status', hidden: true }, 'This is hard to undo. Tap Yes again to confirm.');
  const why = h('button', { class: 'ask-small', type: 'button', onclick: () => { noteRow.hidden = false; why.remove(); note.focus(); } }, 'Add a Note');
  // Always open: a yes is only worth something when what it covers is in view. "Why:", "Tested:" and the like stand out.
  const detail = !g.detail ? null : h('div', { class: 'ask-gate-detail' }, [h('h3', {}, 'What will change'), ...g.detail.split(/\n+/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [, lead, rest] = /^([A-Z][^:\n]{1,40}:)\s+(.+)$/.exec(l) || [];
    return h('p', {}, lead ? [h('b', {}, lead), ` ${rest}`] : l);
  })]);
  const due = dueText(a.deadline);
  const card = h('section', { class: 'ask-card', 'data-tour': 'ask-gate', 'aria-label': `Needs your yes: ${a.question}` }, [
    h('div', { class: 'ask-top' }, [
      face(x, a.by.name, 'ai'), h('span', { class: 'ask-who' }, [h('b', {}, a.by.name), ' wants to go ahead']),
      h('span', { class: 'ask-age' }, age === 'today' ? 'Asked today' : `Waiting ${age}`),
      h('span', { class: `ask-due${due && due.soon ? ' soon' : ''}` }, `Runs out ${whenText(a.deadline)}`)
    ]),
    h('h2', { class: 'ask-q' }, a.question),
    a.about ? h('p', { class: 'ask-about' }, `Where: ${a.about}`) : null,
    hard ? h('p', { class: 'ask-gate-hard' }, 'Hard to undo') : null,
    g.note ? h('p', { class: 'ask-gate-note' }, `Note: ${g.note}`) : null,
    detail,
    g.proof ? h('a', { class: 'ask-small', href: g.proof, target: '_blank', rel: 'noopener noreferrer' }, 'Open the preview') : null,
    trouble,
    h('div', { class: 'ask-choices ask-yesno', role: 'group', 'aria-label': 'Yes or no' }, [big('Yes, Go Ahead', 'approve'), big('No', 'deny')]),
    hint, noteRow,
    h('div', { class: 'ask-more' }, why)
  ]);
  return card;
}

/**
 * One question. opts: { onDone(result) after an answer, onTask: show which task
 * it is on, canAnswer }.
 */
export function askCard(x, a, { onDone, onChange, showTask = false, canAnswer = true } = {}) {
  if (a.kind === 'email') return mailCard(x, a, { onDone });
  if (a.kind === 'gate') return gateCard(x, a, { onDone, onChange });
  if (a.kind === 'site') return siteCard(x, a, { onDone, onChange });
  const { h, toast } = x;
  const older = a.kind === 'waiting';
  const need = older ? needOf(a.notes) : null;
  const read = older ? { ask: need || plainTitle(a.question), why: [] } : readAsk(a.question);
  const why = [...read.why, ...(a.why || [])];
  const due = dueText(a.deadline);
  const age = waited(a.asked_at);
  const you = canAnswer;
  let busy = false;

  const act = async (action, text, button, extra = {}) => {
    if (busy) return;
    busy = true;
    card.classList.add('ask-busy');
    if (button) button.setAttribute('aria-busy', 'true');
    try {
      const r = await post(x, { op: 'answer', id: a.id, action, text, ...extra });
      const next = a.by.ai ? `${a.by.name} picks it up on the next run.` : `${a.by.name} is told.`;
      toast(r.answer.already ? 'That was answered already.' : {
        answer: `Saved as your answer. ${next}`, approve: `Saved: yes. ${next}`, deny: `Saved: no. ${next}`,
        skip: a.by.ai ? `Skipped. ${a.by.name} won’t ask again unless something changes.` : 'Skipped.',
        resolve: 'Closed. Nothing more happens.',
        later: extra.until ? `Back ${dayWords(extra.until)} morning.` : 'Back on your list.',
        mine: `It’s in your My Work${extra.due ? `, due ${dayWords(extra.due)}` : ''}.${r.answer.prep ? ` ${a.by.name} gets it ready.` : ''}`
      }[action]);
      if (onDone) onDone({ id: r.answer.id || a.id, action, text: action === 'mine' ? r.answer.answer || text : text, until: extra.until, task: r.answer.task });
    } catch (e) {
      busy = false;
      card.classList.remove('ask-busy');
      if (button) button.removeAttribute('aria-busy');
      toast((e && e.message) || 'Your answer didn’t go through. Try again.', 'err');
    }
  };

  const box = h('textarea', { rows: 2, class: 'ask-text', 'aria-label': 'Your answer', placeholder: 'Write your answer' });
  box.addEventListener('input', () => { box.style.height = 'auto'; box.style.height = `${Math.min(box.scrollHeight + 2, 240)}px`; });
  const send = h('button', { class: 'btn btn-primary ask-send', type: 'button', onclick: () => { const t = box.value.trim(); if (!t) { box.focus(); return; } act('answer', t, send); } }, 'Send');
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send.click(); } });
  // "I'll send it" is a promise, not only an answer: offer to keep it as a task.
  const offer = h('button', { class: 'ask-offer', type: 'button', hidden: true, onclick: () => openTake(box.value.trim()) }, withIcon('hand', 'Doing it yourself? Make it your task'));
  box.addEventListener('input', () => { offer.hidden = !canTake || !soundsMine(box.value); });
  const writing = h('div', { class: 'ask-writes' }, [h('div', { class: 'ask-write' }, [box, send]), offer]);
  const choices = a.options && a.options.length ? a.options : null;
  const yesNo = !choices && a.kind === 'approval';
  if (choices || yesNo) writing.hidden = true;

  const big = (label, go, cls = '') => { const b = h('button', { class: `ask-choice ${cls}`, type: 'button' }, label); b.addEventListener('click', () => go(b)); return b; };
  const answers = !you ? null
    : choices ? h('div', { class: 'ask-choices', role: 'group', 'aria-label': 'Choices' }, choices.map((o) => big(o, (b) => act('answer', o, b))))
      : yesNo ? h('div', { class: 'ask-choices ask-yesno', role: 'group', 'aria-label': 'Yes or no' }, [big('Yes', (b) => act('approve', '', b)), big('No', (b) => act('deny', '', b))]) : null;

  const small = (label, go, ico) => h('button', { class: 'ask-small', type: 'button', onclick: go }, ico ? withIcon(ico, label) : label);

  /* I'll Do It: what, by when, and whether the assistant gets it ready. */
  const canTake = you && Boolean(a.item || !showTask);
  let taking = null;
  const openTake = (note = '') => {
    if (taking) { taking.remove(); taking = null; }
    const what = h('input', { type: 'text', maxlength: 300, value: read.ask });
    const other = h('input', { type: 'date', class: 'ask-day', 'aria-label': 'Another day', min: isoOf(new Date()) });
    const ahead = a.deadline && String(a.deadline).slice(0, 10) >= isoOf(new Date()) ? String(a.deadline).slice(0, 10) : null;
    const days = quickDays();
    let day = ahead || days[1].day;
    const chips = h('div', { class: 'ask-days', role: 'group', 'aria-label': 'By when' });
    const drawDays = () => {
      x.fill(chips, [...days.map((d) => [d.day, d.label]), ['', 'No date']].map(([v, l]) => h('button', { type: 'button', class: 'ask-day', 'aria-pressed': String(day === v), onclick: () => { day = v; drawDays(); } }, l)).concat(other));
      other.value = days.some((d) => d.day === day) ? '' : day;
      other.classList.toggle('on', Boolean(other.value));
      hint.textContent = `Goes in your My Work and on this task, where everyone who can see the task sees it. ${day ? 'You get a reminder that morning.' : 'No reminder without a date.'}`;
    };
    other.addEventListener('change', () => { if (other.value) { day = other.value; drawDays(); } });
    const prep = a.by.ai ? h('input', { type: 'checkbox', checked: true }) : null;
    const words2 = h('input', { type: 'text', maxlength: 2000, value: note, placeholder: 'Anything to add (optional)', 'aria-label': 'Anything to add' });
    const hint = h('p', { class: 'ask-hint' });
    const go = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Make It Mine');
    taking = h('form', { class: 'ask-take', 'data-tour': 'ask-take', onsubmit: (e) => { e.preventDefault(); act('mine', words2.value.trim(), go, { title: what.value.trim(), due: day, prep: prep ? prep.checked : false }); } }, [
      h('label', { class: 'ask-take-l' }, ['What you’ll do', what]),
      h('div', { class: 'ask-take-l' }, ['By when', chips]),
      words2,
      prep ? h('label', { class: 'check-row' }, [prep, ` ${a.by.name} gets it ready for me first`]) : null,
      hint,
      h('div', { class: 'ask-take-go' }, [go, h('button', { class: 'btn btn-link', type: 'button', onclick: () => { taking.remove(); taking = null; for (const el of tucked) el.hidden = false; } }, 'Cancel')])
    ]);
    drawDays();
    const tucked = [answers, writing, more].filter((el) => el && !el.hidden);
    for (const el of tucked) el.hidden = true;
    card.insertBefore(taking, card.querySelector('.ask-task'));
    go.focus({ preventScroll: true });
  };
  const putOff = (e) => {
    const row = h('div', { class: 'ask-days ask-later', role: 'group', 'aria-label': 'Bring it back' }, [h('span', {}, 'Bring it back'), ...quickDays(new Date(), { today: false }).map((d) => h('button', { type: 'button', class: 'ask-day', onclick: (ev) => act('later', '', ev.currentTarget, { until: d.day }) }, d.label))]);
    e.currentTarget.replaceWith(row);
    row.querySelector('button').focus();
  };
  const l = a.link;
  const live = l && !l.over && !l.replied_at;
  const more = !you ? null : h('div', { class: 'ask-more' }, [
    choices || yesNo ? small('Write a Reply', (e) => { writing.hidden = false; e.currentTarget.remove(); box.focus(); }, 'write') : null,
    canTake ? small('I’ll Do It', () => openTake(box.value.trim()), 'hand') : null,
    older ? null : a.until ? small('Bring Back Now', () => act('later', '', null, { until: '' }), 'later') : small('Not Now', putOff, 'later'),
    older ? null : small(l ? 'New Link' : 'Pass It On', () => linkDialog(x, a, () => { if (onChange) onChange(); }), 'share'),
    small(older ? 'Nothing Needed' : 'Skip', () => act(older ? 'resolve' : 'skip', ''), 'skip')
  ]);

  const outside = !l ? null : l.replied_at ? h('div', { class: 'ask-reply' }, [
    h('div', { class: 'ask-reply-head' }, [face(x, l.to, 'outside'), h('b', {}, l.to), ` replied ${whenText(l.replied_at)}`]),
    words(x, l.reply),
    you ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: async (e) => {
      if (busy) return;
      busy = true; e.currentTarget.disabled = true;
      try { await post(x, { op: 'ask_use', link: l.id }); if (onDone) onDone({ id: a.id, action: 'answer', text: l.reply }); }
      catch (err) { busy = false; e.target.disabled = false; toast((err && err.message) || 'That didn’t go through. Try again.', 'err'); }
    } }, 'Use This Answer') : null
  ]) : h('p', { class: 'ask-sent' }, [
    l.over ? `The link for ${l.to} has ended.` : l.opened_at ? `${l.to} opened the link ${whenText(l.opened_at)}. No reply yet.` : `Link made for ${l.to} ${whenText(l.sent_at)}. Not opened yet.`,
    live && you ? [' ', h('button', { class: 'ask-small', type: 'button', onclick: async () => { try { await post(x, { op: 'ask_link_end', link: l.id }); toast('The link no longer opens.'); if (onChange) onChange(); } catch (err) { toast((err && err.message) || 'Try again.', 'err'); } } }, 'End it')] : null
  ].flat());

  const waitsOn = a.waits_on && (a.waits_on.outside || a.waits_on.id || !you) ? a.waits_on.name : null;
  const card = h('section', { class: `ask-card${due && due.late ? ' ask-late' : ''}`, 'data-tour': 'work-ask', 'aria-label': `Needs input: ${read.ask}` }, [
    h('div', { class: 'ask-top' }, [
      face(x, a.by.name, a.by.ai ? 'ai' : 'person'),
      h('span', { class: 'ask-who' }, [h('b', {}, a.by.name), waitsOn ? ` is waiting on ${waitsOn}` : older ? ' is waiting on you' : ' asks']),
      h('span', { class: 'ask-age' }, [age === 'today' ? 'Asked today' : `Waiting ${age}`]),
      a.until ? h('span', { class: 'ask-due' }, `Put off until ${dayWords(a.until)}`) : null,
      due ? h('span', { class: `ask-due${due.late ? ' late' : due.soon ? ' soon' : ''}` }, due.text) : null
    ]),
    h('h2', { class: 'ask-q' }, read.ask),
    a.about && !read.ask.includes(a.about) && a.about.length < 80 ? h('p', { class: 'ask-about' }, `About ${a.about}`) : null,
    why.length ? h('ul', { class: 'ask-why' }, why.map((w) => h('li', {}, w))) : null,
    outside, answers, you ? writing : null, more,
    showTask && a.item ? h('a', { class: 'ask-task', href: `#/work/i/${a.item.id}` }, [h('span', {}, plainTitle(a.item.title)), h('span', { 'aria-hidden': 'true' }, '›')]) : null
  ]);
  return card;
}

/* ---------- asking ---------- */

/** Ask for Input: a question on a task, for MK, someone on the team or someone outside. */
export async function askDialog(x, item, after) {
  const { h, field, modal } = x;
  let people = [];
  try { people = (await x.api('/api/work?view=people')).people.filter((p) => !p.ai); } catch { /* outside still works */ }
  const me = x.me();
  const q = h('input', { type: 'text', maxlength: 160, placeholder: 'Which cover should we print?' });
  const who = h('select', {}, [...people.filter((p) => p.id !== me.personId).map((p) => h('option', { value: p.id }, p.name)), h('option', { value: 'outside' }, 'Someone outside the team…')]);
  const name = h('input', { type: 'text', maxlength: 80, autocomplete: 'off', placeholder: 'Jane Doe' });
  const nameField = field('Their name', name);
  const kind = h('select', {}, [['choices', 'Choices to pick from'], ['yes', 'Yes or no'], ['open', 'Their own words']].map(([v, l]) => h('option', { value: v }, l)));
  const opts = h('textarea', { rows: 3, placeholder: 'One choice per line' });
  const optsField = field('Choices', opts, 'One per line, up to six.');
  const why = h('textarea', { rows: 3, maxlength: 640 });
  const by = h('input', { type: 'date' });
  const sync = () => { nameField.hidden = who.value !== 'outside'; optsField.hidden = kind.value !== 'choices'; };
  who.addEventListener('change', sync); kind.addEventListener('change', sync); sync();
  modal({
    title: 'Ask for input',
    sub: 'One question at a time gets answered fastest.',
    body: [field('What do you need to know?', q), h('div', { class: 'row' }, [field('From', who), field('Answer with', kind)]), nameField, optsField,
      field('What helps them decide', why, 'Up to three short lines.', '(optional)'), field('Needed by', by, null, '(optional)')],
    submitLabel: 'Ask',
    onSubmit: async () => {
      const outside = who.value === 'outside';
      if (outside && !name.value.trim()) throw new Error('Write their name.');
      const options = kind.value === 'choices' ? opts.value.split('\n').map((s) => s.trim()).filter(Boolean) : [];
      if (kind.value === 'choices' && options.length < 2) throw new Error('Write at least two choices, one per line.');
      const r = await post(x, { op: 'ask', item: item.id, question: q.value, kind: kind.value === 'yes' ? 'approval' : 'question', options, why: why.value, deadline: by.value || null, ...(outside ? { outside: name.value.trim() } : { person: who.value }) });
      if (outside) setTimeout(() => linkDialog(x, { id: r.id, question: q.value, why: why.value.split('\n').map((s) => s.trim()).filter(Boolean), options, kind: kind.value === 'yes' ? 'approval' : 'question', waits_on: { name: name.value.trim(), outside: true } }, after), 0);
      else { x.toast('Asked. They’ll see it under Needs Input.'); if (after) after(); }
    }
  });
}

/** Pass It On: a private link to one question, with the words they will see. Nothing is sent from here. */
export function linkDialog(x, a, after) {
  const { h, field, modal } = x;
  const read = readAsk(a.question);
  const me = x.me();
  const to = h('input', { type: 'text', maxlength: 80, value: a.waits_on && a.waits_on.outside ? a.waits_on.name : '', placeholder: 'Jane Doe', autocomplete: 'off' });
  const q = h('textarea', { rows: 2, maxlength: 300 }); q.value = read.ask;
  const details = h('textarea', { rows: 3, maxlength: 4000 }); details.value = [...read.why, ...(a.why || [])].map((w) => `- ${w}`).join('\n');
  const opts = h('textarea', { rows: 3 }); opts.value = (a.options && a.options.length ? a.options : a.kind === 'approval' ? ['Yes', 'No'] : []).join('\n');
  const from = h('input', { type: 'text', maxlength: 80, value: me.fullName || me.name || '' });
  modal({
    title: 'Pass it on',
    sub: 'Makes a private link they can answer without an account. They see only what’s written here, never the task or its log.',
    body: [field('Who is it for?', to), field('The question they’ll see', q), field('Details they’ll see', details, null, '(optional)'), field('Choices', opts, 'One per line. Leave empty for a written answer.'), field('From', from)],
    submitLabel: 'Make the Link',
    onSubmit: async () => {
      const r = await post(x, { op: 'ask_link', id: a.id, to: to.value, question: q.value, details: details.value, from: from.value, options: opts.value.split('\n').map((s) => s.trim()).filter(Boolean) });
      setTimeout(() => shareDialog(x, { to: to.value.trim(), question: q.value.trim(), url: `${location.origin}/ask.html#${r.token}` }, after), 0);
    }
  });
}

function shareDialog(x, { to, question, url }, after) {
  const { h, modal, toast } = x;
  const text = `Hi ${to.split(' ')[0]}, quick question: ${question}`;
  const said = `${text}\n${url}`;
  const shown = h('input', { type: 'text', readonly: true, value: url, 'aria-label': 'The link', onfocus: (e) => e.target.select() });
  const copy = async () => { try { await navigator.clipboard.writeText(said); toast('Copied, with a short message.'); } catch { shown.focus(); shown.select(); toast('Press and hold the link to copy it.', 'err'); } };
  const row = [
    navigator.share ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => navigator.share({ text, url }).catch(() => null) }, 'Share…') : null,
    h('button', { class: `btn ${navigator.share ? 'btn-secondary' : 'btn-primary'}`, type: 'button', onclick: copy }, 'Copy'),
    h('a', { class: 'btn btn-secondary', href: `sms:?&body=${encodeURIComponent(said)}` }, 'Text'),
    h('a', { class: 'btn btn-secondary', href: `mailto:?subject=${encodeURIComponent('A quick question')}&body=${encodeURIComponent(said)}` }, 'Email')
  ];
  modal({
    title: `The link for ${to} is ready`,
    sub: 'You send it yourself. It opens for 14 days, takes one answer, and is shown only this once. Their reply comes back to the question.',
    body: [shown, h('div', { class: 'ask-share' }, row)],
    submitLabel: 'Done', cancel: false,
    onSubmit: async () => { if (after) after(); }
  });
}

/* ---------- My Work › Needs Input ---------- */

/** One card at a time, then the whole list, what waits on others, and what was just answered. */
export async function viewAsks(body, x, isStale) {
  const { h, fill, toast } = x;
  let d;
  const load = async () => { d = await x.api('/api/work?view=asks'); };
  try { await load(); } catch (e) { if (!isStale()) x.showError(body, e); return; }
  if (isStale()) return;
  let at = 0;

  const again = async () => { try { await load(); } catch (e) { toast((e && e.message) || 'Couldn’t refresh.', 'err'); return; } if (!isStale()) draw(); };
  const row = (a, n, fn) => {
    const r = a.kind === 'waiting' ? { ask: needOf(a.notes) || plainTitle(a.question) } : readAsk(a.question);
    const due = dueText(a.deadline);
    return h('li', {}, h('button', { type: 'button', class: 'ask-row', 'aria-current': n === at ? 'true' : null, onclick: fn }, [
      face(x, a.by.name, a.by.ai ? 'ai' : 'person'),
      h('span', { class: 'ask-row-t' }, [h('span', { class: 'ask-row-q' }, r.ask), h('span', { class: 'ask-row-m' }, [a.by.name, a.link && a.link.replied_at ? `${a.link.to} replied` : waited(a.asked_at) === 'today' ? 'today' : `${waited(a.asked_at)}`].join(' · '))]),
      due && (due.late || due.soon) ? h('span', { class: `ask-due${due.late ? ' late' : ' soon'}` }, due.text) : null
    ]));
  };

  const draw = () => {
    const list = d.asks;
    at = Math.min(at, Math.max(0, list.length - 1));
    const a = list[at];
    const done = (r) => {
      list.splice(at, 1);
      if (r.action === 'later') { (d.later = d.later || []).push({ ...a, until: `${r.until}T13:00:00Z` }); draw(); return; }
      // An email that went, or a yes to the office or a site request, can't be taken back here, so it isn't offered under Answered lately.
      if (!['email', 'gate', 'site'].includes(a.kind)) d.recent.unshift({ ...a, id: r.id, state: { answer: 'answered', approve: 'approved', deny: 'denied', skip: 'skipped', resolve: 'resolved', mine: 'answered' }[r.action], answer: r.text || '', taken: r.task || null, answered_at: new Date().toISOString(), can_change: true });
      draw();
      const next = body.querySelector('.ask-card .ask-q');
      if (next) { next.setAttribute('tabindex', '-1'); next.focus({ preventScroll: true }); }
      const top = body.getBoundingClientRect().top;
      if (top < 0) window.scrollBy({ top: top - 70 });
    };
    const go = (n) => { at = (at + n + list.length) % list.length; draw(); };
    const undo = async (r) => { try { await post(x, { op: 'reopen', id: r.id }); toast('Taken back. It’s open again.'); await again(); } catch (e) { toast((e && e.message) || 'It couldn’t be taken back.', 'err'); } };
    fill(body, h('div', { class: 'ask-page' }, [
      d.office_down ? h('p', { class: 'ask-hint ask-office', role: 'status' }, 'Couldn’t reach the office, so anything it wants your yes for isn’t shown. Refresh to try again.') : null,
      a ? h('div', { class: 'ask-now' }, [
        h('div', { class: 'ask-nav' }, [
          h('p', { 'aria-live': 'polite' }, [h('b', {}, `${at + 1} of ${list.length}`), list.length === 1 ? ' waiting on you' : ' waiting on you']),
          list.length > 1 ? h('div', {}, [
            h('button', { class: 'ask-step', type: 'button', 'aria-label': 'The one before', onclick: () => go(-1) }, x.icon('prev', 20)),
            h('button', { class: 'ask-step', type: 'button', 'aria-label': 'Show the next one', onclick: () => go(1) }, ['Next', x.icon('next', 20)])
          ]) : null
        ]),
        askCard(x, a, { showTask: true, onDone: done, onChange: again })
      ]) : h('section', { class: 'card ask-none' }, [h('h2', {}, 'Nothing needs your input'), h('p', { class: 'muted' }, 'Questions from the team and the assistants show up here, one at a time.')]),
      h('div', { class: 'ask-side' }, [
        d.recent.length ? h('details', { class: 'card ask-fold', open: null }, [h('summary', {}, `Answered lately (${d.recent.length})`), h('ul', { class: 'ask-list' }, d.recent.map((r) => h('li', { class: 'ask-was' }, [
          h('span', { class: 'ask-row-t' }, [h('span', { class: 'ask-row-q' }, readAsk(r.question).ask), h('span', { class: 'ask-row-m' }, `${r.state === 'answered' ? r.answer : DONE_WORD[r.state] || r.state} · ${whenText(r.answered_at)}`), r.taken ? h('a', { class: 'ask-row-m', href: `#/work/i/${r.taken}` }, 'Open your task') : null]),
          r.can_change ? h('button', { class: 'ask-small', type: 'button', onclick: () => undo(r) }, 'Undo') : h('span', { class: 'ask-row-m' }, 'In use')
        ])))]) : null,
        list.length > 1 ? h('details', { class: 'card ask-fold', open: window.matchMedia('(min-width: 901px)').matches ? true : null }, [h('summary', {}, `All ${list.length} waiting on you`), h('ol', { class: 'ask-list' }, list.map((q, n) => row(q, n, () => { at = n; draw(); window.scrollTo({ top: 0 }); })))]) : null,
        (d.later || []).length ? h('details', { class: 'card ask-fold' }, [h('summary', {}, `Put off (${d.later.length})`), h('ul', { class: 'ask-list' }, d.later.map((q) => h('li', { class: 'ask-was' }, [
          h('span', { class: 'ask-row-t' }, [h('span', { class: 'ask-row-q' }, readAsk(q.question).ask), h('span', { class: 'ask-row-m' }, `Back ${dayWords(q.until)}`)]),
          h('button', { class: 'ask-small', type: 'button', onclick: async () => { try { await post(x, { op: 'answer', id: q.id, action: 'later', until: '' }); await again(); } catch (e) { toast((e && e.message) || 'Try again.', 'err'); } } }, 'Bring Back')
        ])))]) : null,
        d.others.length ? h('details', { class: 'card ask-fold' }, [h('summary', {}, `Waiting on others (${d.others.length})`), h('div', { class: 'ask-others' }, d.others.map((o) => askCard(x, o, { showTask: true, onDone: again, onChange: again })))]) : null
      ])
    ]));
  };
  draw();
}
