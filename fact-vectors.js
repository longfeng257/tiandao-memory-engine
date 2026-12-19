import { getActiveFacts } from './long-term-memory.js';
import { getEmbeddingVectors, getQueryEmbedding, resolveEmbeddingModelName,
    extractBigramsAndTokens, cosineSimilarity } from './raw-vectors.js';
import { createAbortError, throwIfAborted } from './llm-client.js';

const BATCH_SIZE = 24;
const MAX_INPUT_CHARS = 5000;

function factVectorModel(settings) {
    const base = String(settings.embeddingApiUrl || '').trim().replace(/\/+$/, '');
    const endpoint = base.endsWith('/embeddings') ? base : base + '/embeddings';
    const scope = JSON.stringify([endpoint, resolveEmbeddingModelName(settings)]);
    // Keep the existing bounded model field, without persisting service URLs or credentials.
    // Unscoped legacy indexes are rebuilt before they can contribute semantic scores.
    let hash = 14695981039346656037n;
    for (let index = 0; index < scope.length; index++) {
        hash = BigInt.asUintN(64, (hash ^ BigInt(scope.charCodeAt(index))) * 1099511628211n);
    }
    return 'fact-v1:' + hash.toString(16).padStart(16, '0');
}

function vectorMatches(entry, fact, model = entry?.model) {
    return entry?.factId === fact.id && entry.revisionId === fact.revisionId
        && entry.sig === fact.signature && entry.model === model
        && Number.isInteger(entry.dim) && entry.dim > 0 && entry.dim <= 4096
        && Array.isArray(entry.embedding) && entry.embedding.length === entry.dim
        && entry.embedding.every(Number.isFinite);
}

export function getFactVectorStats(settings, memory) {
    const facts = new Map(getActiveFacts(memory).filter(fact => fact.visibility !== 'private')
        .map(fact => [fact.id, fact]));
    const model = factVectorModel(settings);
    const indexed = new Set(), usable = new Set();
    let stored = 0;
    for (const entry of Array.isArray(memory?.factVectors) ? memory.factVectors : []) {
        if (Number.isInteger(entry?.dim) && entry.dim > 0 && entry.dim <= 4096
            && Array.isArray(entry.embedding) && entry.embedding.length === entry.dim
            && entry.embedding.every(Number.isFinite)) stored++;
        const fact = facts.get(entry?.factId);
        if (!fact) continue;
        indexed.add(fact.id);
        if (vectorMatches(entry, fact, model)) usable.add(fact.id);
    }
    return { stored, usable: usable.size, pending: facts.size - indexed.size,
        stale: indexed.size - usable.size, total: facts.size };
}

export function pruneFactVectors(memory) {
    if (!memory) return [];
    const active = new Map(getActiveFacts(memory).map(fact => [fact.id, fact]));
    const seen = new Set();
    memory.factVectors = (Array.isArray(memory.factVectors) ? memory.factVectors : []).filter(entry => {
        const fact = active.get(entry?.factId);
        const key = JSON.stringify([entry?.factId, entry?.model]);
        if (!fact || fact.visibility === 'private' || seen.has(key) || !vectorMatches(entry, fact)) return false;
        seen.add(key);
        return true;
    });
    return memory.factVectors;
}

function embeddingText(fact) {
    const value = [fact.text, fact.storyTime, ...(fact.subjects || [])].filter(Boolean).join('\n');
    if (value.length > MAX_INPUT_CHARS) throw new Error('长期事实过长，无法建立向量索引');
    return value;
}

export async function embedLongTermFactVectors(settings, memory, {
    signal = null, maxFacts = BATCH_SIZE, canCommit = () => true,
} = {}) {
    throwIfAborted(signal);
    if (!settings.longTermMemory || !settings.useEmbeddingApi || !memory || !canCommit()) return 0;
    const model = factVectorModel(settings);
    const current = Array.isArray(memory.factVectors) ? memory.factVectors : [];
    const indexed = new Map(current.filter(entry => entry?.model === model).map(entry => [entry.factId, entry]));
    const limit = Number.isFinite(maxFacts) ? Math.max(0, Math.min(50000, Math.floor(maxFacts))) : BATCH_SIZE;
    const jobs = getActiveFacts(memory).filter(fact => fact.visibility !== 'private'
        && !vectorMatches(indexed.get(fact.id), fact, model)).slice(0, limit);
    let count = 0;
    for (let offset = 0; offset < jobs.length; offset += BATCH_SIZE) {
        throwIfAborted(signal);
        if (!canCommit()) break;
        const batch = jobs.slice(offset, offset + BATCH_SIZE);
        const vectors = await getEmbeddingVectors(settings, batch.map(embeddingText),
            Math.max(15000, batch.length * 2500), signal, { maxInputChars: MAX_INPUT_CHARS });
        throwIfAborted(signal);
        if (!canCommit() || factVectorModel(settings) !== model || !settings.longTermMemory) break;
        if (!vectors) break;
        const live = new Map(getActiveFacts(memory).map(fact => [fact.id, fact]));
        const updates = [];
        for (let index = 0; index < batch.length; index++) {
            const fact = batch[index], latest = live.get(fact.id), embedding = vectors[index];
            if (!latest || latest.visibility === 'private' || latest.revisionId !== fact.revisionId
                || latest.signature !== fact.signature || !Array.isArray(embedding) || !embedding.length
                || embedding.length > 4096 || !embedding.every(Number.isFinite)) continue;
            updates.push({ factId: fact.id, revisionId: fact.revisionId, sig: fact.signature,
                model, dim: embedding.length, embedding });
        }
        pruneFactVectors(memory);
        const updated = new Set(updates.map(entry => entry.factId));
        memory.factVectors = memory.factVectors.filter(entry => !updated.has(entry.factId)).concat(updates);
        count += updates.length;
    }
    return count;
}

