import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import * as engine from '../memory-engine.js';
import * as facts from '../long-term-memory.js';
import * as vectors from '../fact-vectors.js';
import * as history from '../history-builder.js';
import * as hostPrompt from '../host-prompt.js';
import * as persistence from '../host-persistence.js';
import * as recovery from '../recovery-store.js';
import * as visibility from '../native-visibility.js';
import { createSummaryTaskGate } from '../task-gate.js';

const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
    .replace(/^import[\s\S]*?;\r?\n/gm, '').split('(async function initTiandaoMemoryExtension()')[0];
function deferred() {
    let resolve;
    const promise = new Promise(yes => { resolve = yes; });
    return { promise, resolve };
}
function harness(name, rounds = 2) {
    const memory = engine.createEmptyMemoryData(), settings = { ...engine.DEFAULT_SETTINGS,
        enabled: true, enableRetrieval: true, vectorRawMemory: true, useEmbeddingApi: true,
        embeddingApiUrl: 'https://example.invalid/vector-ui-' + name, embeddingApiKey: 'mock-key',
        embeddingModel: 'fixture-vector', autoHideOldMessages: true, longTermMemory: false };
    const ctx = { chatId: name, characterId: 0, characters: [{ avatar: 'fixture.png' }],
        chat: [], chatMetadata: { tiandao_memory: memory }, name1: '旅人', name2: '守卫', saveMetadata: async () => {},
        getRegexedString: text => text };
    const status = [], confirmations = [], saves = [], nodes = new Map();
    let confirm = true, failNextSave = false, metadataSaver = null, visibilitySaver = null, readFields = null;
    const scope = vm.createContext({ ...engine, ...facts, ...vectors, ...history, ...hostPrompt, ...persistence, ...recovery, ...visibility,
        createSummaryTaskGate, AbortController, structuredClone, setTimeout, clearTimeout, console,
        fetch: (...args) => globalThis.fetch(...args),
        window: {}, SillyTavern: { getContext: () => ctx },
        document: { getElementById: id => nodes.get(id) },
        confirm: text => { confirmations.push(text); return confirm; },
        saveAndVerifyChatMetadata: async (_ctx, expected) => {
            if (metadataSaver) return metadataSaver(_ctx, expected);
            if (failNextSave) { failNextSave = false; return { status: 'unknown', reason: 'offline' }; }
            saves.push(structuredClone(expected.tiandao_memory));
            return { status: 'confirmed' };
        },
        saveAndVerifyChatMessages: async (...args) => visibilitySaver(...args),
        readPersistedFields: async (...args) => readFields ? readFields(...args) : { status: 'failed' },
        settings, status,
    });
    vm.runInContext(source + `
        getSettings = () => settings;
        saveSettings = () => {};
        flushSettingInputs = () => {};
        updateStatusBar = text => status.push(text);
        updateFloatingWidgetUI = () => {};
        renderSummaryProgress = () => {};
        renderStoryTimeline = () => {};
        refreshPromptInjection = async () => {};
        globalThis.api = { getChatMemory, getHistoryRetrievalSource, setHistoryRetrievalSource, renderRetrievalSettings,
            runRawVectorBackfill, runVectorBackfill, runRawVectorSync, requestSummaryTaskStop, retryVectorIndexSave,
            saveVectorIndexes, saveChatMemory, updateMemoryPin, queueVisibilitySave, retryPendingSummarySave,
            getPendingSummarySave, runFactVectorSync, saveStoryEntry: window.tiandaoSaveStoryEntry,
            waitVisibility: () => visibilitySaveQueue, waitVectors: () => rawVectorSyncCompletion,
            seedPending(draft, kind = 'summary') {
                const target = getChatMemory(), ctx = getSTContext();
                retainPendingSummarySave(getStateSaveKey(ctx), target, { before: clonePlainData(target), draft, kind,
                    signature: recoveryChatSignature(ctx.chat), endMessageId: ctx.chat.length - 1,
                    roundNumber: 1, roundRange: '1' });
            },
            refreshVectorIndexStatus, pendingSave: () => pendingVectorSaves.has(getChatMemory()) };`, scope);
    const appendRound = () => {
        const round = ctx.chat.length / 2 + 1, start = ctx.chat.length;
        ctx.chat.push({ is_user: true, mes: `旅人询问第${round}件铜钥匙的去向。` },
            { is_user: false, mes: `守卫将第${round}件铜钥匙保存在北岸渡口。` });
        const entry = { id: 'l0-' + round, level: 0, roundRange: String(round), startMessageId: start,
            endMessageId: start + 1, text: `春日，守卫收下第${round}件铜钥匙。`, keywords: [] };
        memory.archivePool.push(entry); memory.levels[0].push(entry);
        memory.lastProcessedMessageId = start + 1; memory.lastProcessedRound = round;
    };
    for (let i = 0; i < rounds; i++) appendRound();
    const node = id => {
        const value = { textContent: '', value: '', hidden: false, disabled: false };
        nodes.set(id, value); return value;
    };
    const installStatusNodes = () => {
        for (const id of ['tiandao_vector_index_status', 'tiandao_vector_retry_save']) node(id);
        for (const kind of ['raw', 'fact']) for (const key of ['usable', 'pending', 'stale', 'stored', 'fill']) node(`tiandao_${kind}_vectors_${key}`);
    };
    return { api: scope.api, settings, ctx, memory, saves, status, confirmations, node, nodes, appendRound, installStatusNodes,
        confirm(value) { confirm = value; }, failSave() { failNextSave = true; },
        saveWith(fn) { metadataSaver = fn; }, saveVisibilityWith(fn) { visibilitySaver = fn; },
        readWith(fn) { readFields = fn; } };
}
function vectorResponse(input) {
    return new Response(JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [1, 0] })) }));
}

