/**
 * investment-fixtures.js — v0.9.0 (PCC R-1206): three MADE-UP investment statements and their
 * descriptions, shared by the parsers' tests and the agent's. Every broker, holder, security, number and
 * figure is invented. The three SHAPES are the ones brokers print:
 *
 *   MAPLE    two accounts, two currencies; the fund code inside the name; money out in parentheses; a
 *            reinvested distribution with no cash; a total cost; names wrapped after their figures
 *   NORTH    no tickers at all; cost per share; a bond printed across three lines and priced per 100; a
 *            dividend that prints a quantity; shares transferred in; trades that settle after the period
 *   PRAIRIE  unsigned debit and credit columns; names wrapped before their figures; month/day dates; a
 *            cost printed as 0.00 because the broker does not know it
 */
const freeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o); } return o; };

export const MAPLE_PAGES = freeze([
  [
    'Maple Trust Securities',
    'HOLDER-1',
    'Account value ($)  Account value ($)',
    'Total value of all accounts  *  $3,104.00  $8,991.95',
    'Maple Trust Securities account statement  Page 1 of 4',
  ],
  [
    'Your Maple Registered Plan 55  01',
    'Current Period:  This year:',
    'Oct. 1 to Dec. 31, 2026  Jan. 1 to Dec. 31, 2026',
    'Canadian dollar holdings as of Dec. 31, 2026',
    'Units or quantity  Book cost ($)  *  Price per unit ($)  Market value ($)',
    'Cash',
    'Cash balance  -  87.50  -  87.50',
    'Mutual funds',
    'MAPLE BALANCED INDEX  201.7500  5,044.00  25.4000  5,124.45',
    'FUND(MTS520)',
    'Total in CAD  $5,131.50  $5,211.95',
    '*  The book cost is the total amount paid.',
    'U.S. dollar holdings as of Dec. 31, 2026',
    'Units or quantity  Book cost ($)  *  Price per unit ($)  Market value ($)',
    'Cash',
    'Cash balance  -  0.00  -  0.00',
    'Total in USD  $0.00  $0.00',
    'Maple Trust Securities account statement  Page 2 of 4',
  ],
  [
    'Your Maple Registered Plan 55  01',
    'Account activity - Canadian dollars for Oct. 1 to Dec. 31, 2026',
    'Date  Activity  Description  Units or  Price per  Amount ($)',
    'quantity  unit ($)',
    'Oct. 1, 2026  -  Opening cash balance  -  -  100.00',
    'Dec. 6, 2026  Deposit  Contribution remainder of  -  -  5,000.00',
    'the year',
    'Dec. 8, 2026  Buy  Systematic Buy MAPLE  200.5000  25.0000  (5,012.50)',
    'BALANCED INDEX FUND MTS520',
    'Dec. 22, 2026  Reinvested  Reinvested dividend MAPLE  1.2500  25.2000  -',
    'dividend/interest  BALANCED INDEX FUND MTS520',
    'Dec. 31, 2026  -  Closing cash balance  -  -  87.50',
    'Account activity - U.S. dollars for Oct. 1 to Dec. 31, 2026',
    'Date  Activity  Description  Units or  Price per  Amount ($)',
    'quantity  unit ($)',
    'Oct. 1, 2026  -  Opening cash balance  -  -  0.00',
    'Dec. 31, 2026  -  Closing cash balance  -  -  0.00',
    'Maple Trust Securities account statement  Page 3 of 4',
  ],
  [
    'Your Maple Tax-Free Plan 55  02',
    'Canadian dollar holdings as of Dec. 31, 2026',
    'Units or quantity  Book cost ($)  *  Price per unit ($)  Market value ($)',
    'Cash',
    'Cash balance  -  0.00  -  0.00',
    'Mutual funds',
    'MAPLE BOND INDEX(MTS210)  300.0000  3,000.00  10.1000  3,030.00',
    'Total in CAD  $3,000.00  $3,030.00',
    'U.S. dollar holdings as of Dec. 31, 2026',
    'Units or quantity  Book cost ($)  *  Price per unit ($)  Market value ($)',
    'Cash',
    'Cash balance  -  10.00  -  10.00',
    'Equities',
    'HARBOUR TECH INC(HBTX)  15  600.00  50.0000  750.00',
    'Total in USD  $610.00  $760.00',
    'Account activity - U.S. dollars for Oct. 1 to Dec. 31, 2026',
    'Date  Activity  Description  Units or  Price per  Amount ($)',
    'quantity  unit ($)',
    'Oct. 1, 2026  -  Opening cash balance  -  -  4.00',
    'Nov. 3, 2026  Dividend  HARBOUR TECH INC HBTX  -  -  6.00',
    'Dec. 31, 2026  -  Closing cash balance  -  -  10.00',
    'Annual charges',
    'Last fee review Dec. 1, 2026  $0.00',
    'Maple Trust Securities account statement  Page 4 of 4',
  ],
]);

