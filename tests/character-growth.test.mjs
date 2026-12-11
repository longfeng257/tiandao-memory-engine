import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CHARACTER_MEMORY_RULES, normalizeGrowth, normalizeGrowthRemovals, mergeGrowth,
    normalizeCharacterMemory, formatCharacterGrowth,
} from '../character-memory.js';

const growth = (extra = {}) => ({
    key: '对导师的信任', dimension: 'relationship', target: '导师-1',
    state: '先核实命令，再决定是否执行', evidence: '明确表示今后会先核实命令。', ...extra,
});
const selector = ({ key, dimension, target }) => ({ key, dimension, ...(target ? { target } : {}) });
const growthSeries = (count, start = 0) => Array.from({ length: count }, (_, index) => growth({
    key: '判断-' + (start + index), dimension: 'cognition', target: '', sourceRound: 1,
}));
const invalidRemovals = [
    null, {}, '对导师的信任', 1, true,
    [null], ['对导师的信任'], [[]], [{}],
    [{ dimension: 'cognition' }], [{ key: '判断' }],
    [{ key: '', dimension: 'cognition' }], [{ key: '  ', dimension: 'cognition' }],
    [{ key: 1, dimension: 'cognition' }], [{ key: ['判断'], dimension: 'cognition' }],
    [{ key: '判断', dimension: '__proto__' }], [{ key: '判断', dimension: 'constructor' }],
    [{ key: '判断', dimension: ['cognition'] }], [{ key: '判断', dimension: null }],
    [{ key: '信任', dimension: 'relationship' }], [{ key: '信任', dimension: 'relationship', target: '' }],
    [{ key: '信任', dimension: 'relationship', target: '  ' }],
    [{ key: '信任', dimension: 'relationship', target: 1 }],
    [{ key: '信任', dimension: 'relationship', target: ['导师-1'] }],
    [{ key: '判断', dimension: 'cognition', target: '导师-1' }],
    [{ key: '判断', dimension: 'cognition', target: null }],
    [{ key: '判断', dimension: 'cognition', state: '新判断' }],
    [{ key: '判断', dimension: 'cognition', evidence: '依据' }],
    [{ key: '判断', dimension: 'cognition', sourceRound: 7 }],
    [{ key: '判断', dimension: 'cognition', execute: 'delete all' }],
    [{ key: '判'.repeat(101), dimension: 'cognition' }],
    [{ key: '信任', dimension: 'relationship', target: '师'.repeat(101) }],
    Array.from({ length: 101 }, () => ({ key: '判断', dimension: 'cognition' })),
];

test('growth removal selectors normalize exact identities and deduplicate only matching dimensions, targets and keys', () => {
    assert.deepEqual(normalizeGrowthRemovals(undefined, { strict: true }), []);
    assert.deepEqual(normalizeGrowthRemovals([], { strict: true }), []);
    assert.deepEqual(normalizeGrowthRemovals([
        { key: ' 判断 ', dimension: 'cognition' },
        { key: '判断', dimension: 'cognition', target: '  ' },
        { key: '判断', dimension: 'values' },
        { key: '信任', dimension: 'relationship', target: ' 导师-1 ' },
        { key: '信任', dimension: 'relationship', target: '导师-2' },
        { key: '服从', dimension: 'relationship', target: '导师-1' },
    ], { strict: true }), [
        { key: '判断', dimension: 'cognition', target: '' },
        { key: '判断', dimension: 'values', target: '' },
        { key: '信任', dimension: 'relationship', target: '导师-1' },
        { key: '信任', dimension: 'relationship', target: '导师-2' },
        { key: '服从', dimension: 'relationship', target: '导师-1' },
    ]);
});

test('growth removal selectors reject invalid types, fields and oversized identities without truncating a deletion', () => {
    for (const invalid of invalidRemovals) {
        assert.throws(() => normalizeGrowthRemovals(invalid, { strict: true }), /角色成长删除/);
    }
    const valid = selector(growth());
    assert.deepEqual(normalizeGrowthRemovals(null), []);
    assert.deepEqual(normalizeGrowthRemovals([valid, { ...valid, sourceRound: 100 }]), [
        { ...valid, target: '导师-1' },
    ]);
    const stored = mergeGrowth([], [growth({ key: '判'.repeat(100) })], 1);
    assert.throws(() => mergeGrowth(stored, [], 2, [{ ...selector(stored[0]), key: '判'.repeat(101) }]));
    assert.equal(stored.length, 1);
});

