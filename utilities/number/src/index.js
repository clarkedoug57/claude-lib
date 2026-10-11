/**
 * number — the numeric helpers an app writes in a dozen places until they are
 * lifted. Measured in Portfolio Command Center (R-714, S284): round2 was defined
 * in 12 files and a two-letter alias in 12 more; one definition each since, and
 * in the library since 0.5.0 (R-718) so the next app starts with them.
 *
 *   num(v, fallback = 0)   a number from anything, or the fallback (never NaN)
 *   numOrNull(v)           a number, or null for blank / '-' / 'N/A' / 'None' / NaN;
 *                          strips thousands separators and a trailing %
 *   round2(n)              to the cent, never NaN (blank → 0)
 *   round2OrNull(n)        to the cent, or null when there is no number
 *   cents                  = round2 (the name a money-handling service tends to use)
 *   clamp(v, lo, hi)       v within [lo, hi]; a non-number is lo
 *   median(xs)             of the finite values, null when there are none
 *   parseNum(v)            a number from a string that may carry commas, else 0
 *
 * Pure. Imports nothing.
 */

export function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function numOrNull(v) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  if (s === '-' || /^n\/?[ad]$/i.test(s) || /^none$/i.test(s)) return null;
  const n = Number(s.replace(/[,%]/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100 || 0;
}

export function round2OrNull(n) {
  return Number.isFinite(Number(n)) && n !== '' && n != null ? Math.round(Number(n) * 100) / 100 : null;
}

export const cents = round2;

export function clamp(v, lo = 0, hi = 10) {
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

export function median(xs) {
  const v = (xs || []).filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export function parseNum(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return Number(v.replace(/,/g, '')) || 0;
  return 0;
}
