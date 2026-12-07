import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, createEmptyMemoryData, normalizeMemoryData, buildRoundMessageIndex } from '../memory-engine.js';
import { embedArchivedRawVectors, retrieveRawExcerpts, getEmbeddingVector, getEmbeddingVectors } from '../raw-vectors.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { applyFactChanges, normalizeFactVectors } from '../long-term-memory.js';
import { embedLongTermFactVectors } from '../fact-vectors.js';

function deferred() {
    let resolve;
    const promise = new Promise(yes => { resolve = yes; });
    return { promise, resolve };
}
function fixture(name, rounds = 1) {
    const settings = { ...DEFAULT_SETTINGS, enabled: true, vectorRawMemory: true, useEmbeddingApi: true,
        embeddingApiUrl: 'https://example.invalid/raw-' + name, embeddingApiKey: 'fixture-key',
        embeddingModel: 'fixture-vector', autoHideOldMessages: false };
    const memory = createEmptyMemoryData();
    const chat = Array.from({ length: rounds }, (_, index) => [
        { is_user: true, mes: '旅人询问铜钥匙的去向，第' + (index + 1) + '次。' },
        { is_user: false, mes: '守卫在码头保管铜钥匙，第' + (index + 1) + '次。' },
    ]).flat();
    memory.archivePool = Array.from({ length: rounds }, (_, index) => ({
        id: 'l0-' + index, level: 0, roundRange: String(index + 1), startMessageId: index * 2,
        endMessageId: index * 2 + 1, text: '春日，旅人与守卫确认约定。',
    }));
    memory.levels[0] = memory.archivePool.slice();
    memory.lastProcessedMessageId = chat.length - 1;
    memory.lastProcessedRound = rounds;
    return { settings, memory, chat };
}
function vectorResponse(body, embedding = [1, 0]) {
    const inputs = Array.isArray(body.input) ? body.input : [body.input];
    return new Response(JSON.stringify({ data: inputs.map((_, index) => ({ index, embedding })) }));
}
function mockVectors(t, callback = () => {}) {
    return t.mock.method(globalThis, 'fetch', async (url, options) => {
        const body = JSON.parse(options.body);
        await callback(body, url);
        return vectorResponse(body);
    });
}

test('raw indexes isolate services with the same model and preserve their opaque scope on reload', async t => {
    const { settings, memory, chat } = fixture('service-a');
    const mock = mockVectors(t);
    assert.equal(await embedArchivedRawVectors(settings, memory, chat), 2);
    const oldScope = memory.rawVectors[0].scope;
    assert.match(oldScope, /^raw-v1:[0-9a-f]{16}$/);
    assert.ok(!JSON.stringify(memory.rawVectors).includes(settings.embeddingApiUrl));
    assert.ok(!JSON.stringify(memory.rawVectors).includes(settings.embeddingApiKey));
    const loaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
    assert.equal(loaded.rawVectors[0].scope, oldScope);
    settings.embeddingApiUrl = 'https://example.invalid/raw-service-b';
    assert.deepEqual(await retrieveRawExcerpts(settings, loaded, '星际航线', { chat }), []);
    assert.equal(await embedArchivedRawVectors(settings, loaded, chat), 2);
    assert.notEqual(loaded.rawVectors[0].scope, oldScope);
    assert.ok((await retrieveRawExcerpts(settings, loaded, '星际航线', { chat })).length > 0);
    settings.embeddingApiUrl = '  ' + settings.embeddingApiUrl + '/embeddings///  ';
    assert.equal(await embedArchivedRawVectors(settings, loaded, chat), 0);
    assert.equal(mock.mock.callCount(), 3);
});

test('legacy unscoped raw indexes rebuild once before contributing semantic scores', async t => {
    const { settings, memory, chat } = fixture('legacy');
    const mock = mockVectors(t);
    assert.equal(await embedArchivedRawVectors(settings, memory, chat), 2);
    for (const entry of memory.rawVectors) delete entry.scope;
    assert.deepEqual(await retrieveRawExcerpts(settings, memory, '星际航线', { chat }), []);
    assert.equal(await embedArchivedRawVectors(settings, memory, chat), 2);
    assert.equal(await embedArchivedRawVectors(settings, memory, chat), 0);
    assert.equal(mock.mock.callCount(), 3);
});

