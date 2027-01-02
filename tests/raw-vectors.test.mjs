import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, createEmptyMemoryData, normalizeMemoryData, buildRoundMessageIndex,
    cleanMessageText as engineCleanMessageText, getRawVectorStats as engineRawVectorStats,
    retrieveRelevantArchivedMemories } from '../memory-engine.js';
import { cleanMessageText, createPromptTextReader } from '../host-prompt.js';
import { embedArchivedRawVectors, retrieveRawExcerpts, getEmbeddingVector, getEmbeddingVectors,
    getRawVectorStats } from '../raw-vectors.js';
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
function legacyRawSignature(text) {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index++) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return `${text.length}:${(hash >>> 0).toString(36)}`;
}

test('single and batch vectors preserve a provider subpath and query outside the chat backend', async t => {
    const { settings } = fixture('direct');
    settings.apiTransport = 'tavern';
    settings.embeddingApiUrl = 'https://example.invalid/channel/v1/embeddings/?region=east#ignored';
    const requests = mockVectors(t);
    assert.deepEqual(await getEmbeddingVector(settings, '单条'), [1, 0]);
    assert.deepEqual(await getEmbeddingVectors(settings, ['甲', '乙']), [[1, 0], [1, 0]]);
    assert.equal(requests.mock.callCount(), 2);
    for (const { arguments: [url, options] } of requests.mock.calls) {
        assert.equal(url, 'https://example.invalid/channel/v1/embeddings?region=east');
        assert.equal(options.method, 'POST');
        assert.equal(options.headers['X-Test-Host'], undefined);
        const payload = JSON.parse(options.body);
        assert.equal(payload.model, settings.embeddingModel);
        assert.equal(payload.chat_completion_source, undefined);
        assert.equal(payload.messages, undefined);
    }
});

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
    assert.equal(mock.mock.callCount(), 2, 'invalid legacy candidates must not request query embeddings');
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

test('host-prompt owns the unchanged cleaner and memory-engine preserves both public exports', () => {
    assert.equal(engineCleanMessageText, cleanMessageText);
    assert.equal(engineRawVectorStats, getRawVectorStats);
    const source = '前文<thinking>排除内容</thinking><body> 铜钥匙正文 </body>'
        + '<suwei_state>{"hidden":"机器状态"}</suwei_state>';
    assert.equal(cleanMessageText(source, 'missing,body', 'thinking'), '铜钥匙正文');
    assert.equal(cleanMessageText(source, '', 'thinking'), '前文<body> 铜钥匙正文 </body>');
    assert.equal(cleanMessageText(source, '', ''), '前文<thinking>排除内容</thinking><body> 铜钥匙正文 </body>');
});

for (const mode of ['target', 'strip']) {
    test('raw signatures, embeddings, lexical tokens and excerpts share host filtering: ' + mode, async t => {
        const { settings, memory, chat } = fixture('filtered-' + mode);
        settings.targetContentTags = mode === 'target' ? 'body' : '';
        settings.customStripTags = 'aside';
        chat.forEach((message, index) => {
            const story = '铜钥匙正文' + index + '在渡口。';
            message.mes = '<host-only>宿主秘密</host-only>'
                + (mode === 'target' ? '<body>' + story + '</body>' : story)
                + '<aside>排除秘密</aside><suwei_state>{"secret":"状态秘密"}</suwei_state>';
        });
        const before = JSON.stringify(chat);
        const readText = createPromptTextReader(chat, text => text.replace(/<host-only>.*?<\/host-only>/g, ''));
        const expected = chat.map((_, index) => '铜钥匙正文' + index + '在渡口。');
        const mock = mockVectors(t, body => assert.deepEqual(body.input, expected));
        assert.equal(await embedArchivedRawVectors(settings, memory, chat, { readText }), 2);
        const recalled = await retrieveRawExcerpts(settings, memory, '铜钥匙', { chat, readText, allowNetwork: false });
        assert.deepEqual(new Set(recalled.map(item => item.text)), new Set(expected));
        assert.deepEqual(await retrieveRawExcerpts(settings, memory, '宿主秘密排除秘密状态秘密',
            { chat, readText, allowNetwork: false }), []);
        assert.equal(JSON.stringify(chat), before);
        assert.deepEqual(getRawVectorStats(settings, memory, chat, { readText }),
            { stored: 2, usable: 2, pending: 0, stale: 0, sampled: 0, total: 2 });
        assert.equal(mock.mock.callCount(), 1);
    });
}

