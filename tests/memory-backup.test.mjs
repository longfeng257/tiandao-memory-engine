import "./fixtures/tavern-host.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import * as backup from "../memory-backup.js";
import * as engine from "../memory-engine.js";
import * as todoMemory from "../todo-memory.js";
import * as recovery from "../recovery-store.js";
import * as hostPersistence from "../host-persistence.js";
import * as history from "../history-builder.js";
import * as visibility from "../native-visibility.js";
import * as bridge from "../prompt-bridge.js";
import * as hostPrompt from "../host-prompt.js";
import { createSummaryTaskGate } from "../task-gate.js";

const RECOVERY_KEY = "suwei_memory_recovery_v1";
const source = (await readFile(new URL("../index.js", import.meta.url), "utf8"))
    .replace(/^import[\s\S]*?;\r?\n/gm, "")
    .split("(async function initTiandaoMemoryExtension()")[0];
const makeChat = (reply = "门开了") => [{ is_user: true, mes: "拿出钥匙" }, { is_user: false, mes: reply }];
const makeMemory = (time = "清晨") => {
    const memory = engine.createEmptyMemoryData();
    memory.stateLedger.time = time;
    return memory;
};
const makeEntry = () => ({ level: 0, id: "entry", text: "门开了", roundRange: "1", startMessageId: 0, endMessageId: 1 });
const makeGrowth = (count, start = 0) => Array.from({ length: count }, (_, index) => ({
    key: "判断-" + (start + index), dimension: "cognition", target: "",
    state: "在方面 " + (start + index) + " 先核实依据", evidence: "明确承诺核对相关事实。", sourceRound: 1,
}));

function makeHarness({ readsThrow = false, readbackUnavailable = false } = {}) {
    function makeContext(chatId = "test") {
        return {
            chatId, characterId: 0, characters: [{ avatar: "test.png" }],
            chat: makeChat(), name1: "旅人", name2: "守卫",
            chatMetadata: { tiandao_memory: makeMemory() },
            getRequestHeaders: () => ({ "X-CSRF-Token": "stub" }),
        };
    }

    let ctx = makeContext();
    const saves = [], readbacks = [], confirmations = [], statuses = [], readers = [], downloads = [];
    const nodes = new Map([["tiandao_recovery_select", { value: "" }]]);
    let decide = () => true;
    let persist = () => true;
    let refresh = () => {};
    let recoveryCreates = 0;
    const persisted = new Map();
    const startIn = value => {
        ctx = value;
        value.saveMetadata = async () => {
            const candidate = JSON.parse(JSON.stringify(value.chatMetadata));
            saves.push(candidate);
            if (!await persist(candidate)) return false;
            persisted.set(value.chatId, candidate);
            return true;
        };
        return ctx;
    };
    startIn(ctx);
    class Reader {
        constructor() { readers.push(this); }
        readAsText() { if (readsThrow) throw Error("read unavailable"); }
        load(result) { this.result = result; return this.onload(); }
    }
    const scope = vm.createContext({
        ...engine, ...todoMemory, ...recovery, ...backup, ...hostPersistence, ...history, ...visibility, ...bridge, ...hostPrompt, createSummaryTaskGate, Blob, AbortController,
        createRecoveryPoint: (...args) => { recoveryCreates++; return recovery.createRecoveryPoint(...args); },
        window: {}, SillyTavern: { getContext: () => ctx },
        document: {
            getElementById: id => nodes.get(id) || null,
            createElement: tag => {
                assert.equal(tag, "a");
                return { click() { downloads.push({ name: this.download }); } };
            },
        },
        URL: {
            createObjectURL(blob) { scope.exportedBlob = blob; return "blob:stub"; },
            revokeObjectURL() {},
        },
        FileReader: Reader,
        confirm: message => { confirmations.push(message); return decide(message); },
        fetch: async (url, request) => {
            assert.equal(url, "/api/chats/get");
            readbacks.push(JSON.parse(request.body));
            if (readbackUnavailable) throw Error("readback unavailable");
            return { ok: true, json: async () => [{ chat_metadata: persisted.get(readbacks.at(-1).file_name) }] };
        },
        setTimeout: () => 1, clearTimeout() {}, console,
        statuses, preview: () => refresh(),
    });
    vm.runInContext(source + `
        updateStatusBar = (text, isError) => statuses.push({ text, isError: Boolean(isError) });
        renderRecoveryPoints = () => {};
        updateFloatingWidgetUI = () => {};
        renderStoryTimeline = () => {};
        refreshPromptInjection = async () => preview();
        globalThis.api = {
            checkpointBeforeChange, clearCurrentChatMemory, deleteLedgerItem, updateTodoCompletion, updateMemoryPin,
            exportMemoryJson, exportSelectedRecovery, importMemoryJsonFile, restoreSelectedRecovery,
            saveStoryEntry: window.tiandaoSaveStoryEntry, memoryOperationBusy, requestSummaryTaskStop,
            retryPendingSummarySave, getPendingSummarySave, runRawVectorSync,
            testRawEmbedding: embed => { embedArchivedRawVectors = embed; },
            setEditing: (key, id) => { storyEditingKey = key; storyEditingId = id; },
            getEditing: () => ({ key: storyEditingKey, id: storyEditingId }),
            whenIdle: () => summaryQueue,
            testHierarchyBuild: build => { rebuildHierarchyLevelsFromL0 = build; },
        };
    `, scope);
    return {
        api: scope.api, saves, readbacks, confirmations, statuses, readers, nodes, downloads,
        recoveryCreates: () => recoveryCreates,
        context: () => ctx, alternateChat: makeContext, switchTo: startIn,
        setConfirm: callback => { decide = callback; }, setPersist: callback => { persist = callback; },
        setPreview: callback => { refresh = callback; },
        exportContents: async () => JSON.parse(await scope.exportedBlob.text()),
        async importText(text) { scope.api.importMemoryJsonFile({ size: Buffer.byteLength(text) }); await readers.at(-1).load(text); },
    };
}

