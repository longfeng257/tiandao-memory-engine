import { readCharacterStatus } from './character-status.js';
import { characterNameIndex } from './character-memory.js';
import { statusNumber, statusPaths } from './character-details.js';
export { roleplayVariables } from './character-details.js';
import { mergeStateVariables } from './state-variables.js';
import { parseStoryTime } from './story-clock.js';

const fold = value => value.trim().normalize('NFKC').toLowerCase();
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const safe = value => typeof value === 'string' && value.length <= 100 && value.trim()
    && !/^(?:__proto__|constructor|prototype)$/i.test(value);
const placeholder = /^(?:user|char|assistant|character|system|npc|我|你|他|她|玩家|用户|主角|旁白|系统|对方|未知|角色|路人|导演|观察者|旁观者|未命名|无)$/iu;
const clean = (value, size) => typeof value === 'string' && value.length <= size && !/[<>\u0000-\u001f]/u.test(value) ? value.trim() : '';
const blocked = Symbol('A scalar already occupies a parent key');

// Only keep a small typed projection. The original reply never enters the snapshot.
function storyRow(value) {
    if (!object(value) || !Number.isSafeInteger(value.round) || value.round < 1) return null;
    // Preserve existing archive data during normalization and replay only.
    const legacyTitle = clean(value.chapter, 180);
    const raw = value.scene;
    const date = clean(raw?.date, 50), time = clean(raw?.time, 5), place = clean(raw?.place, 200), sky = clean(raw?.sky, 80);
    const scene = date && place && sky && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) ? { date, time, place, sky } : null;
    if (!legacyTitle && !scene) return null;
    const names = [...new Set(Array.isArray(value.names) ? value.names.filter(safe) : [])].slice(0, 100);
    return { round: value.round, ...(legacyTitle ? { chapter: legacyTitle } : {}), scene, names, avatar: names.includes(value.avatar) ? value.avatar : '',
        offstage: value.offstage === true,
        ...(typeof value.focused === 'boolean' ? { focused: value.focused } : {}),
        ...(Number.isSafeInteger(value.endMessageId) && value.endMessageId >= 0 ? { endMessageId: value.endMessageId } : {}) };
}

export function normalizeStatusStory(value) {
    const last = storyRow(value);
    if (last && Array.isArray(value.earlier)) {
        const earlier = value.earlier.slice(-100).map(storyRow).filter(row => row && row.round < last.round);
        if (earlier.length) last.earlier = earlier;
    }
    return last;
}

// A retained archive can move when an earlier turn is deleted. Source identifiers
// in an atomic status delta need the same adjustment as those in a full snapshot.
export function rebaseStatusStory(storage, mapRound, cutoff, removed) {
    const delta = storage?.t === 'o' && storage.v?.statusStory;
    const ledger = storage?.t === 'v' ? storage.v : storage;
    const story = normalizeStatusStory(delta ? delta.v : ledger?.statusStory);
    if (!story) return;
    const { earlier = [], ...last } = story;
    const rows = [...earlier, last].filter(row => {
        row.round = mapRound(row.round);
        if (!row.round) return false;
        if (row.endMessageId >= cutoff) {
            if (row.endMessageId < cutoff + removed) return false;
            row.endMessageId -= removed;
        }
        return true;
    });
    const next = rows.pop();
    if (rows.length) next.earlier = rows;
    if (delta) storage.v.statusStory = next ? { t: 'v', v: next } : { t: 'd' };
    else if (next) ledger.statusStory = next;
    else delete ledger.statusStory;
}

// statusStory is an atomic delta. Reading these markers requires no snapshot replay per round.
export function characterStatusHistory(memory, id) {
    const byRound = new Map();
    const sync = memory.stateSync;
    function append(source, endMessageId) {
        const story = normalizeStatusStory(source);
        if (!story) return;
        const { earlier = [], ...last } = story;
        for (const row of [...earlier, last]) {
            if (!row.scene || (id && !row.names.includes(id))) continue;
            delete row.chapter;
            byRound.set(row.round, { endMessageId: byRound.get(row.round)?.endMessageId ?? endMessageId, ...row });
        }
    }
    function readRecord(item) {
        const delta = item.postStateDelta;
        append(item.postStateSnapshot?.statusStory ?? (delta?.t === 'v' ? delta.v?.statusStory : delta?.v?.statusStory?.v),
            item.stateMessageId ?? item.endMessageId);
    }
    for (const item of memory.archivePool || []) {
        if (item.level === 0 && (!sync?.base || (item.stateMessageId ?? item.endMessageId) <= sync.base.endMessageId)) readRecord(item);
    }
    append(sync?.base?.ledger?.statusStory, sync?.base?.endMessageId);
    for (const item of sync?.entries || []) readRecord(item);
    append(memory.stateLedger?.statusStory, sync?.entries?.at(-1)?.endMessageId ?? sync?.base?.endMessageId ?? memory.lastProcessedMessageId);
    return [...byRound.values()].sort((a, b) => b.round - a.round);
}

function variablePath(variables, to, label) {
    if (!to) return [label];
    const key = Object.hasOwn(variables?.relationship || {}, to) && !Object.hasOwn(variables?.relationships || {}, to)
        ? 'relationship' : 'relationships';
    return [key, to, label];
}

