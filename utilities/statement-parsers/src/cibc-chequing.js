/**
 * cibc-chequing.js — v0.7.0: CIBC personal deposit account statement ("CIBC
 * Account Statement"), read through deposit-ledger.js (R-1081 stage 4).
 *
 *   HOLDER-1  For Dec 1 to Dec 31, 2017
 *   Account number
 *   ····4567
 *   Date  Description  Withdrawals ($)  Deposits ($)  Balance ($)
 *   Dec 1  Opening balance  $3,102.28
 *   Dec 1  RETAIL PURCHASE  8.77  3,093.51
 *   TIM HORTONS #21
 *   (continued on next page)
 *   Dec 4  Balance forward  $2,973.02
 *   Closing balance  $3,047.04
 *
 * Every line prints its running balance; a wrapped merchant line follows the
 * line it belongs to. Written against two published samples (2017, 2022).
 */

import { ParseError, collapse, findRow, ignoredRows, finish, HOLDER_LINE, required, monthIndex, monthDayToIso } from './common.js';
import { readDepositLedger, periodWithEndYear } from './deposit-ledger.js';

export const ID = 'cibc-chequing';

export const FINGERPRINT = Object.freeze({
  id: ID,
  version: 'PER-2016/04',
  label: 'CIBC Account Statement (deposit account)',
  must: Object.freeze(['CIBC Account Statement', /Withdrawals \(\$\)\s+Deposits \(\$\)\s+Balance \(\$\)/]),
  mustNot: Object.freeze([]),
});

const PERIOD = /For ([A-Za-z]{3,})\.? (\d{1,2})(?:, (\d{4}))? to ([A-Za-z]{3,})\.? (\d{1,2}), (\d{4})/;

function classify(t) {
  if (/^[A-Z][a-z]{2} \d{1,2} Balance forward\b/i.test(t)) return 'Balance carried forward from the previous page, checked against the running balance; not a transaction';
  if (/^(Opening|Closing) balance on\b/i.test(t)) return 'Account summary: opening / closing balance, carried as the section anchors';
  if (/^(Withdrawals|Deposits)\b/i.test(t)) return 'Account summary: period totals, not a transaction';
  return null;
}

export function parse(pages) {
  const layout = ID;
  const periodRow = required(findRow(pages, PERIOD), layout, 'the statement period');
  const m = periodRow.match;
  const period = periodWithEndYear({
    startMonth: monthIndex(m[1]), startDay: Number(m[2]), startYear: m[3] || null,
    endMonth: monthIndex(m[4]), endDay: Number(m[5]), endYear: m[6],
  });
  if (!monthIndex(m[1]) || !monthIndex(m[4])) throw new ParseError(`${layout}: statement period "${periodRow.row}" is not two dates`);

  const holderCell = collapse(periodRow.row.split(/\s{2,}/)[0]);
  const holder = HOLDER_LINE.exec(holderCell);
  const holders = holder ? [holder[1]] : [];

  const label = required(findRow(pages, /^Account number$/i), layout, 'the account number label');
  const accountNumber = collapse((pages[label.page - 1] || [])[label.index + 1] || '');
  if (!accountNumber) throw new ParseError(`${layout}: no account number after "Account number"`);

  const ledger = readDepositLedger(pages, {
    layout,
    isHeader: (t) => /^Date Description Withdrawals \(\$\) Deposits \(\$\) Balance \(\$\)$/i.test(t),
    isTableEnd: (t) => /^\(continued on next page\)$/i.test(t) || /Page \d+ of \d+$/i.test(t),
    dateOf: (head) => {
      const d = /^([A-Z][a-z]{2}) (\d{1,2})(?: (.*))?$/.exec(head);
      if (!d || !monthIndex(d[1])) return null;
      return { iso: monthDayToIso(`${d[1]} ${d[2]}`, period), rest: d[3] || '' };
    },
    opening: /^Opening balance$/i,
    forward: /^Balance forward$/i,
    closing: /^Closing balance$/i,
    wrap: 'after',
  });

  const ignored = ignoredRows(pages, { consumed: ledger.consumed, classify, layout });
  return finish({
    layout, issuer: 'CIBC', documentType: 'chequing', period,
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