function seedRecovery(ctx, chat = ctx.chat) {
    const point = recovery.createRecoveryPoint(makeMemory("凌晨"), chat, "既有备份", 100);
    ctx.chatMetadata[RECOVERY_KEY] = [point];
    return point;
}

test("versioned backups round trip with the export time and advisory chat signature", () => {
    const chatSignature = recovery.recoveryChatSignature(makeChat());
    const memory = makeMemory();
    const entry = { ...makeEntry(), postStateSnapshot: makeMemory("开门时").stateLedger, embedding: [1, 0], embeddingModel: "test", embeddingDimension: 2 };
    memory.levels[0].push(entry);
    memory.archivePool.push(entry);
    memory.stateSync = {
        version: 1, base: { round: 1, endMessageId: 1, ledger: memory.stateLedger }, lastError: null,
        entries: [{ round: 2, endMessageId: 3, postStateDelta: { t: "o", v: { time: { t: "v", v: "夜晚" } } } }],
    };
    engine.normalizeMemoryData(memory);
    const envelope = backup.createMemoryBackup(memory, chatSignature, 1_700_000_000_000);
    assert.equal(envelope.format, "suwei-memory");
    assert.equal(envelope.version, 1);
    assert.equal(envelope.exportedAt, 1_700_000_000_000);
    assert.equal(envelope.chatSignature, chatSignature);
    const text = JSON.stringify(envelope);
    const parsed = backup.parseMemoryBackup(text, chatSignature);
    assert.deepEqual(parsed, { memory, sourceVerified: true });
    assert.notEqual(parsed.memory.stateLedger, memory.stateLedger);
    assert.equal(backup.parseMemoryBackup(text, recovery.recoveryChatSignature(makeChat("门关上了"))).sourceVerified, false);
});

test("backups validate and round trip placed item lists in live and snapshot ledgers", () => {
    const memory = makeMemory();
    memory.stateLedger.characters = { 旅人: {
        named: true,
        inventory: ["铜钥匙：随身携带"],
        placedItems: ["黄铜提灯：炼金室墙柱铁钩"],
        removedItemsLock: [],
    } };
    memory.stateSync = {
        version: 1,
        base: { round: 1, endMessageId: 1, ledger: structuredClone(memory.stateLedger) },
        entries: [],
        lastError: null,
    };
    const parsed = backup.parseMemoryBackup(JSON.stringify(backup.createMemoryBackup(memory, "placed-items", 10)), "placed-items");
    assert.deepEqual(parsed.memory.stateLedger.characters.旅人.placedItems, ["黄铜提灯：炼金室墙柱铁钩"]);
    assert.deepEqual(parsed.memory.stateSync.base.ledger.characters.旅人.placedItems, ["黄铜提灯：炼金室墙柱铁钩"]);

    const invalid = structuredClone(memory);
    invalid.stateLedger.characters.旅人.placedItems = [{}];
    assert.throws(() => backup.parseMemoryBackup(JSON.stringify(invalid), ""), /stateLedger.*placedItems|placedItems/);

    const malformedDelta = { t: "o", v: { characters: { t: "o", v: {
        旅人: { t: "o", v: { placedItems: { t: "v", v: [{}] } } },
    } } } };
    const invalidArchiveDelta = structuredClone(memory);
    invalidArchiveDelta.archivePool = [{ ...makeEntry(), postStateDelta: malformedDelta }];
    assert.throws(() => backup.parseMemoryBackup(JSON.stringify(invalidArchiveDelta), ""), /placedItems/);

    const invalidLiveDelta = structuredClone(memory);
    invalidLiveDelta.stateSync = {
        version: 1,
        base: { round: 0, endMessageId: -1, ledger: structuredClone(memory.stateLedger) },
        entries: [{ round: 1, endMessageId: 1, postStateDelta: malformedDelta }],
        lastError: null,
    };
    assert.throws(() => backup.parseMemoryBackup(JSON.stringify(invalidLiveDelta), ""), /placedItems/);
});

