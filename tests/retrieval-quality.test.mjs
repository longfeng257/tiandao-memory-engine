import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, createEmptyMemoryData, retrieveRelevantArchivedMemories } from '../memory-engine.js';
import { embedArchivedRawVectors, retrieveRawExcerpts } from '../raw-vectors.js';

const queries = [
    { query: '铜钥匙藏在南岸哪个位置？', relevantId: 'key-hidden' },
    { query: '银铃藏在什么地方？', relevantId: 'bell-hidden' },
    { query: '林遥什么时候归还蓝色药瓶？', relevantId: 'bottle-return' },
];

function qualityAtThree(rankings) {
    let recall = 0;
    let reciprocalRank = 0;
    for (const { ids, relevantId } of rankings) {
        const rank = ids.indexOf(relevantId);
        if (rank >= 0) {
            recall++;
            reciprocalRank += 1 / (rank + 1);
        }
    }
    return { recallAtThree: recall / rankings.length, mrrAtThree: reciprocalRank / rankings.length };
}

function createL0Fixture() {
    const memory = createEmptyMemoryData();
    memory.levels[0] = [];
    memory.archivePool = [
        { id: 'key-hidden', level: 0, roundRange: '1', startMessageId: 0, endMessageId: 1,
            text: '守卫把铜钥匙藏在南岸木箱里，只有林遥知晓。', keywords: ['铜钥匙', '南岸', '木箱'] },
        { id: 'key-handed-over', level: 0, roundRange: '2', startMessageId: 2, endMessageId: 3,
            text: '守卫把铜钥匙交给北塔巡逻队保管。', keywords: ['铜钥匙', '北塔', '保管'] },
        { id: 'box-bell', level: 0, roundRange: '3', startMessageId: 4, endMessageId: 5,
            text: '南岸木箱中放着一只银铃。', keywords: ['南岸', '木箱', '银铃'] },
        { id: 'bell-hidden', level: 0, roundRange: '4', startMessageId: 6, endMessageId: 7,
            text: '银铃藏在旧船舱的暗格里。', keywords: ['银铃', '旧船舱', '暗格'] },
        { id: 'bottle-return', level: 0, roundRange: '5', startMessageId: 8, endMessageId: 9,
            text: '林遥承诺在冬至前归还蓝色药瓶。', keywords: ['林遥', '冬至', '蓝色药瓶'] },
        { id: 'bottle-return-red', level: 0, roundRange: '6', startMessageId: 10, endMessageId: 11,
            text: '林遥在夏至前归还红色药瓶。', keywords: ['林遥', '夏至', '红色药瓶'] },
    ];
    return memory;
}

function createRawFixture() {
    const settings = { ...DEFAULT_SETTINGS, enabled: true, vectorRawMemory: true, useEmbeddingApi: true,
        embeddingApiUrl: 'https://example.invalid/retrieval-quality', embeddingApiKey: 'fixture-key',
        embeddingModel: 'fixture-vector', retrievalTopK: 3, autoHideOldMessages: false };
    const memory = createEmptyMemoryData();
    const chat = [
        '守卫把铜钥匙藏在南岸木箱里，只有林遥知晓。',
        '守卫把铜钥匙交给北塔巡逻队保管。',
        '银铃藏在旧船舱的暗格里。',
        '银色钥匙放在旧船舱桌面。',
        '林遥承诺在冬至前归还蓝色药瓶。',
        '林遥在夏至前归还红色药瓶。',
    ].map(mes => ({ is_user: false, mes }));
    memory.archivePool = chat.map((_, index) => ({ id: 'raw-round-' + index, level: 0,
        roundRange: String(index + 1), startMessageId: index, endMessageId: index, text: '归档原文' }));
    memory.levels[0] = memory.archivePool.slice();
    memory.lastProcessedMessageId = chat.length - 1;
    memory.lastProcessedRound = chat.length;
    return { settings, memory, chat };
}

function vectorFor(text) {
    const value = String(text).toLowerCase();
    if (value.includes('铜钥匙藏在南岸木箱') || value.includes('铜钥匙藏在南岸哪个位置')) return [1, 0];
    if (value.includes('铜钥匙交给北塔')) return [0.8, 0.6];
    if (value.includes('银铃藏在旧船舱') || value.includes('银铃藏在什么地方')) return [0, 1];
    if (value.includes('银色钥匙放在旧船舱')) return [0.6, 0.8];
    if (value.includes('林遥承诺在冬至前归还蓝色药瓶') || value.includes('林遥什么时候归还蓝色药瓶')) return [0.6, 0.8];
    if (value.includes('林遥在夏至前归还红色药瓶')) return [0.5, 0.866];
    return [0, 1];
}

function mockEmbeddingApi(t) {
    return t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body);
        const inputs = Array.isArray(body.input) ? body.input : [body.input];
        return new Response(JSON.stringify({ data: inputs.map((input, index) => ({ index, embedding: vectorFor(input) })) }));
    });
}

test('L0 retrieval keeps labeled relevant memories in the top three', async () => {
    const memory = createL0Fixture();
    const settings = { ...DEFAULT_SETTINGS, enableRetrieval: true, retrievalTopK: 3, vectorRawMemory: false };
    const rankings = [];
    for (const item of queries) {
        const selected = await retrieveRelevantArchivedMemories(settings, memory, item.query,
            { skipNormalize: true, focusQuery: item.query });
        rankings.push({ ids: selected.map(result => result.id), relevantId: item.relevantId });
    }
    const metrics = qualityAtThree(rankings);
    assert.equal(metrics.recallAtThree, 1);
    assert.ok(metrics.mrrAtThree >= 0.8, JSON.stringify(rankings));
});

test('raw-vector retrieval keeps labeled relevant excerpts in the top three with deterministic embeddings', async t => {
    const { settings, memory, chat } = createRawFixture();
    const mock = mockEmbeddingApi(t);
    assert.equal(await embedArchivedRawVectors(settings, memory, chat), chat.length);
    const rawQueries = [
        { query: '铜钥匙藏在南岸哪个位置？', relevantId: 'raw-0' },
        { query: '银铃藏在什么地方？', relevantId: 'raw-2' },
        { query: '林遥什么时候归还蓝色药瓶？', relevantId: 'raw-4' },
    ];
    const rankings = [];
    for (const item of rawQueries) {
        const selected = await retrieveRawExcerpts(settings, memory, item.query,
            { chat, rawStart: chat.length, generationEnd: chat.length - 1 });
        rankings.push({ ids: selected.map(result => result.id), relevantId: item.relevantId });
    }
    const metrics = qualityAtThree(rankings);
    assert.equal(metrics.recallAtThree, 1);
    assert.ok(metrics.mrrAtThree >= 0.8, JSON.stringify(rankings));
    assert.equal(mock.mock.callCount(), 4);
});