async function queryVector(settings, query, allowNetwork, signal) {
    throwIfAborted(signal);
    if (!signal) return getQueryEmbedding(settings, query, allowNetwork);
    // A shared cached query can have other consumers; cancel this waiter, not their request.
    return new Promise((resolve, reject) => {
        const abort = () => { cleanup(); reject(createAbortError()); };
        const cleanup = () => signal.removeEventListener('abort', abort);
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) return abort();
        getQueryEmbedding(settings, query, allowNetwork).then(value => {
            cleanup();
            if (signal.aborted) reject(createAbortError());
            else resolve(value);
        }, error => { cleanup(); reject(error); });
    });
}

export async function retrieveLongTermFacts(settings, memory, query, {
    generationEnd, allowEmbedding = false, signal = null, maxResults = 6,
} = {}) {
    throwIfAborted(signal);
    if (!settings.longTermMemory || typeof query !== 'string' || !query.trim()) return [];
    const tokens = extractBigramsAndTokens(query.toLowerCase());
    if (!tokens.size || !getActiveFacts(memory, { generationEnd }).some(fact => fact.visibility !== 'private')) return [];
    const model = factVectorModel(settings);
    const vector = await queryVector(settings, query, allowEmbedding, signal);
    throwIfAborted(signal);
    if (factVectorModel(settings) !== model) return [];
    const cached = new Map((memory.factVectors || []).filter(entry => entry?.model === model)
        .map(entry => [entry.factId, entry]));
    const ranked = [];
    const factIntent = /身世|身份|出生|出身|家人|亲属|关系|过往|经历|来历|曾经|以前|过去|真相|原因|因果|约定|承诺|信物|继承|规则|事实|发生过|做过什么|记得|还记得|什么时候|哪一年|为什么/u.test(query);
    // Read live revisions after the query request; an edit during that request invalidates its old index.
    for (const fact of getActiveFacts(memory, { generationEnd })) {
        if (fact.visibility === 'private') continue;
        const words = extractBigramsAndTokens(embeddingText(fact).toLowerCase());
        const subjectTokens = new Set((fact.subjects || []).flatMap(subject => [...extractBigramsAndTokens(subject.toLowerCase())]));
        const queryContent = [...tokens].filter(token => !subjectTokens.has(token));
        const wordContent = [...words].filter(token => !subjectTokens.has(token));
        let shared = 0;
        for (const token of queryContent) if (words.has(token) && !subjectTokens.has(token)) shared++;
        const lexical = shared / Math.sqrt(Math.max(1, queryContent.length * wordContent.length));
        const entry = cached.get(fact.id);
        const similarity = vector && vectorMatches(entry, fact, model) && entry.dim === vector.length
            ? cosineSimilarity(vector, entry.embedding) : 0;
        const subjectHit = (fact.subjects || []).some(subject => subject.trim() && query.toLowerCase().includes(subject.toLowerCase()));
        const subjectOnlyChatter = subjectHit && !factIntent && lexical === 0;
        const score = subjectOnlyChatter ? 0 : lexical * 0.6 + Math.max(0, similarity - 0.42) * 1.2
            + (subjectHit && factIntent && (lexical > 0 || similarity >= 0.5) ? 0.12 : 0);
        if (score >= 0.08) ranked.push({ ...fact, score });
    }
    const limit = Number.isFinite(maxResults) ? Math.max(0, Math.min(100, Math.floor(maxResults))) : 6;
    return ranked.sort((a, b) => b.score - a.score || b.source.endMessageId - a.source.endMessageId).slice(0, limit);
}
