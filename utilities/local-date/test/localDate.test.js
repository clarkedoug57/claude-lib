/**
 * local-date — every instant is given in UTC so the test means the same thing on
 * any machine. Toronto's cases are the ones measured in PCC (R-673); Sydney proves
 * the zone is a parameter and not a baked-in city; an unknown zone fails at
 * construction, not at the first call.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  localDate, dateInZoneISO, addDaysISO, ymd, toMs, daysBetween, monthOf, monthNumberOf, ymFromParts, ymdFromParts,
} from '../src/index.js';

const at = (iso) => new Date(iso);
const toronto = localDate('America/Toronto');
const sydney = localDate('Australia/Sydney');

describe('todayISO is the zone\'s day, never UTC\'s', () => {
  test('the R-673 measurement: 8:50 pm on Sep 30 in Toronto is Oct 1 in UTC — and Sep 30 there', () => {
    assert.equal(at('2026-10-01T00:50:00Z').toISOString().slice(0, 10), '2026-10-01');   // the old answer
    assert.equal(toronto.todayISO(at('2026-10-01T00:50:00Z')), '2026-09-30');
    assert.equal(toronto.todayISO(at('2026-10-01T03:59:59Z')), '2026-09-30');   // 11:59:59 pm EDT
    assert.equal(toronto.todayISO(at('2026-10-01T04:00:00Z')), '2026-10-01');   // midnight EDT
  });

  test('the same instant is a different day east of the dateline — the zone is a parameter', () => {
    assert.equal(sydney.todayISO(at('2026-10-01T00:50:00Z')), '2026-10-01');   // 11:50 am AEDT
    assert.equal(sydney.todayISO(at('2026-09-30T13:30:00Z')), '2026-09-30');   // 11:30 pm AEST (DST starts Oct 4)
    assert.equal(sydney.todayISO(at('2026-09-30T14:00:00Z')), '2026-10-01');   // midnight AEST
    assert.equal(sydney.zone, 'Australia/Sydney');
  });

  test('Toronto in winter (EST, UTC−5): the day turns at 05:00 UTC', () => {
    assert.equal(toronto.todayISO(at('2026-01-16T04:30:00Z')), '2026-01-15');
    assert.equal(toronto.todayISO(at('2026-01-16T05:00:00Z')), '2026-01-16');
  });

  test('Toronto across both clock changes of 2026: the day still turns at local midnight', () => {
    assert.equal(toronto.todayISO(at('2026-03-08T04:59:00Z')), '2026-03-07');
    assert.equal(toronto.todayISO(at('2026-03-08T05:00:00Z')), '2026-03-08');
    assert.equal(toronto.todayISO(at('2026-03-09T03:59:00Z')), '2026-03-08');
    assert.equal(toronto.todayISO(at('2026-03-09T04:00:00Z')), '2026-03-09');
    assert.equal(toronto.todayISO(at('2026-11-01T03:59:00Z')), '2026-10-31');
    assert.equal(toronto.todayISO(at('2026-11-01T04:00:00Z')), '2026-11-01');
    assert.equal(toronto.todayISO(at('2026-11-02T04:59:00Z')), '2026-11-01');
    assert.equal(toronto.todayISO(at('2026-11-02T05:00:00Z')), '2026-11-02');
  });

  test('New Year\'s Eve evening is still last year; todayParts agrees', () => {
    assert.equal(toronto.todayISO(at('2027-01-01T03:00:00Z')), '2026-12-31');
    assert.deepEqual(toronto.todayParts(at('2027-01-01T03:00:00Z')), { year: 2026, month: 12, day: 31 });
  });

  test('daysAgoISO counts back from the zone\'s day; dateISO takes epoch ms; an invalid instant is null', () => {
    assert.equal(toronto.daysAgoISO(7, at('2026-10-01T00:50:00Z')), '2026-09-23');
    assert.equal(toronto.daysAgoISO(0, at('2026-10-01T00:50:00Z')), '2026-09-30');
    assert.equal(toronto.dateISO(Date.parse('2026-10-01T00:50:00Z')), '2026-09-30');
    assert.equal(dateInZoneISO('America/Toronto', new Date('nope')), null);
  });

  test('an unknown or missing zone fails at construction, never silently at the first call', () => {
    assert.throws(() => localDate('Mars/Olympus_Mons'), RangeError);
    assert.throws(() => localDate(''), TypeError);
    assert.throws(() => localDate(), TypeError);
  });
});

describe('arithmetic on a written-down date is exact and zone-free', () => {
  test('addDaysISO: month ends, leap days, the clock changes, backwards, unreadable', () => {
    assert.equal(addDaysISO('2026-02-28', 1), '2026-03-01');
    assert.equal(addDaysISO('2024-02-28', 1), '2024-02-29');
    assert.equal(addDaysISO('2026-03-07', 2), '2026-03-09');
    assert.equal(addDaysISO('2026-10-31', 2), '2026-11-02');
    assert.equal(addDaysISO('2026-01-01', -1), '2025-12-31');
    assert.equal(addDaysISO('2026-01-01T15:00:00Z', 1), '2026-01-02');   // a timestamp's date part
    assert.equal(addDaysISO('nope', 1), null);
  });

  test('ymd, toMs, daysBetween', () => {
    assert.equal(ymd('2026-09-30T23:10:00Z'), '2026-09-30');
    assert.equal(ymd(null), '');
    assert.equal(toMs('2026-01-01'), Date.UTC(2026, 0, 1));
    assert.equal(toMs(new Date(5)), 5);
    assert.ok(Number.isNaN(toMs('nope')));
    assert.equal(daysBetween('2026-01-01', '2026-01-31'), 30);
    assert.equal(daysBetween('2026-01-31', '2026-01-01'), -30);
    assert.equal(daysBetween('2026-03-07', '2026-03-09'), 2);   // across the spring change: still whole days
  });

  test('months and parts', () => {
    assert.equal(monthOf('2026-09-30'), '2026-09');
    assert.equal(monthNumberOf('2026-09-30'), 9);
    assert.equal(monthNumberOf('2026-13-01'), null);
    assert.equal(monthNumberOf(null), null);
    assert.equal(ymFromParts(2026, 3), '2026-03');
    assert.equal(ymdFromParts(2026, 2, 31), '2026-02-28');   // a 31st schedule lands on the month's last day
    assert.equal(ymdFromParts(2024, 2, 31), '2024-02-29');
    assert.equal(ymdFromParts(2026, 12, 5), '2026-12-05');
  });
});
