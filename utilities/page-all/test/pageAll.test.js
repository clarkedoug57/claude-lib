/**
 * page-all — proven against a fake builder that behaves like PostgREST: it answers
 * .range() with that slice of a table and records every call, so the test sees the
 * exact pages asked for, the ordering applied, and the stop on a short page.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { pageAll } from '../src/index.js';

/** A table of n rows and a builder factory over it; `calls` records each range and order. */
function fakeTable(n, { failAt = null } = {}) {
  const rows = Array.from({ length: n }, (_, i) => ({ id: i + 1 }));
  const calls = [];
  const build = () => {
    const state = { order: null };
    const q = {
      order(col, opts) { state.order = { col, ...opts }; return q; },
      range(from, to) {
        calls.push({ from, to, order: state.order });
        if (failAt != null && from >= failAt) return Promise.resolve({ data: null, error: { message: 'canceling statement due to statement timeout' } });
        return Promise.resolve({ data: rows.slice(from, to + 1), error: null });
      },
    };
    return q;
  };
  return { rows, calls, build };
}

describe('pageAll', () => {
  test('reads every page until a short one, with the order applied to each fresh builder', async () => {
    const t = fakeTable(2500);
    const out = await pageAll(t.build, { orderBy: 'id' });
    assert.equal(out.length, 2500);
    assert.deepEqual(out[2499], { id: 2500 });
    assert.deepEqual(t.calls.map((c) => [c.from, c.to]), [[0, 999], [1000, 1999], [2000, 2999]]);
    assert.ok(t.calls.every((c) => c.order?.col === 'id' && c.order.ascending === true));
  });

  test('an exact multiple of the page size reads one extra, empty page and stops', async () => {
    const t = fakeTable(2000);
    assert.equal((await pageAll(t.build)).length, 2000);
    assert.equal(t.calls.length, 3);
  });

  test('an empty table is one page and an empty array; pageSize is honoured', async () => {
    const t = fakeTable(0);
    assert.deepEqual(await pageAll(t.build, { pageSize: 50 }), []);
    assert.deepEqual(t.calls.map((c) => [c.from, c.to]), [[0, 49]]);
    const u = fakeTable(120);
    assert.equal((await pageAll(u.build, { pageSize: 50 })).length, 120);
    assert.deepEqual(u.calls.map((c) => [c.from, c.to]), [[0, 49], [50, 99], [100, 149]]);
  });

  test('a failed page throws the database\'s message — never an empty result', async () => {
    const t = fakeTable(3000, { failAt: 1000 });
    await assert.rejects(pageAll(t.build), /statement timeout/);
  });

  test('a non-function builder or a bad page size is refused before any query', async () => {
    await assert.rejects(pageAll(null), TypeError);
    await assert.rejects(pageAll(() => ({}), { pageSize: 0 }), RangeError);
    await assert.rejects(pageAll(() => ({}), { pageSize: 2.5 }), RangeError);
  });
});
