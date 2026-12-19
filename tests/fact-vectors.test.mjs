import test from 'node:test';
import assert from 'node:assert/strict';
import { applyFactChanges, editFact, deleteFact, getActiveFacts, normalizeFactVectors } from '../long-term-memory.js';
import { embedLongTermFactVectors, retrieveLongTermFacts, pruneFactVectors, getFactVectorStats } from '../fact-vectors.js';

const source = (round = 1) => ({ kind: 'summary', roundRange: String(round), startMessageId: round * 2 - 2,
    endMessageId: round * 2 - 1, signature: 'source-' + round });
function fixture(name = 'test') {
    const settings = { longTermMemory: true, useEmbeddingApi: true, vectorRawMemory: false,
        embeddingApiUrl: 'https://example.invalid/' + name, embeddingApiKey: 'mock-key', embeddingModel: 'mock-vector' };
    const memory = { longTermFacts: { version: 1, revisions: [] }, factVectors: [] };
    applyFactChanges(memory, [{ op: 'add', text: '阿岚怕水，因为童年在旧渡口落水。', subjects: ['阿岚'], storyTime: '童年' }], source());
    return { settings, memory };
}
function assertStats(settings, memory, expected) {
    const before = structuredClone(memory), vectors = memory?.factVectors, facts = memory?.longTermFacts;
    const stats = getFactVectorStats(settings, memory);
    assert.deepEqual(stats, expected);
    assert.equal(stats.usable + stats.pending + stats.stale, stats.total);
    assert.deepEqual(memory, before, 'statistics must not mutate stored memory');
    assert.equal(memory?.factVectors, vectors, 'statistics must not replace or prune the vector cache');
    assert.equal(memory?.longTermFacts, facts, 'statistics must not replace fact history');
}

function mockVectors(t, callback = () => {}) {
    return t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body);
        await callback(body);
        const input = Array.isArray(body.input) ? body.input : [body.input];
        return new Response(JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [1, 0] })) }));
    });
}

test('fact vector stats report empty and unindexed public facts without fetching', t => {
    const { settings, memory } = fixture('stats-empty');
    const mock = t.mock.method(globalThis, 'fetch', () => assert.fail('statistics must not fetch'));
    for (const empty of [undefined, null, {}]) {
        assertStats(settings, empty, { stored: 0, usable: 0, pending: 0, stale: 0, total: 0 });
    }
    applyFactChanges(memory, [{ op: 'add', text: '银铃的真实身份必须保密。', visibility: 'private' }], source(2));
    for (const cache of [undefined, null, {}, []]) {
        memory.factVectors = cache;
        assertStats(settings, memory, { stored: 0, usable: 0, pending: 1, stale: 0, total: 1 });
    }
    assert.equal(mock.mock.callCount(), 0);
});

for (const change of ['model', 'service']) {
    test('fact vector stats retain stored embeddings but become stale after a ' + change + ' change', async t => {
        const { settings, memory } = fixture('stats-' + change);
        const mock = mockVectors(t);
        assert.equal(await embedLongTermFactVectors(settings, memory), 1);
        assert.match(memory.factVectors[0].model, /^fact-v1:[0-9a-f]{16}$/);
        const current = { stored: 1, usable: 1, pending: 0, stale: 0, total: 1 };
        assertStats(settings, memory, current);
        settings.embeddingApiUrl = '  ' + settings.embeddingApiUrl + '/embeddings///  ';
        assertStats(settings, memory, current);
        for (const flag of ['longTermMemory', 'useEmbeddingApi', 'vectorRawMemory']) {
            settings[flag] = false;
            assertStats(settings, memory, current);
        }
        if (change === 'model') settings.embeddingModel = 'different-vector-model';
        else settings.embeddingApiUrl = 'https://example.invalid/different-service';
        assertStats(settings, memory, { stored: 1, usable: 0, pending: 0, stale: 1, total: 1 });
        assert.equal(mock.mock.callCount(), 1, 'statistics must not request embeddings');
    });
}

