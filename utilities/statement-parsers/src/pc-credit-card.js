/**
 * pc-credit-card.js — President's Choice Financial World Elite Mastercard.
 *
 * The text layer joins every word with two spaces, and page 1 interleaves the
 * transaction table with the Account summary column, so a row can read:
 *
 *   09/12  10/12  SQ  *CAFE  O  ROASTER  &  B  KITCHENER  ON  $28.80  Limit  $14,500.00  $7,250.00
 *   ELORA  HOME  HARDWARE  ELORA  ON  minimum  payment  by  its  due  date  each  month,  it  will
 *   10/12  11/12  $102.66
 *   08/01  09/01  PUNTA  ARENA  BEACH  CLUB  COCLE  002  USD  $12.95
 *   9.10  PAN  1.423076923  Limit  $14,500.00  $7,250.00
 *
 * THE ROW RULES, in order of appearance
 *   dated row      dd/mm dd/mm, then the description up to the FIRST money
 *                  figure, which is the amount; anything after the amount is
 *                  the summary column bleeding in and is dropped. A dated row
 *                  with NO description takes the previous row's leading
 *                  uppercase text (card-network merchant strings are upper
 *                  case; the summary column's prose is not). A dated row with
 *                  no money takes a bare money figure from the next row.
 *   FX detail      "9.10  PAN  1.423076923" — the original amount, its ISO
 *                  country and the rate. Appended to the previous item's
 *                  description (the original currency is what a budget wants
 *                  to see) and the item is categorised Foreign currency.
 *   "USD" alone    the currency marker wrapped to its own line; folded into
 *                  the previous item's description.
 *
 * Balance owed is positive; a payment is "-$5,963.51". Opening is "Previous
 * Balance", closing is "Statement balance", both in the Account summary.
 *
 * v0.8.2 (PCC R-1135, S395): THE DECEMBER 2026 REDESIGN. PC Financial reissued the
 * statement ("We've updated your statement to make key information easier to
 * find"), and the reader above refused it at detection — a paid reading of a
 * card the library already knew. The same card, the same layout id, two prints:
 *
 *   Statement period:  Nov. 09 - Dec. 08, 2026          (no year on the start)
 *   Trans. date  Post date  Description  Amount ($)
 *   Dec. 03  Dec. 04  Payment CIBC  -$6,039.32          (month-name dates, no summary bleed)
 *   NETLIFY SAN FRANCISCO CA USD                         (a foreign item: merchant above,
 *   Nov. 20  Nov. 21  $12.86                              dated amount, then
 *   9.10 1.413186813 USA                                  original amount, rate, country)
 *   Calculating your balance … Previous balance $2,000.00   (AFTER the transactions)
 *
 * parse() reads either: the "dd/mm" column header says which. Each card holder's
 * activity is headed by the holder and the masked card number; the holders are
 * every name so printed.
 */

import {
  ParseError, collapse, parseMoney, parseLongDate, yearFor, isoDate, walk, findRow,
  rowKey, ignoredRows, finish, lineItem, HOLDER_LINE, required, round2, monthIndex, moneyTokens,
} from './common.js';

export const ID = 'pc-world-elite-mastercard';

// v0.8.2: the redesign prints "PC ® World Elite Mastercard ®" and a "Trans. date  Post date" header
// where the old print had "dd/mm" — one fingerprint takes both prints of the one card.
export const FINGERPRINT = Object.freeze({
  id: ID,
  version: 'text-layer 2026 (both prints, v0.8.2)',
  label: "President's Choice Financial World Elite Mastercard statement",
  must: Object.freeze([/PC\s*®?\s*World\s+Elite\s+Mastercard/i, /Statement\s+period:/i, /dd\/mm|Trans\.\s+date\s+Post\s+date/i]),
  mustNot: Object.freeze([]),
});

const DATED = /^(\d{2})\/(\d{2}) (\d{2})\/(\d{2})(?: (.*))?$/;
const MONEY = /(-|−)?\$\d{1,3}(?:,\d{3})*\.\d{2}(?:\s?CR)?|(-|−)?\$\d+\.\d{2}(?:\s?CR)?/;
const BARE_MONEY = /^(-|−)?\$\d[\d,]*\.\d{2}(?:\s?CR)?$/;
const FX_DETAIL = /^(\d[\d,]*\.\d{2}) ([A-Z]{3}) (\d+\.\d+)(?: (.*))?$/;