test('backups round trip accumulated growth beyond 100 in current, archived and live ledgers', () => {
    const memory = makeMemory();
    const snapshots = [];
    for (let round = 1; round <= 2; round++) {
        const ledger = engine.mergeStateLedger(memory.stateLedger, { characters: {
            苏晚: { growth: makeGrowth(round === 1 ? 100 : 25, round === 1 ? 0 : 100) },
        } }, round);
        engine.recordStateLedger(memory, { endMessageId: round * 2 - 1, roundNumber: round }, ledger);
        snapshots.push(structuredClone(ledger));
        const item = { ...makeEntry(), id: "growth-" + round, roundRange: String(round),
            startMessageId: round * 2 - 2, endMessageId: round * 2 - 1,
            ...(round === 1 ? { postStateSnapshot: structuredClone(ledger) }
                : { postStateDelta: structuredClone(memory.stateSync.entries.at(-1).postStateDelta) }),
        };
        memory.levels[0].push(item);
        memory.archivePool.push(item);
        memory.lastProcessedRound = round;
        memory.lastProcessedMessageId = item.endMessageId;
    }
    const expected = snapshots[1].characters.苏晚.growth;
    assert.equal(expected.length, 125);
    const text = JSON.stringify(backup.createMemoryBackup(memory, "fictional-growth-fixture", 100));
    const parsed = backup.parseMemoryBackup(text, "fictional-growth-fixture");
    assert.equal(parsed.sourceVerified, true);
    assert.deepEqual(parsed.memory.stateLedger.characters.苏晚.growth, expected);
    assert.deepEqual(engine.resolveStateLedgerAfterEntry(parsed.memory, parsed.memory.archivePool[1]).characters.苏晚.growth, expected);
    assert.deepEqual(engine.getStateLedgerAtMessage(parsed.memory, 1).ledger.characters.苏晚.growth, snapshots[0].characters.苏晚.growth);
    const archiveOnly = JSON.parse(text).memory;
    archiveOnly.stateSync = null;
    const restoredArchive = backup.parseMemoryBackup(JSON.stringify(archiveOnly), "").memory;
    assert.deepEqual(engine.resolveStateLedgerAfterEntry(restoredArchive, restoredArchive.archivePool[1]).characters.苏晚.growth, expected);
    const again = backup.parseMemoryBackup(JSON.stringify(backup.createMemoryBackup(parsed.memory, "fictional-growth-fixture", 101)), "fictional-growth-fixture");
    assert.deepEqual(again.memory.stateLedger.characters.苏晚.growth, expected);
});

test("strict backup validation checks malformed growth after entry 100 in every stored ledger", () => {
    const facts = makeGrowth(125);
    const valid = { ...facts.at(-1), key: "尾部判断" };
    const invalid = [null, [], {},
        { ...valid, key: "" }, { ...valid, key: 7 },
        { ...valid, dimension: "unknown" }, { ...valid, dimension: ["cognition"] },
        { ...valid, state: " " }, { ...valid, state: {} },
        { ...valid, evidence: "" }, { ...valid, evidence: [] },
        { ...valid, target: null }, { ...valid, target: 7 },
        { ...valid, dimension: "relationship", target: "" },
        { ...valid, execute: "unsupported" },
        { ...valid, sourceRound: -1 }, { ...valid, sourceRound: 1.5 },
        { ...valid, sourceRound: "2" }, { ...valid, sourceRound: Number.MAX_SAFE_INTEGER + 1 },
    ];
    const stores = [
        (memory, ledger) => { memory.stateLedger = ledger; },
        (memory, ledger) => { memory.archivePool = [{ ...makeEntry(), postStateSnapshot: ledger }]; },
        (memory, ledger) => { memory.levels[0] = [{ ...makeEntry(), postStateSnapshot: ledger }]; },
        (memory, ledger) => { memory.stateSync = { version: 1, base: { round: 0, endMessageId: -1, ledger }, entries: [] }; },
        (memory, ledger) => { memory.stateSync = { version: 1, base: { round: 0, endMessageId: -1, ledger: {} },
            entries: [{ round: 1, endMessageId: 1, postStateSnapshot: ledger }] }; },
    ];
    for (const store of stores) {
        const validMemory = makeMemory();
        store(validMemory, { characters: { 苏晚: { growth: facts } } });
        assert.doesNotThrow(() => backup.parseMemoryBackup(JSON.stringify(validMemory), ""));
        for (const tail of invalid) {
            const memory = makeMemory();
            store(memory, { characters: { 苏晚: { growth: [...facts, tail] } } });
            assert.throws(() => backup.parseMemoryBackup(JSON.stringify(memory), ""), /角色成长|sourceRound/);
        }
    }
    for (const fields of [{ importance: "invalid" }, { importanceReason: [] }, { named: "yes" },
        { location: 7 }, { inventory: [{}] }, { present: "yes" }, { lastSeenRound: -1 }]) {
        const memory = makeMemory();
        memory.stateLedger.characters.苏晚 = { growth: facts, ...fields };
        assert.throws(() => backup.parseMemoryBackup(JSON.stringify(memory), ""));
    }
});

test("legacy bare memory keeps omitted defaults and remains source-unverified", () => {
    const text = '\uFEFF' + JSON.stringify({ version: 3, levels: { 0: [{ roundRange: "1", text: "旧归档" }] },
        stateLedger: { time: "夜晚", todosAndPromises: ["归还钥匙", { title: "守夜" }] } });
    const parsed = backup.parseMemoryBackup(text, "");
    assert.equal(parsed.sourceVerified, false);
    assert.equal(parsed.memory.version, 4);
    assert.equal(parsed.memory.levels[0][0].text, "旧归档");
    assert.deepEqual(parsed.memory.stateLedger.todosAndPromises.map(todo => todo.text), ["归还钥匙", "守夜"]);
});