test('fact vector stats reflect edits, privacy and deletion without pruning old embeddings', async t => {
    const { settings, memory } = fixture('stats-revisions');
    const fact = getActiveFacts(memory)[0];
    const mock = mockVectors(t);
    assert.equal(await embedLongTermFactVectors(settings, memory), 1);
    editFact(memory, fact.id, { text: '阿岚已经克服怕水，能独自游泳。' });
    assertStats(settings, memory, { stored: 1, usable: 0, pending: 0, stale: 1, total: 1 });
    editFact(memory, fact.id, { visibility: 'private' });
    assertStats(settings, memory, { stored: 1, usable: 0, pending: 0, stale: 0, total: 0 });
    editFact(memory, fact.id, { visibility: 'public' });
    assertStats(settings, memory, { stored: 1, usable: 0, pending: 0, stale: 1, total: 1 });
    deleteFact(memory, fact.id);
    assertStats(settings, memory, { stored: 1, usable: 0, pending: 0, stale: 0, total: 0 });
    assert.equal(mock.mock.callCount(), 1, 'statistics must not request embeddings');
});

test('fact vector stats count mixed public states and any matching duplicate without modifying frozen caches', async t => {
    const { settings, memory } = fixture('stats-mixed');
    applyFactChanges(memory, [
        { op: 'add', text: '银铃来自旧渡口。' },
        { op: 'add', text: '北岸守卫认识摆渡人。' },
    ], source(2));
    const mock = mockVectors(t);
    assert.equal(await embedLongTermFactVectors(settings, memory, { maxFacts: 2 }), 2);
    const [current, revised] = getActiveFacts(memory);
    editFact(memory, revised.id, { text: '银铃来自北岸。' });
    const entry = memory.factVectors.find(vector => vector.factId === current.id);
    memory.factVectors.push(
        { ...entry, revisionId: 'previous-revision' },
        { ...entry, sig: 'previous-signature' },
        { ...entry, model: 'legacy-unscoped-model' },
        { ...entry, factId: 'no-longer-active', embedding: [0, 0] },
    );
    for (const vector of memory.factVectors) {
        Object.freeze(vector.embedding);
        Object.freeze(vector);
    }
    Object.freeze(memory.factVectors);
    Object.freeze(memory);
    assertStats(settings, memory, { stored: 6, usable: 1, pending: 1, stale: 1, total: 3 });
    assert.equal(mock.mock.callCount(), 1, 'statistics must not request embeddings');
});

test('fact vector stats require matching scope, revision, signature and valid nonempty embeddings', async t => {
    const { settings, memory } = fixture('stats-invalid');
    const mock = mockVectors(t);
    assert.equal(await embedLongTermFactVectors(settings, memory), 1);
    const entry = memory.factVectors[0];
    for (const patch of [{ revisionId: 'previous-revision' }, { sig: 'previous-signature' }, { model: settings.embeddingModel }]) {
        memory.factVectors = [{ ...entry, ...patch }];
        assertStats(settings, memory, { stored: 1, usable: 0, pending: 0, stale: 1, total: 1 });
    }
    for (const patch of [
        { dim: 0, embedding: [] }, { dim: 3 }, { dim: 2.5 },
        { dim: 4097, embedding: Array(4097).fill(0) },
        { embedding: null }, { embedding: [1, NaN] }, { embedding: [1, Infinity] },
        { embedding: [1, null] }, { embedding: [1, '0'] },
    ]) {
        memory.factVectors = [null, {}, { ...entry, ...patch }];
        assertStats(settings, memory, { stored: 0, usable: 0, pending: 0, stale: 1, total: 1 });
    }
    assert.equal(mock.mock.callCount(), 1, 'statistics must not request embeddings');
});

