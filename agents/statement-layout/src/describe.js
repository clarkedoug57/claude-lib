/**
 * describe.js — v0.8.0 (PCC R-1116, S391): the layout agent's second step. After a reading has been
 * VERIFIED (agent.js), the model writes the layout's description — the stored form a reader follows
 * (utilities/statement-parsers described-layout.js) — and the CODE proves it before anyone keeps it:
 *
 *   1. it is a description the reader can follow (validateDescription)
 *   2. it carries nothing of one person's (descriptionLeaks): no account number, holder or digit run
 *   3. every `must` phrase is on this document (so the next statement of the layout is recognised)
 *   4. read with it, this document gives back the verified reading: the period, the opening and
 *      closing balances, and every line's date and amount in print order, to the cent — in the same
 *      sense or wholly turned around (a description may read the balance in the other sense; the app
 *      decides which sense it stores)
 *
 * v0.9.0 (PCC R-1206): an INVESTMENT layout has its own prompt and tool (the holdings table, what each
 * line did), and step 4 proves every account and currency: cash to the cent, every holding's quantity,
 * price, cost and value, and the shares each line moved. Off by one share is a failure.
 *
 * Same loop discipline as agent.js: the model is reached only through the ModelPort, the spend cap is
 * checked BEFORE each call, every failure is listed back for the next round, and the loop stops at
 * a proven description ('described') or the cap ('exhausted' / 'budget' / 'no-output').
 *
 * The institution and account type are the PERSON's answers, set by the caller — never the model's.
 */

import {
  parseWithDescription, validateDescription, descriptionLeaks, mustMatcher, DESCRIPTION_VERSION, SIGN_MODES, WRAP_MODES, INVESTMENT,
} from '../../../utilities/statement-parsers/src/described-layout.js';
import { HOLDING_COLUMNS, TOTAL_COLUMNS, ACTIVITY_COLUMNS, HOLDING_WRAP_MODES } from '../../../utilities/statement-parsers/src/described-investment.js';
import { ACTIVITY_KINDS, validateAgainst } from '../../../utilities/statement-model/src/index.js';
import { sameSecurity } from '../../../utilities/statement-core/src/index.js';

export const DESCRIBE_OUTCOME = Object.freeze({
  DESCRIBED: 'described',
  EXHAUSTED: 'exhausted',
  BUDGET: 'budget',
  NO_OUTPUT: 'no-output',
});
export const DESCRIBE_TOOL = 'describe_layout';
export const DEFAULT_DESCRIBE_OPTIONS = Object.freeze({ maxCalls: 3, maxUsd: 1.0, maxTokens: 16000 });

export const DESCRIBE_SYSTEM_PROMPT = [
  'You have read one financial statement correctly; its rows and the verified reading follow. Now write the DESCRIPTION of its layout: the rules a plain reader follows to read every statement of this layout, this month and every month after, from the same bank.',
  '',
  'HOW THE READER SEES A ROW',
  'Every pattern is a JavaScript regular expression, matched case-insensitively against ONE row with every run of whitespace collapsed to a single space. Anchor with ^ and $ when a row must be exactly a phrase. Write patterns for the page\'s printed furniture (headings, labels, column names, words like "Opening balance"), never for this month\'s values.',
  '',
  'THE FIELDS',
  'must: 2 to 6 literal phrases (not patterns) printed on EVERY statement of this layout and on no other bank\'s — a product name, a heading, a column title. 6 to 80 characters each.',
  'period.pattern: finds the statement period row; captures (?<sm>…) start month, (?<sd>…) start day, optional (?<sy>…) start year, (?<em>…) end month, (?<ed>…) end day, (?<ey>…) end year. A month may be a name or a number.',
  'accountNumber: EITHER pattern (a row pattern whose first capture group is the account number as printed) OR afterLabel (a pattern for the label row; the number is the next row). The other is null.',
  'table.header: the transaction table\'s column-header row; the table is entered there, on every page. table.end: rows that leave the table until the next header (page footers, "continued"). table.stopAt: a row after which nothing more is this account\'s table, or null. table.noise: rows inside the table that are not lines.',
  'dates.pattern: matched at the START of a line\'s text after its trailing figures are removed; captures (?<m>…) month (name or number), (?<d>…) day, optional (?<y>…) year. When a row prints two dates, the pattern consumes both and captures the transaction date.',
  'opening, closing: patterns for the description (the text after the date) of the opening-balance and closing-balance rows; their figure is the balance. forward: the "balance carried forward" row, or null.',
  'signs: "balance" when every line or run of lines prints the balance after it (the sign is what makes the balance change; negate must be false); "printed" when each line prints its own sign (a minus, CR); "lowers" when lines print one unsigned column and the description says which lower the printed balance — list those patterns in lowers (a payment, a credit, a deposit to a loan).',
  'negate: true only when the page prints its lines in the opposite sense to its own balance.',
  'wrap: "after" when a description line with no figure continues the line above; "before" when it opens the next line.',
  'closingFromLastBalance: true only with signs "balance" when no closing row is printed.',
  'ignore: every row OUTSIDE the table that carries a date and an amount (summaries, payment slips, rate tables, minimum payment, due date): a pattern and the reason it is not a transaction.',
  '',
  'NEVER put in any field: an account number, a person\'s name, an address, an amount, or a run of four or more digits (a year included). A description is shared with every person who banks there.',
  'Call describe_layout once per turn. If it comes back with failures, fix exactly what they name.',
].join('\n');

