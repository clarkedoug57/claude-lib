/**
 * described-investment.js — v0.9.0 (PCC R-1206): the investment half of a described layout. Doug (PCC):
 * a statement from any broker, not TD's alone.
 *
 * A description of documentType 'investment' carries everything a cash description does — its `table`,
 * `dates`, `opening` and `closing` are the ACTIVITY table's — and one more object, `investment`:
 *
 *   currencies   [{ code, heading }]  the currency a part of the document is in: a row matching `heading`
 *                starts that currency; heading null is the currency until one does
 *   holdings     the holdings table
 *     header, end[], noise[]   as the activity table's: where it starts, where it stops, its other rows
 *                              (group headings, subtotals)
 *     columns    what the figures at the end of a holding's row are, left to right (HOLDING_COLUMNS)
 *     wrap       where the rest of a long name is printed: 'after' its figures, 'before' them, 'around'
 *     prefix     words to drop from the start of a row (an account-type column), or null
 *     symbol     the ticker or code inside the name, captured (?<symbol>…), or null: names only
 *     cash       the table's cash row, or null
 *     total      the row that totals the table, or null; totalColumns: its figures, left to right
 *   columns      what the figures at the end of an activity row are, left to right (ACTIVITY_COLUMNS)
 *   kinds        [{ kind, pattern }]  the words that say what a line was (statement-model ACTIVITY_KINDS)
 *   symbol       the ticker or code inside an activity line, or null
 *
 * THE DOCUMENT'S SECTIONS. An account is every row from one match of `accountNumber` to the next with a
 * different number; a currency is every row from its heading on. Account × currency is one section: its
 * own cash, its own holdings, its own lines. One that holds nothing and did nothing is left out.
 *
 * THE PROOF is the parsers' own (finish): each section's cash balances to the cent, and its holdings pass
 * statement-core's checkHoldings to the share. A row inside a table that cannot be placed is a refusal; a
 * dated amount outside both tables is listed as ignored, because the two proofs hold without it.
 */

import { ParseError, cells, collapse, walk, rowKey, round2, lineItem } from './common.js';
import { compilePattern, hasGroup, dateReader } from './description-patterns.js';
import { ACTIVITY_KINDS } from '../../statement-model/src/index.js';
import { matchSecurity, valueOf } from '../../statement-core/src/index.js';

export const HOLDING_COLUMNS = Object.freeze(['quantity', 'price', 'averageCost', 'bookCost', 'marketValue', 'skip']);
export const TOTAL_COLUMNS = Object.freeze(['bookCost', 'marketValue', 'skip']);
export const ACTIVITY_COLUMNS = Object.freeze(['quantity', 'price', 'amount', 'balance', 'skip']);
export const HOLDING_WRAP_MODES = Object.freeze(['after', 'before', 'around']);

/** Which way shares go for each kind that moves them; every other kind moves none, whatever it prints. */
const MOVES = Object.freeze({ buy: 1, reinvest: 1, 'transfer-in': 1, split: 1, sell: -1, 'transfer-out': -1 });
/** Kinds that may move shares with no cash at all. */
const CASHLESS = new Set(['reinvest', 'transfer-in', 'transfer-out', 'split']);
/** Kinds about a security; the rest are about the account. */
const OF_A_SECURITY = new Set([...Object.keys(MOVES), 'dividend', 'interest', 'tax']);

/** Words no statement prints: a `kinds` pattern that matches them matches anything. */
const NO_BROKERS_WORDS = 'Qzxv JKWQ vbnq';

const isStr = (v) => typeof v === 'string';
const isStrArr = (v) => Array.isArray(v) && v.every(isStr);

/**
 * One printed figure, any number of decimals: 1,250.7094 / $5,050.00 / (17,500.00) / 12.50- / −3.
 * @returns {number|null|undefined}  null for a printed nil ("-", "N/A"); undefined when it is not a figure
 */
export function parseFigure(token) {
  const t = String(token ?? '').trim().replace(/\*+$/, '');
  if (/^(?:[-–—]+|n\/?a|nil)$/i.test(t)) return null;
  const m = /^(\()?\s?([-−])?\s?(?:US|CA|C)?\$?\s?([-−])?(\d{1,3}(?:[, ]\d{3})+|\d+)?(\.\d+)?\s?(-|−|CR)?\s?(\))?$/.exec(t);
  if (!m || (m[4] === undefined && m[5] === undefined) || Boolean(m[1]) !== Boolean(m[7])) return undefined;
  const n = Number(`${(m[4] ?? '0').replace(/[, ]/g, '')}${m[5] ?? ''}`);
  return m[1] || m[2] || m[3] || m[6] ? -n : n;
}
const looksLikeMoney = (token) => /\.\d{2}\)?(?:-|CR)?$/.test(String(token).trim());

