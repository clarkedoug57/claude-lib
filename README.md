# claude-lib

The shared library for the Claude framework projects. One repository, one version number, pinned by each app as a git dependency (`github:clarkedoug57/claude-lib#v<version>`). It holds code and synthetic fixtures only: no state, no secrets, no data.

## The three kinds, and the one rule

Every package declares its **class** in its own `package.json` under `claudeLib.class`. The class decides what a package may import:

| Class | Lives in | May import |
|---|---|---|
| `agent` — a model chooses the next step | `agents/` | services, utilities |
| `service` — owns I/O or state behind a contract, declares its ports | `services/` | utilities, ports |
| `utility` — pure, proven by fixtures, knows nothing about any app | `utilities/` | utilities |
| `port` — an interface only, no code that runs | `ports/` | nothing |
| `adapter` — implements a port for one store | `adapters/store/` | ports, utilities |

Imports that point upward fail the test suite. So does any dependency outside this repository (a bare import that is not a `node:` builtin). The guard is `guards/importDirection.js`; its proof is `test/import-direction.test.js`, which runs it over the real tree and over a planted violation.

## Packages

- `utilities/statement-core` — the period reconciliation gate: opening balance plus the signed items must equal the closing balance, per-position quantities likewise. Extracted from Portfolio Command Center (R-589). Sign normalisation is the caller's job; the library never sees an app's transaction vocabulary.
- `utilities/statement-model` — the canonical Statement / AccountSection / LineItem as a JSON Schema, a validator over it (no dependencies, by rule), and the strict-tool schema generated from it (R-591).
- `utilities/statement-detect` — layout detection over extracted text: a fingerprint registry (must / mustNot / version), the no-text-layer signal (100 characters per page), and the 1 / 0 / 2+ rule. An app registers the fingerprints for the parsers it owns (R-591).
- `utilities/statement-fixtures` — the staged-fixture format, the redaction rule (holders, listed names, Interac counterparties, account numbers, transfer references; amounts and merchant strings kept), the residual scan that refuses a leak, and the negative fixture for a document that is not a statement (R-591).
- `utilities/statement-parsers` — six deterministic parsers, one per layout, each registered by fingerprint and each returning a canonical Statement that has already validated and reconciled to the cent: Simplii chequing, Simplii personal line of credit, Simplii Cash Back Visa, PC World Elite Mastercard, TD line of credit, TD Cash Back Visa. A parser takes the extractor's rows per page — the same rows a staged fixture stores — and never guesses: an unplaceable dated amount row, a missing header or a balance that does not chain is a `ParseError` naming the page and row. The Simplii ledgers take an item's sign from the running-balance delta and refuse a printed amount that disagrees with it (R-593). Since v0.7.0 five more, the deposit accounts of CIBC, RBC, Scotiabank, Desjardins and Laurentian Bank, on one ledger reader (`deposit-ledger.js`): a line's sign is the one assignment that makes the printed balance change, so a balance printed after a run of lines (RBC) still proves every sign, and two assignments that fit are refused. The money rule reads the French-Canadian figure ("135 138.90"), and the layout agent's verifier reads it the same way. Their fixtures are written by hand from published samples of each layout, with every holder, number and amount made up (PCC R-1081). Since v0.8.0 a layout can also be kept as DATA (`described-layout.js`): a JSON description — where the period, account number and transaction table are, which rows open and close it, how a line's sign is known (from the balance, as printed, or by the words of the lines that lower it) — that one reader follows under the same contract. A description is shared, so `descriptionLeaks` refuses one carrying an account number, a holder's name or a run of four or more digits (PCC R-1116).
- `utilities/number` — the numeric helpers every app rewrites until they are lifted: `num` (a number from anything, never NaN), `numOrNull` (a printed figure or null for the vendor spellings of nothing), `round2` / `round2OrNull` / `cents`, `clamp`, `median`, `parseNum`. Lifted from Portfolio Command Center, where `round2` had been defined in 24 places before R-714 made it one (R-718).
- `utilities/local-date` — what day it is in ONE named zone, whatever clock the code runs on: `localDate(zone)` gives `todayISO`, `dateISO`, `daysAgoISO`, `todayParts` for that zone, and the module exports exact zone-free arithmetic on dates already written down (`addDaysISO`, `ymd`, `toMs`, `daysBetween`, `monthOf`, `monthNumberOf`, `ymFromParts`, `ymdFromParts`). The zone is the app's, named once; the library never reads the machine's. From PCC's R-673, where ~85 sites had read "today" off the UTC clock (R-718).
- `utilities/currency` — `toBaseCurrency(amount, currency, rate, { foreign })`: the one conversion rule into an app's base currency; the foreign code is the caller's, never guessed (R-718).
- `utilities/page-all` — `pageAll(build, { pageSize, orderBy })`: read a range-paged query to completion, page by page until a short page, throwing the database's message on a failed page. Written for PostgREST's silent 1,000-row cap; any builder with `.order()` / `.range()` returning `{ data, error }` fits (R-718).
- `agents/statement-layout` — the layout agent: given a document no fingerprint recognised, propose a Statement whose every section balances, list every unused row with a reason, or say plainly that this is not a statement. The model sits behind a `ModelPort` the app supplies; the verifier (schema, arithmetic, coverage, identity) is code, never the model. Tests replay recorded right AND wrong proposals with zero live calls (R-591). Since v0.6.0 the caller states `source.defaultCurrency` (an ISO code): a document that names no currency — a bare "$" — takes it; the library names no country's currency. Since v0.8.0 a second step, `runDescribeAgent`: after a verified reading, the model writes the layout's description and the code proves it — readable, holding nothing of one person's, recognisable by its `must` phrases, and reading the same document back to the verified reading line for line, to the cent — before an app keeps it (PCC R-1116).
- `ports/statement-store` — what a statement lifecycle asks an app for, in domain terms: find a statement by its document hash, find the prior records for an account and period, capture and supersede the items they own, record the statement, insert its items with their owner, write the closing anchor, reconcile, restore. Which methods are load-bearing and which degrade is declared here (R-592).
- `services/statement-lifecycle` — the lifecycle every statement type shares, in one fixed order: dedup by document (a match means re-import, never skip), capture judgment before the wipe, statement = gospel across every source, one record per account and period reused when held, items carrying ownership, the closing anchor, reconciliation. A load-bearing failure restores the capture and is reported, never thrown. `bundleFromStatement` projects a canonical Statement onto the bundle the lifecycle takes; an unresolved account is refused, never guessed (R-592).
- `adapters/store/memory` — an in-memory StatementStore: the lifecycle's own proof and any app's test double. Every staged fixture imports through it on every `npm test` — chequing, credit card, line of credit — and re-imports without duplicating, which is the proof that the lifecycle belongs to no app and no statement type (R-592).

