import "./fixtures/tavern-host.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import * as engine from "../memory-engine.js";
import { buildSourceProvenance } from "../source-provenance.js";
import { buildLedgerOverview } from '../ledger-overview.js';
import { characterExperiences } from '../character-events.js';
import { characterKnowledge } from '../character-memory.js';
import { buildCharacterPlans } from '../character-plans.js';
import { canCheckTodo, describeTodo, sameTodoView, setTodoCompletion, todoForViewer, todoStatus } from '../todo-memory.js';
import * as characterArchiveView from '../character-archive.js';
import { bindMvuReader } from '../mvu-reader.js';
import * as cleanup from '../memory-cleanup.js';
import * as recovery from "../recovery-store.js";
import * as history from "../history-builder.js";
import * as hostPrompt from "../host-prompt.js";
import * as stateProtocol from "../state-protocol.js";
import * as hostPersistence from "../host-persistence.js";
import * as visibility from "../native-visibility.js";
import * as bridge from "../prompt-bridge.js";
import * as memoryBackup from "../memory-backup.js";
import * as longTermMemory from "../long-term-memory.js";
import * as factVectors from "../fact-vectors.js";
import * as roleplayContext from "../roleplay-context.js";
import * as archiveIndexCache from '../archive-index-cache.js';
import * as archiveRecords from '../archive-records.js';
import * as world from '../world-story.js';
import * as liveArchive from '../live-archive.js';
import * as evidence from '../evidence-view.js';
import { createSummaryTaskGate } from "../task-gate.js";
import { createDebouncedTask } from '../debounced-task.js';

const source = (await readFile(new URL("../index.js", import.meta.url), "utf8"))
    .replace(/^import[\s\S]*?;\r?\n/gm, "")
    .split("(async function initTiandaoMemoryExtension()")[0];
function makeContext(id = "a") {
    const memory = engine.createEmptyMemoryData();
    memory.stateLedger.time = "清晨";
    memory.stateLedger.characters = { 旅人: { location: "城门", statusAndAction: "等待", wear: "布衣", inventory: [], removedItemsLock: [] } };
    return {
        chatId: id, characterId: 0, characters: [{ avatar: "test.png" }],
        getCurrentChatId: () => id, getRequestHeaders: () => ({ "X-CSRF-Token": "test" }),
        name1: "旅人", name2: "守卫",
        chat: [{ is_user: true, mes: "钥匙呢" }, { is_user: false, mes: "在这里" }],
        chatMetadata: { tiandao_memory: memory },
        extensionSettings: { "tiandao-memory-engine": { ...engine.DEFAULT_SETTINGS, enableRetrieval: false, autoHideOldMessages: false } },
        saveMetadata: async () => {},
        setExtensionPrompt(_key, text) { this.injected = text; },
    };
}
function harness({ renderTimeline = false, nativeSync = false, events = false } = {}) {
    let current = makeContext();
    const messages = [], readers = [];
    const nodes = new Map();
    for (const name of ["tiandao_injection_text", "tiandao_injection_info", "tiandao_injection_copy", "tiandao_recovery_select"]) nodes.set(name, { value: "", textContent: "", disabled: false });
    class Reader {
        constructor() { readers.push(this); }
        readAsText() {}
        async complete(value) { this.result = value; await this.onload(); }
    }
    const persisted = new Map(), persistedChats = new Map();
    let nativeSaves = 0, swipeRefreshes = 0, readbacks = 0, readbackAvailable = true, confirmFn = () => true;
    const listeners = new Map();
    const eventTypes = Object.fromEntries(["WORLD_INFO_ACTIVATED", "CHAT_CHANGED", "GENERATION_STARTED", "GENERATION_ENDED", "GENERATION_STOPPED", "GENERATE_AFTER_DATA", "CHAT_COMPLETION_PROMPT_READY", "USER_MESSAGE_RENDERED", "CHARACTER_MESSAGE_RENDERED", "MESSAGE_EDITED", "MESSAGE_UPDATED", "MESSAGE_DELETED", "MESSAGE_SWIPED"].map(name => [name, name]));
    const eventSource = { on(name, listener) { if (!listeners.has(name)) listeners.set(name, []); listeners.get(name).push(listener); },
        async emit(name, ...args) { for (const listener of listeners.get(name) || []) await listener(...args); } };
    const installed = new WeakSet();
    const contextKey = ctx => JSON.stringify([ctx.characters?.[ctx.characterId]?.avatar, ctx.chatId]);
    const installStorage = ctx => {
        if (installed.has(ctx)) return;
        installed.add(ctx);
        ctx.eventSource = eventSource; ctx.eventTypes = eventTypes;
        ctx.extensionPrompts = {};
        ctx.setExtensionPrompt = function(key, text, position, depth, scan, role) {
            this.injected = text; this.extensionPrompts[key] = { value: text, position, depth, scan, role };
        };
        ctx.swipe = { refresh: () => { swipeRefreshes++; }, state: () => "none" };
        if (nativeSync) ctx.saveChat = async () => {
            nativeSaves++;
            persisted.set(contextKey(ctx), structuredClone(ctx.chatMetadata));
            persistedChats.set(contextKey(ctx), structuredClone(ctx.chat));
        };
        if (!persisted.has(contextKey(ctx))) persisted.set(contextKey(ctx), structuredClone(ctx.chatMetadata));
        let saver = ctx.saveMetadata;
        Object.defineProperty(ctx, 'saveMetadata', { configurable: true, enumerable: true,
            get: () => typeof saver !== 'function' ? saver : async () => {
                const key = contextKey(ctx), snapshot = structuredClone(ctx.chatMetadata);
                const result = await saver();
                if (result !== false && result?.ok !== false) persisted.set(key, snapshot);
                return result;
            },
            set: value => { saver = value; },
        });
    };
    installStorage(current);
    const scope = vm.createContext({
        buildLedgerOverview, ...characterArchiveView, bindMvuReader, characterExperiences, characterKnowledge, buildCharacterPlans,
        canCheckTodo, describeTodo, sameTodoView, setTodoCompletion, todoForViewer, todoStatus,
        ...cleanup, ...engine, ...recovery, ...history, ...hostPrompt, ...stateProtocol, ...hostPersistence, ...visibility, ...bridge, ...memoryBackup, ...longTermMemory, ...factVectors, ...roleplayContext, ...archiveIndexCache, ...archiveRecords, ...liveArchive, ...world, ...evidence, createSummaryTaskGate, createDebouncedTask,
        window: {}, SillyTavern: { getContext: () => current },
        document: { getElementById: id => nodes.get(id) || null },
        FileReader: Reader, confirm: (...args) => confirmFn(...args), console,
        fetch: async (url, options) => {
            const body = JSON.parse(options?.body || "{}");
            if (url === "/api/chats/get" || url === "/api/chats/group/get") {
                readbacks++;
                if (!readbackAvailable) throw Error("readback temporarily unavailable");
                const key = JSON.stringify([body.avatar_url, body.file_name]);
                return { ok: true, json: async () => [{ chat_metadata: structuredClone(persisted.get(key) || {}) }, ...structuredClone(persistedChats.get(key) || [])] };
            }
            return globalThis.fetch(url, options);
        },
        setTimeout, clearTimeout, AbortController, Map, Set, WeakMap, WeakSet,
    });
    scope.messages = messages;
    scope.renderTimeline = renderTimeline;
    scope.nativeSync = nativeSync; scope.registerEvents = events;
    vm.runInContext(source + '\nconst nativeSyncHidden = syncHiddenMessagesState; updateFloatingWidgetUI = () => { if (renderTimeline) renderStoryTimeline(); }; renderRecoveryPoints = () => {}; if (!renderTimeline) renderStoryTimeline = () => {}; if (!nativeSync) syncHiddenMessagesState = () => {}; updateStatusBar = text => messages.push(text); globalThis.api = { scanChatHistory, organizeStoryMemory, runStoryResummarize, resummarizeStoryRange, getPendingBacklog, buildResummarizePlan, resummarizeRoundInPlace, refreshLedgerFromLatestL0, enqueueLiveStateUpdates, enqueuePendingAiTurns, processSingleAiTurn, refreshPromptInjection, retryPendingSummarySave, retryHierarchyMerges, getPendingSummarySave, recoverPendingSummaries, renderStoryRecoveryState, invalidateActiveSummaryWork, syncLegacyHidden: nativeSyncHidden, saveChatMemory, registerMemoryEvents, flushVisibility: () => visibilitySaveQueue, getCachedRoundIndex, interceptor: globalThis.tiandaoMemoryInterceptor, requestSummaryTaskStop, checkpointBeforeChange, importMemoryJsonFile, restoreSelectedRecovery, buildTimelineHtml, buildLedgerHtml, getLedgerFreshness, invalidateRoundIndexCache, updateTodoCompletion, deleteLedgerItem, memoryOperationBusy, clearCurrentChatMemory, saveStoryEntry: window.tiandaoSaveStoryEntry, preview: () => lastInjectionPreview, setScope: value => {storyMemoryScope=value}, setSearch: value => {storySearchQuery=value} }; if (registerEvents) registerMemoryEvents();', scope);
    vm.runInContext('Object.assign(api, { bindCleanupPanel, cleanup: () => cleanupPreview, selectLedgerCharacter, reorganizeCurrentRoundState, saveCurrentWidgetScroll, restoreCurrentWidgetScroll, captureLedgerDisclosureState });', scope);
    vm.runInContext('Object.assign(api, { bindWorldArchiveUI, refreshMvu: () => refreshMvuReader() });', scope);
    vm.runInContext('api.resummarizeStoryEntry = window.tiandaoResummarizeStoryEntry;', scope);
    return { api: scope.api, nodes, readers, messages, setConfirm: callback => { confirmFn = callback; },
        current: () => current, switchTo: value => { installStorage(value); current = value; }, document: scope.document, window: scope.window,
        persist: value => persisted.set(contextKey(current), structuredClone(value || current.chatMetadata)),
        emit: (name, ...args) => eventSource.emit(name, ...args), nativeSaves: () => nativeSaves, swipeRefreshes: () => swipeRefreshes,
        persistedChat: () => persistedChats.get(contextKey(current)),
        readbacks: () => readbacks, setReadbackAvailable: value => { readbackAvailable = value; },
    };
}

test("widget preview equals the replacement history and clears on pause or chat change", async () => {
    const h = harness();
    await h.api.refreshPromptInjection();
    assert.equal(h.current().injected, "");
    assert.equal(h.nodes.get("tiandao_injection_text").value, h.api.preview().text);
    assert.equal(h.api.preview().text, history.formatHistoryPreview(h.api.preview().messages));
    h.current().extensionSettings["tiandao-memory-engine"].enabled = false;
    await h.api.refreshPromptInjection();
    assert.equal(h.current().injected, "");
    assert.equal(h.api.preview(), null);
    h.switchTo(makeContext("b"));
    await h.api.refreshPromptInjection();
    assert.equal(h.api.preview().chatKey, "b");
});

test("import saves a recovery point and does not graft vectors or state from colliding ids", async () => {
    const h = harness();
    const current = h.current();
    current.chatMetadata.tiandao_memory.archivePool = [{ id: "shared", level: 0, roundRange: "1", text: "旧文字", embedding: [1, 0], embeddingModel: "private", postStateSnapshot: { time: "原状态", characters: {}, todosAndPromises: [] } }];
    const imported = engine.createEmptyMemoryData();
    imported.archivePool = [{ id: "shared", level: 0, roundRange: "1", text: "新剧情" }];
    h.api.importMemoryJsonFile({ size: 100 });
    await h.readers[0].complete(JSON.stringify(imported));
    const metadata = current.chatMetadata;
    assert.equal(metadata.suwei_memory_recovery_v1.length, 1);
    assert.equal(metadata.suwei_memory_recovery_v1[0].label, "导入记忆");
    assert.equal(metadata.tiandao_memory.archivePool[0].embedding, undefined);
    assert.notEqual(metadata.tiandao_memory.archivePool[0].postStateSnapshot?.time, "原状态");
    assert.equal(metadata.tiandao_memory.archivePool[0].text, "新剧情");
});

test("import cannot land in a different chat while the file is being read", async () => {
    const h = harness();
    const original = h.current();
    h.api.importMemoryJsonFile({ size: 100 });
    const next = makeContext("b");
    h.switchTo(next);
    await h.readers[0].complete(JSON.stringify(engine.createEmptyMemoryData()));
    assert.equal(original.chatMetadata.suwei_memory_recovery_v1, undefined);
    assert.equal(next.chatMetadata.suwei_memory_recovery_v1, undefined);
    assert.equal(next.chatMetadata.tiandao_memory.stateLedger.time, "清晨");
    assert.ok(h.messages.some(message => message.includes("已切换聊天")));
});

test("failed import persistence restores the original memory object", async () => {
    const h = harness();
    const previous = h.current().chatMetadata.tiandao_memory;
    h.current().saveMetadata = async () => { throw Error("disk full"); };
    h.api.importMemoryJsonFile({ size: 100 });
    await h.readers[0].complete(JSON.stringify(engine.createEmptyMemoryData()));
    assert.equal(h.current().chatMetadata.tiandao_memory, previous);
    assert.equal(previous.stateLedger.time, "清晨");
    assert.ok(h.messages.some(message => message.includes("disk full")));
});

test("restore failure keeps current memory and a successful restore makes a redo point", async () => {
    const h = harness();
    assert.equal(h.api.checkpointBeforeChange("edit").stage(), true);
    const point = h.current().chatMetadata.suwei_memory_recovery_v1[0];
    h.nodes.get("tiandao_recovery_select").value = point.id;
    h.current().chatMetadata.tiandao_memory.stateLedger.time = "夜晚";
    const previous = h.current().chatMetadata.tiandao_memory;
    h.current().saveMetadata = async () => { throw Error("disk full"); };
    await h.api.restoreSelectedRecovery();
    assert.equal(h.current().chatMetadata.tiandao_memory, previous);
    h.current().saveMetadata = async () => {};
    await h.api.restoreSelectedRecovery();
    assert.equal(h.current().chatMetadata.tiandao_memory.stateLedger.time, "清晨");
    assert.equal(h.current().chatMetadata.suwei_memory_recovery_v1.at(-1).memory.stateLedger.time, "夜晚");
});

test("old pinned entries obey timeline sort and archive search", () => {
    const h = harness();
    const memory = h.current().chatMetadata.tiandao_memory;
    const early = { id: "early", level: 0, roundRange: "1", text: "铜钥匙约定", pinned: true };
    const recent = { id: "recent", level: 0, roundRange: "8", text: "码头见面" };
    memory.archivePool = [early, recent]; memory.levels[0] = [recent];
    const html = h.api.buildTimelineHtml(memory);
    assert.ok(html.indexOf("码头见面") < html.indexOf("铜钥匙约定"));
    h.api.setScope("all"); h.api.setSearch("铜钥匙");
    const filtered = h.api.buildTimelineHtml(memory);
    assert.ok(filtered.includes("铜钥匙约定"));
    assert.ok(!filtered.includes("码头见面"));
    h.api.setScope("pinned"); h.api.setSearch("");
    assert.ok(!h.api.buildTimelineHtml(memory).includes("码头见面"));
});

test("failed todo persistence rolls back the normalized ledger and releases the edit lock", async () => {
    const h = harness();
    const memory = h.current().chatMetadata.tiandao_memory;
    memory.stateLedger.todosAndPromises = [{ id: "promise", text: "归还铜钥匙", completed: false }];
    let rejectSave, startSave;
    const started = new Promise(resolve => { startSave = resolve; });
    h.current().saveMetadata = () => new Promise((resolve, reject) => { rejectSave = reject; startSave(); });
    const pending = h.api.updateTodoCompletion("promise", true);
    await started;
    assert.equal(h.api.memoryOperationBusy(), true);
    assert.equal(h.api.checkpointBeforeChange("blocked"), false);
    engine.normalizeMemoryData(memory);
    h.current().saveMetadata = async () => {};
    rejectSave(Error("disk full"));
    await pending;
    assert.equal(memory.stateLedger.todosAndPromises[0].completed, false);
    assert.equal(h.api.memoryOperationBusy(), false);
    await h.api.updateTodoCompletion("promise", true);
    assert.equal(memory.stateLedger.todosAndPromises[0].completed, true);
});

test("failed inventory persistence restores normalized items and permits a retry", async () => {
    const h = harness();
    const memory = h.current().chatMetadata.tiandao_memory;
    memory.stateLedger.characters.旅人.inventory = ["铜钥匙"];
    let rejectSave, startSave;
    const started = new Promise(resolve => { startSave = resolve; });
    h.current().saveMetadata = () => new Promise((resolve, reject) => { rejectSave = reject; startSave(); });
    const pending = h.api.deleteLedgerItem("旅人", "inventory", 0);
    await started;
    assert.equal(h.api.memoryOperationBusy(), true);
    engine.normalizeMemoryData(memory);
    h.current().saveMetadata = async () => {};
    rejectSave(Error("disk full"));
    await pending;
    assert.deepEqual(Array.from(memory.stateLedger.characters.旅人.inventory), ["铜钥匙"]);
    assert.equal(h.api.memoryOperationBusy(), false);
    await h.api.deleteLedgerItem("旅人", "inventory", 0);
    assert.equal(memory.stateLedger.characters.旅人.inventory.length, 0);
});

test("failed placed-item persistence restores the list and permits a retry", async () => {
    const h = harness();
    const memory = h.current().chatMetadata.tiandao_memory;
    memory.stateLedger.characters.旅人.placedItems = ["黄铜提灯：炼金室墙柱铁钩"];
    let rejectSave, startSave;
    const started = new Promise(resolve => { startSave = resolve; });
    h.current().saveMetadata = () => new Promise((resolve, reject) => { rejectSave = reject; startSave(); });
    const pending = h.api.deleteLedgerItem("旅人", "placed", 0);
    await started;
    assert.equal(h.api.memoryOperationBusy(), true);
    engine.normalizeMemoryData(memory);
    h.current().saveMetadata = async () => {};
    rejectSave(Error("disk full"));
    await pending;
    assert.deepEqual(Array.from(memory.stateLedger.characters.旅人.placedItems), ["黄铜提灯：炼金室墙柱铁钩"]);
    assert.equal(h.api.memoryOperationBusy(), false);
    await h.api.deleteLedgerItem("旅人", "placed", 0);
    assert.deepEqual(memory.stateLedger.characters.旅人.placedItems, []);
});

test("a failed save after switching chats cannot save or report errors into the next chat", async () => {
    const h = harness();
    const original = h.current();
    original.chatMetadata.tiandao_memory.stateLedger.todosAndPromises = [{ id: "promise", text: "归还铜钥匙", completed: false }];
    let rejectSave, startSave;
    const started = new Promise(resolve => { startSave = resolve; });
    original.saveMetadata = () => new Promise((resolve, reject) => { rejectSave = reject; startSave(); });
    const pending = h.api.updateTodoCompletion("promise", true);
    await started;
    const next = makeContext("b");
    let nextSaves = 0;
    next.saveMetadata = async () => { nextSaves++; };
    h.switchTo(next);
    rejectSave(Error("disk full"));
    await pending;
    assert.equal(nextSaves, 0);
    assert.equal(original.chatMetadata.tiandao_memory.stateLedger.todosAndPromises[0].completed, false);
    assert.equal(h.api.memoryOperationBusy(), false);
    assert.ok(!h.messages.some(message => message.includes("disk full")));
});

test("failed clear restores the original memory and releases the mutation lock", async () => {
    const h = harness();
    const original = h.current().chatMetadata.tiandao_memory;
    let rejectSave, startSave;
    const started = new Promise(resolve => { startSave = resolve; });
    h.current().saveMetadata = () => new Promise((resolve, reject) => { rejectSave = reject; startSave(); });
    const pending = h.api.clearCurrentChatMemory();
    await started;
    assert.equal(h.api.memoryOperationBusy(), true);
    assert.notEqual(h.current().chatMetadata.tiandao_memory, original);
    rejectSave(Error("disk full"));
    await pending;
    assert.equal(h.current().chatMetadata.tiandao_memory, original);
    assert.equal(original.stateLedger.time, "清晨");
    assert.equal(h.api.memoryOperationBusy(), false);
    h.current().saveMetadata = async () => {};
    await h.api.clearCurrentChatMemory();
    assert.equal(h.current().chatMetadata.tiandao_memory.stateLedger.time, "未知时间");
});

test("a failed clear after switching chats preserves the original without touching the new chat", async () => {
    const h = harness();
    const original = h.current();
    const originalMemory = original.chatMetadata.tiandao_memory;
    let rejectSave, startSave;
    const started = new Promise(resolve => { startSave = resolve; });
    original.saveMetadata = () => new Promise((resolve, reject) => { rejectSave = reject; startSave(); });
    const pending = h.api.clearCurrentChatMemory();
    await started;
    const next = makeContext("b");
    h.switchTo(next);
    rejectSave(Error("disk full"));
    await pending;
    assert.equal(original.chatMetadata.tiandao_memory, originalMemory);
    assert.equal(next.chatMetadata.tiandao_memory.stateLedger.time, "清晨");
    assert.equal(h.api.memoryOperationBusy(), false);
    assert.ok(!h.messages.some(message => message.includes("disk full")));
});

test("saving an edited L0 holds the mutation lock and rolls back on persistence failure", async () => {
    const h = harness();
    const memory = h.current().chatMetadata.tiandao_memory;
    const entry = {id: "entry", level: 0, roundRange: "1", startMessageId: 0, endMessageId: 1, text: "原剧情"};
    memory.archivePool = [entry]; memory.levels[0] = [entry];
    h.nodes.set("tiandao_story_page_timeline", {querySelector: () => ({value: "新剧情"})});
    let rejectSave, startSave;
    const started = new Promise(resolve => { startSave = resolve; });
    h.current().saveMetadata = () => new Promise((resolve, reject) => { rejectSave = reject; startSave(); });
    const pending = h.api.saveStoryEntry(0, 0);
    await started;
    assert.equal(h.api.memoryOperationBusy(), true);
    h.current().saveMetadata = async () => {};
    rejectSave(Error("disk full"));
    await pending;
    assert.equal(memory.levels[0][0].text, "原剧情");
    assert.equal(memory.archivePool[0].text, "原剧情");
    assert.equal(h.api.memoryOperationBusy(), false);
});

for (const operation of ['L0 edit', 'clear']) {
    for (const event of ['MESSAGE_EDITED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED']) {
        for (const replaceChat of [false, true]) {
            test(`${operation} keeps ${event} rollback after an older replacement save failure${replaceChat ? ' with a replaced chat array' : ''}`,
                { timeout: 3000 }, async t => {
                    const h = harness({ events: true }), ctx = h.current(), metadata = ctx.chatMetadata;
                    const memory = metadata.tiandao_memory, ledger = structuredClone(memory.stateLedger);
                    const entry = { id: 'saved-l0', level: 0, roundRange: '1', startMessageId: 0,
                        endMessageId: 1, text: '应随原文撤销的旧剧情', postStateSnapshot: ledger };
                    memory.archivePool = [entry]; memory.levels[0] = [entry];
                    memory.lastProcessedMessageId = 1; memory.lastProcessedRound = 1;
                    memory.stateSync = { version: 1,
                        base: { endMessageId: -1, round: 0, ledger: engine.createEmptyMemoryData().stateLedger },
                        entries: [{ endMessageId: 1, round: 1, postStateSnapshot: ledger }], lastError: null };
                    longTermMemory.applyFactChanges(memory, [{ op: 'add', text: '应随原文撤销的旧事实' }],
                        { kind: 'history', roundRange: '1', startMessageId: 0, endMessageId: 1, signature: 'saved-source' });
                    engine.normalizeMemoryData(memory);
                    Object.assign(ctx.extensionSettings['tiandao-memory-engine'], {
                        autoSummarizePerTurn: false, longTermMemory: true, useEmbeddingApi: false, vectorRawMemory: false,
                    });
                    h.nodes.set('tiandao_story_page_timeline', { querySelector: () => ({ value: '尚未保存的手动摘要' }) });
                    await h.emit('USER_MESSAGE_RENDERED');
                    h.persist();
                    const external = t.mock.method(globalThis, 'fetch', async () => assert.fail('native rollback must not call a model'));
                    let start, rejectSave, laterSaves = 0;
                    const started = new Promise(resolve => { start = resolve; });
                    ctx.saveMetadata = () => new Promise((_resolve, reject) => { rejectSave = reject; start(); });
                    t.after(() => rejectSave?.(Error('fixture cleanup')));
                    const work = operation === 'clear' ? h.api.clearCurrentChatMemory() : h.api.saveStoryEntry(0, 0);
                    await started;
                    const staged = metadata.tiandao_memory, applied = engine.buildMemoryUpdateBaseline(staged);
                    assert.notEqual(staged, memory);
                    assert.equal(h.api.memoryOperationBusy(), true);
                    const saveLater = async () => { laterSaves++; };
                    if (replaceChat) h.switchTo({ ...ctx, chat: structuredClone(ctx.chat), chatMetadata: metadata, saveMetadata: saveLater });
                    else ctx.saveMetadata = saveLater;
                    const current = h.current();
                    assert.equal(current.chatMetadata, metadata);
                    if (event === 'MESSAGE_DELETED') current.chat.splice(1, 1);
                    else current.chat[1].mes = '原文已经改写，旧剧情与旧事实均已失效';
                    const rollback = h.emit(event, 1);
                    await new Promise(setImmediate);
                    assert.equal(staged.archivePool.length, 0);
                    assert.equal(longTermMemory.getActiveFacts(staged).length, 0);
                    assert.equal(staged.lastProcessedMessageId, -1);
                    assert.equal(engine.getStateLedgerCursor(staged).endMessageId, -1);
                    if (operation === 'clear') {
                        assert.equal(engine.buildMemoryUpdateBaseline(staged), applied,
                            'an empty replacement must be invalidated by the source change even when memory stays unchanged');
                    } else assert.equal(laterSaves, 0, 'the newer native rollback must wait for the older native save');
                    const afterEvent = JSON.stringify(staged);
                    rejectSave(Error('older replacement save failed'));
                    await Promise.all([work, rollback]);
                    if (operation === 'L0 edit') assert.equal(laterSaves, 1, 'the rolled-back state is saved after the older operation releases the queue');
                    assert.equal(metadata.tiandao_memory, staged, 'the previous memory object must not be reattached');
                    assert.equal(JSON.stringify(metadata.tiandao_memory), afterEvent);
                    assert.equal(h.api.getPendingSummarySave(), null);
                    assert.equal(h.api.memoryOperationBusy(), false);
                    const savesBeforeRetry = laterSaves;
                    assert.equal(await h.api.retryPendingSummarySave(), true);
                    assert.equal(laterSaves, savesBeforeRetry);
                    assert.equal(external.mock.callCount(), 0);
                });
        }
    }
}

for (const roundCount of [1, 2]) {
    test(`a newly archived ${roundCount}-round L0 appears on the default story timeline inside the raw window`, async t => {
        const h = harness({ renderTimeline: true });
        const context = h.current();
        const settings = context.extensionSettings["tiandao-memory-engine"];
        Object.assign(settings, {
            autoHideOldMessages: true,
            keepRecentRoundsCount: 5,
            apiUrl: "https://example.invalid/v1",
            apiKey: "test-key",
            model: "test-model",
        });
        if (roundCount === 2) {
            context.chat.push({ is_user: true, mes: "还需要什么？" }, { is_user: false, mes: "一封信。" });
        }
        const text = "守卫答应替旅人保管铜钥匙。";
        const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ l0_summary: text, keywords: [], stateLedger: {} }) } }],
        }), { headers: { "Content-Type": "application/json" } }));
        const timeline = { innerHTML: "" };
        h.nodes.set("tiandao_story_page_timeline", timeline);
        const saved = [];
        context.saveMetadata = async () => saved.push(context.chatMetadata.tiandao_memory.archivePool.map(item => item.text));
        const lastFloor = context.chat.length - 1;
        const groupTurns = Array.from({ length: roundCount }, (_, i) => ({ idx: i * 2 + 1 }));
        assert.equal(await h.api.processSingleAiTurn(lastFloor, false, { groupTurns }), true);
        assert.equal(fetchMock.mock.callCount(), 1);
        assert.equal(saved.at(-1)[0], text);
        assert.ok(timeline.innerHTML.includes(text), "default timeline should show the newly saved L0");
        assert.ok(!context.injected.includes(text), "the raw messages already cover the L0 for the model");
    });
}


function mockSummary(t, h) {
    Object.assign(h.current().extensionSettings['tiandao-memory-engine'], { apiUrl: 'https://summary.test/v1', apiKey: 'test', model: 'test', autoSummarizePerTurn: false });
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        calls++;
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ l0_summary: '守卫答应保管铜钥匙。', keywords: [], stateLedger: {} }) } }] }), { headers: { 'Content-Type': 'application/json' } });
    });
    return () => calls;
}

test('blank or image-only replies advance the cursor without a summary request', async t => {
    const h = harness(), calls = mockSummary(t, h), ctx = h.current();
    ctx.chat[1].mes = '图片已生成：<img src="/generated.png">';
    assert.equal(await h.api.processSingleAiTurn(1), true);
    assert.equal(calls(), 0);
    assert.equal(ctx.chatMetadata.tiandao_memory.lastProcessedMessageId, 1);
    assert.equal(ctx.chatMetadata.tiandao_memory.archivePool.length, 0);
});

