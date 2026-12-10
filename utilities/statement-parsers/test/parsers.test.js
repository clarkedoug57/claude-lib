/**
 * statement-parsers — the fixture suite.
 *
 * Every staged fixture that names a parser (provenance.parser) is the
 * specification for it: detection over the fixture's raw rows must match
 * exactly that id, the parser must reproduce the fixture's Statement byte for
 * byte from those rows, and every OTHER parser must refuse them. Then the
 * rules no corpus month exercises are proven on synthetic rows: the credit
 * forms on the Simplii card, the refusal on an unplaceable dated row, the
 * running-balance disagreement, and the year rule across New Year.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PARSERS, PARSER_IDS, createParserRegistry, parseDocument, ParseError } from '../src/index.js';
import { yearFor, monthDayToIso, parseMoney, parseLongDate, moneyTokens, signsForDelta, MAX_SIGN_GROUP } from '../src/common.js';
import { detect, DETECT_OUTCOME } from '../../statement-detect/src/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const FIXTURES = path.join(ROOT, 'fixtures');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.name.endsWith('.json')) out.push(full);
  }
  return out;
}

const specs = walk(FIXTURES)
  .map((f) => ({ file: path.relative(ROOT, f).split(path.sep).join('/'), fixture: JSON.parse(fs.readFileSync(f, 'utf8')) }))
  .filter(({ fixture }) => fixture.kind === 'statement' && fixture.provenance?.parser);

test('every registered parser has exactly one staged fixture naming it (the suite is never vacuous)', () => {
  const byParser = new Map(PARSER_IDS.map((id) => [id, specs.filter((s) => s.fixture.provenance.parser === id).map((s) => s.file)]));
  for (const [id, files] of byParser) assert.equal(files.length, 1, `${id}: ${files.length} fixture(s) — ${files.join(', ')}`);
});

for (const { file, fixture } of specs) {
  const id = fixture.provenance.parser;
  describe(`${file} ← ${id}`, () => {
    const text = fixture.raw.pages.map((rows) => rows.join('\n')).join('\n');

    test('detection over the raw rows matches exactly this parser', () => {
      const d = detect(text, createParserRegistry(), { pageCount: fixture.raw.pages.length });
      assert.equal(d.outcome, DETECT_OUTCOME.MATCH, JSON.stringify(d.matches));
      assert.equal(d.id, id);
      assert.deepEqual(d.matches, [id]);
    });

    test('the parser reproduces the fixture Statement from its raw rows, byte for byte', () => {
      const statement = PARSERS[id].parse(fixture.raw.pages);
      assert.deepEqual(statement, fixture.statement);
    });

    test('parseDocument routes to the same result', () => {
      const r = parseDocument(fixture.raw.pages);
      assert.equal(r.detection.id, id);
      assert.deepEqual(r.statement, fixture.statement);
    });

    test('every other parser refuses these rows', () => {
      for (const other of PARSER_IDS) {
        if (other === id) continue;
        assert.throws(() => PARSERS[other].parse(fixture.raw.pages), ParseError, `${other} accepted ${file}`);
      }
    });
  });
}

describe('the refusal rule', () => {
  test('a dated amount row the layout cannot place is a ParseError naming page and row', () => {
    const spec = specs.find((s) => s.fixture.provenance.parser === 'simplii-chequing');
    const pages = JSON.parse(JSON.stringify(spec.fixture.raw.pages));
    pages[0].push('Aug 09  NEW KIND OF ROW  12.34');
    assert.throws(() => PARSERS['simplii-chequing'].parse(pages), (e) => e instanceof ParseError && /page 1 row \d+ carries a date and an amount/.test(e.message));
  });

  test('a printed amount that disagrees with the running-balance delta is refused', () => {
    const spec = specs.find((s) => s.fixture.provenance.parser === 'simplii-chequing');
    const pages = JSON.parse(JSON.stringify(spec.fixture.raw.pages));
    const i = pages[0].findIndex((r) => /^Jul 31  Jul 30  WIGHTMAN/.test(r));
    pages[0][i] = pages[0][i].replace('101.58', '110.58');
    assert.throws(() => PARSERS['simplii-chequing'].parse(pages), /disagrees with the running-balance delta/);
  });

  test('a section that does not reconcile is refused (the gate runs inside parse)', () => {
    const spec = specs.find((s) => s.fixture.provenance.parser === 'td-line-of-credit');
    const pages = JSON.parse(JSON.stringify(spec.fixture.raw.pages));
    const p = pages.findIndex((rows) => rows.some((r) => /CLOSING BALANCE/.test(r)));
    const i = pages[p].findIndex((r) => /CLOSING BALANCE/.test(r));
    pages[p][i] = pages[p][i].replace(/-?[\d,]+\.\d{2}$/, '999.99');
    assert.throws(() => PARSERS['td-line-of-credit'].parse(pages), /does not reconcile/);
  });

  test('v0.4.1: a TD line-of-credit period whose month names are split mid-word still reads (measured: "Sept ember")', () => {
    const spec = specs.find((s) => s.fixture.provenance.parser === 'td-line-of-credit');
    const pages = JSON.parse(JSON.stringify(spec.fixture.raw.pages));
    const p = pages.findIndex((rows) => rows.some((r) => /St\s*at\s*ement Period:/i.test(r)));
    const i = pages[p].findIndex((r) => /St\s*at\s*ement Period:/i.test(r));
    const before = pages[p][i];
    // Re-join any split the fixture already carries, then split every month name after its 4th letter.
    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const joined = before.replace(/\bM\s+(arch|ay)\b/g, 'M$1');
    pages[p][i] = MONTHS.reduce((t, m) => t.replaceAll(m, m.length > 4 ? `${m.slice(0, 4)} ${m.slice(4)}` : `${m.slice(0, 1)} ${m.slice(1)}`), joined);
    assert.notEqual(pages[p][i], before, 'the period row must actually carry a mid-word split');
    assert.deepEqual(PARSERS['td-line-of-credit'].parse(pages), spec.fixture.statement);
  });

  test('v0.4.1: a ledger printed out of date order still reconciles (the gate walks print order)', () => {
    const spec = specs.find((s) => s.fixture.provenance.parser === 'simplii-chequing');
    const pages = JSON.parse(JSON.stringify(spec.fixture.raw.pages));
    // Give the LAST printed transaction a date earlier than the line above it, keeping every
    // amount and running balance — the shape measured on a real December 2024 statement.
    const tx = (r) => /^[A-Z][a-z]{2} \d{2}\s{2,}[A-Z][a-z]{2} \d{2}\s{2,}/.test(r.trim()) && !/BALANCE FORWARD/.test(r);
    let p = -1; let i = -1;
    pages.forEach((rows, pi) => rows.forEach((r, ri) => { if (tx(r)) { p = pi; i = ri; } }));
    const prevDates = (() => { for (let pi = p; pi >= 0; pi--) for (let ri = (pi === p ? i - 1 : pages[pi].length - 1); ri >= 0; ri--) if (tx(pages[pi][ri])) return pages[pi][ri].trim().slice(0, 6); return null; })();
    assert.ok(prevDates);
    const [mon, day] = prevDates.split(' ');
    const earlier = `${mon} ${String(Math.max(1, Number(day) - 1)).padStart(2, '0')}`;
    assert.notEqual(earlier, prevDates, 'the fixture must leave room for an earlier date (never a vacuous pass)');
    pages[p][i] = pages[p][i].replace(/^(\s*)[A-Z][a-z]{2} \d{2}(\s{2,})[A-Z][a-z]{2} \d{2}/, `$1${earlier}$2${earlier}`);
    const s = PARSERS['simplii-chequing'].parse(pages);
    assert.equal(s.sections[0].items.at(-1).date.slice(5), `${String(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(mon) + 1).padStart(2, '0')}-${earlier.slice(4)}`);
  });

  test('text no fingerprint recognises parses nothing', () => {
    const r = parseDocument([['Some Card Company', 'Your account at a glance', 'nothing here'.repeat(20)]]);
    assert.equal(r.detection.outcome, DETECT_OUTCOME.UNKNOWN);
    assert.equal(r.statement, null);
  });
});

describe('the Simplii card credit forms (no corpus month carries a payment — synthetic proof)', () => {
  function pages(rows) {
    return [[
      'TM  HOLDER-1', 'Simplii Financial', 'Account number', '4525 XXXX XXXX 0916', 'Cash Back Visa  Card',
      'August statement period', 'July 23 to August 22, 2026', 'Your account at a glance  Contact us',
      'Previous balance  $50.00', 'New balance  =  $1.30',
    ], [
      'Transactions  from July 23 to August 22, 2026',
      'Trans  Post', 'date  date  Description  Spend Categories  Amount($)',
      ...rows,
      'Page  2  of 3',
    ]];
  }
  test('a trailing CR, a trailing minus and a leading minus are each a credit; the section still balances', () => {
    for (const payment of ['50.00 CR', '50.00-', '-50.00']) {
      const s = PARSERS['simplii-credit-card'].parse(pages([
        `Jul 25  Jul 25  PAYMENT THANK YOU  Other Transactions  ${payment}`,
        'Aug 14  Aug 17  ELORA HOME HARDWARE  ELORA  ON  Home and Office Improvement  1.30',
      ]));
      assert.deepEqual(s.sections[0].items.map((i) => [i.description, i.amount, i.category]), [
        ['PAYMENT THANK YOU', -50, 'Other Transactions'],
        ['ELORA HOME HARDWARE  ELORA  ON', 1.3, 'Home and Office Improvement'],
      ]);
      assert.equal(s.sections[0].opening.balance, 50);
      assert.equal(s.sections[0].closing.balance, 1.3);
    }
  });
});

// v0.8.2 (PCC R-1135, S395): PC Financial's December 2026 redesign of the same card. Synthetic rows in the
// shape measured on a real statement (every figure, name and number here is made up) — the old reader
// refused it at detection, and a person paid for a reading of a card the library knew.
describe('the PC World Elite Mastercard, December 2026 print', () => {
  const pages = (period = 'Nov. 09 - Dec. 08, 2026') => [[
    'PC  ®  World Elite Mastercard  ®',
    '•••• •••• ••01 2345',
    `Statement period:  ${period}`,
    'HOLDER-1',
    'REDACTED',
    'Page 1 of 3',
    'Payment Summary  Credit summary',
    'Statement balance  $1,256.10  Summary  Credit  Cash advance',
    'Minimum payment  $25.00  Limit  $10,000.00  $5,000.00',
    'Payment due date  Jan. 02, 2027  Available  $8,743.90  $5,000.00',
    'Notifications for you',
    'We’ve updated your statement to make key information easier to find, including your balance, transactions and interest',
    'Statement activity',
    'PAYMENTS',
    'Trans. date  Post date  Description  Amount ($)',
    'Dec. 03  Dec. 04  Payment CIBC  -$2,000.00',
    'Payment Subtotal for HOLDER-1 •••• 2345  -$2,000.00',
    'HOLDER-1  •••• •••• ••01 2345',
    'Trans. date  Post date  Description  Amount ($)',
    'Nov. 10  Nov. 11  SAMPLE GROCER ELORA ON  $100.00',
    'SAMPLE CLOUD SAN FRANCISCO CA USD',
    'Nov. 20  Nov. 21  $14.13',
    '10.00 1.413000000 USA',
    'continued',
  ], [
    'PC  ®  World Elite Mastercard  ®',
    'HOLDER-1 •••• •••• ••01 2345',
    `Statement period:  ${period}  Page 2 of 3`,
    'Statement activity continued',
    'Trans. date  Post date  Description  Amount ($)',
    'Sample Air Vancouver BC',
    'Dec. 01  Dec. 02  $200.00',
    'Travel Service=$20.00',
    'Dec. 05  Dec. 06  Sample Cafe Toronto ON  $40.00',
    'Dec. 08  Dec. 08  PURCHASE INTEREST CHARGE  $1.97',
    'Calculating your balance  Interest Rates',
    'Previous balance  $2,900.00  Interest charges on this statement',
    'as of  Nov. 08, 2026  Purchases  $1.97',
    'Purchases  $354.13  Cash Advances  $0.00',
    'Interest  $1.97',
    'Payments  -$2,000.00  Daily interest rate',
    'New balance  $1,256.10  Purchases  0.05474%',
  ], [
    'PC  ®  World Elite Mastercard  ®',
    'HOLDER-1 •••• •••• ••01 2345',
    `Statement period:  ${period}  Page 3 of 3`,
  ]];

  test('detection routes it to the card it is; it reads and balances to the cent', () => {
    const r = parseDocument(pages());
    assert.equal(r.detection.id, 'pc-world-elite-mastercard');
    const s = r.statement;
    assert.deepEqual(s.period, { start: '2026-11-09', end: '2026-12-08' });
    const sec = s.sections[0];
    assert.deepEqual(sec.identity, { accountNumber: '•••• •••• ••01 2345', holders: ['HOLDER-1'], label: 'PC World Elite Mastercard' });
    assert.equal(sec.opening.balance, 2900);
    assert.equal(sec.closing.balance, 1256.1);
    assert.deepEqual(sec.items.map((i) => [i.date, i.effectiveDate, i.description, i.amount, i.category]), [
      ['2026-12-03', '2026-12-04', 'Payment CIBC', -2000, 'Payment'],
      ['2026-11-10', '2026-11-11', 'SAMPLE GROCER ELORA ON', 100, null],
      ['2026-11-20', '2026-11-21', 'SAMPLE CLOUD SAN FRANCISCO CA USD  10.00 USA 1.413000000', 14.13, 'Foreign currency'],
      ['2026-12-01', '2026-12-02', 'Sample Air Vancouver BC', 200, null],
      ['2026-12-05', '2026-12-06', 'Sample Cafe Toronto ON', 40, null],
      ['2026-12-08', '2026-12-08', 'PURCHASE INTEREST CHARGE', 1.97, 'Interest'],
    ]);
    // the fare line, the due date and the balance lines are explained, never items
    const reasons = s.ignored.map((x) => x.reason).join(' | ');
    assert.match(reasons, /Fare or fee detail/);
    assert.match(reasons, /Payment due date/);
    assert.match(reasons, /date of the previous balance/);
  });

  test('a period across New Year takes the start year from the end', () => {
    const p = pages('Dec. 09 - Jan. 08, 2027').map((rows) => rows.map((r) => r
      .replace(/^Nov\. (\d+)  Nov\. (\d+)/, 'Dec. $1  Dec. $2').replace(/^Dec\. 0(\d)  Dec\. 0(\d)/, 'Jan. 0$1  Jan. 0$2')
      .replace('as of  Nov. 08, 2026', 'as of  Dec. 08, 2026')));
    const s = PARSERS['pc-world-elite-mastercard'].parse(p);
    assert.deepEqual(s.period, { start: '2026-12-09', end: '2027-01-08' });
    assert.equal(s.sections[0].items[1].date, '2026-12-10');
    assert.equal(s.sections[0].items[0].date, '2027-01-03');
  });

  test('a new row the print does not explain is still refused, never guessed', () => {
    const p = pages();
    p[1].splice(8, 0, 'Dec. 06  CASH BACK REWARD  $5.00');   // dated, an amount, and not a transaction row of this print
    assert.throws(() => PARSERS['pc-world-elite-mastercard'].parse(p), ParseError);
  });

  test('every other parser refuses these rows', () => {
    for (const other of PARSER_IDS) {
      if (other === 'pc-world-elite-mastercard') continue;
      assert.throws(() => PARSERS[other].parse(pages()), ParseError, `${other} accepted the December 2026 print`);
    }
  });
});

// v0.7.0 (PCC S388, R-1081 stage 4): the deposit-account ledger's rules that one fixture month
// cannot show on its own.
describe('the sign rule for lines that share one printed balance', () => {
  const opts = { layout: 'test', where: 'group' };
  test('the one assignment that makes the change is returned, in order', () => {
    assert.deepEqual(signsForDelta([40, 60], 100, opts), [40, 60]);
    assert.deepEqual(signsForDelta([200, 38.78, 4], -242.78, opts), [-200, -38.78, -4]);
    assert.deepEqual(signsForDelta([2100, 300], 1800, opts), [2100, -300]);
  });
  test('no assignment is a refusal', () => {
    assert.throws(() => signsForDelta([10.15], -10.24, opts), (e) => e instanceof ParseError && /no signs/.test(e.message));
  });
  test('two assignments are a refusal — never a guess', () => {
    assert.throws(() => signsForDelta([50, 50], 0, opts), (e) => e instanceof ParseError && /more than one set of signs/.test(e.message));
  });
  test(`more than ${MAX_SIGN_GROUP} lines on one balance is a refusal`, () => {
    assert.throws(() => signsForDelta(Array(MAX_SIGN_GROUP + 1).fill(1), MAX_SIGN_GROUP + 1, opts), /cannot be proven/);
  });
  test('RBC: a run whose signs two assignments fit refuses the statement and names the row', () => {
    const spec = specs.find((s) => s.fixture.provenance.parser === 'rbc-chequing');
    const pages = JSON.parse(JSON.stringify(spec.fixture.raw.pages));
    // 40 and 60 on Oct 24 become 50 and 50 with no change: +50 −50 and −50 +50 both fit.
    const i = pages[0].indexOf('24 Oct  e-Transfer - Autodeposit  40.00');
    pages[0][i] = '24 Oct  e-Transfer - Autodeposit  50.00';
    pages[0][i + 1] = 'e-Transfer - Autodeposit  50.00  1,500.00';
    assert.throws(() => PARSERS['rbc-chequing'].parse(pages), (e) => e instanceof ParseError && /page 1 row \d+: more than one set of signs/.test(e.message));
  });
  test('a printed amount that disagrees with its balance change is refused (an edited statement)', () => {
    const spec = specs.find((s) => s.fixture.provenance.parser === 'scotiabank-chequing');
    const pages = JSON.parse(JSON.stringify(spec.fixture.raw.pages));
    const i = pages[0].findIndex((r) => r.includes('purchase  15.00  4,185.00'));
    pages[0][i] = pages[0][i].replace('15.00', '15.09');
    assert.throws(() => PARSERS['scotiabank-chequing'].parse(pages), /no signs for 15\.09 give the balance change -15/);
  });
});

describe('a wrapped description line with nothing above it (review, S388)', () => {
  test('is refused, naming the row — never dropped', () => {
    const spec = specs.find((s) => s.fixture.provenance.parser === 'cibc-chequing');
    const pages = JSON.parse(JSON.stringify(spec.fixture.raw.pages));
    const i = pages[0].indexOf('Nov 1  Opening balance  $2,150.00');
    pages[0].splice(i + 1, 0, 'A MERCHANT LINE WITH NO TRANSACTION');
    assert.throws(() => PARSERS['cibc-chequing'].parse(pages), (e) => e instanceof ParseError && /page 1 row \d+: a description line with no transaction above it/.test(e.message));
  });
});

describe('the French-Canadian figure (Desjardins)', () => {
  test('one space between groups of three is one figure; the two-space cell gap still separates two', () => {
    assert.equal(parseMoney('135 138.90'), 135138.9);
    assert.equal(parseMoney('6 995.09'), 6995.09);
    assert.deepEqual(moneyTokens('NOV 2  Payroll  6 995.09  15 138.90').map((t) => t.value), [6995.09, 15138.9]);
    assert.deepEqual(moneyTokens('RETAIL PURCHASE  12  100.00').map((t) => t.value), [100]);
  });
  test("the member's other accounts on the statement are listed as ignored, with their reason", () => {
    const spec = specs.find((s) => s.fixture.provenance.parser === 'desjardins-chequing');
    const reasons = spec.fixture.statement.ignored.filter((r) => /another of the member's accounts/i.test(r.reason));
    assert.ok(reasons.some((r) => /Automatic payment/.test(r.text)), JSON.stringify(spec.fixture.statement.ignored));
  });
});

describe('common rules', () => {
  test('money forms', () => {
    assert.equal(parseMoney('1,234.56'), 1234.56);
    assert.equal(parseMoney('-$1,234.56'), -1234.56);
    assert.equal(parseMoney('−$3,045.89'), -3045.89);
    assert.equal(parseMoney('16,485.19-'), -16485.19);
    assert.equal(parseMoney('$1.49 CR'), -1.49);
    assert.equal(parseMoney('$1.49CR'), -1.49);
    assert.equal(parseMoney('4.450'), null);
    assert.equal(parseMoney('WIGHTMAN'), null);
  });

  test('long dates, including the abbreviated and kerning-split forms', () => {
    assert.equal(parseLongDate('July 30, 2026'), '2026-07-30');
    assert.equal(parseLongDate('Sept. 8, 2026'), '2026-09-08');
    assert.equal(parseLongDate('January 09, 2026'), '2026-01-09');
    assert.equal(parseLongDate('M arch 31, 2026'), '2026-03-31');
    assert.equal(parseLongDate('nonsense'), null);
  });

  test('the year rule across New Year: December rows take the start year, January rows the end year', () => {
    const period = { start: '2025-12-30', end: '2026-01-28' };
    assert.equal(yearFor(12, 31, period), 2025);
    assert.equal(yearFor(1, 5, period), 2026);
    assert.equal(monthDayToIso('Dec 31', period), '2025-12-31');
    assert.equal(monthDayToIso('Jan 05', period), '2026-01-05');
    // An effective date a day past the period end stays in the end year.
    assert.equal(monthDayToIso('Jan 29', period), '2026-01-29');
    // A single-year period never moves.
    assert.equal(yearFor(8, 31, { start: '2026-08-01', end: '2026-08-31' }), 2026);
  });
});
