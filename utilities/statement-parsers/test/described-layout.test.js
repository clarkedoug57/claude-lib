/**
 * described-layout.test.js — v0.8.0 (PCC R-1116): one reader follows a stored description.
 * Every page below is MADE UP (bank, holder, number and figures); the layouts are ordinary shapes.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry, registerFingerprint, detect } from '../../statement-detect/src/index.js';
import {
  parseWithDescription, validateDescription, descriptionLeaks, describedFingerprint, printedConvention, withConvention,
  mustMatcher, ParseError, createParserRegistry, PARSER_IDS,
} from '../src/index.js';

// A line of credit printing one unsigned column: the payment is known by its words.
import { LOC_PAGES, LOC_DESCRIPTION } from './described-fixtures.js';

// A deposit account printing the balance after every line.
const CHQ_PAGES = [[
  'Sample Credit Union  Everyday Account',
  'From May 1 to May 31, 2026',
  'Account',
  '··9876',
  'Date  Details  Debits  Credits  Balance',
  'May 1  Opening balance  1,000.00',
  'May 3  GROCERY STORE  45.20  954.80',
  'May 15  PAYROLL  2,000.00  2,954.80',
  'May 16  Balance forward  2,954.80',
  'May 31  Closing balance  2,954.80',
]];
const CHQ_DESCRIPTION = Object.freeze({
  version: 1, issuer: 'Sample Credit Union', documentType: 'chequing',
  must: ['Sample Credit Union', 'Date Details Debits Credits Balance'],
  period: { pattern: '^From (?<sm>[A-Za-z]{3}) (?<sd>\\d{1,2}) to (?<em>[A-Za-z]{3}) (?<ed>\\d{1,2}), (?<ey>\\d{4})$' },
  accountNumber: { pattern: null, afterLabel: '^Account$' },
  table: { header: '^Date Details Debits Credits Balance$', end: [], stopAt: null, noise: [] },
  dates: { pattern: '^(?<m>[A-Z][a-z]{2}) (?<d>\\d{1,2})\\b' },
  signs: 'balance', lowers: [], negate: false,
  opening: '^Opening balance$', closing: '^Closing balance$', forward: '^Balance forward$',
  wrap: 'after', closingFromLastBalance: false, ignore: [],
});

// A card printing each line's sign (a credit carries CR).
const CARD_PAGES = [[
  'Sample Card Rewards Visa',
  'Statement from 12/09/26 to 11/10/26',
  'Card ending ··1111',
  'Trans  Description  Amount',
  'Previous balance  300.00',
  '14/09  COFFEE SHOP  4.50',
  '20/09  PAYMENT RECEIVED  300.00 CR',
  'New balance  4.50',
]];
const CARD_DESCRIPTION = Object.freeze({
  version: 1, issuer: 'Sample Card', documentType: 'credit-card',
  must: ['Sample Card Rewards Visa', 'Trans Description Amount'],
  period: { pattern: '^Statement from (?<sd>\\d{2})/(?<sm>\\d{2})/(?<sy>\\d{2}) to (?<ed>\\d{2})/(?<em>\\d{2})/(?<ey>\\d{2})$' },
  accountNumber: { pattern: '^Card ending (\\S+)$', afterLabel: null },
  table: { header: '^Trans Description Amount$', end: [], stopAt: null, noise: [] },
  dates: { pattern: '^(?<d>\\d{2})/(?<m>\\d{2})\\b' },
  signs: 'printed', lowers: [], negate: false,
  opening: '^Previous balance$', closing: '^New balance$', forward: null,
  wrap: 'after', closingFromLastBalance: false, ignore: [],
});

describe('reading with a stored description', () => {
  test('"lowers": a line of credit with one unsigned column, a wrapped line and a footer between pages', () => {
    const s = parseWithDescription(LOC_PAGES, LOC_DESCRIPTION);
    assert.deepEqual(s.period, { start: '2026-10-16', end: '2026-11-15' });
    assert.equal(s.issuer, 'Example Bank');
    assert.equal(s.documentType, 'line-of-credit');
    const sec = s.sections[0];
    assert.equal(sec.identity.accountNumber, '····4321');
    assert.deepEqual(sec.identity.holders, []);
    assert.equal(sec.opening.balance, 5000);
    assert.equal(sec.closing.balance, 5734.1);
    assert.deepEqual(sec.items.map((i) => [i.date, i.description, i.amount, i.page]), [
      ['2026-10-20', 'PAYMENT - THANK YOU', -500, 1],
      ['2026-10-28', 'CHEQUE 102', 1200, 1],
      ['2026-11-15', 'INTEREST CHARGE TO NOV 15', 34.1, 2],
    ]);
    assert.ok(s.ignored.some((r) => /Minimum payment/.test(r.text)));
  });

  test('"balance": the sign is the balance change; a carried-forward row is checked and listed', () => {
    const s = parseWithDescription(CHQ_PAGES, CHQ_DESCRIPTION);
    assert.equal(s.sections[0].identity.accountNumber, '··9876');
    assert.deepEqual(s.sections[0].items.map((i) => i.amount), [-45.2, 2000]);
    assert.ok(s.ignored.some((r) => /carried forward/i.test(r.reason)));
  });

  test('"printed": each line\'s own sign, numeric dates day-first', () => {
    const s = parseWithDescription(CARD_PAGES, CARD_DESCRIPTION);
    assert.deepEqual(s.period, { start: '2026-09-12', end: '2026-10-11' });
    assert.deepEqual(s.sections[0].items.map((i) => [i.date, i.amount]), [['2026-09-14', 4.5], ['2026-09-20', -300]]);
  });

  // v0.8.2 (PCC R-1135): PC Financial's December 2026 card prints its previous balance AFTER the transactions,
  // in a summary box with more cells beside the figure; learning its layout failed "a transaction row before
  // the opening balance". A balance line is now found wherever it is printed.
  test('"printed": a previous balance printed after the transactions, beside other cells, still opens the section', () => {
    const pages = [[
      'Sample Card Rewards Visa',
      'Statement from 12/09/26 to 11/10/26',
      'Card ending ··1111',
      'New balance  4.50  Minimum payment  10.00',
      'Trans  Description  Amount',
      '14/09  COFFEE SHOP  4.50',
      '20/09  PAYMENT RECEIVED  300.00 CR',
      'Calculating your balance',
      'Previous balance  300.00  Interest charges on this statement',
    ]];
    const s = parseWithDescription(pages, CARD_DESCRIPTION);
    assert.equal(s.sections[0].opening.balance, 300);
    assert.equal(s.sections[0].closing.balance, 4.5);
    assert.deepEqual(s.sections[0].items.map((i) => [i.date, i.amount]), [['2026-09-14', 4.5], ['2026-09-20', -300]]);
    // a second line under the same label must say the same figure, else it is refused
    assert.doesNotThrow(() => parseWithDescription([[...pages[0], 'Previous balance  300.00']], CARD_DESCRIPTION));
    assert.throws(() => parseWithDescription([[...pages[0], 'Previous balance  301.00']], CARD_DESCRIPTION), /a second opening balance, 301, unlike the first, 300/);
  });

  test('a wrong description does not balance, and is refused — never a guess', () => {
    const noLowers = { ...LOC_DESCRIPTION, lowers: ['^NOTHING'] };
    assert.throws(() => parseWithDescription(LOC_PAGES, noLowers), (e) => e instanceof ParseError && /does not reconcile/.test(e.message));
  });

  test('a dated amount row the description does not place is a refusal', () => {
    const noIgnore = { ...LOC_DESCRIPTION, ignore: [] };
    assert.throws(() => parseWithDescription(LOC_PAGES, noIgnore), /neither a transaction nor a known non-transaction row/);
  });

  test('a description the reader cannot follow is refused with every problem named', () => {
    const v = validateDescription({ ...LOC_DESCRIPTION, must: ['x'], dates: { pattern: '^(\\d+' }, signs: 'guess', closingFromLastBalance: true });
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => /must holds 2 to 6/.test(e)));
    assert.ok(v.errors.some((e) => /dates\.pattern is not a valid pattern/.test(e)));
    assert.ok(v.errors.some((e) => /signs must be one of/.test(e)));
    assert.ok(v.errors.some((e) => /closingFromLastBalance needs signs "balance"/.test(e)));
    assert.throws(() => parseWithDescription(LOC_PAGES, { ...LOC_DESCRIPTION, version: 2 }), /not one this reader can follow/);
  });
});

describe('v0.8.1: a stored pattern cannot run without end', () => {
  test('a repeated group holding a repeat is refused, by name; ordinary groups are not', () => {
    for (const bad of ['^(\\s*\\S+)+$', '(a+)*', '^(x{1,3})+y', '(?:\\d+,)*\\d+']) {
      const v = validateDescription({ ...LOC_DESCRIPTION, table: { ...LOC_DESCRIPTION.table, noise: [bad] } });
      assert.ok(v.errors.some((e) => /table\.noise\[0\] repeats a group that itself repeats/.test(e)), bad);
    }
    for (const ok of [LOC_DESCRIPTION.period.pattern, LOC_DESCRIPTION.dates.pattern, '^(Page|Continued) \\d+$', '(?:CR)?$']) {
      assert.equal(validateDescription({ ...LOC_DESCRIPTION, table: { ...LOC_DESCRIPTION.table, noise: [ok] } }).ok, true, ok);
    }
  });
});

describe('a description is shared, so it holds nothing of one person', () => {
  test('a clean description has no leaks; its escapes (\\d{4}) are not digits', () => {
    assert.deepEqual(descriptionLeaks(LOC_DESCRIPTION, { sections: [{ identity: { accountNumber: '12344321', holders: ['JANE EXAMPLE'] } }] }), []);
  });
  test('a digit run, a holder\'s name or the account\'s last four are each named', () => {
    const stmt = { sections: [{ identity: { accountNumber: '12344321', holders: ['JANE EXAMPLE'] } }] };
    assert.ok(descriptionLeaks({ ...LOC_DESCRIPTION, must: ['Statement for 2026', 'Personal Line of Credit Statement'] }, stmt).some((l) => /must\[0\].*four or more digits/.test(l)));
    assert.ok(descriptionLeaks({ ...LOC_DESCRIPTION, ignore: [{ pattern: '^JANE EXAMPLE$', reason: 'holder' }] }, stmt).some((l) => /holder's name/.test(l)));
    assert.ok(descriptionLeaks({ ...LOC_DESCRIPTION, accountNumber: { pattern: '^Acct (\\S+) ending 4321$', afterLabel: null } }, stmt).some((l) => /accountNumber\.pattern carries the holder's name or account number/.test(l)));
  });
});

describe('detection', () => {
  test('a stored description routes its documents, whatever the column spacing', () => {
    const reg = createRegistry();
    registerFingerprint(reg, describedFingerprint('learned:loc', LOC_DESCRIPTION));
    const text = LOC_PAGES.map((p) => p.join('\n')).join('\n');
    assert.equal(detect(text, reg).id, 'learned:loc');
    assert.ok(mustMatcher('Date Description Amount ($)').test('Date   Description    Amount ($)'));
  });
  test('none of the built-in readers claims the made-up line of credit (it is the unknown case)', () => {
    const text = LOC_PAGES.map((p) => p.join('\n')).join('\n');
    assert.equal(detect(text, createParserRegistry(), { pageCount: 2 }).outcome, 'unknown');
    assert.equal(PARSER_IDS.length, 11);
  });
});

describe('the sense of the balance', () => {
  test('chequing is cash; a card or line of credit printed positive is owed, negative is cash', () => {
    assert.equal(printedConvention(parseWithDescription(CHQ_PAGES, CHQ_DESCRIPTION)), 'cash');
    const loc = parseWithDescription(LOC_PAGES, LOC_DESCRIPTION);
    assert.equal(printedConvention(loc), 'owed');
    const turned = withConvention(loc, 'owed', 'cash');
    assert.equal(printedConvention(turned), 'cash');
    assert.equal(turned.sections[0].closing.balance, -5734.1);
    assert.deepEqual(turned.sections[0].items.map((i) => i.amount), [500, -1200, -34.1]);
    assert.equal(withConvention(loc, 'owed', 'owed'), loc);
  });
});
