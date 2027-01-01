/* MKC Core: the message offered when a deal or lead changes status.
 *
 * Pure helpers for js/sales.js (and lib/status-messages.js, which shares the
 * defaults), so tests can run them without a page. Nothing here sends: the
 * pop-up is the Message dialog, and only its Send button does. */

/** What an email starts with as its subject. A template's own name is for the team, so it's never used. */
export const SUBJECTS = {
  deal_call_booked: 'You’re booked',
  deal_proposal_coming: 'Your proposal is on its way',
  deal_won_start: 'Welcome. Here’s what happens next',
  deal_won_done: 'Your project is finished',
  deal_lost: 'It was great connecting',
  deal_void: 'An update on your project',
  deal_not_fit: 'Great connecting with you'
};

/** The messages each kind of close can start from, as the close dialog lists them. */
export const CLOSE_MESSAGES = {
  won: [['deal_won_start', 'Welcome them, work is starting'], ['deal_won_done', 'Tell them the work is finished']],
  lost: [['deal_lost', 'Thank them, the door is open']],
  void: [['deal_void', 'Tell them it’s closed out']]
};

const WAIVED = { id: 'waived', label: 'We waived the cost', text: 'We’ve waived the cost, so there’s nothing for you to pay.' };
/** Reasons a close can carry, as the client reads them. “Something else” is typed by the sender. */
export const REASONS = {
  won: [{ id: 'paid', label: 'Paid in full', text: 'Your payment is in, so there’s nothing left to pay.' }, WAIVED],
  lost: [
    { id: 'timing', label: 'The timing isn’t right', text: 'I know the timing isn’t right, and that’s okay.' },
    { id: 'budget', label: 'It’s over their budget', text: 'I know the budget isn’t there right now, and that’s okay.' },
    { id: 'another', label: 'They went another way', text: 'I know you’ve decided to go another way, and I wish you the best with it.' },
    { id: 'quiet', label: 'I couldn’t reach them', text: 'I haven’t been able to reach you, so I’m closing it for now.' },
    WAIVED
  ],
  void: [WAIVED, { id: 'unneeded', label: 'It’s no longer needed', text: 'Since it’s no longer needed, I’ve taken it off our list.' }]
};

/** Which kind of close a status is: won, lost, void (archived), or null for any other step. */
export function closeKind(status) {
  const s = String(status || '').toLowerCase();
  if (/\bwon\b/.test(s)) return 'won';
  if (/\blost\b/.test(s)) return 'lost';
  return /archiv/.test(s) ? 'void' : null;
}

/** The template a status offers, 'own' for an empty message, or '' to stay quiet. */
export const offerFor = (offers, status) => (offers && offers[String(status || '').trim().toLowerCase()]) || '';

const tidy = (s) => s.replace(/ {2,}/g, ' ').replace(/ +\n/g, '\n').replace(/\n +/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const MARK = /[ \t]*\{\{\s*closeReason\s*\}\}[ \t]*/g;

/** A template's text with its {{closeReason}} filled in, or taken out when there's no reason. */
export const putReason = (text, reason) => (/\{\{\s*closeReason\s*\}\}/.test(text) ? tidy(String(text).replace(MARK, () => (reason ? ` ${reason} ` : ' '))) : String(text));

/** The sender's own words as a sentence. */
export function asSentence(s) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t && !/[.!?…]$/.test(t) ? `${t}.` : t;
}

/** Changes the reason in a message that may have been edited since: swaps the old sentence, else adds the new one at the end. */
export function swapReason(body, was, now) {
  const b = String(body || '');
  if (was && b.includes(was)) return tidy(b.split(was).join(now || ''));
  return now ? tidy(`${b.trimEnd()} ${now}`) : b;
}
