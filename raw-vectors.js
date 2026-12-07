import { isStoryMessage } from "./host-prompt.js";
import { stripStateUpdateBlocks } from "./state-protocol.js";
import {
    diagnostics,
    createAbortError,
    throwIfAborted,
    fetchWithTimeout,
    readResponseText,
} from "./llm-client.js";

const EMBEDDING_REQUEST_TIMEOUT_MS = 15_000;
const MAX_RAW_VECTORS = 500; // 原文向量上限：超出后按均匀采样保留，控制聊天元数据体积
const RAW_VECTOR_BATCH_SIZE = 24; // 单次 /embeddings 请求携带的原文块数
const RAW_VECTOR_TIMEOUT_PER_ITEM_MS = 2500; // 批量嵌入对每条原文放宽的超时预算（慢渠道/本地推理友好）
const DEFAULT_EMBEDDING_MODEL = "BAAI/bge-m3";
const QUERY_CACHE_TTL_MS = 10 * 60_000;

const embeddingFailures = new Map();
const queryEmbeddingCache = new Map();
const rawChunkDataCache = new WeakMap();
const validatedRawVectorEntries = new WeakSet();
const rawVectorSyncTasks = new WeakMap();

function numOr(value, fallback) {
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
}

function asString(value, fallback, maxLength = 500) {
    return typeof value === "string" && value.trim()
        ? value.trim().slice(0, maxLength)
        : fallback;
}

function hashText(text) {
    const str = String(text || "");
    let hash = 2166136261;
    for (let i = 0; i < str.length; i++) {
        hash ^= str.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
}

function normalizeEmbeddingVector(value) {
    if (!Array.isArray(value)) return null;
    // 已合规的向量原样复用，避免在 normalize 高频路径上反复重建临时数组。
    if (value.length <= 4096 && value.every(item => Number.isFinite(item))) return value;
    return value
        .slice(0, 4096)
        .map(item => Number(item))
        .filter(item => Number.isFinite(item));
}

function embeddingEndpoint(settings) {
    const base = String(settings.embeddingApiUrl || "").trim().replace(/\/+$/, "");
    return base.endsWith("/embeddings") ? base : `${base}/embeddings`;
}

function snapshotEmbeddingSettings(settings) {
    return {
        useEmbeddingApi: Boolean(settings.useEmbeddingApi),
        embeddingApiUrl: embeddingEndpoint(settings),
        embeddingApiKey: String(settings.embeddingApiKey || "").trim(),
        embeddingModel: resolveEmbeddingModelName(settings),
    };
}

function embeddingServiceKey(settings) {
    return JSON.stringify([embeddingEndpoint(settings), resolveEmbeddingModelName(settings),
        String(settings.embeddingApiKey || "").trim()]);
}

function rawVectorScope(settings) {
    // Persist only the endpoint/model scope hash, never service URLs or credentials.
    const scope = JSON.stringify([embeddingEndpoint(settings), resolveEmbeddingModelName(settings)]);
    let hash = 14695981039346656037n;
    for (let index = 0; index < scope.length; index++) {
        hash = BigInt.asUintN(64, (hash ^ BigInt(scope.charCodeAt(index))) * 1099511628211n);
    }
    return 'raw-v1:' + hash.toString(16).padStart(16, '0');
}

export function resolveEmbeddingModelName(settings = {}) {
    return String(settings?.embeddingModel || "").trim() || DEFAULT_EMBEDDING_MODEL;
}

export function extractBigramsAndTokens(text) {
    if (!text) return new Set();
    const cleaned = text.replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, "");
    const set = new Set();
    for (let i = 0; i < cleaned.length - 1; i++) {
        set.add(cleaned.slice(i, i + 2));
    }
    const words = text.toLowerCase().match(/[a-z0-9]{2,}/g) || [];
    words.forEach(w => set.add(w));
    return set;
}

export function cosineSimilarity(vecA, vecB) {
    if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== vecB.length) return 0;
    let dot = 0, normA = 0, normB = 0;
    for (let i = 0; i < vecA.length; i++) {
        dot += vecA[i] * vecB[i];
        normA += vecA[i] * vecA[i];
        normB += vecB[i] * vecB[i];
    }
    return normA && normB ? dot / (Math.sqrt(normA) * Math.sqrt(normB)) : 0;
}

