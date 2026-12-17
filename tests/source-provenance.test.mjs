import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSourceProvenance } from '../source-provenance.js';

const entry = (round, text) => ({ id: 'l0-' + round, level: 0, roundRange: String(round),
    startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, text });

test('source provenance is stable for an unchanged complete ordered L0 range', () => {
    const archive = [entry(1, '初遇'), entry(2, '渡口停航'), entry(3, '修复渡船')];
    const first = buildSourceProvenance(archive, '1-3');
    assert.ok(first);
    assert.deepEqual(first.sourceIds, ['l0-1', 'l0-2', 'l0-3']);
    assert.match(first.sourceSignature, /^l0-v1:[0-9a-f]{16}$/);
    assert.deepEqual(buildSourceProvenance(archive.slice().reverse(), '1-3'), first);
});

test('source provenance rejects gaps and changes when a surviving source is edited or replaced', () => {
    const archive = [entry(1, '初遇'), entry(2, '渡口停航'), entry(3, '修复渡船')];
    const initial = buildSourceProvenance(archive, '1-3');
    assert.equal(buildSourceProvenance([archive[0], archive[2]], '1-3'), null);
    const edited = structuredClone(archive);
    edited[1].text = '渡口重新通航';
    assert.notEqual(buildSourceProvenance(edited, '1-3').sourceSignature, initial.sourceSignature);
    const replaced = structuredClone(archive);
    replaced[1].id = 'replacement';
    assert.notEqual(buildSourceProvenance(replaced, '1-3').sourceSignature, initial.sourceSignature);
});