test('legacy switches map to one source and changing sources preserves facts and caches without network or backfill', async t => {
    const h = harness('sources');
    h.settings.longTermMemory = true;
    const cached = h.memory.rawVectors;
    const source = h.node('tiandao_retrieval_source'), status = h.node('tiandao_retrieval_status');
    h.node('tiandao_facts_retrieval_status'); h.node('tiandao_retrieval_topk');
    const mock = t.mock.method(globalThis, 'fetch', () => assert.fail('source selection must not request embeddings'));
    for (const [enabled, raw, expected] of [[false, true, 'off'], [true, false, 'summary'], [true, true, 'raw']]) {
        Object.assign(h.settings, { enableRetrieval: enabled, vectorRawMemory: raw });
        h.api.renderRetrievalSettings();
        assert.equal(source.value, expected);
    }
    h.api.setHistoryRetrievalSource('off');
    assert.equal(h.settings.enableRetrieval, false);
    assert.equal(h.settings.vectorRawMemory, false);
    h.api.setHistoryRetrievalSource('summary');
    assert.equal(h.settings.enableRetrieval, true);
    assert.equal(h.settings.vectorRawMemory, false);
    h.api.setHistoryRetrievalSource('raw');
    assert.equal(h.settings.enableRetrieval, true);
    assert.equal(h.settings.vectorRawMemory, true);
    h.settings.useEmbeddingApi = false;
    h.api.renderRetrievalSettings();
    assert.match(status.textContent, /待配置/);
    assert.equal(source.value, 'raw');
    assert.equal(h.settings.longTermMemory, true);
    assert.equal(h.memory.rawVectors, cached);
    assert.equal(h.confirmations.length, 0);
    assert.equal(mock.mock.callCount(), 0);
});

test('declining historical backfill leaves old gaps alone when a newly archived range syncs', async t => {
    const h = harness('decline'); h.confirm(false);
    const inputs = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const input = JSON.parse(options.body).input; inputs.push(input); return vectorResponse(input);
    });
    await h.api.runRawVectorBackfill();
    assert.equal(h.confirmations.length, 1);
    assert.equal(inputs.length, 0);
    h.appendRound();
    await h.api.saveChatMemory();
    await h.api.runRawVectorSync(h.ctx.chat, h.memory, { minMessageIndex: 4, maxMessageIndex: 5 });
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0].length, 2);
    assert.ok(inputs[0].every(text => text.includes('第3件')));
    assert.deepEqual(h.memory.rawVectors.map(entry => entry.index), [4, 5]);
    assert.equal(h.saves.at(-1).rawVectors.length, 2);
});

