/**
 * described-layout.js — v0.8.0 (PCC R-1116, S391): a statement layout kept as DATA.
 *
 * Doug (PCC S390): "you will read any statement input ... ask which bank / financial institution it
 * comes from and learn how to process it, record the format within the app engine so you have it for
 * any other statement from that same institution." The eleven parsers beside this file are code, one
 * per layout, written by hand. A DESCRIPTION is the same knowledge as a plain JSON value — where the
 * period, the account number and the transaction table are, which rows open and close it, how a line's
 * sign is known — that an app can store and this one reader follows. It is written once (by the layout
 * agent's describe step, agents/statement-layout/describe.js) and proven against a reading that already
 * balanced to the cent before any app keeps it.
 *
 * THE CONTRACT IS THE PARSERS' CONTRACT
 *   parseWithDescription(pages, description) → Statement, or a ParseError. It goes through finish(), so
 *   a Statement that comes back has validated and reconciled to the cent; an unplaceable dated amount
 *   row is a refusal (ignoredRows). A description never makes a reader guess — it only names what a
 *   hand-written parser would have hard-coded.
 *
 * SIGNS — three ways a layout tells them
 *   'balance'  every line (or run of lines) prints the balance after it: the sign is the one that makes
 *              the balance change (deposit-ledger.js, the rule the five deposit layouts use)
 *   'printed'  each line prints its own sign (a trailing minus, CR, a leading minus)
 *   'lowers'   one column of magnitudes; the lines whose description matches a `lowers` pattern lower
 *              the printed balance, every other line raises it
 *   `negate` turns every line around, for a page that prints the opposite sense of its own balance.
 *   Whatever the mode, the reconcile gate in finish() is the proof — a wrong description does not
 *   balance and is refused.
 *
 * WHAT A DESCRIPTION MAY NOT HOLD (descriptionLeaks): an app shares one description with every person
 * who banks there, so it carries no account number, no holder's name, no security the person holds and
 * no run of four or more digits (a year, a number) — only the words of the page's furniture.
 *
 * INVESTMENTS (v0.9.0, PCC R-1206): documentType 'investment' adds the holdings table and what each
 * activity line did — described-investment.js, which reads it and says what it holds.
 */

import {
  ParseError, cells, collapse, parseMoney, walk, findRow, rowKey, ignoredRows, finish, lineItem, round2,
  isoDate, moneyTokens,
} from './common.js';
import { readDepositLedger } from './deposit-ledger.js';
import { compilePattern, hasGroup, monthOf, yearOf, dateReader } from './description-patterns.js';
import { readInvestment, investmentErrors, investmentStrings } from './described-investment.js';

export { compilePattern, nestedRepeat, MAX_PATTERN_CHARS } from './description-patterns.js';

export const DESCRIPTION_VERSION = 1;
export const SIGN_MODES = Object.freeze(['balance', 'printed', 'lowers']);
export const INVESTMENT = 'investment';
export const DESCRIBED_DOCUMENT_TYPES = Object.freeze(['chequing', 'credit-card', 'line-of-credit', INVESTMENT]);
export const WRAP_MODES = Object.freeze(['after', 'before']);

const isStr = (v) => typeof v === 'string';
const isStrArr = (v) => Array.isArray(v) && v.every(isStr);

