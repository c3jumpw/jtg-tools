/* MKC Core — Capture and Summarize (MK, Dec 15, 2026): the MKC CRM's
 * assistant, Quick Capture, Dictation Reader and Catch Up, as one box.
 *
 * Capture: say or type what happened ("Called Dana at Brightside, wants a quote
 * for 3 sites, follow up Thursday"). AI reads it into proposals: a note on the
 * record, a CRM task, a next action date, a new lead, or a catch-up. Each shows
 * the record it matched; change anything, untick what's wrong, then Save.
 * Nothing is saved before that.
 *
 * Summarize: a plain catch-up on one record, from its fields and history.
 * Data: /api/capture (lib/capture.js). */

const TAGS = [['#note', 'Note'], ['#call', 'Call'], ['#email', 'Email'], ['#meeting', 'Meeting'], ['#follow-up', 'Follow-up']];
const TYPE_WORD = { note: 'Note', task: 'CRM task', next_action: 'Next action date', lead: 'New lead', recap: 'Catch up' };
const LIST_WORD = { leads: 'Lead', contacts: 'Contact', pipeline: 'Deal', companies: 'Account', 'crm-tasks': 'CRM task' };

/** The box: type, paste or speak, then Read It. */
export function captureDialog(x, { text = '' } = {}) {
  const { h, field, modal } = x;
  const box = h('textarea', { rows: 6, maxlength: 6000, placeholder: 'e.g. Called Dana Ortiz at Brightside. She wants a quote for 3 sites and a walkthrough next week. Follow up Thursday. Also met Sam Reyes at the expo, 404-555-0188, wants a call about payroll.' }, text);
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  const mic = SR ? h('button', { class: 'btn btn-secondary btn-sm cap-mic', type: 'button', 'aria-pressed': 'false', onclick: () => {
    if (rec) { rec.stop(); return; }
    rec = new SR();
    rec.lang = 'en-US'; rec.continuous = true; rec.interimResults = false;
    const start = box.value.trim();
    let said = '';
    rec.onresult = (e) => {
      for (let n = e.resultIndex; n < e.results.length; n++) if (e.results[n].isFinal) said += `${e.results[n][0].transcript.trim()} `;
      box.value = `${start ? `${start} ` : ''}${said}`.trim();
    };
    rec.onend = () => { rec = null; mic.setAttribute('aria-pressed', 'false'); mic.textContent = 'Speak'; };
    rec.onerror = (e) => { if (e.error === 'not-allowed') x.toast('The browser didn’t allow the microphone. You can type instead.', 'err'); };
    rec.start();
    mic.setAttribute('aria-pressed', 'true'); mic.textContent = 'Stop';
  } }, 'Speak') : null;
  modal({
    title: 'Capture',
    sub: 'Say or type what happened: calls, meetings, who to follow up with and when. You’ll see what will be saved before anything is.',
    body: [
      field('What happened', box),
      h('div', { class: 'cap-tools' }, [mic, h('span', { class: 'muted' }, SR ? 'Speak works in Chrome, Edge and Safari.' : 'Tip: your phone keyboard’s microphone works here too.')])
    ],
    submitLabel: 'Read It',
    onSubmit: async () => {
      if (rec) rec.stop();
      const said = box.value.trim();
      if (!said) throw new Error('Say or type what happened first.');
      const res = await x.api('/api/capture', { method: 'POST', body: { op: 'read', text: said } });
      if (!res.items.length) throw new Error(res.said || 'Nothing to save was found in that.');
      setTimeout(() => reviewDialog(x, res, said), 0);
    }
  });
}