const NULLABLE_STRING = { type: ['string', 'null'] };
const STRING_LIST = { type: 'array', items: { type: 'string' } };
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });

// Frozen as written, NOT through toStrictToolSchema: that strips every key named "pattern", and here
// "pattern" is a PROPERTY name (period.pattern …). The schema carries no constraint keyword to strip.
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };
export const DESCRIBE_INPUT_SCHEMA = deepFreeze(obj({
  must: STRING_LIST,
  period: obj({ pattern: { type: 'string' } }),
  accountNumber: obj({ pattern: NULLABLE_STRING, afterLabel: NULLABLE_STRING }),
  table: obj({ header: { type: 'string' }, end: STRING_LIST, stopAt: NULLABLE_STRING, noise: STRING_LIST }),
  dates: obj({ pattern: { type: 'string' } }),
  signs: { type: 'string', enum: [...SIGN_MODES] },
  lowers: STRING_LIST,
  negate: { type: 'boolean' },
  opening: { type: 'string' },
  closing: { type: 'string' },
  forward: NULLABLE_STRING,
  wrap: { type: 'string', enum: [...WRAP_MODES] },
  closingFromLastBalance: { type: 'boolean' },
  ignore: { type: 'array', items: obj({ pattern: { type: 'string' }, reason: { type: 'string' } }) },
}));

