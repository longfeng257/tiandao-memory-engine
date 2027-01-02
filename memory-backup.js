import { normalizeFarHistory } from './far-history.js';
import { normalizeMemoryData, parseRoundRange } from "./memory-engine.js";
import { normalizeLongTermFacts, normalizeFactVectors } from "./long-term-memory.js";
import { normalizeCharacterMemory } from "./character-memory.js";
import { normalizeCharacterEvents } from './character-events.js';
import { normalizeSceneState } from './scene-journeys.js';
import { normalizeVariableAtPath, MAX_VARIABLE_KEYS } from './state-variables.js';
import { normalizePlaceNotes } from './place-memory.js';
import { validateTodo } from './todo-memory.js';
import { normalizeNarrativeNotes } from './narrative-memory.js';
import { normalizeRelationNotes } from './relationship-memory.js';
import { normalizeWorldNotes, normalizeWorldDecisions } from './world-story.js';
import { normalizeLiveArchiveSource } from './live-archive.js';

export const MAX_IMPORT_FILE_BYTES = 20 * 1024 * 1024;
const MAX_MEMORY_ENTRIES = 50_000;
const FORMAT = "suwei-memory";
const FORMAT_VERSION = 1;
const UNSAFE_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const owns = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isRecord = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string";
const isNonemptyText = value => isText(value) && value.trim().length > 0;
const isInt = (value, minimum = 0) => Number.isSafeInteger(value) && value >= minimum;
const isBoolean = value => typeof value === "boolean";
const isTextList = value => Array.isArray(value) && value.every(isText);

function requireValid(condition, field) {
    if (!condition) throw new Error(`${field} 格式无效`);
}

function optional(record, key, test, path) {
    if (owns(record, key)) requireValid(test(record[key]), `${path}.${key}`);
}

// JSON objects are detached, but unsafe keys and excessive nesting must be rejected before normalization.
function validateJsonTree(value, depth = 0) {
    if (depth > 64) throw new Error("记忆数据嵌套过深");
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("记忆数据包含无效数字");
    if (Array.isArray(value)) {
        for (const item of value) validateJsonTree(item, depth + 1);
    } else if (isRecord(value)) {
        for (const key of Object.keys(value)) {
            if (UNSAFE_KEYS.has(key)) throw new Error(`记忆数据包含不安全的字段名 ${key}`);
            validateJsonTree(value[key], depth + 1);
        }
    }
}

function validateLedger(value, path) {
    requireValid(isRecord(value), path);
    normalizeSceneState(value.sceneState, value.characters, true);
    optional(value, "time", isText, path);
    if (owns(value, "characters")) {
        requireValid(isRecord(value.characters), `${path}.characters`);
        for (const [name, info] of Object.entries(value.characters)) {
            const field = `${path}.characters[${name.slice(0, 100)}]`;
            requireValid(name.trim().length > 0 && name.length <= 100 && isRecord(info), field);
            for (const key of ["canonicalName", "location", "statusAndAction", "wear", "viewTarget"]) optional(info, key, isText, field);
            for (const key of ["aliases", "inventory", "placedItems", "removedItemsLock"]) optional(info, key, isTextList, field);
            for (const key of ["present", "viewTargetVisible", "storyNamesake"]) optional(info, key, isBoolean, field);
            for (const key of ["lastSeenRound", "viewSeenRound", "actionRound"]) optional(info, key, isInt, field);
            try {
                normalizeCharacterMemory(info, { strict: true, maxGrowthEntries: Infinity });
            } catch (error) {
                throw new Error(`${field}：${error.message}`);
            }
            for (const entry of info.growth || []) optional(entry, "sourceRound", isInt, `${field}.growth`);
        }
    }
    if (owns(value, "todosAndPromises")) {
        const field = `${path}.todosAndPromises`;
        requireValid(Array.isArray(value.todosAndPromises), field);
        for (const todo of value.todosAndPromises) {
            // 旧字符串、文本别名和正式记录使用同一套规则，避免读档时静默截断。
            try { validateTodo(todo); } catch (error) { throw new Error(field + '：' + error.message); }
        }
    }
}