export async function getEmbeddingVector(
    settings,
    inputText,
    timeoutMs = EMBEDDING_REQUEST_TIMEOUT_MS,
    signal = null,
) {
    throwIfAborted(signal);
    if (!settings.useEmbeddingApi || !String(settings.embeddingApiUrl || '').trim()
        || !String(settings.embeddingApiKey || '').trim()) return null;
    const config = snapshotEmbeddingSettings(settings);
    const serviceKey = embeddingServiceKey(config);
    if (Date.now() < (embeddingFailures.get(serviceKey)?.until || 0)) return null;
    const recordFailure = (status = 0) => {
        const failure = { status, at: Date.now() };
        embeddingFailures.set(serviceKey, { ...failure, until: failure.at + 60_000 });
        while (embeddingFailures.size > 20) embeddingFailures.delete(embeddingFailures.keys().next().value);
        diagnostics.lastEmbeddingFailure = failure;
    };
    try {
        diagnostics.embeddingRequests++;
        const res = await fetchWithTimeout(config.embeddingApiUrl, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${config.embeddingApiKey}`,
            },
            body: JSON.stringify({
                model: config.embeddingModel,
                input: inputText.slice(0, 1000),
            }),
        }, timeoutMs, signal);
        if (!res.ok) {
            recordFailure(res.status);
            console.warn("[Tiandao Memory] Embedding API fallback to lexical search, HTTP", res.status);
            return null;
        }
        const responseText = await readResponseText(res, timeoutMs, signal);
        const data = JSON.parse(responseText);
        const vector = normalizeEmbeddingVector(data?.data?.[0]?.embedding);
        if (!vector?.length) { recordFailure(); return null; }
        embeddingFailures.delete(serviceKey);
        diagnostics.lastEmbeddingFailure = null;
        return vector;
    } catch (e) {
        if (signal?.aborted || e?.name === "AbortError") throw createAbortError();
        console.warn(
            "[Tiandao Memory] Embedding API fallback to local lexical search:",
            e?.name || "request failed",
        );
        recordFailure();
        return null;
    }
}

export async function getQueryEmbedding(settings, queryText, allowNetwork = true, signal = null) {
    throwIfAborted(signal);
    if (!settings.useEmbeddingApi || !String(settings.embeddingApiUrl || '').trim()
        || !String(settings.embeddingApiKey || '').trim()) return null;
    const config = snapshotEmbeddingSettings(settings);
    // Config/credentials scope the cache; result selection is recomputed against live memory.
    const key = JSON.stringify([embeddingServiceKey(config), queryText.slice(0, 1000)]);
    const cached = queryEmbeddingCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
        queryEmbeddingCache.delete(key);
        queryEmbeddingCache.set(key, cached);
        diagnostics.embeddingCacheHits++;
        return cached.promise;
    }
    if (!allowNetwork) return null;
    const entry = { expiresAt: Date.now() + QUERY_CACHE_TTL_MS, promise: null };
    entry.promise = getEmbeddingVector(config, queryText, 2500).then(vector => {
        if (!vector && queryEmbeddingCache.get(key) === entry) queryEmbeddingCache.delete(key);
        return vector;
    }, error => {
        if (queryEmbeddingCache.get(key) === entry) queryEmbeddingCache.delete(key);
        throw error;
    });
    queryEmbeddingCache.delete(key);
    queryEmbeddingCache.set(key, entry);
    while (queryEmbeddingCache.size > 20) queryEmbeddingCache.delete(queryEmbeddingCache.keys().next().value);
    return entry.promise;
}

/**
 * 向量记忆（原文细节召回）：已归档楼层的原文按消息切块建向量。
 * 只存向量与内容签名，不复制原文；查询时用当前聊天核对签名，编辑过的块自动失效。
 */
export function rawVectorMemoryActive(settings = {}) {
    return Boolean(settings.vectorRawMemory && settings.useEmbeddingApi
        && String(settings.embeddingApiUrl || "").trim() && String(settings.embeddingApiKey || "").trim());
}

function buildRawChunkText(msg) {
    return stripStateUpdateBlocks(String(msg?.mes || ""));
}

// 原文块数据（签名、文本、分词）按消息对象缓存：字符串不可变，mes 引用相同即内容未变。
// 召回与同步每轮都会扫描全部已归档楼层，避免对同一楼层反复做状态块剥离和全量分词。
function rawChunkData(msg) {
    if (!msg || typeof msg !== "object") return null;
    const cached = rawChunkDataCache.get(msg);
    if (cached && cached.mes === msg.mes) return cached;
    const text = buildRawChunkText(msg);
    const data = { mes: msg.mes, text, sig: `${text.length}:${hashText(text)}`,
        tokens: extractBigramsAndTokens(text) };
    rawChunkDataCache.set(msg, data);
    return data;
}

function normalizeRawVectorEntry(entry) {
    const index = Number(entry.index);
    if (!Number.isInteger(index) || index < 0 || index > 10_000_000) return null;
    const normalized = { index, sig: asString(entry.sig, "", 200) };
    if (/^raw-v1:[0-9a-f]{16}$/.test(entry.scope)) normalized.scope = entry.scope;
    const embedding = normalizeEmbeddingVector(entry.embedding);
    if (embedding) {
        normalized.embedding = embedding;
        normalized.model = asString(entry.model, "", 200);
        normalized.dim = embedding.length;
    }
    return normalized;
}

export function sanitizeRawVectors(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const list = [];
    let unchanged = true;
    for (const entry of value) {
        let normalized = null;
        if (validatedRawVectorEntries.has(entry)
            && Number.isInteger(entry.index) && entry.index >= 0 && entry.index <= 10_000_000
            && typeof entry.sig === "string") {
            normalized = entry;
        } else {
            normalized = entry && typeof entry === "object" && !Array.isArray(entry)
                ? normalizeRawVectorEntry(entry) : null;
            if (normalized) {
                validatedRawVectorEntries.add(normalized);
                if (normalized !== entry) unchanged = false;
            }
        }
        if (!normalized || seen.has(normalized.index)) { unchanged = false; continue; }
        seen.add(normalized.index);
        if (list.length && list[list.length - 1].index > normalized.index) unchanged = false;
        list.push(normalized);
    }
    // 全部条目原样保留且有序时返回原数组，保持引用稳定（同步任务持有 byIndex 映射）。
    if (unchanged) return value;
    list.sort((a, b) => a.index - b.index);
    return list;
}

// 超出上限时按均匀采样保留向量，未采样的条目保留签名占位，避免每次同步反复重嵌入。
function sampleRawVectorEmbeddings(memoryData) {
    const list = memoryData?.rawVectors;
    if (!Array.isArray(list)) return;
    const embedded = list.filter(entry => Array.isArray(entry.embedding));
    if (embedded.length <= MAX_RAW_VECTORS) return;
    const keep = new Set(Array.from({ length: MAX_RAW_VECTORS }, (_, i) =>
        embedded[Math.floor((i * (embedded.length - 1)) / Math.max(1, MAX_RAW_VECTORS - 1))]));
    for (const entry of embedded) {
        if (!keep.has(entry)) {
            delete entry.embedding;
            delete entry.model;
            delete entry.dim;
        }
    }
}

// 批量嵌入的熔断键按服务配置隔离：修正地址或 Key 后不必等旧配置的 60 秒冷却。
function rawBatchFailureKey(settings) {
    return `raw-batch:${embeddingServiceKey(settings)}`;
}

function recordEmbeddingFailure(failureKey, status = 0) {
    const failure = { status, at: Date.now() };
    embeddingFailures.set(failureKey, { ...failure, until: failure.at + 60_000 });
    while (embeddingFailures.size > 20) embeddingFailures.delete(embeddingFailures.keys().next().value);
    diagnostics.lastEmbeddingFailure = failure;
}

/**
 * 批量嵌入：一次 /embeddings 请求携带多段原文，按返回的 index 对齐。
 * 需要渠道支持 OpenAI /embeddings 批量格式（data 数组带 index）；仅支持单个文本的端点不适用。
 */
export async function getEmbeddingVectors(settings, texts, timeoutMs = EMBEDDING_REQUEST_TIMEOUT_MS, signal = null, { maxInputChars = 1000 } = {}) {
    throwIfAborted(signal);
    if (!settings.useEmbeddingApi || !String(settings.embeddingApiUrl || '').trim()
        || !String(settings.embeddingApiKey || '').trim() || !Array.isArray(texts) || texts.length === 0) return null;
    if (!Number.isInteger(maxInputChars) || maxInputChars < 1 || maxInputChars > 10000) throw new Error('无效的向量输入长度');
    const config = snapshotEmbeddingSettings(settings);
    const failureKey = rawBatchFailureKey(config);
    if (Date.now() < (embeddingFailures.get(failureKey)?.until || 0)) return null;
    const input = texts.map(text => String(text ?? '').slice(0, maxInputChars));
    try {
        diagnostics.embeddingRequests++;
        const res = await fetchWithTimeout(config.embeddingApiUrl, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${config.embeddingApiKey}`,
            },
            body: JSON.stringify({ model: config.embeddingModel, input }),
        }, timeoutMs, signal);
        if (!res.ok) {
            recordEmbeddingFailure(failureKey, res.status);
            return null;
        }
        // Up to 4096 finite numbers per input, with bounded JSON/number overhead.
        const maxChars = Math.max(1_000_000, Math.min(16_000_000, input.length * 4096 * 32 + 4096));
        const data = JSON.parse(await readResponseText(res, timeoutMs, signal, { maxChars }));
        const rows = Array.isArray(data?.data) ? data.data.slice()
            .sort((a, b) => numOr(a?.index, 0) - numOr(b?.index, 0)) : [];
        const strict = maxInputChars !== 1000;
        const validRows = !strict || rows.every((row, index) => row?.index === index
            && Array.isArray(row.embedding) && row.embedding.length > 0 && row.embedding.length <= 4096
            && row.embedding.every(Number.isFinite));
        const vectors = rows.map(row => normalizeEmbeddingVector(row?.embedding));
        if (!validRows || vectors.length !== input.length || vectors.some(vec => !vec?.length)
            || (strict && vectors.some(vec => vec.length !== vectors[0]?.length))) {
            recordEmbeddingFailure(failureKey);
            return null;
        }
        embeddingFailures.delete(failureKey);
        diagnostics.lastEmbeddingFailure = null;
        return vectors;
    } catch (e) {
        if (signal?.aborted || e?.name === "AbortError") throw createAbortError();
        recordEmbeddingFailure(failureKey);
        return null;
    }
}

