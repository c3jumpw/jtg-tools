import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendEmail, clientFrom, undeliverable } from '../lib/mail.js';

// Client emails come from the client app's address; team sign-in links keep
// the Manager's own FROM_EMAIL (lib/emails.js).
test('client emails use CLIENT_FROM_EMAIL, else FROM_EMAIL', async () => {
  assert.equal(clientFrom({ FROM_EMAIL: 'M <signin@frontrow-manager.example>' }), 'M <signin@frontrow-manager.example>');
  const env = { RESEND_API_KEY: 'k', FROM_EMAIL: 'M <signin@frontrow-manager.example>', CLIENT_FROM_EMAIL: 'F <portal@frontrow.example>' };
  let sent;
  const err = await sendEmail({ to: 'pat@acme.test', subject: 's', html: 'h', text: 't' }, env,
    async (_url, opts) => { sent = JSON.parse(opts.body); return { ok: true }; });
  assert.equal(err, null);
  assert.equal(sent.from, 'F <portal@frontrow.example>');
});

test('no sender address means not configured', async () => {
  const err = await sendEmail({ to: 'pat@acme.test', subject: 's', html: 'h', text: 't' }, { RESEND_API_KEY: 'k' }, async () => ({ ok: true }));
  assert.match(err, /not configured/);
});

// The demo client's contact has a reserved address: nothing is ever sent.
test('reserved addresses (.invalid, example.com) are never emailed', async () => {
  let calls = 0;
  const env = { RESEND_API_KEY: 'k', FROM_EMAIL: 'F <portal@frontrow.example>' };
  for (const to of ['sample.client@frontrow-demo.invalid', 'someone@example.com', 'a@b.example']) {
    assert.equal(await sendEmail({ to, subject: 's', html: 'h', text: 't' }, env, async () => { calls++; return { ok: true }; }), null);
  }
  assert.equal(calls, 0);
  assert.equal(undeliverable('pat@acme.test'), false);
  assert.equal(undeliverable('pat@example.company'), false);
});