function validateStateDelta(value, path, depth = 0, valuePath = []) {
    requireValid(isRecord(value) && depth <= 24, path);
    if (valuePath.length === 1 && valuePath[0] === 'sceneState') {
        requireValid(value.t !== 'o', path);
        if (value.t === 'v') normalizeSceneState(value.v, undefined, true);
    }
    if (valuePath[0] === 'characters' && valuePath[2] === 'variables') {
        try {
            normalizeVariableAtPath(value.t === 'v' ? value.v : {}, valuePath.slice(3), { strict: true });
            if (value.t === 'o') {
                const changes = Object.values(value.v || {});
                const removed = changes.filter(child => child?.t === 'd').length;
                requireValid(removed <= MAX_VARIABLE_KEYS && changes.length - removed <= MAX_VARIABLE_KEYS, '状态变量字段数量');
            }
        } catch (error) { throw new Error(`${path}.variables：${error.message}`); }
    }
    // 引擎按整组值保存数组，按对象回放会把旧待办列表变成空对象。
    if (valuePath.length === 1 && valuePath[0] === 'todosAndPromises') {
        requireValid(value.t !== 'o', `${path}.todosAndPromises`);
    }
    if (value.t === "d") {
        requireValid(!owns(value, "v"), path);
    } else if (value.t === "v") {
        requireValid(owns(value, "v"), path);
        const [root, name, key] = valuePath;
        if (!valuePath.length) validateLedger(value.v, path);
        else if (valuePath.length === 1 && ['characters', 'todosAndPromises'].includes(root)) validateLedger({ [root]: value.v }, path);
        else if (root === 'characters' && valuePath.length === 2) validateLedger({ characters: { [name]: value.v } }, path);
        else if (root === 'characters' && key === 'growth' && valuePath.length === 3) {
            validateLedger({ characters: { [name]: { growth: value.v } } }, path);
        }
        if (valuePath.length === 3 && valuePath[0] === "characters"
            && ["inventory", "placedItems", "removedItemsLock"].includes(valuePath[2])) {
            requireValid(isTextList(value.v), `${path}.${valuePath.join(".")}`);
        }
    } else {
        requireValid(value.t === "o" && isRecord(value.v), path);
        for (const [key, child] of Object.entries(value.v)) {
            validateStateDelta(child, path, depth + 1, [...valuePath, key]);
        }
    }
}

function validateEntryState(entry, path) {
    if (owns(entry, "postStateSnapshot")) validateLedger(entry.postStateSnapshot, `${path}.postStateSnapshot`);
    if (owns(entry, "postStateDelta")) validateStateDelta(entry.postStateDelta, `${path}.postStateDelta`);
    requireValid(!(owns(entry, "postStateSnapshot") && owns(entry, "postStateDelta")), path);
}

function isRoundRange(value) {
    if (!isText(value)) return false;
    const bounds = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(value);
    if (!bounds) return false;
    const start = Number(bounds[1]), end = Number(bounds[2] ?? bounds[1]);
    return isInt(start) && isInt(end, start);
}

function validateEntry(entry, level, path) {
    requireValid(isRecord(entry), path);
    requireValid(isNonemptyText(entry.text), `${path}.text`);
    requireValid(isRoundRange(entry.roundRange), `${path}.roundRange`);
    optional(entry, "level", value => level === null ? isInt(value) && value <= 3 : value === level, path);
    optional(entry, "id", isNonemptyText, path);
    optional(entry, "pinned", isBoolean, path);
    optional(entry, "keywords", isTextList, path);
    for (const field of ['archiveProcessed', 'archiveIssues']) {
        optional(entry, field, value => Array.isArray(value) && value.length <= 4
            && value.every(name => ['placeNotes', 'relationNotes', 'narrativeNotes', 'worldNotes'].includes(name)), path);
    }
    if (owns(entry, 'placeNotes')) {
        requireValid((level ?? entry.level ?? 0) === 0 && isInt(entry.startMessageId)
            && isInt(entry.endMessageId, entry.startMessageId), path + '.placeNotes 来源');
        normalizePlaceNotes(entry.placeNotes, { strict: true });
    }
    for (const [field, normalize] of [['characterEvents', normalizeCharacterEvents], ['narrativeNotes', normalizeNarrativeNotes], ['relationNotes', normalizeRelationNotes], ['worldNotes', normalizeWorldNotes], ['worldDecisions', normalizeWorldDecisions]]) {
        if (!owns(entry, field)) continue;
        requireValid((level ?? entry.level ?? 0) === 0 && isInt(entry.startMessageId)
            && isInt(entry.endMessageId, entry.startMessageId), path + '.' + field + ' 来源');
        const notes = normalize(entry[field], { strict: true });
        if (field === 'characterEvents') {
            const { start, end } = parseRoundRange(entry.roundRange);
            requireValid(notes.every(note => (note.offset ?? 0) <= end - start), path + '.characterEvents.offset');
        }
    }
    optional(entry, "timestamp", isInt, path);
    if (owns(entry, "startMessageId") || owns(entry, "endMessageId")) {
        requireValid(isInt(entry.startMessageId) && isInt(entry.endMessageId, entry.startMessageId), `${path} 的消息范围`);
    }
    optional(entry, "stateMessageId", value => isInt(value, -1), path);
    optional(entry, "stateRound", isInt, path);
    optional(entry, "embedding", value => value === null || (Array.isArray(value) && value.length <= 4096 && value.every(Number.isFinite)), path);
    optional(entry, "embeddingModel", value => value === null || isText(value), path);
    optional(entry, "embeddingDimension", value => value === null || (isInt(value, 1) && value <= 4096
        && value === entry.embedding?.length), path);
    validateEntryState(entry, path);
}