export const MAPLE_DESCRIPTION = freeze({
  version: 1, issuer: 'Maple Trust', documentType: 'investment',
  must: ['Maple Trust Securities account statement', 'Units or quantity Book cost ($)'],
  period: { pattern: '^(?<sm>[A-Z][a-z]{2})\\.? (?<sd>\\d{1,2}) to (?<em>[A-Z][a-z]{2})\\.? (?<ed>\\d{1,2}), (?<ey>\\d{4})' },
  accountNumber: { pattern: '^Your Maple [A-Za-z -]+? (\\d[\\d ]*)$', afterLabel: null },
  table: { header: '^Date Activity Description Units or', end: ['^Maple Trust Securities account statement'], stopAt: null, noise: ['^quantity unit'] },
  dates: { pattern: '^(?<m>[A-Z][a-z]{2})\\.? (?<d>\\d{1,2}), (?<y>\\d{4})' },
  signs: 'printed', lowers: [], negate: false,
  opening: 'Opening cash balance$', closing: 'Closing cash balance$', forward: null,
  wrap: 'after', closingFromLastBalance: false, ignore: [],
  investment: {
    currencies: [
      { code: 'CAD', heading: '^(?:Canadian dollar holdings|Account activity - Canadian dollars)' },
      { code: 'USD', heading: '^(?:U\\.S\\. dollar holdings|Account activity - U\\.S\\. dollars)' },
    ],
    holdings: {
      header: '^Units or quantity Book cost', end: ['^\\* The book cost', '^Maple Trust Securities account statement', '^Annual charges'],
      noise: ['^(?:Cash|Mutual funds|Equities|Fixed income)$'],
      columns: ['quantity', 'bookCost', 'price', 'marketValue'], wrap: 'after', prefix: null,
      symbol: '\\((?<symbol>[A-Z0-9.]+)\\)$', cash: '^Cash balance', total: '^Total in [A-Z]{3}', totalColumns: ['bookCost', 'marketValue'],
    },
    columns: ['quantity', 'price', 'amount'],
    kinds: [
      { kind: 'reinvest', pattern: '^Reinvested' }, { kind: 'buy', pattern: '^Buy' }, { kind: 'sell', pattern: '^Sell' },
      { kind: 'dividend', pattern: '^Dividend' }, { kind: 'deposit', pattern: '^Deposit' },
    ],
    symbol: ' (?<symbol>[A-Z]{3}\\d{3}|[A-Z]{4})$',
  },
});