test("a merge failure diagnostic survives reload, JSON backup and a recovery point", async t => {
    const memory = makeMemory();
    const chat = Array.from({ length: 16 }, (_, index) => ({ is_user: index % 2 === 0, mes: "虚构剧情" + index }));
    const entries = Array.from({ length: 8 }, (_, index) => ({
        id: "round-" + index, level: 0, roundRange: String(index + 1),
        startMessageId: index * 2, endMessageId: index * 2 + 1, text: "十月十四日，甲核对第" + (index + 1) + "批货物。",
    }));
    memory.levels[0] = entries;
    memory.archivePool = [...entries];
    engine.normalizeMemoryData(memory);
    t.mock.method(globalThis, "fetch", async () => { throw Error("fixture merge unavailable"); });
    const result = await engine.checkAndCascadeMerge({ ...engine.DEFAULT_SETTINGS, apiUrl: "https://example.invalid/v1",
        apiKey: "test", model: "test", mergeChunkSize: 2 }, memory, { recoverMergeErrors: true });
    assert.equal(result.status, "failed");
    assert.equal(memory.lastMergeError.level, 1);
    const error = structuredClone(memory.lastMergeError);
    assert.deepEqual(engine.normalizeMemoryData(JSON.parse(JSON.stringify(memory))).lastMergeError, error);
    const signature = recovery.recoveryChatSignature(chat);
    const parsed = backup.parseMemoryBackup(JSON.stringify(backup.createMemoryBackup(memory, signature, 100)), signature);
    assert.deepEqual(parsed.memory.lastMergeError, error);
    const point = recovery.createRecoveryPoint(memory, chat, "合并失败前后恢复", 100);
    assert.deepEqual(recovery.restoreRecoveryPoint(point, chat).lastMergeError, error);
    parsed.memory.levels[0][0].text = "十月十五日，甲更正了货物清单。";
    engine.reconcileMergeError(parsed.memory);
    assert.equal(parsed.memory.lastMergeError, null);
});

test("malformed envelope, memory levels, ledger, archive and state changes are rejected", () => {
    const signature = recovery.recoveryChatSignature(makeChat());
    const valid = backup.createMemoryBackup(makeMemory(), signature, 100);
    const cases = [
        [{ ...valid, format: "other" }, /标识/],
        [{ ...valid, version: 2 }, /版本/],
        [{ ...valid, exportedAt: "yesterday" }, /导出时间/],
        [{ ...valid, chatSignature: [] }, /来源签名/],
        [{ ...valid, memory: [] }, /记忆数据/],
        [{ ...makeMemory(), levels: [] }, /levels/],
        [{ ...makeMemory(), levels: { 4: [] } }, /层级/],
        [{ ...makeMemory(), levels: { 0: "bad" } }, /levels\.0/],
        [{ ...makeMemory(), levels: { 0: [{ ...makeEntry(), text: {} }] } }, /text/],
        [{ ...makeMemory(), levels: { 0: [{ ...makeEntry(), roundRange: "2-1" }] } }, /roundRange/],
        [{ ...makeMemory(), stateLedger: [] }, /stateLedger/],
        [{ ...makeMemory(), stateLedger: { characters: { A: [] } } }, /characters/],
        [{ ...makeMemory(), stateLedger: { characters: { A: { inventory: [{}] } } } }, /inventory/],
        [{ ...makeMemory(), stateLedger: { todosAndPromises: [7] } }, /todosAndPromises/],
        [{ ...makeMemory(), archivePool: {} }, /archivePool/],
        [{ ...makeMemory(), archivePool: [{ ...makeEntry(), startMessageId: 3 }] }, /消息范围/],
        [{ ...makeMemory(), archivePool: [{ ...makeEntry(), embedding: ["1"] }] }, /embedding/],
        [{ ...makeMemory(), archivePool: [{ ...makeEntry(), postStateDelta: { t: "o", v: [] } }] }, /postStateDelta/],
        [{ ...makeMemory(), stateSync: { version: 1, base: { round: 0, endMessageId: -1, ledger: {} }, entries: [null] } }, /stateSync\.entries/],
        [{ ...makeMemory(), lastMergeError: { level: 5, roundRange: "1-2", sourceSignature: "fixture" } }, /lastMergeError/],
        [{ ...makeMemory(), lastMergeError: { level: 1, roundRange: "2-1", sourceSignature: "fixture" } }, /lastMergeError/],
        [{ ...makeMemory(), lastMergeError: { level: 1, roundRange: "1-2", sourceSignature: {} } }, /lastMergeError/],
    ];
    for (const [value, error] of cases) assert.throws(() => backup.parseMemoryBackup(JSON.stringify(value), signature), error);
});

test("import validation bounds nested data and aggregate entry count", () => {
    const invalid = [
        ['{"levels":{},"stateLedger":{"characters":{"__proto__":{}}}}', /不安全/],
        ['{"levels":{},"stateLedger":{},"lastProcessedRound":1e999}', /无效数字/],
        ['{"levels":{},"stateLedger":{},"unknown":' + '['.repeat(66) + '0' + ']'.repeat(66) + '}', /嵌套过深/],
        [JSON.stringify({ ...makeMemory(), levels: { 0: Array(50_000).fill(makeEntry()) }, archivePool: [makeEntry()] }), /50000/],
    ];
    for (const [text, error] of invalid) assert.throws(() => backup.parseMemoryBackup(text, ""), error);
});

