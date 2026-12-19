/**
 * description-patterns.js — the stored patterns a description is made of, and the two things every
 * described layout reads with them: a month, a year, a line's date. Shared by the cash reader
 * (described-layout.js) and the investment reader (described-investment.js, v0.9.0, PCC R-1206).
 */

import { ParseError, isoDate, monthIndex, yearFor } from './common.js';

export const MAX_PATTERN_CHARS = 300;

/**
 * v0.8.1 (PCC S391 review): a group that repeats and holds a repeat — (a+)+, (\s*\S+)*, (x{1,3})+ — can
 * backtrack without end on a long row, and a stored pattern runs in every family's browser. Refused.
 */
const NESTED_REPEAT = /\((?:[^()\\]|\\.)*(?:[+*]|\{\d+,?\d*\})(?:[^()\\]|\\.)*\)(?:[+*]|\{\d+,\d*\})/;
export const nestedRepeat = (source) => NESTED_REPEAT.test(String(source));

/** One stored pattern → a case-insensitive RegExp, or a ParseError naming where it is. */
export function compilePattern(source, where) {
  if (typeof source !== 'string' || source.length === 0) throw new ParseError(`description: ${where} is not a pattern`);
  if (source.length > MAX_PATTERN_CHARS) throw new ParseError(`description: ${where} is longer than ${MAX_PATTERN_CHARS} characters`);
  if (nestedRepeat(source)) throw new ParseError(`description: ${where} repeats a group that itself repeats — it could run without end on a long row; write it without the nested repeat`);
  try {
    return new RegExp(source, 'i');
  } catch (e) {
    throw new ParseError(`description: ${where} is not a valid pattern: ${e.message}`);
  }
}

export const hasGroup = (source, name) => typeof source === 'string' && source.includes(`(?<${name}>`);

export const monthOf = (v) => {
  const n = Number(v);
  if (Number.isInteger(n) && n >= 1 && n <= 12) return n;
  return monthIndex(v);
};

export const yearOf = (v) => {
  const s = String(v ?? '');
  if (/^\d{4}$/.test(s)) return Number(s);
  if (/^\d{2}$/.test(s)) return 2000 + Number(s);
  return null;
};

/** A line's date, read from the start of its text: { iso, rest } or null. */
export function dateReader(d, period) {
  const re = compilePattern(d.dates.pattern, 'dates.pattern');
  return (head) => {
    const m = re.exec(head);
    if (!m || m.index !== 0) return null;
    const g = m.groups || {};
    const month = monthOf(g.m); const day = Number(g.d);
    if (!month || !(day >= 1 && day <= 31)) return null;
    const y = yearOf(g.y) ?? yearFor(month, day, period);
    return { iso: isoDate(y, month, day), rest: head.slice(m[0].length) };
  };
}
