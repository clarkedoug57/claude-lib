/**
 * rbc-chequing.js — v0.7.0: RBC Royal Bank personal banking account statement,
 * read through deposit-ledger.js (R-1081 stage 4).
 *
 *   From December 21, 2018 to January 21, 2019
 *   HOLDER-1
 *   Your account number:  ····9984
 *   Date  Description  Withdrawals ($)  Deposits ($)  Balance ($)
 *   Opening Balance  2,004.68
 *   24 Dec  e-Transfer - Autodeposit  40.00
 *   e-Transfer - Autodeposit  400.00  2,504.68
 *   Contactless Interac purchase - 5236        ← opens the next line's description
 *   PETERS PIZZA &  38.78  1,137.39
 *   Closing Balance  $57.85
 *
 * The balance is printed after a run of lines, not after each; each line's sign
 * is the one assignment that makes the run's balance change (common.
 * signsForDelta) — refused, never guessed, when two assignments fit. Dates are
 * day-month and carry down. A page's sequence stamp ("1728") can trail a row
 * and is dropped. Written against one published sample (2019).
 */

import { ParseError, collapse, findRow, ignoredRows, finish, HOLDER_LINE, required, monthIndex, isoDate, yearFor, parseLongDate } from './common.js';
import { readDepositLedger } from './deposit-ledger.js';

export const ID = 'rbc-chequing';

export const FINGERPRINT = Object.freeze({
  id: ID,
  version: 'RBPDA 2019',
  label: 'RBC personal banking account statement',
  must: Object.freeze([/Your RBC personal banking/i, /Details of your account activity/i]),
  mustNot: Object.freeze([]),
});

function classify(t) {
  if (/^Your (opening|closing) balance on\b/i.test(t)) return 'Account summary: opening / closing balance, carried as the section anchors';
  if (/^Total (deposits|withdrawals)\b/i.test(t)) return 'Account summary: period totals, not a transaction';
  return null;
}

export function parse(pages) {
  const layout = ID;
  const periodRow = required(findRow(pages, /^From (.+? \d{1,2}, \d{4}) to (.+? \d{1,2}, \d{4})$/i), layout, 'the statement period');
  const period = { start: parseLongDate(periodRow.match[1]), end: parseLongDate(periodRow.match[2]) };
  if (!period.start || !period.end) throw new ParseError(`${layout}: statement period "${periodRow.row}" is not two dates`);

  const acct = required(findRow(pages, /Your account number:\s*(\S+)$/i), layout, 'the account number');
  const accountNumber = acct.match[1];
  const holders = [];
  const before = collapse((pages[acct.page - 1] || [])[acct.index - 1] || '');
  const h = HOLDER_LINE.exec(before);
  if (h) holders.push(h[1]);

  const ledger = readDepositLedger(pages, {
    layout,
    isHeader: (t) => /Date Description Withdrawals \(\$\) Deposits \(\$\) Balance \(\$\)$/i.test(t),
    isTableEnd: (t) => /^RBPDA/i.test(t) || /^\d+ of \d+$/.test(t),
    noise: (t) => /^\*\w+\*$/.test(t) || /^\d{3,5}$/.test(t),
    strip: (row) => String(row).replace(/\s{2,}\d{4}\s*$/, ''),
    dateOf: (head) => {
      const d = /^(\d{1,2}) ([A-Z][a-z]{2})(?: (.*))?$/.exec(head);
      const month = d ? monthIndex(d[2]) : null;
      if (!month) return null;
      return { iso: isoDate(yearFor(month, Number(d[1]), period), month, d[1]), rest: d[3] || '' };
    },
    opening: /^Opening Balance$/i,
    closing: /^Closing Balance$/i,
    wrap: 'before',
  });

  const ignored = ignoredRows(pages, { consumed: ledger.consumed, classify, layout });
  return finish({
    layout, issuer: 'RBC Royal Bank', documentType: 'chequing', period,
    sections: [{
      identity: { accountNumber, holders, label: null },
      period: { ...period },
      opening: { balance: ledger.opening, printed: true },
      closing: { balance: ledger.closing, printed: true },
      items: ledger.items,
      positions: null,
    }],
    ignored,
  });
}