export const DESCRIBE_INVESTMENT_SYSTEM_PROMPT = [
  'You have read one investment account statement correctly; its rows and the verified reading follow. Now write the DESCRIPTION of its layout: the rules a plain reader follows to read every statement of this layout, this month and every month after, from the same broker.',
  '',
  'HOW THE READER SEES A ROW',
  'Every pattern is a JavaScript regular expression, matched case-insensitively against ONE row with every run of whitespace collapsed to a single space. Two or more spaces separate CELLS; the figures at the end of a row are its last cells, and the text is what is left. Anchor with ^ and $ when a row must be exactly a phrase. Write patterns for the page\'s printed furniture (headings, labels, column names), never for this month\'s values. A statement next month may hold other securities, other group headings and other kinds of line: include the ones this broker plainly uses, not only the ones printed here.',
  '',
  'THE DOCUMENT',
  'must: 2 to 6 literal phrases (not patterns) printed on EVERY statement of this layout and on no other broker\'s — a product name, a heading, a column title. 6 to 80 characters each.',
  'period.pattern: finds the statement period row; captures (?<ed>…) end day and (?<ey>…) end year, and when printed (?<sm>…) start month, (?<sd>…) start day, (?<sy>…) start year, (?<em>…) end month. A month may be a name or a number; a month printed once is captured as sm or em. With no start printed, the period is the end month.',
  'accountNumber: EITHER pattern (a row pattern whose first capture group is the account number as printed) OR afterLabel (a pattern for the label row; the number is the next row). The other is null. Several accounts in one document: the pattern must match the row that starts each account\'s pages, and no other row.',
  'investment.currencies: {code, heading} for each currency the layout prints. heading matches every row that starts a part in that currency (a holdings heading, an activity heading). One entry may have heading null: the currency until a heading says otherwise.',
  '',
  'THE HOLDINGS TABLE — investment.holdings',
  'header: the table\'s column-header row; the table is entered there, on every page. end: rows that leave it (page footers, the next heading, the footnote under it). noise: rows inside it that are not holdings (group headings such as Equity, Mutual funds, Fixed income; every group\'s subtotal; a second header row). In both tables, end, noise, cash and total are matched on the WHOLE row, its figures included: never put $ after the words of a row that prints figures.',
  'columns: what the cells at the end of a holding\'s row are, left to right: quantity, price, averageCost (cost PER SHARE), bookCost (TOTAL cost), marketValue, skip (any other figure). Every holding prints exactly these cells; a printed "-" or "N/A" counts as one.',
  'wrap: where the rest of a long name is printed — "after" the row with the figures, "before" it, or "around" it (a line above and a line below a row that has figures and no name).',
  'prefix: a pattern for words at the start of a row that are not the name (an account-type column), or null. symbol: a pattern capturing (?<symbol>…), the ticker or fund code inside the full name, matched on the whole unwrapped name; what it matches is taken out of the name. null when no ticker is printed.',
  'cash: the table\'s cash row, or null. total: the row that totals the WHOLE table, or null; totalColumns: its figures, left to right (bookCost, marketValue, skip), [] when total is null.',
  '',
  'THE ACTIVITY TABLE',
  'table.header, table.end, table.noise: as above, for the activity table (a group heading or a subtotal inside it is noise). table.stopAt: a row after which nothing more is this section\'s activity (a heading such as "trades to settle after the period end"), or null. The table also stops at the closing row.',
  'dates.pattern: matched at the START of a line\'s text; captures (?<m>…) month (name or number), (?<d>…) day, optional (?<y>…) year. When a row prints two dates, the pattern consumes both and captures the transaction date; an account-type word before the date is consumed too.',
  'investment.columns: the cells at the end of a line, left to right: quantity, price, amount, balance (the cash balance after the line), skip. Separate debit and credit columns are ONE amount column (a blank cell leaves no trace). A line may print fewer.',
  'investment.kinds: {kind, pattern} in the order they are tried, on the line\'s whole text after its date, wrapped words included. Anchor on the printed activity word. A reinvested distribution is "reinvest" and must come before "dividend". The kind decides whether shares moved: buy, sell, reinvest, transfer-in, transfer-out and split do; the rest never do. Money put in is "deposit", not "transfer-in". Never a pattern that matches any words (.*): a line of a kind you did not name must be refused, not guessed.',
  'investment.symbol: a pattern capturing (?<symbol>…) in a line\'s whole text, or null.',
  'opening, closing: patterns for the text (after the date) of the opening and closing CASH balance rows. forward: the "balance carried forward" row, or null.',
  'signs: "printed" when a line prints its own sign (a minus, parentheses, CR); "lowers" when the figures are unsigned — list in lowers the patterns, on the line\'s text, of every line that takes cash out (a purchase, a fee, a tax, a withdrawal, a cheque). negate: true only when the page prints cash out as positive.',
  'wrap: "after" when a line with no figures continues the line above; "before" when it opens the next line. (A dated row with no figures always opens a line whose figures are printed further down.)',
  'ignore: rows outside both tables worth a reason of their own: a pattern and the reason. May be [].',
  '',
  'LIMITS: both end lists at most 16 patterns, table.noise and lowers 12, holdings.noise 20, kinds 40, ignore 20. Never repeat a group that itself repeats, such as (?:\\w+ ?)+: write [\\w ]+ instead.',
  '',
  'NEVER put in any field: an account number, a person\'s name, an address, an amount, a security this person holds, or a run of four or more digits (a year included). A description is shared with every person who banks there.',
  'Call describe_layout once per turn. If it comes back with failures, fix exactly what they name.',
].join('\n');