function waitForRawVectorSync(completion, signal) {
    if (!signal) return completion;
    throwIfAborted(signal);
    return new Promise((resolve, reject) => {
        const cleanup = () => signal.removeEventListener('abort', abort);
        const abort = () => { cleanup(); reject(createAbortError()); };
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) return abort();
        completion.then(() => {
            cleanup();
            if (signal.aborted) reject(createAbortError());
            else resolve();
        });
    });
}

/**
 * 补齐已归档原文楼层的向量索引（增量、可中止）。
 * 同一 memory 的后台同步和手动回填串行选取缺失项，等待者取消不影响正在请求的任务。
 */
export async function embedArchivedRawVectors(settings, memoryData, chat, { signal = null, maxMessages = 48 } = {}) {
    throwIfAborted(signal);
    if (!rawVectorMemoryActive(settings) || !memoryData || typeof memoryData !== 'object' || !Array.isArray(chat)) return 0;
    while (rawVectorSyncTasks.has(memoryData)) {
        await waitForRawVectorSync(rawVectorSyncTasks.get(memoryData), signal);
        throwIfAborted(signal);
    }
    let release;
    const completion = new Promise(resolve => { release = resolve; });
    rawVectorSyncTasks.set(memoryData, completion);
    try {
        return await embedArchivedRawVectorsNow(settings, memoryData, chat, signal, maxMessages);
    } finally {
        rawVectorSyncTasks.delete(memoryData);
        release();
    }
}

