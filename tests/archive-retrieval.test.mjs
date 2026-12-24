import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyMemoryData, retrieveRelevantArchivedMemories } from '../memory-engine.js';

const row = (round, text, fields = {}) => ({ id: 'round-' + round, level: 0, roundRange: String(round),
    startMessageId: 2 * round - 2, endMessageId: 2 * round - 1, text, keywords: [], ...fields });
const clue = (extra = {}) => ({ kind: 'clue', name: '铜印', topic: '来历', state: '仍待核实', status: 'active',
    people: [], places: [], tags: [], evidence: '铜印仍待核实。', visibility: 'public', ...extra });
const relation = (extra = {}) => ({ from: '阿岚', to: '沈舟', kind: 'promise', topic: '归还玉佩',
    status: 'active', visibility: 'public', knownBy: [], evidence: '阿岚答应归还玉佩。', ...extra });
const place = (extra = {}) => ({ name: '旧渡口', region: '', aliases: [], kind: 'state', people: [], thread: '',
    stateKey: '通航', state: '停航', evidence: '旧渡口已经停航。', visibility: 'public', ...extra });
function fixture(archive) {
    const memory = createEmptyMemoryData();
    memory.archivePool = archive;
    memory.levels[0] = [];
    Object.defineProperty(memory, 'stateSync', { configurable: true, enumerable: true, get: () => ({
        archives: archive.filter(item => item.narrativeNotes?.length && !item.legacyFixture).map(item => ({
            version: 1, startMessageId: item.startMessageId, endMessageId: item.endMessageId,
            roundRange: item.roundRange, signature: item.id, processed: ['narrativeNotes'], narrativeNotes: item.narrativeNotes,
        })),
    }) });
    return memory;
}
async function search(memory, query, generationEnd = Infinity, topK = 20) {
    const details = [];
    const hits = await retrieveRelevantArchivedMemories({ enableRetrieval: true, retrievalTopK: topK }, memory, query,
        { skipNormalize: true, focusQuery: query, generationEnd, details });
    return { ids: hits.map(item => item.id), details };
}
const channels = [
    { name: 'narrative', query: '铜印', field: 'narrativeNotes', first: () => clue(),
        latest: () => clue({ visibility: 'private', state: '私下查明来历' }) },
    { name: 'relationship', query: '归还玉佩', field: 'relationNotes', first: () => relation(),
        latest: () => relation({ visibility: 'limited', status: 'ended' }) },
    { name: 'place state', query: '旧渡口', field: 'placeNotes', first: () => place(),
        latest: () => place({ state: '复航', kind: 'change', evidence: '旧渡口已经复航。' }) },
];

for (const channel of channels) {
    test(`${channel.name}: current public association can promote a summary without lexical matches`, async () => {
        const target = row(1, '商队沿着山路出发。', { [channel.field]: [channel.first()] });
        const memory = fixture([target, row(2, '城门已经关闭。')]);
        const before = structuredClone(memory), result = await search(memory, channel.query, 8, 1);
        assert.deepEqual(result.ids, ['round-1']);
        assert.match(result.details[0].reason, /图谱关联/);
        assert.ok(result.details[0].score >= 0.2);
        assert.deepEqual(memory, before);
        delete target[channel.field];
        assert.deepEqual((await search(memory, channel.query, 8, 1)).ids, []);
    });

    test(`${channel.name}: latest restricted or replaced association never boosts the old public note`, async () => {
        const memory = fixture([row(1, '商队沿着山路出发。', { [channel.field]: [channel.first()] }),
            row(2, '城门已经关闭。', { [channel.field]: [channel.latest()] })]);
        const result = await search(memory, channel.query, 8);
        assert.ok(!result.ids.includes('round-1'));
        assert.ok(!result.details.some(detail => detail.id === 'round-1' && /图谱关联/.test(detail.reason)));
        if (channel.name === 'place state') {
            assert.deepEqual(result.ids, ['round-2']);
            assert.match(result.details[0].reason, /图谱关联/);
        } else assert.deepEqual(result.ids, []);
    });

    test(`${channel.name}: future edits, restriction changes and reordered future records cannot affect cutoff`, async () => {
        const past = row(1, '商队沿着山路出发。', { [channel.field]: [channel.first()] });
        const future = row(3, '城门已经关闭。', { [channel.field]: [channel.latest()] });
        const memory = fixture([past, future]);
        const before = await search(memory, channel.query, 1);
        assert.deepEqual(before.ids, ['round-1']);
        Object.assign(future[channel.field][0], channel.first());
        future[channel.field][0].evidence = '未来修改不应改变历史检索';
        memory.archivePool.reverse();
        assert.deepEqual(await search(memory, channel.query, 1), before);
        future[channel.field] = [channel.latest()];
        assert.deepEqual(await search(memory, channel.query, 1), before);
        assert.ok(!(await search(memory, channel.query, 8)).ids.includes('round-1'));
    });
}