test('stopping manual backfill in the next request preserves the previous verified batch on disk', async t => {
    const h = harness('stop', 25), secondStarted = deferred();
    let requests = 0;
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const input = JSON.parse(options.body).input;
        if (++requests === 1) return vectorResponse(input);
        secondStarted.resolve();
        return new Promise((_resolve, reject) => options.signal.addEventListener('abort',
            () => reject(new DOMException('stopped', 'AbortError')), { once: true }));
    });
    const work = h.api.runRawVectorBackfill();
    await secondStarted.promise;
    assert.equal(h.saves.at(-1).rawVectors.length, 24);
    h.api.requestSummaryTaskStop();
    await work;
    assert.equal(requests, 2);
    assert.equal(h.saves.at(-1).rawVectors.length, 24);
    assert.equal(h.memory.rawVectors.length, 24);
    assert.match(h.status.at(-1), /已停止.*24/);
});

test('failed index persistence exposes a save retry which reuses the completed vectors', async t => {
    const h = harness('save-failure', 1); h.installStatusNodes(); h.failSave();
    const mock = t.mock.method(globalThis, 'fetch', async (_url, options) => vectorResponse(JSON.parse(options.body).input));
    await h.api.runRawVectorBackfill();
    assert.equal(h.saves.length, 0);
    assert.equal(h.memory.rawVectors.length, 2);
    assert.equal(h.api.pendingSave(), true);
    await h.api.refreshVectorIndexStatus();
    assert.equal(h.nodes.get('tiandao_vector_retry_save').hidden, false);
    assert.match(h.nodes.get('tiandao_vector_index_status').textContent, /尚未确认保存/);
    await h.api.retryVectorIndexSave();
    assert.equal(h.saves.at(-1).rawVectors.length, 2);
    assert.equal(h.api.pendingSave(), false);
    assert.equal(mock.mock.callCount(), 1);
});

test('index status reflects a model change without modifying memory or sending another request', async t => {
    const h = harness('stats', 1); h.installStatusNodes();
    const mock = t.mock.method(globalThis, 'fetch', async (_url, options) => vectorResponse(JSON.parse(options.body).input));
    await h.api.runRawVectorBackfill();
    await h.api.refreshVectorIndexStatus();
    assert.equal(h.nodes.get('tiandao_raw_vectors_usable').textContent, '2');
    assert.equal(h.nodes.get('tiandao_raw_vectors_stale').textContent, '0');
    const before = JSON.stringify(h.memory);
    h.settings.embeddingModel = 'another-model';
    await h.api.refreshVectorIndexStatus();
    assert.equal(h.nodes.get('tiandao_raw_vectors_usable').textContent, '0');
    assert.equal(h.nodes.get('tiandao_raw_vectors_stale').textContent, '2');
    assert.match(h.nodes.get('tiandao_raw_vectors_stored').textContent, /已保存 2 条/);
    assert.equal(h.nodes.get('tiandao_raw_vectors_fill').disabled, false);
    assert.equal(JSON.stringify(h.memory), before);
    assert.equal(mock.mock.callCount(), 1);
});

test('manual fact indexing works with history recall off and never embeds private facts', async t => {
    const h = harness('facts', 1);
    Object.assign(h.settings, { enableRetrieval: false, vectorRawMemory: false, longTermMemory: true });
    facts.applyFactChanges(h.memory, [
        { op: 'add', text: '公开：旅人持有铜钥匙。' }, { op: 'add', text: '私密：旅人的旧名。', visibility: 'private' },
    ], { kind: 'history', roundRange: '1', startMessageId: 0, endMessageId: 1, signature: 'fixture' });
    const inputs = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const input = JSON.parse(options.body).input; inputs.push(input); return vectorResponse(input);
    });
    await h.api.runVectorBackfill('fact');
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0].length, 1);
    assert.match(inputs[0][0], /公开/);
    assert.doesNotMatch(JSON.stringify(inputs), /私密|旧名/);
    assert.equal(h.saves.at(-1).factVectors.length, 1);
    assert.equal(h.settings.enableRetrieval, false);
    assert.equal(facts.getActiveFacts(h.memory).length, 2);
});