/**
 * Is this value a description this reader can follow? Every problem is listed, never the first only,
 * because the list goes back to the model as its correction.
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateDescription(d) {
  const errors = [];
  const pattern = (src, where, { nullable = false } = {}) => {
    if (src === null && nullable) return;
    try { compilePattern(src, where); } catch (e) { errors.push(e.message.replace(/^description: /, '')); }
  };
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { ok: false, errors: ['the description is not an object'] };
  if (d.version !== DESCRIPTION_VERSION) errors.push(`version must be ${DESCRIPTION_VERSION}`);
  if (!isStr(d.issuer) || d.issuer.trim().length < 2 || d.issuer.length > 60) errors.push('issuer must be the institution\'s name (2 to 60 characters)');
  if (!DESCRIBED_DOCUMENT_TYPES.includes(d.documentType)) errors.push(`documentType must be one of ${DESCRIBED_DOCUMENT_TYPES.join(', ')}`);

  if (!isStrArr(d.must) || d.must.length < 2 || d.must.length > 6) errors.push('must holds 2 to 6 phrases');
  else d.must.forEach((p, i) => { if (p.trim().length < 6 || p.length > 80) errors.push(`must[${i}] must be 6 to 80 characters`); });

  if (!d.period || !isStr(d.period.pattern)) errors.push('period.pattern is required');
  else {
    pattern(d.period.pattern, 'period.pattern');
    for (const g of d.documentType === INVESTMENT ? ['ed', 'ey'] : ['sm', 'sd', 'em', 'ed', 'ey']) if (!hasGroup(d.period.pattern, g)) errors.push(`period.pattern must capture (?<${g}>…)`);
  }

  const an = d.accountNumber || {};
  const byPattern = isStr(an.pattern);
  const byLabel = isStr(an.afterLabel);
  if (byPattern === byLabel) errors.push('accountNumber gives exactly one of pattern or afterLabel');
  if (byPattern) {
    pattern(an.pattern, 'accountNumber.pattern');
    if (!/\((?!\?)/.test(an.pattern) && !/\(\?<[a-z]/i.test(an.pattern)) errors.push('accountNumber.pattern must capture the number in its first group');
  }
  if (byLabel) pattern(an.afterLabel, 'accountNumber.afterLabel');

  const t = d.table || {};
  pattern(t.header, 'table.header');
  if (!isStrArr(t.end) || t.end.length > 16) errors.push('table.end holds at most 16 patterns');
  else t.end.forEach((p, i) => pattern(p, `table.end[${i}]`));
  pattern(t.stopAt ?? null, 'table.stopAt', { nullable: true });
  if (!isStrArr(t.noise) || t.noise.length > 12) errors.push('table.noise holds at most 12 patterns');
  else t.noise.forEach((p, i) => pattern(p, `table.noise[${i}]`));

  if (!d.dates || !isStr(d.dates.pattern)) errors.push('dates.pattern is required');
  else {
    pattern(d.dates.pattern, 'dates.pattern');
    for (const g of ['m', 'd']) if (!hasGroup(d.dates.pattern, g)) errors.push(`dates.pattern must capture (?<${g}>…)`);
  }

  if (!SIGN_MODES.includes(d.signs)) errors.push(`signs must be one of ${SIGN_MODES.join(', ')}`);
  if (!isStrArr(d.lowers) || d.lowers.length > 12) errors.push('lowers holds at most 12 patterns');
  else {
    d.lowers.forEach((p, i) => pattern(p, `lowers[${i}]`));
    if (d.signs === 'lowers' && d.lowers.length === 0) errors.push('signs "lowers" needs at least one lowers pattern');
  }
  if (typeof d.negate !== 'boolean') errors.push('negate is true or false');
  if (d.signs === 'balance' && d.negate) errors.push('signs "balance" takes its signs from the balance; negate must be false');

  pattern(d.opening, 'opening');
  pattern(d.closing, 'closing');
  pattern(d.forward ?? null, 'forward', { nullable: true });
  if (!WRAP_MODES.includes(d.wrap)) errors.push(`wrap must be one of ${WRAP_MODES.join(', ')}`);
  if (typeof d.closingFromLastBalance !== 'boolean') errors.push('closingFromLastBalance is true or false');
  if (d.closingFromLastBalance && d.signs !== 'balance') errors.push('closingFromLastBalance needs signs "balance"');

  if (!Array.isArray(d.ignore) || d.ignore.length > 20) errors.push('ignore holds at most 20 entries');
  else d.ignore.forEach((r, i) => {
    if (!r || !isStr(r.reason) || r.reason.trim().length < 3 || r.reason.length > 160) errors.push(`ignore[${i}].reason must be 3 to 160 characters`);
    pattern(r?.pattern, `ignore[${i}].pattern`);
  });
  if (d.documentType === INVESTMENT) errors.push(...investmentErrors(d));
  else if (d.investment != null) errors.push('only an investment layout carries an investment object');
  return { ok: errors.length === 0, errors };
}

/** Every string a description carries, with where it is — for the leak check. */
function strings(d) {
  const out = [];
  const add = (v, where) => { if (isStr(v)) out.push({ where, text: v }); };
  (d.must || []).forEach((p, i) => add(p, `must[${i}]`));
  add(d.period?.pattern, 'period.pattern');
  add(d.accountNumber?.pattern, 'accountNumber.pattern');
  add(d.accountNumber?.afterLabel, 'accountNumber.afterLabel');
  add(d.table?.header, 'table.header');
  (d.table?.end || []).forEach((p, i) => add(p, `table.end[${i}]`));
  add(d.table?.stopAt, 'table.stopAt');
  (d.table?.noise || []).forEach((p, i) => add(p, `table.noise[${i}]`));
  add(d.dates?.pattern, 'dates.pattern');
  (d.lowers || []).forEach((p, i) => add(p, `lowers[${i}]`));
  add(d.opening, 'opening'); add(d.closing, 'closing'); add(d.forward, 'forward');
  (d.ignore || []).forEach((r, i) => { add(r?.pattern, `ignore[${i}].pattern`); add(r?.reason, `ignore[${i}].reason`); });
  if (d.investment) out.push(...investmentStrings(d.investment));
  return out;
}