test('raw indexes split full public messages into stable offset segments and recall late content', async t => {
    const { settings, memory, chat } = fixture('segmented-source');
    const longText = '背景叙述。'.repeat(400) + '尾部独有的青铜徽记。';
    chat[0].mes = longText;
    const inputs = [];
    const mock = mockVectors(t, body => inputs.push(...body.input));
    assert.equal(await embedArchivedRawVectors(settings, memory, chat), 4);
    const entries = memory.rawVectors.filter(entry => entry.index === 0);
    assert.equal(entries.length, 3);
    assert.ok(entries.every(entry => /^raw-v2:\d+:[0-9a-f]{16}$/.test(entry.sig)));
    assert.deepEqual(entries.map(({ startOffset, endOffset }) => [startOffset, endOffset]),
        [[0, 900], [900, 1800], [1800, longText.length]]);
    assert.equal(entries.map(entry => longText.slice(entry.startOffset, entry.endOffset)).join(''), longText);
    assert.ok(inputs.every(input => input.length <= 1000));
    assert.ok(inputs.some(input => input.includes('尾部独有的青铜徽记')));
    assert.equal(mock.mock.callCount(), 1);
    const recalled = await retrieveRawExcerpts(settings, memory, '青铜徽记', { chat, allowNetwork: false });
    assert.equal(recalled.length, 1);
    assert.equal(recalled[0].messageId, 0);
    assert.match(recalled[0].text, /尾部独有的青铜徽记/);
    assert.equal(recalled[0].text, longText.slice(1800));
});

test('adjacent raw segment matches merge into one recall result', async t => {
    const { settings, memory, chat } = fixture('merge-segments');
    const firstPhrase = '蓝晶符号。';
    chat[0].mes = '背景叙述。'.repeat(179) + firstPhrase + '玄金钥匙在石门旁。';
    settings.retrievalTopK = 5;
    mockVectors(t);
    await embedArchivedRawVectors(settings, memory, chat);
    assert.equal(memory.rawVectors.filter(entry => entry.index === 0).length, 2);
    const details = [];
    const recalled = await retrieveRawExcerpts(settings, memory, '蓝晶符号 玄金钥匙', {
        chat, allowNetwork: false, details,
    });
    assert.equal(recalled.length, 1);
    assert.equal(details.length, 1);
    assert.equal(recalled[0].messageId, 0);
});

test('legacy single-message raw vectors remain recallable when their public source is unchanged', async t => {
    const { settings, memory, chat } = fixture('legacy-recall');
    mockVectors(t);
    await embedArchivedRawVectors(settings, memory, chat);
    const entry = memory.rawVectors.find(item => item.index === 0);
    entry.sig = legacyRawSignature(cleanMessageText(chat[0].mes, settings.targetContentTags, settings.customStripTags));
    delete entry.startOffset;
    delete entry.endOffset;
    const recalled = await retrieveRawExcerpts(settings, memory, '铜钥匙', { chat, allowNetwork: false });
    assert.ok(recalled.some(item => item.messageId === 0 && item.text.includes('铜钥匙')));
});

test('raw embeddings and recall use evidence-view public text only', async t => {
    const { settings, memory, chat } = fixture('public-evidence');
    chat[0].mes = '公开：铜钥匙交给守卫。<private>私下藏起紫晶钥匙。</private><think>伪造线索。</think>';
    chat[1].mes = '<private>只有隐藏内容的玄铁钥匙。</private>';
    const mock = mockVectors(t, body => assert.deepEqual(body.input, ['公开：铜钥匙交给守卫。']));
    assert.equal(await embedArchivedRawVectors(settings, memory, chat), 1);
    assert.deepEqual(memory.rawVectors.map(entry => entry.index), [0]);
    assert.deepEqual(await retrieveRawExcerpts(settings, memory, '紫晶钥匙 伪造线索 玄铁钥匙', {
        chat, allowNetwork: false,
    }), []);
    assert.ok((await retrieveRawExcerpts(settings, memory, '铜钥匙交给守卫', {
        chat, allowNetwork: false,
    })).some(item => item.messageId === 0));
    assert.equal(mock.mock.callCount(), 1);
});

