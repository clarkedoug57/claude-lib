/**
 * @claude-lib/statement-parsers — eleven deterministic parsers, one per layout
 * (six since v0.4.0; five deposit-account layouts added in v0.7.0).
 *
 *   PARSERS                       { [id]: { id, fingerprint, parse } } — frozen
 *   PARSER_IDS                    every id
 *   registerParsers(registry)     register every fingerprint on a statement-detect registry
 *   createParserRegistry()        a fresh registry carrying them all
 *   parseDocument(pages, opts?)   detect, then parse: { detection, statement } — statement is
 *                                 null unless detection is a match; a parser refusal propagates
 *   ParseError                    what a parser throws when it refuses
 *
 * A parser takes the extractor's rows per page (string[][]) — the same rows a
 * staged fixture stores — and returns a canonical Statement that has already
 * validated against the model and reconciled to the cent. A parser never
 * guesses: an unplaceable dated amount row, a missing header, a balance that
 * does not chain, are each a ParseError naming the page and row.
 *
 * Each layout module exports ID, FINGERPRINT and parse. The fingerprints are
 * mutually exclusive on the R-593 corpus by construction (form codes and
 * product names, never a phrase two layouts share), and the test file proves
 * every fixture routes to exactly its own id.
 */

import { createRegistry, registerFingerprint, detect, DETECT_OUTCOME } from '../../statement-detect/src/index.js';
import * as simpliiChequing from './simplii-chequing.js';
import * as simpliiLineOfCredit from './simplii-line-of-credit.js';
import * as simpliiCreditCard from './simplii-credit-card.js';
import * as pcCreditCard from './pc-credit-card.js';
import * as tdLineOfCredit from './td-line-of-credit.js';
import * as tdCreditCard from './td-credit-card.js';
// v0.7.0 (R-1081 stage 4, PCC S388): five deposit-account layouts on one ledger reader.
import * as cibcChequing from './cibc-chequing.js';
import * as rbcChequing from './rbc-chequing.js';
import * as scotiabankChequing from './scotiabank-chequing.js';
import * as desjardinsChequing from './desjardins-chequing.js';
import * as laurentianChequing from './laurentian-chequing.js';

export { ParseError } from './common.js';
// v0.8.0 (PCC R-1116): a layout kept as data — one reader follows any stored description.
export {
  parseWithDescription, validateDescription, descriptionLeaks, describedFingerprint, printedConvention, withConvention,
  compilePattern, mustMatcher, DESCRIPTION_VERSION, SIGN_MODES, WRAP_MODES, DESCRIBED_DOCUMENT_TYPES, MAX_PATTERN_CHARS, INVESTMENT,
} from './described-layout.js';
// v0.9.0 (PCC R-1206): what an investment layout's description may say.
export { HOLDING_COLUMNS, TOTAL_COLUMNS, ACTIVITY_COLUMNS, HOLDING_WRAP_MODES } from './described-investment.js';

const MODULES = [
  simpliiChequing, simpliiLineOfCredit, simpliiCreditCard, pcCreditCard, tdLineOfCredit, tdCreditCard,
  cibcChequing, rbcChequing, scotiabankChequing, desjardinsChequing, laurentianChequing,
];

export const PARSERS = Object.freeze(Object.fromEntries(
  MODULES.map((m) => [m.ID, Object.freeze({ id: m.ID, fingerprint: m.FINGERPRINT, parse: m.parse })]),
));

export const PARSER_IDS = Object.freeze(MODULES.map((m) => m.ID));

export function registerParsers(registry) {
  for (const id of PARSER_IDS) registerFingerprint(registry, { ...PARSERS[id].fingerprint, must: [...PARSERS[id].fingerprint.must], mustNot: [...(PARSERS[id].fingerprint.mustNot || [])] });
  return registry;
}

export function createParserRegistry() {
  return registerParsers(createRegistry());
}

/**
 * Detect the layout of `pages` and parse it with the matching parser.
 * @param {string[][]} pages
 * @param {{ registry?: object }} [opts]  a registry to detect against (default: the six)
 * @returns {{ detection: object, statement: object|null }}
 */
export function parseDocument(pages, { registry = null } = {}) {
  const text = (pages || []).map((rows) => (rows || []).join('\n')).join('\n');
  const detection = detect(text, registry || createParserRegistry(), { pageCount: (pages || []).length });
  if (detection.outcome !== DETECT_OUTCOME.MATCH || !PARSERS[detection.id]) return { detection, statement: null };
  return { detection, statement: PARSERS[detection.id].parse(pages) };
}
