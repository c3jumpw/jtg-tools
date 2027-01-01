// The latest note on a record, without the CRM's tag in front and its name and time at the end (js/text.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { plainNote } from '../js/text.js';

test('A note is shown as somebody wrote it; anything else is left alone', () => {
  assert.equal(plainNote('#note [2026-07-07] The owner is moving to another venture — Ana One | 07/07/2026 | 6:56 PM'), 'The owner is moving to another venture');
  assert.equal(plainNote('#meeting Walked through the pages — twice. — Ana One | 12/05/2026 | 1:00 PM'), 'Walked through the pages — twice.');
  assert.equal(plainNote('#call [2026-12-06] Wants a quote. — Ana One | 12/06/2026 | 10:12 AM\n\nResponse: Send pricing'), 'Wants a quote.\n\nResponse: Send pricing');
  assert.equal(plainNote('Sent the proposal.\nThey’ll answer Friday'), 'Sent the proposal.\nThey’ll answer Friday');
  assert.equal(plainNote('Costs $5 | $10 — see the sheet'), 'Costs $5 | $10 — see the sheet');
  assert.equal(plainNote('#note'), '#note', 'never an empty line');
  assert.equal(plainNote(null), '');
});