for (const setting of ['embeddingModel', 'embeddingApiUrl', 'embeddingApiKey', 'vectorRawMemory']) {
    test('raw indexing discards an in-flight response after changing ' + setting, async t => {
        const { settings, memory, chat } = fixture('inflight-' + setting);
        const started = deferred(), release = deferred();
        const mock = mockVectors(t, async () => { started.resolve(); await release.promise; });
        const work = embedArchivedRawVectors(settings, memory, chat);
        await started.promise;
        const original = settings[setting];
        settings[setting] = setting === 'vectorRawMemory' ? false : original + '-changed';
        release.resolve();
        assert.equal(await work, 0);
        assert.deepEqual(memory.rawVectors, []);
        if (setting === 'vectorRawMemory') settings[setting] = true;
        assert.equal(await embedArchivedRawVectors(settings, memory, chat), 2);
        assert.equal(mock.mock.callCount(), 2);
        assert.ok(memory.rawVectors.every(entry => entry.model === settings.embeddingModel));
    });
}

for (const batch of [false, true]) {
    test(`an old ${batch ? 'batch' : 'query'} failure cannot throttle corrected service settings`, async t => {
        const { settings } = fixture('failure-snapshot-' + batch);
        const started = deferred(), release = deferred();
        let calls = 0;
        t.mock.method(globalThis, 'fetch', async (_url, options) => {
            if (++calls === 1) { started.resolve(); await release.promise; return new Response('offline', { status: 503 }); }
            return vectorResponse(JSON.parse(options.body));
        });
        const request = () => batch ? getEmbeddingVectors(settings, ['铜钥匙']) : getEmbeddingVector(settings, '铜钥匙');
        const old = request();
        await started.promise;
        settings.embeddingApiUrl += '-corrected';
        settings.embeddingApiKey = 'corrected-fixture-key';
        release.resolve();
        assert.equal(await old, null);
        assert.deepEqual(await request(), batch ? [[1, 0]] : [1, 0]);
        assert.equal(calls, 2);
    });
}

test('a query result arriving from old settings cannot select raw excerpts', async t => {
    const { settings, memory, chat } = fixture('query-snapshot');
    const started = deferred(), release = deferred();
    mockVectors(t, async body => { if (!Array.isArray(body.input)) { started.resolve(); await release.promise; } });
    await embedArchivedRawVectors(settings, memory, chat);
    const query = retrieveRawExcerpts(settings, memory, '星际航线', { chat });
    await started.promise;
    settings.embeddingModel = 'new-fixture-model';
    release.resolve();
    assert.deepEqual(await query, []);
});

test('native-hidden raw messages cannot reenter the prompt through offline recall', async t => {
    const { settings, memory, chat } = fixture('visibility', 8);
    settings.autoHideOldMessages = true;
    chat[2].mes = '暗格中的紫铜钥匙由旅人保管。';
    const mock = mockVectors(t);
    assert.equal(await embedArchivedRawVectors(settings, memory, chat), 16);
    chat[2].is_system = true;
    const options = { chat, allowNetwork: false, roundIndex: buildRoundMessageIndex(chat) };
    const recalled = await retrieveRawExcerpts(settings, memory, '暗格中的紫铜钥匙', options);
    assert.ok(!recalled.some(item => item.messageId === 2));
    const core = chat.filter(message => !message.is_system).map((message, index) => ({ ...message, index }));
    const plan = buildChatHistoryReplacement(memory, chat, core, settings, recalled);
    assert.ok(plan.rawStart > 2);
    assert.doesNotMatch(plan.text, /暗格中的紫铜钥匙/);
    assert.ok((await retrieveRawExcerpts({ ...settings, includeNativeHidden: true }, memory,
        '暗格中的紫铜钥匙', options)).some(item => item.messageId === 2));
    chat[2].extra = { tiandao_hidden: true };
    assert.ok((await retrieveRawExcerpts(settings, memory, '暗格中的紫铜钥匙', options))
        .some(item => item.messageId === 2));
    assert.equal(mock.mock.callCount(), 1);
});

