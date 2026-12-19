/**
 * investment.test.js — v0.9.0 (PCC R-1206): the agent over an investment statement. The verifier proves
 * the holdings to the share; the describe step is proven the same way. Scripted port, zero live calls.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  verifyProposal, FAILURE, checkDescription, runDescribeAgent, describeTools, DESCRIBE_OUTCOME, DESCRIBE_TOOL,
  DESCRIBE_INVESTMENT_SYSTEM_PROMPT, SYSTEM_PROMPT, tools,
} from '../src/index.js';
import { parseWithDescription } from '../../../utilities/statement-parsers/src/index.js';
import {
  MAPLE_PAGES, MAPLE_DESCRIPTION, NORTH_PAGES, NORTH_DESCRIPTION, PRAIRIE_PAGES, PRAIRIE_DESCRIPTION,
} from '../../../utilities/statement-parsers/test/investment-fixtures.js';

const LAYOUTS = [['MAPLE', MAPLE_PAGES, MAPLE_DESCRIPTION], ['NORTH', NORTH_PAGES, NORTH_DESCRIPTION], ['PRAIRIE', PRAIRIE_PAGES, PRAIRIE_DESCRIPTION]];
/** The reading as the model would write it: holders named, changed by `f`. */
const reading = (pages, d, f = () => {}) => {
  const s = structuredClone(parseWithDescription(pages, d));
  s.sections.forEach((x) => { x.identity.holders = ['HOLDER-1']; });
  f(s);
  return s;
};
const codes = (r) => r.failures.map((x) => x.code);