/** Every problem with a description's `investment` object, as messages (validateDescription's form). */
export function investmentErrors(d) {
  const errors = [];
  const inv = d.investment;
  if (!inv || typeof inv !== 'object' || Array.isArray(inv)) return ['an investment layout needs its investment object'];
  const pattern = (src, where, { nullable = false, symbol = false } = {}) => {
    if ((src === null || src === undefined) && nullable) return;
    try { compilePattern(src, where); } catch (e) { errors.push(e.message.replace(/^description: /, '')); return; }
    if (symbol && !hasGroup(src, 'symbol')) errors.push(`${where} must capture (?<symbol>…)`);
  };
  const patterns = (list, where, max) => {
    if (!isStrArr(list) || list.length > max) errors.push(`${where} holds at most ${max} patterns`);
    else list.forEach((p, i) => pattern(p, `${where}[${i}]`));
  };
  const columns = (list, allowed, where, needs) => {
    if (!isStrArr(list) || list.length === 0 || list.length > 10 || list.some((c) => !allowed.includes(c))) { errors.push(`${where} lists 1 to 10 of ${allowed.join(', ')}`); return; }
    for (const c of allowed) if (c !== 'skip' && list.filter((x) => x === c).length > 1) errors.push(`${where} names ${c} twice`);
    for (const c of needs) if (!list.includes(c)) errors.push(`${where} must include ${c}`);
  };

  if (!Array.isArray(inv.currencies) || inv.currencies.length === 0 || inv.currencies.length > 6) errors.push('investment.currencies holds 1 to 6 entries');
  else {
    inv.currencies.forEach((c, i) => {
      if (!/^[A-Z]{3}$/.test(c?.code ?? '')) errors.push(`investment.currencies[${i}].code must be an ISO code`);
      pattern(c?.heading, `investment.currencies[${i}].heading`, { nullable: true });
    });
    if (inv.currencies.filter((c) => c && c.heading == null).length > 1) errors.push('investment.currencies: only one entry may have no heading');
  }
  const h = inv.holdings || {};
  pattern(h.header, 'investment.holdings.header');
  patterns(h.end, 'investment.holdings.end', 16);
  patterns(h.noise, 'investment.holdings.noise', 20);
  columns(h.columns, HOLDING_COLUMNS, 'investment.holdings.columns', ['quantity', 'marketValue']);
  if (!HOLDING_WRAP_MODES.includes(h.wrap)) errors.push(`investment.holdings.wrap must be one of ${HOLDING_WRAP_MODES.join(', ')}`);
  pattern(h.prefix, 'investment.holdings.prefix', { nullable: true });
  pattern(h.symbol, 'investment.holdings.symbol', { nullable: true, symbol: true });
  pattern(h.cash, 'investment.holdings.cash', { nullable: true });
  pattern(h.total, 'investment.holdings.total', { nullable: true });
  if (h.total != null) columns(h.totalColumns, TOTAL_COLUMNS, 'investment.holdings.totalColumns', ['marketValue']);
  columns(inv.columns, ACTIVITY_COLUMNS, 'investment.columns', ['amount']);
  if (!Array.isArray(inv.kinds) || inv.kinds.length === 0 || inv.kinds.length > 40) errors.push('investment.kinds holds 1 to 40 entries');
  else inv.kinds.forEach((k, i) => {
    if (!ACTIVITY_KINDS.includes(k?.kind)) errors.push(`investment.kinds[${i}].kind must be one of ${ACTIVITY_KINDS.join(', ')}`);
    const before = errors.length;
    pattern(k?.pattern, `investment.kinds[${i}].pattern`);
    // A pattern that takes any words would hide the line nobody described, which the reader must refuse.
    if (errors.length === before && compilePattern(k.pattern, 'kinds').test(NO_BROKERS_WORDS)) errors.push(`investment.kinds[${i}].pattern matches any words at all — name the words this broker prints; a line of another kind must be refused, not guessed`);
  });
  pattern(inv.symbol, 'investment.symbol', { nullable: true, symbol: true });
  if (d.signs === 'balance') errors.push('an investment layout\'s signs are "printed" or "lowers"');
  return errors;
}