test('a changed host reader invalidates cached text, tokens and signatures without editing msg.mes', async t => {
    const { settings, memory, chat } = fixture('reader-invalidation');
    const outputs = chat.map(message => message.mes);
    const readText = index => outputs[index];
    const mock = mockVectors(t);
    assert.equal(await embedArchivedRawVectors(settings, memory, chat, { readText }), 2);
    const oldSig = memory.rawVectors[0].sig, oldMes = chat[0].mes;
    outputs[0] = '银铃藏在南岸的木箱。';
    assert.equal(getRawVectorStats(settings, memory, chat, { readText }).stale, 1);
    assert.ok(!(await retrieveRawExcerpts(settings, memory, '铜钥匙', { chat, readText, allowNetwork: false }))
        .some(item => item.messageId === 0));
    assert.equal(await embedArchivedRawVectors(settings, memory, chat, { readText }), 1);
    assert.notEqual(memory.rawVectors[0].sig, oldSig);
    assert.equal(chat[0].mes, oldMes);
    assert.deepEqual((await retrieveRawExcerpts(settings, memory, '银铃藏在南岸的木箱',
        { chat, readText, allowNetwork: false })).map(item => item.messageId), [0]);
    assert.equal(mock.mock.callCount(), 2);
});

for (const setting of ['targetContentTags', 'customStripTags']) {
    test('changing ' + setting + ' invalidates an old unfiltered index and rebuilds it once', async t => {
        const { settings, memory, chat } = fixture('filter-invalidation-' + setting);
        chat.forEach((message, index) => { message.mes = '<aside>旧的隐藏词' + index + '</aside><body>铜钥匙正文' + index + '</body>'; });
        const mock = mockVectors(t);
        assert.equal(await embedArchivedRawVectors(settings, memory, chat), 2);
        const signatures = memory.rawVectors.map(entry => entry.sig);
        settings[setting] = setting === 'targetContentTags' ? 'body' : 'aside';
        assert.deepEqual(await retrieveRawExcerpts(settings, memory, '旧的隐藏词', { chat }), []);
        assert.equal(mock.mock.callCount(), 1, 'stale filtered candidates cannot trigger a query');
        assert.equal(getRawVectorStats(settings, memory, chat).stale, 2);
        assert.equal(await embedArchivedRawVectors(settings, memory, chat), 2);
        assert.ok(memory.rawVectors.every((entry, index) => entry.sig !== signatures[index]));
        assert.equal(await embedArchivedRawVectors(settings, memory, chat), 0);
        assert.equal(mock.mock.callCount(), 2);
    });
}

for (const change of ['targetContentTags', 'customStripTags', 'includeNativeHidden', 'readText', 'cutoff', 'store', 'canCommit']) {
    test('late raw batches are discarded after ' + change + ' changes', async t => {
        const { settings, memory, chat } = fixture('late-filter-' + change);
        const started = deferred(), release = deferred();
        let valid = true, stripped = false, callbacks = 0;
        const readText = index => stripped ? '' : chat[index].mes;
        mockVectors(t, async () => { started.resolve(); await release.promise; });
        const work = embedArchivedRawVectors(settings, memory, chat, {
            readText, canCommit: () => valid, onBatch: () => { callbacks++; },
        });
        await started.promise;
        if (change === 'targetContentTags') settings.targetContentTags = 'not-present';
        if (change === 'customStripTags') settings.customStripTags = 'not-present';
        if (change === 'includeNativeHidden') settings.includeNativeHidden = true;
        if (change === 'readText') stripped = true;
        if (change === 'cutoff') memory.lastProcessedMessageId = -1;
        if (change === 'store') memory.rawVectors = [];
        if (change === 'canCommit') valid = false;
        release.resolve();
        assert.equal(await work, 0);
        assert.deepEqual(memory.rawVectors, []);
        assert.equal(callbacks, 0);
    });
}