/**
 * What in a description belongs to one person rather than to the bank's page: a run of four or more
 * digits (an account number, a year, an amount), or any holder's name or account number the reading
 * found. A pattern's escapes (\d{4}) are not digits. Empty means it may be shared. v0.9.0: nor may it
 * name what the person holds (a holding's name of 8+ letters, or its ticker of 3+ as a capitalised word;
 * a page heading is not read as a ticker — "Book COST").
 * @returns {string[]}
 */
export function descriptionLeaks(d, statement = null) {
  const leaks = [];
  const personal = [];
  const heldNames = []; const heldSymbols = [];
  for (const s of statement?.sections || []) {
    for (const p of [...(s.positions?.closing || []), ...(s.positions?.activity || [])]) {
      if (isStr(p.name) && p.name.replace(/[^a-z]/gi, '').length >= 8) heldNames.push(collapse(p.name).toLowerCase());
      if (isStr(p.symbol) && /^[A-Za-z0-9.]{3,}$/.test(p.symbol)) heldSymbols.push(new RegExp(`(?<![A-Za-z0-9])${p.symbol.replace(/\./g, '\\.')}(?![A-Za-z0-9])`));
    }
    for (const h of s.identity?.holders || []) if (isStr(h) && h.trim().length >= 3) personal.push(h.trim().toLowerCase());
    const acct = String(s.identity?.accountNumber || '').replace(/\D/g, '');
    if (acct.length >= 4) personal.push(acct.slice(-4));
  }
  for (const { where, text } of strings(d)) {
    const literal = text.replace(/\\[dDwWsSbB]\{\d+(,\d*)?\}|\\[dDwWsSbB]|\{\d+(,\d*)?\}/g, ' ');
    if (/\d{4,}/.test(literal)) leaks.push(`${where} carries a run of four or more digits`);
    const low = text.toLowerCase();
    for (const p of personal) if (low.includes(p)) { leaks.push(`${where} carries the holder's name or account number`); break; }
    if (heldNames.some((p) => low.includes(p)) || (!/header|must/.test(where) && heldSymbols.some((re) => re.test(literal)))) leaks.push(`${where} names a security this person holds`);
  }
  return leaks;
}

/**
 * A `must` phrase as the pattern detection runs: the words in order, any run of whitespace between
 * them (the extractor puts two or more spaces between cells), case ignored.
 */
export function mustMatcher(phrase) {
  const words = collapse(phrase).split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(words.join('\\s+'), 'i');
}

/** The detect-registry fingerprint for a stored description (statement-detect's shape). */
export function describedFingerprint(id, d) {
  return { id, version: `described v${d.version}`, label: `${d.issuer} ${d.documentType} (learned)`, must: d.must.map(mustMatcher), mustNot: [] };
}

