import test from 'node:test';
import assert from 'node:assert/strict';
import {
    applyStateChanges, buildInjectedMemoryPrompt, createEmptyMemoryData, mergeStateLedger,
    normalizeMemoryData, recordStateLedger, rollbackLiveState,
} from '../memory-engine.js';

const writers = {
    全量: (ledger, characters, round, text, options) => mergeStateLedger(ledger, { characters }, round, text, undefined, options),
    增量: (ledger, characters, round, text, options) => applyStateChanges(ledger,
        { version: 1, baseRound: round - 1, changes: { characters } }, round, text, options),
};
const mother = { importance: 'supporting', importanceReason: '约好下周寄来家谱', named: false, location: '香港' };
const presence = info => [info.present, info.lastSeenRound];

for (const [mode, write] of Object.entries(writers)) {
    test(mode + '新人物缺少出场信息时视为场外，明确值生效，旧人物按原档和唯一别名续写', () => {
        const before = { characters: { 林舟: { aliases: ['阿舟'] }, 阿月: { present: false, lastSeenRound: 1 } } };
        const ledger = write(before, {
            苏晚的母亲: mother,
            苏晚: { importance: 'core', importanceReason: '负责寻回家谱', named: true, present: true },
            林舟的母亲: { ...mother, present: false },
            阿舟: { location: '客栈' }, 阿月: { location: '港口' },
        }, 3, '苏晚提到母亲一直住在香港，约好下周寄来家谱。');
        const people = ledger.characters;
        assert.deepEqual(presence(people.苏晚的母亲), [false, 0]);
        assert.deepEqual(presence(people.林舟的母亲), [false, 0]);
        assert.deepEqual(presence(people.苏晚), [true, 3]);
        assert.deepEqual(presence(people.林舟), [true, 3]);
        assert.deepEqual(presence(people.阿月), [false, 1]);
        assert.doesNotMatch(buildInjectedMemoryPrompt({ stateLedger: ledger }), /苏晚的母亲|林舟的母亲/);
        const next = write(ledger, { 苏晚的母亲: { canonicalName: '梁静', named: true }, 苏晚: { location: '客栈' } }, 4);
        assert.deepEqual(presence(next.characters.苏晚的母亲), [false, 0]);
        assert.deepEqual(presence(next.characters.苏晚), [true, 4]);
    });

    test(mode + '场景确认抵达和重逢时刷新出场轮次，离场保留，回滚恢复旧值', () => {
        const memory = createEmptyMemoryData();
        memory.stateLedger.characters.苏晚 = { present: true, location: '客栈' };
        const advance = (roundNumber, text, characters = {}) => {
            const ledger = write(memory.stateLedger, characters, roundNumber, text, { primaryName: '苏晚', sceneMemory: true });
            assert.ok(recordStateLedger(memory, { roundNumber, endMessageId: 2 * roundNumber - 1 }, ledger));
            return presence(memory.stateLedger.characters.苏晚的母亲);
        };
        assert.deepEqual(advance(1, '苏晚的母亲在信里说要来客栈。', { 苏晚的母亲: mother }), [false, 0]);
        assert.deepEqual(advance(2, '苏晚的母亲走进客栈。'), [true, 2]);
        assert.deepEqual(advance(3, '苏晚的母亲离开客栈。'), [false, 2]);
        assert.deepEqual(advance(4, '苏晚的母亲回来了。'), [true, 4]);
        assert.deepEqual(advance(5, '雨停了。'), [true, 4]);
        const restored = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
        assert.ok(rollbackLiveState(restored, 6));
        assert.deepEqual(presence(restored.stateLedger.characters.苏晚的母亲), [false, 2]);
        assert.ok(rollbackLiveState(restored, 2));
        assert.deepEqual(presence(restored.stateLedger.characters.苏晚的母亲), [false, 0]);
    });

    test(mode + '称呼省略沿用，改称整段替换，显式空字符串撤销且重复清除不刷新轮次', () => {
        const original = '林舟自称「本少爷」；阿策称林舟「少爷」';
        const changed = '林舟自称「本少爷」；阿策称林舟「家主」';
        let ledger = { characters: { 林舟: { addressing: original, addressingRound: 1, aliases: ['阿舟'] } } };
        for (const [round, update, expected, stamp] of [
            [2, { location: '客栈' }, original, 1], [3, { addressing: changed }, changed, 3],
            [4, { addressing: '' }, '', 4], [5, { addressing: '' }, '', 4],
        ]) {
            ledger = write(ledger, { 阿舟: update }, round);
            assert.equal(ledger.characters.林舟.addressing, expected);
            assert.equal(ledger.characters.林舟.addressingRound, stamp);
        }
    });
}