test('a reply with narrative plus image markup still reaches the summary request', async t => {
    const h = harness(), calls = mockSummary(t, h), ctx = h.current();
    ctx.chat[1].mes = '她把灯笼放到窗边。<img src="/generated.png">';
    assert.equal(await h.api.processSingleAiTurn(1), true);
    assert.equal(calls(), 1);
    assert.equal(ctx.chatMetadata.tiandao_memory.archivePool.length, 1);
});

test('independent state sync advances past a blank or image-only reply without an API request', async t => {
    const { h, ctx, memory } = liveModeHarness('independent', { autoSummarizePerTurn: false });
    const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('空回不得调用模型'); });
    ctx.chat.push({ is_user: true, mes: '问题1' }, { is_user: false, mes: '图片已生成：<img src="/generated.png">' });
    h.api.invalidateRoundIndexCache(ctx.chat);
    await h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    assert.equal(engine.getStateLedgerCursor(memory).round, 1);
    assert.equal(memory.stateSync.lastError, null);
    assert.equal(fetch.mock.callCount(), 0);
});

test('main-response state sync skips a blank reply when it has no state block', async t => {
    const { h, ctx, memory } = liveModeHarness('main_response', { autoSummarizePerTurn: false });
    const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('空回不得调用模型'); });
    ctx.chat.push({ is_user: true, mes: '问题1' }, { is_user: false, mes: '![generated](/generated.png)' });
    h.api.invalidateRoundIndexCache(ctx.chat);
    await h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    assert.equal(engine.getStateLedgerCursor(memory).round, 1);
    assert.equal(memory.stateSync.lastError, null);
    assert.equal(fetch.mock.callCount(), 0);
});

function mergeJsonResponse(text = '景和三年春，守卫接下铜钥匙。') {
    return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), {
        headers: { 'Content-Type': 'application/json' },
    });
}
function hierarchyRetryFixture(h, count = 8) {
    const ctx = h.current(), memory = ctx.chatMetadata.tiandao_memory;
    Object.assign(ctx.extensionSettings['tiandao-memory-engine'], {
        apiUrl: 'https://merge.test/v1', apiKey: 'test', model: 'merge-model',
        mergeChunkSize: 2, l0RoundsPerSummary: 1, autoSummarizePerTurn: true,
        l0MergeMode: 'auto', summarizeTiming: 'after_reply', summaryRetryCount: 0,
    });
    ctx.chat = Array.from({ length: count }, (_, index) => [
        { is_user: true, mes: '问题' + (index + 1) },
        { is_user: false, mes: '剧情' + (index + 1) },
    ]).flat();
    const entries = Array.from({ length: count }, (_, index) => ({
        id: 'l0-' + (index + 1), level: 0, roundRange: String(index + 1),
        startMessageId: index * 2, endMessageId: index * 2 + 1,
        text: '第' + (index + 1) + '轮事实',
    }));
    memory.archivePool = entries;
    memory.levels = { 0: entries.slice(), 1: [], 2: [], 3: [] };
    memory.lastProcessedMessageId = count * 2 - 1;
    memory.lastProcessedRound = count;
    engine.normalizeMemoryData(memory);
    h.api.invalidateRoundIndexCache(ctx.chat);
    return { ctx, memory, settings: ctx.extensionSettings['tiandao-memory-engine'] };
}

function mockStoryOrganization(t) {
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options = {}) => {
        const body = JSON.parse(options.body || '{}');
        const kind = body.messages?.[0]?.content?.includes('l0_summary') ? 'summary' : 'merge';
        requests.push({ kind, body });
        return mergeJsonResponse(kind === 'summary'
            ? JSON.stringify({ l0_summary: '守卫补记收到铜钥匙。', keywords: [], stateLedger: {} })
            : '春日，守卫收到铜钥匙并答应保管。');
    });
    return requests;
}

for (const entryPoint of ['organizeStoryMemory', 'recoverPendingSummaries', 'scanChatHistory']) {
    for (const flag of ['generating', 'isGenerating boolean', 'isGenerating function']) {
        test(entryPoint + ' refuses unfinished replies while the host reports ' + flag, async t => {
            const h = harness(), { ctx, memory, settings } = hierarchyRetryFixture(h, 7);
            Object.assign(settings, { autoSummarizePerTurn: false, summarizeTiming: 'on_next_send' });
            ctx.chat.push({ is_user: true, mes: '请保管钥匙' }, { is_user: false, mes: '守卫接过铜钥匙。' });
            h.api.invalidateRoundIndexCache(ctx.chat);
            if (flag === 'generating') ctx.generating = true;
            else ctx.isGenerating = flag === 'isGenerating function' ? () => true : true;
            const before = JSON.stringify(memory);
            let saves = 0;
            ctx.saveMetadata = async () => { saves++; };
            const requests = mockStoryOrganization(t);
            h.nodes.set('tiandao_story_organize_btn', { disabled: false, textContent: '', title: '' });
            h.api.renderStoryRecoveryState(memory);
            assert.equal(h.nodes.get('tiandao_story_organize_btn').disabled, true);
            await h.api[entryPoint]({ innerHTML: '' });
            assert.equal(requests.length, 0, 'streaming replies must never reach the summary API');
            assert.equal(saves, 0);
            assert.equal(JSON.stringify(memory), before, 'refusing organization must not advance the archive cursor');
            assert.equal(h.api.memoryOperationBusy(), false);
            assert.ok(h.messages.some(message => /生成结束/.test(message)));
            if (flag === 'generating') ctx.generating = false;
            else ctx.isGenerating = flag === 'isGenerating function' ? () => false : false;
            h.api.renderStoryRecoveryState(memory);
            assert.equal(h.nodes.get('tiandao_story_organize_btn').disabled, false);
            await h.api[entryPoint]({ innerHTML: '' });
            assert.equal(requests.filter(request => request.kind === 'summary').length, 1,
                'false host status must allow the same entry point to resume');
            assert.ok(saves > 0);
            assert.equal(memory.lastProcessedRound, 8);
            assert.equal(engine.collectMissingAiTurns(ctx.chat, memory).length, 0);
        });
    }
}

for (const endEvent of ['GENERATION_ENDED', 'GENERATION_STOPPED']) {
    test('manual organization archives the complete reply only after ' + endEvent, async t => {
        const h = harness({ events: true }), { ctx, memory, settings } = hierarchyRetryFixture(h, 7);
        Object.assign(settings, { autoSummarizePerTurn: false, summarizeTiming: 'on_next_send' });
        const requests = [];
        const finalReply = '守卫接过铜钥匙，但随即归还钥匙并拒绝保管。';
        t.mock.method(globalThis, 'fetch', async (_url, options = {}) => {
            const body = JSON.parse(options.body || '{}');
            const summary = body.messages?.[0]?.content?.includes('l0_summary');
            requests.push({ summary, body });
            return mergeJsonResponse(summary
                ? JSON.stringify({ l0_summary: finalReply, keywords: [], stateLedger: {} })
                : '春日，守卫归还铜钥匙并拒绝保管。');
        });
        await h.emit('GENERATION_STARTED', 'normal', {}, false);
        ctx.chat.push({ is_user: true, mes: '请保管钥匙' }, { is_user: false, mes: '守卫接过铜钥匙。' });
        h.api.invalidateRoundIndexCache(ctx.chat);
        // The prompt-preparation event clears generationSetup before streaming finishes.
        await h.emit('GENERATE_AFTER_DATA', {}, false);
        const before = JSON.stringify(memory);
        h.nodes.set('tiandao_story_organize_btn', { disabled: false, textContent: '', title: '' });
        h.api.renderStoryRecoveryState(memory);
        assert.equal(h.nodes.get('tiandao_story_organize_btn').disabled, true);
        for (const entryPoint of ['organizeStoryMemory', 'recoverPendingSummaries', 'scanChatHistory']) {
            await h.api[entryPoint]({ innerHTML: '' });
        }
        assert.equal(requests.length, 0);
        assert.equal(JSON.stringify(memory), before);
        ctx.chat.at(-1).mes = finalReply;
        await h.emit('CHARACTER_MESSAGE_RENDERED', ctx.chat.length - 1);
        assert.equal(requests.length, 0, 'disabled automatic summaries must not obscure manual recovery');
        await h.emit(endEvent);
        h.api.renderStoryRecoveryState(memory);
        assert.equal(h.nodes.get('tiandao_story_organize_btn').disabled, false);
        await h.api.organizeStoryMemory();
        const summaries = requests.filter(request => request.summary);
        assert.equal(summaries.length, 1);
        assert.ok(summaries[0].body.messages.some(message => message.content.includes(finalReply)),
            'the summary input must include the final streamed suffix');
        assert.equal(memory.archivePool.find(item => item.roundRange === '8').text, finalReply);
        assert.equal(memory.lastProcessedRound, 8);
        assert.equal(memory.lastProcessedMessageId, ctx.chat.length - 1);
        assert.equal(engine.collectMissingAiTurns(ctx.chat, memory).length, 0);
        const calls = requests.length;
        await h.api.organizeStoryMemory();
        assert.equal(requests.length, calls, 'a completed archive must not be summarized twice');
        assert.equal(h.api.memoryOperationBusy(), false);
    });
}

test('a dry-run generation does not block manual organization', async t => {
    const h = harness({ events: true }), { ctx, memory, settings } = hierarchyRetryFixture(h, 7);
    Object.assign(settings, { autoSummarizePerTurn: false, summarizeTiming: 'on_next_send' });
    ctx.chat.push({ is_user: true, mes: '问题8' }, { is_user: false, mes: '已完成的剧情8' });
    h.api.invalidateRoundIndexCache(ctx.chat);
    const requests = mockStoryOrganization(t);
    await h.emit('GENERATION_STARTED', 'normal', {}, true);
    await h.emit('GENERATE_AFTER_DATA', {}, true);
    await h.api.organizeStoryMemory();
    assert.equal(requests.filter(request => request.kind === 'summary').length, 1);
    assert.equal(memory.lastProcessedRound, 8);
    assert.equal(engine.collectMissingAiTurns(ctx.chat, memory).length, 0);
});

test('organizeStoryMemory reports L1 through L3 progress after filling the latest round of seventy-nine L0 archives',
    { timeout: 5000 }, async t => {
        const h = harness(), { ctx, memory } = hierarchyRetryFixture(h, 80);
        memory.archivePool = memory.archivePool.slice(0, 79);
        memory.levels[0] = memory.archivePool.slice();
        memory.lastProcessedRound = 79;
        memory.lastProcessedMessageId = 157;
        engine.normalizeMemoryData(memory);
        const archive = JSON.stringify(memory.archivePool);
        for (const id of ['tiandao_summary_progress', 'tiandao_summary_progress_title',
            'tiandao_summary_progress_detail', 'tiandao_summary_progress_counter',
            'tiandao_summary_progress_bar', 'tiandao_summary_progress_stop']) {
            h.nodes.set(id, { style: {}, textContent: '', disabled: false });
        }
        const progress = [], requests = [];
        t.mock.method(globalThis, 'fetch', async (_url, options = {}) => {
            const body = JSON.parse(options.body || '{}');
            const summary = body.messages?.[0]?.content?.includes('l0_summary');
            requests.push({ summary, body });
            if (!summary) progress.push({
                detail: h.nodes.get('tiandao_summary_progress_detail').textContent,
                percent: Number.parseFloat(h.nodes.get('tiandao_summary_progress_bar').style.width),
            });
            return mergeJsonResponse(summary
                ? JSON.stringify({ l0_summary: '第八十轮，守卫完成交接。', keywords: [], stateLedger: {} })
                : '春日，守卫收到铜钥匙并答应保管。');
        });
        await h.api.organizeStoryMemory();
        assert.equal(requests.filter(request => request.summary).length, 1);
        assert.equal(progress.length, 59, 'the same operation must drain every eligible hierarchy batch');
        for (const level of [1, 2, 3]) {
            assert.ok(progress.some(item => item.detail.includes('L' + level)), 'missing L' + level + ' merge progress');
        }
        assert.ok(progress.every(item => item.percent < 100), 'in-flight merges must not show a completed progress bar');
        assert.equal(JSON.stringify(memory.archivePool.slice(0, 79)), archive, 'existing L0 archives must remain unchanged');
        assert.equal(memory.archivePool.length, 80);
        assert.equal(engine.collectMissingAiTurns(ctx.chat, memory).length, 0);
        assert.equal(memory.levels[0].length, 6);
        assert.ok(memory.levels[3].length > 0);
        assert.match(h.messages.at(-1), /59\s*批/);
        assert.match(h.messages.at(-1), /L1/);
        assert.match(h.messages.at(-1), /L2/);
        assert.match(h.messages.at(-1), /L3/);
        assert.equal(h.api.memoryOperationBusy(), false);
    });

for (const entryPoint of ['organizeStoryMemory', 'retryHierarchyMerges']) {
    test(entryPoint + ' drains a healthy L0 backlog without missing archives or an earlier merge error',
        { timeout: 5000 }, async t => {
            const h = harness(), { ctx, memory } = hierarchyRetryFixture(h, 32);
            const archive = JSON.stringify(memory.archivePool);
            assert.equal(memory.lastMergeError, null);
            assert.equal(engine.collectMissingAiTurns(ctx.chat, memory).length, 0);
            const requests = mockStoryOrganization(t);
            await h.api[entryPoint]();
            assert.ok(requests.length > 1, 'all ready batches must drain during this invocation');
            assert.ok(requests.every(request => request.kind === 'merge'), 'existing L0 must never be regenerated');
            assert.equal(memory.levels[0].length, 6);
            assert.ok(memory.levels[1].length < 6);
            assert.ok(memory.levels[2].length < 5);
            assert.equal(JSON.stringify(memory.archivePool), archive);
            assert.equal(memory.lastMergeError, null);
            assert.equal(h.api.getPendingSummarySave(), null);
            assert.equal(h.api.memoryOperationBusy(), false);
        });
}

test('organizeStoryMemory cascades eighty healthy L0 archives through L3 in one invocation',
    { timeout: 5000 }, async t => {
        const h = harness(), { memory } = hierarchyRetryFixture(h, 80);
        const archive = JSON.stringify(memory.archivePool);
        const requests = mockStoryOrganization(t);
        await h.api.organizeStoryMemory();
        assert.ok(requests.length > 1);
        assert.ok(requests.every(request => request.kind === 'merge'));
        assert.equal(memory.levels[0].length, 6);
        assert.ok(memory.levels[1].length < 6);
        assert.ok(memory.levels[2].length < 5);
        assert.ok(memory.levels[3].length > 0, 'the same operation must reach L3');
        const ranges = Object.values(memory.levels).flat().map(item => engine.parseRoundRange(item.roundRange))
            .sort((left, right) => left.start - right.start);
        let nextRound = 1;
        for (const range of ranges) {
            assert.equal(range.start, nextRound, 'active hierarchy must cover every archived round exactly once');
            nextRound = range.end + 1;
        }
        assert.equal(nextRound, 81);
        assert.equal(JSON.stringify(memory.archivePool), archive);
        assert.equal(memory.lastMergeError, null);
    });

for (const level of [1, 2]) {
    test('organizeStoryMemory drains an L' + level + '-only backlog when L0 is below threshold', async t => {
        const span = level === 1 ? 2 : 4;
        const h = harness(), { ctx, memory } = hierarchyRetryFixture(h, 8 * span + 6);
        memory.levels[0] = memory.archivePool.slice(-6);
        memory.levels[level] = Array.from({ length: 8 }, (_, index) => ({
            id: 'backlog-' + level + '-' + index, level,
            roundRange: (index * span + 1) + '-' + ((index + 1) * span), text: '阶段事实' + index,
        }));
        engine.normalizeMemoryData(memory);
        const l0 = JSON.stringify(memory.levels[0]), archive = JSON.stringify(memory.archivePool);
        assert.equal(engine.collectMissingAiTurns(ctx.chat, memory).length, 0);
        const requests = mockStoryOrganization(t);
        await h.api.organizeStoryMemory();
        assert.ok(requests.length > 0);
        assert.ok(requests.every(request => request.kind === 'merge'));
        assert.equal(memory.levels[level].length, 4);
        assert.equal(memory.levels[level + 1].length, 2);
        assert.equal(JSON.stringify(memory.levels[0]), l0);
        assert.equal(JSON.stringify(memory.archivePool), archive);
    });
}

test('organizeStoryMemory merges existing hierarchy in manual L0 mode without altering archive, state, facts or cursors', async t => {
    const h = harness(), { memory, settings } = hierarchyRetryFixture(h, 32);
    Object.assign(settings, { l0MergeMode: 'manual', autoSummarizePerTurn: false,
        stateUpdateMode: 'independent', longTermMemory: true });
    memory.stateSync = { version: 1, base: { endMessageId: 63, round: 32,
        ledger: structuredClone(memory.stateLedger) }, entries: [], lastError: null };
    longTermMemory.applyFactChanges(memory, [{ op: 'add', text: '守卫承诺长期保管铜钥匙。',
        subjects: ['守卫'], storyTime: '春日', visibility: 'public' }],
    { kind: 'summary', roundRange: '1', startMessageId: 0, endMessageId: 1, signature: 'fixture-source' });
    engine.normalizeMemoryData(memory);
    const protectedFields = ['archivePool', 'stateLedger', 'stateSync', 'longTermFacts',
        'lastProcessedMessageId', 'lastProcessedRound'];
    const before = new Map(protectedFields.map(key => [key, JSON.stringify(memory[key])]));
    const requests = mockStoryOrganization(t);
    await h.api.organizeStoryMemory();
    assert.ok(requests.length > 0);
    assert.ok(requests.every(request => request.kind === 'merge'));
    assert.equal(memory.levels[0].length, 6);
    assert.ok(memory.levels[1].length > 0);
    for (const key of protectedFields) assert.equal(JSON.stringify(memory[key]), before.get(key), key + ' must be preserved');
});

test('scanChatHistory cascades existing archives even when no rounds are missing', async t => {
    const h = harness(), { ctx, memory } = hierarchyRetryFixture(h, 32);
    const archive = JSON.stringify(memory.archivePool);
    assert.equal(engine.collectMissingAiTurns(ctx.chat, memory).length, 0);
    const requests = mockStoryOrganization(t);
    await h.api.scanChatHistory({ innerHTML: '' });
    assert.ok(requests.length > 0);
    assert.ok(requests.every(request => request.kind === 'merge'));
    assert.equal(memory.levels[0].length, 6);
    assert.ok(memory.levels[1].length < 6);
    assert.ok(memory.levels[2].length < 5);
    assert.equal(JSON.stringify(memory.archivePool), archive);
});

test('repeated organizeStoryMemory after draining the hierarchy is a no-op without API calls', async t => {
    const h = harness(), { ctx, memory } = hierarchyRetryFixture(h);
    const requests = mockStoryOrganization(t);
    await h.api.organizeStoryMemory();
    assert.ok(requests.length > 0);
    const calls = requests.length, before = JSON.stringify(memory);
    let saves = 0;
    ctx.saveMetadata = async () => { saves++; };
    await h.api.organizeStoryMemory();
    await h.api.organizeStoryMemory();
    assert.equal(requests.length, calls);
    assert.equal(saves, 0);
    assert.equal(JSON.stringify(memory), before);
    assert.equal(h.api.getPendingSummarySave(), null);
    assert.equal(h.api.memoryOperationBusy(), false);
});

test('healthy hierarchy save failure retains a merge draft without requiring an earlier lastMergeError', async t => {
    const h = harness(), { ctx, memory } = hierarchyRetryFixture(h);
    const before = JSON.stringify(memory);
    assert.equal(memory.lastMergeError, null);
    const requests = mockStoryOrganization(t);
    ctx.saveMetadata = async () => { throw Error('disk full'); };
    await h.api.organizeStoryMemory();
    const pending = h.api.getPendingSummarySave();
    assert.ok(pending);
    assert.equal(pending.kind, 'merge');
    assert.equal(pending.draft.levels[1].length, 1);
    assert.equal(JSON.stringify(memory), before);
    assert.equal(memory.lastSummaryError, null);
    const calls = requests.length;
    assert.ok(calls > 0);
    assert.equal(await h.api.retryPendingSummarySave(), false);
    assert.equal(h.api.getPendingSummarySave(), pending);
    assert.equal(requests.length, calls);
    ctx.saveMetadata = async () => {};
    assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(requests.length, calls, 'a generated hierarchy draft must retry only persistence');
    assert.equal(memory.levels[1].length, 1);
    assert.equal(memory.lastSummaryError, null);
    assert.equal(memory.lastMergeError, null);
    assert.equal(h.api.getPendingSummarySave(), null);
    assert.equal(h.api.memoryOperationBusy(), false);
});

for (const entryPoint of ['organizeStoryMemory', 'retryHierarchyMerges']) {
    for (const change of ['stop', 'chat switch', 'source edit']) {
        test(entryPoint + ' discards a late merge after ' + change,
            { timeout: 3000 }, async t => {
                const h = harness(), { ctx, memory } = hierarchyRetryFixture(h, 10);
                const before = JSON.stringify(memory);
                let release, started, calls = 0, saves = 0;
                const ready = new Promise(resolve => { started = resolve; });
                ctx.saveMetadata = async () => { saves++; };
                t.mock.method(globalThis, 'fetch', async () => {
                    calls++;
                    if (calls === 1) return mergeJsonResponse('第一批阶段事实。');
                    assert.equal(calls, 2);
                    return new Promise(resolve => { release = resolve; started(); });
                });
                t.after(() => release?.(mergeJsonResponse('清理晚到结果。')));
                const work = h.api[entryPoint]();
                await ready;
                assert.equal(JSON.stringify(memory), before, 'intermediate batches must remain detached');
                let next;
                if (change === 'stop') h.api.requestSummaryTaskStop();
                if (change === 'chat switch') { next = makeContext('other-owner'); h.switchTo(next); }
                if (change === 'source edit') ctx.chat[1].mes = '源回复已经改写';
                release(mergeJsonResponse('应丢弃的晚到结果。'));
                await work;
                assert.equal(calls, 2);
                assert.equal(saves, 0);
                assert.equal(JSON.stringify(memory), before);
                assert.equal(ctx.chatMetadata.suwei_memory_recovery_v1, undefined);
                assert.equal(h.api.getPendingSummarySave(), null);
                assert.equal(h.api.memoryOperationBusy(), false);
                if (next) {
                    assert.equal(next.chatMetadata.tiandao_memory.archivePool.length, 0);
                    assert.equal(next.chatMetadata.suwei_memory_recovery_v1, undefined);
                    h.switchTo(ctx);
                    assert.equal(h.api.getPendingSummarySave(), null);
                }
            });
    }
}

for (const timing of ['after_reply', 'on_next_send']) {
    test('manual organization archives the latest round with automatic summaries disabled at ' + timing, async t => {
        const h = harness(), { ctx, memory, settings } = hierarchyRetryFixture(h, 8);
        Object.assign(settings, { autoSummarizePerTurn: false, summarizeTiming: timing });
        memory.archivePool = memory.archivePool.slice(0, 7);
        memory.levels[0] = memory.archivePool.slice();
        memory.lastProcessedRound = 7;
        memory.lastProcessedMessageId = 13;
        engine.normalizeMemoryData(memory);
        const requests = mockStoryOrganization(t);
        await h.api.organizeStoryMemory();
        assert.equal(requests.filter(request => request.kind === 'summary').length, 1);
        assert.ok(requests.some(request => request.kind === 'merge'));
        assert.equal(engine.collectMissingAiTurns(ctx.chat, memory).length, 0);
        assert.equal(memory.archivePool.length, 8);
        assert.equal(memory.lastProcessedRound, 8);
        assert.equal(memory.levels[0].length, 6);
        assert.equal(memory.levels[1].length, 1);
    });
}

for (const mode of ['auto', 'manual']) {
    test('organizeStoryMemory repairs a historical gap before draining backlog in ' + mode + ' L0 mode',
        { timeout: 5000 }, async t => {
            const h = harness(), { ctx, memory, settings } = hierarchyRetryFixture(h, 12);
            Object.assign(settings, { l0MergeMode: mode, l0RoundsPerSummary: 3 });
            memory.archivePool = memory.archivePool.filter(item => item.roundRange !== '2');
            memory.levels[0] = memory.archivePool.slice();
            memory.stateLedger.time = '最新独立状态';
            memory.stateSync = { version: 1, base: { endMessageId: 23, round: 12,
                ledger: structuredClone(memory.stateLedger) }, entries: [], lastError: null };
            engine.normalizeMemoryData(memory);
            const newer = memory.archivePool.filter(item => Number(item.roundRange) > 2).map(item => structuredClone(item));
            const state = JSON.stringify(memory.stateSync), ledger = JSON.stringify(memory.stateLedger);
            const requests = mockStoryOrganization(t);
            await h.api.organizeStoryMemory();
            assert.equal(requests.filter(request => request.kind === 'summary').length, 1,
                'only the missing round should be summarized');
            assert.ok(requests.some(request => request.kind === 'merge'));
            assert.equal(engine.collectMissingAiTurns(ctx.chat, memory).length, 0);
            assert.equal(memory.archivePool.length, 12);
            assert.equal(memory.levels[0].length, 6);
            for (const entry of newer) {
                assert.equal(JSON.stringify(memory.archivePool.find(item => item.id === entry.id)), JSON.stringify(entry));
            }
            assert.equal(JSON.stringify(memory.stateSync), state);
            assert.equal(JSON.stringify(memory.stateLedger), ledger);
            assert.equal(memory.lastProcessedMessageId, 23);
            assert.equal(memory.lastProcessedRound, 12);
            assert.equal(h.api.getPendingSummarySave(), null);
            assert.equal(h.api.memoryOperationBusy(), false, 'gap repair must release its queue before hierarchy work');
        });
}

test('retryHierarchyMerges retries only the failed hierarchy and keeps the existing L0 set', async t => {
    const h = harness(), { memory, settings } = hierarchyRetryFixture(h);
    const requests = [];
    let fail = true;
    t.mock.method(globalThis, 'fetch', async (_url, options = {}) => {
        const body = JSON.parse(options.body || '{}'); requests.push(body);
        return fail ? new Response('merge failed', { status: 500 }) : mergeJsonResponse();
    });
    const archiveBefore = structuredClone(memory.archivePool);
    const first = await engine.checkAndCascadeMerge(settings, memory, { recoverMergeErrors: true });
    assert.equal(first.status, 'failed');
    assert.ok(memory.lastMergeError);
    fail = false;
    await h.api.retryHierarchyMerges();
    assert.equal(requests.length, 2);
    assert.ok(requests.every(body => !body.messages?.[0]?.content?.includes('l0_summary')));
    assert.equal(JSON.stringify(memory.archivePool), JSON.stringify(archiveBefore));
    assert.deepEqual(Array.from(memory.levels[0], item => item.roundRange), ['3', '4', '5', '6', '7', '8']);
    assert.deepEqual(Array.from(memory.levels[1], item => item.roundRange), ['1-2']);
    assert.equal(memory.lastMergeError, null);
    assert.equal(h.api.getPendingSummarySave(), null);
});

test('a failed hierarchy retry save is retained as kind merge and retries persistence without a model call', async t => {
    const h = harness(), { ctx, memory, settings } = hierarchyRetryFixture(h);
    const requests = [];
    let fail = true;
    t.mock.method(globalThis, 'fetch', async (_url, options = {}) => {
        const body = JSON.parse(options.body || '{}'); requests.push(body);
        return fail ? new Response('merge failed', { status: 500 }) : mergeJsonResponse('高层合并结果');
    });
    await engine.checkAndCascadeMerge(settings, memory, { recoverMergeErrors: true });
    fail = false;
    ctx.saveMetadata = async () => { throw Error('disk full'); };
    await h.api.retryHierarchyMerges();
    const pending = h.api.getPendingSummarySave();
    assert.ok(pending);
    assert.equal(pending.kind, 'merge');
    assert.equal(memory.levels[1].length, 0);
    assert.equal(memory.lastSummaryError, null);
    assert.equal(requests.length, 2);
    const diagnostic = JSON.stringify(memory.lastMergeError);
    assert.equal(await h.api.retryPendingSummarySave(), false);
    assert.equal(requests.length, 2, 'a failed persistence retry must also avoid model calls');
    assert.equal(memory.lastSummaryError, null);
    assert.equal(JSON.stringify(memory.lastMergeError), diagnostic);
    assert.equal(h.api.getPendingSummarySave(), pending);

    ctx.saveMetadata = async () => {};
    assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(requests.length, 2, 'saving a completed merge must not call the model again');
    assert.equal(h.api.getPendingSummarySave(), null);
    assert.equal(memory.levels[1].length, 1);
    assert.equal(memory.lastSummaryError, null);
});

for (const level of [1, 4]) {
    test('the merge recovery banner names ' + (level === 4 ? 'far history' : 'L1') + ' and its failed round range', async t => {
        const h = harness(), { memory, settings } = hierarchyRetryFixture(h);
        if (level === 4) {
            memory.levels[0] = [];
            memory.pendingFarHistory = [{ level: 3, roundRange: '1-2', text: '需要并入远史的阶段事实。' }];
        }
        t.mock.method(globalThis, 'fetch', async () => new Response('merge failed', { status: 500 }));
        assert.equal((await engine.checkAndCascadeMerge(settings, memory, { recoverMergeErrors: true })).status, 'failed');
        assert.equal(memory.lastMergeError.level, level);
        for (const id of ['tiandao_story_error_box', 'tiandao_story_error_message',
            'tiandao_story_recover_btn', 'tiandao_story_dismiss_error_btn']) {
            h.nodes.set(id, { style: {}, textContent: '', disabled: false });
        }
        h.api.renderStoryRecoveryState(memory);
        assert.equal(h.nodes.get('tiandao_story_error_box').style.display, 'flex');
        assert.match(h.nodes.get('tiandao_story_error_message').textContent,
            new RegExp('L0 已保存，' + (level === 4 ? '远史' : 'L1') + '（第 1-2 轮）合并待重试'));
        assert.equal(h.nodes.get('tiandao_story_recover_btn').textContent, '重试合并');
        assert.equal(h.nodes.get('tiandao_story_recover_btn').disabled, false);
        assert.equal(h.nodes.get('tiandao_story_dismiss_error_btn').style.display, 'none');
    });
}

