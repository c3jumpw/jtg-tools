/* One icon set for the whole app: 24-unit line icons, drawn with the text's
 * colour (stroke: currentColor), so the menu, the phone bar, buttons and
 * tabs all match (MK, Dec 15: "icons … perfectly blend"). Add an icon by
 * adding its path here; use it with icon('name'). */

const PATHS = {
  dashboard: 'M4 4h7v7H4zM13 4h7v4h-7zM13 11h7v9h-7zM4 14h7v6H4z',
  work: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18M8.5 12.5l2.5 2.5l4.5-5',
  leads: 'M12 3.5l2.6 5.4l5.9.8l-4.3 4.1l1 5.9L12 16.9l-5.2 2.8l1-5.9l-4.3-4.1l5.9-.8z',
  inbox: 'M4 13.5l2.5-8h11l2.5 8V19H4zM4 13.5h4.5l1.5 2.5h4l1.5-2.5H20',
  capture: 'M12 3.5a3 3 0 0 1 3 3V12a3 3 0 0 1-6 0V6.5a3 3 0 0 1 3-3zM6 11.5a6 6 0 0 0 12 0M12 17.5V20.5M9 20.5h6',
  chat: 'M4 5h16v11.5h-9l-4.5 3.5v-3.5H4zM8 9.5h8M8 12.5h5',
  pipeline: 'M4 5h4.5v14H4zM9.75 5h4.5v9h-4.5zM15.5 5H20v11.5h-4.5z',
  contacts: 'M12 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8M4.5 20a7.5 7.5 0 0 1 15 0',
  'crm-tasks': 'M9 4h6v3H9zM9 5.5H5.5V20h13V5.5H15M9 13.5l2 2l4-4.5',
  clients: 'M4 8h16v11.5H4zM9 8V5h6v3M4 13h16',
  requests: 'M4 13.5l3-8.5h10l3 8.5V19H4zM4 13.5h5l1 2.5h4l1-2.5h5',
  accounts: 'M9 11a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7M2.5 20a6.5 6.5 0 0 1 13 0M16 4.2a3.5 3.5 0 0 1 0 6.6M18 14.2a6.5 6.5 0 0 1 3.5 5.8',
  orgs: 'M3 20.5h18M5 20.5V8l7-4.5L19 8v12.5M9.5 20.5v-5h5v5M9 11h.01M15 11h.01',
  prompts: 'M6.5 3h8L18.5 7v14h-12zM14.5 3v4h4M9.5 12h6M9.5 16h6',
  assistants: 'M7 8.5h10V19H7zM12 4.5v4M10 12.5h.01M14 12.5h.01M10 16h4M4.5 12.5v3M19.5 12.5v3',
  team: 'M12 11a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7M5.5 20a6.5 6.5 0 0 1 13 0M4.5 6.5v4M2.5 8.5h4',
  changelog: 'M3.5 12a8.5 8.5 0 1 0 2.8-6.3M3.5 4v5h5M12 8v4.5l3 1.8',
  guide: 'M12 6.5c-2-1.5-5-2-8-1.5v13c3-.5 6 0 8 1.5c2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5zM12 6.5v13',
  admin: 'M4 6.5h9M17 6.5h3M4 12h3M11 12h9M4 17.5h11M19 17.5h1M15 4.5v4M9 10v4M17 15.5v4',
  settings: 'M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.5l-2-3.4l-2.3 1a7.6 7.6 0 0 0-2.6-1.5L14.2 2.5h-4.4l-.3 2.6a7.6 7.6 0 0 0-2.6 1.5l-2.3-1l-2 3.4l2 1.5a7.6 7.6 0 0 0 0 3l-2 1.5l2 3.4l2.3-1a7.6 7.6 0 0 0 2.6 1.5l.3 2.6h4.4l.3-2.6a7.6 7.6 0 0 0 2.6-1.5l2.3 1l2-3.4z',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14M20 20l-3.6-3.6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  list: 'M8.5 6.5H20M8.5 12H20M8.5 17.5H20M4 6.5h.01M4 12h.01M4 17.5h.01',
  board: 'M4 4.5h6.5v15H4zM13.5 4.5H20v9h-6.5z',
  calendar: 'M4 6.5h16v13.5H4zM4 10.5h16M8 4v4M16 4v4',
  expand: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7',
  shrink: 'M20 10h-6V4M14 10l6-6M4 14h6v6M10 14l-6 6',
  close: 'M6 6l12 12M18 6L6 18',
  fold: 'M11 7l-5 5l5 5M18 7l-5 5l5 5',
  unfold: 'M13 7l5 5l-5 5M6 7l5 5l-5 5',
  plus: 'M12 5v14M5 12h14',
  funnels: 'M4 5h16l-6.2 7.3v6.2l-3.6 1.7v-7.9z',
  'site-requests': 'M3.5 5h17v14h-17zM3.5 9h17M8 14.5h5M13 12l3 2.5l-3 2.5',
  trash: 'M4.5 6.5h15M9 6.5V4h6v2.5M6.5 6.5l1 13.5h9l1-13.5M10 10.5v6M14 10.5v6',
  download: 'M12 4v11M7.5 11l4.5 4.5l4.5-4.5M5 19.5h14',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  link: 'M10 13.5a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10.5a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2',
  picture: 'M4 5h16v14H4zM4 16l4.5-4.5l4 4l2.5-2.5l5 5M15.5 9.5h.01',
  numbers: 'M10 6.5h10M10 12h10M10 17.5h10M4 5l1.5-.8v4.6M4 14.2c.3-1.4 2.6-1.3 2.6.1c0 1-2.6 1.7-2.6 3h2.7',
  checks: 'M4 5h5v5H4zM5.3 7.4l1 1l1.6-1.9M13 7.5h7M4 14h5v5H4zM13 16.5h7',
  prev: 'M15 6l-6 6l6 6',
  next: 'M9 6l6 6l-6 6',
  // Tabs, menu lines and section titles (MK, Dec 23: "add icons … before section titles").
  spaces: 'M12 3.5l8.5 4.5L12 12.5L3.5 8zM3.5 12l8.5 4.5l8.5-4.5M3.5 16l8.5 4.5l8.5-4.5',
  flag: 'M6 21V4M6 4.5h12l-2.5 4l2.5 4H6',
  folder: 'M3.5 6h6l2 2.5h9v10.5h-17z',
  ask: 'M4 4.5h16v12h-8.5L7 20.5v-4H4zM9.8 8.9a2.3 2.3 0 1 1 3 2.2c-.6.2-.8.6-.8 1.1M12 14.2h.01',
  today: 'M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4',
  upcoming: 'M4 6.5h16v13.5H4zM4 10.5h16M8 4v4M16 4v4M9 15.2h6M12.8 13l2.2 2.2l-2.2 2.2',
  handoff: 'M9 11a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7M2.5 20a6.5 6.5 0 0 1 10.5-5.1M14 18h7M18 15l3 3l-3 3',
  done: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18M8.5 12.5l2.5 2.5l4.5-5',
  bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5h4',
  clock: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 0 0 0-17M12 7.5V12l3 2',
  home: 'M4 11l8-7l8 7M6 9.5V20h12V9.5M10 20v-5.5h4V20',
  phone: 'M7.5 3h9v18h-9zM11 18h2',
  devices: 'M3 5h13v9H3zM6.5 18H12M9.5 14v4M17 9.5h4.5v10H17z',
  key: 'M8 11.5a4 4 0 1 0 0 8a4 4 0 0 0 0-8M11 12.8L20 4M16.5 7.4l2.6 2.6M13.8 10l2 2',
  pin: 'M12 21c-4-4.8-6-8-6-11a6 6 0 0 1 12 0c0 3-2 6.2-6 11zM12 7.8a2.2 2.2 0 1 0 0 4.4a2.2 2.2 0 0 0 0-4.4',
  map: 'M10 4.5h4v4h-4zM4 15.5h4v4H4zM16 15.5h4v4h-4zM12 8.5V12M6 15.5V12h12v3.5',
  shield: 'M12 3l7.5 2.8v5.4c0 4.6-3 7.9-7.5 9.8c-4.5-1.9-7.5-5.2-7.5-9.8V5.8zM8.8 12l2.3 2.3l4.2-4.6',
  test: 'M9.5 3.5h5M10.5 3.5v6L5 19.5h14L13.5 9.5v-6M7.6 15h8.8',
  spark: 'M12 3.5l1.9 5.6l5.6 1.9l-5.6 1.9L12 18.5l-1.9-5.6L4.5 11l5.6-1.9zM18.5 16.5v4M16.5 18.5h4',
  mail: 'M3.5 5.5h17v13h-17zM3.5 7l8.5 6.5L20.5 7',
  globe: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 0 0 0-17M3.5 12h17M12 3.5c-5 5-5 12 0 17c5-5 5-12 0-17',
  updates: 'M4 10v4h3.5l8 4.5v-13l-8 4.5zM18.5 9.5c1.3 1.4 1.3 3.6 0 5M7.5 14.5V19H10',
  receipt: 'M5.5 3.5v17l2.2-1.5l2.1 1.5l2.2-1.5l2.2 1.5l2.1-1.5l2.2 1.5v-17zM9 8.5h6M9 12.5h6',
  portfolio: 'M4 4.5h7v8H4zM13 4.5h7v5h-7zM4 14.5h7v5H4zM13 11.5h7v8h-7z',
  profile: 'M4 5h16v14H4zM9 9a1.8 1.8 0 1 0 0 3.6A1.8 1.8 0 0 0 9 9M6.3 16.3a2.8 2.8 0 0 1 5.4 0M14.5 10h3M14.5 13.5h3',
  heart: 'M12 19.5S4 15 4 9.3a4.2 4.2 0 0 1 8-1.9a4.2 4.2 0 0 1 8 1.9c0 5.7-8 10.2-8 10.2z',
  lock: 'M5.5 10.5h13v10h-13zM8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3M12 14.5v2',
  eye: 'M2.5 12c5-8.5 14-8.5 19 0c-5 8.5-14 8.5-19 0M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6',
  archive: 'M3.5 5h17v4h-17zM5 9v10.5h14V9M10 13h4',
  hand: 'M7 12.5V7a1.4 1.4 0 0 1 2.8 0v4M9.8 10.5V5a1.4 1.4 0 0 1 2.8 0v5.5M12.6 10.5V6a1.4 1.4 0 0 1 2.8 0v6M15.4 11V8.5a1.4 1.4 0 0 1 2.8 0V15a5.5 5.5 0 0 1-5.5 5.5c-2.5 0-4-.8-5.3-2.8L4.6 14a1.5 1.5 0 0 1 2.4-1.6z',
  later: 'M12 5.5a7.5 7.5 0 1 0 0 15a7.5 7.5 0 0 0 0-15M9.8 10.2h4.4l-4.4 5.6h4.4M4 6l2.8-2.5M20 6l-2.8-2.5',
  share: 'M20 4L3.5 11l6.5 2.5L12.5 20zM10 13.5L20 4',
  skip: 'M5 6l8 6l-8 6zM17 6v12',
  write: 'M4 4.5h16v11.5H10l-4 4v-4H4zM8 8.5h8M8 12h5',
  // Notebooks (js/notebook.js, js/editor.js).
  notebook: 'M6.5 3.5h12v17h-12zM10 3.5v17M4.5 7.5h3M4.5 12h3M4.5 16.5h3M13 8h2.5M13 11.5h2.5',
  notebooks: 'M6.5 3.5h12v17h-12zM10 3.5v17M4.5 7.5h3M4.5 12h3M4.5 16.5h3M13 8h2.5M13 11.5h2.5',
  clip: 'M19.5 11.5l-7.6 7.6a4.6 4.6 0 0 1-6.5-6.5l8-8a3.1 3.1 0 0 1 4.4 4.4l-7.9 7.9a1.5 1.5 0 0 1-2.2-2.2l7.2-7.1',
  code: 'M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5',
  smile: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 0 0 0-17M8.6 14.2a4 4 0 0 0 6.8 0M9.3 9.8h.01M14.7 9.8h.01',
  reply: 'M9.5 6.5L4.5 11.5l5 5M4.5 11.5h9a6 6 0 0 1 6 6v1',
  quote: 'M5 17.5c2.6-.6 4-2.4 4-5.2V7H4.5v5H9M15 17.5c2.6-.6 4-2.4 4-5.2V7h-4.5v5H19',
  table: 'M4 5h16v14H4zM4 10h16M4 14.5h16M10 5v14',
  line: 'M4 12h16',
  indent: 'M4 5.5h16M11 10h9M11 14h9M4 18.5h16M4 9.5l3 2.5l-3 2.5',
  outdent: 'M4 5.5h16M11 10h9M11 14h9M4 18.5h16M7 9.5L4 12l3 2.5',
  undo: 'M8.5 5L4.5 9l4 4M4.5 9H14a5.5 5.5 0 0 1 0 11h-3',
  redo: 'M15.5 5l4 4l-4 4M19.5 9H10a5.5 5.5 0 0 0 0 11h3',
  tack: 'M9 4h6M10 4v6l-3 3.5h10L14 10V4M12 13.5V20',
  copy: 'M9 8.5h10.5V20H9zM5.5 15.5h-1V4H15v1.5',
  signout: 'M14 4h5v16h-5M10 8l-4 4l4 4M6 12h9',
  colors: 'M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 2-1 1.5-2.2c-.6-1.5.3-2.8 2-2.8h1.6c2 0 3.4-1.4 3.4-3.6C20.5 7 16.7 3.5 12 3.5M7.5 12h.01M9.5 8h.01M14 7h.01'
};