test("invalid import never prompts, changes live metadata, or attempts persistence", async () => {
    const h = makeHarness();
    const ctx = h.context();
    seedRecovery(ctx);
    const previousMemory = ctx.chatMetadata.tiandao_memory;
    const previousPoints = ctx.chatMetadata[RECOVERY_KEY];
    await h.importText('{"levels":{"0":[null]},"stateLedger":{}}');
    assert.equal(h.confirmations.length, 0);
    assert.equal(h.saves.length, 0);
    assert.equal(ctx.chatMetadata.tiandao_memory, previousMemory);
    assert.equal(ctx.chatMetadata[RECOVERY_KEY], previousPoints);
    assert.match(h.statuses.at(-1).text, /导入记忆数据失败/);
});

for (const legacy of [true, false]) {
    test(`${legacy ? "legacy" : "other branch"} imports must explicitly confirm unverified source`, async () => {
        const h = makeHarness();
        const memory = makeMemory("黄昏");
        const text = JSON.stringify(legacy ? memory : backup.createMemoryBackup(memory, recovery.recoveryChatSignature(makeChat("门关了"))));
        h.setConfirm(message => { assert.match(message, /来源未验证/); return false; });
        await h.importText(text);
        assert.equal(h.saves.length, 0);
        assert.equal(Object.hasOwn(h.context().chatMetadata, RECOVERY_KEY), false);
        h.setConfirm(message => { assert.match(message, /来源未验证/); return true; });
        await h.importText(text);
        assert.equal(h.saves.length, 1);
        assert.equal(h.context().chatMetadata.tiandao_memory.stateLedger.time, "黄昏");
        assert.equal(h.context().chatMetadata[RECOVERY_KEY].length, 1);
    });
}

test("current downloads sign current raw chat and recovery downloads keep the point signature", async () => {
    const h = makeHarness();
    const ctx = h.context();
    const point = seedRecovery(ctx, makeChat("另一个分支"));
    h.api.exportMemoryJson();
    const current = await h.exportContents();
    assert.equal(current.chatSignature, recovery.recoveryChatSignature(ctx.chat));
    assert.equal(current.memory.stateLedger.time, "清晨");
    h.nodes.get("tiandao_recovery_select").value = point.id;
    h.api.exportSelectedRecovery();
    const saved = await h.exportContents();
    assert.equal(saved.chatSignature, point.chatSignature);
    assert.notEqual(saved.chatSignature, current.chatSignature);
    assert.equal(saved.memory.stateLedger.time, "凌晨");
    assert.match(h.downloads.at(-1).name, /^suwei_backup_/);
});

test("file readers report errors, cancellation and synchronous read failure without saving", () => {
    const h = makeHarness();
    h.api.importMemoryJsonFile({ size: 100 });
    h.readers[0].error = Error("read unavailable");
    h.readers[0].onerror();
    assert.match(h.statuses.at(-1).text, /读取记忆文件失败/);
    h.api.importMemoryJsonFile({ size: 100 });
    h.readers[1].onabort();
    assert.match(h.statuses.at(-1).text, /已取消读取/);
    assert.equal(h.saves.length, 0);
    const unable = makeHarness({ readsThrow: true });
    unable.api.importMemoryJsonFile({ size: 100 });
    assert.match(unable.statuses.at(-1).text, /读取记忆文件失败/);
    unable.api.importMemoryJsonFile({ size: backup.MAX_IMPORT_FILE_BYTES + 1 });
    assert.match(unable.statuses.at(-1).text, /20MB/);
    assert.equal(unable.readers.length, 1);
    assert.equal(unable.saves.length, 0);
});

test("same-ID chat reload aborts a pending file import", async () => {
    const h = makeHarness();
    const old = h.context();
    h.api.importMemoryJsonFile({ size: 100 });
    const next = h.switchTo(h.alternateChat(old.chatId));
    await h.readers[0].load(JSON.stringify(makeMemory("傍晚")));
    assert.equal(h.confirmations.length, 0);
    assert.equal(h.saves.length, 0);
    assert.equal(next.chatMetadata.tiandao_memory.stateLedger.time, "清晨");
    assert.match(h.statuses.at(-1).text, /已切换聊天/);
});

test("checkpoint rollback restores the old recovery list including evicted points", () => {
    const h = makeHarness();
    const ctx = h.context();
    const original = [0, 1, 2].map(i => recovery.createRecoveryPoint(makeMemory(), ctx.chat, String(i), i));
    ctx.chatMetadata[RECOVERY_KEY] = original;
    const checkpoint = h.api.checkpointBeforeChange("测试");
    assert.equal(checkpoint.metadata, ctx.chatMetadata);
    assert.equal(checkpoint.created, false);
    assert.equal(ctx.chatMetadata[RECOVERY_KEY], original, 'preparing a checkpoint must not evict a saved point');
    assert.equal(checkpoint.stage(), true);
    assert.equal(checkpoint.created, true);
    assert.notEqual(checkpoint.metadata[RECOVERY_KEY][0], original[0]);
    checkpoint.rollback();
    checkpoint.rollback();
    assert.equal(ctx.chatMetadata[RECOVERY_KEY], original);
});

