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
 * Same loop discipline as agent.js: the model is reached only through the ModelPort, the spend cap is
 * checked BEFORE each call, every failure is listed back for the next round, and the loop stops at
 * a proven description ('described') or the cap ('exhausted' / 'budget' / 'no-output').
 *
 * The institution and account type are the PERSON's answers, set by the caller — never the model's.
 */

import {
  parseWithDescription, validateDescription, descriptionLeaks, mustMatcher, DESCRIPTION_VERSION, SIGN_MODES, WRAP_MODES,
} from '../../../utilities/statement-parsers/src/described-layout.js';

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

export function describeTools() {
  return [{ name: DESCRIBE_TOOL, description: 'The layout\'s description: the rules a plain reader follows to read every statement of this layout.', inputSchema: DESCRIBE_INPUT_SCHEMA, strict: true }];
}

/** The verified reading, as the model needs it to aim at: no holder names. */
function readingSummary(statement) {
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
    const reply = await model.propose({ system: DESCRIBE_SYSTEM_PROMPT, messages, tools: describeTools(), maxTokens: opt.maxTokens });
    const u = reply.usage || {};
    usage.calls += 1;
    for (const k of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']) usage[k] += Number(u[k]) || 0;
    usage.costUsd = Math.round((usage.costUsd + (Number(u.costUsd) || 0)) * 1e6) / 1e6;
    const use = (reply.toolUses || []).find((t) => t.name === DESCRIBE_TOOL);
    const round = { call, failures: [], usage: reply.usage || null };
    rounds.push(round);
    if (!use) return done(DESCRIBE_OUTCOME.NO_OUTPUT, { reason: 'the model returned no description' });

    const description = { ...use.input, version: DESCRIPTION_VERSION, issuer: institution, documentType };
    const check = checkDescription(description, pages, statement);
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
