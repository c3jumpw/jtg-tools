import { select, insert, json } from './core.js';
import { MODEL_LEVELS } from '../js/prompts.js';

/* Team-wide settings (frontrow.settings), edited by super admins in
 * Settings → Notifications and Settings → AI drafting. Anything not saved
 * yet uses the default below. */

export const SETTING_DEFAULTS = {
  notify_on_publish: true,   // "Email the client's people" starts ticked when publishing
  digest_weekday: 1,         // weekly summaries go out on this day (0 Sunday … 6 Saturday, New York time)
  reminders: true,           // email the team when a client's update is due or overdue
  report_day: 1,             // day of the month report drafts are started (1–28)
  work_reminders: false,     // morning email of each person's Work items overdue or due today
  ai_level: 'standard'       // Gemini level for writing help (titles, summaries, messages, replies, notes)
};

const VALID = {
  notify_on_publish: (v) => typeof v === 'boolean',
  digest_weekday: (v) => Number.isInteger(v) && v >= 0 && v <= 6,
  reminders: (v) => typeof v === 'boolean',
  report_day: (v) => Number.isInteger(v) && v >= 1 && v <= 28,
  work_reminders: (v) => typeof v === 'boolean',
  ai_level: (v) => MODEL_LEVELS.some((l) => l.id === v)
};

export async function getSettings(db = { select }) {
  const out = { ...SETTING_DEFAULTS };
  try {
    const rows = await db.select('frontrow', 'settings', 'select=key,value') || [];
    for (const r of rows) if (r.key in VALID && VALID[r.key](r.value)) out[r.key] = r.value;
  } catch (e) { console.error('settings read failed', e.message); }
  return out;
}

/** Saves the given keys; unknown keys or bad values answer 400. */
export async function saveSettings(changes, personId, db = { insert }) {
  const bad = Object.keys(changes).filter((k) => !(k in VALID) || !VALID[k](changes[k]));
  if (bad.length) throw json(400, { error: `Not a valid setting: ${bad.join(', ')}.` });
  for (const [key, value] of Object.entries(changes)) {
    await db.insert('frontrow', 'settings', { key, value, updated_at: new Date().toISOString(), updated_by: personId || null }, { onConflict: 'key' });
  }
}