const replacement = {
    import: async h => {
        const signature = recovery.recoveryChatSignature(h.context().chat);
        await h.importText(JSON.stringify(backup.createMemoryBackup(makeMemory("夜晚"), signature)));
        assert.doesNotMatch(h.confirmations[0], /来源未验证/);
    },
    clear: h => h.api.clearCurrentChatMemory(),
    restore: h => h.api.restoreSelectedRecovery(),
};

for (const [name, run] of Object.entries(replacement)) {
    test(`${name} rolls back both metadata fields when save fails`, async () => {
        const h = makeHarness();
        const { chatMetadata: metadata } = h.context();
        h.nodes.get("tiandao_recovery_select").value = seedRecovery(h.context()).id;
        const { tiandao_memory: before, [RECOVERY_KEY]: points } = metadata;
        h.setPersist(() => false);
        await run(h);
        assert.equal(metadata.tiandao_memory, before);
        assert.equal(metadata[RECOVERY_KEY], points);
        assert.equal(h.api.memoryOperationBusy(), false);
        assert.equal(h.saves.length, 1);
        assert.equal(h.saves[0][RECOVERY_KEY].length, 2);
        assert.match(h.statuses.at(-1).text, /失败/);
    });

    test(`${name} keeps verified changes when preview refresh fails`, async () => {
        const h = makeHarness();
        const { chatMetadata: metadata } = h.context();
        h.nodes.get("tiandao_recovery_select").value = seedRecovery(h.context()).id;
        const { tiandao_memory: before } = metadata;
        h.setPreview(() => { throw Error("preview unavailable"); });
        await run(h);
        assert.notEqual(metadata.tiandao_memory, before);
        assert.equal(metadata[RECOVERY_KEY].length, 2);
        assert.equal(h.saves.length, 1);
        assert.equal(h.readbacks.length, 1);
        assert.match(h.statuses.at(-1).text, /恢复点已保存.*刷新注入失败.*preview unavailable/);
    });
}

test("unverified persistence rolls back newly created recovery metadata and absent memory", async () => {
    const h = makeHarness({ readbackUnavailable: true });
    const { chatMetadata: metadata } = h.context();
    delete metadata.tiandao_memory;
    await h.api.clearCurrentChatMemory();
    assert.equal(Object.hasOwn(metadata, "tiandao_memory"), false);
    assert.equal(Object.hasOwn(metadata, RECOVERY_KEY), false);
    assert.match(h.statuses.at(-1).text, /无法确认宿主保存结果/);
});

test("oversized memory can continue without claiming an automatic recovery point", async () => {
    const h = makeHarness();
    const old = h.context().chatMetadata;
    old.tiandao_memory.farHistory.text = "a".repeat(4_000_001);
    seedRecovery(h.context());
    const points = old[RECOVERY_KEY];
    await h.api.clearCurrentChatMemory();
    assert.equal(old[RECOVERY_KEY], points);
    assert.equal(old.tiandao_memory.stateLedger.time, "未知时间");
    assert.match(h.confirmations.at(-1), /不会生成自动恢复点/);
    assert.match(h.statuses.at(-1).text, /本次未生成自动恢复点/);
    assert.doesNotMatch(h.statuses.at(-1).text, /恢复点已保存/);
});

test("invalid oversized legacy memory survives a failed clear without normalization loss", async () => {
    const h = makeHarness();
    const metadata = h.context().chatMetadata;
    metadata.tiandao_memory.farHistory = {
        text: "a".repeat(4_000_001), earliestRound: 0, latestRound: 0, updatedAt: 7,
        segments: [{ text: "malformed segment retained", earliestRound: 3, latestRound: 2 }],
    };
    const original = metadata.tiandao_memory;
    const before = JSON.stringify(original);
    h.setPersist(() => false);
    await h.api.clearCurrentChatMemory();
    assert.equal(metadata.tiandao_memory, original);
    assert.equal(JSON.stringify(metadata.tiandao_memory), before);
    assert.match(h.statuses.at(-1).text, /清空记忆失败/);
});

for (const edit of ["todo", "inventory", "pin", "L0", "rebuilt L0"]) {
    test(`${edit} edits restore the prior memory and recovery list on save failure`, async () => {
        const h = makeHarness();
        const ctx = h.context();
        seedRecovery(ctx);
        const previousPoints = ctx.chatMetadata[RECOVERY_KEY];
        const memory = ctx.chatMetadata.tiandao_memory;
        memory.stateLedger.characters.旅人 = { inventory: ["钥匙"] };
        memory.stateLedger.todosAndPromises = [{ id: "task", text: "归还钥匙", completed: false }];
        const item = makeEntry();
        memory.levels[0] = [item];
        memory.archivePool = [item];
        if (edit === "rebuilt L0") memory.levels[1] = [{ level: 1, roundRange: "1", text: "城门阶段" }];
        engine.normalizeMemoryData(memory);
        const before = JSON.parse(JSON.stringify(memory));
        h.setPersist(() => false);
        if (edit === "todo") await h.api.updateTodoCompletion("task", true);
        else if (edit === "inventory") await h.api.deleteLedgerItem("旅人", "inventory", 0);
        else if (edit === "pin") await h.api.updateMemoryPin(0);
        else {
            h.nodes.set("tiandao_story_page_timeline", { querySelector: () => ({ value: "新剧情" }) });
            h.api.testHierarchyBuild(async (_settings, editedMemory) => ({
                levels: { ...editedMemory.levels, 1: [{ level: 1, roundRange: "1", text: "新城门阶段" }] },
                farHistory: editedMemory.farHistory, pendingFarHistory: editedMemory.pendingFarHistory,
                fadedHistory: editedMemory.fadedHistory,
            }));
            await h.api.saveStoryEntry(0, 0);
            await h.api.whenIdle();
        }
        assert.equal(ctx.chatMetadata[RECOVERY_KEY], previousPoints);
        assert.deepEqual(JSON.parse(JSON.stringify(memory)), before);
        assert.equal(h.api.memoryOperationBusy(), edit === "rebuilt L0");
        assert.equal(h.saves.length, 1);
        if (edit === "rebuilt L0") {
            assert.equal(h.api.getPendingSummarySave().kind, "merge");
            assert.equal(memory.lastSummaryError, null);
            h.setPersist(() => true);
            assert.equal(await h.api.retryPendingSummarySave(), true);
            assert.equal(memory.levels[0][0].text, "新剧情");
            assert.equal(memory.levels[1][0].text, "新城门阶段");
            assert.equal(h.api.getPendingSummarySave(), null);
            assert.equal(ctx.chatMetadata[RECOVERY_KEY].length, previousPoints.length + 1);
        }
    });
}

