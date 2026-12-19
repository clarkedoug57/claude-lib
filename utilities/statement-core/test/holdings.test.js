/**
 * holdings.test.js — v0.9.0 (PCC R-1206): the three proofs of a holdings table, each shown to fail.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { checkHoldings, matchSecurity, sameSecurity, valueOf } from '../src/index.js';

const p = (name, quantity, price, marketValue, extra = {}) => ({ name, symbol: '', quantity, price, bookCost: null, marketValue, ...extra });
const a = (name, quantity, extra = {}) => ({ sequence: 0, kind: 'buy', name, symbol: '', quantity, price: null, ...extra });
const positions = (closing, extra = {}) => ({ currency: 'CAD', opening: null, closing, total: null, activity: [], ...extra });

describe('quantity × price = market value', () => {
  test('per share, per 100 for a bond, and within the printed rounding', () => {
    assert.equal(valueOf({ quantity: 400, price: 22.5, marketValue: 9000 }).per, 1);
    assert.equal(valueOf({ quantity: 10000, price: 104.25, marketValue: 10425 }).per, 100);
    assert.equal(valueOf({ quantity: 1249.7094, price: 10.0885, marketValue: 12607.69 }).toTheShare, true);
    assert.equal(valueOf({ quantity: 400, price: 22.5, marketValue: 9100 }), null);
  });

  test('one share off never fits, on a small holding or a large one at an exact price', () => {
    for (const [q, price] of [[15, 50], [135, 37.19], [10000, 1.23], [250000, 0.5]]) {
      const marketValue = Math.round(q * price * 100) / 100;
      assert.equal(valueOf({ quantity: q, price, marketValue }).toTheShare, true);
      const off = valueOf({ quantity: q + 1, price, marketValue });
      assert.ok(off === null || off.toTheShare === false, `${q + 1} at ${price}`);
    }
  });

  test('a price too coarse to tell one share from the next is said, not passed', () => {
    const r = checkHoldings(positions([p('PENNY CO', 10000, 1.23, 12345)]));
    assert.deepEqual([r.ok, r.unproven], [true, ['PENNY CO']]);
    assert.deepEqual(checkHoldings(positions([p('PRIVATE CO', 50, null, null)])).unproven, ['PRIVATE CO']);
  });
});

describe('the table adds up', () => {
  const two = [p('A CO', 10, 5, 50, { bookCost: 40 }), p('B CO', 10, 7, 70, { bookCost: 60 })];
  test('to its total, with or without the cash', () => {
    assert.equal(checkHoldings(positions(two, { total: { bookCost: 100, marketValue: 120 } }), 30).ok, true);
    assert.equal(checkHoldings(positions(two, { total: { bookCost: 130, marketValue: 150 } }), 30).ok, true);
  });
  test('a holding missed, or a cost misread, is named', () => {
    assert.match(checkHoldings(positions(two.slice(1), { total: { bookCost: null, marketValue: 120 } }), 30).failures[0], /market values add to 70/);
    assert.match(checkHoldings(positions(two, { total: { bookCost: 101, marketValue: 120 } })).failures[0], /book costs add to 100/);
  });
  test('the same symbol twice is refused', () => {
    assert.match(checkHoldings(positions([p('A CO', 1, 5, 5, { symbol: 'AA' }), p('A COMPANY', 1, 5, 5, { symbol: 'aa' })])).failures[0], /same symbol/);
  });
});

describe('the shares work back to the start', () => {
  test('what was held at the start, a security sold out included', () => {
    const r = checkHoldings(positions([p('A CO', 10, 5, 50)], { activity: [a('A CO', 4), a('GONE LTD', -25, { kind: 'sell' })] }));
    assert.deepEqual(r.opening, [{ name: 'A CO', symbol: '', quantity: 6 }, { name: 'GONE LTD', symbol: '', quantity: 25 }]);
  });
  test('more bought than is held is refused; a short holding is not', () => {
    assert.equal(checkHoldings(positions([p('A CO', 10, 5, 50)], { activity: [a('A CO', 11)] })).ok, false);
    assert.equal(checkHoldings(positions([p('A CO', -10, 5, -50)], { activity: [a('A CO', -10, { kind: 'sell' })] })).ok, true);
  });
  test('against a printed opening table: off by one, or gone with no line', () => {
    const closing = [p('A CO', 10, 5, 50)];
    const opening = (n, more = []) => [{ name: 'A CO', symbol: '', quantity: n }, ...more];
    assert.equal(checkHoldings(positions(closing, { opening: opening(6), activity: [a('A CO', 4)] })).ok, true);
    assert.match(checkHoldings(positions(closing, { opening: opening(7), activity: [a('A CO', 4)] })).failures[0], /7 at the start/);
    assert.match(checkHoldings(positions(closing, { opening: opening(10, [{ name: 'LOST INC', symbol: '', quantity: 3 }]) })).failures[0], /no line says where they went/);
  });
});

describe('the same security, printed two ways', () => {
  test('by symbol when both print one, by name otherwise', () => {
    assert.equal(sameSecurity({ name: 'X', symbol: 'AB' }, { name: 'Y', symbol: 'ab' }), true);
    assert.equal(sameSecurity({ name: 'SAME', symbol: 'AB' }, { name: 'SAME', symbol: 'AC' }), false);
    assert.equal(sameSecurity({ name: 'MAPLE INDEX FUND', symbol: 'M1' }, { name: 'Systematic Buy MAPLE INDEX FUND', symbol: '' }), true);
    assert.equal(sameSecurity({ name: '', symbol: '' }, { name: 'A', symbol: '' }), false);
  });
  test('two that fit: the longer name wins, an even match is none', () => {
    const list = [{ name: 'ABC', symbol: '' }, { name: 'ABC PREFERRED', symbol: '' }];
    assert.equal(matchSecurity(list, { name: 'ABC PREFERRED SHARES', symbol: '' }).name, 'ABC PREFERRED');
    assert.equal(matchSecurity([{ name: 'ABC ONE', symbol: '' }, { name: 'ABC TWO', symbol: '' }], { name: 'ABC', symbol: '' }), null);
  });
});
