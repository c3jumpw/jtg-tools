/* What the notebook editor saves (js/markdown.js): formatted text to Markdown
 * and back without a change, and pasted HTML made clean. Data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/richtext.js';
import { toMarkdown, editable } from '../js/markdown.js';

const F1 = 'f1000000-0000-4000-8000-000000000001';
// Enough of the page's elements to walk.
const node = (nodeName, attrs, kids) => ({ nodeType: 1, nodeName: nodeName.toUpperCase(), attrs: attrs || {}, childNodes: [].concat(kids == null ? [] : kids).filter((k) => k != null && k !== false).map((k) => (typeof k === 'object' ? k : { nodeType: 3, nodeValue: String(k) })), getAttribute(n) { return this.attrs[n] === undefined || this.attrs[n] === null ? null : String(this.attrs[n]); } });
const card = (k) => node('figure', { 'data-md': `![${k.alt}](${k.file ? `file:${k.file}` : k.href})` });
const around = (md) => toMarkdown(node('div', {}, editable(node, parse(md), card)));

/** A small HTML reader for the paste tests (well-formed snippets only). */
function dom(html) {
  const root = node('body');
  const at = [root];
  for (const m of html.matchAll(/<!--[\s\S]*?-->|<(\/?)([a-z0-9]+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/gi)) {
    if (m[5]) at[at.length - 1].childNodes.push({ nodeType: 3, nodeValue: m[5].replace(/&nbsp;/g, '\u00a0').replace(/&amp;/g, '&').replace(/&lt;/g, '<') });
    else if (m[1]) at.pop();
    else if (m[2]) {
      const n = node(m[2], Object.fromEntries([...m[3].matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map((a) => [a[1], a[2] ?? 'true'])));
      at[at.length - 1].childNodes.push(n);
      if (!m[4] && !/^(br|hr|img|input|meta)$/i.test(m[2])) at.push(n);
    }
  }
  return root;
}

test('a page comes back as it was written', () => {
  const same = [
    '# One\n\n## Two\n\n### Three\n\n#### Four',
    'A line\nand the next\n\nA new paragraph with **bold**, *italic*, ~~old~~ and `code`.',
    '**bold *and italic* more** then plain',
    '***both***',
    '- one\n- two\n  - under two\n    - deeper\n- three',
    '1. first\n2. second\n   - a note\n3. third',
    '3. starts at three\n4. four',
    '- [ ] to do\n- [x] done\n  - [ ] under it',
    '- a line\n  and more of it',
    '> quoted **words**\n>\n> - with a list',
    '```js\nconst a = "**not bold**";\n\n  if (a) go();\n```',
    '```\nplain\n```',
    '| Item | Link |\n| --- | --- |\n| Flyer | [open](https://www.canva.com/design/abc) |\n| a \\| b | two<br>lines |',
    '---',
    `![A flyer](file:${F1})\n\n![](https://example.com/a.png)`,
    `See [the contract](file:${F1}) and [the site](https://example.com/a?b=c_d).`,
    'https://www.canva.com/design/abc and https://example.com/some_long_name',
    'Write to [Avery](mailto:avery@example.com) or [open the deal](#/pipeline/abc).',
    '- text\n\n    ```\n    code in a list\n    ```\n- next'
  ];
  for (const md of same) assert.equal(around(md), md, md);
  // Every starting page reads the same after a save.
  for (const md of ['## Goal\n\n\n\n## Steps\n\n1. \n\n## Good to Know\n\n- x', '* star bullets\n+ plus', 'Heading\n---\nafter', '•  pasted bullet']) assert.deepEqual(parse(around(around(md))), parse(around(md)), md);
});

test('words that look like formatting stay words', () => {
  const lit = (text) => toMarkdown(node('div', {}, node('p', {}, text)));
  for (const s of ['*as typed*', '**two stars**', '# not a heading', '- not a list', '1. not a number', '> not a quote', '---', '```', 'a_b_c and _x_', '`tick`', '~~no~~', '5 * 3 * 2', 'C:\\new\\*.txt']) {
    const back = parse(lit(s));
    assert.equal(back.length, 1, s);
    assert.equal(back[0].t, 'p', s);
    assert.deepEqual(back[0].lines, [[{ t: 'text', text: s }]], s);
  }
  assert.equal(lit('2 * 3 and snake_case'), '2 * 3 and snake_case', 'nothing is escaped that needn’t be');
});

test('marks sit against their words', () => {
  const p = (...kids) => toMarkdown(node('div', {}, node('p', {}, kids)));
  assert.equal(p('a ', node('b', {}, ' bold '), 'b'), 'a **bold** b');
  assert.equal(p(node('b', {}, 'one'), node('b', {}, ' two')), '**one two**');
  assert.equal(p(node('b', {}, 'x'), node('i', {}, 'y')), '**x**_y_');
  assert.deepEqual(parse(p(node('b', {}, 'x'), node('i', {}, 'y')))[0].lines[0].map((k) => k.t), ['b', 'i']);
  assert.equal(p(node('b', {}, ' ')), '');
  assert.equal(p('go to ', node('a', { href: 'https://example.com/x' }, 'https://example.com/x'), '.'), 'go to <https://example.com/x>.');
  assert.equal(p(node('a', { href: 'javascript:alert(1)' }, 'click')), 'click', 'only links Core opens are kept');
});

test('pasted from Google Docs, ClickUp, Word and web pages', () => {
  const md = (html) => toMarkdown(dom(html));
  // Google Docs: everything in one <b> that isn't bold, styles on spans.
  assert.equal(md('<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><h2 dir="ltr"><span style="font-weight:700">Launch plan</span></h2><p dir="ltr"><span style="font-weight:400">We open </span><span style="font-weight:700">Friday</span><span style="font-weight:400">.</span></p><ul><li dir="ltr" aria-level="1"><p dir="ltr"><span>Flyer</span></p></li><ul><li dir="ltr"><p><span>Both sizes</span></p></li></ul></ul></b><br class="Apple-interchange-newline">'),
    '## Launch plan\n\nWe open **Friday**.\n\n- Flyer\n  - Both sizes');
  // Checklists, from apps that use real boxes and ones that only say so.
  assert.equal(md('<ul><li><input type="checkbox" checked="">Book the room</li><li><input type="checkbox">Send invites</li></ul>'), '- [x] Book the room\n- [ ] Send invites');
  assert.equal(md('<ul><li role="checkbox" aria-checked="true"><span>Sent</span></li><li role="checkbox" aria-checked="false"><span>Paid</span></li></ul>'), '- [x] Sent\n- [ ] Paid');
  // Code with its language.
  assert.equal(md('<pre><code class="language-sql">select 1;\nselect 2;\n</code></pre>'), '```sql\nselect 1;\nselect 2;\n```');
  // A real table, and one only used for layout.
  assert.equal(md('<table><tbody><tr><td>Size</td><td>Price</td></tr><tr><td>A5</td><td><p>$40</p><p>rush $60</p></td></tr></tbody></table>'), '| Size | Price |\n| --- | --- |\n| A5 | $40<br>rush $60 |');
  assert.equal(md('<table><tr><td><p>Hello</p><p>Bye</p></td></tr></table>'), 'Hello\n\nBye');
  // Nothing that runs or tracks comes through.
  assert.equal(md('<style>p{color:red}</style><script>alert(1)</script><p onclick="x()">Fine<img src="https://t.example.com/p.gif" width="1" height="1"></p><iframe src="https://example.com"></iframe>'), 'Fine');
  assert.equal(md('<p>Before</p><img src="https://example.com/pic.png" alt="The [new] logo"><div>After</div>'), 'Before\n\n![The  new  logo](https://example.com/pic.png)\n\nAfter');
  // Divs and line breaks are lines; empty ones end a paragraph.
  assert.equal(md('<div>one</div><div>two</div><div><br></div><div>three<br>four</div>'), 'one\n\ntwo\n\nthree\nfour');
  assert.equal(md('<p>a&nbsp;&nbsp;b</p>'), 'a b');
});
