import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayKey, monthWeeks, movedDue } from '../js/calendar.js';

test('calendar: months run Sunday to Saturday and cover every day', () => {
  for (let m = 0; m < 24; m++) {
    const y = 2026 + Math.floor(m / 12); const mo = m % 12;
    const weeks = monthWeeks(y, mo);
    assert.ok(weeks.length >= 4 && weeks.length <= 6);
    for (const w of weeks) assert.equal(w.length, 7);
    assert.equal(new Date(`${weeks[0][0].key}T12:00:00`).getDay(), 0);
    const inMonth = weeks.flat().filter((c) => c.inMonth);
    assert.equal(inMonth.length, new Date(y, mo + 1, 0).getDate());
    assert.equal(inMonth[0].day, 1);
  }
  const dec = monthWeeks(2026, 11);
  assert.equal(dec[0][0].key, '2026-11-29');
  assert.equal(dec.at(-1).at(-1).key, '2027-01-02');
});

test('calendar: day keys and moving an item to another day', () => {
  assert.equal(dayKey(''), '');
  assert.equal(dayKey('not a date'), '');
  assert.equal(dayKey(new Date(2026, 11, 5, 9, 30).toISOString()), '2026-12-05');
  assert.equal(movedDue({ due_at: null }, '2026-12-09'), '2026-12-09');
  assert.equal(movedDue({ due_at: '2026-12-03T12:00:00Z', due_has_time: false }, '2026-12-09'), '2026-12-09');
  const timed = movedDue({ due_at: new Date(2026, 11, 3, 15, 45).toISOString(), due_has_time: true }, '2026-12-09');
  const t = new Date(timed);
  assert.deepEqual([t.getFullYear(), t.getMonth(), t.getDate(), t.getHours(), t.getMinutes()], [2026, 11, 9, 15, 45]);
});

test('calendar: draws a month with items on their days and a No due date tray', async () => {
  const { monthCalendar } = await import('../js/calendar.js');
  const el = (tag, attrs = {}, kids = []) => ({
    tag, attrs, kids: [kids].flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false),
    listeners: {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(t, f) { this.listeners[t] = f; }, classList: { add() {}, remove() {} }
  });
  const text = (n) => (typeof n === 'string' ? n : n.kids.map(text).join(''));
  const all = (n, f, out = []) => { if (typeof n !== 'string') { if (f(n)) out.push(n); n.kids.forEach((k) => all(k, f, out)); } return out; };
  const now = new Date();
  const due = new Date(now.getFullYear(), now.getMonth(), 15, 12).toISOString();
  const items = [{ id: 'a', title: 'Invented task', due_at: due }, { id: 'b', title: 'Undated task', due_at: null }];
  const moved = [];
  const cal = monthCalendar({ h: el }, {
    scope: 'test', items, undated: true, redraw() {}, onMove: (i, d) => moved.push([i.id, d]),
    chip: (i) => el('a', { class: 'cal-item' }, i.title)
  });
  const days = all(cal, (n) => n.tag === 'td');
  assert.ok(days.length >= 28);
  const day15 = days.find((d) => d.attrs['aria-label'].includes(', 1 due'));
  assert.ok(day15 && text(day15).includes('Invented task'));
  const tray = all(cal, (n) => n.tag === 'section')[0];
  assert.ok(text(tray).includes('Undated task'));
  const chips = all(cal, (n) => n.attrs.class === 'cal-item');
  assert.ok(chips.every((c) => c.attrs.draggable === 'true'));
  // Dropping the dated item on the tray clears its due date.
  tray.listeners.drop({ preventDefault() {}, dataTransfer: { getData: () => 'a', types: ['text/x-work-item'] } });
  assert.deepEqual(moved, [['a', null]]);
});
