import { extractBigramsAndTokens } from './raw-vectors.js';

const archives = new WeakMap();
const MAX_STALE_ENTRIES = 64;

function removeEntry(index, item) {
    const previous = index.entries.get(item);
    if (!previous) return;
    for (const token of previous.tokens) {
        const posting = index.postings.get(token);
        posting?.delete(item);
        if (posting?.size === 0) index.postings.delete(token);
    }
    index.entries.delete(item);
}

function updateEntry(index, item) {
    const text = String(item?.text || '');
    const keywords = Array.isArray(item?.keywords) ? item.keywords.join(' ') : '';
    const signature = `${text}\u0000${keywords}`;
    const previous = index.entries.get(item);
    if (previous?.signature === signature) return previous.tokens;
    if (previous) removeEntry(index, item);
    const tokens = extractBigramsAndTokens(`${text} ${keywords}`);
    index.entries.set(item, { signature, tokens });
    for (const token of tokens) {
        if (!index.postings.has(token)) index.postings.set(token, new Set());
        index.postings.get(token).add(item);
    }
    return tokens;
}

/** Return archive entries matching at least one query term using an ephemeral postings index. */
export function selectLexicalArchiveCandidates(archive, queryTokens) {
    const source = Array.isArray(archive) ? archive : [];
    if (!source.length || !(queryTokens instanceof Set) || !queryTokens.size) return new Set();
    let index = archives.get(source);
    if (!index) {
        index = { entries: new Map(), postings: new Map() };
        archives.set(source, index);
    }
    const live = new Set();
    for (const item of source) {
        if (!item || typeof item !== 'object') continue;
        live.add(item);
        updateEntry(index, item);
    }
    if (index.entries.size > live.size + MAX_STALE_ENTRIES) {
        for (const item of index.entries.keys()) if (!live.has(item)) removeEntry(index, item);
    }
    const matches = new Set();
    for (const token of queryTokens) for (const item of index.postings.get(token) || []) {
        if (live.has(item)) matches.add(item);
    }
    return matches;
}