async function embedArchivedRawVectorsNow(settings, memoryData, chat, signal, maxMessages) {
    if (!rawVectorMemoryActive(settings) || settings.enabled === false) return 0;
    const config = snapshotEmbeddingSettings(settings);
    const serviceKey = embeddingServiceKey(config);
    const currentModel = config.embeddingModel;
    const scope = rawVectorScope(config);
    const configIsCurrent = () => rawVectorMemoryActive(settings) && settings.enabled !== false
        && embeddingServiceKey(settings) === serviceKey;
    const upper = Math.min(numOr(memoryData.lastProcessedMessageId, -1), chat.length - 1);
    if (upper < 0) return 0;
    if (!Array.isArray(memoryData.rawVectors)) memoryData.rawVectors = [];
    const byIndex = new Map(memoryData.rawVectors.map(entry => [entry.index, entry]));
    const jobs = [];
    for (let index = 0; index <= upper && jobs.length < maxMessages; index++) {
        const msg = chat[index];
        if (!msg || !isStoryMessage(msg, settings.includeNativeHidden)) continue;
        const chunk = rawChunkData(msg);
        // 空文本（纯状态块、空楼层）不建向量，避免单条空 input 卡住整批。
        if (!chunk || !chunk.text) continue;
        const existing = byIndex.get(index);
        // Scoped sampling placeholders skip repeat work; legacy/unscoped indexes rebuild once.
        if (existing && existing.sig === chunk.sig && existing.scope === scope
            && (!Array.isArray(existing.embedding) || existing.model === currentModel)) continue;
        jobs.push({ index, sig: chunk.sig, text: chunk.text, message: msg });
    }
    let embedded = 0;
    for (let offset = 0; offset < jobs.length; offset += RAW_VECTOR_BATCH_SIZE) {
        throwIfAborted(signal);
        if (!configIsCurrent()) break;
        const batch = jobs.slice(offset, offset + RAW_VECTOR_BATCH_SIZE);
        const vectorStore = memoryData.rawVectors;
        const batchTimeout = Math.max(EMBEDDING_REQUEST_TIMEOUT_MS, batch.length * RAW_VECTOR_TIMEOUT_PER_ITEM_MS);
        const vectors = await getEmbeddingVectors(config, batch.map(job => job.text), batchTimeout, signal);
        throwIfAborted(signal);
        if (!vectors || !configIsCurrent() || memoryData.rawVectors !== vectorStore) break;
        const liveUpper = Math.min(numOr(memoryData.lastProcessedMessageId, -1), chat.length - 1);
        const updates = [];
        for (let i = 0; i < batch.length; i++) {
            const job = batch[i], msg = chat[job.index];
            if (job.index > liveUpper || msg !== job.message || !isStoryMessage(msg, settings.includeNativeHidden)
                || rawChunkData(msg)?.sig !== job.sig) continue;
            const entry = {
                index: job.index,
                sig: job.sig,
                model: currentModel,
                scope,
                dim: vectors[i].length,
                embedding: vectors[i].map(value => Number(value.toFixed(4))),
            };
            updates.push(entry);
            validatedRawVectorEntries.add(entry);
        }
        if (!updates.length) continue;
        // Only replace this successfully verified batch, preserving other completed indexes.
        const updated = new Set(updates.map(entry => entry.index));
        memoryData.rawVectors = vectorStore.filter(entry => !updated.has(entry.index)).concat(updates);
        memoryData.rawVectors.sort((a, b) => a.index - b.index);
        sampleRawVectorEmbeddings(memoryData);
        embedded += updates.length;
    }
    return embedded;
}

