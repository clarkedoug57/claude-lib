/**
 * described-investment.test.js — v0.9.0 (PCC R-1206): an investment layout kept as data, read on three
 * made-up statements, each printing its table a different way; and refused when one figure is wrong.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseWithDescription, validateDescription, descriptionLeaks, describedFingerprint, printedConvention, createParserRegistry, ParseError,
} from '../src/index.js';
import { parseFigure } from '../src/described-investment.js';
import { registerFingerprint, detect } from '../../statement-detect/src/index.js';
import {
  MAPLE_PAGES, MAPLE_DESCRIPTION, NORTH_PAGES, NORTH_DESCRIPTION, PRAIRIE_PAGES, PRAIRIE_DESCRIPTION, withRow,
} from './investment-fixtures.js';

const edit = (d, f) => { const c = structuredClone(d); f(c); return c; };
const lines = (s) => s.items.map((it) => { const a = s.positions.activity.find((x) => x.sequence === it.sequence); return [it.date, a.kind, it.amount, a.quantity, a.symbol || a.name]; });

describe('two accounts, two currencies, names wrapped after (MAPLE)', () => {
  const s = parseWithDescription(MAPLE_PAGES, MAPLE_DESCRIPTION);

  test('each account and currency that holds or did something is a section; the empty one is left out', () => {
    assert.deepEqual(s.sections.map((x) => [x.identity.accountNumber, x.positions.currency, x.opening.balance, x.closing.balance]), [
      ['55 01', 'CAD', 100, 87.5], ['55 02', 'CAD', 0, 0], ['55 02', 'USD', 4, 10],
    ]);
    assert.deepEqual(s.period, { start: '2026-10-01', end: '2026-12-31' });
    assert.equal(printedConvention(s), 'cash');
  });

  test('a holding: the wrapped name, its code, the total cost, the price and the value', () => {
    assert.deepEqual(s.sections[0].positions.closing, [
      { name: 'MAPLE BALANCED INDEX FUND', symbol: 'MTS520', quantity: 201.75, price: 25.4, bookCost: 5044, marketValue: 5124.45 },
    ]);
    assert.deepEqual(s.sections[0].positions.total, { bookCost: 5131.5, marketValue: 5211.95 });
    assert.deepEqual(s.sections[2].positions.closing[0], { name: 'HARBOUR TECH INC', symbol: 'HBTX', quantity: 15, price: 50, bookCost: 600, marketValue: 750 });
  });

  test('the lines: parentheses are money out, a reinvested distribution moves units and no cash', () => {
    assert.deepEqual(lines(s.sections[0]), [
      ['2026-12-06', 'deposit', 5000, 0, ''],
      ['2026-12-08', 'buy', -5012.5, 200.5, 'MTS520'],
      ['2026-12-22', 'reinvest', 0, 1.25, 'MTS520'],
    ]);
    assert.deepEqual(lines(s.sections[2]), [['2026-11-03', 'dividend', 6, 0, 'HBTX']]);
  });

  test('a dated amount outside both tables is listed as ignored, never a refusal', () => {
    assert.ok(s.ignored.some((r) => /Last fee review/.test(r.text)));
  });
});

describe('no tickers, cost per share, a bond across three lines (NORTH)', () => {
  const s = parseWithDescription(NORTH_PAGES, NORTH_DESCRIPTION);
  const [sec] = s.sections;

  test('the total cost is worked out from the cost per share; a bond\'s is per 100', () => {
    assert.deepEqual(sec.positions.closing.map((p) => [p.name, p.symbol, p.quantity, p.bookCost, p.marketValue]), [
      ['GOVERNMENT OF ELSEWHERE 4.25% DUE JUN 1, 2031', '', 10000, 10150, 10425],
      ['HARBOUR PIPELINES', '', 400, 8050, 9000],
      ['BLUEWATER REIT UNITS', '', 150, 1800, 1687.5],
    ]);
  });

  test('a dividend\'s printed quantity moves no shares; a transfer in moves shares and no cash', () => {
    assert.deepEqual(lines(sec), [
      ['2026-12-03', 'sell', 2190.01, -100, 'HARBOUR PIPELINES'],
      ['2026-12-05', 'buy', -559.99, 50, 'BLUEWATER REIT UNITS'],
      ['2026-12-15', 'dividend', 100, 0, 'HARBOUR PIPELINES'],
      ['2026-12-20', 'transfer-in', 0, 100, 'BLUEWATER REIT UNITS'],
      ['2026-12-30', 'fee', -25, 0, ''],
    ]);
    assert.deepEqual([sec.opening.balance, sec.closing.balance], [1000, 2705.02]);
  });

  test('a trade that settles after the period end is not a line', () => {
    assert.ok(!sec.items.some((it) => /COPPER/.test(it.description)));
  });

  test('the period prints its month once', () => assert.deepEqual(s.period, { start: '2026-12-01', end: '2026-12-31' }));
});

describe('unsigned columns, names wrapped before, month/day dates (PRAIRIE)', () => {
  const s = parseWithDescription(PRAIRIE_PAGES, PRAIRIE_DESCRIPTION);
  const [sec] = s.sections;

  test('holdings: the account-type word dropped, the ticker after the slash, a 0.00 cost is unknown', () => {
    assert.deepEqual(sec.positions.closing.map((p) => [p.name, p.symbol, p.quantity, p.price, p.bookCost]), [
      ['ELSEWHERE SCHOOL BOARDS SER A POOLED DEBS. (5,000 SEG / 5,000 UNSG)', '', 10000, 105.5, 10200],
      ['RIVER BANK OF SOMEWHERE', 'RBS', 135, 37.19, 5050],
      ['GRANITE DIVIDEND CLASS (699)', 'GRN699', 579.802, 15.71, null],
    ]);
  });

  test('the lines: the cheque lowers the cash, a line opened above its figure keeps its own date', () => {
    assert.deepEqual(sec.items.map((it) => [it.date, it.amount]), [['2026-06-09', 23.38], ['2026-06-22', 343.75], ['2026-06-09', -50]]);
    assert.deepEqual(sec.positions.activity.map((a) => a.kind), ['dividend', 'interest', 'withdrawal']);
  });

  test('that line reads the same whichever way the description says names wrap', () => {
    const after = parseWithDescription(PRAIRIE_PAGES, edit(PRAIRIE_DESCRIPTION, (x) => { x.wrap = 'after'; }));
    assert.deepEqual(after.sections[0].items, sec.items);
    assert.deepEqual(after.sections[0].positions.activity, sec.positions.activity);
  });
});

describe('one wrong figure is refused', () => {
  const cases = [
    ['one share too many in a holding', MAPLE_PAGES, MAPLE_DESCRIPTION, 'HBTX)  15  ', 'HBTX)  16  ', /HARBOUR TECH INC": 16 × 50/],
    ['one unit too many in a fund', MAPLE_PAGES, MAPLE_DESCRIPTION, '  201.7500  ', '  202.7500  ', /holdings do not prove/],
    ['one bond unit too many', NORTH_PAGES, NORTH_DESCRIPTION, '10,000  101.500', '10,001  101.500', /GOVERNMENT OF ELSEWHERE/],
    ['a holding missed by its page', NORTH_PAGES, NORTH_DESCRIPTION, 'BLUEWATER REIT UNITS  150  12.000  12.00  11.250  1,687.50', 'Equity', /printed total is 23817.52/],
    ['more bought than is held', MAPLE_PAGES, MAPLE_DESCRIPTION, '  200.5000  25.0000  ', '  210.5000  25.0000  ', /only 201.75 are held at the end/],
    ['a cent wrong in the cash', NORTH_PAGES, NORTH_DESCRIPTION, '-559.99', '-559.98', /does not reconcile/],
    ['a cash row unlike the closing cash', NORTH_PAGES, NORTH_DESCRIPTION, 'Cash  $2,705.02', 'Cash  $2,705.03', /holdings table's cash is 2705.03/],
    ['a row that prints shares under a word nobody described', NORTH_PAGES, NORTH_DESCRIPTION, 'TRANSFER IN  ', 'MERGER  ', /words are not in kinds/],
  ];
  for (const [name, pages, d, from, to, message] of cases) {
    test(name, () => assert.throws(() => parseWithDescription(withRow(pages, from, to), d), (e) => { assert.ok(e instanceof ParseError); assert.match(e.message, message); return true; }));
  }

  test('a document with no holdings table is refused, never read as "nothing held"', () => {
    const d = edit(MAPLE_DESCRIPTION, (x) => { x.investment.holdings.header = '^Holdings table$'; });
    assert.throws(() => parseWithDescription(MAPLE_PAGES, d), /holdings table was not found/);
  });

  test('a line about a security in a currency with no holdings table is refused', () => {
    const noUsTable = MAPLE_PAGES.map((rows, i) => (i === 3 ? rows.filter((r, j) => j < 8 || j > 14) : rows));
    assert.throws(() => parseWithDescription(noUsTable, MAPLE_DESCRIPTION), /no holdings table for this account and currency/);
  });
});

describe('a quiet month', () => {
  test('no activity table: the cash is the holdings table\'s, the opening is the same and not called printed', () => {
    const s = parseWithDescription(NORTH_PAGES.slice(0, 2), NORTH_DESCRIPTION);
    assert.deepEqual(s.sections[0].opening, { balance: 2705.02, printed: false });
    assert.deepEqual(s.sections[0].closing, { balance: 2705.02, printed: true });
    assert.equal(s.sections[0].items.length, 0);
  });

  test('only the last day is printed: the period is that month', () => {
    const d = edit(NORTH_DESCRIPTION, (x) => { x.period.pattern = '^(?<em>[A-Z][a-z]{2})\\. (?<ed>\\d{1,2}), (?<ey>\\d{4}) \\$'; });
    assert.deepEqual(parseWithDescription(NORTH_PAGES, d).period, { start: '2026-12-01', end: '2026-12-31' });
  });
});

describe('the description itself', () => {
  test('all three are valid, share nothing of a person\'s, and recognise only their own pages', () => {
    const all = [['maple', MAPLE_PAGES, MAPLE_DESCRIPTION], ['north', NORTH_PAGES, NORTH_DESCRIPTION], ['prairie', PRAIRIE_PAGES, PRAIRIE_DESCRIPTION]];
    const registry = createParserRegistry();
    for (const [id, pages, d] of all) {
      assert.deepEqual(validateDescription(d), { ok: true, errors: [] });
      assert.deepEqual(descriptionLeaks(d, parseWithDescription(pages, d)), []);
      registerFingerprint(registry, describedFingerprint(id, d));
    }
    for (const [id, pages] of all) assert.equal(detect(pages.flat().join('\n'), registry, { pageCount: pages.length }).id, id);
  });

  test('a description naming a security this person holds is a leak', () => {
    const s = parseWithDescription(NORTH_PAGES, NORTH_DESCRIPTION);
    const byName = edit(NORTH_DESCRIPTION, (x) => { x.investment.holdings.noise.push('^Harbour Pipelines$'); });
    assert.match(descriptionLeaks(byName, s).join(), /names a security this person holds/);
    const p = parseWithDescription(PRAIRIE_PAGES, PRAIRIE_DESCRIPTION);
    const bySymbol = edit(PRAIRIE_DESCRIPTION, (x) => { x.investment.symbol = '(?<symbol>RBS|XYZ)$'; });
    assert.match(descriptionLeaks(bySymbol, p).join(), /investment\.symbol names a security/);
  });

  test('a kind that matches any words is refused: it would pass a line nobody described', () => {
    for (const catchAll of ['.*', '^(JOURNAL|.*)', '\\w+', '^[A-Z]']) {
      const d = edit(NORTH_DESCRIPTION, (x) => { x.investment.kinds.push({ kind: 'other', pattern: catchAll }); });
      assert.match(validateDescription(d).errors.join(), /matches any words at all/, catchAll);
    }
  });

  test('every mistake is listed, and a cash layout may not carry holdings', () => {
    const bad = edit(MAPLE_DESCRIPTION, (x) => {
      x.investment.holdings.columns = ['bookCost', 'marketValue', 'marketValue'];
      x.investment.kinds[0].kind = 'gift';
      x.investment.holdings.symbol = '[A-Z]+$';
      x.signs = 'balance';
    });
    const { errors } = validateDescription(bad);
    for (const re of [/names marketValue twice/, /must include quantity/, /kinds\[0\]\.kind/, /must capture \(\?<symbol>/, /"printed" or "lowers"/]) assert.ok(errors.some((e) => re.test(e)), `${re}: ${errors.join(' | ')}`);
    assert.match(validateDescription(edit(MAPLE_DESCRIPTION, (x) => { delete x.investment; })).errors.join(), /needs its investment object/);
    assert.match(validateDescription({ ...structuredClone(MAPLE_DESCRIPTION), documentType: 'chequing' }).errors.join(), /only an investment layout/);
  });
});

describe('a printed figure', () => {
  test('every form a broker prints, and what is not one', () => {
    const forms = [['1,250.7094', 1250.7094], ['$5,050.00', 5050], ['(17,500.00)', -17500], ['($12.50)', -12.5], ['12.50-', -12.5], ['-$3.00', -3], ['−3', -3], ['.5', 0.5], ['US$1.00', 1], ['10,000', 10000], ['0.00*', 0]];
    for (const [t, v] of forms) assert.equal(parseFigure(t), v, t);
    for (const t of ['-', '–', 'N/A']) assert.equal(parseFigure(t), null, t);
    for (const t of ['FUND', '6/9', '4.25%', '(12.50', '1.2.3', '', '11/30/26', '1,20']) assert.equal(parseFigure(t), undefined, t);
  });
});
