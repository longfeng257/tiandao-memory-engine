import { consequenceIdentity } from './story-consequences.js';

const fold = value => String(value ?? '').trim().normalize('NFKC').toLowerCase();
const range = value => {
    const match = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(String(value || ''));
    if (!match) return null;
    const start = Number(match[1]), end = Number(match[2] ?? match[1]);
    return Number.isSafeInteger(start) && start > 0 && Number.isSafeInteger(end) && end >= start ? { start, end } : null;
};

function hash64(value) {
    let hash = 14695981039346656037n;
    for (const code of String(value)) hash = BigInt.asUintN(64, (hash ^ BigInt(code.codePointAt(0))) * 1099511628211n);
    return hash.toString(16).padStart(16, '0');
}

export function stableArchiveId(kind, value) {
    return `${kind}-v1:${hash64(JSON.stringify(value))}`;
}

const matterIdentity = note => JSON.stringify(note.kind === 'consequence'
    ? consequenceIdentity(note) : [note.kind, fold(note.name), fold(note.topic)]);
const validSource = entry => entry?.level === 0 && range(entry.roundRange)
    && Number.isSafeInteger(entry.endMessageId) && entry.endMessageId >= 0;

/** Derive stable entity/event/thread IDs and causal links from authoritative L0 notes. */
export function buildArchiveEventIndex(archive = [], { generationEnd = Infinity } = {}) {
    const entries = (Array.isArray(archive) ? archive : []).filter(entry => validSource(entry)
        && entry.endMessageId <= generationEnd).slice().sort((a, b) => a.endMessageId - b.endMessageId);
    const events = [], edges = [], issues = [], matterEvents = new Map();
    const entity = (kind, key) => stableArchiveId(kind, String(key || '').trim());
    const add = (category, note, source, index, matter = null, entityIds = []) => {
        const sourceIdentity = source.id || `${source.roundRange}:${source.startMessageId ?? ''}:${source.endMessageId}`;
        const eventId = stableArchiveId('event', [sourceIdentity, category, index, note.id || '', note.evidence || '', note.topic || '']);
        const matterId = matter || stableArchiveId(`${category}-matter`, [note.kind, note.name, note.topic]);
        const event = { eventId, matterId, category, kind: note.kind, name: note.name || note.thread || '',
            topic: note.topic || note.thread || '', sourceId: sourceIdentity, roundRange: source.roundRange,
            endMessageId: source.endMessageId, visibility: note.visibility || 'public', evidence: note.evidence || '',
            entityIds: [...new Set(entityIds.filter(Boolean))], note };
        events.push(event);
        if (category === 'narrative' && note.visibility === 'public') {
            if (!matterEvents.has(matterIdentity(note))) matterEvents.set(matterIdentity(note), []);
            matterEvents.get(matterIdentity(note)).push(event);
        }
        return event;
    };

    for (const source of entries) {
        for (const [index, note] of (source.narrativeNotes || []).entries()) {
            const owner = ['experience', 'consequence'].includes(note.kind) ? entity('person', note.ownerEntityId || note.name) : '';
            const people = note.kind === 'consequence' && note.targetEntityId ? [note.targetEntityId] : note.people || [];
            const event = add('narrative', note, source, index, stableArchiveId('matter', matterIdentity(note)),
                [...people.map(name => entity('person', name)), ...(note.places || []).map(name => entity('place', name)), owner]);
            if (note.cause) {
                const candidates = matterEvents.get(matterIdentity(note.cause)) || [];
                const prior = candidates.filter(item => item.endMessageId < event.endMessageId);
                if (!prior.length) issues.push({ code: 'dangling-cause', eventId: event.eventId, roundRange: event.roundRange,
                    detail: `前因「${note.cause.name} · ${note.cause.topic}」缺少唯一可见的前序事项` });
                else {
                    const cause = prior.at(-1);
                    edges.push({ type: 'causedBy', from: event.eventId, to: cause.eventId });
                }
            }
            for (const prerequisite of note.trigger?.resolved || []) {
                const candidates = matterEvents.get(matterIdentity(prerequisite)) || [];
                const prior = candidates.filter(item => item.endMessageId < event.endMessageId && ['resolved', 'ended'].includes(item.note.status));
                if (!prior.length) issues.push({ code: 'dangling-prerequisite', eventId: event.eventId, roundRange: event.roundRange,
                    detail: `前置事项「${prerequisite.name} · ${prerequisite.topic}」缺少已解决的前序记录` });
                else edges.push({ type: 'requires', from: event.eventId, to: prior.at(-1).eventId });
            }
        }
        for (const [index, note] of (source.worldNotes || []).entries()) {
            const actor = entity(note.actorType === 'faction' ? 'faction' : 'person', note.actorEntityId || note.actor);
            const threadId = stableArchiveId('world-thread', [note.actorType || 'character', actor, fold(note.thread)]);
            const event = add('world', note, source, index, threadId, [actor, ...(note.location ? [entity('place', note.location)] : [])]);
            event.threadId = threadId;
        }
        for (const [index, note] of (source.placeNotes || []).entries()) {
            const placeId = note.placeId || stableArchiveId('place', [fold(note.name), fold(note.region), fold(note.parent)]);
            add('place', note, source, index, placeId, [placeId, ...(note.people || []).map(name => entity('person', name))]);
        }
        for (const [index, note] of (source.relationNotes || []).entries()) {
            const fromId = entity('person', note.fromEntityId || note.fromKey || note.from);
            const toId = entity('person', note.toEntityId || note.toKey || note.to);
            const relation = add('relationship', note, source, index,
                stableArchiveId('relation-thread', [fromId, toId, note.kind, fold(note.topic)]), [fromId, toId]);
            edges.push({ type: 'directedRelation', from: fromId, to: toId, eventId: relation.eventId });
        }
    }
    const eventsById = new Map(events.map(event => [event.eventId, event]));
    return { events, edges, issues, eventsById, entityId: entity };
}
