/**
 * describe.test.js — v0.8.0 (PCC R-1116): the describe step, replayed through a scripted port. Zero
 * live calls. The made-up line of credit is the parsers' test layout.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  runDescribeAgent, checkDescription, DESCRIBE_OUTCOME, DESCRIBE_TOOL, DESCRIBE_SYSTEM_PROMPT, describeTools,
} from '../src/index.js';
import { LOC_PAGES, LOC_DESCRIPTION } from '../../../utilities/statement-parsers/test/described-fixtures.js';

/** The reading the layout agent verified, as the agent writes it (holders named, its own descriptions). */
function verifiedReading({ sense = 1 } = {}) {
  const s = (n) => Math.round(sense * n * 100) / 100;
  return {
    issuer: 'EXAMPLE BANK', documentType: 'line-of-credit', currency: 'CAD',
    period: { start: '2026-10-16', end: '2026-11-15' },
    sections: [{
      identity: { accountNumber: '····4321', holders: ['HOLDER-1'], label: null },
      period: null,
      opening: { balance: s(5000), printed: true },
      closing: { balance: s(5734.1), printed: true },
      items: [
        { date: '2026-10-20', effectiveDate: null, description: 'PAYMENT - THANK YOU', amount: s(-500), runningBalance: null, page: 1, sequence: 0, category: null },
        { date: '2026-10-28', effectiveDate: null, description: 'CHEQUE 102', amount: s(1200), runningBalance: null, page: 1, sequence: 1, category: null },
        { date: '2026-11-15', effectiveDate: null, description: 'INTEREST CHARGE TO NOV 15', amount: s(34.1), runningBalance: null, page: 2, sequence: 2, category: null },
      ],
      positions: null,
    }],
    ignored: [],
  };
}

const modelInput = (d) => { const { version, issuer, documentType, ...rest } = d; return rest; };
const usage = { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.05 };
const reply = (input, id = 'd-1') => ({ stopReason: 'tool_use', toolUses: [{ id, name: DESCRIBE_TOOL, input }], text: null, usage });
function scriptedPort(replies) {
  const requests = [];
  return { requests, propose: async (req) => { requests.push({ ...req, messages: [...req.messages] }); return replies.shift(); } };
}
const run = (port, statement = verifiedReading()) => runDescribeAgent({
  pages: LOC_PAGES, statement, institution: 'Example Bank', documentType: 'line-of-credit', model: port,
});

describe('the describe step', () => {
  test('a right description is proven in one call; the institution and type are the person\'s, not the model\'s', async () => {
    const port = scriptedPort([reply({ ...modelInput(LOC_DESCRIPTION) })]);
    const r = await run(port);
    assert.equal(r.outcome, DESCRIBE_OUTCOME.DESCRIBED);
    assert.equal(r.description.issuer, 'Example Bank');
    assert.equal(r.description.documentType, 'line-of-credit');
    assert.equal(r.description.version, 1);
    assert.equal(r.sense, 1);
    assert.equal(r.statement.sections[0].items.length, 3);
    assert.equal(r.usage.calls, 1);
    const req = port.requests[0];
    assert.equal(req.system, DESCRIBE_SYSTEM_PROMPT);
    assert.deepEqual(req.tools.map((t) => t.name), [DESCRIBE_TOOL]);
    // the model sees the rows and the verified reading, never a holder's name from the reading
    const sent = req.messages[0].content.map((b) => b.text).join('\n');
    assert.ok(sent.includes('INTEREST CHARGE'));
    assert.ok(!/"holders"/.test(sent));
  });

  test('a description reading the other sense is proven, and says so (sense −1)', async () => {
    const r = await run(scriptedPort([reply(modelInput(LOC_DESCRIPTION))]), verifiedReading({ sense: -1 }));
    assert.equal(r.outcome, DESCRIBE_OUTCOME.DESCRIBED);
    assert.equal(r.sense, -1);
  });

  test('a wrong description goes back with its failures named; the corrected one passes', async () => {
    const wrong = { ...modelInput(LOC_DESCRIPTION), lowers: ['^REFUND'] };
    const port = scriptedPort([reply(wrong, 'd-1'), reply(modelInput(LOC_DESCRIPTION), 'd-2')]);
    const r = await run(port);
    assert.equal(r.outcome, DESCRIBE_OUTCOME.DESCRIBED);
    assert.equal(r.usage.calls, 2);
    assert.match(r.rounds[0].failures[0], /does not reconcile/);
    const feedback = port.requests[1].messages.at(-1).content.map((b) => b.text).join('\n');
    assert.match(feedback, /Fix exactly these/);
  });

  test('a description carrying the account\'s digits or a year is refused, never kept', async () => {
    const leaky = { ...modelInput(LOC_DESCRIPTION), must: ['Personal Line of Credit Statement', 'Account number: ····4321'] };
    const port = scriptedPort([reply(leaky), reply(leaky), reply(leaky)]);
    const r = await run(port);
    assert.equal(r.outcome, DESCRIBE_OUTCOME.EXHAUSTED);
    assert.ok(r.failures.some((f) => /four or more digits|account number/.test(f)));
    assert.equal(r.description, null);
  });

  test('a must phrase not printed on the document is refused (the next statement would not be recognised)', () => {
    const c = checkDescription({ ...LOC_DESCRIPTION, must: ['Personal Line of Credit Statement', 'Mortgage Summary Page'] }, LOC_PAGES, verifiedReading());
    assert.equal(c.ok, false);
    assert.match(c.failures[0], /is not printed on this document/);
  });

  test('a line read on the wrong date is named', () => {
    const want = verifiedReading();
    want.sections[0].items[1].date = '2026-10-29';
    const c = checkDescription(LOC_DESCRIPTION, LOC_PAGES, want);
    assert.equal(c.ok, false);
    assert.match(c.failures.join('\n'), /line 2 reads 2026-10-28/);
  });

  test('the spend cap is checked before a call; no tool call stops the loop', async () => {
    const r1 = await runDescribeAgent({ pages: LOC_PAGES, statement: verifiedReading(), institution: 'Example Bank', documentType: 'line-of-credit', model: scriptedPort([]), options: { maxUsd: 0 } });
    assert.equal(r1.outcome, DESCRIBE_OUTCOME.BUDGET);
    assert.equal(r1.usage.calls, 0);
    const r2 = await run(scriptedPort([{ stopReason: 'end_turn', toolUses: [], text: 'no', usage }]));
    assert.equal(r2.outcome, DESCRIBE_OUTCOME.NO_OUTPUT);
  });

  test('the tool is strict and carries no strict-unsupported keyword', () => {
    const [t] = describeTools();
    assert.equal(t.strict, true);
    const bad = [];
    const walk = (n) => { if (Array.isArray(n)) n.forEach(walk); else if (n && typeof n === 'object') for (const [k, v] of Object.entries(n)) { if (['minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'pattern'].includes(k) && typeof v !== 'object') bad.push(k); walk(v); } };
    walk(t.inputSchema);
    assert.deepEqual(bad, []);
    // every object lists exactly its properties as required (strict), and "pattern" survives as a property name
    const objects = [];
    const collect = (n) => { if (Array.isArray(n)) n.forEach(collect); else if (n && typeof n === 'object') { if (n.type === 'object') objects.push(n); Object.values(n).forEach(collect); } };
    collect(t.inputSchema);
    for (const o of objects) assert.deepEqual([...o.required].sort(), Object.keys(o.properties).sort());
    assert.deepEqual(Object.keys(t.inputSchema.properties.period.properties), ['pattern']);
  });
});