test('facts embed independently of the raw recall switch and retain complete long text', async t => {
    const { settings, memory } = fixture('full-text');
    const fact = getActiveFacts(memory)[0];
    const longText = '阿岚的渡口经历：' + '在旧渡口救起落水伙伴。'.repeat(130);
    editFact(memory, fact.id, { text: longText });
    const mock = mockVectors(t, body => {
        assert.equal(body.input.length, 1);
        assert.ok(body.input[0].includes(longText));
        assert.equal(body.input[0].length, longText.length + '\n童年\n阿岚'.length);
    });
    assert.equal(await embedLongTermFactVectors(settings, memory), 1);
    assert.equal(memory.factVectors.length, 1);
    assert.equal(await embedLongTermFactVectors(settings, memory), 0);
    assert.equal(mock.mock.callCount(), 1);
});

test('switching services with the same model ignores old semantic scores and rebuilds fact indexes', async t => {
    const { settings, memory } = fixture('service-a');
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        const body = JSON.parse(options.body), batch = Array.isArray(body.input);
        calls.push({ url, batch, model: body.model });
        const embedding = batch && url.includes('service-b') ? [0, 1] : [1, 0];
        return new Response(JSON.stringify({ data: [{ index: 0, embedding }] }));
    });
    assert.equal(await embedLongTermFactVectors(settings, memory), 1);
    const oldScope = memory.factVectors[0].model;
    settings.embeddingApiUrl = 'https://example.invalid/service-b';
    assert.deepEqual(await retrieveLongTermFacts(settings, memory, '星际航线', { allowEmbedding: true }), []);
    assert.equal(await embedLongTermFactVectors(settings, memory), 1);
    assert.notEqual(memory.factVectors[0].model, oldScope);
    assert.deepEqual(memory.factVectors[0].embedding, [0, 1]);
    assert.deepEqual(normalizeFactVectors(memory.factVectors), memory.factVectors);
    assert.deepEqual(await retrieveLongTermFacts(settings, memory, '星际航线', { allowEmbedding: true }), []);
    assert.equal(calls.filter(call => call.batch && call.url.includes('service-b')).length, 1);
    assert.ok(calls.every(call => call.model === 'mock-vector'));
});

test('legacy unscoped fact indexes are ignored until rebuilt and normalized endpoints reuse the index', async t => {
    const { settings, memory } = fixture('legacy-scope');
    const fact = getActiveFacts(memory)[0];
    memory.factVectors = [{ factId: fact.id, revisionId: fact.revisionId, sig: fact.signature,
        model: settings.embeddingModel, dim: 2, embedding: [1, 0] }];
    const mock = mockVectors(t);
    assert.deepEqual(await retrieveLongTermFacts(settings, memory, '星际航线', { allowEmbedding: true }), []);
    assert.equal(await embedLongTermFactVectors(settings, memory), 1);
    const rebuilt = structuredClone(memory.factVectors);
    assert.equal((await retrieveLongTermFacts(settings, memory, '星际航线', { allowEmbedding: true })).length, 1);
    settings.embeddingApiUrl = '  ' + settings.embeddingApiUrl + '/embeddings///  ';
    assert.equal(await embedLongTermFactVectors(settings, memory), 0);
    assert.deepEqual(memory.factVectors, rebuilt);
    assert.equal(mock.mock.callCount(), 2);
});

test('fact model changes invalidate an otherwise matching service index', async t => {
    const { settings, memory } = fixture('model-change');
    const mock = mockVectors(t);
    assert.equal(await embedLongTermFactVectors(settings, memory), 1);
    const oldScope = memory.factVectors[0].model;
    settings.embeddingModel = 'different-vector-model';
    assert.equal(await embedLongTermFactVectors(settings, memory), 1);
    assert.notEqual(memory.factVectors[0].model, oldScope);
    assert.equal(mock.mock.callCount(), 2);
});

test('offline facts search includes unindexed facts and does not fetch for preview', async t => {
    const { settings, memory } = fixture('offline');
    const mock = t.mock.method(globalThis, 'fetch', () => assert.fail('preview must not fetch'));
    const facts = await retrieveLongTermFacts(settings, memory, '阿岚为什么怕水');
    assert.equal(facts.length, 1);
    assert.match(facts[0].text, /旧渡口/);
    assert.equal(mock.mock.callCount(), 0);
});

