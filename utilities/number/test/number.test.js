/**
 * number — each helper proven on the shapes that produced its rule: a printed
 * figure with separators and a percent sign, the dashes and N/As a data vendor
 * prints for "no value", a blank that must round to zero, a NaN that must never
 * escape, an even-length median.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { num, numOrNull, round2, round2OrNull, cents, clamp, median, parseNum } from '../src/index.js';

describe('num — a number from anything, never NaN', () => {
  test('numbers and numeric strings pass; anything else is the fallback', () => {
    assert.equal(num(3), 3);
    assert.equal(num('3.5'), 3.5);
    assert.equal(num(''), 0);
    assert.equal(num(null), 0);
    assert.equal(num('abc'), 0);
    assert.equal(num('abc', -1), -1);
    assert.equal(num(Infinity, 7), 7);
  });
});

describe('numOrNull — a printed figure, or null for "no value"', () => {
  test('strips thousands separators and a trailing percent', () => {
    assert.equal(numOrNull('1,234.56'), 1234.56);
    assert.equal(numOrNull('12.5%'), 12.5);
    assert.equal(numOrNull(' 42 '), 42);
    assert.equal(numOrNull(0), 0);
  });
  test('the vendor spellings of nothing are null, as is anything unreadable', () => {
    for (const v of [null, undefined, '', '-', 'N/A', 'n/a', 'NA', 'None', 'none', 'abc', NaN]) {
      assert.equal(numOrNull(v), null, JSON.stringify(v));
    }
  });
});

describe('round2 and round2OrNull — to the cent', () => {
  test('round2 never returns NaN or -0; a blank is 0', () => {
    assert.equal(round2(1.005), 1); // binary 1.005 is just under; the rule is Math.round on cents
    assert.equal(round2(2.675), 2.68);
    assert.equal(round2(-1.234), -1.23);
    assert.equal(round2(''), 0);
    assert.equal(round2(null), 0);
    assert.equal(round2('abc'), 0);
    assert.equal(Object.is(round2(-0.001), 0), true);
    assert.equal(cents, round2);
  });
  test('round2OrNull keeps the difference between zero and nothing', () => {
    assert.equal(round2OrNull(0), 0);
    assert.equal(round2OrNull('3.456'), 3.46);
    assert.equal(round2OrNull(''), null);
    assert.equal(round2OrNull(null), null);
    assert.equal(round2OrNull('abc'), null);
  });
});

describe('clamp, median, parseNum', () => {
  test('clamp holds v inside [lo, hi]; a non-number is lo', () => {
    assert.equal(clamp(5, 0, 10), 5);
    assert.equal(clamp(-1, 0, 10), 0);
    assert.equal(clamp(11, 0, 10), 10);
    assert.equal(clamp(NaN, 2, 10), 2);
    assert.equal(clamp(7), 7);
  });
  test('median of the finite values; null when there are none', () => {
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([4, 1, 2, 3]), 2.5);
    assert.equal(median([1, null, NaN, 3]), 2);
    assert.equal(median([]), null);
    assert.equal(median(null), null);
  });
  test('parseNum: a number as is, a string with commas, else 0', () => {
    assert.equal(parseNum(5), 5);
    assert.equal(parseNum('1,000.5'), 1000.5);
    assert.equal(parseNum('abc'), 0);
    assert.equal(parseNum(undefined), 0);
  });
});