/**
 * The statement period. v0.9.0: brokers print less than two dates — "December 1 to 31, 2026" names its month
 * once, and some print only the last day ("as of October 31, 2026"), whose month is then the period.
 */
function readPeriod(pages, d, layout) {
  const re = compilePattern(d.period.pattern, 'period.pattern');
  const row = findRow(pages, re);
  if (!row) throw new ParseError(`${layout}: the statement period was not found`);
  const g = row.match.groups || {};
  const em = monthOf(g.em ?? g.sm); const sm = monthOf(g.sm ?? g.em);
  const ey = yearOf(g.ey);
  const sd = Number(g.sd ?? 1); const ed = Number(g.ed);
  if (!sm || !em || !ey || !(sd >= 1 && sd <= 31) || !(ed >= 1 && ed <= 31)) throw new ParseError(`${layout}: statement period "${collapse(row.row)}" is not two dates`);
  const sy = yearOf(g.sy) ?? (sm > em ? ey - 1 : ey);
  return { start: isoDate(sy, sm, sd), end: isoDate(ey, em, ed) };
}

function readAccountNumber(pages, d, layout) {
  const an = d.accountNumber;
  if (isStr(an.pattern)) {
    const row = findRow(pages, compilePattern(an.pattern, 'accountNumber.pattern'));
    const v = row ? collapse(row.match[1] ?? Object.values(row.match.groups || {})[0] ?? '') : '';
    if (!v) throw new ParseError(`${layout}: the account number was not found`);
    return v;
  }
  const label = findRow(pages, compilePattern(an.afterLabel, 'accountNumber.afterLabel'));
  const v = label ? collapse((pages[label.page - 1] || [])[label.index + 1] || '') : '';
  if (!v) throw new ParseError(`${layout}: no account number after its label`);
  return v;
}

/**
 * 'printed' and 'lowers': a table whose lines each print one figure (and perhaps the balance after
 * them). The table is entered at its header row and left at an end row or a page break, as in
 * deposit-ledger.js.
 */
/**
 * v0.8.2 (PCC R-1135): a balance line wherever it is printed — a card prints its previous balance in a summary
 * box, before the table, after it, or on the last page (PC Financial's December 2026 print: page 4, after the
 * transactions; the agent's description of it failed "a transaction row before the opening balance"). The
 * label is the text before the line's FIRST figure (a summary box prints more cells after it). First match.
 * @returns {{ key: string, value: number, page: number, index: number } | null}
 */
export function findBalanceLine(pages, re, dateOf = null) {
  for (const r of walk(pages)) {
    const text = collapse(r.row);
    const first = moneyTokens(text)[0];
    if (!first) continue;
    let label = collapse(text.slice(0, first.index));
    const dated = dateOf ? dateOf(label) : null;   // a balance line may carry its date ("Oct 16  Previous balance")
    if (dated) label = collapse(dated.rest);
    if (re.test(label)) return { key: rowKey(r.page, r.index), value: first.value, page: r.page, index: r.index };
  }
  return null;
}

