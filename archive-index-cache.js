import { buildPlaceAtlas } from './place-memory.js';
import { narrativeGroups, recallNarrative } from './narrative-memory.js';
import { buildRelationshipIndex } from './relationship-memory.js';
import { worldStoryRecords } from './world-story.js';

// Each live archive owns at most three cutoff/identity variants of each index.
// Entry signatures cover only the builder's inputs, never state snapshots or deltas.
export const ARCHIVE_INDEX_CACHE_LIMIT = 3;
const archives = new WeakMap();
const entries = Object.fromEntries(['place', 'narrative', 'relationship', 'world'].map(kind => [kind, new WeakMap()]));
const emptyArchive = [];

// Typed, exact signatures avoid hash collisions and JSON's undefined/null conflation.
// Walk only selected note payloads; custom toJSON methods and ledger snapshots are not invoked.
function signature(value, seen = new Map()) {
    if (value === null) return 'null';
    if (typeof value !== 'object') return typeof value + ':' + (typeof value === 'string' ? JSON.stringify(value) : String(value));
    if (seen.has(value)) return '@' + seen.get(value);
    seen.set(value, seen.size);
    return (Array.isArray(value) ? 'array:' + value.length : 'object:') + '{'
        + Object.keys(value).map(key => JSON.stringify(key) + ':' + signature(value[key], seen)).join(',') + '}';
}

function eligible(entry, end, kind) {
    if (!entry || entry.level !== 0) return false;
    const integer = kind === 'place' || kind === 'narrative' ? Number.isSafeInteger : Number.isInteger;
    if (!integer(entry.startMessageId) || entry.startMessageId < 0 || !integer(entry.endMessageId)
        || entry.endMessageId < entry.startMessageId || !(entry.endMessageId <= end)) return false;
    if (kind === 'place' && entry.visibility !== undefined && entry.visibility !== 'public') return false;
    if ((kind === 'place' || kind === 'narrative') && entry.stateMessageId !== undefined
        && (!Number.isSafeInteger(entry.stateMessageId) || !(entry.stateMessageId <= end)
            || (kind === 'narrative' && entry.stateMessageId < -1))) return false;
    if (kind === 'narrative' && end !== Infinity && !Number.isSafeInteger(end)) return false;
    return kind === 'world' || (kind === 'place' ? Array.isArray(entry.placeNotes) && entry.placeNotes.length
        : entry[kind === 'narrative' ? 'narrativeNotes' : 'relationNotes']?.length);
}

function sourceTokens(archive, end, kind) {
    const tokens = [], field = { place: 'placeNotes', narrative: 'narrativeNotes', relationship: 'relationNotes', world: 'worldNotes' }[kind];
    for (const entry of archive) {
        if (!eligible(entry, end, kind)) continue;
        const data = [entry.startMessageId, entry.endMessageId, entry.roundRange, entry[field]];
        if (kind === 'place' || kind === 'narrative' || kind === 'relationship') data.push(entry.visibility);
        if (kind === 'place' || kind === 'narrative') data.push(entry.stateMessageId);
        if (kind === 'world') data.push(entry.id, entry.worldDecisions);
        const next = signature(data), previous = entries[kind].get(entry);
        if (previous?.signature === next) tokens.push(previous);
        else {
            const token = { signature: next };
            entries[kind].set(entry, token);
            tokens.push(token);
        }
    }
    return tokens;
}