test('background raw indexing respects disabled recall and disabled raw replacement', async t => {
    const h = harness('disabled');
    const mock = t.mock.method(globalThis, 'fetch', () => assert.fail('disabled recall must not build raw indexes'));
    h.settings.enableRetrieval = false;
    await h.api.runRawVectorSync(h.ctx.chat, h.memory);
    Object.assign(h.settings, { enableRetrieval: true, autoHideOldMessages: false });
    await h.api.runRawVectorSync(h.ctx.chat, h.memory);
    assert.equal(mock.mock.callCount(), 0);
});

function fixtureVectors() {
    return [0, 1].map(index => ({ index, sig: 'fixture-' + index, model: 'fixture-vector', dim: 2, embedding: [1, 0] }));
}

test('a delayed vector save finishes before a pin edit and cannot overwrite its recovery point', { timeout: 2000 }, async () => {
    const h = harness('vector-before-pin', 1), started = deferred(), release = deferred();
    h.api.getChatMemory();
    h.memory.rawVectors = fixtureVectors();
    let calls = 0, disk;
    h.saveWith(async (_ctx, expected) => {
        const snapshot = structuredClone(expected);
        if (++calls === 1) { started.resolve(); await release.promise; }
        disk = snapshot;
        return { status: 'confirmed' };
    });
    const vectors = h.api.saveVectorIndexes(h.memory);
    await started.promise;
    const pin = h.api.updateMemoryPin(0);
    await new Promise(setImmediate);
    assert.equal(calls, 1, 'the edit must wait for the older native save');
    assert.notEqual(h.memory.archivePool[0].pinned, true);
    release.resolve();
    await Promise.all([vectors, pin]);
    assert.equal(calls, 2);
    assert.equal(disk.tiandao_memory.archivePool[0].pinned, true);
    assert.equal(disk.tiandao_memory.rawVectors.length, 2);
    assert.equal(disk.suwei_memory_recovery_v1.length, 1);
    assert.equal(h.memory.archivePool[0].pinned, true);
});

test('a delayed full-chat visibility save shares the vector persistence queue', { timeout: 2000 }, async () => {
    const h = harness('visibility-before-vector', 1), started = deferred(), release = deferred();
    h.api.getChatMemory();
    h.ctx.saveChat = async () => {};
    h.ctx.hideChatMessageRange = async () => {};
    let disk, vectorSaves = 0;
    h.saveVisibilityWith(async ctx => {
        const snapshot = structuredClone(ctx.chatMetadata);
        started.resolve();
        await release.promise;
        disk = snapshot;
        return { status: 'confirmed' };
    });
    h.saveWith(async (_ctx, expected) => {
        vectorSaves++;
        disk = structuredClone(expected);
        return { status: 'confirmed' };
    });
    h.api.queueVisibilitySave(h.ctx, []);
    await started.promise;
    h.memory.rawVectors = fixtureVectors();
    const vectors = h.api.saveVectorIndexes(h.memory);
    await new Promise(setImmediate);
    assert.equal(vectorSaves, 0);
    release.resolve();
    await Promise.all([vectors, h.api.waitVisibility()]);
    assert.equal(vectorSaves, 1);
    assert.equal(disk.tiandao_memory.rawVectors.length, 2);
    assert.equal(h.api.pendingSave(), false);
});

test('a failed checkpoint edit rolls back before the next queued snapshot', { timeout: 2000 }, async () => {
    const h = harness('failed-pin-then-save', 1), started = deferred(), release = deferred();
    h.api.getChatMemory();
    let calls = 0, disk;
    h.saveWith(async (_ctx, expected) => {
        if (++calls === 1) {
            started.resolve();
            await release.promise;
            return { status: 'failed', reason: 'offline' };
        }
        disk = structuredClone(expected);
        return { status: 'confirmed' };
    });
    const pin = h.api.updateMemoryPin(0);
    await started.promise;
    const next = h.api.saveChatMemory();
    release.resolve();
    await Promise.all([pin, next]);
    assert.equal(calls, 2);
    assert.notEqual(disk.tiandao_memory.archivePool[0].pinned, true);
    assert.equal(disk.suwei_memory_recovery_v1, undefined);
    assert.equal(h.ctx.chatMetadata.suwei_memory_recovery_v1, undefined);
});

