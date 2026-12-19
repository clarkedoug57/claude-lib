/**
 * prompt.js — the agent's goal and tools, as the model sees them.
 *
 * The system prompt is a FROZEN constant: byte-identical on every call so a
 * caching adapter can reuse it. Nothing volatile goes here — the document and
 * the round's feedback travel in the messages.
 *
 * The tools are declared in a neutral shape { name, description, inputSchema,
 * strict } — the adapter maps them to its API. The proposal tool's schema IS
 * the canonical model (statement-model), so a proposal cannot have a shape
 * the verifier cannot check.
 */

import { statementToolSchema, toStrictToolSchema } from '../../../utilities/statement-model/src/index.js';

export const VERDICT_KIND = Object.freeze({
  NOT_A_STATEMENT: 'not-a-statement',
  UNSUPPORTED: 'unsupported',
  ENCRYPTED: 'encrypted',
  UNREADABLE: 'unreadable',
});

export const TOOL_NAMES = Object.freeze({
  PROPOSE: 'propose_statement',
  TRANSCRIBE: 'transcribe_pages',
  VERDICT: 'verdict',
});

export const SYSTEM_PROMPT = [
  'You read financial statements — bank accounts, credit cards, lines of credit, investment accounts — and turn ONE document into a canonical Statement, or say why you cannot.',
  '',
  'THE MODEL',
  'A Statement has an issuer, a documentType, a currency, a period {start, end}, one AccountSection per account the document reports, and an ignored[] list. documentType is "chequing", "credit-card", "line-of-credit", "investment", or the document\'s own word for another kind.',
  'currency is the ISO code the document itself names (a heading, a column, "CAD", "US dollars"). A "$" sign alone names no currency: then use the default currency the request states. Never infer a currency from the symbol, the issuer or the language.',
  'An AccountSection has identity {accountNumber, holders, label}, an opening balance and a closing balance exactly as the issuer prints them (printed: true when the figure is on the page), items[] in print order, and positions (null unless it is an investment account).',
  'A LineItem has date (the date the issuer\'s period totals use — usually the transaction date, not the posting date), effectiveDate (the other date, or null), description as printed, a SIGNED amount, runningBalance (the printed balance after the line, or null), page (1-based), sequence (0-based print order within the section), category (the issuer\'s own hint, or null).',
  '',
  'THE SIGN CONVENTION — this is what is checked',
  'amount is signed so that: opening + sum(amount of every item) = closing, to the cent, for each section.',
  'For a deposit account (chequing, savings): money in is positive, money out is negative.',
  'For an account tracked as an amount OWED (credit card, line of credit shown as a balance owing): a purchase or interest charge is positive, a payment or credit is negative. If the issuer prints the balance with a trailing minus or CR to mean the opposite of its usual sense, convert: a line of credit printed as "16,485.19-" (owed) is opening −16485.19 when the account is tracked as a balance, and funds in then reduce what is owed by adding to a negative number. Choose ONE convention per section and make the equation hold.',
  '',
  'INVESTMENT ACCOUNTS',
  'One section per account AND currency: an account that prints Canadian and U.S. holdings is two sections. Leave out a section that holds nothing, has no cash and no lines. opening and closing are the CASH balances, and items[] are the lines of the cash activity: a purchase, fee, tax or withdrawal is negative; a sale, dividend, interest or deposit is positive. A line that moves shares and no cash (a reinvested distribution, a transfer in kind, a split) is an item with amount 0. Trades that settle after the period end are not items: list them in ignored[].',
  'positions.currency is the section\'s currency. positions.closing is the holdings table, one entry per security (a security listed twice in one account is one entry, its quantities, costs and values added): name without its ticker or code, symbol (the ticker or fund code if printed, else ""), quantity, price and marketValue as printed, bookCost the TOTAL cost. When the table prints an average cost per share, bookCost = quantity × average cost, divided by 100 when the price is per 100 of par (a bond). bookCost is null when no cost is printed, or when it is printed as 0.00 for a holding that has a value. Cash is never a position.',
  'positions.opening is null unless the statement prints what was held at the START of the period. positions.total is the printed total of the holdings table, or null. positions.activity has one entry per item, by its sequence: kind, the security\'s name and symbol as in closing ("" when the line is about no security), price, and quantity = the shares MOVED: positive into the account, negative out, 0 when none moved. A dividend may print a quantity; it moves no shares.',
  'What is checked: quantity × price = marketValue for each holding (÷ 100 for a bond), the market values add to the printed total, and the period\'s lines never add more shares than are held at the end. A quantity off by one share fails.',
  '',
  'COVERAGE — every dated row with an amount must be an item or be listed in ignored[] with a reason',
  'Summary blocks, totals, interest-rate tables, tear-off payment slips, spend reports, marketing text and page footers are not items: list each such dated-amount row in ignored[] with its page and reason. A row you did not use and did not list is a failure.',
  'Never invent a line. Never drop a line to make the equation balance. If the equation does not balance, re-read the page: a misread digit, a missed line, a wrong sign, a wrong date on a boundary line.',
  '',
  'IDENTITY — the account number and the period end must appear on the page; every printed opening and closing balance must be a figure on the page.',
  '',
  'PROCESS',
  'If the document arrives as extracted text rows, call propose_statement directly.',
  'If the document arrives as pages (an image or a PDF with no text layer), FIRST call transcribe_pages with every row of every page, verbatim, in reading order — dates, descriptions and amounts exactly as printed. THEN call propose_statement. The transcription is your source; the proposal is checked against it and its arithmetic against the printed totals.',
  'If the document is not a statement at all — a web page capture, a letter, a form, a receipt, an empty account page saying there is nothing to report — call verdict with kind "not-a-statement" and quote the words on the page that say so. If it is a statement of a kind you cannot read, call verdict with "unsupported". If it is encrypted or unreadable, say which.',
  'If a previous proposal was returned to you with failures, fix exactly what the failures name and propose again. Do not restate the whole reasoning; the tool call is the answer.',
  'Call one tool per turn, except that transcribe_pages and propose_statement may be called in the same turn for an image document.',
].join('\n');

