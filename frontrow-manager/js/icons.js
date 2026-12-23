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
  download: 'M12 4v11M7.5 11l4.5 4.5l4.5-4.5M5 19.5h14',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  link: 'M10 13.5a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10.5a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2',
  picture: 'M4 5h16v14H4zM4 16l4.5-4.5l4 4l2.5-2.5l5 5M15.5 9.5h.01',
  numbers: 'M10 6.5h10M10 12h10M10 17.5h10M4 5l1.5-.8v4.6M4 14.2c.3-1.4 2.6-1.3 2.6.1c0 1-2.6 1.7-2.6 3h2.7',
  checks: 'M4 5h5v5H4zM5.3 7.4l1 1l1.6-1.9M13 7.5h7M4 14h5v5H4zM13 16.5h7',
  prev: 'M15 6l-6 6l6 6',
  next: 'M9 6l6 6l-6 6',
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

export const hasIcon = (name) => Object.prototype.hasOwnProperty.call(PATHS, name);