/** Every string the `investment` object carries, with where it is (for descriptionLeaks). */
export function investmentStrings(inv) {
  const out = [];
  const add = (v, where) => { if (isStr(v)) out.push({ where, text: v }); };
  (inv?.currencies || []).forEach((c, i) => add(c?.heading, `investment.currencies[${i}].heading`));
  const h = inv?.holdings || {};
  for (const k of ['header', 'prefix', 'symbol', 'cash', 'total']) add(h[k], `investment.holdings.${k}`);
  for (const k of ['end', 'noise']) (h[k] || []).forEach((p, i) => add(p, `investment.holdings.${k}[${i}]`));
  (inv?.kinds || []).forEach((k, i) => add(k?.pattern, `investment.kinds[${i}].pattern`));
  add(inv?.symbol, 'investment.symbol');
  return out;
}

/** The figures at the end of a row, at most `max` of them: { values, raws, head }. */
function trailingFigures(row, max) {
  const parts = cells(row);
  const values = []; const raws = [];
  while (parts.length > 0 && values.length < max) {
    const v = parseFigure(parts[parts.length - 1]);
    if (v === undefined) break;
    values.unshift(v); raws.unshift(parts.pop());
  }
  return { values, raws, head: collapse(parts.join(' ')) };
}

/** The captured symbol, and the text without it. */
function takeSymbol(text, re) {
  const m = re ? re.exec(text) : null;
  const symbol = m?.groups?.symbol ? collapse(m.groups.symbol).toUpperCase() : '';
  if (!symbol) return { symbol: '', rest: text };
  const rest = collapse(`${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`);
  return { symbol, rest: rest || text };
}

/**
 * Which column each figure of an activity row is, when the row prints fewer than the table has (a blank
 * cell leaves no trace in the extractor's row). The proofs decide whether the choice was right: a figure
 * taken for the wrong column does not balance.
 */
function placeFigures(values, raws, columns, kind) {
  if (values.length === columns.length) return Object.fromEntries(columns.map((c, i) => [c, values[i]]));
  if (values.length === 1) return columns.includes('quantity') && (MOVES[kind] || kind === 'other') && !looksLikeMoney(raws[0]) ? { quantity: values[0] } : { amount: values[0] };
  const blank = !MOVES[kind]
    ? [['quantity', 'price'], ['balance'], ['quantity', 'price', 'balance'], ['price'], ['quantity'], ['price', 'balance']]
    : CASHLESS.has(kind)
      ? [['amount'], ['price', 'amount'], ['amount', 'balance'], ['price'], ['quantity', 'price'], ['balance'], ['price', 'balance'], ['quantity', 'price', 'balance']]
      : [['price'], ['balance'], ['price', 'balance'], ['quantity', 'price'], ['quantity', 'price', 'balance']];
  for (const left of blank) {
    if (!left.every((c) => columns.includes(c)) || columns.length - left.length !== values.length) continue;
    return Object.fromEntries(columns.filter((c) => !left.includes(c)).map((c, i) => [c, values[i]]));
  }
  return null;
}

/**
 * Read an investment document with its description.
 * @returns {{ sections: object[], consumed: Set<string> }}  canonical sections, not yet proven (finish does)
 */