test('legacy L0 narrative association does not promote a summary', async () => {
    const memory = fixture([row(1, '商队沿着山路出发。', { narrativeNotes: [clue()], legacyFixture: true })]);
    assert.deepEqual((await search(memory, '铜印')).ids, []);
});

test('an in-place private narrative edit invalidates a previously public retrieval association', async () => {
    const note = clue(), memory = fixture([row(1, '商队沿着山路出发。', { narrativeNotes: [note] })]);
    assert.deepEqual((await search(memory, '铜印')).ids, ['round-1']);
    note.visibility = 'private';
    assert.deepEqual((await search(memory, '铜印')).ids, []);
    note.visibility = 'public';
    assert.deepEqual((await search(memory, '铜印')).ids, ['round-1']);
});

test('an in-place limited relationship edit invalidates a previously public retrieval association', async () => {
    const note = relation(), memory = fixture([row(1, '商队沿着山路出发。', { relationNotes: [note] })]);
    assert.deepEqual((await search(memory, '归还玉佩')).ids, ['round-1']);
    note.visibility = 'limited';
    assert.deepEqual((await search(memory, '归还玉佩')).ids, []);
});

test('a changed place stateKey only supersedes that specific state association', async () => {
    const memory = fixture([row(1, '商队沿着山路出发。', { placeNotes: [place()] }),
        row(2, '城门已经关闭。', { placeNotes: [place({ stateKey: '房门', state: '封闭', evidence: '旧渡口房门封闭。' })] })]);
    const result = await search(memory, '旧渡口');
    assert.ok(result.ids.includes('round-1'));
    assert.ok(result.ids.includes('round-2'));
});

test('public graph promotion still respects rawStart and active L0 exclusion', async () => {
    const target = row(1, '商队沿着山路出发。', { narrativeNotes: [clue()] }), memory = fixture([target]);
    const details = [];
    assert.deepEqual(await retrieveRelevantArchivedMemories({ enableRetrieval: true }, memory, '铜印',
        { skipNormalize: true, rawStart: 1, details }), []);
    memory.levels[0] = [target];
    assert.deepEqual((await search(memory, '铜印')).ids, []);
    assert.deepEqual(details, []);
});

test('a public hit at the same source turn cannot authorize a not-yet-known narrative matter', async () => {
    const memory = fixture([row(1, '商队沿着山路出发。', { narrativeNotes: [
        clue({ name: '银锁', topic: '锁孔', evidence: '银锁仍未打开。' }),
        clue({ name: '玉盒', topic: '内容', state: '第5天才得知内容', knownAt: '第5天', evidence: '第5天才得知玉盒内容。' }),
    ], postStateSnapshot: { time: '第1天', characters: {}, todosAndPromises: [] } })]);
    const result = await search(memory, '银锁 玉盒', 1);
    assert.deepEqual(result.ids, ['round-1']);
    assert.match(result.details[0].reason, /图谱关联：银锁/);
    assert.doesNotMatch(result.details[0].reason, /玉盒/);
    assert.equal(result.details[0].score, 0.2);
});

test('a public sibling sharing an endpoint cannot authorize a private-entry relationship association', async () => {
    const memory = fixture([row(1, '私密归档的普通片段。', { visibility: 'private', relationNotes: [relation()] }),
        { ...row(1, '商队沿着山路出发。'), id: 'public-sibling' }]);
    const result = await search(memory, '归还玉佩', 1);
    assert.deepEqual(result.ids, []);
});