for (const alreadyPersisted of [false, true]) {
    test(`a summary save retry fills its newly archived range (readback confirmed=${alreadyPersisted})`, { timeout: 2000 }, async t => {
        const h = harness('retry-range-' + alreadyPersisted, 1), inputs = [];
        const draft = structuredClone(h.memory);
        h.memory.archivePool = [];
        h.memory.levels[0] = [];
        h.memory.lastProcessedMessageId = -1;
        h.memory.lastProcessedRound = 0;
        h.api.seedPending(draft);
        if (alreadyPersisted) h.readWith(async () => ({ status: 'confirmed' }));
        t.mock.method(globalThis, 'fetch', async (_url, options) => {
            const input = JSON.parse(options.body).input;
            inputs.push(input);
            return vectorResponse(input);
        });
        assert.equal(await h.api.retryPendingSummarySave(), true);
        await h.api.waitVectors();
        assert.deepEqual(h.memory.rawVectors.map(entry => entry.index), [0, 1]);
        assert.equal(inputs.length, 1);
        assert.ok(inputs[0].every(text => text.includes('第1件')));
        h.appendRound();
        await h.api.saveChatMemory();
        await h.api.runRawVectorSync(h.ctx.chat, h.memory, { minMessageIndex: 2, maxMessageIndex: 3 });
        assert.equal(inputs.length, 2);
        assert.ok(inputs[1].every(text => text.includes('第2件')));
        assert.deepEqual(h.memory.rawVectors.map(entry => entry.index), [0, 1, 2, 3]);
        assert.equal(h.saves.at(-1).rawVectors.length, 4);
    });
}

for (const kind of ['facts', 'merge']) {
    test(`${kind} save retries do not backfill historical raw gaps`, async t => {
        const h = harness('retry-no-raw-' + kind, 1), draft = structuredClone(h.memory);
        h.memory.archivePool = [];
        h.memory.levels[0] = [];
        h.memory.lastProcessedMessageId = -1;
        h.memory.lastProcessedRound = 0;
        h.api.seedPending(draft, kind);
        const mock = t.mock.method(globalThis, 'fetch', () => assert.fail('this retry must not embed old history'));
        assert.equal(await h.api.retryPendingSummarySave(), true);
        await h.api.waitVectors();
        assert.equal(mock.mock.callCount(), 0);
        assert.equal(h.memory.rawVectors.length, 0);
    });
}

for (const operation of ['pin', 'L0 edit']) {
    test(`${operation} cannot stage or evict recovery points in an earlier vector save`, { timeout: 2000 }, async () => {
        const h = harness('checkpoint-isolation-' + operation, 1), started = deferred(), release = deferred();
        const key = 'suwei_memory_recovery_v1', originalText = h.memory.archivePool[0].text;
        h.ctx.chatMetadata[key] = [1, 2, 3].map(index => recovery.createRecoveryPoint(h.memory, h.ctx.chat, 'existing-' + index, index));
        h.api.getChatMemory();
        h.nodes.set('tiandao_story_page_timeline', { querySelector: () => ({ value: '新剧情摘要。' }) });
        let calls = 0, disk;
        h.saveWith(async (_ctx, expected) => {
            const snapshot = structuredClone(expected);
            if (++calls === 1) { started.resolve(); await release.promise; }
            if (calls === 3) return { status: 'failed', reason: 'edit save failed' };
            disk = snapshot;
            return { status: 'confirmed' };
        });
        const blocker = h.api.saveChatMemory({ syncFactVectors: false });
        await started.promise;
        h.memory.rawVectors = fixtureVectors();
        const vectors = h.api.saveVectorIndexes(h.memory);
        const edit = operation === 'pin' ? h.api.updateMemoryPin(0) : h.api.saveStoryEntry(0, 0);
        assert.deepEqual(h.ctx.chatMetadata[key].map(point => point.label), ['existing-1', 'existing-2', 'existing-3']);
        release.resolve();
        await Promise.all([blocker, vectors, edit]);
        assert.equal(calls, 3);
        assert.deepEqual(disk[key].map(point => point.label), ['existing-1', 'existing-2', 'existing-3']);
        assert.deepEqual(h.ctx.chatMetadata[key].map(point => point.label), ['existing-1', 'existing-2', 'existing-3']);
        assert.notEqual(h.ctx.chatMetadata.tiandao_memory.archivePool[0].pinned, true);
        assert.equal(h.ctx.chatMetadata.tiandao_memory.archivePool[0].text, originalText);
    });
}