export function readInvestment(pages, d, { layout, period }) {
  const inv = d.investment;
  const rx = (src, where) => (src == null ? null : compilePattern(src, where));
  const list = (srcs, where) => { const all = srcs.map((s, i) => compilePattern(s, `${where}[${i}]`)); return (t) => all.some((re) => re.test(t)); };
  const H = inv.holdings;
  const hold = {
    header: rx(H.header, 'investment.holdings.header'), end: list(H.end, 'investment.holdings.end'), noise: list(H.noise, 'investment.holdings.noise'),
    prefix: rx(H.prefix, 'investment.holdings.prefix'), symbol: rx(H.symbol, 'investment.holdings.symbol'),
    cash: rx(H.cash, 'investment.holdings.cash'), total: rx(H.total, 'investment.holdings.total'),
  };
  const act = {
    header: rx(d.table.header, 'table.header'), end: list(d.table.end, 'table.end'), noise: list(d.table.noise, 'table.noise'), stopAt: rx(d.table.stopAt, 'table.stopAt'),
    opening: rx(d.opening, 'opening'), closing: rx(d.closing, 'closing'), forward: rx(d.forward, 'forward'),
    lowers: list(d.lowers, 'lowers'), kinds: inv.kinds.map((k, i) => ({ kind: k.kind, re: compilePattern(k.pattern, `investment.kinds[${i}].pattern`) })),
    symbol: rx(inv.symbol, 'investment.symbol'),
  };
  const headings = inv.currencies.filter((c) => c.heading != null).map((c, i) => ({ code: c.code, re: compilePattern(c.heading, `investment.currencies[${i}].heading`) }));
  const defaultCurrency = inv.currencies.find((c) => c.heading == null)?.code ?? null;
  const dateOf = dateReader(d, period);
  const refuse = (r, why) => { throw new ParseError(`${layout}: page ${r.page} row ${r.index}: ${why}: "${r.row.trim().slice(0, 140)}"`, r); };

  // ── whose row is it: the account in force, and the currency ──────────────────
  const an = d.accountNumber;
  const anRe = compilePattern(an.pattern ?? an.afterLabel, 'accountNumber');
  const accountOn = (r) => {
    const m = anRe.exec(collapse(r.row));
    if (!m) return null;
    const v = an.pattern != null ? collapse(m[1] ?? Object.values(m.groups || {})[0] ?? '') : collapse((pages[r.page - 1] || [])[r.index + 1] || '');
    return v || null;
  };
  let account = null;
  for (const r of walk(pages)) { account = accountOn(r); if (account) break; }
  if (!account) throw new ParseError(`${layout}: the account number was not found`);

  const sections = new Map();
  const sectionOf = (number, currency) => {
    const key = `${number.replace(/\s+/g, '').toLowerCase()}|${currency}`;
    if (!sections.has(key)) sections.set(key, { number, currency, rows: [], holdings: [], sawHoldings: false, total: null, cash: null, entries: [], closed: false });
    return sections.get(key);
  };

  const consumed = new Set();
  let currency = defaultCurrency;
  let table = null; let lastPage = 0;
  let pending = []; let owed = 0;      // holdings: name lines waiting for their figures / still owed to the last one
  let words = []; let wordsDate = null; let currentDate = null; let lastEntry = null;   // activity, the same two ways

  const leave = () => { table = null; pending = []; owed = 0; words = []; wordsDate = null; };

  const holdingRow = (sec, r, text) => {
    if (hold.end(text)) { leave(); return; }
    const n = H.columns.length;
    const f = trailingFigures(r.row, Math.max(n, (H.totalColumns || []).length));
    if (hold.total && hold.total.test(text)) {
      const want = H.totalColumns;
      if (f.values.length < want.length) refuse(r, `the total row prints ${f.values.length} figure(s), its columns are ${want.join(', ')}`);
      const got = Object.fromEntries(want.map((c, i) => [c, f.values.slice(-want.length)[i]]));
      if (got.marketValue == null) refuse(r, 'the total row prints no market value');
      if (sec.total && Math.abs(sec.total.marketValue - got.marketValue) > 0.005) refuse(r, `a second total, unlike the first (${sec.total.marketValue})`);
      sec.total = { bookCost: got.bookCost ?? null, marketValue: got.marketValue };
      consumed.add(rowKey(r.page, r.index)); pending = []; owed = 0;
      return;
    }
    if (hold.cash && hold.cash.test(text)) {
      const last = f.values.filter((v) => v !== null).pop();
      if (last !== undefined) { sec.cash = last; consumed.add(rowKey(r.page, r.index)); }
      pending = []; owed = 0;
      return;
    }
    if (hold.noise(text)) { pending = []; owed = 0; return; }

    const g = trailingFigures(r.row, n);
    const at = (c) => { const i = H.columns.indexOf(c); return i < 0 ? null : g.values[i]; };
    if (g.values.length === n && at('quantity') !== null) {
      const own = collapse(hold.prefix ? g.head.replace(hold.prefix, '') : g.head);
      const name = H.wrap === 'after' ? [own] : [...pending, own];
      owed = H.wrap === 'around' && own === '' ? pending.length : 0;
      pending = [];
      sec.holdings.push({ words: name.filter(Boolean), r, quantity: at('quantity'), price: at('price'), averageCost: at('averageCost'), bookCost: at('bookCost'), marketValue: at('marketValue') });
      consumed.add(rowKey(r.page, r.index));
      return;
    }
    if (g.raws.some(looksLikeMoney)) refuse(r, `a holding prints ${n} figures (${H.columns.join(', ')}); this row prints ${g.values.length}`);
    const line = collapse(hold.prefix ? text.replace(hold.prefix, '') : text);
    const last = sec.holdings[sec.holdings.length - 1];
    if (H.wrap === 'after' || owed > 0) {
      if (last) { last.words.push(line); consumed.add(rowKey(r.page, r.index)); }
      if (owed > 0) owed -= 1;
    } else {
      pending.push(line);
      consumed.add(rowKey(r.page, r.index));
    }
  };

  const activityRow = (sec, r, text) => {
    if (act.stopAt && act.stopAt.test(text)) { sec.closed = true; leave(); return; }
    if (act.end(text)) { leave(); return; }
    if (act.noise(text)) return;
    const n = inv.columns.length;
    const f = trailingFigures(r.row, n);
    const dated = dateOf(f.head);
    const head = dated ? collapse(dated.rest) : f.head;
    const key = rowKey(r.page, r.index);
    if (act.closing.test(head)) { sec.closed = true; leave(); return; }
    if (act.opening.test(head) || (act.forward && act.forward.test(head))) { if (dated) currentDate = dated.iso; lastEntry = null; return; }

    const isLine = f.values.length === n || (f.values.length > 0 && (dated || f.raws.some(looksLikeMoney)));
    if (!isLine) {
      if (dated) { currentDate = dated.iso; words = []; wordsDate = dated.iso; lastEntry = d.wrap === 'before' ? lastEntry : null; }
      // a dated row with no figure opens a line whose figure is printed further down, whichever way names wrap
      if (d.wrap === 'before' || wordsDate) { const t = dated ? head : text; if (t) words.push(t); } else if (lastEntry) { lastEntry.words.push(text); consumed.add(key); }
      return;
    }
    if (dated) currentDate = dated.iso;
    const date = dated ? dated.iso : wordsDate ?? currentDate;
    const line = d.wrap === 'before' || !dated ? [...words, head] : [head];   // "after": a new date means the words above moved nothing
    words = []; wordsDate = null;
    if (!date) refuse(r, 'a line with no date before it');
    lastEntry = { date, words: line.filter(Boolean), values: f.values, raws: f.raws, r };
    sec.entries.push(lastEntry);
    consumed.add(key);
  };

  for (const r of walk(pages)) {
    if (r.page !== lastPage) { leave(); lastPage = r.page; }
    const text = collapse(r.row);
    if (text === '') continue;
    const number = accountOn(r);
    if (number) { if (number.replace(/\s+/g, '') !== account.replace(/\s+/g, '')) currency = defaultCurrency; account = number; leave(); }
    const heading = headings.find((h) => h.re.test(text));
    if (heading) { currency = heading.code; leave(); }
    const isHoldings = hold.header.test(text);
    const isActivity = !isHoldings && act.header.test(text);
    if (!currency) { if (isHoldings || isActivity) refuse(r, 'a table with no currency heading before it'); continue; }
    const sec = sectionOf(account, currency);
    sec.rows.push(r);
    if (isHoldings) { leave(); table = 'holdings'; sec.sawHoldings = true; continue; }
    if (isActivity) { leave(); table = sec.closed ? null : 'activity'; lastEntry = sec.entries[sec.entries.length - 1] ?? null; continue; }
    if (table === 'holdings') holdingRow(sec, r, text);
    else if (table === 'activity') activityRow(sec, r, text);
  }
  if (![...sections.values()].some((s) => s.sawHoldings)) throw new ParseError(`${layout}: the holdings table was not found`);

  // ── each section, built ──────────────────────────────────────────────────────
  const balanceLine = (sec, re) => {
    for (const r of sec.rows) {
      const parts = cells(r.row);
      const first = parts.findIndex((p) => looksLikeMoney(p) && parseFigure(p) !== undefined);
      if (first < 0) continue;
      const words = parts.slice(0, first);
      while (words.length > 0 && parseFigure(words[words.length - 1]) === null) words.pop();   // printed nils before the figure
      let label = collapse(words.join(' '));
      const dated = dateOf(label);
      if (dated) label = collapse(dated.rest);
      if (re.test(label)) { consumed.add(rowKey(r.page, r.index)); return parseFigure(parts[first]); }
    }
    return null;
  };

  const build = (sec) => {
    const closing = sec.holdings.map((h) => {
      const { symbol, rest } = takeSymbol(collapse(h.words.join(' ')), hold.symbol);
      if (!rest) refuse(h.r, 'a holding with no name');
      let bookCost = h.bookCost ?? null;
      if (bookCost === null && h.averageCost != null) bookCost = round2((h.quantity * h.averageCost) / (valueOf(h)?.per ?? 1));
      if (bookCost === 0 && h.marketValue) bookCost = null;   // printed as 0.00 when the issuer does not know it
      return { name: rest, symbol, quantity: h.quantity, price: h.price ?? null, bookCost, marketValue: h.marketValue ?? null };
    });
    const items = []; const activity = [];
    sec.entries.forEach((e, sequence) => {
      const text = collapse(e.words.join(' '));
      if (!text) refuse(e.r, 'a figure with no words');
      const kindHit = act.kinds.find((k) => k.re.test(text));
      const kind = kindHit?.kind ?? 'other';
      const at = placeFigures(e.values, e.raws, inv.columns, kind);
      if (!at) refuse(e.r, `${e.values.length} figure(s) for the columns ${inv.columns.join(', ')}`);
      if (!kindHit && at.quantity) refuse(e.r, 'a line that prints a number of shares and whose words are not in kinds');
      let amount = at.amount ?? 0;
      if (d.signs === 'lowers') amount = act.lowers(text) ? -Math.abs(amount) : Math.abs(amount);
      if (d.negate) amount = -amount;
      amount = round2(amount) || 0;

      let quantity = 0;
      if (MOVES[kind] && at.quantity) {
        const magnitude = Math.abs(at.quantity);
        if (kind === 'split') quantity = at.quantity;
        else if ((kind === 'buy' || kind === 'sell') && amount !== 0) quantity = amount < 0 ? magnitude : -magnitude;   // cash out, shares in: a cancelled trade runs both ways back
        else quantity = MOVES[kind] * magnitude;
      }
      let name = ''; let symbol = '';
      if (OF_A_SECURITY.has(kind)) {
        const taken = takeSymbol(text, act.symbol);
        const rest = collapse(taken.rest.replace(kindHit.re, ' ')) || taken.rest;
        const match = matchSecurity(closing, { name: rest, symbol: taken.symbol });
        name = match?.name ?? rest; symbol = match?.symbol || taken.symbol;
        if (kind === 'interest' && !match) { name = ''; symbol = ''; }   // interest on the cash, not on a bond
        if (!sec.sawHoldings && name) refuse(e.r, 'a line about a security, and no holdings table for this account and currency');
      }
      items.push(lineItem({ date: e.date, description: text, amount, runningBalance: at.balance ?? null, page: e.r.page, sequence }));
      activity.push({ sequence, kind, name, symbol, quantity, price: at.price ?? null });
    });

    const printedClose = balanceLine(sec, act.closing);
    const printedOpen = balanceLine(sec, act.opening);
    const close = printedClose ?? sec.cash;
    const moved = items.some((i) => i.amount !== 0);
    if (close === null && (moved || closing.length > 0)) throw new ParseError(`${layout}: the closing cash balance was not found (${sec.currency})`);
    if (printedOpen === null && moved) throw new ParseError(`${layout}: the opening cash balance was not found (${sec.currency})`);
    if (sec.cash !== null && printedClose !== null && Math.abs(sec.cash - printedClose) > 0.005) throw new ParseError(`${layout}: the holdings table's cash is ${sec.cash} and the closing cash balance is ${printedClose} (${sec.currency})`);
    return {
      identity: { accountNumber: sec.number, holders: [], label: null },
      period: null,
      opening: { balance: round2(printedOpen ?? close ?? 0), printed: printedOpen !== null },
      closing: { balance: round2(close ?? 0), printed: close !== null },
      items,
      positions: { currency: sec.currency, opening: null, closing, total: sec.total, activity },
    };
  };
  const all = [...sections.values()].map(build);
  const live = all.filter((s) => s.items.length > 0 || s.positions.closing.length > 0 || s.opening.balance !== 0 || s.closing.balance !== 0);
  return { sections: live.length > 0 ? live : all.slice(0, 1), consumed };
}