const oneOf = (values) => ({ type: 'string', enum: [...values] });
const { closingFromLastBalance: _notForInvestments, ...CASH_FIELDS } = DESCRIBE_INPUT_SCHEMA.properties;
export const DESCRIBE_INVESTMENT_INPUT_SCHEMA = deepFreeze(obj({
  ...CASH_FIELDS,
  signs: oneOf(SIGN_MODES.filter((m) => m !== 'balance')),
  investment: obj({
    currencies: { type: 'array', items: obj({ code: { type: 'string' }, heading: NULLABLE_STRING }) },
    holdings: obj({
      header: { type: 'string' }, end: STRING_LIST, noise: STRING_LIST,
      columns: { type: 'array', items: oneOf(HOLDING_COLUMNS) },
      wrap: oneOf(HOLDING_WRAP_MODES),
      prefix: NULLABLE_STRING, symbol: NULLABLE_STRING, cash: NULLABLE_STRING, total: NULLABLE_STRING,
      totalColumns: { type: 'array', items: oneOf(TOTAL_COLUMNS) },
    }),
    columns: { type: 'array', items: oneOf(ACTIVITY_COLUMNS) },
    kinds: { type: 'array', items: obj({ kind: oneOf(ACTIVITY_KINDS), pattern: { type: 'string' } }) },
    symbol: NULLABLE_STRING,
  }),
}));

export function describeTools(documentType = null) {
  return [{
    name: DESCRIBE_TOOL, description: 'The layout\'s description: the rules a plain reader follows to read every statement of this layout.',
    // The investment schema is more than the API compiles for a strict tool (HTTP 400, seen live): sent
    // unstrict, and runDescribeAgent checks the answer against it in code, unknown fields refused.
    inputSchema: documentType === INVESTMENT ? DESCRIBE_INVESTMENT_INPUT_SCHEMA : DESCRIBE_INPUT_SCHEMA, strict: documentType !== INVESTMENT,
  }];
}

/** The verified reading, as the model needs it to aim at: no holder names. */
function readingSummary(statement) {
  if (statement.sections.some((s) => s.positions)) {
    return JSON.stringify({
      period: statement.period,
      sections: statement.sections.map((s) => {
        const did = new Map((s.positions?.activity || []).map((a) => [a.sequence, a]));
        return {
          accountNumber: s.identity.accountNumber, currency: s.positions?.currency ?? statement.currency,
          openingCash: s.opening.balance, closingCash: s.closing.balance,
          holdings: s.positions?.closing ?? [], total: s.positions?.total ?? null,
          lines: s.items.map((it) => { const a = did.get(it.sequence); return { date: it.date, description: it.description, amount: it.amount, page: it.page, kind: a?.kind ?? 'other', sharesMoved: a?.quantity ?? 0 }; }),
        };
      }),
    });
  }
  const s = statement.sections[0];
  return JSON.stringify({
    period: statement.period,
    accountNumber: s.identity.accountNumber,
    opening: s.opening.balance,
    closing: s.closing.balance,
    lines: s.items.map((it) => ({ date: it.date, description: it.description, amount: it.amount, page: it.page })),
  });
}

export function describeMessage({ pages, statement }) {
  const text = pages.map((rows, i) => `=== page ${i + 1} ===\n${(rows || []).join('\n')}`).join('\n\n');
  return {
    role: 'user',
    content: [
      { type: 'text', text: `The document's rows, ${pages.length} page(s):\n\n${text}` },
      { type: 'text', text: `The verified reading (opening + every amount = closing, to the cent):\n${readingSummary(statement)}` },
      { type: 'text', text: 'Write the description (describe_layout).' },
    ],
  };
}

const c = (n) => Math.round(Number(n) * 100);
const sameNumber = (a, b, tolerance) => (a == null || b == null ? a == null && b == null : Math.abs(a - b) <= tolerance);

/**
 * An investment reading against the verified one: every account and currency, its cash, its holdings to
 * the share, its lines and what they moved. Returns the failures.
 */
