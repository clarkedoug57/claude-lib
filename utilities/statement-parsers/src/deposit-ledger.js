/**
 * deposit-ledger.js — v0.7.0: the ONE reader for a bank account's transaction
 * table that prints a running balance (R-1081 stage 4, PCC S388). Five layouts
 * use it — CIBC, RBC, Scotiabank, Desjardins and Laurentian — each supplying
 * only what its page owns: where the table starts and ends, its noise, its date
 * form, and which rows are the opening, a carried-forward and the closing.
 *
 *   Date  Description  Withdrawals ($)  Deposits ($)  Balance ($)
 *   Dec 1  Opening balance  $3,102.28
 *   Dec 1  RETAIL PURCHASE  8.77  3,093.51
 *   TIM HORTONS #21                         ← a wrapped description line
 *
 * THE SIGN RULE
 *   The extractor cannot tell the withdrawal column from the deposit column —
 *   both are "a figure before the balance". The balance can: a line's sign is
 *   the sign that makes the balance change. When a layout prints the balance
 *   after several lines (RBC, a day at a time), the signs are the ONE
 *   assignment that makes the group's change (common.signsForDelta); none or
 *   several is a refusal. Lines after the last printed balance are proven
 *   against the closing balance the same way.
 *
 * WRAPPED DESCRIPTIONS
 *   'after'  a line with no figure belongs to the line ABOVE (CIBC, Scotiabank)
 *   'before' it belongs to the next line that carries a figure (RBC, Desjardins);
 *            a dated line with no figure sets the date of the line it opens
 *
 * The table is re-entered on every page at its header row; a page break always
 * leaves it, so a page's letterhead never becomes part of a description.
 */

import { ParseError, cells, collapse, parseMoney, walk, rowKey, round2, signsForDelta } from './common.js';

/**
 * @param {string[][]} pages
 * @param {object} spec
 *   layout            the parser id, for every message
 *   isHeader(t)       the table's column-header row (collapsed text)
 *   isTableEnd(t)     a row that leaves the table until the next header (page footer)
 *   stopAt?(t)        a row after which nothing more is this account's table
 *   noise?(t)         a row inside the table that is print furniture
 *   strip?(row)       the raw row with print furniture removed (before cells are split)
 *   dateOf(head)      { iso, rest } for a row that opens with a date, else null
 *   opening, forward?, closing   RegExps over the row's description
 *   wrap              'after' | 'before'
 *   closingFromLastBalance?  true when the layout prints no closing row (the last running balance is the closing)
 * @returns {{ items: object[], opening: number, closing: number, consumed: Set<string>, afterStop: Set<string> }}
 */
