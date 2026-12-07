/**
 * described-fixtures.js — v0.8.0 (PCC R-1116): a MADE-UP line of credit and its description, shared by
 * the parsers' described-layout tests and the agent's describe tests. Bank, holder, number and figures
 * are invented; the layout is an ordinary shape (one unsigned column, the payment known by its words).
 */
export const LOC_PAGES = Object.freeze([
  Object.freeze([
    'EXAMPLE BANK  Personal Line of Credit Statement',
    'HOLDER-1',
    'Statement period: Oct 16, 2026 to Nov 15, 2026',
    'Account number: ····4321',
    'Credit limit  $25,000.00',
    'Minimum payment due Dec 5, 2026  $120.00',
    'Date  Description  Amount ($)',
    'Oct 16  Previous balance  5,000.00',
    'Oct 20  PAYMENT - THANK YOU  500.00',
    'Oct 28  CHEQUE 102  1,200.00',
    'Page 1 of 2',
  ]),
  Object.freeze([
    'EXAMPLE BANK  Personal Line of Credit Statement',
    'Date  Description  Amount ($)',
    'Nov 15  INTEREST CHARGE  34.10',
    'TO NOV 15',
    'Nov 15  Balance owing  5,734.10',
    'Page 2 of 2',
  ]),
]);

export const LOC_DESCRIPTION = Object.freeze({
  version: 1, issuer: 'Example Bank', documentType: 'line-of-credit',
  must: ['Personal Line of Credit Statement', 'Date Description Amount ($)'],
  period: { pattern: '^Statement period: (?<sm>[A-Za-z]{3}) (?<sd>\\d{1,2}), (?<sy>\\d{4}) to (?<em>[A-Za-z]{3}) (?<ed>\\d{1,2}), (?<ey>\\d{4})$' },
  accountNumber: { pattern: '^Account number: (\\S+)$', afterLabel: null },
  table: { header: '^Date Description Amount \\(\\$\\)$', end: ['^Page \\d+ of \\d+$'], stopAt: null, noise: [] },
  dates: { pattern: '^(?<m>[A-Z][a-z]{2}) (?<d>\\d{1,2})\\b' },
  signs: 'lowers', lowers: ['^PAYMENT'], negate: false,
  opening: '^Previous balance$', closing: '^Balance owing$', forward: null,
  wrap: 'after', closingFromLastBalance: false,
  ignore: [{ pattern: '^Minimum payment due', reason: 'Minimum payment and its due date, not a transaction' }],
});
