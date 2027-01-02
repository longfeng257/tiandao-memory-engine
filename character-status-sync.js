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
const playerLabel = /^(?:user|玩家|用户)$/iu;
const clean = (value, size) => typeof value === 'string' && value.length <= size && !/[<>\u0000-\u001f]/u.test(value) ? value.trim() : '';
const blocked = Symbol('A scalar already occupies a parent key');

// Only keep a small typed projection. The original reply never enters the snapshot.
function storyRow(value) {
    if (!object(value) || !Number.isSafeInteger(value.round) || value.round < 1) return null;
    // Preserve existing archive data during normalization and replay only.
    const legacyTitle = clean(value.chapter, 180);
    const raw = value.scene;
    const date = clean(raw?.date, 50), time = clean(raw?.time, 5), place = clean(raw?.place, 200), sky = clean(raw?.sky, 80);
    const stage = clean(raw?.stage, 100), countdown = clean(raw?.countdown, 160);
    const scene = date && place && sky && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
        ? { date, time, place, sky, ...(stage ? { stage } : {}), ...(countdown ? { countdown } : {}) } : null;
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

// Compare only direct relationship cells. Keep the original key and type in
// storage even when a writer shortens 好感度 to 好感 or quotes a number.
const metric = label => /^(?:关系|关系阶段|关系状态)$/u.test(label) ? '关系阶段' : fold(label).replace(/[度值]$/u, '');
const direction = (from, to, label) => JSON.stringify([from, to, metric(label)]);

function comparable(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return;
    const text = String(value).trim().replace('％', '%').replace('−', '-').replace(/\s*\/\s*/u, '/');
    return /^[-+]?\d+(?:\.\d+)?$/u.test(text) ? Number(text) : text;
}

// A separate statement in the story can support a model write. It is not
// a source of new cells. Keep the names, metric and value in one clause.
function proseConfirms(clauses, identities, from, to, label, value) {
    if (!clauses.length) return false;
    const names = id => [...identities].filter(([, key]) => key === id).map(([name]) => name.replace(/\s/g, ''));
    const owners = names(from), targets = names(to);
    const field = metric(label) === '关系阶段' ? '关系' : metric(label);
    const expected = fold(String(value));
    for (const clause of clauses) {
        const start = clause.indexOf(field);
        if (start < 0) continue;
        const prefix = clause.slice(0, start).replace(/[的:]+$/u, '');
        if (!owners.some(name => targets.some(target => prefix.endsWith(name + '对' + target)))) continue;
        const rest = clause.slice(start + field.length).replace(/^(?:阶段|状态|度|值)?(?:是|为|变为|达到|[:=])?/u, '');
        if (rest.startsWith(expected) && !/^[\d.%/]/u.test(rest.slice(expected.length))) return true;
    }
    return false;
}

function* relationshipCells(variables) {
    for (const root of ['relationships', 'relationship']) {
        if (!object(variables[root])) continue;
        for (const [target, fields] of Object.entries(variables[root])) {
            if (!object(fields)) continue;
            for (const [label, value] of Object.entries(fields)) yield { root, target, fields, label, value };
        }
    }
}

// The model may have transposed the same cell before local status sync.
// Undo only that write, never an independently supported opposite direction
// or a prior value. Run after successful local writes, including size checks.
function undoReverseCopies(chars, previous, identities, updates, applied, statusProse, unassigned) {
    const evidence = new Map(), targets = new Set();
    let prose;
    for (const { from, to, label, value } of updates.values()) {
        if (!to || !applied.has(from)) continue;
        const key = direction(from, to, label);
        const cell = comparable(value);
        evidence.set(key, evidence.has(key) && evidence.get(key) !== cell ? null : cell);
        targets.add(to);
    }
    // An unattributed spectator score cannot establish a pair, even if the
    // model supplies a guessed target. Independently stated pairs still win.
    if (unassigned.size) for (const key of Object.keys(chars)) targets.add(key);
    let corrected = false;
    for (const owner of targets) {
        const person = chars[owner], variables = person?.variables;
        if (!object(variables?.relationships) && !object(variables?.relationship)) continue;
        const prior = previous.characters?.[owner];
        // The model merge may have just resolved an old alias to a ledger ID.
        // Compare against the same identity projection, not the old spelling.
        let before;
        try { before = mergeStateVariables(prior?.variables, undefined, [], identities); }
        catch { continue; }
        const priorPaths = statusPaths(prior?.statusVariablePaths, prior?.variables).filter(path => path.length === 3);
        for (const path of priorPaths) {
            if (path[0] === 'relationships') path[1] = identities.get(fold(path[1])) || path[1];
        }
        const restored = [];
        for (const { root, target, fields, label, value } of relationshipCells(variables)) {
            const other = identities.get(fold(target));
            if (!other || evidence.has(direction(owner, other, label))) continue;
            const opposite = evidence.get(direction(other, owner, label));
            const cell = comparable(value);
            const unsupported = unassigned.has(direction(owner, cell, label)) || unassigned.has(direction(other, cell, label));
            if (!unsupported && (opposite == null || opposite === '待核' || opposite !== cell)) continue;
            prose ??= fold(statusProse || '').split(/[\n。！？;；,，|｜]/u)
                .map(s => s.replace(/\s/g, '').replace(/→|->|⇒|=>/gu, '对')).filter(s => s.includes('对'));
            if (proseConfirms(prose, identities, owner, other, label, cell)) continue;

            const path = [root, target, label];
            const old = readPath(root === 'relationships' && target !== other ? prior?.variables : before, path);
            if (old === blocked) continue;
            corrected = true;
            if (old === undefined) {
                delete fields[label];
                if (!Object.keys(fields).length) delete variables[root][target];
                if (!Object.keys(variables[root]).length) delete variables[root];
            } else {
                fields[label] = old;
                if (priorPaths.some(p => p.every((part, i) => part === path[i]))) restored.push(path);
            }
        }
        if (restored.length) person.statusVariablePaths = statusPaths([...(person.statusVariablePaths || []), ...restored], variables);
        if (!Object.keys(variables).length) delete person.variables;
    }
    return corrected;
}

// The caller supplies a detached, already validated ledger. Never parse a concatenation
// of player messages and AI replies, or use a later reply when rebuilding an older range.
export function syncCharacterStatus(ledger, previous, round, options = {}) {
    const fillMissing = options.fillMissingPlayerScores === true;
    if (!fillMissing) delete ledger.statusStory;
    if (!Number.isSafeInteger(round) || round < 1 || round <= (options.statusBaseRound || 0)) return;
    const batch = options.statusRounds || [{ round, statusText: options.statusText, statusAvatar: options.statusAvatar }];
    const replies = batch.filter(item => item.round > (options.statusBaseRound || 0) && item.round <= round
        && Number.isSafeInteger(item.round) && typeof item.statusText === 'string' && item.statusText.trim())
        .sort((a, b) => a.round - b.round);
    if (!replies.length) return;
    const chars = ledger.characters, identities = characterNameIndex(chars);
    const roster = Object.entries(chars).flatMap(([key, info]) => [key, info.canonicalName, ...(info.aliases || [])]);
    const primary = typeof options.primaryName === 'string' ? options.primaryName.trim() : '';
    const stories = [], updates = new Map(), unassigned = new Set();
    const existingMetrics = new Map();
    function resolve(name, avatar) {
        if (!safe(name) || options.blocked?.(name)) return '';
        if (placeholder.test(name) && name !== avatar && !options.namesakes?.has(fold(name))
            && !chars[identities.get(fold(name))]?.storyNamesake) return '';
        // A score (even a directed one) cannot establish a person's future role.
        return identities.get(fold(name)) || '';
    }
    for (const item of replies) {
        const supplied = typeof item.statusAvatar === 'string' ? item.statusAvatar.trim() : '';
        const candidate = supplied || primary;
        const player = identities.get(fold(candidate));
        const offstage = item.offstage === true || options.offstage === true;
        if (fillMissing && (!player || offstage)) continue;
        const avatar = player && (!placeholder.test(candidate) || playerLabel.test(candidate) || options.playerMode === 'player') ? candidate : '';
        const { rows, story } = readCharacterStatus(item.statusText, roster, { avatar, offstage, playerMode: options.playerMode,
            onUnassigned: offstage && !item.cutaway ? row => {
                const owner = resolve(row.from, '');
                if (owner) unassigned.add(direction(owner, comparable(row.value), row.label));
            } : undefined });
        const unique = new Map(), participants = new Set();
        for (const row of rows) {
            const from = resolve(row.from, avatar), to = row.to ? resolve(row.to, avatar) : '';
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
            if (fillMissing) {
                if (to !== player || old !== undefined || row.value === '待核') continue;
                // An existing value may use an alias, a shortened metric or the legacy singular root.
                if (!existingMetrics.has(from)) {
                    const fields = new Set();
                    for (const cell of relationshipCells(chars[from].variables || {})) {
                        const target = identities.get(fold(cell.target));
                        if (target) fields.add(direction(from, target, cell.label));
                    }
                    existingMetrics.set(from, fields);
                }
                if (existingMetrics.get(from).has(direction(from, player, label))) continue;
            }
            // A status cell must never replace a subtree, or turn a scalar into a subtree.
            if (old === blocked || (old && typeof old === 'object')) continue;
            if (participants.size >= 100 && (!participants.has(from) || (to && !participants.has(to)))) continue;
            participants.add(from);
            if (to) participants.add(to);
            // In a grouped summary an earlier status cannot undo a later model change or removal.
            if (item.round < round && old !== row.value && old !== readPath(previous.characters?.[from]?.variables, path)) continue;
            updates.set(key, { ...row, path });
        }
        if (!story || fillMissing) continue;
        for (const name of story.names) {
            const key = resolve(name, avatar);
            if (key && participants.size < 100) participants.add(key);
        }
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
    const applied = new Set();
    for (const [from, { patch, paths }] of patches) {
        try {
            chars[from].variables = mergeStateVariables(chars[from].variables, patch, [], fillMissing ? undefined : identities);
            const sources = statusPaths([...(chars[from].statusVariablePaths || []), ...paths], chars[from].variables);
            if (sources.length) chars[from].statusVariablePaths = sources;
            else delete chars[from].statusVariablePaths;
            applied.add(from);
        } catch {
            // An optional extra field at the variable size limit must not fail a paid extraction.
        }
    }
    if (fillMissing) return applied.size > 0;
    const corrected = options.relationshipMemory !== false
        && undoReverseCopies(chars, previous, identities, updates, applied, options.statusProse, unassigned);
    const latest = stories.pop();
    if (!latest) return updates.size > 0 || corrected;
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