test("cancelling a delayed story rebuild leaves live memory and recovery metadata untouched", async () => {
    const h = makeHarness();
    const ctx = h.context();
    const memory = ctx.chatMetadata.tiandao_memory;
    const item = makeEntry();
    memory.levels[0] = [item];
    memory.archivePool = [item];
    memory.levels[1] = [{ level: 1, roundRange: "1", text: "原阶段" }];
    seedRecovery(ctx);
    const points = ctx.chatMetadata[RECOVERY_KEY];
    h.nodes.set("tiandao_story_page_timeline", { querySelector: () => ({ value: "新剧情" }) });
    let release;
    let start;
    const started = new Promise(resolve => { start = resolve; });
    h.api.testHierarchyBuild((_settings, draft) => new Promise(resolve => {
        assert.equal(draft.levels[0][0].text, "新剧情");
        release = () => resolve({ levels: draft.levels });
        start();
    }));
    const pending = h.api.saveStoryEntry(0, 0);
    await started;
    assert.equal(ctx.chatMetadata.tiandao_memory, memory);
    assert.equal(memory.levels[0][0].text, "门开了");
    assert.equal(ctx.chatMetadata[RECOVERY_KEY], points);
    h.api.requestSummaryTaskStop();
    release();
    await pending;
    assert.equal(h.saves.length, 0);
    assert.equal(ctx.chatMetadata[RECOVERY_KEY], points);
    assert.equal(h.api.memoryOperationBusy(), false);
    assert.match(h.statuses.at(-1).text, /本次修改未保存/);
});

for (const cancel of [false, true]) {
    test(cancel ? "a rebuilt edit can be cancelled while waiting for raw vectors without replacing live memory"
        : "a rebuilt edit waits for an in-flight raw-vector replacement and saves the latest vectors", async () => {
        const h = makeHarness(), ctx = h.context(), memory = ctx.chatMetadata.tiandao_memory;
        const item = makeEntry();
        memory.levels[0] = [item];
        memory.archivePool = [item];
        memory.levels[1] = [{ level: 1, roundRange: "1", text: "原阶段" }];
        ctx.extensionSettings = { "tiandao-memory-engine": { ...engine.DEFAULT_SETTINGS,
            vectorRawMemory: true, useEmbeddingApi: true, embeddingApiUrl: "https://example.invalid/v1",
            embeddingApiKey: "test", embeddingModel: "fixture" } };
        h.nodes.set("tiandao_story_page_timeline", { querySelector: () => ({ value: "新剧情" }) });
        const vector = { index: 0, sig: "fictional-source", model: "fixture", dim: 2, embedding: [1, 0] };
        let release, started;
        const embeddingStarted = new Promise(resolve => { started = resolve; });
        h.api.testRawEmbedding(async (_settings, target) => {
            started();
            await new Promise(resolve => { release = resolve; });
            target.rawVectors = [vector];
            return 1;
        });
        const embedding = h.api.runRawVectorSync(ctx.chat, memory);
        await embeddingStarted;
        let built;
        const rebuilt = new Promise(resolve => { built = resolve; });
        h.api.testHierarchyBuild(async (_settings, draft) => {
            built();
            return { levels: { ...draft.levels, 1: [{ level: 1, roundRange: "1", text: "新阶段" }] } };
        });
        const edit = h.api.saveStoryEntry(0, 0);
        await rebuilt;
        assert.equal(h.saves.length, 0, "the live memory object must not be replaced before embedding finishes");
        if (cancel) {
            h.api.requestSummaryTaskStop();
            await edit;
            assert.equal(h.saves.length, 0);
            assert.equal(ctx.chatMetadata.tiandao_memory, memory);
            assert.equal(memory.levels[0][0].text, "门开了");
            assert.equal(h.api.memoryOperationBusy(), false);
            release();
            await embedding;
            assert.deepEqual(memory.rawVectors, [vector]);
            return;
        }
        release();
        await embedding;
        await edit;
        await h.api.whenIdle();
        assert.equal(h.saves.length, 1);
        assert.equal(ctx.chatMetadata.tiandao_memory.levels[0][0].text, "新剧情");
        assert.deepEqual(JSON.parse(JSON.stringify(ctx.chatMetadata.tiandao_memory.rawVectors)), [vector]);
        assert.deepEqual(h.saves[0].tiandao_memory.rawVectors, [vector]);
    });
}