for (const queue of ['automatic archive', 'combined independent state']) {
    test(queue + ' queue stops after merge failure and the next archive defers merging', async t => {
        const h = harness(), { ctx, memory, settings } = hierarchyRetryFixture(h, 7);
        const combined = queue === 'combined independent state';
        if (combined) {
            settings.stateUpdateMode = 'independent';
            memory.stateSync = { version: 1, base: { endMessageId: 13, round: 7,
                ledger: structuredClone(memory.stateLedger) }, entries: [], lastError: null };
            engine.normalizeMemoryData(memory);
        }
        for (let round = 8; round <= 9; round++) {
            ctx.chat.push({ is_user: true, mes: '问题' + round }, { is_user: false, mes: '剧情' + round });
        }
        h.api.invalidateRoundIndexCache(ctx.chat);
        const requests = [];
        t.mock.method(globalThis, 'fetch', async (_url, options = {}) => {
            const body = JSON.parse(options.body || '{}');
            const kind = body.messages?.[0]?.content?.includes('l0_summary') ? 'summary' : 'merge';
            requests.push({ kind, body });
            if (kind === 'merge') return new Response('merge failed', { status: 500 });
            const round = 7 + requests.filter(request => request.kind === 'summary').length;
            return mergeJsonResponse(JSON.stringify({
                l0_summary: '第' + round + '轮守卫收到信件。', keywords: [], stateLedger: {},
                ...(combined ? { stateUpdate: { version: 1, baseRound: round - 1,
                    changes: { time: '时间' + round } } } : {}),
            }));
        });
        let saves = 0;
        ctx.saveMetadata = async () => { saves++; };
        const runQueue = () => combined
            ? h.api.enqueueLiveStateUpdates(ctx.chat, ctx.chat.length - 1)
            : h.api.enqueuePendingAiTurns(ctx.chat, ctx.chat.length - 1);

        await runQueue();
        assert.deepEqual(requests.map(request => request.kind), ['summary', 'merge']);
        assert.equal(saves, 1, 'the failed merge still saves its L0 once and stops this batch');
        assert.equal(memory.archivePool.length, 8);
        assert.equal(memory.lastProcessedRound, 8);
        assert.equal(memory.lastProcessedMessageId, 15);
        assert.equal(memory.lastSummaryError, null);
        assert.equal(engine.collectPendingAiTurns(ctx.chat, memory.lastProcessedMessageId).length, 1);
        assert.equal(memory.lastMergeError.level, 1);
        assert.equal(memory.lastMergeError.roundRange, '1-2');
        const diagnostic = JSON.stringify(memory.lastMergeError);
        if (combined) {
            assert.equal(engine.getStateLedgerCursor(memory).round, 8);
            assert.equal(memory.stateLedger.time, '时间8');
            assert.equal(memory.stateSync.lastError, null);
        }

        await runQueue();
        assert.deepEqual(requests.map(request => request.kind), ['summary', 'merge', 'summary']);
        assert.equal(saves, 2);
        assert.equal(memory.archivePool.length, 9);
        assert.equal(memory.lastProcessedRound, 9);
        assert.equal(memory.lastProcessedMessageId, 17);
        assert.equal(JSON.stringify(memory.lastMergeError), diagnostic);
        assert.equal(memory.lastSummaryError, null);
        assert.ok(memory.archivePool.every(entry => !Object.hasOwn(entry, 'mergeStatus')));
        if (combined) {
            assert.equal(engine.getStateLedgerCursor(memory).round, 9);
            assert.equal(memory.stateLedger.time, '时间9');
            assert.equal(memory.stateSync.lastError, null);
        }
    });
}

test('failed automatic save restores the cursor and retries the generated result without another API call', async t => {
    const h = harness(), calls = mockSummary(t, h), memory = h.current().chatMetadata.tiandao_memory;
    h.current().saveMetadata = async () => { throw Error('disk full'); };
    assert.equal(await h.api.processSingleAiTurn(1), false);
    assert.equal(memory.lastProcessedMessageId, -1);
    assert.equal(memory.archivePool.length, 0);
    assert.equal(engine.collectPendingAiTurns(h.current().chat, memory.lastProcessedMessageId).length, 1);
    assert.ok(h.api.getPendingSummarySave());
    assert.equal(h.api.memoryOperationBusy(), true);
    assert.equal(calls(), 1);
    h.current().saveMetadata = async () => {};
    assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(calls(), 1);
    assert.equal(memory.archivePool.length, 1);
    assert.equal(memory.lastProcessedMessageId, 1);
    assert.equal(h.api.getPendingSummarySave(), null);
    assert.equal(h.api.memoryOperationBusy(), false);
});

test('repeated failed save retries keep the original cursor and the same generated summary', async t => {
    const h = harness(), calls = mockSummary(t, h), memory = h.current().chatMetadata.tiandao_memory;
    h.current().saveMetadata = async () => { throw Error('offline'); };
    await h.api.processSingleAiTurn(1);
    assert.equal(await h.api.retryPendingSummarySave(), false);
    assert.equal(await h.api.retryPendingSummarySave(), false);
    assert.equal(memory.lastProcessedMessageId, -1);
    assert.equal(memory.archivePool.length, 0);
    assert.equal(calls(), 1);
    assert.ok(h.api.getPendingSummarySave());
});

test('an automatic retry reuses pending generation and never duplicates an L0', async t => {
    const h = harness(), calls = mockSummary(t, h);
    h.current().saveMetadata = async () => { throw Error('offline'); };
    await h.api.processSingleAiTurn(1);
    h.current().saveMetadata = async () => {};
    assert.equal(await h.api.processSingleAiTurn(1), true);
    assert.equal(calls(), 1);
    assert.equal(h.current().chatMetadata.tiandao_memory.archivePool.length, 1);
});

test('editing the summarized source invalidates the unsaved candidate instead of replaying old facts', async t => {
    const h = harness(), calls = mockSummary(t, h);
    h.current().saveMetadata = async () => { throw Error('offline'); };
    await h.api.processSingleAiTurn(1);
    h.current().chat[1].mes = '改为把钥匙交给另一位旅人';
    assert.equal(h.api.getPendingSummarySave(), null);
    h.current().saveMetadata = async () => {};
    assert.equal(await h.api.processSingleAiTurn(1), true);
    assert.equal(calls(), 2);
});

test('editing an unarchived partial batch does not summarize before the configured L0 size', async t => {
    const h = harness({ events: true }), ctx = h.current(), calls = mockSummary(t, h);
    Object.assign(ctx.extensionSettings['tiandao-memory-engine'], {
        autoSummarizePerTurn: true, l0RoundsPerSummary: 5, summarizeTiming: 'after_reply',
    });
    ctx.chat = Array.from({ length: 3 }, (_, i) => [
        { is_user: true, mes: '玩家 ' + (i + 1) },
        { is_user: false, mes: '回复 ' + (i + 1) },
    ]).flat();
    h.api.invalidateRoundIndexCache(ctx.chat);
    ctx.chat[5].mes = '编辑后的第三轮回复';

    await h.emit('MESSAGE_EDITED', 5);

    assert.equal(calls(), 0);
    assert.equal(ctx.chatMetadata.tiandao_memory.archivePool.length, 0);
    assert.equal(ctx.chatMetadata.tiandao_memory.lastProcessedMessageId, -1);
});

test('history scan leaves a three-round tail raw when L0 is configured for five rounds', async t => {
    const h = harness(), ctx = h.current(), calls = mockSummary(t, h);
    Object.assign(ctx.extensionSettings['tiandao-memory-engine'], {
        autoSummarizePerTurn: true, l0RoundsPerSummary: 5, l0MergeMode: 'auto',
    });
    ctx.chat = Array.from({ length: 3 }, (_, i) => [
        { is_user: true, mes: '玩家 ' + (i + 1) },
        { is_user: false, mes: '回复 ' + (i + 1) },
    ]).flat();
    h.api.invalidateRoundIndexCache(ctx.chat);

    await h.api.scanChatHistory({ innerHTML: '' });

    const memory = ctx.chatMetadata.tiandao_memory;
    assert.equal(calls(), 0);
    assert.equal(memory.archivePool.length, 0);
    assert.equal(memory.lastProcessedMessageId, -1);
    assert.match(h.messages.at(-1), /3\/5 轮未归档/);

    for (let round = 4; round <= 5; round++) {
        ctx.chat.push({ is_user: true, mes: '玩家 ' + round }, { is_user: false, mes: '回复 ' + round });
    }
    h.api.invalidateRoundIndexCache(ctx.chat);
    await h.api.scanChatHistory({ innerHTML: '' });

    assert.equal(calls(), 1);
    assert.deepEqual(memory.archivePool.map(item => item.roundRange), ['1-5']);
});

test('failed generated save after switching chats rolls back only the original and can be retried there', async t => {
    const h = harness(), calls = mockSummary(t, h), original = h.current();
    let reject;
    original.saveMetadata = () => new Promise((resolve, rejectSave) => { reject = rejectSave; });
    const work = h.api.processSingleAiTurn(1);
    for (let i = 0; i < 25 && !reject; i++) await new Promise(resolve => setTimeout(resolve, 0));
    assert.ok(reject);
    const next = makeContext('next'); let nextSaves = 0;
    next.saveMetadata = async () => { nextSaves++; };
    h.switchTo(next); reject(Error('offline')); await work;
    assert.equal(original.chatMetadata.tiandao_memory.archivePool.length, 0);
    assert.equal(nextSaves, 0);
    assert.equal(next.chatMetadata.tiandao_memory.archivePool.length, 0);
    h.switchTo(original); original.saveMetadata = async () => {};
    assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(calls(), 1);
    assert.equal(original.chatMetadata.tiandao_memory.archivePool.length, 1);
});

test('generation replaces only a working history copy and clears the legacy depth prompt', async () => {
    const h = harness(), ctx = h.current();
    ctx.extensionSettings['tiandao-memory-engine'].autoSummarizePerTurn = false;
    const before = JSON.stringify(ctx.chat);
    const core = ctx.chat.map((message, index) => ({ ...message, index }));
    let aborted = false;
    await h.api.interceptor(core, 10000, () => { aborted = true; }, 'normal');
    assert.equal(aborted, false);
    assert.equal(JSON.stringify(ctx.chat), before);
    assert.equal(ctx.injected, '');
    assert.equal(history.formatHistoryPreview(core), h.api.preview().text);
});

test('a host passing its live source array is stopped without overwriting the chat', async () => {
    const h = harness(), ctx = h.current(), before = JSON.stringify(ctx.chat);
    let aborted = false;
    await h.api.interceptor(ctx.chat, 10000, () => { aborted = true; }, 'normal');
    assert.equal(aborted, true);
    assert.equal(JSON.stringify(ctx.chat), before);
});

test('legacy hidden flags are restored while native hidden messages remain untouched', () => {
    const h = harness(), ctx = h.current();
    ctx.chat[0].is_system = true; ctx.chat[0].extra = { tiandao_hidden: true };
    ctx.chat[1].is_system = true;
    h.api.syncLegacyHidden();
    assert.equal(ctx.chat[0].is_system, false);
    assert.equal(ctx.chat[0].extra.tiandao_hidden, undefined);
    assert.equal(ctx.chat[1].is_system, true);
});


test('an explicit false save result leaves a retryable candidate instead of reporting success', async t => {
    const h = harness(); mockSummary(t, h);
    h.current().saveMetadata = async () => false;
    assert.equal(await h.api.processSingleAiTurn(1), false);
    assert.equal(h.current().chatMetadata.tiandao_memory.lastProcessedMessageId, -1);
    assert.ok(h.api.getPendingSummarySave());
});

test('a fire-and-forget debounced save is not accepted as durable completion', async t => {
    const h = harness(); mockSummary(t, h); let debounced = 0;
    delete h.current().saveMetadata;
    h.current().saveMetadataDebounced = () => { debounced++; };
    assert.equal(await h.api.processSingleAiTurn(1), false);
    assert.equal(debounced, 0);
    assert.ok(h.api.getPendingSummarySave());
});

test('stopping a pending summary aborts its request without archiving a partial result', async t => {
    const h = harness(); mockSummary(t, h);
    let ready;
    const started = new Promise(resolve => { ready = resolve; });
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        ready();
        return await new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new DOMException('stopped','AbortError')), { once: true }));
    });
    const work = h.api.processSingleAiTurn(1);
    await started;
    h.api.requestSummaryTaskStop();
    assert.equal(await work, false);
    assert.equal(h.current().chatMetadata.tiandao_memory.archivePool.length, 0);
    assert.equal(h.current().chatMetadata.tiandao_memory.lastProcessedMessageId, -1);
    assert.equal(h.api.getPendingSummarySave(), null);
});

test('prepared preview filters native prompt-only choices while the source chat stays intact', async () => {
    const h = harness(), ctx = h.current();
    ctx.chat[1].mes = '剧情正文<options>不要发送的选项</options>';
    const before = JSON.stringify(ctx.chat);
    ctx.getRegexedString = (text, placement, options) => {
        assert.equal(options.isPrompt, true);
        return placement === 2 ? text.replace(/<options>.*?<\/options>/g, '') : text;
    };
    await h.api.refreshPromptInjection();
    assert.match(h.api.preview().text, /剧情正文/);
    assert.doesNotMatch(h.api.preview().text, /不要发送的选项|<options>/);
    assert.equal(JSON.stringify(ctx.chat), before);
});

test('actual send retains host-preprocessed text without applying regex for a second time', async () => {
    const h = harness(), ctx = h.current();
    Object.assign(ctx.extensionSettings['tiandao-memory-engine'], { autoSummarizePerTurn: false, enableRetrieval: false });
    ctx.chat[1].mes = '原始正文<options>禁止发送</options>';
    ctx.getRegexedString = () => { throw Error('已经过滤过的 coreChat 不应再处理'); };
    const core = ctx.chat.map((message, index) => ({ ...message, index }));
    core[1].mes = '酒馆处理后的正文';
    let aborted = false;
    await h.api.interceptor(core, 10000, () => { aborted = true; }, 'normal');
    assert.equal(aborted, false);
    assert.ok(core.some(message => message.mes === '酒馆处理后的正文'));
    assert.doesNotMatch(h.api.preview().text, /禁止发送/);
});

test('automatic L0 summary sends only regex-filtered source dialogue', async t => {
    const h = harness(), ctx = h.current(), bodies = [];
    Object.assign(ctx.extensionSettings['tiandao-memory-engine'], { apiUrl: 'https://example.invalid/v1', apiKey: 'test-key', model: 'test-model' });
    ctx.chat[1].mes = '守卫接过铜钥匙。<options>不要总结的选项</options>';
    ctx.getRegexedString = text => text.replace(/<options>.*?<\/options>/g, '');
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        bodies.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ l0_summary: '守卫接过铜钥匙。', keywords: [], stateLedger: {} }) } }] }), { headers: { 'Content-Type': 'application/json' } });
    });
    assert.equal(await h.api.processSingleAiTurn(1), true);
    assert.equal(bodies.length, 1);
    const sourcePrompt = bodies[0].messages.find(item => item.role === 'user').content;
    assert.match(sourcePrompt, /守卫接过铜钥匙/);
    assert.doesNotMatch(sourcePrompt, /不要总结的选项|<options>/);
});

async function seedRetrievalVectors(h, t) {
    const ctx = h.current(), settings = ctx.extensionSettings['tiandao-memory-engine'];
    const mock = t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const input = JSON.parse(options.body).input;
        return new Response(JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [1, 0] })) }),
            { headers: { 'Content-Type': 'application/json' } });
    });
    try {
        const readText = hostPrompt.createPromptTextReader(ctx.chat, await hostPrompt.loadHostPromptProcessor(ctx));
        await engine.embedArchivedRawVectors(settings, ctx.chatMetadata.tiandao_memory, ctx.chat, { maxMessages: 2, readText });
    } finally { mock.mock.restore(); }
}

test('embedding retrieval query also obeys outgoing regex exclusions', async t => {
    const h = harness(), ctx = h.current(), bodies = [];
    Object.assign(ctx.extensionSettings['tiandao-memory-engine'], {
        enableRetrieval: true, useEmbeddingApi: true, vectorRawMemory: true,
        autoHideOldMessages: true,
        embeddingApiUrl: 'https://query-regression.invalid/v1', embeddingApiKey: 'test-key',
    });
    const memory = ctx.chatMetadata.tiandao_memory;
    for (let round = 1; round <= 8; round++) {
        if (round > 1) ctx.chat.push({ is_user: true, mes: '提问' }, { is_user: false, mes: '回答' });
        memory.archivePool.push({ id: 'q'+round, level: 0, roundRange: String(round), startMessageId: round*2-2, endMessageId: round*2-1, text: '铜钥匙放在柜子里。', keywords: ['铜钥匙'] });
    }
    memory.levels[0] = memory.archivePool.slice(-2);
    memory.levels[1] = [{ id: 'phase', level: 1, roundRange: '1-6', text: '守卫保管铜钥匙。' }];
    memory.lastProcessedMessageId = 15; memory.lastProcessedRound = 8;
    ctx.chat.push({ is_user: true, mes: '铜钥匙呢？<options>不可发送的秘密选项</options>' });
    ctx.getRegexedString = text => text.replace(/<options>.*?<\/options>/g, '');
    await seedRetrievalVectors(h, t);
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        bodies.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ data: [{ embedding: [1, 0] }] }), { headers: { 'Content-Type': 'application/json' } });
    });
    await h.api.refreshPromptInjection();
    assert.equal(bodies.length, 0, "cold-cache previews must not request embeddings");
    const core = hostPrompt.preparePromptHistory(ctx.chat, text => ctx.getRegexedString(text));
    await h.api.interceptor(core, 10000, () => assert.fail("unexpected abort"), "normal");
    assert.equal(bodies.length, 1);
    assert.match(bodies[0].input, /铜钥匙/);
    assert.doesNotMatch(bodies[0].input, /秘密|<options>/);
});

test('an already archived round is not summarized again after asynchronous preprocessing', async t => {
    const h = harness(), ctx = h.current();
    Object.assign(ctx.extensionSettings['tiandao-memory-engine'], { apiUrl: 'https://example.invalid/v1', apiKey: 'test-key', model: 'test-model' });
    const fetch = t.mock.method(globalThis, 'fetch', async () => {
        throw Error('已经归档的轮次不应再次调用 API');
    });
    const work = h.api.processSingleAiTurn(1);
    // Simulate another successful archive while host preprocessing is suspended.
    ctx.chatMetadata.tiandao_memory.lastProcessedMessageId = 1;
    ctx.chatMetadata.tiandao_memory.lastProcessedRound = 1;
    assert.equal(await work, true);
    assert.equal(fetch.mock.callCount(), 0);
});

function retrievalReviewFixture() {
    const h = harness(), ctx = h.current();
    Object.assign(ctx.extensionSettings['tiandao-memory-engine'], {
        enableRetrieval: true, autoSummarizePerTurn: false,
        useEmbeddingApi: true, vectorRawMemory: true,
        autoHideOldMessages: true,
        embeddingApiUrl: 'https://retrieval-review.invalid/v1', embeddingApiKey: 'test-key',
    });
    const memory = ctx.chatMetadata.tiandao_memory;
    for (let round = 1; round <= 8; round++) {
        if (round > 1) ctx.chat.push({ is_user: true, mes: '铜钥匙呢？' }, { is_user: false, mes: '守卫保管着铜钥匙。' });
        memory.archivePool.push({ id: 'review-'+round, level: 0, roundRange: String(round), startMessageId: round*2-2, endMessageId: round*2-1, text: '铜钥匙放在柜子里。', keywords: ['铜钥匙'] });
    }
    memory.levels[0] = memory.archivePool.slice(-2);
    memory.levels[1] = [{ id: 'review-phase', level: 1, roundRange: '1-6', text: '守卫保管铜钥匙。' }];
    memory.lastProcessedMessageId = 15; memory.lastProcessedRound = 8;
    return h;
}

test('actual retrieval uses the host-preprocessed user text without rereading the raw source', async t => {
    const h = retrievalReviewFixture(), ctx = h.current(), bodies = [];
    await seedRetrievalVectors(h, t);
    ctx.chat.push({ is_user: true, mes: '铜钥匙在哪？原始内容不可发送' });
    const core = ctx.chat.map((message, index) => ({ ...message, index }));
    core.at(-1).mes = '只允许查询铜钥匙';
    ctx.getRegexedString = () => { throw Error('发出副本已经由宿主过滤，不能重新读取原文'); };
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        bodies.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ data: [{ embedding: [1, 0] }] }), { headers: { 'Content-Type': 'application/json' } });
    });
    let aborted = false;
    await h.api.interceptor(core, 10000, () => { aborted = true; }, 'normal');
    assert.equal(aborted, false);
    assert.equal(bodies.length, 1);
    assert.match(bodies[0].input, /只允许查询铜钥匙/);
    assert.doesNotMatch(bodies[0].input, /原始内容不可发送/);
});

test('swipe never uses the discarded reply as a retrieval or embedding query', async t => {
    const h = retrievalReviewFixture(), ctx = h.current();
    ctx.chat.at(-2).mes = '';
    ctx.chat.at(-1).mes = '被丢弃回复中的秘密剧情';
    ctx.getRegexedString = text => text;
    const core = ctx.chat.slice(0, -1).map((message, index) => ({ ...message, index }));
    const fetch = t.mock.method(globalThis, 'fetch', async () => {
        throw Error('没有有效玩家查询时不能把被丢弃回复发给向量 API');
    });
    let aborted = false;
    await h.api.interceptor(core, 10000, () => { aborted = true; }, 'swipe');
    assert.equal(aborted, false);
    assert.equal(fetch.mock.callCount(), 0);
    assert.doesNotMatch(h.api.preview().text, /被丢弃回复中的秘密剧情/);
});

function setLedgerRoundFixture(h, completed, snapshot = 5) {
    const ctx = h.current();
    ctx.chat = Array.from({ length: completed }, (_, i) => [
        { is_user: true, mes: '玩家第' + (i + 1) + '轮' },
        { is_user: false, mes: '剧情第' + (i + 1) + '轮' },
    ]).flat();
    const memory = ctx.chatMetadata.tiandao_memory;
    memory.lastProcessedRound = snapshot;
    memory.lastProcessedMessageId = snapshot * 2 - 1;
    ctx.extensionSettings['tiandao-memory-engine'].l0RoundsPerSummary = 5;
    return { ctx, memory };
}

test('five-round L0 panels expose each unsynced round without requesting state extraction', t => {
    const h = harness();
    const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('面板刷新不得调用模型'); });
    for (let completed = 5; completed <= 10; completed++) {
        const { memory } = setLedgerRoundFixture(h, completed);
        const freshness = h.api.getLedgerFreshness(memory);
        assert.equal(freshness.snapshotRound, 5);
        assert.equal(freshness.latestRound, completed);
        assert.equal(freshness.pendingRounds, completed - 5);
        assert.equal(freshness.stale, completed > 5);
        const html = h.api.buildLedgerHtml(memory);
        assert.match(html, /账本快照 · 截至第 5 轮/);
        assert.match(html, /快照故事时间/);
        if (completed > 5) {
            assert.ok(html.includes((completed - 5) + ' 轮尚未同步'));
            assert.match(html, /以之后的剧情为准/);
            assert.match(html, /is-stale/);
        }
    }
    const { memory } = setLedgerRoundFixture(h, 10, 10);
    assert.equal(h.api.getLedgerFreshness(memory).stale, false);
    assert.equal(fetch.mock.callCount(), 0);
});

test('panels distinguish no first batch, manual mode and next-send timing', () => {
    const h = harness();
    let { memory } = setLedgerRoundFixture(h, 4, 0);
    assert.match(h.api.buildLedgerHtml(memory), /账本尚未同步/);
    assert.match(h.api.buildLedgerHtml(memory), /最新已完成第 4 轮/);
    let fixture = setLedgerRoundFixture(h, 8, 5);
    fixture.ctx.extensionSettings['tiandao-memory-engine'].l0MergeMode = 'manual';
    assert.equal(h.api.getLedgerFreshness(fixture.memory).pendingRounds, 3);
    fixture = setLedgerRoundFixture(h, 5, 0);
    fixture.ctx.extensionSettings['tiandao-memory-engine'].summarizeTiming = 'on_next_send';
    assert.equal(h.api.getLedgerFreshness(fixture.memory).pendingRounds, 5);
    assert.match(h.api.buildLedgerHtml(fixture.memory), /尚无已归档的状态快照/);
});

test('a new player message marks an otherwise synchronized panel as stale', () => {
    const h = harness(), { ctx, memory } = setLedgerRoundFixture(h, 5, 5);
    assert.equal(h.api.getLedgerFreshness(memory).stale, false);
    ctx.chat.push({ is_user: true, mes: '我脱下外套，放到桌上。' });
    h.api.invalidateRoundIndexCache(ctx.chat);
    assert.equal(h.api.getLedgerFreshness(memory).pendingRounds, 0);
    assert.equal(h.api.getLedgerFreshness(memory).stale, true);
    assert.match(h.api.buildLedgerHtml(memory), /有新的玩家消息尚未同步/);
    ctx.chat.push({ is_user: false, mes: '守卫拿起桌上的外套。' });
    h.api.invalidateRoundIndexCache(ctx.chat);
    assert.match(h.api.buildLedgerHtml(memory), /1 轮尚未同步/);
});

test('an out-of-range snapshot is not presented as synchronized after chat truncation', () => {
    const h = harness(), { memory } = setLedgerRoundFixture(h, 3, 5);
    assert.equal(h.api.getLedgerFreshness(memory).stale, true);
    assert.match(h.api.buildLedgerHtml(memory), /快照超出当前剧情范围/);
});

function liveModeHarness(mode, overrides = {}) {
    const h = harness(), ctx = h.current();
    ctx.chat = [];
    Object.assign(ctx.extensionSettings['tiandao-memory-engine'], {
        stateUpdateMode: mode, l0RoundsPerSummary: 5, summarizeTiming: 'after_reply',
        apiUrl: 'https://example.invalid/v1', apiKey: 'test', model: 'test', summaryRetryCount: 0,
        ...overrides,
    });
    return { h, ctx, memory: ctx.chatMetadata.tiandao_memory };
}
function appendLiveRound(h, ctx, round, data = null, locationEvidence = '') {
    const payload = data ? structuredClone(data) : null;
    const evidence = locationEvidence || Object.values(payload?.changes?.characters || {})
        .map(info => info?.locationEvidence || (info?.location ? `旅人抵达${info.location}。` : ''))
        .filter(Boolean).join('\n');
    if (payload?.changes?.characters) for (const info of Object.values(payload.changes.characters)) {
        if (info?.location && !info.locationEvidence) info.locationEvidence = locationEvidence || `旅人抵达${info.location}。`;
    }
    const block = payload ? '<details data-suwei-state="1"><summary>溯微状态</summary><suwei_state>' + JSON.stringify(payload) + '</suwei_state></details>' : '';
    ctx.chat.push({ is_user: true, mes: '问题' + round }, { is_user: false, mes: '剧情' + round + '。' + evidence + block });
    h.api.invalidateRoundIndexCache(ctx.chat);
}
function stateResponse(changes, baseRound = 0, locationEvidence = '') {
    const payload = structuredClone(changes);
    for (const info of Object.values(payload?.characters || {})) {
        if (info?.location && !info.locationEvidence) info.locationEvidence = locationEvidence || `旅人抵达${info.location}。`;
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ version: 1, baseRound, changes: payload }) } }] }), { headers: { 'Content-Type': 'application/json' } });
}

test('long main-response chats save bounded per-turn signatures and L0 does not extract covered places again', async t => {
    const { h, ctx, memory } = liveModeHarness('main_response', { placeMemory: true, l0RoundsPerSummary: 10 });
    const note = { name: '白鹭渡', kind: 'event', evidence: '白鹭渡今日起停航。', visibility: 'public' };
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests.push(JSON.parse(options.body));
        const content = JSON.stringify({ l0_summary: '白鹭渡停航。', keywords: [], placeNotes: [{ ...note, evidence: '白鹭渡今日起停航' }] });
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    for (let i = 1; i <= 10; i++) {
        appendLiveRound(h, ctx, i, { version: 1, baseRound: i - 1, changes: { time: '第' + i + '天' },
            archive: { placeNotes: i === 1 ? [note] : [] } }, (i === 1 ? note.evidence : '') + '旅人沿路前行。'.repeat(25));
        await h.api.enqueueLiveStateUpdates(ctx.chat, ctx.chat.length - 1);
        assert.equal(engine.getStateLedgerCursor(memory).round, i);
        assert.match(memory.stateSync.archives.at(-1).signature, /^[a-z0-9]{1,8}$/);
    }
    assert.equal(requests.length, 0);
    assert.equal(memory.stateSync.archives.length, 10);
    assert.equal(await h.api.processSingleAiTurn(19, false, { groupTurns: Array.from({ length: 10 }, (_, i) => ({ idx: i * 2 + 1 })) }), true);
    assert.equal(requests.length, 1);
    assert.doesNotMatch(requests[0].messages[0].content, /placeNotes/);
    assert.equal(memory.archivePool[0].placeNotes, undefined);
    assert.deepEqual(liveArchive.getArchiveReadView(memory).flatMap(entry => entry.placeNotes || []).map(item => item.evidence), [note.evidence]);
});