for (const change of ['targetContentTags', 'customStripTags', 'includeNativeHidden', 'readText', 'source', 'visibility',
    'cutoff', 'rawStart', 'generationEnd', 'excludedIndexes', 'store']) {
    test('raw retrieval rechecks live candidates after a query: ' + change, async t => {
        const { settings, memory, chat } = fixture('late-query-filter-' + change);
        const started = deferred(), release = deferred();
        let stripped = false;
        const readText = index => stripped ? '' : chat[index].mes;
        mockVectors(t, async body => {
            if (!Array.isArray(body.input)) { started.resolve(); await release.promise; }
        });
        await embedArchivedRawVectors(settings, memory, chat, { readText });
        const options = { chat, readText, excludedIndexes: new Set() };
        const work = retrieveRawExcerpts(settings, memory, '星际航线', options);
        await started.promise;
        if (change === 'targetContentTags') settings.targetContentTags = 'not-present';
        if (change === 'customStripTags') settings.customStripTags = 'not-present';
        if (change === 'includeNativeHidden') settings.includeNativeHidden = true;
        if (change === 'readText') stripped = true;
        if (change === 'source') chat.forEach(message => { message.mes = '实时编辑后的其他正文。'; });
        if (change === 'visibility') chat.forEach(message => { message.is_system = true; });
        if (change === 'cutoff') memory.lastProcessedMessageId = -1;
        if (change === 'rawStart') options.rawStart = 0;
        if (change === 'generationEnd') options.generationEnd = -1;
        if (change === 'excludedIndexes') { options.excludedIndexes.add(0); options.excludedIndexes.add(1); }
        if (change === 'store') memory.rawVectors = [];
        release.resolve();
        assert.deepEqual(await work, []);
    });
}

const rawIndexRanges = [
    { name: 'strict interval', lower: 2, upper: 4, archived: 7, indexes: [2, 3, 4] },
    { name: 'archive ceiling', lower: 2, upper: 20, archived: 5, indexes: [2, 3, 4, 5] },
    { name: 'chat ceiling', lower: 6, upper: 99, archived: 99, indexes: [6, 7] },
    { name: 'no newly archived messages', lower: 8, upper: 9, archived: 7, indexes: [] },
    { name: 'reversed interval', lower: 5, upper: 4, archived: 7, indexes: [] },
    { name: 'inclusive zero ceiling', lower: 0, upper: 0, archived: 7, indexes: [0] },
    { name: 'negative infinity ceiling', lower: 0, upper: -Infinity, archived: 7, indexes: [] },
    { name: 'infinite lower bound', lower: Infinity, upper: Infinity, archived: 7, indexes: [] },
];
for (const range of rawIndexRanges) {
    test('raw background indexing respects ' + range.name + ' without repairing older gaps', async t => {
        const { settings, memory, chat } = fixture('range-' + range.name, 4);
        memory.lastProcessedMessageId = range.archived;
        const older = { index: 0, sig: 'old-gap' };
        memory.rawVectors = [older];
        const reads = [];
        const mock = mockVectors(t, body => assert.deepEqual(body.input, range.indexes.map(index => '过滤后' + chat[index].mes)));
        const count = await embedArchivedRawVectors(settings, memory, chat, {
            minMessageIndex: range.lower, maxMessageIndex: range.upper,
            readText: index => { reads.push(index); return '过滤后' + chat[index].mes; },
        });
        assert.equal(count, range.indexes.length);
        assert.equal(mock.mock.callCount(), range.indexes.length ? 1 : 0);
        assert.ok(reads.every(index => range.indexes.includes(index)));
        assert.deepEqual(memory.rawVectors.filter(entry => entry !== older).map(entry => entry.index), range.indexes);
        if (!range.indexes.includes(0)) assert.equal(memory.rawVectors[0], older);
        assert.equal(await embedArchivedRawVectors(settings, memory, chat, {
            minMessageIndex: range.lower, maxMessageIndex: range.upper, readText: index => '过滤后' + chat[index].mes,
        }), 0);
    });
}

test('the live archive ceiling is checked again before a bounded batch commits', async t => {
    const { settings, memory, chat } = fixture('range-live-ceiling', 4);
    mockVectors(t, () => { memory.lastProcessedMessageId = 3; });
    const batches = [];
    assert.equal(await embedArchivedRawVectors(settings, memory, chat, {
        minMessageIndex: 2, maxMessageIndex: 5, onBatch: count => { batches.push(count); },
    }), 2);
    assert.deepEqual(memory.rawVectors.map(entry => entry.index), [2, 3]);
    assert.deepEqual(batches, [2]);
});