/**
 * 楼层删除后重映射原文向量：删除区间内的块丢弃，其余平移并核对指纹。
 */
export function reconcileRawVectorsAfterDeletion(memoryData, previousFingerprint, currentFingerprint, cutoff, removedCount) {
    const list = memoryData?.rawVectors;
    if (!Array.isArray(list) || !list.length || !Array.isArray(previousFingerprint) || !Array.isArray(currentFingerprint)) return false;
    const kept = [];
    let changed = false;
    for (const entry of list) {
        const index = Number(entry?.index);
        if (!Number.isInteger(index) || index < 0) { changed = true; continue; }
        if (index < cutoff) { kept.push(entry); continue; }
        if (index < cutoff + removedCount) { changed = true; continue; }
        const newIndex = index - removedCount;
        if (newIndex < 0 || newIndex >= currentFingerprint.length || previousFingerprint[index] !== currentFingerprint[newIndex]) {
            changed = true;
            continue;
        }
        if (newIndex !== index) {
            entry.index = newIndex;
            changed = true;
        }
        kept.push(entry);
    }
    memoryData.rawVectors = kept;
    return changed;
}

function roundForMessageIndex(roundIndex, index) {
    const turns = roundIndex?.aiTurns || [];
    if (!turns.length) return 0;
    let low = 0;
    let high = turns.length - 1;
    let matched = -1;
    while (low <= high) {
        const mid = (low + high) >> 1;
        if (turns[mid].idx >= index) {
            matched = mid;
            high = mid - 1;
        } else {
            low = mid + 1;
        }
    }
    return matched >= 0 ? turns[matched].round : turns.at(-1).round;
}