test('private nested allow-listed content is not public evidence and invalid archives are not successful empty checks', async () => {
    const { h, ctx, memory } = liveModeHarness('main_response', { placeMemory: true, narrativeMemory: true, targetContentTags: 'story' });
    const place = { name: '北城', kind: 'event', evidence: '北城已封闭。', visibility: 'public' };
    appendLiveRound(h, ctx, 1, { version: 1, baseRound: 0, changes: { time: '午后' }, archive: { placeNotes: [place], narrativeNotes: [] } },
        '<private><story>北城已封闭。</story></private>院子里一切如常。');
    await h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    assert.equal(memory.stateLedger.time, '午后');
    assert.equal(memory.stateSync.archives[0].placeNotes, undefined);
    const progress = h.api.getLedgerFreshness(memory).archiveProgress;
    assert.match(progress, /地点至 0 轮（第 1 轮校验失败）/);
    assert.match(progress, /剧情至 1 轮/);
});

test('independent state updates combine the fifth reply with a five-round L0 into five requests', async t => {
    const { h, ctx, memory } = liveModeHarness('independent');
    const bodies = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body); bodies.push(body);
        const round = ctx.chat.length / 2;
        if (body.messages[0].content.includes('l0_summary')) return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
            l0_summary: '旅人走到第' + round + '处营地。', keywords: [], stateUpdate: { version: 1, baseRound: round - 1, changes: { time: '时间' + round, characters: { 旅人: { location: '营地' + round, locationEvidence: '旅人抵达营地' + round + '。' } } } },
        }) } }] }));
        const baseRound = Number(body.messages[0].content.match(/baseRound 必须为 (\d+)/)?.[1]);
        return stateResponse({ time: '时间' + round, characters: { 旅人: { location: '营地' + round } } }, baseRound,
            '旅人抵达营地' + round + '。');
    });
    for (let round = 1; round <= 5; round++) {
        appendLiveRound(h, ctx, round, null, '旅人抵达营地' + round + '。');
        await h.api.enqueueLiveStateUpdates(ctx.chat, ctx.chat.length - 1);
        assert.equal(engine.getStateLedgerCursor(memory).round, round, h.messages.at(-1));
        assert.equal(memory.stateLedger.characters.旅人.location, '营地' + round);
        assert.equal(memory.lastProcessedRound, round === 5 ? 5 : 0);
    }
    assert.equal(bodies.length, 5);
    assert.equal(bodies.filter(body => body.messages[0].content.includes('l0_summary')).length, 1);
    assert.equal(memory.archivePool.length, 1);
    assert.equal(memory.archivePool[0].roundRange, '1-5');
    appendLiveRound(h, ctx, 6);
    await h.api.enqueueLiveStateUpdates(ctx.chat, 11);
    assert.equal(bodies.length, 6);
    assert.equal(memory.lastProcessedRound, 5);
    assert.equal(h.api.getLedgerFreshness(memory).snapshotRound, 6);
    assert.equal(h.api.getLedgerFreshness(memory).stale, false);
});

test('main-response state uses no independent requests and L0 remains a separate five-round archive', async t => {
    const { h, ctx, memory } = liveModeHarness('main_response');
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body); requests.push(body);
        assert.match(body.messages[0].content, /不要返回或更新人物状态账本/);
        assert.doesNotMatch(body.messages[1].content, /suwei_state|inventoryAdd/);
        return new Response(JSON.stringify({ choices: [{ message: { content: '{"l0_summary":"旅人完成五处营地的行程。","keywords":[]}' } }] }));
    });
    for (let round = 1; round <= 5; round++) {
        appendLiveRound(h, ctx, round, { version: 1, baseRound: round - 1, changes: { characters: { 旅人: { location: '营地' + round } } } });
        await h.api.enqueueLiveStateUpdates(ctx.chat, ctx.chat.length - 1);
        assert.equal(engine.getStateLedgerCursor(memory).round, round, h.messages.at(-1));
        assert.equal(requests.length, 0);
    }
    const groupTurns = Array.from({ length: 5 }, (_, i) => ({ idx: i * 2 + 1 }));
    assert.equal(await h.api.processSingleAiTurn(9, false, { groupTurns }), true);
    assert.equal(requests.length, 1);
    assert.equal(memory.lastProcessedRound, 5);
    assert.equal(memory.stateLedger.characters.旅人.location, '营地5');
    assert.equal(engine.getStateLedgerCursor(memory).round, 5);
});

test('main-response failures keep the old snapshot and never fall back to paid state calls', async t => {
    const { h, ctx, memory } = liveModeHarness('main_response', { autoSummarizePerTurn: false });
    const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('不得偷偷调用独立 API'); });
    appendLiveRound(h, ctx, 1, null, '旅人抵达码头。');
    await h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    assert.equal(engine.getStateLedgerCursor(memory).round, 0);
    assert.equal(memory.stateLedger.characters.旅人.location, '城门');
    assert.match(memory.stateSync.lastError.message, /主模型未返回完整状态区块/);
    assert.match(h.api.buildLedgerHtml(memory), /重新读取正文状态（不调用 API）/);
    ctx.chat[1].mes += '<suwei_state>{"version":1,"baseRound":0,"changes":{"characters":{"旅人":{"location":"码头","locationEvidence":"旅人抵达码头。"}}}}</suwei_state>';
    await h.api.enqueueLiveStateUpdates(ctx.chat, 1, { allowSummary: false });
    assert.equal(engine.getStateLedgerCursor(memory).round, 1);
    assert.equal(memory.stateLedger.characters.旅人.location, '码头');
    assert.equal(memory.stateSync.lastError, null);
    assert.equal(fetch.mock.callCount(), 0);
});

test('a failed live-state save retries the generated result without another model call', async t => {
    const { h, ctx, memory } = liveModeHarness('independent', { autoSummarizePerTurn: false });
    const fetch = t.mock.method(globalThis, 'fetch', async () => stateResponse({ characters: { 旅人: { location: '码头' } } }, 0, '旅人抵达码头。'));
    appendLiveRound(h, ctx, 1, null, '旅人抵达码头。');
    ctx.saveMetadata = async () => { throw Error('disk full'); };
    await h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(engine.getStateLedgerCursor(memory).round, 0);
    assert.equal(memory.stateLedger.characters.旅人.location, '城门');
    assert.equal(h.api.getPendingSummarySave().kind, 'state');
    ctx.saveMetadata = async () => {};
    assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(engine.getStateLedgerCursor(memory).round, 1);
    assert.equal(memory.stateLedger.characters.旅人.location, '码头');
    assert.equal(fetch.mock.callCount(), 1);
});

for (const sourceChange of ['reopen', 'edited reply', 'changed baseline']) {
    test('a failed live-state save while switching chats handles ' + sourceChange, async t => {
        const { h, ctx, memory } = liveModeHarness('independent', { autoSummarizePerTurn: false });
        const fetch = t.mock.method(globalThis, 'fetch', async () => stateResponse({ characters: { 旅人: { location: '码头' } } }, 0, '旅人抵达码头。'));
        appendLiveRound(h, ctx, 1, null, '旅人抵达码头。');
        const savedChat = structuredClone(ctx.chat);
        const savedMetadata = structuredClone(ctx.chatMetadata);
        let startSave, rejectSave;
        const started = new Promise(resolve => { startSave = resolve; });
        ctx.saveMetadata = () => new Promise((_resolve, reject) => { rejectSave = reject; startSave(); });
        let fallbackSaves = 0;
        ctx.saveChat = async () => { fallbackSaves++; };
        const work = h.api.enqueueLiveStateUpdates(ctx.chat, 1);
        await started;
        assert.equal(engine.getStateLedgerCursor(memory).round, 1);
        const next = makeContext(ctx.chatId);
        next.characterId = 1; // Filenames can coincide across different characters.
        // The host reuses its chat array but loads a fresh metadata object on every switch.
        ctx.chat.splice(0, ctx.chat.length, ...next.chat);
        next.chat = ctx.chat;
        h.switchTo(next);
        h.api.invalidateActiveSummaryWork('切换聊天');
        const messageCount = h.messages.length;
        rejectSave(Error('offline'));
        await work;
        assert.equal(memory.stateLedger.characters.旅人.location, '城门');
        assert.equal(engine.getStateLedgerCursor(memory).round, 0);
        assert.equal(h.api.getPendingSummarySave(), null);
        assert.equal(next.chatMetadata.tiandao_memory.stateSync, null);
        assert.equal(fallbackSaves, 0);
        assert.equal(h.messages.length, messageCount);

        const reopened = { ...ctx, saveMetadata: async () => {}, chatMetadata: savedMetadata };
        reopened.getCurrentChatId = () => reopened.chatId;
        reopened.chat.splice(0, reopened.chat.length, ...savedChat);
        h.switchTo(reopened);
        const reopenedMemory = reopened.chatMetadata.tiandao_memory;
        if (sourceChange === 'edited reply') reopened.chat[1].mes = '已编辑的旧回复。';
        if (sourceChange === 'changed baseline') reopenedMemory.stateLedger.time = '已手动修改';
        if (sourceChange !== 'reopen') {
            assert.equal(h.api.getPendingSummarySave(), null);
            assert.equal(engine.getStateLedgerCursor(reopenedMemory).round, 0);
        } else {
            const newerArchive = { id: 'independent-archive', level: 0, roundRange: '1', startMessageId: 0, endMessageId: 1, text: '已单独保存的剧情' };
            reopenedMemory.archivePool.push(newerArchive);
            // This archive was saved independently of the live-state cursor while the draft was pending.
            reopenedMemory.stateSync = structuredClone(memory.stateSync);
            reopenedMemory.lastSummaryError = { message: '旧剧情归档待处理' };
            assert.equal(h.api.getPendingSummarySave()?.kind, 'state');
            assert.equal(await h.api.retryPendingSummarySave(), true);
            assert.equal(engine.getStateLedgerCursor(reopenedMemory).round, 1);
            assert.equal(reopenedMemory.stateLedger.characters.旅人.location, '码头');
            assert.equal(reopenedMemory.archivePool[0].text, newerArchive.text);
            assert.equal(reopenedMemory.lastSummaryError.message, '旧剧情归档待处理');
        }
        assert.equal(fetch.mock.callCount(), 1);
    });
}

test('an edit during a failed live-state save discards the draft and restores the prior cursor', async t => {
    const { h, ctx, memory } = liveModeHarness('independent', { autoSummarizePerTurn: false });
    const fetch = t.mock.method(globalThis, 'fetch', async () => stateResponse({ time: '午后' }));
    appendLiveRound(h, ctx, 1);
    let startSave, rejectSave;
    const started = new Promise(resolve => { startSave = resolve; });
    ctx.saveMetadata = () => new Promise((_resolve, reject) => { rejectSave = reject; startSave(); });
    const job = h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    await started;
    ctx.chat[1].mes = '原文已修改。';
    h.api.invalidateActiveSummaryWork('消息已编辑');
    rejectSave(Error('disk full'));
    await job;
    assert.equal(engine.getStateLedgerCursor(memory).round, 0);
    assert.equal(memory.stateLedger.time, '清晨');
    assert.equal(h.api.getPendingSummarySave(), null);
    assert.equal(fetch.mock.callCount(), 1);
});

test('state results from an edited reply or a changed mode cannot land after an async request', async t => {
    for (const changeMode of [false, true]) {
        const { h, ctx, memory } = liveModeHarness('independent', { autoSummarizePerTurn: false });
        appendLiveRound(h, ctx, 1);
        let started, resolveResponse;
        const begin = new Promise(resolve => { started = resolve; });
        const mock = t.mock.method(globalThis, 'fetch', async () => { started(); return new Promise(resolve => { resolveResponse = resolve; }); });
        const job = h.api.enqueueLiveStateUpdates(ctx.chat, 1);
        await begin;
        if (changeMode) ctx.extensionSettings['tiandao-memory-engine'].stateUpdateMode = 'with_summary';
        else ctx.chat[1].mes = '这条回复已经被编辑。';
        resolveResponse(stateResponse({ characters: { 旅人: { location: '错误旧结果' } } }));
        await job;
        assert.equal(engine.getStateLedgerCursor(memory).round, 0);
        assert.equal(memory.stateLedger.characters.旅人.location, '城门');
        mock.mock.restore();
    }
});

test('continuing a main-model reply replaces its prior state effects from the same baseline', async t => {
    const { h, ctx, memory } = liveModeHarness('main_response', { autoSummarizePerTurn: false });
    const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('正文模式不能调用状态 API'); });
    appendLiveRound(h, ctx, 1, { version: 1, baseRound: 0, changes: { characters: { 旅人: { location: '旧码头' } } } });
    await h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    ctx.chat[1].mes += '旅人继续走到新码头。<suwei_state>{"version":1,"baseRound":0,"changes":{"characters":{"旅人":{"location":"新码头","locationEvidence":"旅人继续走到新码头。"}}}}</suwei_state>';
    h.api.invalidateRoundIndexCache(ctx.chat);
    await h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    assert.equal(engine.getStateLedgerCursor(memory).round, 1);
    assert.equal(memory.stateLedger.characters.旅人.location, '新码头');
    assert.equal(memory.stateSync.entries.length, 1);
    assert.equal(fetch.mock.callCount(), 0);
});

test('independent state syncing works in manual-L0 mode without creating an L0 entry', async t => {
    const { h, ctx, memory } = liveModeHarness('independent', { l0MergeMode: 'manual', autoSummarizePerTurn: false });
    const fetch = t.mock.method(globalThis, 'fetch', async () => stateResponse({ time: '正午' }));
    appendLiveRound(h, ctx, 1);
    await h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(memory.archivePool.length, 0);
    assert.equal(engine.getStateLedgerCursor(memory).round, 1);
    assert.equal(memory.stateLedger.time, '正午');
});

test('state extraction respects outgoing host regex before calling the independent API', async t => {
    const { h, ctx, memory } = liveModeHarness('independent', { autoSummarizePerTurn: false });
    appendLiveRound(h, ctx, 1);
    ctx.chat[0].mes += '<options>用户禁发选项</options>';
    ctx.chat[1].mes += '<options>回复禁发选项</options>';
    ctx.getRegexedString = text => text.replace(/<options>[\s\S]*?<\/options>/g, '');
    let body;
    t.mock.method(globalThis, 'fetch', async (_url, options) => { body = JSON.parse(options.body); return stateResponse({ time: '午后' }); });
    await h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    assert.doesNotMatch(JSON.stringify(body), /禁发选项|<options>/);
    assert.equal(memory.stateLedger.time, '午后');
});

test('mode changes do not run or erase earlier state records', async t => {
    const { h, ctx, memory } = liveModeHarness('main_response', { autoSummarizePerTurn: false });
    const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('切换模式不调用 API'); });
    appendLiveRound(h, ctx, 1, { version: 1, baseRound: 0, changes: { time: '午后' } });
    await h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    ctx.extensionSettings['tiandao-memory-engine'].stateUpdateMode = 'with_summary';
    assert.equal(h.api.enqueueLiveStateUpdates(ctx.chat, 1), null);
    assert.equal(engine.getStateLedgerCursor(memory).round, 1);
    assert.equal(memory.stateLedger.time, '午后');
    ctx.extensionSettings['tiandao-memory-engine'].stateUpdateMode = 'independent';
    await h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    assert.equal(fetch.mock.callCount(), 0);
});

for (const playerMode of ['observer', 'player', 'auto']) {
    test('正文状态块在 ' + playerMode + ' 模式按该轮署名和行动处理玩家与剧中人物', async t => {
        const { h, ctx, memory } = liveModeHarness('main_response', { autoSummarizePerTurn: false, relationshipMemory: true });
        const calls = t.mock.method(globalThis, 'fetch', () => assert.fail('正文模式不请求独立模型'));
        ctx.name1 = '后来人';
        memory.playerMode = playerMode;
        memory.stateLedger.characters = {};
        const actor = { importance: 'core', importanceReason: '共同守卫北港' };
        const characters = { 沈舟: actor, 林岚: actor, ...(playerMode === 'observer' ? { 青禾: actor } : {}) };
        appendLiveRound(h, ctx, 1, { version: 1, baseRound: 0, changes: { characters } });
        Object.assign(ctx.chat[0], { name: '青禾', mes: '我走进北港。' });
        ctx.chat[1].mes = '沈舟：好感度 32｜体力 10\n沈舟→林岚：信任 0\n' + ctx.chat[1].mes;
        await h.api.enqueueLiveStateUpdates(ctx.chat, 1);
        const next = memory.stateLedger.characters;
        assert.equal(engine.getStateLedgerCursor(memory).round, 1);
        assert.equal(Boolean(next.青禾), playerMode !== 'observer');
        if (playerMode !== 'observer') {
            assert.equal(next.青禾.present, true);
            assert.equal(next.青禾.lastSeenRound, 1);
            const html = h.api.buildLedgerHtml(memory, undefined, { view: 'characters', characterQuery: '青禾' });
            assert.match(html, /aria-label="青禾，在场"/);
            assert.match(html, /<small>在场<\/small>/);
        }
        assert.equal(next.后来人, undefined);
        assert.equal(next.沈舟.variables.体力, 10);
        assert.equal(next.沈舟.variables.relationships.林岚.信任, 0);
        assert.equal(next.沈舟.variables.relationships.青禾?.好感度, playerMode === 'observer' ? undefined : 32);
        assert.equal(calls.mock.callCount(), 0);
    });
}

test('一份正文状态补多轮时，按末轮公开叙述识别当前化身，重读不串到旧署名', async t => {
    const { h, ctx, memory } = liveModeHarness('main_response', { autoSummarizePerTurn: false });
    t.mock.method(globalThis, 'fetch', () => assert.fail('重读正文不调用 API'));
    memory.playerMode = 'player';
    ctx.name1 = '后来人';
    memory.stateLedger.characters = {};
    appendLiveRound(h, ctx, 1, null, '你抬起头。');
    appendLiveRound(h, ctx, 2, { version: 1, baseRound: 0, changes: { characters: {
        青禾: { present: false }, 陆离: { present: false },
    } } }, '你接过船票。');
    Object.assign(ctx.chat[0], { name: '青禾', mes: '继续。' });
    Object.assign(ctx.chat[2], { name: '陆离', mes: '继续。' });
    await h.api.enqueueLiveStateUpdates(ctx.chat, 3);
    const check = () => {
        assert.equal(engine.getStateLedgerCursor(memory).round, 2);
        const chars = memory.stateLedger.characters;
        assert.equal(chars.青禾.present, false);
        assert.equal(chars.陆离.present, true);
        assert.equal(chars.陆离.lastSeenRound, 2);
        assert.equal(chars.后来人, undefined);
    };
    check();
    assert.equal(await h.api.reorganizeCurrentRoundState(), true);
    check();
});

test('re-summarizing an old group leaves newer live state intact and timestamps the replacement correctly', async t => {
    const { h, ctx, memory } = liveModeHarness('main_response', { autoSummarizePerTurn: false });
    for (let round = 1; round <= 8; round++) {
        appendLiveRound(h, ctx, round, { version: 1, baseRound: round - 1, changes: { characters: { 旅人: { location: '营地' + round } } } });
        await h.api.enqueueLiveStateUpdates(ctx.chat, ctx.chat.length - 1);
    }
    const entry = { id: 'group-old', level: 0, roundRange: '1-5', startMessageId: 0, endMessageId: 9,
        text: '旧剧情摘要', postStateSnapshot: engine.getStateLedgerAtMessage(memory, 9).ledger, stateMessageId: 9, stateRound: 5 };
    memory.archivePool = [entry]; memory.levels[0] = [entry]; memory.lastProcessedRound = 5; memory.lastProcessedMessageId = 9;
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"l0_summary":"旅人走过五处营地。","keywords":[],"stateLedger":{"time":"错误旧状态"}}' } }] })));
    const group = Array.from({ length: 5 }, (_, i) => ({ idx: i * 2 + 1, round: i + 1, msg: ctx.chat[i * 2 + 1] }));
    assert.equal(await h.api.resummarizeRoundInPlace(ctx.extensionSettings['tiandao-memory-engine'], ctx, ctx.chat, 9, memory, 'a', 0, null, null, group), true);
    assert.equal(memory.stateLedger.characters.旅人.location, '营地8');
    assert.equal(engine.getStateLedgerCursor(memory).round, 8);
    assert.equal(memory.archivePool[0].stateRound, 5);
    assert.equal(engine.resolveStateLedgerAfterEntry(memory, memory.archivePool[0]).characters.旅人.location, '营地5');
});

test('switching chats while a state request is pending cannot write into either new chat state', async t => {
    const { h, ctx, memory } = liveModeHarness('independent', { autoSummarizePerTurn: false });
    appendLiveRound(h, ctx, 1);
    let begin, finish;
    const started = new Promise(resolve => { begin = resolve; });
    t.mock.method(globalThis, 'fetch', async () => { begin(); return new Promise(resolve => { finish = resolve; }); });
    const job = h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    await started;
    const next = makeContext('other-chat');
    h.switchTo(next);
    finish(stateResponse({ time: '错误旧结果' }));
    await job;
    assert.equal(memory.stateLedger.time, '清晨');
    assert.equal(engine.getStateLedgerCursor(memory).round, 0);
    assert.equal(next.chatMetadata.tiandao_memory.stateLedger.time, '清晨');
    assert.equal(next.chatMetadata.tiandao_memory.stateSync, null);
});

for (const [enabled, type] of [[false, 'normal'], [false, 'quiet'], [true, 'quiet']]) {
    test('state metadata is filtered even when enabled=' + enabled + ' and generation=' + type, async t => {
        const h = harness(), ctx = h.current();
        ctx.extensionSettings['tiandao-memory-engine'].enabled = enabled;
        const state = '<details data-suwei-state="1"><summary>溯微状态</summary><suwei_state>{"version":1,"baseRound":0,"changes":{"time":"夜晚"}}</suwei_state></details>';
        ctx.chat[0].mes = '玩家引用原样保留：' + state;
        ctx.chat[1].mes = '  角色正文  ' + state;
        ctx.chat[1].extra = { media: [{ url: '/fixture.png' }], reasoning_signature: 'fixture' };
        const before = JSON.stringify(ctx.chat);
        const core = ctx.chat.slice();
        const calls = t.mock.method(globalThis, 'fetch', () => { throw Error('此路径不能调用 API'); });
        let aborted = false;
        await h.api.interceptor(core, 10000, () => { aborted = true; }, type);
        assert.equal(aborted, false);
        assert.equal(core[0], ctx.chat[0]);
        assert.equal(core[1].mes, '角色正文');
        assert.equal(core[1].extra, ctx.chat[1].extra);
        assert.equal(JSON.stringify(ctx.chat), before);
        assert.equal(ctx.injected, '');
        assert.equal(calls.mock.callCount(), 0);
    });
}

test('main-response state cannot drop a newer saved round by naming an older baseline', async t => {
    const { h, ctx, memory } = liveModeHarness('main_response', { autoSummarizePerTurn: false });
    const calls = t.mock.method(globalThis, 'fetch', () => { throw Error('不能付费补跑'); });
    appendLiveRound(h, ctx, 1, { version: 1, baseRound: 0, changes: { characters: { 旅人: { inventoryAdd: ['铜钥匙'] } } } });
    await h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    const before = JSON.stringify(memory.stateLedger);
    appendLiveRound(h, ctx, 2, { version: 1, baseRound: 0, changes: { time: '傍晚' } });
    await h.api.enqueueLiveStateUpdates(ctx.chat, 3);
    assert.equal(engine.getStateLedgerCursor(memory).round, 1);
    assert.equal(JSON.stringify(memory.stateLedger), before);
    assert.match(memory.stateSync.lastError.message, /基准轮次/);
    assert.equal(calls.mock.callCount(), 0);
});

for (const [enabled, type] of [[false, 'normal'], [true, 'normal'], [true, 'quiet']]) {
    test('flattened machine JSON is removed from the actual ' + type + ' send, enabled=' + enabled, async () => {
        const h = harness(), ctx = h.current();
        Object.assign(ctx.extensionSettings['tiandao-memory-engine'], { enabled, autoSummarizePerTurn: false });
        ctx.getRegexedString = () => { throw Error('不能二次应用宿主正则'); };
        ctx.chat[1].mes = '保留剧情。<options>不要发送</options><details data-suwei-state="1"><summary>溯微状态</summary><suwei_state>{"version":1,"baseRound":0,"changes":{"time":"夜晚"}}</suwei_state></details>';
        const before = JSON.stringify(ctx.chat);
        const core = ctx.chat.map((message, index) => ({ ...message, index,
            mes: message.mes.replace(/<options>[\s\S]*?<\/options>/g, '').replace(/<[^>]*>/g, '') }));
        let aborted = false;
        await h.api.interceptor(core, 10000, () => { aborted = true; }, type);
        assert.equal(aborted, false);
        assert.equal(core.find(message => message.index === 1).mes, '保留剧情。');
        assert.equal(JSON.stringify(ctx.chat), before);
    });
}

test('ledger compares real saved rounds, skips missing baselines and escapes changed values', () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory;
    const overview = () => h.api.buildLedgerHtml(memory).split('<section class="sw-ledger-characters"')[0];
    assert.match(overview(), /暂无可对比的上次快照/);
    const first = structuredClone(memory.stateLedger);
    first.characters.旅人.inventory = ['铜钥匙'];
    engine.recordStateLedger(memory, { roundNumber: 1, endMessageId: 1 }, first);
    const second = structuredClone(memory.stateLedger);
    second.time = '正午';
    Object.assign(second.characters.旅人, { location: '城外<渡口>', inventory: [], placedItems: ['铜钥匙：石桌'] });
    engine.recordStateLedger(memory, { roundNumber: 2, endMessageId: 3 }, second);
    const before = structuredClone(memory);
    const html = overview();
    assert.match(html, /R1 → R2 · 4 项变化/);
    assert.match(html, /<s>清晨<\/s> → <strong>正午/);
    assert.match(html, /<s>城门<\/s><\/span>\s*<span class="sw-change-arrow">→<\/span>\s*<span>城外&lt;渡口&gt;/);
    assert.match(html, /随身道具[\s\S]*<s>铜钥匙<\/s>[\s\S]*移除[\s\S]*放置物品[\s\S]*新增[\s\S]*铜钥匙：石桌/);
    assert.doesNotMatch(html, /data-ledger-jump="旅人"/);
    assert.deepEqual(memory, before);
    memory.stateSync = null;
    memory.lastProcessedRound = 5;
    memory.lastProcessedMessageId = 9;
    memory.archivePool = [{ level: 0, roundRange: '1-3', endMessageId: 5, postStateSnapshot: second }];
    assert.match(overview(), /R3 → R5 · 无变动/);
    assert.match(overview(), /title="城外&lt;渡口&gt;"/);
    assert.doesNotMatch(overview().split('<div class="sw-ledger-grid">')[1], /铜钥匙|城外/);
});

test('overview covers the full cast while character cards retain their own promises', () => {
    const h = harness(), ctx = h.current(), memory = ctx.chatMetadata.tiandao_memory;
    memory.lastProcessedRound = 1;
    memory.lastProcessedMessageId = 1;
    memory.stateLedger.characters.守卫 = { present: false, viewTarget: '不可见目击', viewTargetVisible: false };
    memory.stateLedger.todosAndPromises = [
        { id: 'mine', ownerId: '旅人', participantIds: ['守卫'], text: '共同巡城', sourceRound: 1 },
        { id: 'other', ownerId: '守卫', awareIds: ['旅人'], text: '修城门' },
        { id: 'private', ownerId: '守卫', text: '私下赴约', source: '私密依据', sourceRound: 1 },
        { id: 'legacy', text: '旧档待办' },
    ];
    const render = () => h.api.buildLedgerHtml(memory).split('<section class="sw-ledger-characters"');
    const [overview, characters] = render();
    assert.match(overview, /本轮变化 · 2/);
    assert.match(overview, /4 未完成/);
    assert.doesNotMatch(overview, /仅知情|data-todo-scope|data-todo-viewer-select|我参与的/);
    assert.match(overview, /共同巡城[\s\S]*私下赴约[\s\S]*其他未完成 · 2[\s\S]*修城门[\s\S]*旧档待办/);
    assert.doesNotMatch(overview, /私密依据/);
    assert.equal(overview.match(/共同巡城/g).length, 1);
    const [traveler, guard] = characters.split('data-ledger-card="守卫"');
    assert.match(traveler, /共同巡城/);
    assert.doesNotMatch(traveler, /私下赴约|私密依据|修城门/);
    assert.match(guard, /私下赴约/);
    assert.doesNotMatch(characters, /不可见目击/);
    ctx.chat[0].name = '守卫';
    const ambiguous = render()[0];
    assert.doesNotMatch(ambiguous, /title="城门"/);
    assert.equal(ambiguous.split('<div class="sw-ledger-grid">')[1], overview.split('<div class="sw-ledger-grid">')[1]);
});