function classify(t) {
  // A foreign-currency detail row is folded into the item above it; it is
  // listed here as well because the summary column can bleed a date onto it
  // ("11.31  USA  1.408488063  Payment  due  date  May  29,  2026"), and a
  // dated amount row must be an item or explained — never silently consumed.
  if (FX_DETAIL.test(t)) return 'Foreign-currency detail (original amount, country, rate) for the item above; folded into its description';
  if (/^Statement balance: .*Statement period:/i.test(t)) return 'Statement header: statement balance and period; the balance is the section closing';
  if (/^Minimum payment: .*Payment due date:/i.test(t)) return 'Statement header: minimum payment and due date, not a transaction';
  if (/^Statement balance:|^Minimum payment:/i.test(t)) return 'Payment slip, not a transaction';
  if (/^Total payment activity\b/i.test(t)) return 'Subtotal of the payment section, not a transaction';
  if (/Previous Balance \$/i.test(t)) return 'Account summary: previous balance, carried as the section opening';
  if (/Statement Balance \$/i.test(t)) return 'Account summary: statement balance, carried as the section closing';
  if (/[+\-_] ?(Purchases|Cash Advances|Convenience cheques|Promotional balances|Interest|Fees|Other charges|Other credits) \$/i.test(t) || /Payments .{0,3}Thank you \$/i.test(t)) return 'Account summary totals, not transactions';
  if (/(Past due amount|Overlimit amount|Minimum payment|^Limit|^Available|Limit \$)/i.test(t)) return 'Account summary: dues and limits, not transactions';
  if (/^(Purchases|Cash Advances|Fees) \$[\d,.]+ \d+\.\d+ ?%/i.test(t)) return 'Interest rate table, not transactions';
  return null;
}

/**
 * The leading run of tokens that carry no lowercase letter — a merchant
 * string, never the summary column's prose. The run must look like a merchant
 * (two or more tokens, at least one word of three or more letters) and must
 * not carry a figure or a summary operator, so an account-number row or a
 * "+ Fees $0.00" row never becomes a description.
 */
function leadingUppercase(t) {
  const out = [];
  for (const tok of t.split(' ')) {
    if (/[a-z]/.test(tok)) break;
    out.push(tok);
  }
  const run = out.join(' ');
  if (out.length < 2 || /[$+_]/.test(run) || !/\b[A-Z]{3,}\b/.test(run)) return null;
  return run;
}

/** Either print of the card: the "dd/mm" column header is the old print's alone. */
export function parse(pages) {
  return findRow(pages, /dd\/mm/) ? parseDdMm(pages) : parse2026(pages);
}

