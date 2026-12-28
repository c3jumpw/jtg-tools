import { select, insert, json } from './core.js';
import { SALES, salesLists, lookup, nyDayOf, RELATIONSHIP_TYPES } from './sales.js';
import { requireSales } from './sales-edit.js';
import { isCoreRecord } from './list-home.js';

/* MKC Core — a Sales list as a spreadsheet (CSV), every record and every
 * field, for the CRM's "export" and as a copy to keep before ClickUp goes.
 *
 * Archived records are in it too (an Archived column says which). Dates are
 * days in New York (YYYY-MM-DD), amounts plain numbers, several choices or
 * linked records separated by "; ". A cell a spreadsheet would run as a
 * formula (=, +, -, @) starts with an apostrophe instead.
 *
 * Managers and super admins, as for the rest of Sales. Audited (sales.export).
 */

const DB = { select, insert };
const bad = (message) => json(400, { error: message });
const NY_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const day = (iso) => (iso ? NY_DAY.format(new Date(iso)) : '');

/** One value as a spreadsheet cell's text. */
export function cellText(f, refs) {
  const v = f.value;
  if (v === null || v === undefined) return '';
  if (RELATIONSHIP_TYPES.includes(f.type)) return (Array.isArray(v) ? v : []).map((id) => (refs.get(String(id)) || {}).name || String(id)).join('; ');
  if (f.type === 'date') return nyDayOf(v);
  if (f.type === 'labels') return (Array.isArray(v) ? v : [v]).join('; ');
  if (f.type === 'users') return (Array.isArray(v) ? v : []).map((u) => u && (u.name || u.email)).filter(Boolean).join('; ');
  if (f.type === 'checkbox') return v === true || v === 'true' ? 'Yes' : 'No';
  if (typeof v === 'object') return '';
  return String(v);
}

/** RFC 4180 quoting, and no formulas: a cell starting with = + - @ (or a tab) gets an apostrophe. */
export function csvCell(text) {
  let s = String(text ?? '');
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** GET ?view=export&key= → { filename, count, csv }. */
export async function salesExport(session, key, db = DB) {
  requireSales(session);
  const s = SALES[key];
  if (!s) throw bad('Unknown list.');
  const lists = await salesLists(db, session);
  const l = lists.find((x) => x.kind === s.kind);
  if (!l) throw bad('MKC Core hasn’t copied this list yet.');
  const rows = await db.select('core', 'tasks', `select=clickup_id,name,description,status,priority,due_at,assignees,tags,custom_fields,clickup_created_at,clickup_updated_at,archived,url&list_id=eq.${l.id}&gone=eq.false&order=name.asc&limit=20000`) || [];
  const refs = await lookup(rows.flatMap((r) => (r.custom_fields || []).filter((f) => RELATIONSHIP_TYPES.includes(f.type)).flatMap((f) => (Array.isArray(f.value) ? f.value : []))), lists, db);
  // The table's columns first, then every other field any record uses, by name.
  const names = new Set(rows.flatMap((r) => (r.custom_fields || []).map((f) => String(f.name || '')).filter(Boolean)));
  const fields = [...s.columns.filter((c) => names.has(c)), ...[...names].filter((n) => !s.columns.includes(n)).sort((a, b) => a.localeCompare(b))];
  const head = ['Name', 'Status', ...fields, 'Assigned to', 'Priority', 'Due', 'Tags', 'Created', 'Updated', 'Archived', 'Details', 'Record ID', 'Link'];
  const lines = [head.map(csvCell).join(',')];
  for (const r of rows) {
    const byName = new Map((r.custom_fields || []).map((f) => [String(f.name || ''), f]));
    lines.push([
      r.name, r.status, ...fields.map((n) => (byName.has(n) ? cellText(byName.get(n), refs) : '')),
      (r.assignees || []).map((a) => a && a.name).filter(Boolean).join('; '), r.priority || '', day(r.due_at),
      (r.tags || []).map((t) => (typeof t === 'string' ? t : t && t.name)).filter(Boolean).join('; '),
      day(r.clickup_created_at), day(r.clickup_updated_at), r.archived ? 'Yes' : 'No',
      String(r.description || '').slice(0, 5000), r.clickup_id, isCoreRecord(r.clickup_id) ? '' : (r.url || '')
    ].map(csvCell).join(','));
  }
  try {
    await db.insert('core', 'audit_log', { actor_person_id: session.personId || null, tool: 'sales', action: 'sales.export', entity: 'list', entity_id: l.id, detail: { list: l.kind, records: rows.length } });
  } catch (e) { console.error('sales audit failed', e && e.message); }
  const stamp = NY_DAY.format(new Date());
  // A BOM so Excel reads the accents and dashes right.
  return { filename: `MKC ${s.label} ${stamp}.csv`, count: rows.length, csv: `﻿${lines.join('\r\n')}\r\n` };
}