test('overview counts each changed task once and ignores pruned completions and reordered people', () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory;
    const first = structuredClone(memory.stateLedger);
    first.todosAndPromises = [
        { id: 'change', text: '旧<约>', due: '清晨', participantIds: ['甲'] },
        { id: 'done', text: '交账' }, { id: 'cancel', text: '会面' }, { id: 'expire', text: '取票' },
        { id: 'steady', text: '留守', participantIds: ['甲', '乙'], awareIds: ['丙', '丁'] },
        { id: 'past', text: '旧约', status: 'cancelled' },
        { id: 'gone', text: '已清理', completed: true, completedRound: 1 },
    ];
    engine.recordStateLedger(memory, { roundNumber: 1, endMessageId: 1 }, first);
    const next = structuredClone(memory.stateLedger);
    const tasks = next.todosAndPromises;
    tasks.pop();
    Object.assign(tasks[0], { text: '新约', due: '正午', participantIds: ['甲', '乙'] });
    Object.assign(tasks[1], { completed: true, completedRound: 2 });
    tasks[2].status = 'cancelled';
    tasks[3].status = 'missed';
    tasks[4].participantIds.reverse();
    tasks[4].awareIds.reverse();
    tasks.push({ id: 'a', text: '轮值', ownerId: '甲' }, { id: 'b', text: '轮值', ownerId: '乙' });
    engine.recordStateLedger(memory, { roundNumber: 2, endMessageId: 3 }, next);
    const before = structuredClone(memory);
    const html = h.api.buildLedgerHtml(memory).split('<section class="sw-ledger-characters"')[0];
    const [changed, older] = html.split('data-fold="ongoing"');
    assert.match(changed, /R1 → R2 · 6 项变化/);
    assert.match(changed, /4 未完成[\s\S]*本轮变化 · 6/);
    assert.match(changed, /变更[\s\S]*内容：旧&lt;约&gt; → 新约[\s\S]*期限：清晨 → 正午[\s\S]*参与：甲 → /);
    assert.match(changed, /交账[\s\S]*已完成[\s\S]*会面[\s\S]*已取消[\s\S]*取票[\s\S]*失约/);
    assert.equal(changed.match(/>新增</g).length, 2);
    assert.equal(changed.match(/>轮值</g).length, 2);
    assert.doesNotMatch(changed, /已清理|留守|旧约|旧<约>|data-todo-id="(?:cancel|expire)"/);
    assert.match(older, /其他未完成 · 1[\s\S]*留守[\s\S]*其他已结束 · 1[\s\S]*旧约/);
    assert.deepEqual(memory, before);
});

test('director can complete and undo another character’s task across a snapshot gap', async () => {
    const h = harness(), ctx = h.current(), memory = ctx.chatMetadata.tiandao_memory;
    ctx.name1 = '导演';
    ctx.chat.forEach(message => { delete message.name; });
    const ledger = { time: '清晨', characters: {}, todosAndPromises: [{ id: 'secret', text: '私下见面', ownerId: '林舟' }] };
    engine.recordStateLedger(memory, { roundNumber: 1, endMessageId: 1 }, ledger);
    engine.recordStateLedger(memory, { roundNumber: 3, endMessageId: 5 }, ledger);
    const overview = () => h.api.buildLedgerHtml(memory).split('<section class="sw-ledger-characters"')[0];
    assert.match(overview(), /R1 → R3待办无变化[\s\S]*其他未完成 · 1/);
    await h.api.updateTodoCompletion('secret', true);
    assert.match(overview(), /0 未完成[\s\S]*R1 → R3变化 · 1[\s\S]*私下见面[\s\S]*已完成/);
    await h.api.updateTodoCompletion('secret', false);
    assert.match(overview(), /1 未完成[\s\S]*R1 → R3待办无变化/);
});

test('MVU hides on the welcome screen and follows active chats even before any characters are archived', () => {
    const h = harness(), reads = [];
    h.window.TavernHelper = { getVariables({ message_id }) { reads.push(message_id); } };
    const status = {}, control = { addEventListener() {} };
    const panel = { open: false, addEventListener() {}, querySelector(selector) {
        if (selector === '[role="status"]') return status;
        if (selector === '.tiandao-char-variable-list') return { replaceChildren() {} };
        return control;
    } };
    h.nodes.set('tiandao_mvu_reader', panel);
    h.api.bindWorldArchiveUI();

    const home = makeContext('');
    home.chatMetadata.tiandao_memory.stateLedger.characters = {};
    home.chat = [{ is_user: false, mes: '欢迎使用酒馆' }];
    h.switchTo(home);
    h.api.refreshMvu();
    assert.equal(panel.hidden, true);

    const chat = makeContext(0);
    chat.chatMetadata.tiandao_memory.stateLedger.characters = {};
    chat.chat = [];
    h.switchTo(chat);
    h.api.refreshMvu();
    assert.equal(panel.hidden, false);
    chat.chat.push({ is_user: false, mes: '初次见面' });
    panel.open = true;
    h.api.refreshMvu();
    assert.deepEqual(reads, [0]);

    h.switchTo(home);
    h.api.refreshMvu();
    assert.equal(panel.hidden, true);
    assert.equal(panel.open, false);
    assert.equal(status.textContent, '');
    assert.deepEqual(reads, [0]);
});

test('ledger directory keeps a single selection across refresh and resets on chat switch', () => {
    const h = harness(), ctx = h.current(), memory = ctx.chatMetadata.tiandao_memory;
    ctx.extensionSettings['tiandao-memory-engine'].relationshipMemory = true;
    memory.stateLedger.characters.引路人 = { present: false, canonicalName: '沈舟', lastSeenRound: 3 };
    const html = h.api.buildLedgerHtml(memory);
    assert.match(html, /当前在场 · 1[\s\S]*暂离场 · 1/);
    assert.match(html, /data-ledger-card="引路人" hidden/);
    assert.match(html, /data-ledger-person="引路人"/);
    assert.doesNotMatch(html, /data-character-relations=/);
    h.nodes.set('tiandao_widget_body', { scrollTop: 50 });
    const cards = ['旅人', '引路人'].map(name => ({ dataset: { ledgerCard: name }, parentElement: { prepend() {} },
        querySelector: () => ({ getAttribute: () => 'true' }) }));
    const root = { querySelectorAll: selector => selector === '[data-ledger-card]' ? cards : [], querySelector: () => null };
    h.api.selectLedgerCharacter(root, '引路人', false);
    assert.deepEqual(cards.map(card => card.hidden), [true, false]);
    h.api.selectLedgerCharacter(root, '', false);
    assert.deepEqual(cards.map(card => card.hidden), [true, false]);
    const refreshed = h.api.buildLedgerHtml(memory);
    assert.match(refreshed, /data-ledger-person="引路人"[^>]*aria-pressed="true"/);
    assert.match(refreshed, /data-ledger-card="旅人" hidden/);
    h.switchTo(makeContext('other'));
    h.current().chatMetadata.tiandao_memory.stateLedger.characters.引路人 = { present: false };
    assert.match(h.api.buildLedgerHtml(h.current().chatMetadata.tiandao_memory), /data-ledger-card="引路人" hidden/);
});

test("character growth shows editable transitions without quotes or round labels", () => {
    const h = harness();
    const memory = h.current().chatMetadata.tiandao_memory;
    memory.stateLedger.characters.旅人.inventory = ["铜钥匙"];
    memory.stateLedger.characters.旅人.growth = [{
        key: "对导师的判断", dimension: "relationship", target: '导师 <林舟> & 同伴', state: '<img src=x onerror="bad()">先核实命令',
        evidence: '明确要求先查 <卷宗> & 再行动 "一起核对"', sourceRound: 7,
    }, {
        key: "处理承诺", dimension: "values", target: "", before: "只凭感觉答应", state: "先确认代价，再作承诺",
        trigger: "询问新约定的条件", time: "第三日", evidence: "询问新约定的条件后才同意同行", sourceRound: 12,
    }];
    const html = h.api.buildLedgerHtml(memory);
    const state = html.split('data-fold="now:成长轨迹"')[1].split('</details>')[0];
    assert.equal(state.match(/class="sw-cast-entry"/g)?.length, 1);
    assert.match(state, /data-archive-field="growth"/);
    assert.match(state, /价值与动机 · 处理承诺\s+只凭感觉答应 → 先确认代价，再作承诺/);
    assert.match(state, /契机\s+询问新约定的条件/);
    assert.match(state, /第三日/);
    assert.doesNotMatch(state, /依据：|查看依据/);
    assert.doesNotMatch(state, /第 12 轮|询问新约定的条件后才同意同行/);
    assert.doesNotMatch(html, /<img src=x|<卷宗>|<林舟>|导师 &lt;/);
    assert.match(html, /随身道具/);
    assert.match(html, /铜钥匙/);
});

test("character appearance renders body, action and wear on separate rows without mutating the ledger", () => {
    const h = harness();
    const memory = h.current().chatMetadata.tiandao_memory;
    Object.assign(memory.stateLedger.characters.旅人, {
        bodyStatus: "左前臂擦伤已包扎", statusAndAction: "正在核对渡口地图", wear: "靛蓝外套（羊毛、双排扣）、灰色长裤：裤脚卷起，沾有泥点",
    });
    const before = structuredClone(memory.stateLedger);
    const html = h.api.buildLedgerHtml(memory);
    const fields = html.split('<div class="sw-ledger-fields">')[1];
    assert.deepEqual([...fields.matchAll(/<div class="tiandao-char-prop" data-status-field="(?:wear|body)"><b>([^<]+)<\/b> (.*?)<\/div>/g)].map(([, label, value]) =>
        [label, label === '当前穿着' ? [...value.matchAll(/class="tiandao-item-text">([^<]+)/g)].map(m => m[1]) : value.replace(/<\/?span>/g, '')]), [
        ['当前穿着', ['靛蓝外套：羊毛、双排扣', '灰色长裤：裤脚卷起，沾有泥点']], ['身体状态', '左前臂擦伤已包扎'],
    ]);
    assert.match(html, /class="sw-cast-place".*城门<\/div>/);
    assert.match(html, /class="sw-cast-action">正在核对渡口地图<\/p>/);
    assert.doesNotMatch(html, /状态行动/);
    assert.deepEqual(memory.stateLedger, before);
});

test("legacy mixed body notes display once and cannot revive an explicitly cleared body status", () => {
    const h = harness();
    const memory = h.current().chatMetadata.tiandao_memory;
    const person = memory.stateLedger.characters.旅人;
    Object.assign(person, {
        statusAndAction: "正在查看地图；左前臂擦伤", wear: "白衬衫；左前臂擦伤",
    });
    const html = h.api.buildLedgerHtml(memory);
    assert.match(html, /<b>身体状态<\/b> <span>左前臂擦伤<\/span>/);
    assert.match(html, /class="sw-cast-action">正在查看地图<\/p>/);
    assert.match(html, /<b>当前穿着<\/b> [\s\S]*?class="tiandao-item-text">白衬衫<\/span>/);
    assert.equal(html.split("左前臂擦伤").length - 1, 1);
    person.bodyStatus = "";
    const cleared = h.api.buildLedgerHtml(memory);
    assert.match(cleared, /<b>身体状态<\/b> <span>未记录<\/span>/);
    assert.match(cleared, /class="sw-cast-action">正在查看地图<\/p>/);
    assert.match(cleared, /<b>当前穿着<\/b> [\s\S]*?class="tiandao-item-text">白衬衫<\/span>/);
    assert.doesNotMatch(cleared, /左前臂擦伤/);
});

test("explicitly cleared appearance fields do not revive prior body, action or wear", () => {
    const h = harness();
    const memory = h.current().chatMetadata.tiandao_memory;
    Object.assign(memory.stateLedger.characters.旅人, {
        bodyStatus: "左臂擦伤", statusAndAction: "正在查看地图", wear: "白衬衫",
    });
    const before = h.api.buildLedgerHtml(memory);
    assert.match(before, /左臂擦伤/);
    assert.match(before, /正在查看地图/);
    assert.match(before, /白衬衫/);
    memory.stateLedger = engine.applyStateChanges(memory.stateLedger, {
        version: 1, baseRound: 0,
        changes: { characters: { 旅人: { bodyStatus: "", statusAndAction: "", wear: "" } } },
    }, 1);
    for (const ledger of [memory.stateLedger, JSON.parse(JSON.stringify(memory.stateLedger))]) {
        memory.stateLedger = ledger;
        const html = h.api.buildLedgerHtml(memory);
        assert.match(html, /<b>身体状态<\/b> <span>未记录<\/span>/);
        assert.match(html, /class="sw-cast-action">无持续行动<\/p>/);
        assert.match(html, /<b>当前穿着<\/b> 未记录<\/div>/);
        assert.doesNotMatch(html, /左臂擦伤|正在查看地图|白衬衫|平静|常规穿戴|日常衣着|健康|赤裸/);
    }
});

test("all three appearance rows escape HTML and quotes", () => {
    const h = harness();
    const memory = h.current().chatMetadata.tiandao_memory;
    Object.assign(memory.stateLedger.characters.旅人, {
        bodyStatus: '<b title="伤情">擦伤 & 包扎</b>',
        statusAndAction: '<script>alert("行动")</script>',
        wear: '<img src=x onerror="bad()">蓝外套 & 长裤',
    });
    const html = h.api.buildLedgerHtml(memory);
    assert.match(html, /<b>身体状态<\/b> <span>&lt;b title=&quot;伤情&quot;&gt;擦伤 &amp; 包扎&lt;\/b&gt;<\/span>/);
    assert.match(html, /class="sw-cast-action">&lt;script&gt;alert\(&quot;行动&quot;\)&lt;\/script&gt;<\/p>/);
    assert.match(html, /class="tiandao-item-text">&lt;img src=x onerror=&quot;bad\(\)&quot;&gt;蓝外套 &amp; 长裤<\/span>/);
    assert.doesNotMatch(html, /<script>|<img src=x|<b title=/);
});

test("clothing and item tracking show carried and placed objects separately", () => {
    const h = harness();
    const person = h.current().chatMetadata.tiandao_memory.stateLedger.characters.旅人;
    person.wear = "深灰色西装";
    person.inventory = ["铜钥匙：随身携带"];
    person.placedItems = ["黄铜提灯：炼金室墙柱铁钩"];
    person.removedItemsLock = ["黑色外套（已脱下搭在椅背）"];
    const html = h.api.buildLedgerHtml(h.current().chatMetadata.tiandao_memory);
    const removedStart = html.indexOf('data-group="removed"');
    const propsStart = html.indexOf('data-group="inventory"');
    const placedStart = html.indexOf('data-group="placed"');
    assert.match(html, /已脱下 \/ 摘下<\/b><span class="tiandao-item-count">1 件/);
    assert.match(html, /data-cast-pane="wear"[\s\S]*?class="tiandao-item-text">深灰色西装<\/span>/);
    assert.match(html.slice(removedStart, propsStart), /黑色外套：已脱下搭在椅背[\s\S]*data-delete-item="removed"/);
    assert.ok(removedStart >= 0 && propsStart > removedStart && placedStart > propsStart);
    assert.match(html.slice(propsStart, placedStart), /随身道具[\s\S]*1 件[\s\S]*铜钥匙：随身携带[\s\S]*data-delete-item="inventory"/);
    assert.doesNotMatch(html.slice(propsStart, placedStart), /黑色外套|黄铜提灯/);
    assert.match(html.slice(placedStart), /放置物品[\s\S]*1 件[\s\S]*黄铜提灯：炼金室墙柱铁钩/);
    assert.match(html.slice(placedStart), /data-delete-item="placed"/);
});

test("placed item names and locations are escaped in the separate tracking group", () => {
    const h = harness();
    const person = h.current().chatMetadata.tiandao_memory.stateLedger.characters.旅人;
    person.placedItems = ['钥匙：<script>alert("位置")</script>'];
    const html = h.api.buildLedgerHtml(h.current().chatMetadata.tiandao_memory);
    assert.match(html, /放置物品/);
    assert.match(html, /钥匙：&lt;script&gt;alert\(&quot;位置&quot;\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>/);
});


test("a revealed name is displayed while card actions keep their stable storage key", () => {
 const h=harness();const memory=h.current().chatMetadata.tiandao_memory;
 memory.stateLedger.characters={戴面具的引路人:{canonicalName:'沈舟',aliases:[],inventory:['铜钥匙']}};
 const html=h.api.buildLedgerHtml(memory);
 assert.match(html,/<span class="tiandao-char-name">沈舟<\/span>/);
 assert.match(html,/data-char-name="戴面具的引路人"/);
 assert.match(html,/data-char-toggle="戴面具的引路人"/);
 assert.match(html,/别名\/称号: 戴面具的引路人/);
});

test('做饭约定在总览只占一项，人物页按自己的视角展示，同名换人和私下更改只点亮收到消息的人', () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory;
    const item = { ownerId: 'A', kind: 'promise', promiseType: 'unilateral', text: '五点回来做饭',
        counterpartyIds: ['B'], participantIds: ['B','D'], awareIds: ['C'], time: '五点' };
    memory.stateLedger.characters = { A: {}, B: { canonicalName: '林辰' }, C: {}, D: { canonicalName: '林辰' } };
    function advance(roundNumber, patch) {
        const ledger = engine.applyStateChanges(memory.stateLedger, { version: 1, baseRound: roundNumber - 1,
            changes: { todosAdd: [{ id: 'meal', ...patch }] } }, roundNumber);
        engine.recordStateLedger(memory, { roundNumber, endMessageId: roundNumber * 2 - 1 }, ledger);
        const [overview, people] = h.api.buildLedgerHtml(memory).split('<section class="sw-ledger-characters"');
        const card = id => people.split('data-ledger-card="' + id + '"')[1].split('data-ledger-card=')[0];
        return { overview, card, changed: [...people.matchAll(/data-ledger-person="([^"]+)"[^>]*data-changed="true"/g)].map(m => m[1]) };
    }
    const first = advance(1, item);
    assert.equal((first.overview.match(/data-ledger-task="meal"/g) || []).length, 1);
    assert.match(first.overview, /A 答应 林辰（B） · 参与：林辰（D）/);
    assert.match(first.card('A'), /我答应 B/);
    assert.match(first.card('B'), /A 答应我/);
    assert.match(first.card('D'), /我参与的/);
    assert.doesNotMatch(first.card('C'), /做饭|data-plan-summary/);
    const revised = advance(2, { counterpartyIds: ['D'], planAwareIds: ['A'] });
    assert.deepEqual(revised.changed, ['A']);
    assert.match(revised.overview, /约定对象：林辰（B） → 林辰（D）/);
    assert.match(revised.card('A'), /我答应 D/);
    assert.match(revised.card('B'), /A 答应我[\s\S]*此视角只读/);
    assert.doesNotMatch(revised.card('B'), /A 答应 D|data-todo-id="meal"/);
    assert.deepEqual(advance(3, { planAwareIds: ['D'] }).changed, ['D']);
    const mutual = advance(4, { promiseType: 'mutual', planAwareIds: ['D'] });
    assert.deepEqual(mutual.changed, ['D']);
    assert.match(mutual.overview, /约定类型：一方答应 → 互相答应/);
    assert.doesNotMatch(mutual.card('A'), /互相答应/);
    assert.match(mutual.card('D'), /彼此答应的/);
});

test('人物名录按各自所见提示私下改期、取消和补通知，重复通知不再点亮', () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory;
    memory.stateLedger.characters.守卫 = { location: '城门', importance: 'supporting', importanceReason: '长期同行，负责护送旅人' };
    function advance(roundNumber, patch) {
        const ledger = engine.applyStateChanges(memory.stateLedger, { version: 1, baseRound: roundNumber - 1,
            changes: { todosAdd: [{ id: 'meet', ...patch }] } }, roundNumber);
        engine.recordStateLedger(memory, { roundNumber, endMessageId: roundNumber * 2 - 1 }, ledger);
        const html = h.api.buildLedgerHtml(memory, undefined, { view: 'characters' });
        return [...html.matchAll(/data-ledger-person="([^"]+)"[^>]*data-changed="true"/g)].map(match => match[1]);
    }
    advance(1, { text: '会合', time: '周三', ownerId: '守卫', participantIds: ['旅人'] });
    assert.deepEqual(advance(2, { time: '周四', planAwareIds: ['守卫'] }), ['守卫']);
    assert.deepEqual(advance(3, { planAwareIds: ['旅人'] }), ['旅人']);
    assert.deepEqual(advance(4, { planAwareIds: ['旅人'] }), []);
    assert.deepEqual(advance(5, { status: 'cancelled', statusAwareIds: ['守卫'] }), ['守卫']);
    assert.deepEqual(advance(6, { status: 'cancelled', statusAwareIds: ['旅人'] }), ['旅人']);
});

test('从未收到改期通知的角色卡勾选旧安排，保留当前安排和知情范围', async () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory;
    const item = { id: 'rescheduled', text: '桥头会合', time: '周五', ownerId: '守卫', participantIds: ['旅人'],
        viewerPlans: { 旅人: { text: '码头会合', time: '周三' } }, completed: false, completedRound: 0, completedBy: '' };
    memory.stateLedger.todosAndPromises = [structuredClone(item)];
    await h.api.updateTodoCompletion(item.id, true, '旅人');
    assert.deepEqual(memory.stateLedger.todosAndPromises, [item]);
    await h.api.updateTodoCompletion(item.id, true, '守卫');
    assert.equal(memory.stateLedger.todosAndPromises[0].completed, true);
});

test('尚未收到取消消息的人勾选共享事项不会改写结果或知情范围', async () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory;
    const item = { id: 'cancelled', text: '共同巡城', ownerId: '守卫', participantIds: ['旅人'],
        status: 'cancelled', statusAwareIds: ['守卫'], completed: false, completedRound: 0, completedBy: '' };
    memory.stateLedger.todosAndPromises = [structuredClone(item)];
    await h.api.updateTodoCompletion(item.id, true, '旅人');
    assert.deepEqual(memory.stateLedger.todosAndPromises, [item]);
    const cards = h.api.buildLedgerHtml(memory, undefined, { view: 'characters' });
    const viewer = cards.split('data-ledger-card="旅人"')[1].split('data-ledger-card=')[0];
    assert.match(viewer, /data-plan-summary="cancelled"[\s\S]*?共同巡城[\s\S]*?此视角只读/);
    assert.match(viewer, /data-plan-row="cancelled"[\s\S]*?此视角只读/);
    assert.doesNotMatch(viewer, /data-todo-id="cancelled"|data-archive-action="(?:edit|delete)"/);
});

test("manual todo completion uses the state round when narrative summaries lag behind", async () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory;
    memory.stateSync = { version: 1, base: { endMessageId: 19, round: 10, ledger: structuredClone(memory.stateLedger) }, entries: [], lastError: null };
    memory.stateLedger.todosAndPromises = [{ id: 'live-promise', text: '归还铜钥匙', ownerId: '旅人', due: '次日午前', completed: false }];
    const preview = () => h.api.buildLedgerHtml(memory, undefined, { view: 'characters' })
        .match(/<aside class="sw-cast-side"[^>]*>[\s\S]*?<\/aside>/)?.[0] ?? '';
    await h.api.updateTodoCompletion('live-promise', true);
    assert.equal(memory.stateLedger.todosAndPromises[0].completedRound, 10);
    assert.match(preview(), /0 未完成[\s\S]*data-todo-id="live-promise" checked[\s\S]*归还铜钥匙[\s\S]*次日午前/);
    await h.api.updateTodoCompletion('live-promise', false);
    assert.match(preview(), /1 未完成[\s\S]*data-todo-id="live-promise"(?! checked)[\s\S]*归还铜钥匙[\s\S]*次日午前/);
    await h.api.updateTodoCompletion('live-promise', true);
    const same = engine.applyStateChanges(memory.stateLedger, { version: 1, baseRound: 10, changes: {} }, 10);
    assert.equal(same.todosAndPromises[0].completed, true);
    const next = engine.applyStateChanges(same, { version: 1, baseRound: 10, changes: {} }, 11);
    assert.deepEqual(next.todosAndPromises, same.todosAndPromises);

    memory.stateLedger.todosAndPromises.push(
        { id: 'story', ownerId: '守卫', participantIds: ['旅人'], text: '共同巡城', completed: true, completedRound: 10, completedBy: 'model' },
        { id: 'cancel', ownerId: '旅人', text: '取消', status: 'cancelled' },
        { id: 'missed', ownerId: '旅人', text: '失约', status: 'missed' },
        { id: 'aware', ownerId: '守卫', text: '仅知情', awareIds: ['旅人'] },
        ...['a', 'b', 'c', 'd'].map(id => ({ id, text: id, ownerId: '旅人' })),
    );
    const ids = () => [...preview().matchAll(/data-todo-id="([^"]+)"/g)].map(m => m[1]);
    assert.match(preview(), /4 未完成[\s\S]*data-todo-id="story" checked/);
    assert.deepEqual(ids(), ['live-promise', 'story', 'a', 'b', 'c', 'd']);
    memory.stateSync.base.round = 11;
    assert.deepEqual(ids(), ['a', 'b', 'c', 'd']);
});


for (const change of ['none', 'reply', 'ledger', 'owner']) {
    test('unsaved narrative draft survives metadata reload only for the same source and baseline: ' + change, async t => {
        const h = harness(), calls = mockSummary(t, h), original = h.current();
        const persisted = structuredClone(original.chatMetadata);
        original.saveMetadata = async () => { throw Error('offline'); };
        await h.api.processSingleAiTurn(1);
        assert.ok(h.api.getPendingSummarySave()); assert.equal(calls(), 1);
        h.switchTo(makeContext('elsewhere'));
        h.api.invalidateActiveSummaryWork('switch');
        const reopened = { ...original, chat: structuredClone(original.chat), chatMetadata: persisted, saveMetadata: async () => {} };
        if (change === 'reply') reopened.chat[1].mes = '修改后的最终回复';
        if (change === 'ledger') reopened.chatMetadata.tiandao_memory.stateLedger.time = '手动修订的时间';
        if (change === 'owner') reopened.characterId = 1;
        h.switchTo(reopened);
        const pending = h.api.getPendingSummarySave();
        if (change === 'none') {
            assert.ok(pending);
            assert.equal(await h.api.retryPendingSummarySave(), true);
            assert.equal(reopened.chatMetadata.tiandao_memory.archivePool.length, 1);
            assert.equal(calls(), 1);
        } else {
            assert.equal(pending, null);
            assert.equal(reopened.chatMetadata.tiandao_memory.archivePool.length, 0);
        }
    });
}

test('a narrative draft survives a failed save after the host reuses the chat array for another chat', async t => {
    const h = harness(), calls = mockSummary(t, h), original = h.current();
    const savedChat = structuredClone(original.chat), savedMetadata = structuredClone(original.chatMetadata);
    let startSave, rejectSave;
    const started = new Promise(resolve => { startSave = resolve; });
    original.saveMetadata = () => new Promise((_resolve, reject) => { rejectSave = reject; startSave(); });
    const work = h.api.processSingleAiTurn(1); await started;
    const next = makeContext(original.chatId); next.characterId = 1;
    original.chat.splice(0, original.chat.length, ...next.chat); next.chat = original.chat;
    h.switchTo(next); h.api.invalidateActiveSummaryWork('switch');
    rejectSave(Error('offline')); await work;
    assert.equal(original.chatMetadata.tiandao_memory.archivePool.length, 0);
    assert.equal(h.api.getPendingSummarySave(), null);
    original.chat.splice(0, original.chat.length, ...savedChat);
    h.switchTo({ ...original, chatMetadata: savedMetadata, saveMetadata: async () => {} });
    assert.ok(h.api.getPendingSummarySave());
    assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(calls(), 1);
    assert.equal(h.current().chatMetadata.tiandao_memory.archivePool.length, 1);
});

for (const includeNativeHidden of [false, true]) {
    test('automatic summary obeys player visibility and retains every visible consecutive input: ' + includeNativeHidden, async t => {
        const h = harness(), prompts = [];
        const ctx = h.current();
        Object.assign(ctx.extensionSettings['tiandao-memory-engine'], { apiUrl: 'https://example.invalid/v1', apiKey: 'key', model: 'mock', includeNativeHidden });
        ctx.chat = [
            { is_user: true, mes: '早先的玩家事实' },
            { is_user: true, is_system: true, mes: '隐藏的玩家事实' },
            { is_user: true, mes: '后续的玩家事实' },
            { is_user: false, mes: '角色的最终答复' },
        ];
        t.mock.method(globalThis, 'fetch', async (_url, options) => {
            prompts.push(JSON.parse(options.body));
            return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ l0_summary: '守卫收到铜钥匙。', keywords: [], stateLedger: {} }) } }] }), { headers: { 'Content-Type': 'application/json' } });
        });
        assert.equal(await h.api.processSingleAiTurn(3), true);
        const text = prompts[0].messages.map(message => message.content).join('\n');
        assert.match(text, /早先的玩家事实/); assert.match(text, /后续的玩家事实/);
        assert.equal(text.includes('隐藏的玩家事实'), includeNativeHidden);
    });
}


test('history scan retains a failed batch across metadata reload and retries saving without another API call', async t => {
    const h = harness(), calls = mockSummary(t, h), ctx = h.current();
    const persisted = structuredClone(ctx.chatMetadata);
    ctx.saveMetadata = async () => { throw Error('disk full'); };
    await h.api.scanChatHistory({ innerHTML: '' });
    assert.equal(calls(), 1); assert.ok(h.api.getPendingSummarySave());
    assert.equal(ctx.chatMetadata.tiandao_memory.archivePool.length, 0);
    assert.equal(ctx.chatMetadata.tiandao_memory.lastProcessedMessageId, -1);
    h.switchTo(makeContext('elsewhere')); h.api.invalidateActiveSummaryWork('switch');
    const reopened = { ...ctx, chat: structuredClone(ctx.chat), chatMetadata: persisted, saveMetadata: async () => {} };
    h.switchTo(reopened);
    assert.ok(h.api.getPendingSummarySave());
    await h.api.scanChatHistory({ innerHTML: '' });
    assert.equal(calls(), 1); assert.equal(h.api.getPendingSummarySave(), null);
    assert.equal(reopened.chatMetadata.tiandao_memory.archivePool.length, 1);
    assert.equal(reopened.chatMetadata.tiandao_memory.lastProcessedMessageId, 1);
});