function readPath(root, path) {
    for (const key of path) {
        if (root === undefined) return;
        if (!object(root)) return blocked;
        root = Object.hasOwn(root, key) ? root[key] : undefined;
    }
    return root;
}

// The caller supplies a detached, already validated ledger. Never parse a concatenation
// of player messages and AI replies, or use a later reply when rebuilding an older range.
export function syncCharacterStatus(ledger, previous, round, options = {}) {
    delete ledger.statusStory;
    if (!Number.isSafeInteger(round) || round < 1 || round <= (options.statusBaseRound || 0)) return;
    const batch = options.statusRounds || [{ round, statusText: options.statusText, statusAvatar: options.statusAvatar }];
    const replies = batch.filter(item => item.round > (options.statusBaseRound || 0) && item.round <= round
        && Number.isSafeInteger(item.round) && typeof item.statusText === 'string' && item.statusText.trim())
        .sort((a, b) => a.round - b.round);
    if (!replies.length) return;
    const chars = ledger.characters, identities = characterNameIndex(chars);
    const roster = Object.entries(chars).flatMap(([key, info]) => [key, info.canonicalName, ...(info.aliases || [])]);
    const primary = typeof options.primaryName === 'string' ? options.primaryName.trim() : '';
    const stories = [], updates = new Map();
    function resolve(name) {
        if (!safe(name) || placeholder.test(name)) return '';
        // A score (even a directed one) cannot establish a person's future role.
        return identities.get(fold(name)) || '';
    }
    for (const item of replies) {
        const supplied = typeof item.statusAvatar === 'string' ? item.statusAvatar.trim() : '';
        const candidate = supplied || primary;
        const avatar = candidate && !placeholder.test(candidate) && identities.get(fold(candidate)) !== null ? candidate : '';
        const { rows, story } = readCharacterStatus(item.statusText, avatar ? [...roster, avatar] : roster, { avatar });
        const unique = new Map(), participants = new Set();
        for (const row of rows) {
            const from = resolve(row.from), to = row.to ? resolve(row.to) : '';
            if (!from || (row.to && !to) || (to && fold(from) === fold(to))
                || (options.relationshipMemory === false && !statusNumber(row.value))) continue;
            const key = JSON.stringify([from, to, row.label]);
            const value = /^-?\d+(?:\.\d+)?$/.test(row.value) ? Number(row.value) : row.value;
            unique.set(key, unique.has(key) && unique.get(key)?.value !== value ? null : { from, to, label: row.label, value });
        }
        for (const [key, row] of unique) {
            if (!row) continue;
            const { from, to, label } = row;
            const path = variablePath(chars[from]?.variables, to, label);
            const old = readPath(chars[from]?.variables, path);
            // A status cell must never replace a subtree, or turn a scalar into a subtree.
            if (old === blocked || (old && typeof old === 'object')) continue;
            if (participants.size >= 100 && (!participants.has(from) || (to && !participants.has(to)))) continue;
            participants.add(from);
            if (to) participants.add(to);
            // In a grouped summary an earlier status cannot undo a later model change or removal.
            if (item.round < round && old !== readPath(previous.characters?.[from]?.variables, path)) continue;
            updates.set(key, { ...row, path });
        }
        if (!story) continue;
        const player = avatar && resolve(avatar);
        if (player && story.avatar && Object.hasOwn(chars, player)) participants.add(player);
        const entry = storyRow({ scene: story.scene, offstage: story.offstage, focused: story.focused,
            names: [...participants], avatar: story.avatar ? player : '',
            round: item.round, endMessageId: item.endMessageId });
        if (entry) stories.push(entry);
    }
    const patches = new Map();
    for (const { from, path, value } of updates.values()) {
        if (!patches.has(from)) patches.set(from, { patch: Object.create(null), paths: [] });
        const change = patches.get(from);
        let cursor = change.patch;
        for (const part of path.slice(0, -1)) cursor = cursor[part] ||= Object.create(null);
        cursor[path.at(-1)] = value;
        if (statusNumber(value)) change.paths.push(path);
    }
    for (const [from, { patch, paths }] of patches) {
        try {
            chars[from].variables = mergeStateVariables(chars[from].variables, patch, [], identities);
            const sources = statusPaths([...(chars[from].statusVariablePaths || []), ...paths], chars[from].variables);
            if (sources.length) chars[from].statusVariablePaths = sources;
            else delete chars[from].statusVariablePaths;
        } catch {
            // An optional extra field at the variable size limit must not fail a paid extraction.
        }
    }
    const latest = stories.pop();
    if (!latest) return updates.size > 0;
    ledger.statusStory = stories.length ? { ...latest, earlier: stories.slice(-100) } : latest;
    if (latest.round !== round || !latest.scene || latest.offstage) return true;
    const { date, time, place } = latest.scene;
    const stamp = date + ' ' + time;
    if (parseStoryTime(stamp) && (ledger.time === previous.time || ledger.time === '未知时间')) ledger.time = stamp;
    if (options.sceneMemory === false || !latest.focused) return true;
    // A header can fill a missing place. Only story evidence can move a person.
    for (const key of latest.names) {
        const person = chars[key];
        if (!person || person.present === false || person.locationRound === round
            || (person.location && person.location !== '未知位置')
            || (Array.isArray(previous.sceneState?.routes) && previous.sceneState.routes.some(route => route?.key === key))) continue;
        person.location = place;
        person.locationRound = round;
    }
    return true;
}