export function characterAliases(name, info) {
    return new Set([
        name,
        info?.canonicalName,
        ...(Array.isArray(info?.aliases) ? info.aliases : []),
    ].map(x => String(x || "").trim()).filter(Boolean));
}

export function currentFactQueryIntent(query) {
    const text = String(query || '').toLowerCase();
    if (/(以前|从前|当初|当时|最初|曾经|过去|历史上|先后|变化过程|后来怎么)/.test(text)) {
        return { location: false, addressing: false, current: false };
    }
    const location = /(哪里|哪儿|何处|在哪|住址|居住地|现居|住所|所在地|当前位置|当前地点|去向|目前.*(?:住|地点|位置)|现在.*(?:住|地点|位置)|当前.*(?:住|地点|位置)|如今.*(?:住|地点|位置))/.test(text);
    const addressing = /(自称|称呼|称谓|叫法|怎么叫|如何称呼|怎么称呼|惯用语)/.test(text);
    return { location, addressing, current: location || addressing };
}

function quotedAddressTerms(value) {
    return [...String(value || '').matchAll(/[「『“\"]([^」』”\"]+)[」』”\"]/g)]
        .map(match => match[1].trim()).filter(Boolean);
}

export function characterMentionedInQuery(name, info, focus, addressingQuery) {
    const aliases = [...characterAliases(name, info)];
    if (aliases.some(alias => alias && focus.includes(alias.toLowerCase()))) return true;
    return addressingQuery && quotedAddressTerms(info?.addressing)
        .some(term => focus.includes(term.toLowerCase()));
}

// 按句末标点切分；不用 lookbehind，避免 Safari 16.4 之前解析整个模块失败。
function splitStorySentences(source) {
    const parts = [];
    let start = 0;
    for (let i = 0; i < source.length; i++) {
        if ("。！？!?\n".includes(source[i])) {
            parts.push(source.slice(start, i + 1));
            start = i + 1;
        }
    }
    if (start < source.length) parts.push(source.slice(start));
    return parts.map(part => part.trim()).filter(Boolean);
}

// 命中的原文块可能很长；围绕与问题重合度最高的一句裁出短片段。
function buildRawExcerpt(text, queryBigrams, limit = 320) {
    const source = String(text || "").trim();
    if (source.length <= limit) return source;
    const sentences = splitStorySentences(source);
    if (!sentences.length) return source.slice(0, limit) + "……";
    let best = 0, bestOverlap = -1;
    for (let i = 0; i < sentences.length; i++) {
        const tokens = extractBigramsAndTokens(sentences[i]);
        let overlap = 0;
        for (const token of tokens) if (queryBigrams.has(token)) overlap++;
        if (overlap > bestOverlap) { bestOverlap = overlap; best = i; }
    }
    let start = best, end = best, length = sentences[best].length;
    while (length < limit) {
        const prev = start > 0 ? sentences[start - 1].length : Infinity;
        const next = end < sentences.length - 1 ? sentences[end + 1].length : Infinity;
        if (prev === Infinity && next === Infinity) break;
        if (prev <= next) { start--; length += prev; } else { end++; length += next; }
    }
    let excerpt = sentences.slice(start, end + 1).join("");
    // 省略号计入总长，最终片段严格不超过 limit。
    const head = start > 0 ? "……" : "";
    const tail = end < sentences.length - 1 ? "……" : "";
    const budget = limit - head.length - tail.length;
    if (excerpt.length > budget) excerpt = excerpt.slice(0, Math.max(0, budget));
    return head + excerpt + tail;
}

export async function retrieveRawExcerpts(settings, memoryData, queryText, options = {}) {
    const chat = options.chat;
    if (!Array.isArray(chat)) return [];
    const focus = String(options.focusQuery || queryText).toLowerCase();
    const intent = currentFactQueryIntent(focus);
    const names = [];
    const namePairs = [];
    const stateMatchChecks = [];
    for (const [name, character] of Object.entries(memoryData.stateLedger?.characters || {})) {
        const aliases = [...characterAliases(name, character)];
        if (characterMentionedInQuery(name, character, focus, intent.addressing)) {
            const lowerAliases = [];
            for (const alias of aliases) {
                if (!alias) continue;
                names.push(alias);
                const lower = String(alias).toLowerCase();
                lowerAliases.push(lower);
                namePairs.push([alias, lower]);
            }
            const locRound = intent.location ? numOr(character.locationRound, 0) : 0;
            const addrRound = intent.addressing ? numOr(character.addressingRound, 0) : 0;
            if (locRound > 0 || addrRound > 0) {
                stateMatchChecks.push({ aliases: lowerAliases, factRound: Math.max(locRound, addrRound) });
            }
        }
    }
    const expanded = [focus, ...new Set(names)].join(' ');
    const config = snapshotEmbeddingSettings(settings);
    const serviceKey = embeddingServiceKey(config);
    const queryEmbedding = await getQueryEmbedding(config, expanded, options.allowNetwork !== false);
    if (Boolean(settings.useEmbeddingApi) !== config.useEmbeddingApi
        || embeddingServiceKey(settings) !== serviceKey) return [];
    const embeddingModel = config.embeddingModel;
    const scope = rawVectorScope(config);
    const queryBigrams = extractBigramsAndTokens(expanded);
    const upper = Math.min(numOr(memoryData.lastProcessedMessageId, -1), chat.length - 1);
    const scored = [];
    for (const entry of memoryData.rawVectors || []) {
        if (!Array.isArray(entry.embedding) || !Number.isInteger(entry.index)) continue;
        if (entry.index > upper) continue;
        const msg = chat[entry.index];
        if (!isStoryMessage(msg, settings.includeNativeHidden)) continue;
        const chunk = rawChunkData(msg);
        if (!chunk || entry.sig !== chunk.sig) continue;
        // 查询向量不可用（超时/熔断/断网）时退化为纯词法召回，而不是零召回；
        // 词法打分不依赖向量维度与模型，此时对全部条目放行。
        if (queryEmbedding && (entry.dim !== queryEmbedding.length || entry.model !== embeddingModel
            || entry.scope !== scope)) continue;
        const text = chunk.text;
        if (!text) continue;
        const entryRound = roundForMessageIndex(options.roundIndex, entry.index);
        const textLower = text.toLowerCase();
        // For a current-state/usage question, a newer source-backed ledger value supersedes older raw wording.
        if (intent.current && entryRound > 0 && stateMatchChecks.some(check =>
            check.factRound > entryRound && check.aliases.some(alias => textLower.includes(alias))
        )) continue;
        let score = 0;
        const reasons = [];
        const aliasPair = namePairs.find(([, lower]) => textLower.includes(lower));
        if (aliasPair) { score += 0.25; reasons.push('人物别名：' + aliasPair[0]); }
        const tokens = chunk.tokens;
        let overlap = 0;
        for (const token of queryBigrams) if (tokens.has(token)) overlap++;
        const lexical = queryBigrams.size && tokens.size ? overlap / Math.sqrt(queryBigrams.size * tokens.size) : 0;
        score += lexical * 0.6;
        if (lexical >= 0.2) reasons.push('原文词语相近');
        const similarity = queryEmbedding ? Math.max(0, cosineSimilarity(queryEmbedding, entry.embedding)) : 0;
        score += similarity * 1.2;
        if (intent.current && upper > 0) score += (entry.index / upper) * 0.2;
        if (similarity >= 0.2) reasons.push('向量语义相关');
        if (score < 0.12) continue;
        scored.push({ entry, text, score, reason: reasons.join('；') || '话题词语相关' });
    }
    scored.sort((a, b) => b.score - a.score || (intent.current ? b.entry.index - a.entry.index : a.entry.index - b.entry.index));
    const topK = Math.min(20, Math.max(1, numOr(settings.retrievalTopK, 3)));
    const selected = [];
    const seenTexts = new Set();
    for (const result of scored) {
        if (selected.length >= topK) break;
        const round = roundForMessageIndex(options.roundIndex, result.entry.index);
        const excerpt = buildRawExcerpt(result.text, queryBigrams);
        const dedupeKey = excerpt.replace(/\s+/g, '').toLowerCase();
        if (seenTexts.has(dedupeKey)) continue;
        seenTexts.add(dedupeKey);
        const item = {
            id: `raw-${result.entry.index}`,
            roundRange: String(Math.max(1, round)),
            text: excerpt,
            isRaw: true,
            messageId: result.entry.index,
        };
        selected.push(item);
        if (Array.isArray(options.details)) options.details.push({ id: item.id, roundRange: item.roundRange, score: result.score, reason: result.reason });
    }
    return selected;
}