function readSignedTable(pages, spec) {
  const { layout } = spec;
  const consumed = new Set();
  const entries = [];
  let pending = []; let pendingDate = null; let currentDate = null;
  // v0.8.2: the opening and the closing are found first, wherever they are printed, so the order of the page
  // never refuses a statement that balances; a second line under the same label must say the same figure.
  const openLine = findBalanceLine(pages, spec.opening, spec.dateOf);
  const closeLine = findBalanceLine(pages, spec.closing, spec.dateOf);
  if (openLine) consumed.add(openLine.key);
  if (closeLine) consumed.add(closeLine.key);
  let opening = openLine ? openLine.value : null;
  let closing = closeLine ? closeLine.value : null;
  let running = opening;
  let stopped = false; let lastPage = 0; let inTable = false;

  for (const r of walk(pages)) {
    if (r.page !== lastPage) { inTable = false; lastPage = r.page; }
    const text = collapse(r.row);
    if (stopped) continue;
    if (!inTable) { if (spec.isHeader(text)) inTable = true; continue; }
    if (spec.stopAt && spec.stopAt(text)) { stopped = true; continue; }
    if (spec.isTableEnd(text)) { inTable = false; continue; }
    if (spec.isHeader(text) || text === '' || spec.noise(text)) continue;

    const parts = cells(r.row);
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
        const last = entries[entries.length - 1];
        if (!last) throw new ParseError(`${layout}: ${where}: a description line with no transaction above it: "${r.row.trim()}"`, r);
        last.description = collapse(`${last.description} ${head}`);
      } else {
        if (dated) { pendingDate = dated.iso; pending = []; }
        if (head) pending.push(head);
      }
      continue;
    }
    if (dated) currentDate = dated.iso;
    const last = money[money.length - 1];

    if (spec.opening.test(head)) {
      if (opening === null) { opening = last; running = last; }
      else if (Math.abs(last - opening) > 0.005) throw new ParseError(`${layout}: ${where}: a second opening balance, ${last}, unlike the first, ${opening}`, r);
      consumed.add(rowKey(r.page, r.index));
      continue;
    }
    if (spec.forward && spec.forward.test(head)) continue;   // left for ignoredRows, classified as carried forward
    if (spec.closing.test(head)) {
      if (closing === null) closing = last;
      else if (Math.abs(last - closing) > 0.005) throw new ParseError(`${layout}: ${where}: a second closing balance, ${last}, unlike the first, ${closing}`, r);
      consumed.add(rowKey(r.page, r.index));
      stopped = true;
      continue;
    }
    if (opening === null) throw new ParseError(`${layout}: the opening balance was not found anywhere in the document (first transaction at ${where})`, r);
    if (money.length > 2) throw new ParseError(`${layout}: ${where}: ${money.length} figures on one transaction row: "${r.row.trim()}"`, r);

    const description = spec.wrap === 'before' ? collapse([...pending, head].join(' ')) : head;
    const date = spec.wrap === 'before' && pendingDate && !dated ? pendingDate : currentDate;
    if (spec.wrap === 'before' && pendingDate && !dated) currentDate = pendingDate;
    pending = []; pendingDate = null;
    if (!description) throw new ParseError(`${layout}: ${where}: a figure with no description: "${r.row.trim()}"`, r);
    if (!date) throw new ParseError(`${layout}: ${where}: a transaction with no date before it: "${r.row.trim()}"`, r);

    let amount = spec.signs === 'printed' ? money[0] : (spec.lowers.some((re) => re.test(description)) ? -Math.abs(money[0]) : Math.abs(money[0]));
    if (spec.negate) amount = -amount;
    running = round2(running + amount);
    let runningBalance = null;
    if (money.length === 2) {
      if (Math.abs(money[1] - running) > 0.005) throw new ParseError(`${layout}: ${where}: the printed balance ${money[1]} is not the running balance ${running}`, r);
      runningBalance = money[1];
    }
    consumed.add(rowKey(r.page, r.index));
    entries.push({ date, description, amount: round2(amount), runningBalance, page: r.page });
  }
  if (opening === null) throw new ParseError(`${layout}: the opening balance was not found`);
  if (closing === null) throw new ParseError(`${layout}: the closing balance was not found`);
  const items = entries.map((e, sequence) => lineItem({ ...e, sequence }));
  return { items, opening: round2(opening), closing: round2(closing), consumed };
}

/**
 * Read one document with a stored description. Same contract as every parser: a balanced Statement or
 * a ParseError naming the page and row.
 * @param {string[][]} pages
 * @param {object} d  a description (validateDescription)
 * @param {{ layout?: string }} [opts]  the id messages carry
 */