export const NORTH_PAGES = freeze([
  [
    'Northgate Direct  Investment Account Statement',
    'Account Number:  77-N-1',
    'For the Period:  December 1 to 31, 2026',
    'HOLDER-1',
    'Dec. 31, 2026  $23,817.52',
  ],
  [
    'Account Number:  77-N-1',
    'Details of Your Account Holdings',
    'Security Description  Quantity  Average Cost  Adjusted Book Cost  Market Price  Market Value',
    'Cash  $2,705.02',
    'Fixed Income',
    'GOVERNMENT OF ELSEWHERE',
    '10,000  101.500  100.00  104.250  10,425.00',
    '4.25% DUE JUN 1, 2031',
    'Total Fixed Income  $10,425.00',
    'Equity',
    'HARBOUR PIPELINES  400  20.125  20.00  22.500  9,000.00',
    'BLUEWATER REIT UNITS  150  12.000  12.00  11.250  1,687.50',
    'Total Equity  $10,687.50',
    'Total Account Holdings  $23,817.52',
    'Page 2 of 3',
  ],
  [
    'Account Number:  77-N-1',
    'Monthly Activity',
    'Date  Activity  Description  Quantity  Price  Credit/Debit(-)',
    'Opening Cash Balance  $1,000.00',
    'Dec. 3  SELL  HARBOUR PIPELINES  100  22.00  2,190.01',
    'Dec. 5  BUY  BLUEWATER REIT UNITS  50  11.00  -559.99',
    'Dec. 15  DIVIDEND  HARBOUR PIPELINES  2  0.2500  100.00',
    'DIST ON 400 SHARES',
    'REC 11/30/26 PAY 12/15/26',
    'Dec. 20  TRANSFER IN  BLUEWATER REIT UNITS  100',
    'Dec. 30  FEE  ACCOUNT FEE  -25.00',
    'Closing Cash Balance  $2,705.02',
    'Trades to Settle After Month-End Reporting Date',
    'Date  Activity  Description  Quantity  Price  Credit/Debit(-)',
    'Dec. 30  BUY  COPPER MINES LTD  1,200  6.50',
    'Page 3 of 3',
  ],
]);

export const NORTH_DESCRIPTION = freeze({
  version: 1, issuer: 'Northgate Direct', documentType: 'investment',
  must: ['Northgate Direct Investment Account Statement', 'Details of Your Account Holdings'],
  period: { pattern: '^For the Period: (?<sm>[A-Z][a-z]+) (?<sd>\\d{1,2}) to (?<ed>\\d{1,2}), (?<ey>\\d{4})$' },
  accountNumber: { pattern: '^Account Number: (\\S+)$', afterLabel: null },
  table: { header: '^Date Activity Description Quantity', end: ['^Page \\d+ of \\d+$'], stopAt: '^Trades to Settle After', noise: [] },
  dates: { pattern: '^(?<m>[A-Z][a-z]{2})\\.? (?<d>\\d{1,2})\\b' },
  signs: 'printed', lowers: [], negate: false,
  opening: '^Opening Cash Balance$', closing: '^Closing Cash Balance$', forward: null,
  wrap: 'after', closingFromLastBalance: false, ignore: [],
  investment: {
    currencies: [{ code: 'CAD', heading: null }],
    holdings: {
      header: '^Security Description Quantity', end: ['^Page \\d+ of \\d+$'],
      noise: ['^(?:Fixed Income|Preferreds|Equity|Other)$', '^Total (?:Fixed Income|Preferreds|Equity|Other) '],
      columns: ['quantity', 'averageCost', 'skip', 'price', 'marketValue'], wrap: 'around', prefix: null,
      symbol: null, cash: '^Cash \\$', total: '^Total Account Holdings', totalColumns: ['marketValue'],
    },
    columns: ['quantity', 'price', 'amount'],
    kinds: [
      { kind: 'sell', pattern: '^SELL' }, { kind: 'buy', pattern: '^BUY' }, { kind: 'dividend', pattern: '^DIVIDEND' },
      { kind: 'transfer-in', pattern: '^TRANSFER IN' }, { kind: 'fee', pattern: '^FEE' },
    ],
    symbol: null,
  },
});