/** One card per proposal; each can be changed or left out. */
function reviewDialog(x, res, said) {
  const { h, field, modal } = x;
  const recordPick = (it, optional) => {
    const sel = h('select', {}, [
      h('option', { value: '' }, optional ? 'No record' : 'Choose the record…'),
      ...it.candidates.map((c) => h('option', { value: c.id, selected: c.id === it.record || null }, `${c.name} · ${LIST_WORD[c.key] || 'Record'}${c.sure ? '' : ' (maybe)'}`))
    ]);
    return sel;
  };
  const cards = res.items.map((it) => {
    const read = {};
    let body;
    if (it.type === 'note') {
      read.record = recordPick(it);
      read.tag = h('select', {}, TAGS.map(([v, l]) => h('option', { value: v, selected: v === it.tag || null }, l)));
      read.text = h('textarea', { rows: 3, maxlength: 3000 }, it.text);
      body = [h('div', { class: 'form-grid' }, [field(`About${it.who ? ` (“${it.who}”)` : ''}`, read.record), field('Kind', read.tag)]), field('Note', read.text)];
    } else if (it.type === 'task') {
      read.title = h('input', { type: 'text', maxlength: 200, value: it.title });
      read.due = h('input', { type: 'date', value: it.due || '' });
      read.record = recordPick(it, true);
      body = [field('Task', read.title), h('div', { class: 'form-grid' }, [field('Due', read.due, null, '(optional)'), field(`Linked to${it.who ? ` (“${it.who}”)` : ''}`, read.record, null, '(optional)')])];
    } else if (it.type === 'next_action') {
      read.record = recordPick(it);
      read.date = h('input', { type: 'date', value: it.date || '' });
      body = [h('div', { class: 'form-grid' }, [field(`For${it.who ? ` (“${it.who}”)` : ''}`, read.record), field('Follow up on', read.date)])];
    } else if (it.type === 'lead') {
      read.who = h('input', { type: 'text', maxlength: 120, value: it.who });
      read.phone = h('input', { type: 'tel', maxlength: 40, value: it.phone || '' });
      read.email = h('input', { type: 'email', maxlength: 200, value: it.email || '' });
      read.text = h('textarea', { rows: 2, maxlength: 3000 }, it.text);
      body = [
        it.candidates.length ? h('p', { class: 'note warn' }, ['Already in MKC Core: ', ...it.candidates.flatMap((c, n) => [n ? ', ' : '', h('a', { href: `#/${c.key}/${encodeURIComponent(c.id)}`, target: '_blank' }, c.name)]), '. Left unticked so there’s no duplicate.']) : null,
        field('Name', read.who), h('div', { class: 'form-grid' }, [field('Phone', read.phone, null, '(optional)'), field('Email', read.email, null, '(optional)')]), field('About them', read.text, null, '(optional)')
      ];
    } else {
      body = [it.recap ? h('div', { class: 'sl-text cap-recap' }, it.recap) : h('p', { class: 'muted' }, `Couldn’t tell which record “${it.who}” is. Open it and use Summarize.`)];
    }
    const saveable = it.type !== 'recap';
    const on = saveable ? h('input', { type: 'checkbox', checked: (it.type === 'lead' ? !it.candidates.length : it.type === 'task' || Boolean(it.record)) || null }) : null;
    const card = h('div', { class: 'cap-card' }, [
      h('div', { class: 'cap-card-head' }, [on ? h('label', { class: 'check-row' }, [on, h('b', {}, ` ${TYPE_WORD[it.type]}`)]) : h('b', {}, TYPE_WORD[it.type])]),
      ...body
    ]);
    const collect = () => {
      if (!on || !on.checked) return null;
      const v = (k) => (read[k] ? read[k].value : undefined);
      return { n: it.n, type: it.type, record: v('record') || null, tag: v('tag'), text: v('text'), title: v('title'), due: v('due') || null, date: v('date'), who: v('who'), phone: v('phone'), email: v('email') };
    };
    return { card, collect };
  });
  modal({
    title: 'Check, then save',
    sub: 'Change anything that’s off and untick what shouldn’t be saved.',
    body: [h('div', { class: 'cap-cards' }, cards.map((c) => c.card)), h('details', { class: 'cap-said' }, [h('summary', {}, 'What you said'), h('p', { class: 'muted' }, said)])],
    submitLabel: 'Save',
    onSubmit: async () => {
      const items = cards.map((c) => c.collect()).filter(Boolean);
      if (!items.length) return;
      const out = await x.api('/api/capture', { method: 'POST', body: { op: 'apply', items } });
      const failed = out.results.filter((r) => !r.ok);
      if (failed.length) x.toast(`Saved ${out.saved}. ${failed.length} didn’t: ${failed.map((f) => f.error).join(' ')}`, 'err');
      else x.toast(`Saved ${out.saved}.`);
      x.renderApp();
    }
  });
}

/** Summarize: a catch-up on one record. */
export function summarizeDialog(x, r) {
  const { h, fill, modal } = x;
  const box = h('div', { class: 'cap-recap', 'aria-live': 'polite' }, h('div', { class: 'loading' }, 'Reading the record…'));
  modal({ title: `Catch up: ${r.name}`, sub: 'From the record’s fields and history. Check anything important against the history itself.', body: [box], submitLabel: 'Close', cancel: false, onSubmit: async () => {} });
  x.api('/api/capture', { method: 'POST', body: { op: 'recap', record: r.clickup_id } })
    .then((res) => fill(box, h('div', { class: 'sl-text' }, res.text)))
    .catch((e) => fill(box, h('p', { class: 'form-err' }, e.message || 'No summary just now.')));
}