export function parseWithDescription(pages, d, { layout = 'described-layout' } = {}) {
  const v = validateDescription(d);
  if (!v.ok) throw new ParseError(`${layout}: the description is not one this reader can follow: ${v.errors.join('; ')}`, { errors: v.errors });
  const period = readPeriod(pages, d, layout);
  const reasons = d.ignore.map((r, i) => ({ re: compilePattern(r.pattern, `ignore[${i}].pattern`), reason: r.reason.trim() }));
  const reasonFor = (t) => reasons.find((k) => k.re.test(t))?.reason ?? null;
  if (d.documentType === INVESTMENT) {
    const { sections, consumed } = readInvestment(pages, d, { layout, period });
    const classify = (t) => reasonFor(t) ?? 'Outside the holdings and activity tables; the cash and the holdings both prove without it';
    return finish({
      layout, issuer: d.issuer.trim(), documentType: d.documentType, currency: sections[0].positions.currency, period,
      sections, ignored: ignoredRows(pages, { consumed, classify, layout }),
    });
  }
  const accountNumber = readAccountNumber(pages, d, layout);
  const header = compilePattern(d.table.header, 'table.header');
  const ends = d.table.end.map((p, i) => compilePattern(p, `table.end[${i}]`));
  const noise = d.table.noise.map((p, i) => compilePattern(p, `table.noise[${i}]`));
  const stopAt = d.table.stopAt ? compilePattern(d.table.stopAt, 'table.stopAt') : null;
  const forward = d.forward ? compilePattern(d.forward, 'forward') : null;
  const spec = {
    layout,
    isHeader: (t) => header.test(t),
    isTableEnd: (t) => ends.some((re) => re.test(t)),
    stopAt: stopAt ? (t) => stopAt.test(t) : null,
    noise: (t) => noise.some((re) => re.test(t)),
    dateOf: dateReader(d, period),
    opening: compilePattern(d.opening, 'opening'),
    closing: compilePattern(d.closing, 'closing'),
    forward,
    wrap: d.wrap,
    closingFromLastBalance: d.closingFromLastBalance,
    signs: d.signs,
    lowers: d.lowers.map((p, i) => compilePattern(p, `lowers[${i}]`)),
    negate: d.negate,
  };
  const ledger = d.signs === 'balance' ? readDepositLedger(pages, spec) : readSignedTable(pages, spec);

  const classify = (t) => {
    if (forward) {
      const dated = spec.dateOf(t);
      const rest = dated ? collapse(dated.rest).replace(/\s*\S+$/, '') : t;
      if (forward.test(rest) || forward.test(t)) return 'Balance carried forward from the previous page; not a transaction';
    }
    return reasonFor(t);
  };
  const ignored = ignoredRows(pages, { consumed: ledger.consumed, classify, layout });
  return finish({
    layout, issuer: d.issuer.trim(), documentType: d.documentType, period,
    sections: [{
      identity: { accountNumber, holders: [], label: null },
      period: { ...period },
      opening: { balance: ledger.opening, printed: true },
      closing: { balance: ledger.closing, printed: true },
      items: ledger.items,
      positions: null,
    }],
    ignored,
  });
}

/**
 * Which sense a Statement's balance is in, as printed: a deposit account is cash (money in raises it);
 * a card or line of credit whose printed balance is positive is the amount owed, negative is cash. A
 * zero close is read from the opening; both zero is the type's usual sense (owed).
 * @returns {'cash'|'owed'}
 */
export function printedConvention(statement) {
  if (statement.documentType === 'chequing' || statement.documentType === INVESTMENT) return 'cash';
  const s = statement.sections?.[0];
  const close = Number(s?.closing?.balance) || 0;
  const open = Number(s?.opening?.balance) || 0;
  const v = close !== 0 ? close : open;
  return v < 0 ? 'cash' : 'owed';
}

/** The same Statement in the other sense (every balance and amount turned around), or itself. */
export function withConvention(statement, from, to) {
  if (from === to) return statement;
  const flip = (n) => (n == null ? n : round2(-n));
  return {
    ...statement,
    sections: statement.sections.map((s) => ({
      ...s,
      opening: { ...s.opening, balance: flip(s.opening.balance) },
      closing: { ...s.closing, balance: flip(s.closing.balance) },
      items: s.items.map((it) => ({ ...it, amount: flip(it.amount), runningBalance: flip(it.runningBalance) })),
    })),
  };
}