test('canCommit blocks selection and rechecks a queued request before it reads or fetches', async t => {
    const { settings, memory, chat } = fixture('queued-commit-guard');
    const started = deferred(), release = deferred();
    const mock = mockVectors(t, async () => { started.resolve(); await release.promise; });
    const denied = { readText: () => assert.fail('stale tasks must not read source'), canCommit: () => false };
    assert.equal(await embedArchivedRawVectors(settings, memory, chat, denied), 0);
    assert.equal(mock.mock.callCount(), 0);
    const active = embedArchivedRawVectors(settings, memory, chat, { maxMessageIndex: 0 });
    await started.promise;
    let current = true;
    const queued = embedArchivedRawVectors(settings, memory, chat, {
        minMessageIndex: 1, maxMessageIndex: 1, readText: denied.readText, canCommit: () => current,
    });
    current = false;
    release.resolve();
    assert.deepEqual(await Promise.all([active, queued]), [1, 0]);
    assert.equal(mock.mock.callCount(), 1);
    assert.deepEqual(memory.rawVectors.map(entry => entry.index), [0]);
});

test('onBatch awaits each verified write before requesting the next batch', async t => {
    const { settings, memory, chat } = fixture('batch-save', 13);
    const saved = [], started = deferred(), release = deferred();
    const readText = index => '宿主处理后' + chat[index].mes;
    const mock = mockVectors(t);
    const work = embedArchivedRawVectors(settings, memory, chat, {
        maxMessages: 26, readText,
        onBatch: async count => {
            saved.push({ count, stored: memory.rawVectors.length });
            if (saved.length === 1) { started.resolve(); await release.promise; }
        },
    });
    await started.promise;
    assert.equal(mock.mock.callCount(), 1);
    assert.deepEqual(saved, [{ count: 24, stored: 24 }]);
    assert.equal(memory.rawVectors.length, 24);
    release.resolve();
    assert.equal(await work, 26);
    assert.deepEqual(saved, [{ count: 24, stored: 24 }, { count: 2, stored: 26 }]);
    assert.deepEqual(mock.mock.calls.map(call => JSON.parse(call.arguments[1].body).input),
        [chat.slice(0, 24).map((_, index) => readText(index)), chat.slice(24).map((_, index) => readText(index + 24))]);
});

test('onBatch failure preserves its verified batch and releases the sync lock for a retry', async t => {
    const { settings, memory, chat } = fixture('batch-save-failure', 13);
    const mock = mockVectors(t);
    await assert.rejects(embedArchivedRawVectors(settings, memory, chat, {
        maxMessages: 26, onBatch: async count => { assert.equal(count, 24); throw new Error('save failed'); },
    }), /save failed/);
    assert.equal(memory.rawVectors.length, 24);
    assert.equal(mock.mock.callCount(), 1);
    assert.equal(await embedArchivedRawVectors(settings, memory, chat), 2);
    assert.equal(mock.mock.callCount(), 2);
});

test('a chat switch while onBatch saves stops the next raw batch', async t => {
    const { settings, memory, chat } = fixture('batch-switch', 13);
    let current = true;
    const saved = [], mock = mockVectors(t);
    assert.equal(await embedArchivedRawVectors(settings, memory, chat, {
        maxMessages: 26, canCommit: () => current,
        onBatch: async count => { saved.push(count); current = false; },
    }), 24);
    assert.deepEqual(saved, [24]);
    assert.equal(memory.rawVectors.length, 24);
    assert.equal(mock.mock.callCount(), 1);
});

test('raw recall removes retained, future and excluded messages before ranking Top-K', async t => {
    const { settings, memory, chat } = fixture('candidate-bounds', 3);
    settings.retrievalTopK = 2;
    const mock = t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body);
        if (!Array.isArray(body.input)) return vectorResponse(body);
        return new Response(JSON.stringify({ data: body.input.map((_, index) => ({ index,
            embedding: index === 1 || index === 2 ? [0.5, 0.866] : [1, 0] })) }));
    });
    await embedArchivedRawVectors(settings, memory, chat);
    const details = [];
    const recalled = await retrieveRawExcerpts(settings, memory, '星际航线', {
        chat, rawStart: 4, generationEnd: 2, excludedIndexes: new Set([0]), details,
    });
    assert.deepEqual(recalled.map(item => item.messageId), [1, 2]);
    assert.deepEqual(details.map(item => item.id), ['raw-1', 'raw-2']);
    assert.equal(mock.mock.callCount(), 2);
});

