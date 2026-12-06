/**
 * scotiabank-chequing.js — v0.7.0: Scotiabank personal banking account
 * statement ("Here's what happened in your account"), read through
 * deposit-ledger.js (R-1081 stage 4).
 *
 *   Your account number:
 *   REDACTED  ····3549 ····2637 29
 *   Your Basic Banking Plan account summary
 *   Opening Balance on January 3, 2024  $14,324.74
 *   Date  Transactions  withdrawn ($)  deposited ($)  Balance ($)
 *   Jan 3 Opening Balance  14,324.74
 *   Jan  3  Point  of  sale  purchase  15.00  14,309.74
 *   Fpos Valley Farms Produce Etobicoke ONCA       ← belongs to the line above
 *   Feb 3 Closing Balance  $7,698.25
 *
 * Every line prints its running balance. The page carries mailing marks in the
 * margin (a form code, a sort number, a dash) that the extractor sets at the
 * start of a row or on a row of their own; they are dropped. Written against one
 * published sample (2024).
 */

import { ParseError, collapse, findRow, walk, ignoredRows, finish, HOLDER_LINE, required, monthIndex, monthDayToIso, parseLongDate } from './common.js';
import { readDepositLedger } from './deposit-ledger.js';

export const ID = 'scotiabank-chequing';

export const FINGERPRINT = Object.freeze({
  id: ID,
  version: 'SBSAV 2024',
  label: 'Scotiabank personal banking account statement',
  must: Object.freeze([/Here's what happened in your account/i, /scotiabank\.com/i]),
  mustNot: Object.freeze([]),
});

// A Scotiabank account number: transit, account, suffix ("23549 02637 29"),
// each group possibly masked in a fixture ("····3549 ····2637 29").
const ACCOUNT = /((?:····)?\d{4,5} (?:····)?\d{4,5} \d{2})$/;
const MARGIN = /^(?:SBSAV\S+|-\s*\d{7}|-|\d{6})\s{2,}/;

function classify(t) {
  if (/^(Opening|Closing) Balance on\b/i.test(t)) return 'Account summary: opening / closing balance, carried as the section anchors';
  if (/^(Minus|Plus) total\b/i.test(t)) return 'Account summary: period totals, not a transaction';
  return null;
}

export function parse(pages) {
  const layout = ID;
  // The period: the continuation pages' "January 02 2024 to February 03, 2024"
  // when printed, else the summary's opening and closing dates.
  let period = null;
  const range = findRow(pages, /^([A-Z][a-z]+) (\d{1,2}),? (\d{4}) to ([A-Z][a-z]+) (\d{1,2}),? (\d{4})\b/);
  if (range) {
    const [, m1, d1, y1, m2, d2, y2] = range.match;
    period = { start: parseLongDate(`${m1} ${Number(d1)}, ${y1}`), end: parseLongDate(`${m2} ${Number(d2)}, ${y2}`) };
  } else {
    const o = required(findRow(pages, /^Opening Balance on (.+? \d{1,2}, \d{4})\b/i), layout, 'the opening balance date');
    const c = required(findRow(pages, /^Closing Balance on (.+? \d{1,2}, \d{4})\b/i), layout, 'the closing balance date');
    period = { start: parseLongDate(o.match[1]), end: parseLongDate(c.match[1]) };
  }
  if (!period.start || !period.end) throw new ParseError(`${layout}: the statement period is not two dates`);

  let accountNumber = null;
  for (const r of walk(pages)) {
    const a = ACCOUNT.exec(collapse(r.row));
    if (a) { accountNumber = a[1]; break; }
  }
  if (!accountNumber) throw new ParseError(`${layout}: the account number not found`);

  // The holder: the first name line after the mailing form code on page 1.
  const holders = [];
  const first = pages[0] || [];
  const codeAt = first.findIndex((row) => /^SBSAV/.test(String(row).trim()));
  for (let i = codeAt + 1; codeAt >= 0 && i < first.length; i++) {
    const h = HOLDER_LINE.exec(collapse(first[i]).replace(/^(MR|MRS|MS|MISS|DR)\s+(?=HOLDER-)/, ''));
    if (h) { holders.push(h[1]); break; }
  }
  const labelRow = findRow(pages, /^Your (.+?) account summary$/i);

  const ledger = readDepositLedger(pages, {
    layout,
    isHeader: (t) => /Date Transactions withdrawn \(\$\) deposited \(\$\) Balance \(\$\)$/i.test(t),
    isTableEnd: (t) => /^continued on next page$/i.test(t) || /^Page \d+ of \d+$/i.test(t),
    noise: (t) => /^-?\s*(?:····)?\d{4,7}\b.*HRI/.test(t) || /^SBSAV\S+$/.test(t) || /^\d{2,6}$/.test(t) || /^[-|]+$/.test(t) || /^\*\d+\*$/.test(t),
    strip: (row) => {
      let s = String(row).trim();
      while (MARGIN.test(s)) s = s.replace(MARGIN, '');
      return s;
    },
    dateOf: (head) => {
      const d = /^([A-Z][a-z]{2}) (\d{1,2})(?: (.*))?$/.exec(head);
      if (!d || !monthIndex(d[1])) return null;
      return { iso: monthDayToIso(`${d[1]} ${d[2]}`, period), rest: d[3] || '' };
    },
    opening: /^Opening Balance$/i,
    closing: /^Closing Balance$/i,
    wrap: 'after',
  });

  const ignored = ignoredRows(pages, { consumed: ledger.consumed, classify, layout });
  return finish({
    layout, issuer: 'Scotiabank', documentType: 'chequing', period,
    sections: [{
      identity: { accountNumber, holders, label: labelRow ? labelRow.match[1] : null },
      period: { ...period },
      opening: { balance: ledger.opening, printed: true },
      closing: { balance: ledger.closing, printed: true },
      items: ledger.items,
      positions: null,
    }],
    ignored,
  });
}
