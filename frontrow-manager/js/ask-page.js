/* What someone outside sees when they open a private link to one question
 * (ask.html, api/ask-link.js): the question, what helps them decide, and a
 * place to answer. No account, nothing about the task it came from. The key
 * is after the # in the address, which browsers never send to a server. */

import { parse, render } from './richtext.js';
import { openPicture } from './description.js';

const main = document.getElementById('ask');
const key = location.hash.slice(1);

function h(tag, attrs, kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of [].concat(kids == null ? [] : kids).flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}
const call = async (body) => {
  let res;
  try { res = await fetch('/api/ask-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, ...body }) }); }
  catch { throw new Error('You seem to be offline. Try again in a moment.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
  return data;
};
const show = (...kids) => main.replaceChildren(h('div', { class: 'ask-sheet' }, kids));
const thanks = (reply) => show(h('div', { class: 'ask-tick', 'aria-hidden': 'true' }, '✓'), h('h1', { tabindex: '-1' }, 'Thank you'), h('p', {}, 'Your answer is in. You can close this page.'), reply ? h('blockquote', {}, reply.split('\n').filter(Boolean).map((l) => h('p', {}, l))) : null);

async function start() {
  if (!key) { show(h('h1', {}, 'This link isn’t complete'), h('p', {}, 'Open it again from the message you were sent.')); return; }
  let d;
  try { d = await call({}); } catch (e) { show(h('h1', {}, 'This page can’t open'), h('p', {}, e.message)); return; }
  if (d.reply) { thanks(d.reply); return; }
  if (d.closed) { show(h('h1', {}, 'This has been settled'), h('p', {}, 'No answer is needed any more. Thank you.')); return; }
  document.title = d.question;
  let choice = '';
  const err = h('p', { class: 'form-err', role: 'alert' });
  const text = h('textarea', { rows: d.options.length ? 2 : 4, maxlength: 3000, 'aria-label': d.options.length ? 'Anything to add' : 'Your answer', placeholder: d.options.length ? 'Anything to add (optional)' : 'Write your answer' });
  const picks = d.options.map((o) => h('button', { class: 'ask-choice', type: 'button', 'aria-pressed': 'false', onclick: (e) => {
    choice = choice === o ? '' : o;
    picks.forEach((b) => b.setAttribute('aria-pressed', String(Boolean(choice) && b === e.currentTarget)));
  } }, o));
  const send = h('button', { class: 'btn btn-primary ask-go', type: 'submit' }, 'Send My Answer');
  const form = h('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (send.disabled) return;
    err.textContent = '';
    if (!choice && !text.value.trim()) { err.textContent = d.options.length ? 'Pick one, or write your answer.' : 'Write your answer first.'; return; }
    send.disabled = true; send.textContent = 'Sending…';
    try { await call({ choice, text: text.value }); thanks([choice, text.value.trim()].filter(Boolean).join('\n')); main.querySelector('h1').focus(); }
    catch (ex) { err.textContent = ex.message; send.disabled = false; send.textContent = 'Send My Answer'; }
  } }, [picks.length ? h('div', { class: 'ask-choices', role: 'group', 'aria-label': 'Choices' }, picks) : null, text, err, send]);
  show(
    h('p', { class: 'ask-from' }, d.from ? `${d.from} needs your input` : 'Your input is needed'),
    h('h1', {}, d.question),
    d.details ? h('div', { class: 'rt' }, render(h, parse(d.details), { files: d.files, onPicture: (s, all) => openPicture({ h }, s, all) })) : null,
    form,
    h('p', { class: 'ask-foot' }, d.from ? `This page is private to you. Your answer goes to ${d.from}.` : 'This page is private to you.')
  );
}
start();
