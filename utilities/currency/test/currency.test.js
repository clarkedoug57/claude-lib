import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { toBaseCurrency } from '../src/index.js';

const USD = { foreign: 'USD' };

describe('toBaseCurrency — the one conversion rule', () => {
  test('the foreign currency is multiplied by the rate; any case of the code', () => {
    assert.equal(toBaseCurrency(100, 'USD', 1.35, USD), 135);
    assert.equal(toBaseCurrency(100, 'usd', 1.35, USD), 135);
    assert.equal(toBaseCurrency('100', 'USD', '1.35', USD), 135);
  });
  test('anything else is already base: the base code, an unknown code, no code', () => {
    assert.equal(toBaseCurrency(100, 'CAD', 1.35, USD), 100);
    assert.equal(toBaseCurrency(100, 'EUR', 1.35, USD), 100);
    assert.equal(toBaseCurrency(100, null, 1.35, USD), 100);
    assert.equal(toBaseCurrency(100, undefined, 1.35, USD), 100);
  });
  test('a missing or unreadable amount is 0; a missing rate is 1 (shown unconverted, never lost)', () => {
    assert.equal(toBaseCurrency(null, 'USD', 1.35, USD), 0);
    assert.equal(toBaseCurrency('abc', 'USD', 1.35, USD), 0);
    assert.equal(toBaseCurrency(100, 'USD', null, USD), 100);
    assert.equal(toBaseCurrency(100, 'USD', 0, USD), 100);
    assert.equal(toBaseCurrency(100, 'USD', NaN, USD), 100);
  });
  test('the foreign currency is named by the caller, never guessed', () => {
    assert.throws(() => toBaseCurrency(100, 'USD', 1.35), TypeError);
    assert.throws(() => toBaseCurrency(100, 'USD', 1.35, {}), TypeError);
    assert.equal(toBaseCurrency(100, 'EUR', 1.5, { foreign: 'EUR' }), 150);
  });
});