function validateError(value, roundKey, path) {
    if (value === null) return;
    requireValid(isRecord(value), path);
    optional(value, "message", isText, path);
    optional(value, roundKey, isInt, path);
    optional(value, "at", isInt, path);
}

function validateMemory(memory) {
    requireValid(isRecord(memory), "记忆数据");
    requireValid(isRecord(memory.levels), "levels");
    requireValid(isRecord(memory.stateLedger), "stateLedger");
    for (const key of ["version", "stateStorageVersion", "lastProcessedRound"]) optional(memory, key, isInt, "记忆数据");
    optional(memory, "lastProcessedMessageId", value => isInt(value, -1), "记忆数据");

    let entries = 0;
    function countList(list, path) {
        requireValid(Array.isArray(list), path);
        entries += list.length;
        if (entries > MAX_MEMORY_ENTRIES) throw new Error(`记忆条目超过 ${MAX_MEMORY_ENTRIES} 条，已拒绝导入`);
    }
    const lists = Object.entries(memory.levels).map(([key, list]) => {
        requireValid(/^[0-3]$/.test(key), "levels 层级");
        return { list, level: Number(key), path: `levels.${key}` };
    });
    if (owns(memory, "archivePool")) lists.push({ list: memory.archivePool, level: 0, path: "archivePool" });
    if (owns(memory, "pendingFarHistory")) lists.push({ list: memory.pendingFarHistory, level: null, path: "pendingFarHistory" });
    for (const { list, path } of lists) countList(list, path);
    for (const { list, level, path } of lists) {
        list.forEach((entry, index) => validateEntry(entry, level, `${path}[${index}]`));
    }
    validateLedger(memory.stateLedger, "stateLedger");

    for (const key of ["fadedHistory", "farHistory"]) {
        if (!owns(memory, key)) continue;
        const history = memory[key];
        requireValid(isRecord(history), key);
        optional(history, "earliestRound", isInt, key);
        optional(history, "latestRound", value => isInt(value, history.earliestRound ?? 0), key);
        if (key === "fadedHistory") optional(history, "count", isInt, key);
        else {
            optional(history, "text", isText, key);
            optional(history, "updatedAt", isInt, key);
            try { normalizeFarHistory(history); }
            catch (error) { throw new Error(`farHistory 格式无效：${error.message}`); }
        }
    }
    if (owns(memory, "lastSummaryError")) validateError(memory.lastSummaryError, "roundNumber", "lastSummaryError");
    if (memory.lastMergeError !== null && memory.lastMergeError !== undefined) {
        const error = memory.lastMergeError;
        requireValid(isRecord(error), "lastMergeError");
        requireValid(isInt(error.level, 1) && error.level <= 4, "lastMergeError.level");
        requireValid(isRoundRange(error.roundRange) && Number(error.roundRange.trim().split(/\s*-/)[0]) >= 1, "lastMergeError.roundRange");
        requireValid(isNonemptyText(error.sourceSignature), "lastMergeError.sourceSignature");
        optional(error, "message", isText, "lastMergeError");
        optional(error, "at", isInt, "lastMergeError");
    }

    if (owns(memory, "rawVectors")) {
        const vectors = memory.rawVectors;
        requireValid(Array.isArray(vectors) && vectors.length <= MAX_MEMORY_ENTRIES, "rawVectors");
        vectors.forEach((entry, index) => {
            const path = `rawVectors[${index}]`;
            requireValid(isRecord(entry) && isInt(entry.index) && isNonemptyText(entry.sig), path);
            if (owns(entry, "model")) requireValid(isText(entry.model) && entry.model.length <= 200, `${path}.model`);
            if (owns(entry, "dim")) requireValid(isInt(entry.dim, 1) && entry.dim <= 4096, `${path}.dim`);
            if (owns(entry, "embedding")) {
                requireValid(Array.isArray(entry.embedding) && entry.embedding.length <= 4096
                    && entry.embedding.every(Number.isFinite), `${path}.embedding`);
                if (owns(entry, "dim")) requireValid(entry.dim === entry.embedding.length, `${path}.dim`);
            }
        });
    }

    if (owns(memory, 'longTermFacts')) normalizeLongTermFacts(memory.longTermFacts);
    if (owns(memory, 'factVectors')) normalizeFactVectors(memory.factVectors);
    const sync = memory.stateSync;
    if (sync === null || sync === undefined) return;
    requireValid(isRecord(sync) && sync.version === 1 && isRecord(sync.base), "stateSync");
    let { endMessageId, round } = sync.base;
    requireValid(isInt(endMessageId, -1) && isInt(round), "stateSync.base 游标");
    optional(sync.base, "sourceFingerprint", isText, "stateSync.base");
    validateLedger(sync.base.ledger, "stateSync.base.ledger");
    if (owns(sync, 'archives')) {
        requireValid(Array.isArray(sync.archives), 'stateSync.archives');
        sync.archives.forEach((archive, index) => {
            try { normalizeLiveArchiveSource(archive); }
            catch (error) { throw new Error(`stateSync.archives[${index}] 格式无效：${error.message}`); }
        });
    }
    countList(sync.entries, "stateSync.entries");
    sync.entries.forEach((entry, index) => {
        const path = `stateSync.entries[${index}]`;
        requireValid(isRecord(entry) && isInt(entry.endMessageId, endMessageId + 1)
            && isInt(entry.round, round + 1), `${path} 游标`);
        optional(entry, "sourceFingerprint", isText, path);
        requireValid(owns(entry, "postStateSnapshot") || owns(entry, "postStateDelta"), path);
        validateEntryState(entry, path);
        if (owns(entry, 'archiveSource')) {
            try {
                const source = normalizeLiveArchiveSource(entry.archiveSource);
                requireValid(source.startMessageId > endMessageId && source.endMessageId === entry.endMessageId,
                    `${path}.archiveSource 消息范围`);
            } catch (error) { throw new Error(`${path}.archiveSource 格式无效：${error.message}`); }
        }
        ({ endMessageId, round } = entry);
    });
    if (owns(sync, "lastError")) validateError(sync.lastError, "round", "stateSync.lastError");
}