test('growthRemove is always strictly checked by character normalization and never enters persisted character memory', () => {
    for (const strict of [false, true]) {
        for (const invalid of invalidRemovals) {
            assert.throws(() => normalizeCharacterMemory({ growthRemove: invalid }, { strict }), /角色成长删除/);
        }
        const fact = growth({ sourceRound: 3 });
        const normalized = normalizeCharacterMemory({ importance: 'supporting', growth: [fact], growthRemove: [selector(fact)] }, { strict });
        assert.deepEqual(normalized, { importance: 'supporting', growth: [fact] });
        assert.deepEqual(normalizeCharacterMemory({ growthRemove: [selector(fact)] }, { strict }), {});
        assert.equal(Object.hasOwn(normalized, 'growthRemove'), false);
    }
});

test('growth removes duplicate or superseded keys before replacing one complete current state', () => {
    const original = growth({ sourceRound: 1 });
    const duplicate = growth({ key: '导师信任的旧重复项', sourceRound: 2 });
    const independent = growth({ key: '对导师的服从', state: '不再盲目服从', sourceRound: 2 });
    const previous = [original, duplicate, independent];
    const incoming = [growth({ state: '愿意听取解释', evidence: '导师主动提供了证据。', sourceRound: 999 })];
    const removals = [selector(original), selector(duplicate), selector(duplicate)];
    const before = structuredClone({ previous, incoming, removals });
    const next = mergeGrowth(previous, incoming, 7, removals);
    assert.equal(next.length, 2);
    assert.deepEqual(next.find(item => item.key === incoming[0].key), { ...incoming[0], sourceRound: 7 });
    assert.deepEqual(next.find(item => item.key === independent.key), independent);
    assert.equal(next.some(item => item.key === duplicate.key), false);
    assert.deepEqual({ previous, incoming, removals }, before);
    const replacement = growth({ key: '师徒信任', state: '有证据时愿意合作', evidence: '双方共同查证了争议命令。' });
    const renamed = mergeGrowth(next, [replacement], 8, [selector(original)]);
    assert.deepEqual(renamed, [independent, { ...replacement, sourceRound: 8 }]);
});

test('growth keeps one current entry per exact identity through repeated updates and exact duplicate inputs', () => {
    let facts = [growth({ state: '旧状态', sourceRound: 1 }), growth({ state: '较新状态', sourceRound: 2 })];
    assert.equal(mergeGrowth(facts, []).length, 1);
    for (let round = 3; round <= 30; round++) {
        const current = growth({ state: '当前选择 ' + round, evidence: '本次明确决定 ' + round, sourceRound: 999 });
        facts = mergeGrowth(facts, [growth({ state: '同批较早决定' }), current], round);
        assert.deepEqual(facts, [{ ...current, sourceRound: round }]);
    }
});

test('growth omission and empty updates retain every fact not explicitly selected for removal', () => {
    const previous = mergeGrowth([], [growth(), growth({ target: '姐姐-1' })], 3);
    const remove = [selector(previous[0])];
    for (const incoming of [undefined, []]) {
        assert.deepEqual(mergeGrowth(previous, incoming, 8), previous);
        assert.deepEqual(mergeGrowth(previous, incoming, 8, remove), [previous[1]]);
        assert.deepEqual(mergeGrowth(previous, incoming, 8, [{ ...remove[0], key: '不存在的方面' }]), previous);
        assert.deepEqual(mergeGrowth(previous, incoming, 8, previous.map(selector)), []);
    }
    assert.deepEqual(mergeGrowth(undefined, undefined, 1, remove), []);
});

test('growth precise removal preserves other objects, aspects and dimensions even when prose is identical', () => {
    const previous = mergeGrowth([], [
        growth(), growth({ target: '姐姐-1' }), growth({ key: '对导师的服从' }),
        growth({ dimension: 'cognition', target: '' }), growth({ dimension: 'values', target: '' }),
    ], 2);
    const expected = previous.slice(1);
    assert.deepEqual(mergeGrowth(previous, [], 5, [selector(previous[0])]), expected);
    assert.deepEqual(mergeGrowth(previous, [], 5, [{ ...selector(previous[0]), target: '导师-2' }]), previous);
    const rewordedKey = growth({ key: '信任导师' });
    const next = mergeGrowth(previous, [rewordedKey], 5);
    assert.equal(next.length, previous.length + 1);
    assert.deepEqual(mergeGrowth(next, [], 6, [selector(rewordedKey)]), previous);
});