test('a character name alone does not retrieve unrelated facts during small talk', async t => {
    const { settings, memory } = fixture('small-talk');
    applyFactChanges(memory, [{ op: 'add', text: '阿岚继承了母亲留下的青铜信物。', subjects: ['阿岚'] }], source(2));
    assert.deepEqual(await retrieveLongTermFacts({ ...settings, useEmbeddingApi: false }, memory, '阿岚，晚餐吃面吗？'), []);
    mockVectors(t);
    await embedLongTermFactVectors(settings, memory);
    assert.deepEqual(await retrieveLongTermFacts(settings, memory, '阿岚，晚餐吃面吗？', { allowEmbedding: true }), []);
    const relevant = await retrieveLongTermFacts({ ...settings, useEmbeddingApi: false }, memory, '阿岚的继承信物是什么？');
    assert.equal(relevant.length, 1);
    assert.match(relevant[0].text, /青铜信物/);
});

test('failed embeddings preserve facts and fall back to lexical search', async t => {
    const { settings, memory } = fixture('failed');
    const before = JSON.stringify(memory.longTermFacts);
    t.mock.method(globalThis, 'fetch', async () => new Response('offline', { status: 503 }));
    assert.equal(await embedLongTermFactVectors(settings, memory), 0);
    assert.equal(JSON.stringify(memory.longTermFacts), before);
    assert.equal((await retrieveLongTermFacts(settings, memory, '怕水', { allowEmbedding: true })).length, 1);
});

for (const change of ['edit', 'delete', 'switch', 'service']) {
    test('late fact embeddings are discarded after ' + change, async t => {
        const { settings, memory } = fixture('late-' + change);
        const fact = getActiveFacts(memory)[0];
        let valid = true;
        mockVectors(t, () => {
            if (change === 'edit') editFact(memory, fact.id, { text: '阿岚已经克服怕水，能独自游泳。' });
            if (change === 'delete') deleteFact(memory, fact.id);
            if (change === 'switch') valid = false;
            if (change === 'service') settings.embeddingApiUrl = 'https://example.invalid/new-service';
        });
        assert.equal(await embedLongTermFactVectors(settings, memory, { canCommit: () => valid }), 0);
        assert.deepEqual(memory.factVectors, []);
    });
}

test('fact indexes prune deleted and revised entries while keeping matching vectors', async t => {
    const { settings, memory } = fixture('prune');
    mockVectors(t);
    await embedLongTermFactVectors(settings, memory);
    assert.equal(pruneFactVectors(memory).length, 1);
    editFact(memory, getActiveFacts(memory)[0].id, { text: '阿岚已经克服怕水。' });
    assert.equal(pruneFactVectors(memory).length, 0);
});

test('a historical generation sees the earlier fact value rather than its later correction', async t => {
    const { settings, memory } = fixture('historical');
    const fact = getActiveFacts(memory)[0];
    applyFactChanges(memory, [{ op: 'update', id: fact.id, text: '阿岚已经克服怕水。' }], source(3));
    mockVectors(t);
    await embedLongTermFactVectors(settings, memory);
    const earlier = await retrieveLongTermFacts(settings, memory, '阿岚怕水', { generationEnd: 1 });
    assert.equal(earlier.length, 1);
    assert.match(earlier[0].text, /童年.*落水/);
    const current = await retrieveLongTermFacts(settings, memory, '阿岚怕水');
    assert.match(current[0].text, /已经克服/);
});

test('private facts are neither sent to the embedding service nor injected as public memories', async t => {
    const { settings, memory } = fixture('private');
    editFact(memory, getActiveFacts(memory)[0].id, { visibility: 'private' });
    const mock = mockVectors(t);
    assert.equal(await embedLongTermFactVectors(settings, memory), 0);
    assert.deepEqual(await retrieveLongTermFacts(settings, memory, '阿岚怕水'), []);
    assert.equal(mock.mock.callCount(), 0);
});