## The lifecycle, and who owns what

An app implements `StatementStore` once, against its own tables. From then on every parser it adds — hand-written or staged from a layout-agent fixture — gets the identical dedup, supersession, ownership, anchor and reconciliation, because the ORDER lives in the service and the app's store cannot be called out of it. The service never reads an item, never derives a period, never names a table. What is investment-specific (positions, symbol resolution, holdings) stays inside the app's `insertItems`; what is universal is not the app's to re-implement.

## Fixtures

`fixtures/<issuer>/<document-type>.json` are staged by a human decision — through an app's Statement lab, or from a parser's own output proven against the lab's earlier reading of the same document — redacted by construction, and re-proven on every `npm test`: each validates against the model, balances per section through the gate, passes the verifier against its own raw rows, and carries no redaction residual. A fixture that names a parser in its provenance is that parser's specification: the parser must reproduce it byte for byte from the fixture's own raw rows, and every other parser must refuse them. A fixture that names none is the specification for a parser not yet written. `fixtures/verdicts/` holds the documents the agent must keep refusing.

## Running the tests

```
npm test
```

Node's built-in runner (`node --test`), no dependencies. Every `test/**/*.js` under the root and under each package runs.

## Versioning

Tags are the versions apps pin (`v0.1.0`, `v0.2.0`, `v0.3.0`, `v0.3.1`, `v0.4.0`, `v0.4.1`, `v0.5.0`). A change to any package bumps the root version; the consuming app's pin is a deliberate reconciliation, never a silent bump.