test('growth singleton dimensions still require their stored canonical key for an exact removal', () => {
    const facts = mergeGrowth([], [growth({ key: '成年', dimension: 'lifeStage', target: '' }),
        growth({ key: '机械存在', dimension: 'nature', target: '' })], 4);
    assert.deepEqual(facts.map(item => item.key), ['lifeStage', 'nature']);
    assert.deepEqual(mergeGrowth(facts, [], 5, [{ key: '成年', dimension: 'lifeStage' }]), facts);
    assert.deepEqual(mergeGrowth(facts, [], 5, [{ key: 'lifeStage', dimension: 'lifeStage' }]), [facts[1]]);
});

test('growth source rounds come from the caller and unchanged state plus evidence retain their provenance', () => {
    const established = mergeGrowth([], [growth({ sourceRound: 999 })], 3);
    assert.equal(established[0].sourceRound, 3);
    const repeated = growth({ sourceRound: 888 });
    assert.deepEqual(mergeGrowth(established, [repeated], 9), established);
    assert.deepEqual(mergeGrowth(established, [repeated], 9, [selector(repeated)]), established);
    const changedState = mergeGrowth(established, [growth({ state: '愿意一起调查', sourceRound: 999 })], 10);
    assert.equal(changedState[0].sourceRound, 10);
    const changedEvidence = mergeGrowth(established, [growth({ evidence: '再次明确承诺先核查。', sourceRound: 999 })], 11);
    assert.equal(changedEvidence[0].sourceRound, 11);
    const loaded = JSON.parse(JSON.stringify(established));
    assert.deepEqual(mergeGrowth(loaded, [repeated], 12), established);
    assert.equal(mergeGrowth([], [growth({ sourceRound: 999 })])[0].sourceRound, 0);
});

test('growth invalid commands reject the whole batch without changing any inputs', () => {
    const previous = Object.freeze(mergeGrowth([], [growth()], 3).map(Object.freeze));
    const incoming = Object.freeze([Object.freeze(growth({ state: '新状态' }))]);
    const validRemoval = selector(previous[0]);
    for (const invalid of invalidRemovals) {
        const before = JSON.stringify({ previous, incoming, invalid });
        assert.throws(() => mergeGrowth(previous, incoming, 4, invalid));
        assert.equal(JSON.stringify({ previous, incoming, invalid }), before);
    }
    assert.throws(() => mergeGrowth(previous, incoming, 4, [validRemoval, { ...validRemoval, target: 42 }]));
    for (const invalid of [null, {}, '新状态', [growth({ state: '' })], [growth({ dimension: ['relationship'] })], [growth(), growth({ evidence: '' })]]) {
        const before = JSON.stringify({ previous, invalid });
        assert.throws(() => mergeGrowth(previous, invalid, 4, [validRemoval]));
        assert.equal(JSON.stringify({ previous, invalid }), before);
    }
    assert.deepEqual(normalizeGrowth([growth({ dimension: ['relationship'] })]), []);
});

test('formatted growth exposes its aspect key and preserves the existing UI fields', () => {
    const fact = growth({ sourceRound: 8 });
    assert.deepEqual(formatCharacterGrowth({ growth: [fact] }, { '导师-1': { canonicalName: '沈先生' } }), [{
        key: fact.key, label: '关系与信任 · 沈先生', state: fact.state, evidence: fact.evidence, sourceRound: 8,
    }]);
});