test('a preview failure after a successful history save does not roll back or regenerate its archive', async t => {
    const h = harness(), calls = mockSummary(t, h), ctx = h.current();
    let saves = 0; ctx.saveMetadata = async () => { saves++; };
    ctx.setExtensionPrompt = () => { throw Error('preview unavailable'); };
    await h.api.scanChatHistory({ innerHTML: '' });
    assert.equal(saves, 1); assert.equal(calls(), 1);
    assert.equal(h.api.getPendingSummarySave(), null);
    assert.equal(ctx.chatMetadata.tiandao_memory.archivePool.length, 1);
});

test('a failed history save after a chat switch keeps the old draft away from the new owner', async t => {
    const h = harness(), calls = mockSummary(t, h), original = h.current();
    const savedChat = structuredClone(original.chat), savedMetadata = structuredClone(original.chatMetadata);
    let startSave, rejectSave;
    const started = new Promise(resolve => { startSave = resolve; });
    original.saveMetadata = () => new Promise((_resolve, reject) => { rejectSave = reject; startSave(); });
    const work = h.api.scanChatHistory({ innerHTML: '' }); await started;
    const next = makeContext(original.chatId); next.characterId = 1;
    next.chat[1].mes = '另一个人物的回复';
    original.chat.splice(0, original.chat.length, ...next.chat); next.chat = original.chat;
    let nextSaves = 0; next.saveMetadata = async () => { nextSaves++; };
    h.switchTo(next); h.api.invalidateActiveSummaryWork('switch');
    rejectSave(Error('offline')); await work;
    assert.equal(original.chatMetadata.tiandao_memory.archivePool.length, 0);
    assert.equal(next.chatMetadata.tiandao_memory.archivePool.length, 0);
    assert.equal(nextSaves, 0); assert.equal(h.api.getPendingSummarySave(), null);
    original.chat.splice(0, original.chat.length, ...savedChat);
    h.switchTo({ ...original, chatMetadata: savedMetadata, saveMetadata: async () => {} });
    assert.ok(h.api.getPendingSummarySave());
    assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(calls(), 1);
});


test('a native edit during a failed draft save cannot resurrect invalidated narrative archives', async t => {
    const h = harness(), calls = mockSummary(t, h), ctx = h.current();
    const memory = ctx.chatMetadata.tiandao_memory;
    await h.api.processSingleAiTurn(1);
    ctx.chat.push({ is_user: true, mes: '第二轮玩家' }, { is_user: false, mes: '第二轮回复' });
    ctx.saveMetadata = async () => { throw Error('offline'); };
    await h.api.processSingleAiTurn(3);
    assert.equal(memory.archivePool.length, 1); assert.ok(h.api.getPendingSummarySave());
    let startSave, rejectSave;
    const started = new Promise(resolve => { startSave = resolve; });
    ctx.saveMetadata = () => new Promise((_resolve, reject) => { rejectSave = reject; startSave(); });
    const retry = h.api.retryPendingSummarySave(); await started;
    ctx.chat[0].mes = '第一轮已改写'; h.api.invalidateActiveSummaryWork('edited');
    engine.rollbackMemoryFromMessageIndex(memory, 0);
    rejectSave(Error('offline')); await retry;
    assert.equal(memory.archivePool.length, 0); assert.equal(memory.lastProcessedMessageId, -1);
    assert.equal(h.api.getPendingSummarySave(), null); assert.equal(calls(), 2);
});


test('retrying an old scan save cannot begin scanning a different chat selected during the save', async t => {
    const h = harness(), calls = mockSummary(t, h), original = h.current();
    original.saveMetadata = async () => { throw Error('offline'); };
    await h.api.scanChatHistory({ innerHTML: '' });
    assert.ok(h.api.getPendingSummarySave()); assert.equal(calls(), 1);
    const next = makeContext('new-chat');
    next.extensionSettings = original.extensionSettings;
    original.saveMetadata = async () => { h.switchTo(next); h.api.invalidateActiveSummaryWork('switch'); };
    await h.api.scanChatHistory({ innerHTML: '' });
    assert.equal(calls(), 1); assert.equal(next.chatMetadata.tiandao_memory.archivePool.length, 0);
});


test('automatic archive retries cannot move on to another chat selected during the save', async t => {
    const h = harness(), calls = mockSummary(t, h), original = h.current();
    original.saveMetadata = async () => { throw Error('offline'); };
    await h.api.processSingleAiTurn(1);
    const next = makeContext('new-chat'); next.extensionSettings = original.extensionSettings;
    original.saveMetadata = async () => { h.switchTo(next); h.api.invalidateActiveSummaryWork('switch'); };
    assert.equal(await h.api.processSingleAiTurn(1), false);
    assert.equal(calls(), 1); assert.equal(next.chatMetadata.tiandao_memory.archivePool.length, 0);
});

function storyGapFixture(h, count = 5) {
    const ctx = h.current(), memory = ctx.chatMetadata.tiandao_memory;
    Object.assign(ctx.extensionSettings['tiandao-memory-engine'], { l0RoundsPerSummary: 1, summaryRetryCount: 0 });
    ctx.chat = [];
    memory.archivePool = [];
    for (let round = 1; round <= count; round++) {
        ctx.chat.push({ is_user: true, mes: '问题' + round }, { is_user: false, mes: '回复' + round });
        if (round !== 2) memory.archivePool.push({ id: 'old-' + round, level: 0, roundRange: String(round),
            startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, text: '原剧情' + round });
    }
    memory.levels[0] = memory.archivePool.slice();
    memory.stateLedger.time = '最新状态';
    memory.stateSync = { version: 1, base: { endMessageId: count * 2 - 1, round: count, ledger: structuredClone(memory.stateLedger) }, entries: [], lastError: null };
    engine.normalizeMemoryData(memory);
    const missing = engine.collectMissingAiTurns(ctx.chat, memory);
    return { ctx, memory, missing };
}

function cleanupFixture(count = 1) {
    const h = harness(), { ctx, memory } = hierarchyRetryFixture(h, count);
    const note = { from: '阿岚', to: '沈舟', fromKey: '阿岚', toKey: '沈舟', kind: 'debt', topic: '铜印', status: 'active', visibility: 'public', knownBy: [], evidence: '阿岚向沈舟借了铜印。' };
    ctx.chat[1].mes = note.evidence;
    memory.archivePool[0].relationNotes = [note, { ...note }];
    const ui = {};
    for (const key of ['open', 'panel', 'summary', 'review', 'results', 'apply', 'close', 'from', 'to', 'prev', 'next', 'all']) {
        const node = { setAttribute() {}, addEventListener(type, callback) { this[type] = callback; },
            querySelectorAll() { return [{ dataset: { cleanupScope: 'relations' } }]; } };
        h.nodes.set('tiandao_cleanup_' + key, node);
        ui[key] = node;
    }
    h.api.bindCleanupPanel();
    return { h, ui, ctx, memory };
}

test('cleanup pages default to ten archives and only request the confirmed custom rounds', async t => {
    const { h, ui } = cleanupFixture(24);
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        calls.push(JSON.parse(options.body).messages.at(-1).content);
        return mergeJsonResponse('{}');
    });
    const range = () => [Number(ui.from.value), Number(ui.to.value), h.api.cleanup().plan.batches.length];
    ui.open.click();
    assert.deepEqual(range(), [15, 24, 10]);
    assert.equal(ui.next.disabled, true);
    assert.equal(h.api.cleanup().selected.size, 0);
    ui.prev.click();
    assert.deepEqual(range(), [5, 14, 10]);
    ui.prev.click();
    assert.deepEqual(range(), [1, 4, 4]);
    assert.equal(ui.prev.disabled, true);
    assert.equal(h.api.cleanup().selected.size, 1);
    ui.next.click();
    assert.deepEqual(range(), [5, 14, 10]);
    ui.all.click();
    assert.deepEqual(range(), [1, 24, 24]);
    ui.from.value = 25;
    ui.panel.input({ target: ui.from });
    assert.equal(ui.apply.disabled, true);
    await ui.review.click();
    ui.panel.change({ target: ui.from });
    assert.match(ui.summary.textContent, /起止轮次/);
    assert.equal(ui.review.disabled, true);
    ui.from.value = 7;
    ui.to.value = 8;
    ui.panel.focusout({ target: ui.to });
    assert.deepEqual(range(), [7, 8, 2]);
    assert.equal(calls.length, 0);
    await ui.review.click();
    assert.equal(calls.length, 2, h.messages.join('\n'));
    assert.match(calls[0], /剧情7/);
    assert.match(calls[1], /剧情8/);
    assert.doesNotMatch(calls.join(''), /剧情6|剧情9|阿岚向沈舟/);
    const reviewed = h.api.cleanup();
    h.setConfirm(() => false);
    ui.to.value = 10;
    ui.panel.change({ target: ui.to });
    assert.deepEqual(range(), [7, 8, 2]);
    ui.prev.click();
    assert.equal(h.api.cleanup(), reviewed);
    assert.equal(calls.length, 2);
    h.setConfirm(() => true);
    ui.next.click();
    assert.deepEqual(range(), [9, 18, 10]);
    assert.equal(h.api.cleanup().plan.calls, undefined);
    assert.equal(calls.length, 2);
});

test('cleanup preview stays local and a failed save retries the chosen draft with one recovery point', async t => {
    const { h, ui, ctx, memory } = cleanupFixture();
    let saves = 0, calls = 0;
    t.mock.method(globalThis, 'fetch', async () => { calls++; throw Error('unexpected network request'); });
    ctx.saveMetadata = async () => { if (++saves === 1) throw Error('offline'); };
    const before = JSON.stringify(memory);
    ui.open.click();
    assert.match(ui.results.innerHTML, /阿岚 → 沈舟/);
    assert.equal(h.api.cleanup().selected.size, 1);
    ui.close.click();
    assert.equal(saves, 0);
    assert.equal(JSON.stringify(memory), before);
    ui.open.click();
    await ui.apply.click();
    assert.equal(JSON.stringify(ctx.chatMetadata.tiandao_memory), before);
    assert.equal(ctx.chatMetadata.suwei_memory_recovery_v1, undefined);
    assert.equal(h.api.getPendingSummarySave()?.kind, 'cleanup');
    assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(ctx.chatMetadata.tiandao_memory.archivePool[0].relationNotes.length, 1);
    assert.equal(ctx.chatMetadata.suwei_memory_recovery_v1.length, 1);
    assert.equal(saves, 2);
    assert.equal(calls, 0);
    assert.equal(ui.open.disabled, false);
});

for (const outcome of ['success', 'edit', 'switch', 'stop', 'invalid']) {
    test('cleanup request holds no live edits through ' + outcome, async t => {
        const { h, ui, ctx, memory } = cleanupFixture();
        const before = JSON.stringify(memory);
        let saves = 0, calls = 0;
        ctx.saveMetadata = async () => { saves++; };
        t.mock.method(globalThis, 'fetch', async (_url, options) => {
            calls++;
            const body = JSON.parse(options.body);
            assert.doesNotMatch(JSON.stringify(body), /l0_summary|第1轮事实/);
            if (outcome === 'stop') h.api.requestSummaryTaskStop();
            if (outcome === 'switch') h.switchTo(makeContext('other'));
            if (outcome === 'edit') ctx.chat[1].mes += '改动';
            return mergeJsonResponse(outcome === 'invalid' ? '{"l0_summary":"覆盖"}' : '{"archive":{"relationNotes":[]}}');
        });
        ui.open.click();
        await ui.review.click();
        assert.equal(calls, 1);
        assert.equal(saves, 0);
        assert.equal(JSON.stringify(memory), before);
        assert.equal(ctx.chatMetadata.suwei_memory_recovery_v1, undefined);
        assert.equal(h.api.memoryOperationBusy(), false);
        if (outcome === 'success') {
            assert.equal(h.api.cleanup().plan.calls, 1, h.messages.join('\n'));
            await ui.apply.click();
            assert.equal(saves, 1);
            assert.equal(ctx.chatMetadata.tiandao_memory.archivePool[0].relationNotes.length, 1);
            assert.equal(ctx.chatMetadata.tiandao_memory.archivePool[0].text, '第1轮事实');
        } else {
            assert.equal(h.api.cleanup()?.plan.calls, undefined);
            if (outcome === 'edit' || outcome === 'switch') await ui.apply.click();
            assert.equal(saves, 0);
        }
    });
}

function hierarchyTransactionFixture(h, count = 10) {
    const fixture = hierarchyRetryFixture(h, count);
    fixture.memory.levels[0] = fixture.memory.archivePool.slice(2);
    fixture.memory.levels[1] = [{ id: 'old-l1', level: 1, roundRange: '1-2', text: '原高层事实。' }];
    engine.normalizeMemoryData(fixture.memory);
    h.nodes.set('tiandao_story_page_timeline', { querySelector: () => ({ value: '编辑后的高层事实。' }) });
    for (let index = 0; index < 3; index++) assert.equal(h.api.checkpointBeforeChange('原恢复点' + index).stage(), true);
    return fixture;
}

for (const level of [1, 2, 3]) {
    test('single-entry resummary of L' + level + ' uses only its archived summaries in one request', async t => {
        const h = harness(), { ctx, memory } = hierarchyRetryFixture(h, 12);
        // Merging removes the consumed intermediate levels. The original L0s remain in the archive.
        memory.levels[0] = memory.archivePool.slice(8);
        memory.levels[level] = [
            { id: 'sibling', level, roundRange: '1-4', text: '保留前段。' },
            { id: 'target', level, roundRange: '5-8', text: '待更新阶段。' },
        ];
        engine.normalizeMemoryData(memory);
        const before = structuredClone(memory);
        const requests = mockStoryOrganization(t);
        const button = { disabled: false };
        await h.api.resummarizeStoryEntry(level, 1, button);

        assert.deepEqual(requests.map(request => request.kind), ['merge'], h.messages.join('\n'));
        const messages = requests[0].body.messages;
        assert.match(messages[0].content, new RegExp('L' + level));
        const input = messages.at(-1).content;
        assert.deepEqual(Array.from(input.matchAll(/第(\d+)轮事实/g), match => Number(match[1])), [5, 6, 7, 8]);
        assert.doesNotMatch(input, /剧情\d|问题\d/);
        const saved = structuredClone(ctx.chatMetadata.tiandao_memory);
        assert.equal(saved.levels[level][1].text, '春日，守卫收到铜钥匙并答应保管。');
        assert.equal(saved.levels[level][1].roundRange, '5-8');
        const expected = structuredClone(before);
        expected.levels[level][1] = saved.levels[level][1];
        assert.deepEqual(saved, expected, 'only the selected higher-level entry may change');
        assert.deepEqual(structuredClone(ctx.chatMetadata.suwei_memory_recovery_v1.at(-1).memory), before);
        assert.equal(button.disabled, false);
        assert.equal(h.api.memoryOperationBusy(), false);
    });
}

test('single-entry resummary of L2 uses available L1 entries without consuming them', async t => {
    const h = harness(), { memory } = hierarchyRetryFixture(h);
    memory.levels[0] = memory.archivePool.slice(4);
    memory.levels[1] = [
        { level: 1, roundRange: '1-2', text: '先取铜钥匙。' },
        { level: 1, roundRange: '3-4', text: '再存入柜中。' },
    ];
    memory.levels[2] = [{ level: 2, roundRange: '1-4', text: '原阶段记录。' }];
    engine.normalizeMemoryData(memory);
    const before = structuredClone(memory);
    const requests = mockStoryOrganization(t);
    await h.api.resummarizeStoryEntry(2, 0);

    assert.deepEqual(requests.map(request => request.kind), ['merge']);
    const input = requests[0].body.messages.at(-1).content;
    assert.match(input, /先取铜钥匙[\s\S]*再存入柜中/);
    assert.doesNotMatch(input, /第\d+轮事实/);
    assert.deepEqual(structuredClone(memory.levels[1]), before.levels[1]);
    assert.deepEqual(structuredClone(memory.archivePool), before.archivePool);
    assert.equal(memory.levels[2][0].text, '春日，守卫收到铜钥匙并答应保管。');
});

test('single-entry resummary of a grouped L0 keeps its boundaries, pin and other levels', async t => {
    const h = harness(), { ctx, memory, settings } = hierarchyTransactionFixture(h);
    Object.assign(settings, { longTermMemory: true, narrativeMemory: true, stateUpdateMode: 'with_summary' });
    const grouped = { ...memory.archivePool[3], roundRange: '4-5', endMessageId: 9, pinned: true };
    memory.archivePool.splice(3, 2, grouped);
    memory.levels[0] = memory.archivePool.slice(2);
    engine.normalizeMemoryData(memory);
    const before = structuredClone(memory);
    const requests = mockStoryOrganization(t);
    await h.api.resummarizeStoryEntry(0, 1);

    assert.deepEqual(requests.map(request => request.kind), ['summary'], h.messages.join('\n'));
    assert.doesNotMatch(requests[0].body.messages[0].content, /factChanges|characterEvents|narrativeNotes/);
    const input = requests[0].body.messages.at(-1).content;
    assert.match(input, /剧情4[\s\S]*剧情5/);
    assert.doesNotMatch(input, /剧情[36]/);
    const saved = structuredClone(ctx.chatMetadata.tiandao_memory);
    const updated = saved.archivePool[3];
    assert.equal(updated.text, '守卫补记收到铜钥匙。');
    assert.equal(updated.roundRange, '4-5');
    assert.equal(updated.pinned, true);
    assert.equal(updated.id, grouped.id);
    assert.deepEqual(saved.levels[0][1], updated);
    before.archivePool[3] = updated;
    before.levels[0][1] = updated;
    assert.deepEqual(saved, before);
});

test('single-entry resummary of an archived L0 leaves its covering L1 and active L0s intact', async t => {
    const h = harness(), { memory } = hierarchyTransactionFixture(h);
    h.api.setScope('all');
    const html = h.api.buildTimelineHtml(memory);
    const action = html.match(/<button [^>]*data-story-action="resummarize"[^>]*data-story-id="l0-2"[^>]*>/)?.[0];
    assert.ok(action && !action.includes('hidden'));
    const dataset = { archiveIndex: action.match(/data-archive-index="(\d+)"/)[1], storyId: 'l0-2' };
    const before = structuredClone(memory);
    const requests = mockStoryOrganization(t);
    await h.api.resummarizeStoryEntry(0, -1, { dataset });

    assert.deepEqual(requests.map(request => request.kind), ['summary'], h.messages.join('\n'));
    assert.match(requests[0].body.messages.at(-1).content, /剧情2/);
    assert.equal(memory.archivePool[1].text, '守卫补记收到铜钥匙。');
    assert.deepEqual(structuredClone(memory.levels), before.levels);
    before.archivePool[1] = structuredClone(memory.archivePool[1]);
    assert.deepEqual(structuredClone(memory.archivePool), before.archivePool);
});

test('single-entry resummary links separate legacy L0 copies without an ID by their original boundaries', async t => {
    const h = harness(), { memory } = hierarchyTransactionFixture(h);
    delete memory.archivePool[3].id;
    memory.levels[0] = structuredClone(memory.archivePool.slice(2));
    h.api.setScope('all');
    const html = h.api.buildTimelineHtml(memory);
    assert.match(html, /data-story-action="resummarize" data-lvl="0" data-idx="1" data-archive-index="3"/);
    const requests = mockStoryOrganization(t);
    await h.api.resummarizeStoryEntry(0, 1);
    assert.equal(requests.length, 1);
    assert.equal(memory.archivePool[3].text, '守卫补记收到铜钥匙。');
    assert.equal(memory.levels[0][1].text, memory.archivePool[3].text);
    assert.equal(memory.archivePool[2].text, '第3轮事实');
});

test('single-entry resummary rejects mismatched L0 message boundaries before calling the API', async t => {
    const h = harness(), { ctx, memory } = hierarchyTransactionFixture(h);
    memory.archivePool[2].startMessageId++;
    const before = structuredClone(ctx.chatMetadata);
    const requests = mockStoryOrganization(t);
    await h.api.resummarizeStoryEntry(0, 0);
    assert.equal(requests.length, 0);
    assert.deepEqual(structuredClone(ctx.chatMetadata), before);
});

test('single-entry resummary skips an intermediate summary with mismatched source IDs', async t => {
    const h = harness(), { memory } = hierarchyTransactionFixture(h);
    const range = '1-2';
    Object.assign(memory.levels[1][0], buildSourceProvenance(memory.archivePool, range), { sourceIds: ['old'] });
    memory.levels[2] = [{ level: 2, roundRange: range, text: '旧阶段' }];
    engine.normalizeMemoryData(memory);
    const before = structuredClone(memory.levels[1]);
    const requests = mockStoryOrganization(t);
    await h.api.resummarizeStoryEntry(2, 0);
    assert.deepEqual(requests.map(request => request.kind), ['merge']);
    const input = requests[0].body.messages.at(-1).content;
    assert.match(input, /第1轮事实[\s\S]*第2轮事实/);
    assert.doesNotMatch(input, /原高层事实/);
    assert.deepEqual(structuredClone(memory.levels[1]), before);
    assert.deepEqual(Array.from(memory.levels[2][0].sourceIds), ['l0-1', 'l0-2']);
});

for (const outcome of ['cancel', 'chat switch', 'source edit']) {
    test('single-entry resummary discards a late response after ' + outcome, async t => {
        const h = harness(), { ctx } = hierarchyTransactionFixture(h);
        const before = structuredClone(ctx.chatMetadata);
        let calls = 0, saves = 0;
        ctx.saveMetadata = async () => { saves++; };
        t.mock.method(globalThis, 'fetch', async () => {
            calls++;
            if (outcome === 'cancel') h.api.requestSummaryTaskStop();
            if (outcome === 'chat switch') h.switchTo(makeContext('next'));
            if (outcome === 'source edit') ctx.chat[1].mes = '原文已更改';
            return mergeJsonResponse('迟到的结果。');
        });
        const button = { disabled: false };
        await h.api.resummarizeStoryEntry(1, 0, button);
        assert.equal(calls, 1);
        assert.equal(saves, 0);
        assert.deepEqual(structuredClone(ctx.chatMetadata), before);
        if (outcome === 'chat switch') assert.equal(h.current().chatMetadata.tiandao_memory.archivePool.length, 0);
        assert.equal(button.disabled, false);
        assert.equal(h.api.memoryOperationBusy(), false);
    });
}

test('single-entry resummary with a gap in the archived source leaves the original untouched without a request', async t => {
    const h = harness(), { ctx, memory } = hierarchyTransactionFixture(h);
    memory.archivePool = memory.archivePool.filter(item => item.roundRange !== '2');
    engine.normalizeMemoryData(memory);
    const before = structuredClone(ctx.chatMetadata);
    const requests = mockStoryOrganization(t);
    let saves = 0;
    ctx.saveMetadata = async () => { saves++; };
    await h.api.resummarizeStoryEntry(1, 0);

    assert.equal(requests.length, 0, 'a missing source must not trigger L0 regeneration from chat');
    assert.equal(saves, 0);
    assert.deepEqual(structuredClone(ctx.chatMetadata), before);
    assert.equal(h.api.getPendingSummarySave(), null);
    assert.equal(h.api.memoryOperationBusy(), false);
});

test('single-entry resummary retries an unconfirmed save without regenerating any summaries', async t => {
    const h = harness(), { ctx, memory } = hierarchyTransactionFixture(h);
    const before = structuredClone(ctx.chatMetadata);
    const requests = mockStoryOrganization(t);
    let saves = 0;
    ctx.saveMetadata = async () => { saves++; throw Error('disk full'); };
    await h.api.resummarizeStoryEntry(1, 0);

    assert.equal(saves, 1);
    assert.ok(h.api.getPendingSummarySave(), h.messages.join('\n'));
    assert.deepEqual(structuredClone(memory.levels), before.tiandao_memory.levels);
    assert.deepEqual(structuredClone(ctx.chatMetadata.suwei_memory_recovery_v1), before.suwei_memory_recovery_v1);
    ctx.saveMetadata = async () => { saves++; };
    assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(saves, 2);
    assert.deepEqual(requests.map(request => request.kind), ['merge']);
    assert.equal(memory.levels[1][0].text, '春日，守卫收到铜钥匙并答应保管。');
    assert.deepEqual(structuredClone(memory.archivePool), before.tiandao_memory.archivePool);
    assert.equal(h.api.getPendingSummarySave(), null);
    assert.equal(h.api.memoryOperationBusy(), false);
});

for (const operation of ['manual range', 'edited hierarchy']) {
    for (const outcome of ['model failure', 'cancel', 'chat switch', 'source edit', 'success']) {
        test(operation + ' keeps the transaction detached after a successful merge until ' + outcome,
            { timeout: 5000 }, async t => {
                const h = harness(), { ctx, memory } = hierarchyTransactionFixture(h);
                const before = JSON.stringify(memory);
                const pointsBefore = JSON.stringify(ctx.chatMetadata.suwei_memory_recovery_v1);
                let saves = 0, summaries = 0, merges = 0, release, start;
                const ready = new Promise(resolve => { start = resolve; });
                ctx.saveMetadata = async () => { saves++; };
                t.mock.method(globalThis, 'fetch', async (_url, options = {}) => {
                    const body = JSON.parse(options.body || '{}');
                    if (body.messages[0].content.includes('l0_summary')) {
                        summaries++;
                        return mergeJsonResponse(JSON.stringify({ l0_summary: '重新归档事实' + summaries,
                            keywords: [], stateLedger: {} }));
                    }
                    merges++;
                    if (merges === 1) return mergeJsonResponse('合并后的第1-2轮事实。');
                    assert.equal(merges, 2, 'the fixture should pause after one successful merge');
                    return new Promise(resolve => { release = resolve; start(); });
                });
                const turns = h.api.getCachedRoundIndex(ctx.chat).aiTurns.slice(0, 2);
                const work = operation === 'manual range'
                    ? h.api.runStoryResummarize(turns, { requireConfirm: false })
                    : h.api.saveStoryEntry(1, 0);
                await ready;
                assert.equal(merges, 2);
                assert.equal(summaries, operation === 'manual range' ? 2 : 0);
                assert.equal(ctx.chatMetadata.tiandao_memory, memory);
                assert.equal(JSON.stringify(memory), before);
                assert.equal(JSON.stringify(ctx.chatMetadata.suwei_memory_recovery_v1), pointsBefore,
                    'a successful intermediate batch must not stage or evict any recovery point');
                assert.equal(saves, 0);
                let next;
                if (outcome === 'cancel') h.api.requestSummaryTaskStop();
                if (outcome === 'chat switch') { next = makeContext('next'); h.switchTo(next); }
                if (outcome === 'source edit') ctx.chat[1].mes = '源回复已被改写';
                release(outcome === 'model failure' ? new Response('second merge failed', { status: 500 })
                    : mergeJsonResponse('合并后的第3-4轮事实。'));
                await work;
                if (outcome === 'success') {
                    const saved = ctx.chatMetadata.tiandao_memory;
                    assert.equal(saves, 1);
                    assert.equal(saved.archivePool.length, 10);
                    assert.deepEqual(Array.from(saved.levels[1], item => item.roundRange), ['1-2', '3-4']);
                    assert.equal(saved.levels[1][0].text,
                        operation === 'manual range' ? '合并后的第1-2轮事实。' : '编辑后的高层事实。');
                    assert.ok(saved.archivePool.every(entry => !Object.hasOwn(entry, 'mergeStatus')));
                    const points = ctx.chatMetadata.suwei_memory_recovery_v1;
                    assert.equal(points.length, 3);
                    assert.notEqual(JSON.stringify(points), pointsBefore);
                    assert.equal(JSON.stringify(points.at(-1).memory), before);
                    assert.equal(saved.lastMergeError, null);
                } else {
                    assert.equal(saves, 0);
                    assert.equal(ctx.chatMetadata.tiandao_memory, memory);
                    assert.equal(JSON.stringify(memory), before);
                    assert.equal(JSON.stringify(ctx.chatMetadata.suwei_memory_recovery_v1), pointsBefore);
                    if (next) {
                        assert.equal(next.chatMetadata.tiandao_memory.archivePool.length, 0);
                        assert.equal(next.chatMetadata.suwei_memory_recovery_v1, undefined);
                        h.switchTo(ctx);
                    }
                }
                assert.equal(h.api.getPendingSummarySave(), null);
                assert.equal(h.api.memoryOperationBusy(), false);
            });
    }
}

test('a blocked edited hierarchy leaves the original memory and recovery points untouched', async t => {
    const h = harness(), { ctx, memory } = hierarchyTransactionFixture(h, 9);
    memory.archivePool = memory.archivePool.filter(entry => entry.roundRange !== '2');
    engine.normalizeMemoryData(memory);
    const before = JSON.stringify(memory), points = JSON.stringify(ctx.chatMetadata.suwei_memory_recovery_v1);
    let saves = 0;
    ctx.saveMetadata = async () => { saves++; };
    const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('a source gap must not call a model'));
    await h.api.saveStoryEntry(1, 0);
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(saves, 0);
    assert.equal(ctx.chatMetadata.tiandao_memory, memory);
    assert.equal(JSON.stringify(memory), before);
    assert.equal(JSON.stringify(ctx.chatMetadata.suwei_memory_recovery_v1), points);
    assert.equal(h.api.getPendingSummarySave(), null);
    assert.equal(h.api.memoryOperationBusy(), false);
});