test('a raw batch verifies current source text and visibility before committing', async t => {
    const { settings, memory, chat } = fixture('late-source', 2);
    const started = deferred(), release = deferred();
    mockVectors(t, async () => { started.resolve(); await release.promise; });
    const work = embedArchivedRawVectors(settings, memory, chat);
    await started.promise;
    chat[0].mes = '修改后的铜钥匙原文';
    chat[1].is_system = true;
    release.resolve();
    assert.equal(await work, 2);
    assert.deepEqual(memory.rawVectors.map(entry => entry.index), [2, 3]);
    assert.equal(await embedArchivedRawVectors(settings, memory, chat), 1);
    assert.deepEqual(memory.rawVectors.map(entry => entry.index), [0, 2, 3]);
});

test('concurrent raw backfill and background sync request missing messages only once', async t => {
    const { settings, memory, chat } = fixture('single-flight');
    const started = deferred(), release = deferred();
    const mock = mockVectors(t, async () => { started.resolve(); await release.promise; });
    const first = embedArchivedRawVectors(settings, memory, chat);
    await started.promise;
    const second = embedArchivedRawVectors(settings, memory, chat);
    await Promise.resolve();
    assert.equal(mock.mock.callCount(), 1);
    release.resolve();
    assert.deepEqual(await Promise.all([first, second]), [2, 0]);
    assert.equal(mock.mock.callCount(), 1);
    assert.deepEqual(memory.rawVectors.map(entry => entry.index), [0, 1]);
});

test('cancelling a queued raw sync releases its waiter without aborting the active request', async t => {
    const { settings, memory, chat } = fixture('cancel-waiter');
    const started = deferred(), release = deferred();
    const mock = mockVectors(t, async () => { started.resolve(); await release.promise; });
    const first = embedArchivedRawVectors(settings, memory, chat);
    await started.promise;
    const controller = new AbortController();
    const second = embedArchivedRawVectors(settings, memory, chat, { signal: controller.signal });
    controller.abort();
    await assert.rejects(second, { name: 'AbortError' });
    release.resolve();
    assert.equal(await first, 2);
    assert.equal(await embedArchivedRawVectors(settings, memory, chat), 0);
    assert.equal(mock.mock.callCount(), 1);
});

test('cancelling the active raw sync releases the lock for a waiting retry', async t => {
    const { settings, memory, chat } = fixture('cancel-active');
    const started = deferred(), release = deferred();
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        if (++calls === 1) { started.resolve(); await release.promise; }
        return vectorResponse(JSON.parse(options.body));
    });
    const controller = new AbortController();
    const first = embedArchivedRawVectors(settings, memory, chat, { signal: controller.signal });
    await started.promise;
    const second = embedArchivedRawVectors(settings, memory, chat);
    controller.abort();
    await assert.rejects(first, { name: 'AbortError' });
    assert.equal(await second, 2);
    release.resolve();
    assert.deepEqual(memory.rawVectors.map(entry => entry.index), [0, 1]);
    assert.equal(calls, 2);
});

for (const kind of ['raw', 'facts']) {
    test('a legal 24-item 3072-dimensional batch builds ' + kind + ' indexes above one million response characters', async t => {
        const { settings, memory, chat } = fixture('large-' + kind, 12);
        settings.longTermMemory = true;
        const embedding = Array.from({ length: 3072 }, (_, index) => index % 2 ? -0.01234567890123456 : 0.01234567890123456);
        let responseSize = 0;
        const mock = t.mock.method(globalThis, 'fetch', async (_url, options) => {
            const body = JSON.parse(options.body);
            assert.equal(body.input.length, 24);
            const payload = JSON.stringify({ data: body.input.map((_, index) => ({ index, embedding })) });
            responseSize = payload.length;
            return new Response(payload);
        });
        let count;
        if (kind === 'raw') count = await embedArchivedRawVectors(settings, memory, chat, { maxMessages: 24 });
        else {
            applyFactChanges(memory, Array.from({ length: 24 }, (_, index) => ({ op: 'add', text: '第' + index + '条渡口事实' })));
            count = await embedLongTermFactVectors(settings, memory);
            assert.equal(normalizeFactVectors(memory.factVectors).length, 24);
        }
        assert.ok(responseSize > 1_000_000);
        assert.equal(count, 24);
        const indexes = kind === 'raw' ? memory.rawVectors : memory.factVectors;
        assert.ok(indexes.every(entry => entry.dim === 3072 && entry.embedding.every(Number.isFinite)));
        assert.equal(mock.mock.callCount(), 1);
    });
}