// The signature matches source text/branch, not the author or authenticity of the file.
export function createMemoryBackup(memory, chatSignature, exportedAt = Date.now()) {
    return { format: FORMAT, version: FORMAT_VERSION, exportedAt, chatSignature, memory };
}

export function parseMemoryBackup(text, chatSignature) {
    requireValid(isText(text), "记忆 JSON");
    if (text.length > MAX_IMPORT_FILE_BYTES) throw new Error("记忆文件超过 20MB");
    let parsed;
    try {
        parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
    } catch (_) {
        throw new Error("文件不是有效的记忆 JSON");
    }
    requireValid(isRecord(parsed), "记忆 JSON");
    validateJsonTree(parsed);

    const envelope = ["format", "exportedAt", "chatSignature", "memory"].some(key => owns(parsed, key));
    if (envelope) {
        requireValid(parsed.format === FORMAT, "记忆备份标识");
        if (parsed.version !== FORMAT_VERSION) throw new Error("不支持该记忆备份版本");
        requireValid(isInt(parsed.exportedAt), "备份导出时间");
        requireValid(isText(parsed.chatSignature), "备份来源签名");
    }
    const memory = envelope ? parsed.memory : parsed;
    validateMemory(memory);
    return {
        memory: normalizeMemoryData(memory),
        sourceVerified: envelope && parsed.chatSignature === chatSignature,
    };
}