// Clone before protecting the graph: builders may return original note references.
// Map/Set proxies also reject prototype mutators and never expose their mutable target
// through forEach's third argument. Cycles and shared endpoint/place identities survive.
function readonly(value, seen = new Map()) {
    if (!value || typeof value !== 'object') return value;
    if (seen.has(value)) return seen.get(value);
    if (value instanceof Map || value instanceof Set) {
        const map = value instanceof Map, target = map ? new Map() : new Set();
        const fail = () => { throw new TypeError('Cached archive indexes are read-only'); };
        const methods = new Map();
        const proxy = new Proxy(target, {
            get(collection, key) {
                if (['set', 'add', 'delete', 'clear'].includes(key)) return fail;
                if (key === 'constructor') return map ? Map : Set;
                if (key === 'valueOf') return () => proxy;
                if (key === 'forEach') return (callback, thisArg) => collection.forEach((item, entryKey) => callback.call(thisArg, item, entryKey, proxy));
                const member = Reflect.get(collection, key, collection);
                if (typeof member !== 'function') return member;
                if (!methods.has(key)) methods.set(key, member.bind(collection));
                return methods.get(key);
            },
            set: fail, defineProperty: fail, deleteProperty: fail, setPrototypeOf: fail,
        });
        seen.set(value, proxy);
        if (map) for (const [key, item] of value) target.set(readonly(key, seen), readonly(item, seen));
        else for (const item of value) target.add(readonly(item, seen));
        Object.freeze(target);
        return proxy;
    }
    const copy = Array.isArray(value) ? [] : {};
    seen.set(value, copy);
    for (const key of Object.keys(value)) Object.defineProperty(copy, key, {
        value: readonly(value[key], seen), enumerable: true, configurable: true, writable: true,
    });
    return Object.freeze(copy);
}

function cached(kind, archive, end, context, build, owner = archive) {
    archive = Array.isArray(archive) ? archive : emptyArchive;
    owner = owner && typeof owner === 'object' ? owner : archive;
    let buckets = archives.get(owner);
    if (!buckets) archives.set(owner, buckets = new Map());
    let results = buckets.get(kind);
    if (!results) buckets.set(kind, results = []);
    const tokens = sourceTokens(archive, end, kind);
    const match = results.findIndex(result => Object.is(result.end, end) && result.context === context
        && result.tokens.length === tokens.length && result.tokens.every((token, index) => token === tokens[index]));
    if (match >= 0) {
        const [hit] = results.splice(match, 1);
        results.push(hit);
        return hit.value;
    }
    const value = readonly(build(archive.filter(entry => eligible(entry, end, kind))));
    results.push({ end, context, tokens, value });
    if (results.length > ARCHIVE_INDEX_CACHE_LIMIT) results.shift();
    return value;
}

// cacheOwner lets a short-lived, filtered scene view share its source archive's budget.
// The selected entries remain part of the key, so a stricter view cannot reuse a broader one.
export function cachedBuildPlaceAtlas(archive = emptyArchive, generationEnd = Infinity, cacheOwner = archive) {
    return cached('place', archive, generationEnd, '', source => buildPlaceAtlas(source, generationEnd), cacheOwner);
}

export function cachedNarrativeGroups(archive = emptyArchive, generationEnd = Infinity, cacheOwner = archive, characters = {}) {
    const owners = Object.entries(characters || {}).map(([key, info]) => [key, info?.canonicalName, info?.aliases]);
    return cached('narrative', archive, generationEnd, signature(owners),
        source => narrativeGroups(source, generationEnd, characters), cacheOwner);
}

export function cachedRecallNarrative(archive, options = {}) {
    return recallNarrative(archive, { ...options, groups: cachedNarrativeGroups(archive,
        options.generationEnd ?? Infinity, options.cacheOwner ?? archive, options.characters) });
}

export function cachedBuildRelationshipIndex(archive = emptyArchive, characters = {}, options = {}, cacheOwner = archive) {
    const { generationEnd = Infinity, includeGrowth = false } = options;
    const identities = Object.entries(characters).map(([key, info]) => [key, info.canonicalName, info.aliases,
        ...(includeGrowth ? [(info.growth || []).filter(growth => growth.dimension === 'relationship')
            .map(growth => [growth.target, growth.key, growth.evidence, growth.state, growth.sourceRound])] : [])]);
    return cached('relationship', archive, generationEnd, signature([Boolean(includeGrowth), identities]),
        source => buildRelationshipIndex(source, characters, options), cacheOwner);
}

export function cachedWorldStoryRecords(archive = emptyArchive, generationEnd = Infinity, cacheOwner = archive) {
    return cached('world', archive, generationEnd, '', source => worldStoryRecords(source, generationEnd), cacheOwner);
}