test('automatic fact vector persistence cannot confirm an unrelated pending narrative draft', { timeout: 2000 }, async t => {
    const h = harness('fact-save-baseline', 1), started = deferred(), release = deferred();
    h.settings.longTermMemory = true;
    facts.applyFactChanges(h.memory, [{ op: 'add', text: '守卫代为保管铜钥匙。' }],
        { kind: 'history', roundRange: '1', startMessageId: 0, endMessageId: 1, signature: 'fixture' });
    h.api.getChatMemory();
    let calls = 0, disk;
    h.saveWith(async (_ctx, expected) => {
        assert.equal(++calls, 1, 'only the earlier confirmed baseline may reach the native saver');
        const snapshot = structuredClone(expected);
        started.resolve();
        await release.promise;
        disk = snapshot;
        return { status: 'confirmed' };
    });
    const mock = t.mock.method(globalThis, 'fetch', async (_url, options) => vectorResponse(JSON.parse(options.body).input));
    const blocker = h.api.saveChatMemory({ syncFactVectors: false });
    await started.promise;
    const indexing = h.api.runFactVectorSync(h.ctx, h.memory);
    await new Promise(setImmediate);
    assert.equal(h.memory.factVectors.length, 1);
    const original = h.memory.archivePool[0].text;
    h.memory.archivePool[0].text = '尚未确认保存的新摘要。';
    release.resolve();
    await Promise.all([blocker, indexing]);
    assert.equal(calls, 1);
    assert.equal(disk.tiandao_memory.archivePool[0].text, original);
    assert.equal(h.api.pendingSave(), true);
    assert.equal(h.memory.factVectors.length, 1, 'completed vectors stay available for a persistence-only retry');
    h.memory.archivePool[0].text = original;
    h.saveWith(null);
    await h.api.retryVectorIndexSave();
    assert.equal(h.api.pendingSave(), false);
    assert.equal(h.saves.at(-1).factVectors.length, 1);
    assert.equal(mock.mock.callCount(), 1);
});

test('a retry invalidated while queued does not announce or schedule a successful save', { timeout: 2000 }, async t => {
    const h = harness('cancel-queued-retry', 1), started = deferred(), release = deferred();
    const draft = structuredClone(h.memory);
    h.memory.archivePool = [];
    h.memory.levels[0] = [];
    h.memory.lastProcessedMessageId = -1;
    h.memory.lastProcessedRound = 0;
    h.api.getChatMemory();
    let calls = 0;
    h.saveWith(async () => { calls++; started.resolve(); await release.promise; return { status: 'confirmed' }; });
    const mock = t.mock.method(globalThis, 'fetch', () => assert.fail('cancelled drafts must not schedule vectors'));
    const blocker = h.api.saveChatMemory({ syncFactVectors: false });
    await started.promise;
    h.api.seedPending(draft);
    const retry = h.api.retryPendingSummarySave();
    h.ctx.chat[1].mes = '源回复已修改。';
    assert.equal(h.api.getPendingSummarySave(), null);
    release.resolve();
    await blocker;
    assert.equal(await retry, false);
    assert.equal(calls, 1);
    assert.equal(h.memory.lastProcessedMessageId, -1);
    assert.equal(mock.mock.callCount(), 0);
    assert.ok(h.status.every(text => !text.includes('摘要已保存')));
});
