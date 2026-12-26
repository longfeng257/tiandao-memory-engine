import { compareParsedStoryTime, parseStoryTime } from './story-clock.js';
import { characterNameIndex } from './character-memory.js';
import { resolvePlace } from './place-identity.js';

const fold = term => term.trim().normalize('NFKC').toLowerCase();
const fields = ['present', 'location', 'canonicalName', 'aliases', 'inventory'];

// Read the surviving state chain once. The live chain owns its entire interval,
// including a base snapshot also represented by an L0. Never replay model prose.
function earlierStates(memory, end) {
    const base = memory.stateSync?.base;
    const limit = base ? Math.min(end, base.endMessageId) : end;
    const states = [];
    for (const entry of memory.archivePool || []) {
        const at = entry.stateMessageId ?? entry.endMessageId;
        if (entry.level !== 0 || !Number.isSafeInteger(entry.endMessageId) || entry.endMessageId >= limit
            || !Number.isSafeInteger(at) || at < 0 || at >= limit) continue;
        states.push({ at, entry: entry.visibility && entry.visibility !== 'public' ? {} : entry });
    }
    states.sort((a, b) => a.at - b.at || a.entry.endMessageId - b.entry.endMessageId);
    if (base && base.endMessageId < end) {
        states.push({ at: base.endMessageId, entry: { postStateSnapshot: base.ledger } });
        for (const entry of memory.stateSync.entries || []) {
            if (entry.endMessageId >= end) break;
            states.push({ at: entry.endMessageId, entry });
        }
    }
    return states;
}

function applyCharacters(characters, delta) {
    if (!delta) return characters;
    if (delta.t === 'v') return { ...delta.v };
    if (delta.t !== 'o') return {};
    for (const [key, patch] of Object.entries(delta.v || {})) {
        if (['__proto__', 'constructor', 'prototype'].includes(key)) continue;
        if (patch?.t === 'd') delete characters[key];
        else if (patch?.t === 'v') characters[key] = patch.v;
        else if (patch?.t === 'o') {
            const info = { ...characters[key] };
            for (const field of fields) {
                const change = patch.v?.[field];
                if (change?.t === 'd') delete info[field];
                else if (change?.t === 'v') info[field] = change.v;
            }
            characters[key] = info;
        }
    }
    return characters;
}

function archivedScene(characters, state, primaryName, context, inventory) {
    const index = characterNameIndex(characters);
    const ids = new Set(Object.keys(characters).filter(key => characters[key] && characters[key].present !== false));
    const primary = state?.viewpoint ?? (primaryName && index.get(fold(primaryName)));
    const routes = new Map((state?.routes || []).map(route => [route.key, route]));
    const places = new Set(), people = new Set();
    for (const [name, id] of index) if (id && ids.has(id)) people.add(name);
    const local = state?.place ? [state.place] : (ids.has(primary) ? [primary] : [...ids]).map(id => {
        const at = routes.get(id);
        return at ? at.status === 'at' && at.destination : characters[id].location;
    });
    for (const name of local) {
        if (!name || typeof name !== 'string' || /^未知|^不明/.test(name)) continue;
        const atlas = context?.atlas, place = atlas && resolvePlace(atlas, name);
        if (!place) {
            if (place !== false) places.add(fold(name));
        } else for (const part of [place, ...place.ancestors]) {
            for (const term of part.aliases) if (atlas.terms.get(fold(term))?.size === 1) places.add(fold(term));
        }
    }
    const held = inventory({ characters }, ids);
    const items = new Set(held.items.map(fold));
    for (const item of held.ambiguousItems) items.delete(fold(item));
    return { people, places, items };
}

function project(states, withScene, sceneAt) {
    let characters, time, state, scene;
    const frames = [];
    for (const { at, entry } of states) {
        const delta = entry.postStateDelta;
        const snapshot = entry.postStateSnapshot ?? (delta?.t === 'v' && delta.v);
        if (snapshot) {
            time = snapshot.time;
            characters = { ...snapshot.characters };
            state = snapshot.sceneState;
            scene = undefined;
        } else if (characters && delta?.t === 'o') {
            if (delta.v?.time) time = delta.v.time.t === 'v' ? delta.v.time.v : undefined;
            if (delta.v?.sceneState) {
                state = delta.v.sceneState.t === 'v' ? delta.v.sceneState.v : undefined;
                scene = undefined;
            }
            const patch = delta.v?.characters;
            if (withScene && patch && (patch.t !== 'o' || Object.values(patch.v || {}).some(change =>
                change?.t !== 'o' || fields.some(key => change.v?.[key])))) {
                characters = applyCharacters(characters, patch);
                scene = undefined;
            }
        } else {
            time = characters = state = scene = undefined;
        }
        if (withScene && characters) scene ??= sceneAt(characters, state);
        frames.push({ at, time, date: parseStoryTime(time), scene, valid: Boolean(characters) });
    }
    return frames;
}

// A slot belongs to a story date, not a generation attempt. Rebuild the same
// slots for previews, swipes, a restored backup and an earlier branch cutoff.
// Zero allows the first natural cue only. Direct requests bypass scheduling.
export function clueReminderSchedule(memory, ledgerSource, lastReply, settings, primaryName, scene, inventory) {
    const { endMessageId: end, ledger } = ledgerSource;
    const value = settings.clueReminderDays;
    const days = Number.isInteger(value) && value >= 0 && value <= 365 ? value : 3;
    let states, simple, detailed;
    const today = parseStoryTime(ledger?.time);
    const sceneAt = (characters, state) => archivedScene(characters, state, primaryName, scene.placeContext, inventory);
    return ({ note, endMessageId: source }, ready) => {
        const trigger = note.trigger, threshold = trigger.notBefore;
        if (threshold && (end < 0 || end !== lastReply || source >= end)) return null;
        const withScene = Boolean(trigger.people || trigger.places || trigger.items);
        states ??= earlierStates(memory, end);
        if (withScene) detailed ??= project(states, true, sceneAt);
        else simple ??= detailed ?? project(states, false, sceneAt);
        const frames = withScene ? detailed : simple;
        const gate = parseStoryTime(threshold);
        let crossed = !threshold, previous, last, count = 0;
        const due = date => !count || (date && last.calendar === date.calendar && date.day - last.day >= days);
        for (const frame of frames) {
            if (frame.at < source) continue;
            if (gate) {
                const order = compareParsedStoryTime(frame.date, gate);
                const reached = order === 'same' || order === 'after';
                if (reached && previous === 'before') crossed = true;
                previous = order;
                if (!reached || !crossed) continue;
            }
            if (!frame.valid || !due(frame.date) || !ready(frame)) continue;
            last = frame.date;
            count++;
            if (!days || !last) return null;
        }
        if (!crossed && previous !== 'before') return null;
        return due(today) ? count : null;
    };
}