function compareInvestment(read, statement) {
  const failures = [];
  const number = (s) => s.identity.accountNumber.replace(/\s+/g, '').toLowerCase();
  const ccy = (s, st) => s.positions?.currency ?? st.currency;
  const lives = (s) => s.items.length > 0 || (s.positions?.closing.length ?? 0) > 0 || c(s.opening.balance) !== 0 || c(s.closing.balance) !== 0;
  const want = statement.sections.filter(lives);
  const got = read.sections.filter(lives);
  const oneAccount = new Set(want.map(number)).size <= 1 && new Set(got.map(number)).size <= 1;
  const label = (s, st) => (oneAccount ? ccy(s, st) : `account ${number(s)} ${ccy(s, st)}`);
  for (const g of got) if (!want.some((w) => label(w, statement) === label(g, read))) failures.push(`${label(g, read)} was read; the verified reading has no such account and currency`);
  for (const w of want) {
    const who = label(w, statement);
    const g = got.find((s) => label(s, read) === who);
    if (!g) { failures.push(`${who} was not read; the verified reading has it`); continue; }
    if (c(g.opening.balance) !== c(w.opening.balance) || c(g.closing.balance) !== c(w.closing.balance)) {
      failures.push(`${who}: the cash reads ${g.opening.balance} → ${g.closing.balance}; the verified reading is ${w.opening.balance} → ${w.closing.balance}`);
    }
    const held = [...(g.positions?.closing || [])];
    for (const p of w.positions?.closing || []) {
      const fits = held.filter((q) => sameSecurity(p, q));
      const i = held.indexOf(fits.find((q) => sameNumber(q.quantity, p.quantity, 1e-6)) ?? fits[0]);
      if (i < 0) { failures.push(`${who}: the holding "${p.name}"${p.symbol ? ` (${p.symbol})` : ''} was not read`); continue; }
      const [q] = held.splice(i, 1);
      const off = [['quantity', 1e-6], ['price', 1e-6], ['bookCost', 0.021], ['marketValue', 0.001]].filter(([k, tol]) => !sameNumber(q[k], p[k], tol)).map(([k]) => `${k} reads ${q[k]}, the verified reading is ${p[k]}`);
      if ((q.symbol || '').toUpperCase() !== (p.symbol || '').toUpperCase()) off.push(`symbol reads "${q.symbol}", the verified reading is "${p.symbol}"`);
      if (off.length) failures.push(`${who}: "${p.name}": ${off.join('; ')}`);
    }
    for (const q of held) failures.push(`${who}: a holding "${q.name}" was read that the verified reading does not have`);
    if (g.items.length !== w.items.length) { failures.push(`${who}: ${g.items.length} lines read; the verified reading has ${w.items.length}`); continue; }
    const did = (s, it) => s.positions?.activity.find((a) => a.sequence === it.sequence) ?? { kind: 'other', quantity: 0 };
    w.items.forEach((x, i) => {
      const y = g.items[i];
      const a = did(w, x); const b = did(g, y);
      if (x.date !== y.date || c(x.amount) !== c(y.amount) || !sameNumber(a.quantity, b.quantity, 1e-6) || a.kind !== b.kind) {
        failures.push(`${who}: line ${i + 1} reads ${y.date} ${b.kind} ${y.amount}, ${b.quantity} shares "${y.description}"; the verified reading is ${x.date} ${a.kind} ${x.amount}, ${a.quantity} shares "${x.description}"`);
      }
    });
  }
  return failures;
}

/**
 * Prove a description against one verified reading. PURE.
 * @returns {{ ok: boolean, failures: string[], statement: object|null, sense: 1|-1|null }}
 *   statement: the document as the description reads it; sense: 1 the same sense as the reading, −1 turned around
 */
export function checkDescription(description, pages, statement) {
  const failures = [];
  const v = validateDescription(description);
  if (!v.ok) return { ok: false, failures: v.errors, statement: null, sense: null };
  failures.push(...descriptionLeaks(description, statement));
  const text = pages.map((rows) => (rows || []).join('\n')).join('\n');
  description.must.forEach((p, i) => { if (!mustMatcher(p).test(text)) failures.push(`must[${i}] "${p}" is not printed on this document`); });
  if (failures.length) return { ok: false, failures, statement: null, sense: null };

  let read;
  try {
    read = parseWithDescription(pages, description);
  } catch (e) {
    return { ok: false, failures: [`reading with the description failed: ${e.message}`], statement: null, sense: null };
  }
  const want = statement.sections[0];
  const got = read.sections[0];
  if (read.period.start !== statement.period.start || read.period.end !== statement.period.end) {
    failures.push(`the period reads ${read.period.start} to ${read.period.end}; the verified reading is ${statement.period.start} to ${statement.period.end}`);
  }
  if (description.documentType === INVESTMENT) {
    failures.push(...compareInvestment(read, statement));
    return { ok: failures.length === 0, failures, statement: failures.length ? null : read, sense: failures.length ? null : 1 };
  }
  const sense = c(got.opening.balance) === c(want.opening.balance) && c(got.closing.balance) === c(want.closing.balance) ? 1
    : c(got.opening.balance) === -c(want.opening.balance) && c(got.closing.balance) === -c(want.closing.balance) ? -1 : null;
  if (sense === null) failures.push(`the balances read ${got.opening.balance} → ${got.closing.balance}; the verified reading is ${want.opening.balance} → ${want.closing.balance}`);
  if (got.items.length !== want.items.length) {
    failures.push(`${got.items.length} lines read; the verified reading has ${want.items.length}`);
  } else if (sense !== null) {
    got.items.forEach((it, i) => {
      const w = want.items[i];
      if (it.date !== w.date || c(it.amount) !== sense * c(w.amount)) {
        failures.push(`line ${i + 1} reads ${it.date} ${it.amount} "${it.description}"; the verified reading is ${w.date} ${w.amount} "${w.description}"`);
      }
    });
  }
  return { ok: failures.length === 0, failures, statement: failures.length ? null : read, sense: failures.length ? null : sense };
}

