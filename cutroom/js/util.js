// Small shared helpers: time formatting/parsing, names, sizes, DOM.

export const CLIP_COLORS = [
  '#ff6b4a', '#4ab8ff', '#ffc94a', '#7ee081', '#c78bff',
  '#ff7fb5', '#3fd6c9', '#ffa24a', '#9fb4ff', '#d6e05a',
];

/** 83.456 -> "1:23.45" (or "1:02:03.45" when the media is an hour or longer). */
export function formatTime(sec, { forceHours = false, decimals = 2 } = {}) {
  if (!Number.isFinite(sec)) sec = 0;
  const neg = sec < 0;
  sec = Math.abs(sec);
  const factor = 10 ** decimals;
  let total = Math.round(sec * factor) / factor;
  const h = Math.floor(total / 3600);
  total -= h * 3600;
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  const sStr = decimals > 0
    ? s.toFixed(decimals).padStart(decimals + 3, '0')
    : String(Math.round(s)).padStart(2, '0');
  const body = (h > 0 || forceHours)
    ? `${h}:${String(m).padStart(2, '0')}:${sStr}`
    : `${m}:${sStr}`;
  return (neg ? '-' : '') + body;
}

/** Short label for durations: "4.8s", "1m 12s", "1h 03m". */
export function formatDuration(sec) {
  if (!Number.isFinite(sec)) return '0s';
  if (sec < 60) return `${sec < 10 ? sec.toFixed(1) : Math.round(sec)}s`;
  if (sec < 3600) {
    const m = Math.floor(sec / 60);
    return `${m}m ${String(Math.round(sec - m * 60)).padStart(2, '0')}s`;
  }
  const h = Math.floor(sec / 3600);
  return `${h}h ${String(Math.floor((sec - h * 3600) / 60)).padStart(2, '0')}m`;
}

/**
 * Accepts "83.4", "1:23.4", "01:02:03.5", "1:23:04", "90s", "2m".
 * Returns seconds, or null when the text can't be understood.
 */
export function parseTime(text) {
  if (text == null) return null;
  const t = String(text).trim().toLowerCase().replace(',', '.');
  if (!t) return null;
  if (/^\d+(\.\d+)?s$/.test(t)) return parseFloat(t);
  if (/^\d+(\.\d+)?m$/.test(t)) return parseFloat(t) * 60;
  if (!/^[\d:.]+$/.test(t)) return null;
  const parts = t.split(':');
  if (parts.length > 3 || parts.some(p => p === '' || isNaN(Number(p)))) return null;
  let sec = 0;
  for (const p of parts) sec = sec * 60 + Number(p);
  return sec;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const v = bytes / 1024 ** i;
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

/** File-name safe text: letters (any language), digits, spaces, dot, dash, underscore. */
export function safeName(text, fallback = 'clip') {
  const cleaned = String(text || '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} ._-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  return cleaned.slice(0, 80) || fallback;
}

export function baseName(fileName) {
  return String(fileName || '').replace(/\.[^.]+$/, '');
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function uid(prefix = '') {
  return prefix + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

export function debounce(fn, ms) {
  let t;
  const wrapped = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  wrapped.flush = (...args) => { clearTimeout(t); fn(...args); };
  return wrapped;
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'html') node.innerHTML = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: name, style: { display: 'none' } });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function relativeDate(ms) {
  const diff = Date.now() - ms;
  const min = 60_000, hr = 60 * min, day = 24 * hr;
  if (diff < min) return 'just now';
  if (diff < hr) return `${Math.round(diff / min)} min ago`;
  if (diff < day) return `${Math.round(diff / hr)} h ago`;
  if (diff < 7 * day) return `${Math.round(diff / day)} d ago`;
  return new Date(ms).toLocaleDateString();
}

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const supportsFileSystemAccess = typeof window.showOpenFilePicker === 'function';
export const supportsFolderSave = typeof window.showDirectoryPicker === 'function';