describe('the verifier on an investment reading', () => {
  for (const [name, pages, d] of LAYOUTS) {
    test(`${name}: a right reading passes`, () => assert.deepEqual(verifyProposal(reading(pages, d), { pages }).failures, []));
    test(`${name}: one share too many fails`, () => {
      const r = verifyProposal(reading(pages, d, (s) => { s.sections[0].positions.closing[0].quantity += 1; }), { pages });
      assert.ok(codes(r).includes(FAILURE.HOLDINGS_DO_NOT_PROVE), JSON.stringify(r.failures));
    });
  }
  test('a cost that is nowhere on the page fails, though nothing else can tell', () => {
    const r = verifyProposal(reading(NORTH_PAGES, NORTH_DESCRIPTION, (s) => { s.sections[0].positions.closing[1].bookCost = 8051; }), { pages: NORTH_PAGES });
    assert.deepEqual(codes(r), [FAILURE.HOLDING_NOT_IN_SOURCE]);
    assert.match(r.failures[0].message, /HARBOUR PIPELINES": bookCost 8051/);
  });
  test('an investment reading with no holdings object fails; so does activity on no line', () => {
    assert.ok(codes(verifyProposal(reading(NORTH_PAGES, NORTH_DESCRIPTION, (s) => { s.sections[0].positions = null; }), { pages: NORTH_PAGES })).includes(FAILURE.NO_HOLDINGS));
    const r = verifyProposal(reading(MAPLE_PAGES, MAPLE_DESCRIPTION, (s) => { s.sections[2].positions.activity[0].sequence = 9; }), { pages: MAPLE_PAGES });
    assert.match(r.failures[0].message, /is no item's/);
  });
});

const modelInput = (d) => { const { version, issuer, documentType, closingFromLastBalance, ...rest } = structuredClone(d); return rest; };
const usage = { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.05 };
function scriptedPort(inputs) {
  const requests = [];
  return { requests, propose: async (req) => { requests.push({ ...req, messages: [...req.messages] }); return { stopReason: 'tool_use', toolUses: [{ id: `d-${requests.length}`, name: DESCRIBE_TOOL, input: inputs.shift() }], text: null, usage }; } };
}

describe('the describe step on an investment layout', () => {
  for (const [name, pages, d] of LAYOUTS) {
    test(`${name}: the description is proven in one call, under the investment prompt and tool`, async () => {
      const port = scriptedPort([modelInput(d)]);
      const r = await runDescribeAgent({ pages, statement: reading(pages, d), institution: d.issuer, documentType: 'investment', model: port });
      assert.equal(r.outcome, DESCRIBE_OUTCOME.DESCRIBED, JSON.stringify(r.failures));
      assert.deepEqual(r.description, structuredClone(d));
      assert.equal(port.requests[0].system, DESCRIBE_INVESTMENT_SYSTEM_PROMPT);
      const sent = port.requests[0].messages[0].content.map((b) => b.text).join('\n');
      assert.ok(sent.includes('"sharesMoved"') && !/"holders"/.test(sent));
    });
    test(`${name}: off by one share from the verified reading is refused`, () => {
      const c = checkDescription(structuredClone(d), pages, reading(pages, d, (s) => { s.sections[0].positions.closing[0].quantity -= 1; }));
      assert.equal(c.ok, false);
      assert.match(c.failures.join('\n'), /quantity reads/);
    });
  }

  test('a dividend described as a purchase goes back with the line named, and the right one passes', async () => {
    const wrong = modelInput(NORTH_DESCRIPTION);
    wrong.investment.kinds = wrong.investment.kinds.map((k) => (k.kind === 'dividend' ? { ...k, kind: 'interest' } : k));
    const r = await runDescribeAgent({
      pages: NORTH_PAGES, statement: reading(NORTH_PAGES, NORTH_DESCRIPTION), institution: 'Northgate Direct', documentType: 'investment',
      model: scriptedPort([wrong, modelInput(NORTH_DESCRIPTION)]),
    });
    assert.equal(r.outcome, DESCRIBE_OUTCOME.DESCRIBED);
    assert.match(r.rounds[0].failures.join('\n'), /line 3 reads 2026-12-15 interest/);
  });

  test('a field nobody defined, or one left out, is refused: a shared layout carries nothing unseen', async () => {
    const extra = { ...modelInput(NORTH_DESCRIPTION), note: 'HOLDER-1 holds this' };
    const short = modelInput(NORTH_DESCRIPTION);
    delete short.investment.holdings.wrap;
    const r = await runDescribeAgent({
      pages: NORTH_PAGES, statement: reading(NORTH_PAGES, NORTH_DESCRIPTION), institution: 'Northgate Direct', documentType: 'investment',
      model: scriptedPort([extra, short, modelInput(NORTH_DESCRIPTION)]),
    });
    assert.equal(r.outcome, DESCRIBE_OUTCOME.DESCRIBED);
    assert.match(r.rounds[0].failures.join(), /\/note .*not in the model/);
    assert.match(r.rounds[1].failures.join(), /holdings\/wrap/);
    assert.equal(r.description.note, undefined);
  });

  test('a ticker the description does not capture is named', () => {
    const d = structuredClone(MAPLE_DESCRIPTION);
    d.investment.holdings.symbol = null;
    const c = checkDescription(d, MAPLE_PAGES, reading(MAPLE_PAGES, MAPLE_DESCRIPTION));
    assert.match(c.failures.join('\n'), /symbol reads "", the verified reading is "MTS520"/);
  });

  test('an account the description never reaches is named', () => {
    const d = structuredClone(MAPLE_DESCRIPTION);
    d.accountNumber.pattern = '^Your Maple Registered [A-Za-z]+ (\\d[\\d ]*)$';
    const c = checkDescription(d, MAPLE_PAGES, reading(MAPLE_PAGES, MAPLE_DESCRIPTION));
    assert.equal(c.ok, false);
  });
});

describe('what the model is given', () => {
  const unions = (schema) => { let n = 0; const walk = (x) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === 'object') { if (Array.isArray(x.type) || x.anyOf) n += 1; Object.values(x).forEach(walk); } }; walk(schema); return n; };
  test('a cash account keeps its strict tools, with no holdings to fill; the investment ones are too large to be strict', () => {
    for (const type of ['chequing', 'credit-card', 'line-of-credit']) {
      const [propose] = tools(type);
      assert.equal(propose.strict, true);
      assert.deepEqual(propose.inputSchema.properties.sections.items.properties.positions, { type: 'null' });
      assert.equal(describeTools(type)[0].strict, true);
    }
    for (const type of ['investment', null]) {
      const [propose] = tools(type);
      assert.equal(propose.strict, false);
      assert.ok(propose.inputSchema.properties.sections.items.properties.positions.properties.closing);
    }
    assert.equal(describeTools('investment')[0].strict, false);
    for (const set of [tools('chequing'), describeTools()]) assert.ok(set.reduce((n, t) => n + unions(t.inputSchema), 0) <= 16);
  });
  test('every object of the investment tool is closed and complete', () => {
    const walk = (x) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === 'object') { if (x.type === 'object') { assert.equal(x.additionalProperties, false); assert.deepEqual([...x.required].sort(), Object.keys(x.properties).sort()); } Object.values(x).forEach(walk); } };
    walk(describeTools('investment')[0].inputSchema);
  });
  test('a cash layout keeps its own tool, with no investment field', () => {
    assert.equal(describeTools('chequing')[0].inputSchema.properties.investment, undefined);
    assert.equal(describeTools('investment')[0].inputSchema.properties.closingFromLastBalance, undefined);
  });
  test('the reading rules say a dividend moves no shares', () => assert.ok(/it moves no shares/.test(SYSTEM_PROMPT)));
});
