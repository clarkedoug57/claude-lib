/**
 * laurentian-chequing.js — v0.7.0: Laurentian Bank chequing account statement,
 * read through deposit-ledger.js (R-1081 stage 4).
 *
 *   1360,  BOUL.  RENE-LEVESQUE  O.,  BUR.  600  STATEMENT
 *   MONTREAL,  QC  H3G  0E5  010386
 *   HOLDER-1  391
 *   CHEQUING  ACCOUNT
 *   _PERIOD____BRANCH____ACCOUNT  NUMBER_  _
 *   FROM  MAY  24,  2023  TO  MAY  31,  2023  391  ····2862  01
 *   _DATE___DESCRIPTION____WITHDRAWALS____DEPOSITS____BALANCE  $_  _
 *   !  BALANCE  -  PREVIOUS  STATEMENT  0.00  !
 *   MAY  31  Banking  plan  fee  4.00
 *   MAY  31  NEW  BALANCE  4.00-
 *
 * The page prints its bank's name only as a picture; the fingerprint is the
 * table's printed rules and the opening-balance wording, and the bank is its
 * head office address. The balance is printed at the close ("NEW BALANCE",
 * a trailing minus for an overdrawn account); the lines' signs are the one
 * assignment that makes the change from the previous statement's balance.
 * Written against one published sample (2023) that carries a single line.
 */

import { ParseError, collapse, findRow, ignoredRows, finish, HOLDER_LINE, required, monthIndex, isoDate, yearFor, parseLongDate } from './common.js';
import { readDepositLedger } from './deposit-ledger.js';

export const ID = 'laurentian-chequing';

export const FINGERPRINT = Object.freeze({
  id: ID,
  version: 'text-layer 2023',
  label: 'Laurentian Bank chequing account statement',
  must: Object.freeze([/_DATE_+DESCRIPTION_+WITHDRAWALS/, /BALANCE\s+-\s+PREVIOUS\s+STATEMENT/]),
  mustNot: Object.freeze([]),
});

export function parse(pages) {
  const layout = ID;
  const periodRow = required(findRow(pages, /^FROM ([A-Z]+ \d{1,2}, \d{4}) TO ([A-Z]+ \d{1,2}, \d{4}) (\d{3,5}) (.+)$/), layout, 'the period and account number');
  const period = { start: parseLongDate(periodRow.match[1]), end: parseLongDate(periodRow.match[2]) };
  if (!period.start || !period.end) throw new ParseError(`${layout}: statement period "${periodRow.row}" is not two dates`);
  const accountNumber = periodRow.match[4];

  // The holder: the row after the bank's own address line (its postal code).
  const holders = [];
  const addr = findRow(pages, /\bH3G 0E5\b/);
  if (addr) {
    const next = (pages[addr.page - 1] || [])[addr.index + 1] || '';
    const h = HOLDER_LINE.exec(collapse(String(next).split(/\s{2,}(?=\d+$)/)[0]));
    if (h) holders.push(h[1]);
  }

  const ledger = readDepositLedger(pages, {
    layout,
    isHeader: (t) => /_DATE_+DESCRIPTION_+WITHDRAWALS/.test(t),
    isTableEnd: (t) => /^TOTAL TRANSACTIONS\b/.test(t),
    noise: (t) => /^[%(\s]+$/.test(t) || /^[!#\s]+$/.test(t),
    strip: (row) => String(row).replace(/(^|\s)!(?=\s|$)/g, '$1 ').trim(),
    dateOf: (h) => {
      const d = /^([A-Z]{3}) (\d{1,2})(?: (.*))?$/.exec(h);
      const month = d ? monthIndex(d[1]) : null;
      if (!month) return null;
      return { iso: isoDate(yearFor(month, Number(d[2]), period), month, d[2]), rest: d[3] || '' };
    },
    opening: /^BALANCE - PREVIOUS STATEMENT$/,
    closing: /^NEW BALANCE$/,
    wrap: 'after',
  });

  const ignored = ignoredRows(pages, { consumed: ledger.consumed, classify: (t) => (/^TOTAL TRANSACTIONS\b/.test(t) ? 'Period total, not a transaction' : null), layout });
  return finish({
    layout, issuer: 'Laurentian Bank', documentType: 'chequing', period,
    sections: [{
      identity: { accountNumber, holders, label: 'CHEQUING ACCOUNT' },
      period: { ...period },
      opening: { balance: ledger.opening, printed: true },
      closing: { balance: ledger.closing, printed: true },
      items: ledger.items,
      positions: null,
    }],
    ignored,
  });
}