function parseDdMm(pages) {
  const layout = ID;

  const headRow = required(findRow(pages, /Statement balance:\s*(\S+)\s+Statement period:\s*(.+?)\s*-\s*(.+)$/i), layout, 'the statement header (balance and period)');
  const closing = parseMoney(headRow.match[1]);
  const period = { start: parseLongDate(headRow.match[2]), end: parseLongDate(headRow.match[3]) };
  if (closing === null || !period.start || !period.end) throw new ParseError(`${layout}: statement header "${headRow.row}" did not yield a balance and two dates`);

  const openingRow = required(findRow(pages, /Previous Balance (\S+(?: CR)?)(?:\s|$)/i), layout, 'the previous balance');
  const opening = parseMoney(openingRow.match[1]);
  if (opening === null) throw new ParseError(`${layout}: previous balance "${openingRow.row}" is not a figure`);

  const acctRow = required(findRow(pages, /Account number:\s*(.+)$/i), layout, 'the account number');
  const accountNumber = acctRow.match[1].trim();

  const dateRow = required(findRow(pages, /^Statement date:/i), layout, 'the statement date');
  const holderText = dateRow.index > 0 ? collapse(pages[dateRow.page - 1][dateRow.index - 1]) : '';
  const holderMatch = HOLDER_LINE.exec(holderText);
  if (!holderMatch) throw new ParseError(`${layout}: the line before "Statement date" is not a cardholder name: "${holderText}"`);
  const holders = [holderMatch[1]];

  const consumed = new Set();
  const items = [];
  let sequence = 0;
  let lastItem = null;

  for (const [pi, rows] of pages.entries()) {
    const page = pi + 1;
    let pending = null; // the previous row's merchant text, for a dated row with no description
    for (let i = 0; i < rows.length; i++) {
      const c = collapse(rows[i]);
      const dated = DATED.exec(c);
      if (dated) {
        const rest = dated[5] || '';
        const money = MONEY.exec(rest);
        let description;
        let amount;
        if (money) {
          description = rest.slice(0, money.index).trim();
          amount = parseMoney(money[0]);
        } else {
          description = rest.trim();
          const next = i + 1 < rows.length ? collapse(rows[i + 1]) : '';
          if (!BARE_MONEY.test(next)) throw new ParseError(`${layout}: page ${page} row ${i} is dated but carries no amount and none follows: "${rows[i]}"`, { page, index: i });
          amount = parseMoney(next);
          consumed.add(rowKey(page, i + 1));
          i += 1;
        }
        if (description.length === 0) {
          if (!pending) throw new ParseError(`${layout}: page ${page} row ${i} is a dated amount with no description and none on the row before: "${rows[i]}"`, { page, index: i });
          description = pending;
        }
        if (amount === null) throw new ParseError(`${layout}: page ${page} row ${i}: amount unreadable: "${rows[i]}"`, { page, index: i });
        const month = Number(dated[2]);
        const day = Number(dated[1]);
        const postMonth = Number(dated[4]);
        const postDay = Number(dated[3]);
        const item = lineItem({
          date: isoDate(yearFor(month, day, period), month, day),
          effectiveDate: isoDate(yearFor(postMonth, postDay, period), postMonth, postDay),
          description,
          amount,
          page,
          sequence: sequence++,
          category: /^PAYMENT\b/i.test(description) && amount < 0 ? 'Payment' : /INTEREST CHARGE/i.test(description) ? 'Interest' : null,
        });
        items.push(item);
        lastItem = item;
        consumed.add(rowKey(page, i));
        pending = null;
        continue;
      }
      const fx = FX_DETAIL.exec(c);
      if (fx) {
        if (!lastItem) throw new ParseError(`${layout}: page ${page} row ${i} is a foreign-currency detail with no item before it: "${rows[i]}"`, { page, index: i });
        lastItem.description = `${lastItem.description}  ${fx[1]} ${fx[2]} ${fx[3]}`;
        lastItem.category = 'Foreign currency';
        // Not consumed: classify() lists it as ignored, so the coverage check
        // sees it even when the summary column bleeds a date onto it.
        pending = null;
        continue;
      }
      if (/^[A-Z]{3}$/.test(c) && lastItem) {
        if (!/ [A-Z]{3}$/.test(lastItem.description)) lastItem.description = `${lastItem.description} ${c}`;
        pending = null;
        continue;
      }
      // The merchant of a split row can share its line with summary bleed
      // that carries a figure ("ANTHROPIC SAN FRANCISCOCA USD Overlimit amount
      // $0.00"); the leading uppercase run is still the merchant.
      pending = leadingUppercase(c);
    }
  }

  const ignored = ignoredRows(pages, { consumed, classify, layout });

  return finish({
    layout, issuer: "President's Choice Financial", documentType: 'credit-card', period,
    sections: [{
      identity: { accountNumber, holders, label: 'PC World Elite Mastercard' },
      period: { ...period },
      opening: { balance: round2(opening), printed: true },
      closing: { balance: round2(closing), printed: true },
      items,
      positions: null,
    }],
    ignored,
  });
}

// ── v0.8.2: the December 2026 print ─────────────────────────────────────────

const MON = '([A-Za-z]{3,4})\\.?';
const DATED_2026 = new RegExp(`^${MON} (\\d{1,2}) ${MON} (\\d{1,2})(?: (.*))?$`);
const FX_2026 = /^(\d[\d,]*\.\d{2}) (\d+\.\d+) ([A-Z]{3})$/;
// the masked card number as printed ("•••• •••• ••01 2345") or as a redacted fixture carries it
const CARD = /((?:[•X·*]{4}|\d{4}) [•X·*]{4} (?:[•X·*]{2}\d{2}|[•X·*]{4}) \d{4})$/;
const PERIOD_2026 = new RegExp(`Statement period:\\s*${MON}\\s+(\\d{1,2})\\s*-\\s*([A-Za-z]{3,9}\\.?\\s+\\d{1,2},?\\s+\\d{4})`, 'i');

function classify2026(t) {
  if (/^Payment due date\b/i.test(t)) return 'Payment due date and available credit, not a transaction';
  if (/^as of [A-Za-z]{3,9}\.? \d{1,2},? \d{4}/i.test(t)) return 'Calculating your balance: the date of the previous balance, and the interest on purchases';
  if (/Subtotal\b/i.test(t)) return 'Subtotal of a section, not a transaction';
  if (/^Previous balance\b/i.test(t)) return 'Calculating your balance: previous balance, carried as the section opening';
  if (/^(Statement|New) balance\b/i.test(t)) return 'Statement balance, carried as the section closing';
  if (/=\s*\$[\d,]+\.\d{2}$/.test(t)) return 'Fare or fee detail of the item above, not a transaction';
  return null;
}

/** A row that is no merchant: a header, the holder's card line, a page marker, a currency or fare detail. */
function notMerchant(t) {
  return t === '' || CARD.test(t) || FX_2026.test(t) || /^Trans\. date\b/i.test(t) || /^(continued|Statement activity\b|PAYMENTS$|Page \d+ of \d+)/i.test(t)
    || moneyTokens(t).length > 0;
}