test('readback-confirmed hierarchy edits immediately enter the preview and generation prompt', async t => {
    const h = harness(), { ctx, memory, settings } = hierarchyTransactionFixture(h);
    settings.autoHideOldMessages = true;
    settings.keepRecentRoundsCount = 3;
    await h.api.refreshPromptInjection('', { skipRetrieval: true });
    assert.doesNotMatch(h.api.preview().text, /编辑后的高层事实/);

    const model = t.mock.method(globalThis, 'fetch', async () => mergeJsonResponse('重新合并的阶段事实。'));
    let saves = 0;
    ctx.saveMetadata = async () => { saves++; throw Error('confirmation unavailable'); };
    await h.api.saveStoryEntry(1, 0);
    const pending = h.api.getPendingSummarySave();
    assert.ok(pending);
    assert.equal(pending.kind, 'merge');
    assert.equal(saves, 1);
    assert.equal(model.mock.callCount(), 2);
    assert.equal(memory.levels[1][0].text, '原高层事实。');
    h.persist({ tiandao_memory: structuredClone(pending.draft),
        suwei_memory_recovery_v1: structuredClone(pending.recoveryDraft.value) });
    ctx.saveMetadata = async () => { saves++; throw Error('must not save twice'); };

    assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(saves, 1, 'readback confirmation must not repeat the metadata save');
    assert.equal(model.mock.callCount(), 2, 'confirmation must not regenerate hierarchy summaries');
    assert.equal(h.api.getPendingSummarySave(), null);
    assert.equal(memory.levels[1][0].text, '编辑后的高层事实。');
    assert.match(h.api.preview().text, /编辑后的高层事实/);
    assert.match(h.nodes.get('tiandao_injection_text').value, /编辑后的高层事实/);

    const core = hostPrompt.preparePromptHistory(ctx.chat, text => text);
    await h.api.interceptor(core, 32768, () => assert.fail('unexpected generation abort'), 'normal');
    assert.ok(core.some(message => message.mes?.includes('编辑后的高层事实')),
        'the next generation must consume the confirmed hierarchy edit');
    assert.equal(saves, 1);
    assert.equal(model.mock.callCount(), 2);
});

test('a middle-gap repair keeps later archives and the newer independent state', async t => {
    const h = harness(), calls = mockSummary(t, h);
    const { ctx, memory, missing } = storyGapFixture(h);
    const newer = memory.archivePool.filter(item => Number(item.roundRange) > 2).map(item => structuredClone(item));
    const state = JSON.stringify(memory.stateSync);
    assert.deepEqual(h.api.getPendingBacklog(ctx.chat, memory).map(item => item.round), [2]);
    await h.api.recoverPendingSummaries();
    assert.equal(calls(), 1);
    assert.deepEqual(Array.from(memory.archivePool, item => item.roundRange), ['1', '2', '3', '4', '5']);
    assert.equal(memory.archivePool[1].text, '守卫答应保管铜钥匙。');
    for (const item of newer) assert.deepEqual(JSON.parse(JSON.stringify(memory.archivePool.find(saved => saved.id === item.id))), item);
    assert.equal(memory.lastProcessedMessageId, 9);
    assert.equal(memory.lastProcessedRound, 5);
    assert.equal(JSON.stringify(memory.stateSync), state);
    assert.equal(memory.stateLedger.time, '最新状态');
    assert.deepEqual(engine.collectMissingAiTurns(ctx.chat, memory), []);
    assert.equal(ctx.chatMetadata.suwei_memory_recovery_v1.length, 1);
});

test('a failed range save restores evicted recovery points and retries only persistence', async t => {
    const h = harness(), calls = mockSummary(t, h);
    const { ctx, memory, missing } = storyGapFixture(h);
    for (let index = 0; index < 3; index++) assert.equal(h.api.checkpointBeforeChange('原恢复点' + index).stage(), true);
    const points = JSON.stringify(ctx.chatMetadata.suwei_memory_recovery_v1);
    const archive = JSON.stringify(memory.archivePool), state = JSON.stringify(memory.stateSync);
    let saves = 0;
    ctx.saveMetadata = async () => { saves++; throw Error('disk full'); };
    await h.api.runStoryResummarize(missing, { requireConfirm: false });
    assert.equal(calls(), 1); assert.equal(saves, 1);
    assert.equal(JSON.stringify(memory.archivePool), archive);
    assert.equal(JSON.stringify(memory.stateSync), state);
    assert.equal(JSON.stringify(ctx.chatMetadata.suwei_memory_recovery_v1), points);
    const pending = h.api.getPendingSummarySave();
    assert.ok(pending); assert.equal(pending.recoveryDraft.value.length, 3);
    assert.notEqual(JSON.stringify(pending.recoveryDraft.value), points);
    ctx.saveMetadata = async () => { saves++; };
    assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(saves, 2); assert.equal(calls(), 1);
    assert.equal(h.api.getPendingSummarySave(), null);
    assert.equal(memory.archivePool.length, 5);
    assert.equal(JSON.stringify(ctx.chatMetadata.suwei_memory_recovery_v1), JSON.stringify(pending.recoveryDraft.value));
    assert.equal(JSON.stringify(memory.stateSync), state);
});

test('range retry confirms an already persisted draft without saving or generating again', async t => {
    const h = harness(), calls = mockSummary(t, h);
    const { ctx, memory, missing } = storyGapFixture(h);
    ctx.saveMetadata = async () => { throw Error('confirmation unavailable'); };
    await h.api.runStoryResummarize(missing, { requireConfirm: false });
    const pending = h.api.getPendingSummarySave();
    assert.ok(pending);
    h.persist({ tiandao_memory: structuredClone(pending.draft), suwei_memory_recovery_v1: structuredClone(pending.recoveryDraft.value) });
    let saves = 0;
    ctx.saveMetadata = async () => { saves++; throw Error('must not save twice'); };
    assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(saves, 0); assert.equal(calls(), 1);
    assert.equal(memory.archivePool.length, 5);
    assert.equal(h.api.getPendingSummarySave(), null);
});

for (const change of ['reply', 'recovery']) {
    test('a range draft is invalidated by a changed ' + change + ' baseline', async t => {
        const h = harness(); mockSummary(t, h);
        const { ctx, memory, missing } = storyGapFixture(h);
        ctx.saveMetadata = async () => { throw Error('offline'); };
        await h.api.runStoryResummarize(missing, { requireConfirm: false });
        assert.ok(h.api.getPendingSummarySave());
        if (change === 'reply') ctx.chat[3].mes = '更改后的回复';
        else ctx.chatMetadata.suwei_memory_recovery_v1 = [recovery.createRecoveryPoint(memory, ctx.chat, '新的恢复点')];
        assert.equal(h.api.getPendingSummarySave(), null);
        assert.equal(memory.archivePool.length, 4);
        assert.equal(await h.api.retryPendingSummarySave(), true);
        assert.equal(memory.archivePool.length, 4);
    });
}

test('range generation stays detached and cannot commit after switching chats', async t => {
    const h = harness(); mockSummary(t, h);
    const { ctx, memory, missing } = storyGapFixture(h);
    const originalArchive = JSON.stringify(memory.archivePool);
    let finish, started;
    const ready = new Promise(resolve => { started = resolve; });
    t.mock.method(globalThis, 'fetch', async () => { started(); return new Promise(resolve => { finish = resolve; }); });
    let saves = 0; ctx.saveMetadata = async () => { saves++; };
    const work = h.api.runStoryResummarize(missing, { requireConfirm: false });
    await ready;
    assert.equal(JSON.stringify(memory.archivePool), originalArchive);
    const next = makeContext('other'); h.switchTo(next);
    finish(new Response(JSON.stringify({ choices: [{ message: { content: '{"l0_summary":"过期结果","keywords":[]}' } }] })));
    await work;
    assert.equal(saves, 0);
    assert.equal(JSON.stringify(memory.archivePool), originalArchive);
    assert.equal(ctx.chatMetadata.suwei_memory_recovery_v1, undefined);
    assert.equal(next.chatMetadata.tiandao_memory.archivePool.length, 0);
    assert.equal(next.chatMetadata.suwei_memory_recovery_v1, undefined);
});

test('a failed range save after a chat switch can be retried only in its original owner', async t => {
    const h = harness(), calls = mockSummary(t, h);
    const { ctx, memory, missing } = storyGapFixture(h);
    let rejectSave, startSave;
    const started = new Promise(resolve => { startSave = resolve; });
    ctx.saveMetadata = () => new Promise((_resolve, reject) => { rejectSave = reject; startSave(); });
    const work = h.api.runStoryResummarize(missing, { requireConfirm: false }); await started;
    const next = makeContext(ctx.chatId); next.characterId = 1;
    let nextSaves = 0; next.saveMetadata = async () => { nextSaves++; };
    h.switchTo(next); rejectSave(Error('offline')); await work;
    assert.equal(nextSaves, 0); assert.equal(h.api.getPendingSummarySave(), null);
    assert.equal(memory.archivePool.length, 4);
    assert.equal(ctx.chatMetadata.suwei_memory_recovery_v1, undefined);
    h.switchTo(ctx); ctx.saveMetadata = async () => {};
    assert.ok(h.api.getPendingSummarySave());
    assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(calls(), 1); assert.equal(memory.archivePool.length, 5);
    assert.equal(next.chatMetadata.tiandao_memory.archivePool.length, 0);
});

test('a preview failure after a confirmed range save preserves the archive and its recovery point', async t => {
    const h = harness(), calls = mockSummary(t, h);
    const { ctx, memory, missing } = storyGapFixture(h);
    let saves = 0; ctx.saveMetadata = async () => { saves++; };
    ctx.setExtensionPrompt = () => { throw Error('preview unavailable'); };
    await h.api.runStoryResummarize(missing, { requireConfirm: false });
    assert.equal(saves, 1); assert.equal(calls(), 1);
    assert.equal(memory.archivePool.length, 5);
    assert.equal(ctx.chatMetadata.suwei_memory_recovery_v1.length, 1);
    assert.equal(h.api.getPendingSummarySave(), null);
    assert.ok(h.messages.some(message => message.includes('存档已保存，但预览刷新失败')));
});

function seedVisibilityChat(ctx, count = 8) {
    ctx.chat.splice(0);
    const memory = engine.createEmptyMemoryData();
    for (let round = 1; round <= count; round++) {
        ctx.chat.push({ is_user: true, mes: '真实提问' + round }, { is_user: false, mes: '真实剧情' + round });
        memory.archivePool.push({ id: 'native-' + round, level: 0, roundRange: String(round), startMessageId: round * 2 - 2,
            endMessageId: round * 2 - 1, text: '已保存事实' + round });
    }
    memory.levels[0] = memory.archivePool.slice(-3);
    memory.lastProcessedMessageId = count * 2 - 1; memory.lastProcessedRound = count;
    ctx.chatMetadata.tiandao_memory = memory;
    Object.assign(ctx.extensionSettings['tiandao-memory-engine'], { autoHideOldMessages: true, keepRecentRoundsCount: 3,
        autoSummarizePerTurn: false, enableRetrieval: false });
    return memory;
}

test('real generation event hides safe floors, persists flags and 3→5 restores before host filtering', async () => {
    const h = harness({ nativeSync: true, events: true }), ctx = h.current();
    seedVisibilityChat(ctx);
    await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    assert.equal(ctx.chat.filter(message => message.is_system).length, 10);
    assert.equal(h.persistedChat().filter(message => message.extra?.tiandao_hidden).length, 10);
    const firstSaves = h.nativeSaves();
    await h.emit('GENERATION_STARTED', 'normal', {}, false);
    assert.equal(h.nativeSaves(), firstSaves, 'idempotent generation must not save unchanged state');
    ctx.extensionSettings['tiandao-memory-engine'].keepRecentRoundsCount = 5;
    await h.emit('GENERATION_STARTED', 'normal', {}, false);
    assert.equal(ctx.chat.filter(message => message.is_system).length, 6);
    const core = hostPrompt.preparePromptHistory(ctx.chat, text => text);
    assert.ok(core.some(message => message.mes === '真实提问4'));
    assert.ok(core.some(message => message.mes === '真实剧情5'));
    await h.api.interceptor(core, 32768, () => assert.fail('unexpected abort'), 'normal');
    assert.equal(core.filter(message => message.extra?.suwei_kind === 'history').length, 1);
    assert.ok(core.some(message => message.mes === '真实提问4'));
});

test('383-round screenshot regression keeps L1 selection, five raw rounds, tokens and ledger stable across reopen and cancelled reroll', async t => {
    const h = harness({ nativeSync: true, events: true }), ctx = h.current();
    const memory = seedVisibilityChat(ctx, 383);
    const external = t.mock.method(globalThis, 'fetch', async () => assert.fail('preview requested an external API'));
    ctx.extensionSettings['tiandao-memory-engine'].keepRecentRoundsCount = 5;
    const phase = (level, start, end) => ({ id: 'screenshot-' + start, level, roundRange: start + '-' + end,
        startMessageId: start * 2 - 2, endMessageId: end * 2 - 1, text: '阶段事实[' + start + '-' + end + ']' });
    memory.levels[3] = [phase(3, 1, 125), phase(3, 126, 250)];
    memory.levels[1] = [[251, 275], [276, 300], [301, 325], [326, 350], [351, 370]]
        .map(([start, end]) => phase(1, start, end));
    memory.archivePool = memory.archivePool.slice(0, 379);
    memory.levels[0] = memory.archivePool.slice(-9);
    memory.lastProcessedRound = 379; memory.lastProcessedMessageId = 757;
    memory.stateLedger.time = '第383轮的真实状态';
    engine.recordStateLedger(memory, { endMessageId: 765, roundNumber: 383 }, memory.stateLedger);
    const sourceBodies = ctx.chat.map(message => message.mes);
    // Prime the reused array cache with an earlier archive before loading the full saved chat.
    const completeChat = ctx.chat.slice(); ctx.chat.splice(600);
    h.api.getCachedRoundIndex(ctx.chat);
    ctx.chat.splice(0, ctx.chat.length, ...completeChat);
    await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    const stable = h.api.preview();
    const timeline = h.api.buildTimelineHtml(memory);
    assert.equal(stable.coveredRounds, 378);
    assert.equal(stable.rawMessages, 10);
    assert.match(stable.text, /阶段事实\[301-325\]/);
    for (const [start, end] of [[251, 275], [276, 300], [301, 325], [326, 350], [351, 370]]) {
        assert.ok(timeline.includes(`阶段事实[${start}-${end}]`), `timeline includes L1 ${start}-${end}`);
    }
    for (let round = 301; round <= 325; round++) assert.doesNotMatch(stable.text, new RegExp('已保存事实' + round + '(?![0-9])'));
    for (let round = 371; round <= 378; round++) assert.match(stable.text, new RegExp('已保存事实' + round + '(?![0-9])'));
    assert.equal(ctx.chat.filter(message => !message.is_system).length, 10);
    const freshness = h.api.getLedgerFreshness(memory);
    assert.equal(freshness.latestRound, 383); assert.equal(freshness.snapshotRound, 383); assert.equal(freshness.stale, false);
    await h.emit('GENERATION_STARTED', 'normal', {}, false);
    const core = hostPrompt.preparePromptHistory(ctx.chat, text => text);
    await h.api.interceptor(core, 32768, () => assert.fail('unexpected abort'), 'normal');
    assert.equal(h.api.preview().text, stable.text);
    assert.equal(h.api.preview().tokens, stable.tokens);
    await h.emit('GENERATE_AFTER_DATA', {}, false);
    let swipeState = 'none'; ctx.swipe.state = () => swipeState;
    for (const dryRun of [true, false]) {
        swipeState = 'swiping';
        await h.emit('GENERATION_STARTED', 'swipe', {}, dryRun);
        if (!dryRun) {
            const swipeCore = hostPrompt.preparePromptHistory(ctx.chat, text => text, 'swipe');
            await h.api.interceptor(swipeCore, 32768, () => assert.fail('unexpected swipe abort'), 'swipe');
        }
        assert.doesNotMatch(h.api.preview().text, /真实剧情383/);
        await h.emit('GENERATION_STOPPED');
        swipeState = 'none';
        await new Promise(resolve => setTimeout(resolve, 80)); await h.api.flushVisibility();
        assert.equal(h.api.preview().text, stable.text);
        assert.equal(h.api.preview().tokens, stable.tokens);
        assert.equal(h.api.getLedgerFreshness(memory).stale, false);
    }
    const restored = makeContext(ctx.chatId);
    restored.chat = structuredClone(h.persistedChat());
    restored.chatMetadata = structuredClone(ctx.chatMetadata);
    restored.extensionSettings = structuredClone(ctx.extensionSettings);
    h.switchTo(restored);
    await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    assert.equal(h.api.preview().text, stable.text);
    assert.equal(h.api.preview().tokens, stable.tokens);
    assert.equal(h.api.preview().rawMessages, 10);
    assert.equal(h.api.getLedgerFreshness(restored.chatMetadata.tiandao_memory).stale, false);
    assert.deepEqual(restored.chat.map(message => message.mes), sourceBodies);
    assert.equal(external.mock.callCount(), 0);
});

test('same chat array reloaded with the same length has the correct first preview and opening window', async () => {
    const h = harness({ nativeSync: true, events: true }), a = h.current();
    seedVisibilityChat(a); await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    const reused = a.chat, b = makeContext('b'); seedVisibilityChat(b);
    b.chat.unshift({ is_user: false, mes: '新存档开场白' }); b.chat.pop();
    b.chatMetadata.tiandao_memory = engine.createEmptyMemoryData();
    reused.splice(0, reused.length, ...b.chat); b.chat = reused;
    h.switchTo(b); await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    assert.equal(h.api.preview().chatKey, 'b');
    assert.equal(h.api.preview().coveredRounds, 0);
    assert.equal(h.api.getCachedRoundIndex(reused).aiTurns.length, 7);
    assert.equal(h.api.getCachedRoundIndex(reused).openingIndex, 0);
    assert.equal(h.api.preview().rawMessages, 16);
    assert.match(h.api.preview().text, /新存档开场白/);
});

test('deleting a saved summary restores missing raw floors before the next dry-run', async () => {
    const h = harness({ nativeSync: true, events: true }), ctx = h.current();
    const memory = seedVisibilityChat(ctx); await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    memory.archivePool = memory.archivePool.filter(item => item.roundRange !== '3');
    await h.emit('GENERATION_STARTED', 'normal', {}, true);
    assert.equal(ctx.chat.filter(message => message.is_system).length, 4);
    assert.equal(h.api.preview().rawMessages, 12);
    assert.match(h.api.preview().text, /真实提问3/);
    assert.match(h.api.preview().fallback, /缺档/);
});

test('dry-run without a prompt injection interface restores raw history before host filtering', async () => {
    const h = harness({ nativeSync: true, events: true }), ctx = h.current();
    seedVisibilityChat(ctx);
    await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    assert.equal(ctx.chat.filter(message => message.is_system).length, 10);
    delete ctx.setExtensionPrompt;
    await h.emit('GENERATION_STARTED', 'normal', {}, true);
    await h.api.flushVisibility();
    assert.equal(ctx.chat.filter(message => message.extra?.tiandao_hidden).length, 0);
    assert.equal(hostPrompt.preparePromptHistory(ctx.chat, text => text).length, 16);
    assert.equal(h.api.preview().rawMessages, 16);
    assert.equal(h.api.preview().coveredRounds, 0);
    assert.ok(!Object.keys(ctx.extensionPrompts).some(key => key.startsWith('suwei_dry_run_')));
    assert.ok(h.persistedChat().every(message => !message.is_system));
});

test('cold-cache dry-runs inject memory once and normal generation clears the bridge without extra API work', async t => {
    const h = harness({ nativeSync: true, events: true }), ctx = h.current();
    seedVisibilityChat(ctx);
    Object.assign(ctx.extensionSettings['tiandao-memory-engine'], { enableRetrieval: true, useEmbeddingApi: true,
        vectorRawMemory: true, embeddingApiUrl: 'https://must-not-call.invalid/v1', embeddingApiKey: 'test' });
    const external = t.mock.method(globalThis, 'fetch', async () => assert.fail('preview called an external API'));
    await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    for (let run = 0; run < 2; run++) {
        await h.emit('GENERATION_STARTED', 'normal', {}, true);
        const prompts = Object.entries(ctx.extensionPrompts).filter(([key, value]) => key.startsWith('suwei_dry_run_') && value.value);
        assert.equal(prompts.length, 1);
        assert.equal(prompts[0][1].depth, 6);
        assert.equal(prompts[0][1].value.split('已保存事实1').length - 1, 1);
    }
    const dryText = h.api.preview().text;
    await h.emit('GENERATION_STARTED', 'normal', {}, false);
    assert.ok(!Object.keys(ctx.extensionPrompts).some(key => key.startsWith('suwei_dry_run_')));
    const core = hostPrompt.preparePromptHistory(ctx.chat, text => text);
    // Sending may perform its existing optional vector query; compare the shared coverage with retrieval disabled.
    ctx.extensionSettings['tiandao-memory-engine'].enableRetrieval = false;
    await h.api.interceptor(core, 32768, () => assert.fail('unexpected abort'), 'normal');
    assert.equal(h.api.preview().text, dryText);
    assert.equal(external.mock.callCount(), 0);
});

test('manual native hides and visible opt-outs are persisted and survive repeated sync', async () => {
    const h = harness({ nativeSync: true, events: true }), ctx = h.current();
    seedVisibilityChat(ctx); ctx.chat[14].is_system = true;
    await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    ctx.chat[2].is_system = false;
    await h.emit('GENERATION_STARTED', 'normal', {}, false);
    assert.equal(ctx.chat[2].extra.suwei_auto_hide_opt_out, true);
    assert.equal(h.persistedChat()[2].extra.suwei_auto_hide_opt_out, true);
    ctx.extensionSettings['tiandao-memory-engine'].enabled = false;
    h.api.syncLegacyHidden(); await h.api.flushVisibility();
    assert.equal(ctx.chat[14].is_system, true);
    assert.ok(ctx.chat.slice(0, 14).every(message => !message.is_system));
});

test('cancelled swipe preview waits for the host to restore the actual selected reply', async () => {
    const h = harness({ nativeSync: true, events: true }), ctx = h.current();
    seedVisibilityChat(ctx); await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    const stable = h.api.preview().text;
    let state = 'swiping'; ctx.swipe.state = () => state;
    await h.emit('GENERATION_STARTED', 'swipe', {}, true);
    assert.doesNotMatch(h.api.preview().text, /真实剧情8/);
    await h.emit('GENERATION_STOPPED');
    await new Promise(resolve => setTimeout(resolve, 10));
    ctx.chat.at(-1).mes = '真实剧情8'; state = 'none';
    await new Promise(resolve => setTimeout(resolve, 80));
    await h.api.flushVisibility();
    assert.equal(h.api.preview().text, stable);
    assert.ok(!Object.keys(ctx.extensionPrompts).some(key => key.startsWith('suwei_dry_run_')));
});

test('native visibility save failure restores newly hidden floors and reports unconfirmed state', async () => {
    const h = harness({ nativeSync: true, events: true }), ctx = h.current();
    seedVisibilityChat(ctx); ctx.saveChat = async () => false;
    await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    assert.ok(ctx.chat.every(message => !message.is_system));
    assert.ok(h.messages.some(message => /隐藏状态保存失败/.test(message)));
});


test('unknown visibility saves retry readback without resaving unchanged messages', async () => {
    const h = harness({ nativeSync: true, events: true }), ctx = h.current();
    seedVisibilityChat(ctx); h.setReadbackAvailable(false);
    await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    const saves = h.nativeSaves(), reads = h.readbacks();
    assert.ok(saves > 0);
    assert.ok(h.messages.some(message => message.includes('隐藏状态保存未确认')));
    h.setReadbackAvailable(true);
    h.api.syncLegacyHidden(); await h.api.flushVisibility();
    assert.equal(h.nativeSaves(), saves);
    assert.equal(h.readbacks(), reads + 1);
    h.api.syncLegacyHidden(); await h.api.flushVisibility();
    assert.equal(h.readbacks(), reads + 1, 'confirmed visibility must need no further readback');
    assert.equal(h.persistedChat().filter(message => message.extra?.tiandao_hidden).length, 10);
});

test('new summary drafts cannot hide raw floors until their source metadata save is confirmed', async () => {
    const h = harness({ nativeSync: true, events: true }), ctx = h.current();
    const memory = seedVisibilityChat(ctx);
    const round3 = memory.archivePool.find(item => item.roundRange === '3');
    memory.archivePool = memory.archivePool.filter(item => item !== round3);
    await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    assert.equal(h.api.preview().coveredRounds, 2);
    memory.archivePool.push(round3);
    await h.emit('GENERATION_STARTED', 'normal', {}, true);
    assert.equal(h.api.preview().coveredRounds, 2);
    assert.equal(ctx.chat.filter(message => message.is_system).length, 4);
    await h.api.saveChatMemory();
    await h.emit('GENERATION_STARTED', 'normal', {}, true);
    assert.equal(h.api.preview().coveredRounds, 5);
    assert.equal(ctx.chat.filter(message => message.is_system).length, 10);
});

test('a native save finishing after same-array chat reuse never rolls old hidden patches into the new chat', async () => {
    const h = harness({ nativeSync: true, events: true }), a = h.current(); seedVisibilityChat(a);
    let release, started;
    const gate = new Promise(resolve => { release = resolve; });
    const entered = new Promise(resolve => { started = resolve; });
    let savedTarget;
    a.saveChat = async () => { started(); await gate; savedTarget = h.current().chatId; };
    await h.emit('CHAT_CHANGED'); await entered;
    const b = makeContext('b');
    a.chat.splice(0, a.chat.length, ...b.chat); b.chat = a.chat;
    h.switchTo(b); await h.emit('CHAT_CHANGED');
    const before = JSON.stringify(b.chat);
    release(); await h.api.flushVisibility();
    assert.equal(savedTarget, 'b', 'native conditional save reads active globals after its wait');
    assert.equal(JSON.stringify(b.chat), before);
    assert.equal(h.api.preview().chatKey, 'b');
    assert.ok(b.chat.every(message => !message.extra?.tiandao_hidden));
});

test('a deferred preview from A cannot publish after A→B→A with the same file name', async () => {
    const h = harness({ nativeSync: true, events: true }), a = h.current(); seedVisibilityChat(a);
    await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    const work = h.api.refreshPromptInjection();
    const b = makeContext(a.chatId); b.characters[0].avatar = 'other-character.png';
    h.switchTo(b); await h.emit('CHAT_CHANGED');
    h.switchTo(a); const back = h.emit('CHAT_CHANGED');
    assert.equal(await work, null);
    await back; await h.api.flushVisibility();
    assert.equal(h.api.preview().coveredRounds, 5);
});

test('the host range interface is preferred without a duplicate fallback save', async () => {
    const h = harness({ nativeSync: true, events: true }), ctx = h.current(); seedVisibilityChat(ctx);
    const save = ctx.saveChat, calls = [];
    ctx.hideChatMessageRange = async (start, end, unhide) => { calls.push([start, end, unhide]); await save(); };
    await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    assert.deepEqual(calls, [[0, 9, false]]);
    assert.equal(h.nativeSaves(), 1);
    assert.equal(h.persistedChat()[0].extra.tiandao_hidden, true);
});


test('a gap opening after host filtering aborts instead of silently dropping newly required raw floors', async () => {
    const h = harness({ nativeSync: true, events: true }), ctx = h.current();
    const memory = seedVisibilityChat(ctx); await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    await h.emit('GENERATION_STARTED', 'normal', {}, false);
    const core = hostPrompt.preparePromptHistory(ctx.chat, text => text);
    memory.archivePool = memory.archivePool.filter(item => item.roundRange !== '3');
    h.api.syncLegacyHidden(); await h.api.flushVisibility();
    let aborted = false;
    await h.api.interceptor(core, 32768, () => { aborted = true; }, 'normal');
    assert.equal(aborted, true);
    assert.ok(h.messages.some(message => /原文窗口.*发生变化/.test(message)));
    assert.equal(ctx.chat[4].is_system, false);
});

for (const change of ['disable replacement', 'expand recent rounds']) {
    test('dry-run rejects stale injection after settings change: ' + change, async () => {
        const h = harness({ nativeSync: true, events: true }), ctx = h.current();
        seedVisibilityChat(ctx); await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
        await h.emit('GENERATION_STARTED', 'normal', {}, true);
        assert.ok(Object.keys(ctx.extensionPrompts).some(key => key.startsWith('suwei_dry_run_')));
        if (change === 'disable replacement') {
            ctx.extensionSettings['tiandao-memory-engine'].autoHideOldMessages = false;
            await h.api.refreshPromptInjection();
            assert.ok(!Object.keys(ctx.extensionPrompts).some(key => key.startsWith('suwei_dry_run_')));
            assert.ok(ctx.chat.every(message => !message.extra?.tiandao_hidden));
        } else ctx.extensionSettings['tiandao-memory-engine'].keepRecentRoundsCount = 5;
        await assert.rejects(h.emit('CHAT_COMPLETION_PROMPT_READY', { dryRun: true }), /设置已变化/);
        assert.ok(!Object.keys(ctx.extensionPrompts).some(key => key.startsWith('suwei_dry_run_')));
    });
}