export function readDepositLedger(pages, spec) {
  const { layout } = spec;
  const consumed = new Set();
  const afterStop = new Set();
  const entries = [];
  let group = [];
  let pending = [];
  let pendingDate = null;
  let currentDate = null;
  let opening = null;
  let closing = null;
  let previous = null;
  let stopped = false;

  const flush = (balance, where) => {
    if (previous === null) throw new ParseError(`${layout}: ${where}: a balance before the opening balance`);
    if (group.length === 0) {
      if (Math.abs(balance - previous) > 0.005) throw new ParseError(`${layout}: ${where}: the balance moves from ${previous} to ${balance} with no line between`);
      return;
    }
    const signed = signsForDelta(group.map((g) => g.magnitude), round2(balance - previous), { layout, where });
    group.forEach((g, i) => {
      g.amount = signed[i];
      g.runningBalance = i === group.length - 1 ? balance : null;
    });
    previous = balance;
    group = [];
  };

  let lastPage = 0;
  let inTable = false;
  for (const r of walk(pages)) {
    if (r.page !== lastPage) { inTable = false; lastPage = r.page; }
    const raw = spec.strip ? spec.strip(r.row) : r.row;
    const text = collapse(raw);
    if (stopped) { afterStop.add(rowKey(r.page, r.index)); continue; }
    if (!inTable) {
      if (spec.isHeader(text)) inTable = true;
      continue;
    }
    if (spec.stopAt && spec.stopAt(text)) { stopped = true; inTable = false; afterStop.add(rowKey(r.page, r.index)); continue; }
    if (spec.isTableEnd(text)) { inTable = false; continue; }
    if (spec.isHeader(text) || text === '' || (spec.noise && spec.noise(text))) continue;

    const parts = cells(raw);
    const money = [];
    while (parts.length > 0 && money.length < 3) {
      const v = parseMoney(parts[parts.length - 1]);
      if (v === null) break;
      money.unshift(v);
      parts.pop();
    }
    let head = collapse(parts.join(' '));
    const dated = spec.dateOf(head);
    if (dated) head = collapse(dated.rest);
    const where = `page ${r.page} row ${r.index}`;

    if (money.length === 0) {
      if (head === '' && !dated) continue;
      if (spec.wrap === 'after') {
        if (dated) throw new ParseError(`${layout}: ${where}: a dated line with no figure: "${r.row.trim()}"`, r);
        const last = group[group.length - 1] || entries[entries.length - 1];
        // Review (S388): a wrapped line with no line above it is a layout this reader does not know — refused,
        // never dropped, so a revision that moves a description line is seen.
        if (!last && head) throw new ParseError(`${layout}: ${where}: a description line with no transaction above it: "${r.row.trim()}"`, r);
        if (last && head) last.description = collapse(`${last.description} ${head}`);
      } else {
        if (dated) { pendingDate = dated.iso; pending = []; }
        if (head) pending.push(head);
      }
      continue;
    }

    consumed.add(rowKey(r.page, r.index));
    if (dated) currentDate = dated.iso;
    const balanceFigure = money[money.length - 1];

    if (spec.opening.test(head)) {
      if (opening !== null) throw new ParseError(`${layout}: ${where}: a second opening balance`, r);
      if (money.length !== 1) throw new ParseError(`${layout}: ${where}: the opening balance row carries ${money.length} figures`, r);
      opening = balanceFigure;
      previous = balanceFigure;
      continue;
    }
    if (spec.forward && spec.forward.test(head)) {
      if (group.length > 0) throw new ParseError(`${layout}: ${where}: a balance carried forward while ${group.length} line(s) wait for a balance`, r);
      if (previous === null || Math.abs(balanceFigure - previous) > 0.005) throw new ParseError(`${layout}: ${where}: balance carried forward ${balanceFigure} ≠ the running balance ${previous}`, r);
      // Checked here, then LISTED as ignored by the layout (its classify names it): the figure is
      // the previous page's balance, which no item on this page carries.
      consumed.delete(rowKey(r.page, r.index));
      continue;
    }
    if (spec.closing.test(head)) {
      if (closing !== null) throw new ParseError(`${layout}: ${where}: a second closing balance`, r);
      closing = balanceFigure;
      if (group.length > 0) flush(closing, where);
      else if (previous === null || Math.abs(closing - previous) > 0.005) throw new ParseError(`${layout}: printed closing balance ${closing} ≠ the last running balance ${previous}`, { closing, previous });
      stopped = true;
      inTable = false;
      continue;
    }
    if (opening === null) throw new ParseError(`${layout}: ${where}: a transaction row before the opening balance: "${r.row.trim()}"`, r);
    if (money.length > 2) throw new ParseError(`${layout}: ${where}: ${money.length} figures on one transaction row — a column this reader does not know: "${r.row.trim()}"`, r);

    const description = spec.wrap === 'before' ? collapse([...pending, head].join(' ')) : head;
    const date = spec.wrap === 'before' && pendingDate && !dated ? pendingDate : currentDate;
    if (spec.wrap === 'before' && pendingDate && !dated) currentDate = pendingDate;
    pending = [];
    pendingDate = null;
    if (!description) throw new ParseError(`${layout}: ${where}: a figure with no description: "${r.row.trim()}"`, r);
    if (!date) throw new ParseError(`${layout}: ${where}: a transaction with no date before it: "${r.row.trim()}"`, r);
    const entry = { date, description, magnitude: Math.abs(money[0]), amount: null, runningBalance: null, page: r.page };
    group.push(entry);
    entries.push(entry);
    if (money.length === 2) flush(money[1], where);
  }

  if (opening === null) throw new ParseError(`${layout}: the opening balance was not found`);
  if (closing === null) {
    if (!spec.closingFromLastBalance) throw new ParseError(`${layout}: the closing balance was not found`);
    if (group.length > 0) throw new ParseError(`${layout}: ${group.length} line(s) after the last printed balance, and no closing balance to prove them against`);
    closing = previous;
  }
  if (Math.abs(closing - previous) > 0.005) throw new ParseError(`${layout}: closing balance ${closing} ≠ the last running balance ${previous}`);

  const items = entries.map((e, sequence) => ({
    date: e.date, effectiveDate: null, description: e.description, amount: round2(e.amount),
    runningBalance: e.runningBalance == null ? null : round2(e.runningBalance), page: e.page, sequence, category: null,
  }));
  return { items, opening: round2(opening), closing: round2(closing), consumed, afterStop };
}

/**
 * The period of a layout that prints the start without its year ("For Dec 1 to
 * Dec 31, 2017", "From May 1 to May 31, 2024"): the start takes the end's year,
 * or the year before when its month is later than the end's.
 */
export function periodWithEndYear({ startMonth, startDay, startYear = null, endMonth, endDay, endYear }) {
  const pad = (n) => String(n).padStart(2, '0');
  const ey = Number(endYear);
  const sy = startYear != null ? Number(startYear) : (startMonth > endMonth ? ey - 1 : ey);
  return { start: `${sy}-${pad(startMonth)}-${pad(startDay)}`, end: `${ey}-${pad(endMonth)}-${pad(endDay)}` };
}