/** An icon as an <svg>. size in px (default 18). Decorative: hidden from screen readers. */
export function icon(name, size = 18) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  const heavy = name === 'more';
  for (const [k, v] of Object.entries({ class: 'ico', width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': heavy ? 3 : 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, String(v));
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', PATHS[name] || PATHS.more);
  svg.appendChild(path);
  return svg;
}

/** A tab's, menu line's or section title's words with its icon in front. */
export const withIcon = (name, label, size = 16) => [hasIcon(name) ? icon(name, size) : null, label].flat().filter(Boolean);

/** Which icon each tab carries, page by page. */
export const TAB_ICONS = {
  mywork: { today: 'today', input: 'ask', upcoming: 'upcoming', inbox: 'clock', delegated: 'handoff', done: 'done', calendar: 'calendar' },
  inbox: { new: 'bell', all: 'inbox', archived: 'archive' },
  account: { crm: 'crm-tasks', notebook: 'notebook', updates: 'updates', portfolio: 'portfolio', statement: 'receipt', sites: 'site-requests', people: 'contacts', staff: 'team', settings: 'settings' },
  statement: { work: 'checks', money: 'receipt', client: 'eye' },
  portfolio: { review: 'checks', published: 'done', client: 'eye', sources: 'link' },
  profile: { overview: 'profile', settings: 'settings', details: 'edit', access: 'orgs', personal: 'heart', hr: 'lock' },
  settings: { notifications: 'bell', calendars: 'calendar', appearance: 'colors', time: 'clock', start: 'home', app: 'phone', devices: 'devices' },
  admin: { roles: 'shield', demo: 'test', notify: 'bell', ai: 'spark', orgs: 'orgs', core: 'work', setup: 'plus', map: 'map', keys: 'key' },
  entry: { main: 'profile', notebook: 'notebook' },
  guides: { start: 'home', clients: 'clients', admin: 'admin', settings: 'settings' }
};

export const hasIcon = (name) => Object.prototype.hasOwnProperty.call(PATHS, name);