for (const reason of ['empty', 'signature', 'scope', 'model', 'dimension', 'invalid-vector', 'sampled', 'hidden',
    'filtered-empty', 'rawStart', 'generationEnd', 'excludedIndexes', 'unarchived']) {
    test('no query embedding is requested when all raw candidates are excluded: ' + reason, async t => {
        const { settings, memory, chat } = fixture('empty-candidates-' + reason);
        const mock = mockVectors(t);
        await embedArchivedRawVectors(settings, memory, chat);
        const options = { chat };
        if (reason === 'empty') memory.rawVectors = [];
        if (reason === 'signature') chat.forEach(message => { message.mes += '编辑'; });
        if (reason === 'scope') memory.rawVectors.forEach(entry => { delete entry.scope; });
        if (reason === 'model') memory.rawVectors.forEach(entry => { entry.model = 'old-model'; });
        if (reason === 'dimension') memory.rawVectors.forEach(entry => { entry.dim = 9; });
        if (reason === 'invalid-vector') memory.rawVectors.forEach(entry => { entry.embedding = [NaN, 0]; });
        if (reason === 'sampled') memory.rawVectors.forEach(entry => { delete entry.embedding; });
        if (reason === 'hidden') chat.forEach(message => { message.is_system = true; });
        if (reason === 'filtered-empty') options.readText = () => '';
        if (reason === 'rawStart') options.rawStart = 0;
        if (reason === 'generationEnd') options.generationEnd = -1;
        if (reason === 'excludedIndexes') options.excludedIndexes = new Set([0, 1]);
        if (reason === 'unarchived') memory.lastProcessedMessageId = -1;
        assert.deepEqual(await retrieveRawExcerpts(settings, memory, '铜钥匙', options), []);
        assert.equal(mock.mock.callCount(), 1);
    });
}

for (const [name, topK] of [['empty', ''], ['whitespace', '  '], ['null', null], ['undefined', undefined]]) {
    test('blank raw Top-K defaults to three: ' + name, async t => {
        const { settings, memory, chat } = fixture('topk-' + name, 3);
        settings.retrievalTopK = topK;
        mockVectors(t);
        await embedArchivedRawVectors(settings, memory, chat);
        assert.equal((await retrieveRawExcerpts(settings, memory, '星际航线', { chat })).length, 3);
    });
}

test('an unavailable query vector retains lexical recall within valid raw indexes', async t => {
    const { settings, memory, chat } = fixture('raw-local-fallback');
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        calls++;
        const body = JSON.parse(options.body);
        return Array.isArray(body.input) ? vectorResponse(body) : new Response('offline', { status: 503 });
    });
    await embedArchivedRawVectors(settings, memory, chat);
    const recalled = await retrieveRawExcerpts(settings, memory, '铜钥匙', { chat });
    assert.ok(recalled.length > 0);
    assert.ok(recalled.every(item => item.isRaw && item.text.includes('铜钥匙')));
    assert.equal(calls, 2);
});

test('sampled L0 recall competes with a full raw Top-K and reports only selected results', async t => {
    const { settings, memory, chat } = fixture('sampled-competition', 251);
    settings.retrievalTopK = 1;
    mockVectors(t);
    await embedArchivedRawVectors(settings, memory, chat, { maxMessages: chat.length });
    const sampled = memory.rawVectors.find(entry => entry.embedding == null);
    const summary = memory.archivePool.find(item => sampled.index >= item.startMessageId && sampled.index <= item.endMessageId);
    summary.text = '春日，旅人用铜钥匙打开密库，寻回红玉。';
    summary.keywords = ['铜钥匙', '密库', '红玉'];
    memory.levels[0] = [];
    const details = [];
    const result = await retrieveRelevantArchivedMemories(settings, memory, '铜钥匙 密库 红玉', { chat, details });
    assert.deepEqual(result.map(item => item.id), [summary.id]);
    assert.deepEqual(details.map(item => item.id), [summary.id]);
    assert.match(details[0].reason, /向量淘汰回退/);
});

