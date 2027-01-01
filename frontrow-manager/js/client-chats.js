/* The Chats card on an account, contact, deal or lead (lib/client-chats.js):
 * the AI chats about this client, from the office's library, newest first.
 * Each opens in its own tool. Linked records' chats show too, so an account
 * has its deals' chats and a deal its client's. */

const FEW = 5;
const when = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); };

/** The first line of a chat started from here: the office's sweep reads the record from it. Keep in step with clients_how in office_library_due. */
export const chatOpener = (r) => `Client: ${String(r.name).replace(/\s+/g, ' ').slice(0, 120)} (Core ref ${r.clickup_id})\n\n`;
export const newChatUrl = (r) => `https://claude.ai/new?q=${encodeURIComponent(chatOpener(r))}`;

/** Fills box, which starts hidden, and stays hidden until the library is switched on for clients. */
export async function loadChats(x, box, r) {
  const { h, fill } = x;
  let d, all = false;
  const read = async () => { d = await x.api(`/api/sales?view=chats&id=${encodeURIComponent(r.clickup_id)}`); };
  const again = async () => { try { await read(); draw(); } catch (e) { x.fail(e); } };
  const row = (c) => h('li', {}, [
    c.link ? h('a', { href: c.link, target: '_blank', rel: 'noopener noreferrer' }, c.title) : h('span', {}, c.title),
    h('button', { class: 'sl-unlink', type: 'button', title: `Take ${c.title} off this client`, 'aria-label': `Take ${c.title} off this client`, onclick: () => removeDialog(x, r, c, again) }, '×'),
    c.about ? h('div', { class: 'sl-chat-about' }, c.about) : null,
    h('div', { class: 'sl-chat-about muted' }, [c.where, when(c.at), c.from ? `from ${c.from}` : ''].filter(Boolean).join(' · '))
  ]);
  const draw = () => {
    const shown = all ? d.chats : d.chats.slice(0, FEW);
    fill(box, [
      h('h2', {}, `Chats${d.chats.length ? ` (${d.chats.length})` : ''}`),
      d.down ? h('p', { class: 'muted' }, 'The office’s library can’t be reached right now. Try again in a minute.')
        : shown.length ? h('ul', { class: 'wk-list sl-chats' }, shown.map(row)) : h('p', { class: 'muted' }, 'No chats about this client yet.'),
      d.chats.length > shown.length ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => { all = true; draw(); } }, `Show All ${d.chats.length}`) : null,
      d.down ? null : h('div', { class: 'sl-rel-actions' }, [
        h('a', { class: 'btn btn-secondary btn-sm', href: newChatUrl(r), target: '_blank', rel: 'noopener noreferrer' }, 'New Claude Chat'),
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'data-tour': 'client-chats-add', onclick: () => addDialog(x, r, again) }, 'Add a Chat')
      ])
    ]);
    box.hidden = false;
  };
  try { await read(); } catch { return; }
  if (d.ready) draw();
}

function addDialog(x, r, done) {
  const { h, field } = x;
  const link = h('input', { type: 'url', maxlength: 600, placeholder: 'https://claude.ai/chat/…', autocomplete: 'off' });
  const title = h('input', { type: 'text', maxlength: 200 });
  const about = h('input', { type: 'text', maxlength: 300, placeholder: 'What the chat is for' });
  const move = h('input', { type: 'checkbox' });
  const moveRow = h('label', { class: 'check-row', hidden: true }, [move, ' Move It Here']);
  x.modal({
    title: `Add a chat to ${r.name}`,
    sub: 'Managers see its title and line here. The chat itself opens only for people who have it in Claude.',
    body: [field('Link to the chat', link), field('Title', title, 'Only needed if the library doesn’t have this chat yet.', '(optional)'), field('One line about it', about, null, '(optional)'), moveRow],
    submitLabel: 'Add Chat',
    onSubmit: async () => {
      let res;
      try { res = await x.api('/api/sales', { method: 'POST', body: { op: 'chat-add', id: r.clickup_id, link: link.value, title: title.value, about: about.value, move: move.checked } }); } catch (e) {
        if (e.data && e.data.why === 'taken') moveRow.hidden = false;
        if (e.data && e.data.why === 'title') setTimeout(() => title.focus(), 0);
        throw e;
      }
      x.toast(`${res.title} added.`);
      done();
    }
  });
}

function removeDialog(x, r, c, done) {
  x.modal({
    title: `Take “${c.title}” off ${c.from || r.name}?`,
    sub: 'It stays in the office’s library and in the tool it came from.',
    body: [], submitLabel: 'Take Off', submitClass: 'btn-danger',
    onSubmit: async () => {
      await x.api('/api/sales', { method: 'POST', body: { op: 'chat-remove', id: r.clickup_id, chat: c.id, client: c.client } });
      x.toast('Taken off.');
      done();
    }
  });
}