/**
 * v0.9.0 (PCC R-1206): the whole model, holdings included, is more than the API compiles for a STRICT
 * tool ("The compiled grammar is too large", HTTP 400 — seen live before the release, invisible to any
 * offline test). So a document the caller says is a cash account gets the strict tool with positions
 * fixed at null; an investment account, or a document of unstated kind, gets the whole model unstrict.
 * Nothing is lost: the verifier validates every proposal against the model and lists what is wrong.
 */
export const CASH_DOCUMENT_TYPES = Object.freeze(['chequing', 'credit-card', 'line-of-credit']);
const CASH_TOOL_SCHEMA = (() => {
  const schema = JSON.parse(JSON.stringify(statementToolSchema()));
  schema.properties.sections.items.properties.positions = { type: 'null' };
  return toStrictToolSchema(schema);
})();

export function tools(documentType = null) {
  const cash = CASH_DOCUMENT_TYPES.includes(documentType);
  return [
    {
      name: TOOL_NAMES.PROPOSE,
      description: 'Propose the canonical Statement for this document. Every section must balance: opening + sum(items.amount) = closing. Every dated row with an amount is an item or is in ignored[].',
      inputSchema: cash ? CASH_TOOL_SCHEMA : statementToolSchema(),
      strict: cash,
    },
    {
      name: TOOL_NAMES.TRANSCRIBE,
      description: 'For a document supplied as pages/images: the rows of every page, verbatim, in reading order. pages[i] is page i+1; each row is one printed line with its cells separated by two spaces.',
      inputSchema: toStrictToolSchema({
        type: 'object',
        additionalProperties: false,
        required: ['pages'],
        properties: {
          pages: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
        },
      }),
      strict: true,
    },
    {
      name: TOOL_NAMES.VERDICT,
      description: 'This document cannot be turned into a Statement. Say why, quoting the page.',
      inputSchema: toStrictToolSchema({
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'reason'],
        properties: {
          kind: { type: 'string', enum: Object.values(VERDICT_KIND) },
          reason: { type: 'string' },
        },
      }),
      strict: true,
    },
  ];
}

/**
 * The default currency the caller states, as one sentence of the first turn — or none when the
 * caller names none. The library names no country's currency; the app does (source.defaultCurrency).
 */
export function currencyLine(defaultCurrency) {
  if (defaultCurrency == null) return null;
  if (typeof defaultCurrency !== 'string' || !/^[A-Z]{3}$/.test(defaultCurrency)) {
    throw new TypeError('documentMessage: source.defaultCurrency must be a three-letter ISO code ("CAD")');
  }
  return `Default currency: ${defaultCurrency}. If this document does not name its currency, the Statement's currency is ${defaultCurrency}.`;
}

/** The first user turn: the document, in one of two forms, plus the ask. */
export function documentMessage(source) {
  const blocks = [];
  const currency = currencyLine(source.defaultCurrency);
  if (Array.isArray(source.pages) && source.pages.length > 0) {
    const text = source.pages
      .map((rows, i) => `=== page ${i + 1} ===\n${(rows || []).join('\n')}`)
      .join('\n\n');
    blocks.push({ type: 'text', text: `Document "${source.fileName || 'document'}", ${source.pages.length} page(s), extracted text rows follow. Each row is one printed line; cells are separated by two spaces.\n\n${text}` });
    blocks.push({ type: 'text', text: 'Propose the Statement, or give a verdict.' });
  } else if (source.pdf && source.pdf.base64) {
    blocks.push({ type: 'document', mediaType: source.pdf.mediaType || 'application/pdf', base64: source.pdf.base64, title: source.fileName || 'document' });
    blocks.push({ type: 'text', text: `Document "${source.fileName || 'document'}", ${source.pageCount || '?'} page(s), supplied as pages with no text layer. Transcribe every page first (transcribe_pages), then propose the Statement — or give a verdict.` });
  } else {
    throw new TypeError('documentMessage: source needs pages[] (text rows) or pdf { base64 }');
  }
  if (currency) blocks.push({ type: 'text', text: currency });
  if (source.documentType === 'investment') blocks.push({ type: 'text', text: 'The person says this is an investment account statement: documentType is "investment", and every section has positions.' });
  return { role: 'user', content: blocks };
}

export function feedbackMessage(failures, describe) {
  return {
    role: 'user',
    content: [{ type: 'text', text: `The proposal was checked and failed. Fix exactly these and propose again:\n${describe(failures)}` }],
  };
}