function parse2026(pages) {
  const layout = `${ID} (December 2026 print)`;

  const periodRow = required(findRow(pages, PERIOD_2026), layout, 'the statement period');
  const end = parseLongDate(periodRow.match[3]);
  const startMonth = monthIndex(periodRow.match[1]);
  if (!end || !startMonth) throw new ParseError(`${layout}: statement period "${periodRow.row}" did not yield two dates`);
  const endYear = Number(end.slice(0, 4));
  const startYear = startMonth > Number(end.slice(5, 7)) ? endYear - 1 : endYear;
  const period = { start: isoDate(startYear, startMonth, periodRow.match[2]), end };

  const closingRow = required(findRow(pages, /^Statement balance (-?\$[\d,]+\.\d{2}(?: CR)?)/i), layout, 'the statement balance');
  const closing = parseMoney(closingRow.match[1]);
  const openingRow = required(findRow(pages, /^Previous balance (-?\$[\d,]+\.\d{2}(?: CR)?)/i), layout, 'the previous balance');
  const opening = parseMoney(openingRow.match[1]);
  if (closing === null || opening === null) throw new ParseError(`${layout}: the statement or previous balance is not a figure`);

  const acctRow = required(findRow(pages, CARD), layout, 'the card number');
  const accountNumber = acctRow.match[1];
  // every card holder's activity is headed by "NAME  •••• •••• ••01 2345"
  const holders = [];
  for (const r of walk(pages)) {
    const c = collapse(r.row);
    const m = CARD.exec(c);
    if (!m || m.index === 0) continue;
    const name = HOLDER_LINE.exec(c.slice(0, m.index).trim());
    if (name && !holders.includes(name[1])) holders.push(name[1]);
  }
  if (holders.length === 0) throw new ParseError(`${layout}: no card holder line ("NAME  •••• •••• ••nn nnnn") was found`);

  const consumed = new Set();
  const items = [];
  let sequence = 0;
  let lastItem = null;
  for (const [pi, rows] of pages.entries()) {
    const page = pi + 1;
    let pending = null;   // the row above: a merchant whose dated amount is on the next line
    for (let i = 0; i < rows.length; i++) {
      const c = collapse(rows[i]);
      const dated = DATED_2026.exec(c);
      const month = dated && monthIndex(dated[1]);
      const postMonth = dated && monthIndex(dated[3]);
      if (dated && month && postMonth) {
        const rest = dated[5] || '';
        const money = MONEY.exec(rest);
        if (!money) throw new ParseError(`${layout}: page ${page} row ${i} is dated but carries no amount: "${rows[i]}"`, { page, index: i });
        let description = rest.slice(0, money.index).trim();
        if (description.length === 0) {
          if (!pending) throw new ParseError(`${layout}: page ${page} row ${i} is a dated amount with no description and none on the row before: "${rows[i]}"`, { page, index: i });
          description = pending;
        }
        const amount = parseMoney(money[0]);
        if (amount === null) throw new ParseError(`${layout}: page ${page} row ${i}: amount unreadable: "${rows[i]}"`, { page, index: i });
        const item = lineItem({
          date: isoDate(yearFor(month, Number(dated[2]), period), month, dated[2]),
          effectiveDate: isoDate(yearFor(postMonth, Number(dated[4]), period), postMonth, dated[4]),
          description,
          amount,
          page,
          sequence: sequence++,
          category: /^PAYMENT\b/i.test(description) && amount < 0 ? 'Payment' : /INTEREST CHARGE/i.test(description) ? 'Interest' : null,
        });
        items.push(item);
        lastItem = item;
        consumed.add(rowKey(page, i));
        pending = null;
        continue;
      }
      const fx = FX_2026.exec(c);
      if (fx) {
        if (!lastItem) throw new ParseError(`${layout}: page ${page} row ${i} is a foreign-currency detail with no item before it: "${rows[i]}"`, { page, index: i });
        lastItem.description = `${lastItem.description}  ${fx[1]} ${fx[3]} ${fx[2]}`;
        lastItem.category = 'Foreign currency';
        consumed.add(rowKey(page, i));
        pending = null;
        continue;
      }
      pending = notMerchant(c) ? null : c;
    }
  }

  const ignored = ignoredRows(pages, { consumed, classify: classify2026, layout });

  return finish({
    layout, issuer: "President's Choice Financial", documentType: 'credit-card', period,
    sections: [{
      identity: { accountNumber, holders, label: 'PC World Elite Mastercard' },
      period: { ...period },
      opening: { balance: round2(opening), printed: true },
      closing: { balance: round2(closing), printed: true },
      items,
      positions: null,
    }],
    ignored,
  });
}
