/* MKC Core — how it looks and reads for each person (My Profile → Settings).
 *
 *   applyTheme(theme)       sky, midnight, sand, or auto (as the device is set); kept in this browser too
 *   applyTimeZone(tz)       every time shown is in this zone
 *   applyClock('12'|'24')   3:00 PM or 15:00
 *   applyTextSize(size)     '', large or largest: this browser only
 *   zonedToIso(value, tz)   a picked date and time, in the person's zone, as an instant */

export const THEMES = [
  { id: 'sky', name: 'Sky', what: 'Bright and airy: white workspace, soft grey around it, the logo’s royal blue.', paper: '#F3F6FA', surface: '#FFFFFF', side: '#F3F6FA', line: '#E1E6EE', accent: '#2152C4', ink: '#12263F', meta: '#F3F6FA' },
  { id: 'midnight', name: 'Midnight', what: 'Dark navy from the logo, easy on the eyes at night, with bright blue highlights.', paper: '#0B1322', surface: '#111B2D', side: '#0B1322', line: '#22314A', accent: '#5B93FF', ink: '#E6EDF7', meta: '#0B1322' },
  { id: 'sand', name: 'Sand', what: 'Warm linen and paper tones with a calm deep teal.', paper: '#F3EEE6', surface: '#FFFDF9', side: '#F3EEE6', line: '#E6DDCF', accent: '#12706A', ink: '#2A2420', meta: '#F3EEE6' }
];

/* ---- time zone and clock ----
 * Every time MKC Core shows (toLocaleString, toLocaleDateString,
 * toLocaleTimeString) is shown in the person's chosen time zone. Code that
 * names its own time zone (a date-only due date shown in UTC, New York for
 * the daily emails) keeps it. Unset: the browser's own zone. The same goes
 * for the clock: 24-hour times unless the code asks for one kind. */
let ZONE = null;
let CLOCK = '12';
export const validZone = (tz) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return Boolean(tz); } catch { return false; } };
export function applyTimeZone(tz) {
  ZONE = tz && validZone(tz) ? tz : null;
  wrapDates();
}
export function applyClock(clock) {
  CLOCK = clock === '24' ? '24' : '12';
  wrapDates();
}
function wrapDates() {
  if (Date.prototype.toLocaleString.mkcZoned) return;
  const wrap = (fn) => {
    const zoned = function zoned(locales, opts) {
      const o = { ...(opts || {}) };
      if (ZONE && !o.timeZone) o.timeZone = ZONE;
      if (CLOCK === '24' && o.hour12 === undefined && !o.hourCycle) o.hourCycle = 'h23';
      return fn.call(this, locales, Object.keys(o).length ? o : opts);
    };
    zoned.mkcZoned = true;
    return zoned;
  };
  Date.prototype.toLocaleString = wrap(Date.prototype.toLocaleString);
  Date.prototype.toLocaleDateString = wrap(Date.prototype.toLocaleDateString);
  Date.prototype.toLocaleTimeString = wrap(Date.prototype.toLocaleTimeString);
}
export const myZone = () => ZONE || Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A datetime-local value ("2027-01-12T09:30"), read in the person's time zone, as an ISO instant. */
export function zonedToIso(value, tz = myZone()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(value || ''));
  if (!m) return null;
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  // The zone's offset at that moment, found by formatting it there; twice, for days the clocks change.
  const offset = (t) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - t;
  };
  let t = asUtc - offset(asUtc);
  t = asUtc - offset(t);
  return new Date(t).toISOString();
}

/* ---- theme ---- */

const dark = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
let CHOSEN = 'sky';
if (dark && dark.addEventListener) dark.addEventListener('change', () => { if (CHOSEN === 'auto') applyTheme('auto'); });

export function applyTheme(theme) {
  CHOSEN = theme === 'auto' ? 'auto' : (THEMES.find((x) => x.id === theme) || THEMES[0]).id;
  const t = THEMES.find((x) => x.id === (CHOSEN === 'auto' ? (dark && dark.matches ? 'midnight' : 'sky') : CHOSEN));
  if (t.id === 'sky') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t.id);
  try { if (CHOSEN === 'sky') localStorage.removeItem('theme'); else localStorage.setItem('theme', CHOSEN); } catch { /* private mode */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t.meta);
}

/* ---- text size, for this browser: a phone and a computer need different ones ---- */

export const TEXT_SIZES = [['', 'Standard'], ['large', 'Large'], ['largest', 'Largest']];
export const textSize = () => { try { return localStorage.getItem('text') || ''; } catch { return ''; } };
export function applyTextSize(size) {
  const s = TEXT_SIZES.some((t) => t[0] === size) ? size : '';
  if (s) document.documentElement.setAttribute('data-text', s); else document.documentElement.removeAttribute('data-text');
  try { if (s) localStorage.setItem('text', s); else localStorage.removeItem('text'); } catch { /* private mode */ }
}