for (const restriction of ['private', 'delete']) {
    test(`historical retrieval cannot bypass later manual ${restriction} with a cached public vector`, async t => {
        const { settings, memory } = fixture('historical-manual-' + restriction);
        const fact = getActiveFacts(memory)[0];
        const mock = mockVectors(t);
        assert.equal(await embedLongTermFactVectors(settings, memory), 1);
        memory.lastProcessedMessageId = 5;
        memory.lastProcessedRound = 3;
        if (restriction === 'private') editFact(memory, fact.id, { visibility: 'private' });
        else deleteFact(memory, fact.id);
        assert.equal(memory.factVectors.length, 1, 'exercise the old, unpruned public cache');
        assert.deepEqual(await retrieveLongTermFacts(settings, memory, '阿岚怕水',
            { generationEnd: 1, allowEmbedding: true }), []);
        assert.equal(mock.mock.callCount(), 1, 'restricted history must not request query embeddings');
        assert.deepEqual(pruneFactVectors(memory), []);
    });
}

test('an aborted fact query releases its waiter and never commits results', async t => {
    const { settings, memory } = fixture('cancel-query');
    let finish;
    const waiting = new Promise(resolve => { finish = resolve; });
    t.mock.method(globalThis, 'fetch', async () => { await waiting; return new Response(JSON.stringify({ data: [{ embedding: [1, 0] }] })); });
    const controller = new AbortController();
    const query = retrieveLongTermFacts(settings, memory, '阿岚怕水', { allowEmbedding: true, signal: controller.signal });
    controller.abort();
    await assert.rejects(query, { name: 'AbortError' });
    finish();
});

test('an empty or wholly private library never requests query embeddings', async t => {
    const { settings, memory } = fixture('empty-private');
    const mock = t.mock.method(globalThis, 'fetch', () => assert.fail('no public facts to search'));
    editFact(memory, getActiveFacts(memory)[0].id, { visibility: 'private' });
    assert.deepEqual(await retrieveLongTermFacts(settings, memory, '渡口', { allowEmbedding: true }), []);
    deleteFact(memory, getActiveFacts(memory)[0].id);
    assert.deepEqual(await retrieveLongTermFacts(settings, memory, '渡口', { allowEmbedding: true }), []);
    assert.equal(mock.mock.callCount(), 0);
});

for (const invalid of ['duplicate-index', 'bad-dimension', 'invalid-number']) {
    test('malformed fact embedding response is rejected: ' + invalid, async t => {
        const { settings, memory } = fixture('invalid-' + invalid);
        applyFactChanges(memory, [{ op: 'add', text: '银铃来自旧渡口。' }], source(2));
        t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ data: [
            { index: 0, embedding: [1, 0] },
            { index: invalid === 'duplicate-index' ? 0 : 1,
                embedding: invalid === 'bad-dimension' ? [1] : invalid === 'invalid-number' ? [1, null] : [1, 0] },
        ] })));
        assert.equal(await embedLongTermFactVectors(settings, memory), 0);
        assert.deepEqual(memory.factVectors, []);
        assert.equal(getActiveFacts(memory).length, 2);
    });
}

test('fact indexing processes bounded batches without dropping the remaining facts', async t => {
    const { settings, memory } = fixture('batch');
    applyFactChanges(memory, Array.from({ length: 25 }, (_, index) => ({ op: 'add', text: `第${index}件礼物来自北岸渡口。` })), source(2));
    const mock = mockVectors(t);
    assert.equal(await embedLongTermFactVectors(settings, memory, { maxFacts: 25 }), 25);
    assert.deepEqual(mock.mock.calls.map(call => JSON.parse(call.arguments[1].body).input.length), [24, 1]);
    assert.equal(getActiveFacts(memory).length, 26);
    assert.equal(await embedLongTermFactVectors(settings, memory), 1);
    assert.equal(memory.factVectors.length, 26);
});
