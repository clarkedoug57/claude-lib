/**
 * page-all — read a range-paged query to completion.
 *
 * PostgREST caps every select at 1,000 rows whatever the client asks (measured in
 * Portfolio Command Center, R-362; three services then carried this loop until
 * R-714 made it one). A reader that wants everything pages until a short page.
 *
 *   pageAll(build, { pageSize = 1000, orderBy = null })
 *     build()   returns a FRESH query builder each call — the range is applied here,
 *               and a builder cannot be ranged twice
 *     orderBy   a column to order by ascending first; a total order (an id) makes
 *               the pages gap- and duplicate-free
 *   The builder's contract: `.order(col, { ascending })` and `.range(from, to)` return
 *   a builder; awaiting it yields `{ data, error }`. That is supabase-js, and anything
 *   shaped like it.
 *   Throws an Error carrying the database's message — a failed page is never an
 *   empty page.
 *
 * Pure. Imports nothing.
 */

export async function pageAll(build, { pageSize = 1000, orderBy = null } = {}) {
  if (typeof build !== 'function') throw new TypeError('pageAll: build must be a function returning a fresh query');
  const size = Number(pageSize);
  if (!Number.isInteger(size) || size < 1) throw new RangeError(`pageAll: pageSize must be a positive integer (got ${pageSize})`);
  const all = [];
  for (let from = 0; ; from += size) {
    let q = build();
    if (orderBy) q = q.order(orderBy, { ascending: true });
    const { data, error } = await q.range(from, from + size - 1);
    if (error) throw new Error(error.message || String(error));
    all.push(...(data || []));
    if (!data || data.length < size) return all;
  }
}
