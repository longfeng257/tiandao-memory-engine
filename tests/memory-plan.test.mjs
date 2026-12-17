import test from 'node:test';
import assert from 'node:assert/strict';
import { planMemoryInjections } from '../memory-plan.js';

const item = (kind, tokens, extra = {}) => ({ kind, tokens, ...extra });

test('unknown host capacity preserves every injection and reports that no automatic omission occurred', () => {
    const source = [item('history', 900), item('narrative', 100)];
    const before = structuredClone(source);
    const plan = planMemoryInjections(source, { contextSize: undefined, rawTokens: 200 });
    assert.equal(plan.budget.source, 'unknown');
    assert.equal(plan.budget.confidence, 'none');
    assert.equal(plan.historyOmitted, false);
    assert.deepEqual(plan.omitted, []);
    assert.deepEqual(plan.included.map(candidate => candidate.kind), ['history', 'narrative']);
    assert.deepEqual(source, before);
});

test('adaptive plan reserves host capacity, protects required ledger and prioritizes history over supplemental hints', () => {
    const plan = planMemoryInjections([
        item('narrative', 40), item('history', 80, { roundRange: '1-8' }),
        item('ledger', 100), item('state_protocol', 50), item('place', 20),
    ], { contextSize: 2048, rawTokens: 1200 });
    assert.equal(plan.budget.inputTargetTokens, Math.floor(2048 * 0.65));
    assert.ok(plan.included.some(candidate => candidate.kind === 'ledger'));
    assert.ok(plan.included.some(candidate => candidate.kind === 'state_protocol'));
    assert.equal(plan.historyOmitted, true);
    assert.ok(plan.omitted.some(candidate => candidate.kind === 'history' && candidate.roundRange === '1-8'));
    assert.ok(plan.budget.overflowTokens >= 0);
});

test('soft budget selection is deterministic and only omits optional candidates that do not fit', () => {
    const entries = [item('world', 60), item('facts', 45), item('detail', 30), item('ledger', 25)];
    const a = planMemoryInjections(entries, { contextSize: 2048, rawTokens: 1250 });
    const b = planMemoryInjections(entries, { contextSize: 2048, rawTokens: 1250 });
    assert.deepEqual(a.included.map(candidate => candidate.kind), b.included.map(candidate => candidate.kind));
    assert.deepEqual(a.omitted, b.omitted);
    assert.ok(a.included.some(candidate => candidate.kind === 'ledger'));
    assert.ok(a.included.some(candidate => candidate.kind === 'facts'));
    assert.ok(a.omitted.some(candidate => candidate.kind === 'world'));
    assert.ok(a.omitted.every(candidate => candidate.reason));
});