export const PRAIRIE_PAGES = freeze([
  [
    'Prairie Advisors Account Statement',
    'Account Number  P9-12-3',
    'Statement Period  Jun 1 – Jun 30, 2026  Page  1 of 2',
    'HOLDER-1',
    'Account Value as of May 31, 2026  $24,000.00',
  ],
  [
    'Account Number  P9-12-3',
    'Your Portfolio Holdings  (as of Jun 30, 2026)',
    'Account  Security Description/Symbol  Par Value  Cost Base  Price  Market Value',
    'Provincial Bonds',
    'Cash  ELSEWHERE SCHOOL BOARDS',
    'SER A POOLED DEBS.',
    '(5,000 SEG / 5,000 UNSG)  10,000  $10,200.00  $105.500  $10,550.00',
    'Total Provincial Bonds  10,200.00  10,550.00',
    'Common Stocks',
    'Cash  RIVER BANK OF SOMEWHERE / RBS  135  5,050.00  37.19  5,020.65',
    'Total Common Stocks  5,050.00  5,020.65',
    'Mutual Funds',
    'Cash  GRANITE DIVIDEND CLASS (699) /',
    'GRN699  579.802  0.00  15.71  9,108.69',
    'Portfolio Value  $15,250.00  $24,679.34',
    'All securities are fully segregated unless otherwise indicated.',
    'Your Account Activity Details',
    'Account  Date  Activity  Description  Quantity  from Account  to Account',
    'Opening Cash Balance  $12.27',
    'Investment Income',
    'Cash  6/9  Dividend  RIVER BANK OF SOMEWHERE ON 135 SHS  23.38',
    'Cash  6/22  Interest  ELSEWHERE SCHOOL BOARDS',
    'SER A POOLED DEBS.',
    'ON 10,000 BND  343.75',
    'Total Investment Income  367.13',
    'Cheques & Money Issued',
    'Cash  6/9  Disbursement  Cheque Number 125  50.00',
    'Total Cheques & Money Issued  50.00',
    'Closing Cash Balance  $329.40',
  ],
]);

export const PRAIRIE_DESCRIPTION = freeze({
  version: 1, issuer: 'Prairie Advisors', documentType: 'investment',
  must: ['Prairie Advisors Account Statement', 'Security Description/Symbol'],
  period: { pattern: '^Statement Period (?<sm>[A-Z][a-z]{2}) (?<sd>\\d{1,2}) – (?<em>[A-Z][a-z]{2}) (?<ed>\\d{1,2}), (?<ey>\\d{4})' },
  accountNumber: { pattern: '^Account Number (\\S+)$', afterLabel: null },
  table: { header: '^Account Date Activity Description', end: [], stopAt: '^Trades to Settle', noise: ['^Investment Income$', '^Cheques & Money Issued$', '^Total '] },
  dates: { pattern: '^(?:Cash |Margin )?(?<m>\\d{1,2})/(?<d>\\d{1,2})\\b' },
  signs: 'lowers', lowers: ['^Disbursement', '^Buy', '^Fee'], negate: false,
  opening: '^Opening Cash Balance$', closing: '^Closing Cash Balance$', forward: null,
  wrap: 'before', closingFromLastBalance: false, ignore: [{ pattern: '^Account Value as of', reason: 'Last period\'s account value, not a transaction' }],
  investment: {
    currencies: [{ code: 'CAD', heading: null }],
    holdings: {
      header: '^Account Security Description/Symbol', end: ['^All securities are'],
      noise: ['^(?:Provincial Bonds|Common Stocks|Mutual Funds)$', '^Total (?:Provincial Bonds|Common Stocks|Mutual Funds)'],
      columns: ['quantity', 'bookCost', 'price', 'marketValue'], wrap: 'before', prefix: '^(?:Cash|Margin) ',
      symbol: ' / (?<symbol>[A-Z0-9.]+)$', cash: null, total: '^Portfolio Value', totalColumns: ['bookCost', 'marketValue'],
    },
    columns: ['quantity', 'amount'],
    kinds: [
      { kind: 'dividend', pattern: '^Dividend' }, { kind: 'interest', pattern: '^Interest' }, { kind: 'withdrawal', pattern: '^Disbursement' },
      { kind: 'buy', pattern: '^Buy' }, { kind: 'sell', pattern: '^Sell' }, { kind: 'fee', pattern: '^Fee' },
    ],
    symbol: null,
  },
});

/** The same pages with one row's text changed: the way a test asks "what if it were wrong". */
export function withRow(pages, from, to) {
  let hits = 0;
  const out = pages.map((rows) => rows.map((row) => { if (!row.includes(from)) return row; hits += 1; return row.replace(from, to); }));
  if (hits !== 1) throw new Error(`withRow: "${from}" is on ${hits} rows`);
  return out;
}
