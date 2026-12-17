/* MKC Core — reading a lot of rows. The database's API (PostgREST on Supabase) answers at most
 * 1,000 rows a call, and an address can only hold so many ids. Work needs both once a ClickUp
 * space with thousands of items has been brought in (lib/space-import.js). Each function takes
 * the same db ({ select }) the rest of the code passes around, so tests can use a fake. */

/** Every row of a query, a page at a time: the database's API answers at most 1,000 rows a call.
 *  The query must give an order that doesn't change between pages (order=id.asc). */
export async function selectAll(db, schema, table, query, { page = 1000, max = 50000 } = {}) {
  const out = [];
  for (let off = 0; off < max; off += page) {
    const rows = await db.select(schema, table, `${query}&limit=${page}&offset=${off}`) || [];
    out.push(...rows);
    // A short page is the last one, unless the API's own cap is lower than `page`: caps are round
    // numbers, so a short page that isn't one is certainly the end, and a round one is checked.
    if (!rows.length || (rows.length < page && rows.length % 50 !== 0)) break;
    if (rows.length < page) { page = rows.length; }
  }
  return out;
}

/** Rows matching a long list of ids (column=in.(…)), asked for in parts so the address never grows
 *  too long, each part in pages. `order` must put the rows in one fixed order (default: the column). */
export async function selectIn(db, schema, table, query, column, ids, { size = 120, order = `${column}.asc` } = {}) {
  const out = [];
  for (let i = 0; i < ids.length; i += size) out.push(...await selectAll(db, schema, table, `${query}&${column}=in.(${ids.slice(i, i + size).join(',')})&order=${order}`));
  return out;
}
