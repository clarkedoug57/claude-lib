/**
 * desjardins-chequing.js — v0.7.0: Desjardins caisse statement of account, the
 * operations account (PCA), read through deposit-ledger.js (R-1081 stage 4).
 *
 *   From May 1 to May 31, 2024
 *   ····8215  Page 1 of 2                      ← the folio
 *   STATEMENT OF ACCOUNT
 *   SJ ····3551
 *   HOLDER-1
 *   Date  Code  Description  Charges  Withdrawal  Deposit  Balance
 *   Balance forward  128 529.81
 *   MAY  2  WWB  Bill payment - AccèsD - Internet / REMISES WORLD ELITE
 *   MASTERCARD  386.00  128 143.81             ← completes the line above
 *   MAY 13 PUR  Purchase / STARBUCKS COFFEE #1031  13.11  135 106.25
 *   SAVINGS AND INVESTMENT ACCOUNT             ← the operations account ends
 *
 * Figures are printed the French way ("135 138.90"). Every line prints its
 * running balance; a dated line with no figure opens the next one's
 * description. The statement carries the member's other accounts after the
 * operations account (the qualifying share, a loan); they are listed as
 * ignored with that reason, and this reader returns the operations account —
 * a payment to the loan is already a line of it. No closing row is printed:
 * the last running balance is the closing. Written against one published
 * sample (2024).
 */

import { ParseError, collapse, findRow, ignoredRows, finish, HOLDER_LINE, required, monthIndex, isoDate, yearFor, rowKey } from './common.js';
import { readDepositLedger, periodWithEndYear } from './deposit-ledger.js';

export const ID = 'desjardins-chequing';

export const FINGERPRINT = Object.freeze({
  id: ID,
  version: 'statement of account 2024',
  label: 'Desjardins statement of account (operations account)',
  must: Object.freeze([/CAISSE\s+DESJARDINS/i, /STATEMENT OF ACCOUNT/, /Charges\s+Withdrawal\s+Deposit\s+Balance/]),
  mustNot: Object.freeze([]),
});

export function parse(pages) {
  const layout = ID;
  const periodRow = required(findRow(pages, /^From ([A-Za-z]+) (\d{1,2})(?:, (\d{4}))? to ([A-Za-z]+) (\d{1,2}), (\d{4})$/i), layout, 'the statement period');
  const m = periodRow.match;
  if (!monthIndex(m[1]) || !monthIndex(m[4])) throw new ParseError(`${layout}: statement period "${periodRow.row}" is not two dates`);
  const period = periodWithEndYear({
    startMonth: monthIndex(m[1]), startDay: Number(m[2]), startYear: m[3] || null,
    endMonth: monthIndex(m[4]), endDay: Number(m[5]), endYear: m[6],
  });

  const folio = required(findRow(pages, /^((?:····)?\d{4,7}) Page \d+ of \d+$/i), layout, 'the folio (account number)');
  const accountNumber = folio.match[1];

  const head = required(findRow(pages, /^STATEMENT OF ACCOUNT$/), layout, 'the statement heading');
  const rows = pages[head.page - 1] || [];
  const holders = [];
  // The row after the heading is the caisse's account reference; the names follow it.
  for (let i = head.index + 2; i < rows.length; i++) {
    const h = HOLDER_LINE.exec(collapse(rows[i]));
    if (!h) break;
    holders.push(h[1]);
  }

  let afterStop = new Set();
  const classify = (t, r) => {
    if (afterStop.has(rowKey(r.page, r.index))) return "Another of the member's accounts on the same statement (qualifying share, loan or the service-charge summary); this reader returns the operations account";
    return null;
  };

  const ledger = readDepositLedger(pages, {
    layout,
    isHeader: (t) => /^Date Code Description Charges Withdrawal Deposit Balance$/i.test(t),
    isTableEnd: () => false,
    stopAt: (t) => /^(SAVINGS AND INVESTMENT ACCOUNT|LOAN|SERVICE CHARGE SUMMARY)$/.test(t),
    dateOf: (h) => {
      const d = /^([A-Z]{3}) (\d{1,2})(?: ([A-Z]{2,5}))?(?: (.*))?$/.exec(h);
      const month = d ? monthIndex(d[1]) : null;
      if (!month) return null;
      return { iso: isoDate(yearFor(month, Number(d[2]), period), month, d[2]), rest: d[4] || '' };
    },
    opening: /^Balance forward$/i,
    closing: /^Closing balance$/i,
    closingFromLastBalance: true,
    wrap: 'before',
  });
  afterStop = ledger.afterStop;

  const ignored = ignoredRows(pages, { consumed: ledger.consumed, classify, layout });
  return finish({
    layout, issuer: 'Desjardins', documentType: 'chequing', period,
    sections: [{
      identity: { accountNumber, holders, label: 'PCA' },
      period: { ...period },
      opening: { balance: ledger.opening, printed: true },
      closing: { balance: ledger.closing, printed: true },
      items: ledger.items,
      positions: null,
    }],
    ignored,
  });
}