for (const invalid of ['signature', 'scope', 'hidden', 'excluded', 'filtered', 'future', 'unarchived', 'other-source']) {
    test('sampled summaries require the complete current source: ' + invalid, async t => {
        const { settings, memory, chat } = fixture('sampled-invalid-' + invalid, 251);
        mockVectors(t);
        await embedArchivedRawVectors(settings, memory, chat, { maxMessages: chat.length });
        const sampled = memory.rawVectors.find(entry => entry.embedding == null);
        const summary = memory.archivePool.find(item => sampled.index >= item.startMessageId && sampled.index <= item.endMessageId);
        const other = sampled.index === summary.startMessageId ? summary.endMessageId : summary.startMessageId;
        summary.text = '密库红玉藏在九重石门之后。';
        summary.keywords = ['密库红玉'];
        memory.levels[0] = [];
        const options = { chat };
        if (invalid === 'signature') chat[sampled.index].mes += '正文已修改';
        if (invalid === 'scope') sampled.scope = 'raw-v1:0000000000000000';
        if (invalid === 'hidden') chat[sampled.index].is_system = true;
        if (invalid === 'excluded') options.excludedIndexes = new Set([sampled.index]);
        if (invalid === 'filtered') options.readText = index => index === sampled.index ? '' : chat[index].mes;
        if (invalid === 'future') options.generationEnd = sampled.index - 1;
        if (invalid === 'unarchived') memory.lastProcessedMessageId = sampled.index - 1;
        if (invalid === 'other-source') chat[other].mes += '另一个来源已修改';
        const result = await retrieveRelevantArchivedMemories(settings, memory, '密库红玉', options);
        assert.ok(!result.some(item => item.id === summary.id));
    });
}

test('raw mode with no candidates does not fall back across sources to L0 summaries', async t => {
    const { settings, memory, chat } = fixture('no-summary-fallback');
    memory.archivePool[0].text = '铜钥匙在旧码头。';
    const mock = t.mock.method(globalThis, 'fetch', () => assert.fail('an empty raw index cannot request a query'));
    assert.deepEqual(await retrieveRelevantArchivedMemories(settings, memory, '铜钥匙', { chat }), []);
    assert.equal(mock.mock.callCount(), 0);
});

test('raw stats classify current sources without mutating data or requesting the network', async t => {
    const { settings, memory, chat } = fixture('stats', 6);
    const readText = index => chat[index].mes.replace(/<host-only>.*?<\/host-only>/g, '');
    const mock = mockVectors(t);
    await embedArchivedRawVectors(settings, memory, chat, { readText });
    delete memory.rawVectors[1].embedding;
    delete memory.rawVectors[1].model;
    delete memory.rawVectors[1].dim;
    chat[2].mes = '宿主过滤后的新正文。';
    memory.rawVectors[3].scope = 'raw-v1:0000000000000000';
    memory.rawVectors[4].model = 'old-model';
    memory.rawVectors[5].dim = 99;
    memory.rawVectors[6].embedding = [NaN, 0];
    memory.rawVectors = memory.rawVectors.filter(entry => entry.index !== 7);
    delete memory.rawVectors.find(entry => entry.index === 8).scope;
    chat[9].is_system = true;
    chat[10].mes = '<host-only>宿主秘密</host-only><suwei_state>{"state":1}</suwei_state>';
    memory.lastProcessedMessageId = 10;
    const before = structuredClone({ settings, memory, chat });
    memory.rawVectors.forEach(entry => { if (entry.embedding) Object.freeze(entry.embedding); Object.freeze(entry); });
    Object.freeze(memory.rawVectors);
    Object.freeze(memory);
    chat.forEach(Object.freeze);
    Object.freeze(chat);
    Object.freeze(settings);
    assert.deepEqual(getRawVectorStats(settings, memory, chat, { readText }),
        { stored: 9, usable: 1, pending: 1, stale: 6, sampled: 1, total: 9 });
    assert.deepEqual(engineRawVectorStats(settings, memory, chat, { readText }),
        { stored: 9, usable: 1, pending: 1, stale: 6, sampled: 1, total: 9 });
    assert.deepEqual({ settings, memory, chat }, before);
    assert.equal(mock.mock.callCount(), 1);
});

