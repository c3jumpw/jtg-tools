/* Update rhythm: how often each client should hear from us, and when the
 * next update is due. A client with no cadence is never due. */

export const CADENCES = [
  { id: 'none', label: 'No rhythm', days: 0 },
  { id: 'weekly', label: 'Weekly', days: 7 },
  { id: 'biweekly', label: 'Every two weeks', days: 14 },
  { id: 'monthly', label: 'Monthly', days: 30 }
];
const DAY = 86400000;
export const SOON_DAYS = 2;

/** { state: 'none' | 'ok' | 'soon' | 'overdue', dueAt, daysLeft }
 *  A client on a rhythm with nothing published yet is overdue. */
export function dueInfo(cadence, lastPublishedAt, now = Date.now()) {
  const c = CADENCES.find((x) => x.id === cadence);
  if (!c || !c.days) return { state: 'none', dueAt: null, daysLeft: null };
  if (!lastPublishedAt) return { state: 'overdue', dueAt: null, daysLeft: null };
  const due = new Date(lastPublishedAt).getTime() + c.days * DAY;
  // Whole days: due in 1.5 days is "1 day"; overdue by 2 days and an hour is "2 days" (at least 1).
  const daysLeft = due < now ? -Math.max(1, Math.floor((now - due) / DAY)) : Math.floor((due - now) / DAY);
  return { state: due < now ? 'overdue' : daysLeft <= SOON_DAYS ? 'soon' : 'ok', dueAt: new Date(due).toISOString(), daysLeft };
}