test('late dry-run prompt assembly rejects a preparation invalidated by a content edit', async () => {
    const h = harness({ nativeSync: true, events: true }), ctx = h.current(); seedVisibilityChat(ctx);
    await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    await h.emit('GENERATION_STARTED', 'normal', {}, true);
    h.api.invalidateActiveSummaryWork('正文编辑');
    await assert.rejects(h.emit('CHAT_COMPLETION_PROMPT_READY', { dryRun: true }), /已变化/);
    assert.ok(!Object.keys(ctx.extensionPrompts).some(key => key.startsWith('suwei_dry_run_')));
});


test('a gap repaired before host filtering uses the new native visibility mapping without losing source rounds', async () => {
    const h = harness({ nativeSync: true, events: true }), ctx = h.current(), memory = seedVisibilityChat(ctx);
    const round3 = memory.archivePool.find(item => item.roundRange === '3');
    memory.archivePool = memory.archivePool.filter(item => item !== round3);
    await h.emit('CHAT_CHANGED'); await h.api.flushVisibility();
    await h.emit('GENERATION_STARTED', 'normal', {}, false);
    memory.archivePool.push(round3); await h.api.saveChatMemory();
    h.api.syncLegacyHidden(); await h.api.flushVisibility();
    const core = hostPrompt.preparePromptHistory(ctx.chat, text => text);
    await h.api.interceptor(core, 32768, () => assert.fail('unexpected abort'), 'normal');
    assert.equal(h.api.preview().coveredRounds, 5);
    assert.equal(h.api.preview().rawMessages, 6);
    assert.match(h.api.preview().text, /已保存事实3/);
    assert.ok(core.some(message => message.mes === '真实提问6'));
    assert.ok(core.some(message => message.mes === '真实剧情8'));
});

test('a late interceptor cannot apply an old chat generation after switching characters', async () => {
    const h = harness({ nativeSync: true, events: true }), a = h.current(); seedVisibilityChat(a);
    await h.emit('CHAT_CHANGED'); await h.api.flushVisibility(); await h.emit('GENERATION_STARTED', 'normal', {}, false);
    const core = hostPrompt.preparePromptHistory(a.chat, text => text);
    const b = makeContext('b'); h.switchTo(b); await h.emit('CHAT_CHANGED');
    let aborted = false;
    await h.api.interceptor(core, 32768, () => { aborted = true; }, 'normal');
    assert.equal(aborted, true); assert.equal(h.api.preview().chatKey, 'b');
});

test('director overview stays global through selection, comparison and chat switches without resetting scroll', () => {
    const h = harness(), ctx = h.current(), memory = ctx.chatMetadata.tiandao_memory;
    memory.lastProcessedRound = 1;
    memory.lastProcessedMessageId = 1;
    memory.stateLedger.characters.守卫 = { present: true, canonicalName: '阿斯塔', location: '卧房' };
    memory.stateLedger.todosAndPromises = [
        { id: 'player_only', ownerId: '旅人', text: '旅人私事', sourceRound: 1 },
        { id: 'guard_only', ownerId: '守卫', text: '准备替换衣物', sourceRound: 1 },
        { id: 'shared_todo', ownerId: '旅人', participantIds: ['守卫'], text: '清晨议事', sourceRound: 1 },
    ];
    let position = 180, maximum = 500;
    const body = { get scrollTop() { return position; }, set scrollTop(value) { position = Math.min(value, maximum); } };
    h.nodes.set('tiandao_widget_body', body);
    const cards = ['旅人', '守卫'].map(name => ({
        dataset: { ledgerCard: name },
        set hidden(value) {
            maximum = value ? 0 : 500;
            position = Math.min(position, maximum);
        },
        parentElement: { prepend() {} },
        querySelector: () => ({ getAttribute: () => 'true' }),
    }));
    const root = { querySelectorAll: selector => selector === '[data-ledger-card]' ? cards : [], querySelector: () => null };
    h.api.selectLedgerCharacter(root, '守卫', false, false);
    assert.equal(body.scrollTop, 180, 'selecting a character must not force scrollTop to 0');

    const guardOverview = h.api.buildLedgerHtml(memory).split('<section class="sw-ledger-characters"')[0];
    assert.match(guardOverview, /本轮变化 · 3/);
    assert.match(guardOverview, /旅人私事[\s\S]*准备替换衣物[\s\S]*谁来做：阿斯塔[\s\S]*清晨议事/);
    assert.equal((guardOverview.match(/data-reorganize-round-state/g) || []).length, 0);
    ctx.name1 = '旁白';
    ctx.chat.forEach(message => { delete message.name; });
    const narrator = h.api.buildLedgerHtml(memory).split('<section class="sw-ledger-characters"')[0];
    assert.match(guardOverview, /title="城门"/);
    assert.doesNotMatch(narrator, /title="城门"|title="卧房"/);
    assert.equal(narrator.split('<div class="sw-ledger-grid">')[1], guardOverview.split('<div class="sw-ledger-grid">')[1]);
    const other = makeContext('other');
    other.name1 = '导演';
    other.chat.forEach(message => { delete message.name; });
    other.chatMetadata.tiandao_memory = structuredClone(memory);
    h.switchTo(other);
    const unknown = h.api.buildLedgerHtml(other.chatMetadata.tiandao_memory).split('<section class="sw-ledger-characters"')[0];
    assert.match(unknown, /本轮变化 · 3[\s\S]*旅人私事[\s\S]*准备替换衣物[\s\S]*清晨议事/);
});

test('widget scroll memory is isolated by chat and ignores old DOM scroll events during a chat switch', () => {
    const h = harness(), a = h.current(), b = makeContext('b');
    h.document.querySelector = () => null;
    const body = { dataset: {}, scrollTop: 0 };
    h.nodes.set('tiandao_widget_body', body);
    h.api.restoreCurrentWidgetScroll();
    body.scrollTop = 240;
    h.api.saveCurrentWidgetScroll();
    h.switchTo(b);
    body.scrollTop = 350;
    h.api.saveCurrentWidgetScroll();
    h.api.restoreCurrentWidgetScroll();
    assert.equal(body.scrollTop, 0);
    body.scrollTop = 520;
    h.api.saveCurrentWidgetScroll();
    h.switchTo(a);
    h.api.saveCurrentWidgetScroll();
    h.api.restoreCurrentWidgetScroll();
    assert.equal(body.scrollTop, 240);
    h.switchTo(b);
    h.api.restoreCurrentWidgetScroll();
    assert.equal(body.scrollTop, 520);
});

test('ledger rerender opens the completed group before restoring scroll and focus', () => {
    const h = harness();
    let position = 240, maximum = 500, endedOpen = false;
    const body = { get scrollTop() { return position; }, set scrollTop(value) { position = Math.min(value, maximum); } };
    h.nodes.set('tiandao_widget_body', body);
    const ended = { dataset: { fold: 'past' }, classList: ['tiandao-todo-past'],
        closest: () => null,
        get open() { return endedOpen; }, set open(value) { endedOpen = value; maximum = value ? 500 : 60; },
    };
    const control = { dataset: { todoId: 'one' }, classList: ['tiandao-todo-check'], matches: () => false,
        closest: selector => selector === '.tiandao-todo-past' ? ended : selector === '[data-ledger-task]' ? { dataset: { ledgerTask: 'one' } } : null,
        focus(options) { assert.equal(options.preventScroll, true); h.document.activeElement = control; },
    };
    h.document.activeElement = control;
    let controls = [control], folds = [];
    const root = { dataset: { ledgerScope: 'a' }, contains: node => node === control,
        querySelector: () => null,
        querySelectorAll: selector => selector === 'details' ? folds : controls,
    };
    const restore = h.api.captureLedgerDisclosureState(root, 'a');
    ended.open = false;
    body.scrollTop = 0;
    h.document.activeElement = null;
    controls = [control]; folds = [ended];
    restore();
    assert.equal(ended.open, true);
    assert.equal(body.scrollTop, 240);
    assert.equal(h.document.activeElement, control);
});

test('reorganizeCurrentRoundState re-extracts current round state from prior baseline while preserving story summaries', async t => {
    const { h, ctx, memory } = liveModeHarness('with_summary', { l0RoundsPerSummary: 1, autoSummarizePerTurn: false });
    ctx.chat = [
        { is_user: true, mes: '第一轮行动' },
        { is_user: false, mes: '旅人在城门收好铜钥匙。' },
        { is_user: true, mes: '第二轮前往卧房更衣' },
        { is_user: false, mes: '旅人进入卧房脱下黑色外袍放在椅背上。' },
    ];
    h.api.invalidateRoundIndexCache(ctx.chat);
    const round1Ledger = {
        time: '清晨',
        characters: { 旅人: { location: '城门', wear: '黑色外袍、白衬衫', inventory: ['铜钥匙'], placedItems: [], removedItemsLock: [] } },
        todosAndPromises: [],
    };
    const round2BadLedger = {
        time: '清晨',
        characters: { 旅人: { location: '城门', wear: '黑色外袍、白衬衫', inventory: ['铜钥匙'], placedItems: ['黑色外袍：椅背，当前未穿'], removedItemsLock: [] } },
        todosAndPromises: [],
    };
    memory.archivePool = [
        { id: 'l0-1', level: 0, roundRange: '1', startMessageId: 0, endMessageId: 1, text: '手改保留的第一轮剧情。', postStateSnapshot: structuredClone(round1Ledger) },
        { id: 'l0-2', level: 0, roundRange: '2', startMessageId: 2, endMessageId: 3, text: '手改保留的第二轮剧情。', postStateSnapshot: structuredClone(round2BadLedger) },
    ];
    memory.levels[0] = structuredClone(memory.archivePool);
    memory.stateLedger = structuredClone(round2BadLedger);
    memory.lastProcessedRound = 2;
    memory.lastProcessedMessageId = 3;

    let apiCalls = 0;
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        apiCalls++;
        const body = JSON.parse(options.body);
        assert.match(body.messages[0].content, /baseRound 必须为 1/);
        return stateResponse({
            time: '辰时',
            characters: {
                旅人: {
                    location: '卧房',
                    locationEvidence: '旅人进入卧房脱下黑色外袍放在椅背上。',
                    wear: '白衬衫',
                    removedItemsLockAdd: ['黑色外袍：搭在椅背上'],
                },
            },
        }, 1);
    });

    const ok = await h.api.reorganizeCurrentRoundState();
    assert.equal(ok, true);
    assert.equal(apiCalls, 1);
    assert.equal(memory.stateLedger.time, '辰时');
    assert.equal(memory.stateLedger.characters.旅人.location, '卧房');
    assert.equal(memory.stateLedger.characters.旅人.wear, '白衬衫');
    assert.deepEqual(memory.stateLedger.characters.旅人.removedItemsLock, ['黑色外袍：搭在椅背上']);
    assert.deepEqual(memory.stateLedger.characters.旅人.placedItems, []);
    assert.equal(memory.archivePool[0].text, '手改保留的第一轮剧情。');
    assert.equal(memory.archivePool[1].text, '手改保留的第二轮剧情。');
    assert.equal(memory.levels[0][1].postStateSnapshot.characters.旅人.location, '卧房');
    assert.equal(engine.resolveStateLedgerAfterEntry(memory, memory.archivePool[1]).characters.旅人.location, '卧房');
});

test('正文状态结算和重读都可以切往仅在上轮公开档案里出现过的地点', async t => {
    const { h, ctx, memory } = liveModeHarness('main_response', {
        autoSummarizePerTurn: false, sceneMemory: true, placeMemory: true,
    });
    const requests = t.mock.method(globalThis, 'fetch', () => { throw Error('重读正文不应另发请求'); });
    const note = { name: '西渡', kind: 'event', evidence: '西渡举办过灯会。', visibility: 'public' };
    appendLiveRound(h, ctx, 1, { version: 1, baseRound: 0, changes: {}, archive: { placeNotes: [note] } }, note.evidence);
    await h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    assert.equal(engine.getStateLedgerCursor(memory).round, 1);
    appendLiveRound(h, ctx, 2, { version: 1, baseRound: 1, changes: {}, archive: { placeNotes: [] } }, '镜头切到西渡。');
    await h.api.enqueueLiveStateUpdates(ctx.chat, 3);
    assert.equal(memory.stateLedger.sceneState?.place, '西渡');
    assert.equal(memory.stateLedger.characters.旅人.present, false);
    assert.equal(await h.api.reorganizeCurrentRoundState(), true);
    assert.equal(memory.stateLedger.sceneState?.place, '西渡');
    assert.equal(engine.getStateLedgerAtMessage(memory, 1).ledger.sceneState, undefined);
    assert.equal(requests.mock.callCount(), 0);
});

test('reorganizeCurrentRoundState in main_response mode re-reads embedded state block without API call', async t => {
    const { h, ctx, memory } = liveModeHarness('main_response', { autoSummarizePerTurn: false });
    const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('main_response 重整不得调用独立 API'); });
    appendLiveRound(h, ctx, 1, { version: 1, baseRound: 0, changes: { characters: { 旅人: { location: '旧码头' } } } });
    await h.api.enqueueLiveStateUpdates(ctx.chat, 1);
    assert.equal(memory.stateLedger.characters.旅人.location, '旧码头');

    // User or regex fixed the state block in the latest reply and clicks reorganizeCurrentRoundState
    ctx.chat[1].mes = '旅人抵达北门客栈。<details data-suwei-state="1"><summary>溯微状态</summary><suwei_state>'
        + JSON.stringify({ version: 1, baseRound: 0, changes: { characters: { 旅人: {
            location: '北门客栈', locationEvidence: '旅人抵达北门客栈。',
        } } } })
        + '</suwei_state></details>';
    h.api.invalidateRoundIndexCache(ctx.chat);
    const ok = await h.api.reorganizeCurrentRoundState();
    assert.equal(ok, true);
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(memory.stateLedger.characters.旅人.location, '北门客栈');
    assert.equal(engine.getStateLedgerCursor(memory).round, 1);
});

test('cleanup preview shows diff badges and leaves no persistent applied notice after saving', async () => {
    const { h, ui } = cleanupFixture();
    const appliedNode = { hidden: true, textContent: '' };
    h.nodes.set('tiandao_cleanup_applied', appliedNode);
    ui.open.click();
    assert.match(ui.summary.textContent, /仅本地扫描[\s\S]*已勾选 1 项/);
    assert.match(ui.results.innerHTML, /将应用/);
    assert.match(ui.results.innerHTML, /tiandao-cleanup-diff-tag/);
    await ui.apply.click();
    assert.equal(appliedNode.hidden, true);
    assert.equal(appliedNode.textContent, '');
});

for (const synced of [false, true]) {
    test('manual state reorganization ' + (synced ? 'replaces a synced round' : 'catches up pending rounds') + ' with confirmation and save retry', async t => {
        const { h, ctx, memory } = liveModeHarness('with_summary', { autoSummarizePerTurn: false });
        appendLiveRound(h, ctx, 1);
        appendLiveRound(h, ctx, 2);
        if (synced) {
            engine.recordStateLedger(memory, { endMessageId: 1, roundNumber: 1 }, structuredClone(memory.stateLedger));
            engine.recordStateLedger(memory, { endMessageId: 3, roundNumber: 2 }, { ...structuredClone(memory.stateLedger), time: '旧时间' });
            memory.archivePool = [{ id: 'story', level: 0, startMessageId: 0, endMessageId: 3,
                roundRange: '1-2', text: '手改剧情', stateMessageId: 1, stateRound: 1,
                postStateSnapshot: structuredClone(memory.stateLedger) }];
            memory.levels[0] = structuredClone(memory.archivePool);
            memory.lastProcessedRound = 2;
            memory.lastProcessedMessageId = 3;
        }
        const baseRound = synced ? 1 : 0;
        const fetch = t.mock.method(globalThis, 'fetch', async () => stateResponse({ time: '午时' }, baseRound));
        h.setConfirm(message => {
            assert.match(message, synced ? /第 2 轮原文.*独立 API/ : /第 1–2 轮原文.*独立 API/);
            return false;
        });
        assert.equal(await h.api.reorganizeCurrentRoundState(), false);
        assert.equal(fetch.mock.callCount(), 0);
        h.setConfirm(() => true);
        ctx.saveMetadata = async () => { throw Error('disk full'); };
        assert.equal(await h.api.reorganizeCurrentRoundState(), false);
        assert.equal(engine.getStateLedgerCursor(memory).round, synced ? 2 : 0);
        assert.notEqual(memory.stateLedger.time, '午时');
        const pending = h.api.getPendingSummarySave();
        assert.equal(pending?.kind, 'reorganize', h.messages.join(' '));
        assert.equal(await h.api.reorganizeCurrentRoundState(), false, 'failed retry must keep the generated result');
        assert.equal(h.api.getPendingSummarySave(), pending);
        ctx.saveMetadata = async () => {};
        assert.equal(await h.api.reorganizeCurrentRoundState(), true);
        assert.equal(h.api.getPendingSummarySave(), null);
        assert.equal(memory.stateLedger.time, '午时');
        assert.equal(engine.getStateLedgerCursor(memory).round, 2);
        assert.equal(memory.lastProcessedRound, synced ? 2 : 0);
        if (synced) {
            assert.equal(memory.archivePool[0].text, '手改剧情');
            assert.equal(memory.levels[0][0].postStateSnapshot.time, '午时');
            assert.equal(memory.archivePool[0].stateRound, 2);
            assert.equal(memory.levels[0][0].stateMessageId, 3);
        }
        assert.equal(fetch.mock.callCount(), 1);
    });
}

for (const sourceChange of ['reopen', 'edited reply', 'changed baseline']) {
    test('manual state reorganization retains a failed save after chat array reuse: ' + sourceChange, async t => {
        const { h, ctx, memory } = liveModeHarness('independent', { autoSummarizePerTurn: false });
        appendLiveRound(h, ctx, 1);
        const savedChat = structuredClone(ctx.chat), savedMetadata = structuredClone(ctx.chatMetadata);
        const fetch = t.mock.method(globalThis, 'fetch', async () => stateResponse({ time: '午时' }));
        let startSave, rejectSave, nextSaves = 0;
        const started = new Promise(resolve => { startSave = resolve; });
        ctx.saveMetadata = () => new Promise((_resolve, reject) => { rejectSave = reject; startSave(); });
        t.after(() => rejectSave?.(Error('fixture cleanup')));
        const work = h.api.reorganizeCurrentRoundState();
        await started;
        assert.equal(memory.stateLedger.time, '午时');
        const next = makeContext(ctx.chatId);
        next.characterId = 1;
        next.chat[1].mes = '另一人物的聊天内容';
        next.saveMetadata = async () => { nextSaves++; };
        ctx.chat.splice(0, ctx.chat.length, ...next.chat);
        next.chat = ctx.chat;
        h.switchTo(next);
        h.api.invalidateActiveSummaryWork('切换聊天');
        const messageCount = h.messages.length;
        rejectSave(Error('disk full'));
        assert.equal(await work, false);
        assert.equal(memory.stateLedger.time, '清晨');
        assert.equal(engine.getStateLedgerCursor(memory).round, 0);
        assert.equal(ctx.chatMetadata.suwei_memory_recovery_v1, undefined);
        assert.equal(h.api.getPendingSummarySave(), null);
        assert.equal(next.chatMetadata.tiandao_memory.stateLedger.time, '清晨');
        assert.equal(nextSaves, 0);
        assert.equal(h.messages.length, messageCount);

        ctx.chat.splice(0, ctx.chat.length, ...savedChat);
        const reopened = { ...ctx, chatMetadata: savedMetadata, saveMetadata: async () => {} };
        h.switchTo(reopened);
        if (sourceChange === 'edited reply') reopened.chat[1].mes = '原聊天的回复已改写';
        if (sourceChange === 'changed baseline') savedMetadata.tiandao_memory.stateLedger.time = '人工修正';
        if (sourceChange !== 'reopen') {
            assert.equal(h.api.getPendingSummarySave(), null);
            assert.equal(savedMetadata.tiandao_memory.stateLedger.time, sourceChange === 'changed baseline' ? '人工修正' : '清晨');
        } else {
            assert.equal(h.api.getPendingSummarySave()?.kind, 'reorganize');
            assert.equal(await h.api.reorganizeCurrentRoundState(), true);
            assert.equal(savedMetadata.tiandao_memory.stateLedger.time, '午时');
            assert.equal(engine.getStateLedgerCursor(savedMetadata.tiandao_memory).round, 1);
            assert.equal(h.api.getPendingSummarySave(), null);
            assert.equal(savedMetadata.suwei_memory_recovery_v1.length, 1);
        }
        assert.equal(fetch.mock.callCount(), 1);
    });
}

test('manual embedded state retains the initial ledger and rejects an obsolete base', async () => {
    const { h, ctx, memory } = liveModeHarness('main_response', { autoSummarizePerTurn: false });
    appendLiveRound(h, ctx, 1, { version: 1, baseRound: 0, changes: { time: '午时' } });
    assert.equal(await h.api.reorganizeCurrentRoundState(), true);
    assert.equal(await h.api.reorganizeCurrentRoundState(), true);
    assert.equal(memory.stateLedger.characters.旅人.location, '城门');
    appendLiveRound(h, ctx, 2, { version: 1, baseRound: 1, changes: { time: '午后' } });
    assert.equal(await h.api.reorganizeCurrentRoundState(), true);
    ctx.chat[3].mes = ctx.chat[3].mes.replace('"baseRound":1', '"baseRound":0').replace('午后', '夜晚');
    h.api.invalidateRoundIndexCache(ctx.chat);
    assert.equal(await h.api.reorganizeCurrentRoundState(), false);
    assert.equal(memory.stateLedger.time, '午后');
});

test('replaying the latest embedded state does not repeat a transfer or clothing removal', async () => {
    const { h, ctx, memory } = liveModeHarness('main_response', { autoSummarizePerTurn: false });
    memory.stateLedger.characters.旅人.inventory = ['铜钥匙'];
    memory.stateLedger.characters.旅人.wear = '黑色外袍、白衬衫';
    memory.stateLedger.characters.阿斯塔 = { location: '城门', inventory: [] };
    appendLiveRound(h, ctx, 1, { version: 1, baseRound: 0, changes: { time: '清晨' } });
    assert.equal(await h.api.reorganizeCurrentRoundState(), true);
    appendLiveRound(h, ctx, 2, { version: 1, baseRound: 1, changes: { characters: {
        旅人: { inventoryRemove: ['铜钥匙'], wear: '白衬衫', removedItemsLockAdd: ['黑色外袍：椅背上'] },
        阿斯塔: { inventoryAdd: ['铜钥匙'] },
    } } });
    assert.equal(await h.api.reorganizeCurrentRoundState(), true);
    const once = structuredClone(memory.stateLedger);
    assert.deepEqual(once.characters.旅人.inventory, []);
    assert.deepEqual(once.characters.阿斯塔.inventory, ['铜钥匙']);
    assert.deepEqual(once.characters.旅人.removedItemsLock, ['黑色外袍：椅背上']);
    assert.equal(await h.api.reorganizeCurrentRoundState(), true);
    assert.deepEqual(structuredClone(memory.stateLedger), once);
    assert.equal(engine.getStateLedgerAtMessage(memory, 1).ledger.characters.旅人.inventory[0], '铜钥匙');
});

test('state reorganization expands to the available grouped baseline and preserves grouped story text', async t => {
    const { h, ctx, memory } = liveModeHarness('with_summary', { autoSummarizePerTurn: false });
    appendLiveRound(h, ctx, 1);
    appendLiveRound(h, ctx, 2);
    ctx.chat[3].mes = '旅人抵达山下。';
    h.api.invalidateRoundIndexCache(ctx.chat);
    memory.archivePool = [{ id: 'grouped', level: 0, startMessageId: 0, endMessageId: 3,
        roundRange: '1-2', text: '完整保留的两轮手改剧情', postStateSnapshot: structuredClone(memory.stateLedger) }];
    memory.levels[0] = structuredClone(memory.archivePool);
    memory.lastProcessedRound = 2;
    memory.lastProcessedMessageId = 3;
    h.setConfirm(message => { assert.match(message, /第 0 轮快照.*第 1–2 轮原文/); return true; });
    const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body);
        assert.match(body.messages[0].content, /baseRound 必须为 0/);
        assert.match(body.messages[1].content, /剧情1/);
        assert.match(body.messages[1].content, /旅人抵达山下/);
        return stateResponse({ characters: { 旅人: { importance: 'core', importanceReason: '持续参与主线探索', location: '山下' } } });
    });
    assert.equal(await h.api.reorganizeCurrentRoundState(), true, h.messages.join(' '));
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(memory.stateLedger.characters.旅人.location, '山下');
    assert.equal(memory.archivePool[0].text, '完整保留的两轮手改剧情');
    assert.equal(memory.levels[0][0].postStateSnapshot.characters.旅人.location, '山下');
});

test('state reorganization refuses a missing historical baseline before making a paid request', async t => {
    const { h, ctx, memory } = liveModeHarness('independent', { autoSummarizePerTurn: false });
    appendLiveRound(h, ctx, 1);
    appendLiveRound(h, ctx, 2);
    memory.stateSync = { version: 1, base: { endMessageId: 3, round: 2, ledger: structuredClone(memory.stateLedger) }, entries: [] };
    const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('missing baseline must not call API'); });
    assert.equal(await h.api.reorganizeCurrentRoundState(), false);
    assert.equal(fetch.mock.callCount(), 0);
    assert.match(h.messages.at(-1), /缺少可用的历史状态快照/);
});

for (const change of ['stop', 'chat', 'source', 'ledger', 'settings', 'new reply']) {
    test('manual state reorganization discards a response after ' + change + ' changes', async t => {
        const { h, ctx, memory } = liveModeHarness('with_summary', { autoSummarizePerTurn: false });
        appendLiveRound(h, ctx, 1);
        const fetch = t.mock.method(globalThis, 'fetch', async () => {
            if (change === 'stop') h.api.requestSummaryTaskStop();
            if (change === 'chat') h.switchTo(makeContext('b'));
            if (change === 'source') ctx.chat[1].mes = '原文已编辑';
            if (change === 'ledger') memory.stateLedger.characters.旅人.location = '人工修正地点';
            if (change === 'settings') ctx.extensionSettings['tiandao-memory-engine'].stateUpdateMode = 'main_response';
            if (change === 'new reply') appendLiveRound(h, ctx, 2);
            return stateResponse({ time: '不应生效' });
        });
        assert.equal(await h.api.reorganizeCurrentRoundState(), false);
        assert.equal(fetch.mock.callCount(), 1);
        assert.equal(memory.stateLedger.time, '清晨');
        assert.equal(engine.getStateLedgerCursor(memory).round, 0);
        assert.equal(memory.stateLedger.characters.旅人.location, change === 'ledger' ? '人工修正地点' : '城门');
        assert.equal(ctx.chatMetadata.suwei_memory_recovery_v1, undefined);
        assert.equal(h.api.getPendingSummarySave(), null);
    });
}

test('summary and state reorganization read persona, character card and activated world info unless disabled', async t => {
    const h = harness({ events: true }), ctx = h.current();
    Object.assign(ctx.extensionSettings['tiandao-memory-engine'], {
        apiUrl: 'https://fixture.invalid/v1',
        apiKey: 'fixture',
        model: 'test',
        summaryRetryCount: 0,
    });
    ctx.name1 = '维安诺';
    ctx.name2 = '阿斯塔';
    ctx.characters = [{
        avatar: 'test.png',
        name: '阿斯塔',
        description: '{{user}}与{{char}}均为男性。',
        personality: '冷静',
        scenario: '大教堂',
    }];
    ctx.powerUserSettings = { persona_description: '{{user}}是男性审判官，{{char}}称其大人。' };
    ctx.chat = [
        { is_user: true, name: '维安诺', mes: '我推开告解室的门。' },
        { is_user: false, name: '阿斯塔', mes: '他低声问候：「大人。」' },
    ];
    ctx.chatMetadata.tiandao_memory = engine.createEmptyMemoryData();
    await h.emit('WORLD_INFO_ACTIVATED', [
        { uid: 'w1', key: ['告解室'], comment: '专属告解室', content: '中央大教堂内的专属告解室。' },
    ]);
    const bodies = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body);
        bodies.push(body);
        const userText = body.messages.at(-1).content;
        const payload = userText.includes('【状态快照】')
            ? { version: 1, baseRound: 0, changes: { characters: { 维安诺: { location: '专属告解室' } } } }
            : {
                l0_summary: '维安诺进入专属告解室，阿斯塔称维安诺为大人。',
                keywords: ['告解室'],
                stateLedger: {
                    time: '深夜',
                    characters: {
                        维安诺: { location: '专属告解室' },
                        阿斯塔: { location: '专属告解室', addressing: '阿斯塔称维安诺「大人」' },
                    },
                },
            };
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }));
    });

    await h.api.organizeStoryMemory();
    assert.equal(bodies.length, 1);
    assert.match(bodies[0].messages[1].content, /维安诺是男性审判官/);
    assert.match(bodies[0].messages[1].content, /维安诺与阿斯塔均为男性/);
    assert.match(bodies[0].messages[1].content, /中央大教堂内的专属告解室/);

    await h.api.reorganizeCurrentRoundState();
    assert.equal(bodies.length, 2);
    assert.match(bodies[1].messages[1].content, /维安诺是男性审判官/);

    ctx.extensionSettings['tiandao-memory-engine'].includeHostContext = false;
    await h.api.reorganizeCurrentRoundState();
    assert.equal(bodies.length, 3);
    assert.doesNotMatch(bodies[2].messages[1].content, /维安诺是男性审判官|中央大教堂内的专属告解室/);
});