test('stored growth retains every valid entry while strict commands keep the 100-entry default', () => {
    const facts = growthSeries(125);
    assert.deepEqual(normalizeGrowth(facts), facts);
    assert.deepEqual(normalizeCharacterMemory({ growth: facts }).growth, facts);
    assert.deepEqual(normalizeGrowth(facts, { strict: true, maxEntries: Infinity }), facts);
    assert.deepEqual(normalizeCharacterMemory({ growth: facts }, { strict: true, maxGrowthEntries: Infinity }).growth, facts);
    assert.throws(() => normalizeGrowth(facts, { strict: true }), /100/);
    assert.throws(() => normalizeCharacterMemory({ growth: facts }, { strict: true }), /100/);
    assert.deepEqual(normalizeGrowth(facts.slice(0, 100), { strict: true }), facts.slice(0, 100));
    const invalidTail = [...facts, growth({ evidence: '' })];
    assert.deepEqual(normalizeGrowth(invalidTail), facts);
    assert.throws(() => normalizeGrowth(invalidTail, { strict: true, maxEntries: Infinity }), /剧情依据/);
    assert.throws(() => normalizeCharacterMemory({ growth: invalidTail }, { strict: true, maxGrowthEntries: Infinity }), /剧情依据/);
    assert.throws(() => normalizeCharacterMemory({ growth: facts, growthRemove: facts.map(selector) }, {
        strict: true, maxGrowthEntries: Infinity,
    }), /角色成长删除/);
    const formatted = formatCharacterGrowth({ growth: facts });
    assert.equal(formatted.length, facts.length);
    assert.deepEqual(formatted.at(-1), { key: facts.at(-1).key, label: '认知与判断',
        state: facts.at(-1).state, evidence: facts.at(-1).evidence, sourceRound: 1 });
});

test('growth accumulates beyond 100 identities without evicting previous facts or new facts', () => {
    const first = mergeGrowth([], growthSeries(100), 1);
    const next = mergeGrowth(first, growthSeries(25, 100), 2);
    assert.equal(next.length, 125);
    assert.deepEqual(next.slice(0, 100), first);
    assert.deepEqual(next.slice(100), growthSeries(25, 100).map(entry => ({ ...entry, sourceRound: 2 })));
    const additional = growth({ key: next.at(-1).key, dimension: 'values', target: '' });
    const appended = mergeGrowth(next, [additional], 3);
    assert.equal(appended.length, 126);
    assert.deepEqual(appended.slice(0, -1), next);
    assert.deepEqual(appended.at(-1), { ...additional, sourceRound: 3 });
});

test('growth updates and precisely removes tail identities beyond entry 100', () => {
    const previous = growthSeries(125);
    const incoming = { ...previous.at(-1), state: '遇到分歧时共同查证', evidence: '双方约定今后共同核实。', sourceRound: 999 };
    const next = mergeGrowth(previous, [incoming], 8, [selector(previous[120])]);
    assert.equal(next.length, 124);
    assert.deepEqual(next.slice(0, 120), previous.slice(0, 120));
    assert.equal(next.some(entry => entry.key === previous[120].key), false);
    assert.deepEqual(next.at(-1), { ...incoming, sourceRound: 8 });
    assert.deepEqual(mergeGrowth(next, [], 9, [selector(incoming)]), next.slice(0, -1));
    assert.deepEqual(previous, growthSeries(125));
});

test('omitted and empty growth commands preserve all accumulated entries beyond 100', () => {
    const previous = growthSeries(125);
    for (const incoming of [undefined, []]) {
        assert.deepEqual(mergeGrowth(previous, incoming, 8), previous);
        assert.deepEqual(mergeGrowth(previous, incoming, 8, [selector(previous.at(-1))]), previous.slice(0, -1));
        assert.deepEqual(mergeGrowth(previous, incoming, 8, previous.slice(0, 100).map(selector)), previous.slice(100));
    }
});

test('101-entry update and removal commands reject atomically even when identities repeat', () => {
    const previous = Object.freeze(growthSeries(125).map(Object.freeze));
    const before = JSON.stringify(previous);
    for (const incoming of [growthSeries(101, 200), Array(101).fill(previous[0])]) {
        assert.throws(() => mergeGrowth(previous, incoming, 8, [selector(previous.at(-1))]), /100/);
        assert.equal(JSON.stringify(previous), before);
    }
    for (const removals of [previous.slice(0, 101).map(selector), Array(101).fill(selector(previous.at(-1)))]) {
        assert.throws(() => mergeGrowth(previous, [{ ...previous[0], state: '新判断' }], 8, removals), /100/);
        assert.equal(JSON.stringify(previous), before);
    }
});

test('growth instructions require concise replacement states and explicit precise removal commands', () => {
    for (const rule of ['简洁当前状态', '整体替换旧状态', '不逐轮追加', '一句简短、可核对的事实或短对话', 'growthRemove', '不按相似文案猜测合并',
        '全部清空也须逐项列出 selector', 'sourceRound 由插件记录']) assert.ok(CHARACTER_MEMORY_RULES.includes(rule), rule);
});