test("a pending merge save survives concurrent vectors and repeated persistence retries without rebuilding", async () => {
    const h = makeHarness(), ctx = h.context(), memory = ctx.chatMetadata.tiandao_memory;
    const item = makeEntry();
    memory.levels[0] = [item];
    memory.archivePool = [item];
    memory.levels[1] = [{ level: 1, roundRange: "1", text: "原阶段" }];
    h.nodes.set("tiandao_story_page_timeline", { querySelector: () => ({ value: "新剧情" }) });
    let rebuilds = 0;
    const vectors = [0, 1].map(index => ({ index, sig: "source-" + index, model: "fixture", dim: 2, embedding: [1, 0] }));
    h.api.testHierarchyBuild(async (_settings, draft) => {
        rebuilds++;
        memory.rawVectors.push(vectors[0]);
        return { levels: { ...draft.levels, 1: [{ level: 1, roundRange: "1", text: "新阶段" }] } };
    });
    h.setPersist(() => false);
    await h.api.saveStoryEntry(0, 0);
    await h.api.whenIdle();
    assert.equal(h.api.getPendingSummarySave().kind, "merge");
    memory.rawVectors.push(vectors[1]);
    assert.ok(h.api.getPendingSummarySave(), "a completed vector is not a change to the merge source");
    assert.equal(await h.api.retryPendingSummarySave(), false);
    assert.deepEqual(JSON.parse(JSON.stringify(memory.rawVectors)), vectors);
    assert.equal(memory.lastSummaryError, null);
    h.setPersist(() => true);
    assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(rebuilds, 1);
    assert.equal(memory.levels[0][0].text, "新剧情");
    assert.deepEqual(JSON.parse(JSON.stringify(memory.rawVectors)), vectors);
    assert.deepEqual(h.saves.at(-1).tiandao_memory.rawVectors, vectors);
    assert.equal(h.api.getPendingSummarySave(), null);
});

for (const level of [0, 1]) {
    test(`an oversized L${level} edit keeps input, memory and recovery points without starting work`, async t => {
        const h = makeHarness();
        const ctx = h.context();
        const memory = ctx.chatMetadata.tiandao_memory;
        const item = makeEntry();
        memory.levels[0] = [item];
        memory.archivePool = [item];
        memory.levels[1] = [{ id: "phase", level: 1, roundRange: "1", text: "城门阶段" }];
        engine.normalizeMemoryData(memory);
        seedRecovery(ctx);
        const points = ctx.chatMetadata[RECOVERY_KEY];
        const before = JSON.stringify(memory);
        const editor = { value: "甲".repeat(4001) };
        h.nodes.set("tiandao_story_page_timeline", { querySelector: () => editor });
        const editingId = level === 0 ? item.id : "phase";
        h.api.setEditing("editing", editingId);
        let rebuilds = 0;
        h.api.testHierarchyBuild(() => { rebuilds++; throw Error("不得重建"); });
        const calls = t.mock.method(globalThis, "fetch", () => { throw Error("不得调用模型"); });
        await h.api.saveStoryEntry(level, 0);
        await h.api.whenIdle();
        assert.equal(ctx.chatMetadata.tiandao_memory, memory);
        assert.equal(JSON.stringify(memory), before);
        assert.equal(ctx.chatMetadata[RECOVERY_KEY], points);
        assert.equal(editor.value.length, 4001);
        assert.deepEqual({ ...h.api.getEditing() }, { key: "editing", id: editingId });
        assert.equal(h.saves.length, 0);
        assert.equal(h.recoveryCreates(), 0);
        assert.equal(rebuilds, 0);
        assert.equal(calls.mock.callCount(), 0);
        assert.match(h.statuses.at(-1).text, /4000.*4001.*未保存/);
    });
}

test("an edit at the 4000-character limit survives save and reload verbatim", async t => {
    const h = makeHarness();
    const memory = h.context().chatMetadata.tiandao_memory;
    const item = makeEntry();
    memory.levels[0] = [item];
    memory.archivePool = [item];
    const text = " " + "甲".repeat(3997) + "。\n";
    assert.equal(text.length, engine.MAX_SUMMARY_SAVE_CHARS);
    h.nodes.set("tiandao_story_page_timeline", { querySelector: () => ({ value: text }) });
    const calls = t.mock.method(globalThis, "fetch", () => { throw Error("未合并的 L0 不调用模型"); });
    await h.api.saveStoryEntry(0, 0);
    const saved = h.context().chatMetadata.tiandao_memory;
    assert.equal(saved.levels[0][0].text, text);
    assert.equal(saved.archivePool[0].text, text);
    const reloaded = engine.normalizeMemoryData(JSON.parse(JSON.stringify(saved)));
    assert.equal(reloaded.levels[0][0].text, text);
    assert.equal(reloaded.archivePool[0].text, text);
    assert.equal(h.saves.length, 1);
    assert.equal(h.recoveryCreates(), 1);
    assert.equal(calls.mock.callCount(), 0);
});