test('real raw sampling placeholders count as sampled and are not re-embedded', async t => {
    const { settings, memory, chat } = fixture('stats-sampling', 251);
    const mock = mockVectors(t);
    assert.equal(await embedArchivedRawVectors(settings, memory, chat, { maxMessages: chat.length }), 502);
    assert.deepEqual(getRawVectorStats(settings, memory, chat),
        { stored: 500, usable: 500, pending: 0, stale: 0, sampled: 2, total: 502 });
    const calls = mock.mock.callCount();
    assert.equal(await embedArchivedRawVectors(settings, memory, chat, { maxMessages: chat.length }), 0);
    assert.equal(mock.mock.callCount(), calls);
    settings.embeddingApiUrl += '-changed';
    assert.deepEqual(getRawVectorStats(settings, memory, chat),
        { stored: 500, usable: 0, pending: 0, stale: 502, sampled: 0, total: 502 });
});

for (const invalid of ['duplicate-index', 'missing-row', 'missing-index', 'string-index', 'negative-index', 'gap',
    'extra-row', 'fractional-index', 'bad-dimension', 'null-number', 'string-number', 'overflow-number',
    'empty-vector', 'oversize-vector', 'null-row', 'non-array-data']) {
    test('raw batches reject malformed responses with default input length: ' + invalid, async t => {
        const { settings, memory, chat } = fixture('strict-batch-' + invalid);
        let rows = [{ index: 0, embedding: [1, 0] }, { index: 1, embedding: [0, 1] }];
        if (invalid === 'duplicate-index') rows[1].index = 0;
        if (invalid === 'missing-row') rows.pop();
        if (invalid === 'missing-index') delete rows[0].index;
        if (invalid === 'string-index') rows[1].index = '1';
        if (invalid === 'negative-index') rows[0].index = -1;
        if (invalid === 'gap') rows[1].index = 2;
        if (invalid === 'extra-row') rows.push({ index: 2, embedding: [0, 1] });
        if (invalid === 'fractional-index') rows[1].index = 1.5;
        if (invalid === 'bad-dimension') rows[1].embedding = [1];
        if (invalid === 'null-number') rows[1].embedding = [1, null];
        if (invalid === 'string-number') rows[1].embedding = [1, '2'];
        if (invalid === 'overflow-number') rows[1].embedding = [1, 'overflow'];
        if (invalid === 'empty-vector') rows[1].embedding = [];
        if (invalid === 'oversize-vector') rows[1].embedding = Array(4097).fill(0);
        if (invalid === 'null-row') rows[1] = null;
        if (invalid === 'non-array-data') rows = {};
        const payload = JSON.stringify({ data: rows }).replace('"overflow"', '1e400');
        const mock = t.mock.method(globalThis, 'fetch', async () => new Response(payload));
        assert.equal(await embedArchivedRawVectors(settings, memory, chat, {
            onBatch: () => assert.fail('invalid vectors cannot be persisted'),
        }), 0);
        assert.deepEqual(memory.rawVectors, []);
        assert.equal(mock.mock.callCount(), 1);
    });
}

for (const maxInputChars of [1000, 5000]) {
    test('valid out-of-order batch indexes realign independently of maxInputChars=' + maxInputChars, async t => {
        const { settings } = fixture('strict-order-' + maxInputChars);
        t.mock.method(globalThis, 'fetch', async (_url, options) => {
            assert.deepEqual(JSON.parse(options.body).input.map(text => text.length), [maxInputChars, 1]);
            return new Response(JSON.stringify({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] }));
        });
        assert.deepEqual(await getEmbeddingVectors(settings, ['长'.repeat(6000), '短'], 15000, null, { maxInputChars }),
            [[1, 0], [0, 1]]);
    });
}

test('an explicit connection test bypasses cooldown while normal batch callers keep it', async t => {
    const { settings } = fixture('bypass-cooldown');
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        calls++;
        if (calls === 1) return new Response('offline', { status: 503 });
        if (calls === 2) return new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }));
        return vectorResponse(JSON.parse(options.body));
    });
    const request = options => getEmbeddingVectors(settings, ['虚构测试文本甲', '虚构测试文本乙'], 15000, null, options);
    assert.equal(await request(), null);
    assert.equal(await request(), null);
    assert.equal(calls, 1);
    assert.equal(await request({ bypassCooldown: true }), null, 'bypassing cooldown still validates the current response');
    assert.equal(await request(), null);
    assert.equal(calls, 2);
    assert.deepEqual(await request({ bypassCooldown: true }), [[1, 0], [1, 0]]);
    assert.deepEqual(await request(), [[1, 0], [1, 0]]);
    assert.equal(calls, 4);
});