/**
 * Run the describe step over one verified text-layer reading.
 * @param {{ pages: string[][], statement: object, institution: string, documentType: string,
 *           model: { propose: Function }, options?: object }} p
 * @returns {Promise<{ outcome, description, statement, sense, failures, rounds, usage, reason }>}
 */
export async function runDescribeAgent({ pages, statement, institution, documentType, model, options = {} }) {
  if (!model || typeof model.propose !== 'function') throw new TypeError('runDescribeAgent: a ModelPort with propose() is required');
  if (!Array.isArray(pages) || pages.length === 0) throw new TypeError('runDescribeAgent: the document\'s text rows are required');
  const opt = { ...DEFAULT_DESCRIBE_OPTIONS, ...options };
  const usage = { calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };
  const rounds = [];
  const messages = [describeMessage({ pages, statement })];
  let failures = [];
  const done = (outcome, extra = {}) => ({ outcome, description: null, statement: null, sense: null, failures, rounds, usage, reason: null, ...extra });

  for (let call = 1; call <= opt.maxCalls; call += 1) {
    if (usage.costUsd >= opt.maxUsd) return done(DESCRIBE_OUTCOME.BUDGET, { reason: `spend ${usage.costUsd} reached the cap ${opt.maxUsd} before call ${call}` });
    const system = documentType === INVESTMENT ? DESCRIBE_INVESTMENT_SYSTEM_PROMPT : DESCRIBE_SYSTEM_PROMPT;
    const reply = await model.propose({ system, messages, tools: describeTools(documentType), maxTokens: opt.maxTokens });
    const u = reply.usage || {};
    usage.calls += 1;
    for (const k of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']) usage[k] += Number(u[k]) || 0;
    usage.costUsd = Math.round((usage.costUsd + (Number(u.costUsd) || 0)) * 1e6) / 1e6;
    const use = (reply.toolUses || []).find((t) => t.name === DESCRIBE_TOOL);
    const round = { call, failures: [], usage: reply.usage || null };
    rounds.push(round);
    if (!use) return done(DESCRIBE_OUTCOME.NO_OUTPUT, { reason: 'the model returned no description' });

    const description = { ...use.input, ...(documentType === INVESTMENT ? { closingFromLastBalance: false } : {}), version: DESCRIPTION_VERSION, issuer: institution, documentType };
    const shape = documentType === INVESTMENT ? validateAgainst(DESCRIBE_INVESTMENT_INPUT_SCHEMA, use.input) : { ok: true };
    const check = shape.ok ? checkDescription(description, pages, statement) : { ok: false, failures: shape.errors.map((e) => `${e.path} ${e.message}`) };
    round.failures = check.failures;
    if (check.ok) return done(DESCRIBE_OUTCOME.DESCRIBED, { description, statement: check.statement, sense: check.sense, failures: [] });
    failures = check.failures;
    const id = use.id || `describe-${call}`;
    messages.push({ role: 'assistant', content: [{ type: 'toolUse', id, name: DESCRIBE_TOOL, input: use.input }], ...(reply.echo ? { echo: reply.echo } : {}) });
    messages.push({ role: 'user', content: [
      { type: 'toolResult', toolUseId: id, text: `Checked: ${failures.length} failure(s).` },
      { type: 'text', text: `The description was checked and failed. Fix exactly these and describe again:\n${failures.map((f, i) => `${i + 1}. ${f}`).join('\n')}` },
    ] });
  }
  return done(DESCRIBE_OUTCOME.EXHAUSTED, { reason: `no proven description within ${opt.maxCalls} call(s)` });
}
