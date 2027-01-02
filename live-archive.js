import { buildEvidenceView } from './evidence-view.js';
import { NARRATIVE_EXTRACTION_RULE, normalizeNarrativeNotes } from './narrative-memory.js';
import { PLACE_EXTRACTION_RULE, normalizePlaceNotes } from './place-memory.js';
import { RELATION_EXTRACTION_RULE, normalizeRelationNotes } from './relationship-memory.js';
import { resolveWorldMode, worldExtractionRule, normalizeWorldNotes, normalizeWorldDecisions } from './world-story.js';

const categories = ['placeNotes', 'relationNotes', 'narrativeNotes', 'worldNotes'];
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sourceFields = new Set(['version', 'startMessageId', 'endMessageId', 'roundRange', 'signature', 'processed', 'archiveIssues',
    'placeNotes', 'relationNotes', 'narrativeNotes', 'worldNotes', 'worldDecisions']);
function hashText(value) {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index++) { hash ^= value.charCodeAt(index); hash = Math.imul(hash, 16777619); }
    return (hash >>> 0).toString(36);
}

export function enabledArchiveCategories(settings = {}) {
    return categories.filter(field => field === 'placeNotes' ? settings.placeMemory === true
        : field === 'relationNotes' ? settings.relationshipMemory === true
        : field === 'narrativeNotes' ? settings.narrativeMemory === true
        : resolveWorldMode(settings) !== 'off');
}

export function buildArchiveStateInstruction(settings = {}, { allowWorldSimulation = false, archiveLocation = '与 changes 同级的 archive 对象' } = {}) {
    const enabled = enabledArchiveCategories(settings);
    if (!enabled.length) return '';
    const rules = [];
    if (enabled.includes('placeNotes')) rules.push(PLACE_EXTRACTION_RULE);
    if (enabled.includes('relationNotes')) rules.push(RELATION_EXTRACTION_RULE);
    if (enabled.includes('narrativeNotes')) rules.push(NARRATIVE_EXTRACTION_RULE);
    if (enabled.includes('worldNotes')) {
        rules.push(worldExtractionRule(resolveWorldMode(settings), { narrativeMemory: settings.narrativeMemory === true }));
        if (!allowWorldSimulation) rules.push('本次只读取已发生的正文变化，worldNotes 仅返回 kind=observed，不生成 kind=proposed。');
    }
    rules.push('这些类别跟随本次状态请求检查，所有档案数组只放在' + archiveLocation + '内。每个启用字段都必须返回数组；检查后无变化返回空数组。证据必须来自本次剧情原文，不能用状态输出、旧档案或设定补造依据。人物知情范围、私密性和方向性沿用各类别规则。');
    return rules.join('\n');
}

function normalizeNotes(field, value, context) {
    if (field === 'placeNotes') return normalizePlaceNotes(value, { sourceText: context.publicText,
        fromModel: true, storyTime: context.placeTime, onSkip: context.onSkip });
    if (field === 'relationNotes') return normalizeRelationNotes(value, { sourceText: context.text, publicText: context.publicText,
        characters: context.characters || {}, fromModel: true, onSkip: context.onSkip });
    if (field === 'narrativeNotes') return normalizeNarrativeNotes(value, { sourceText: context.text, publicText: context.publicText,
        characters: context.characters || {}, fromModel: true, singleRoundTime: context.singleRoundTime });
    const notes = normalizeWorldNotes(value, { sourceText: context.publicText, characters: context.characters || {},
        factions: context.factions || [], storyTime: context.storyTime || '',
        mode: resolveWorldMode(context.settings), fromModel: true, userName: context.userName, onSkip: context.onSkip });
    const result = [], proposed = new Map();
    for (const note of notes) {
        if (note.kind === 'observed') { result.push(note); continue; }
        if (!context.allowWorldSimulation) continue;
        const trigger = JSON.stringify([note.actorType ?? 'character', note.actor, note.thread.normalize('NFKC').toLowerCase(),
            note.evidence.normalize('NFKC').replace(/[\s\p{P}]/gu, '')]);
        if (proposed.has(trigger)) {
            // Conflicting severity must never auto-accept a major event as routine.
            const index = proposed.get(trigger);
            if (note.impact === 'major' && result[index].impact !== 'major') result[index] = note;
            context.onSkip();
        } else {
            proposed.set(trigger, result.length);
            result.push(note);
        }
    }
    return result;
}

// A grouped summary can read the whole dialogue, but each archive category owns only its gaps.
export function planArchiveExtraction(settings, archives, start, end, roundSources, dialogueText) {
    const plan = {};
    const rows = Array.from({ length: end - start + 1 }, (_, i) => start + i);
    for (const field of enabledArchiveCategories(settings)) {
        const covered = new Set();
        for (const source of archives || []) {
            if (!source.processed.includes(field)) continue;
            const [first, last = first] = source.roundRange.split('-').map(Number);
            for (let n = Math.max(first, start); n <= Math.min(last, end); n++) covered.add(n);
        }
        const missing = rows.filter(n => !covered.has(n));
        if (!missing.length) continue;
        const selected = roundSources?.filter(row => !covered.has(row.round));
        // Without per-round evidence a partial overlap cannot safely be attributed.
        if (covered.size && !selected?.length) continue;
        const evidence = buildEvidenceView(selected ? selected.flatMap(row => row.sources) : dialogueText, settings);
        plan[field] = { ...evidence, missing, partial: covered.size > 0 };
    }
    return plan;
}

export function checkArchiveFields(payload, settings, plan, context) {
    const result = {}, processed = [], issues = [];
    const requiredFields = new Set(Array.isArray(context.requiredFields) ? context.requiredFields : []);
    for (const [field, evidence] of Object.entries(plan)) {
        const raw = payload?.[field];
        if (raw === undefined) {
            if (requiredFields.has(field)) issues.push(field);
            continue;
        }
        if (!Array.isArray(raw)) { issues.push(field); continue; }
        try {
            const factions = [...(context.factions || []), ...(result.narrativeNotes || [])
                .filter(note => note.kind === 'faction' && note.visibility === 'public').map(note => note.name)];
            // Intentionally omitted routine activity counts as checked, unlike invalid evidence.
            let skipped = 0;
            const rows = context.blocked ? raw.filter(note => {
                const names = field === 'relationNotes' ? [note?.from, note?.to]
                    : field === 'worldNotes' ? [note?.actor, ...[note?.knownBy].flat()]
                    : [note?.ownerEntityId, note?.kind === 'experience' && note?.name, ...[note?.people].flat()];
                if (!names.some(context.blocked)) return true;
                skipped++;
                return false;
            }) : raw;
            const notes = normalizeNotes(field, rows, { ...context, ...evidence, settings, factions,
                onSkip: () => skipped++ });
            if (notes.length) result[field] = notes;
            if (!raw.length || notes.length + skipped === raw.length) processed.push(field);
            else issues.push(field);
        } catch { issues.push(field); }
    }
    if (issues.length) result.archiveIssues = [...new Set(issues)];
    return { ...result, processed };
}

// Remove stale narrative data after a successful rebuild while preserving other archive categories.
export function invalidateNarrativeArchiveRange(stateSync, startMessageId, endMessageId) {
    if (!stateSync || !Number.isSafeInteger(startMessageId) || !Number.isSafeInteger(endMessageId)
        || endMessageId < startMessageId) return false;
    let changed = false;
    const invalidate = source => {
        if (!source || !Number.isSafeInteger(source.startMessageId) || !Number.isSafeInteger(source.endMessageId)
            || source.endMessageId < startMessageId || source.startMessageId > endMessageId) return source;
        const hasNarrative = source.processed?.includes('narrativeNotes')
            || source.archiveIssues?.includes('narrativeNotes') || source.narrativeNotes?.length;
        if (!hasNarrative) return source;
        changed = true;
        return { ...source,
            processed: (source.processed || []).filter(field => field !== 'narrativeNotes'),
            archiveIssues: [...new Set([...(source.archiveIssues || []).filter(field => field !== 'narrativeNotes'), 'narrativeNotes'])],
            narrativeNotes: [],
        };
    };
    if (Array.isArray(stateSync.archives)) stateSync.archives = stateSync.archives.map(invalidate);
    if (Array.isArray(stateSync.entries)) {
        stateSync.entries = stateSync.entries.map(entry => entry?.archiveSource
            ? { ...entry, archiveSource: invalidate(entry.archiveSource) } : entry);
    }
    return changed;
}

export function buildLiveArchiveSource(payload, settings, context = {}) {
    const requiredFields = Array.isArray(context.requiredFields)
        ? context.requiredFields : settings.narrativeMemory === true ? ['narrativeNotes'] : [];
    if (!isRecord(payload?.archive) && !requiredFields.length) return null;
    const sourceText = String(context.sourceText || '');
    const evidence = { text: sourceText, publicText: context.publicText ?? sourceText };
    const plan = Object.fromEntries(enabledArchiveCategories(settings).map(field => [field, evidence]));
    const singleRoundTime = /^\d+$/.test(context.roundRange) ? context.storyTime : '';
    const checked = checkArchiveFields(isRecord(payload?.archive) ? payload.archive : {}, settings, plan,
        { ...context, placeTime: singleRoundTime, singleRoundTime, requiredFields });
    if (!checked.processed.length && !checked.archiveIssues) return null;
    try {
        return normalizeLiveArchiveSource({ version: 1, startMessageId: context.startMessageId,
            endMessageId: context.endMessageId, roundRange: String(context.roundRange || ''),
            signature: hashText(String(context.signature || sourceText)), ...checked });
    } catch { return null; } // An unusable optional source must not invalidate a paid state update.
}

export function normalizeLiveArchiveSource(value) {
    if (value === undefined) return undefined;
    if (!isRecord(value) || Object.keys(value).some(key => !sourceFields.has(key)) || value.version !== 1
        || !Number.isSafeInteger(value.startMessageId) || value.startMessageId < 0
        || !Number.isSafeInteger(value.endMessageId) || value.endMessageId < value.startMessageId
        || typeof value.roundRange !== 'string' || !/^\d+(?:-\d+)?$/.test(value.roundRange)
        || typeof value.signature !== 'string' || !value.signature || value.signature.length > 500
        || !Array.isArray(value.processed) || value.processed.length > categories.length
        || value.processed.some(field => !categories.includes(field))
        || new Set(value.processed).size !== value.processed.length) throw new TypeError('逐轮档案来源格式无效');
    const result = { version: 1, startMessageId: value.startMessageId, endMessageId: value.endMessageId,
        roundRange: value.roundRange, signature: value.signature, processed: [...value.processed] };
    if (value.archiveIssues !== undefined) {
        if (!Array.isArray(value.archiveIssues) || value.archiveIssues.length > categories.length
            || value.archiveIssues.some(field => !categories.includes(field) || value.processed.includes(field))) {
            throw new TypeError('逐轮档案校验状态无效');
        }
        result.archiveIssues = [...new Set(value.archiveIssues)];
    }
    for (const field of categories) {
        if (Object.hasOwn(value, field)) {
            if (!Array.isArray(value[field]) || !(value.processed.includes(field) || result.archiveIssues?.includes(field))) throw new TypeError('逐轮档案类别格式无效');
            const normalize = field === 'placeNotes' ? normalizePlaceNotes : field === 'relationNotes' ? normalizeRelationNotes
                : field === 'narrativeNotes' ? normalizeNarrativeNotes : normalizeWorldNotes;
            result[field] = normalize(value[field]);
        }
    }
    if (value.worldDecisions !== undefined) result.worldDecisions = normalizeWorldDecisions(value.worldDecisions);
    return result;
}

export function liveArchiveId(source) {
    return `state-archive:${source?.startMessageId ?? ''}:${source?.endMessageId ?? ''}:${source?.signature ?? ''}`;
}

// Shared by the read projection and manual edits of suppressed live copies.
export function archiveNoteIdentity(field, note) {
    return JSON.stringify(noteIdentity(field, note));
}

function noteIdentity(field, note) {
    if (field === 'placeNotes') return [note.kind, note.name, note.region, note.parent, note.thread, note.state, note.evidence, note.event];
    if (field === 'relationNotes') return [note.fromKey || note.from, note.toKey || note.to, note.kind, note.topic, note.status, note.visibility, note.knownBy, note.state, note.time, note.place];
    if (field === 'narrativeNotes') {
        const identity = [note.kind, note.name, note.topic, note.state, note.status, note.evidence];
        if (note.kind === 'consequence') identity.push(note.effect, note.people, note.visibility, note.occurredAt,
            note.knownAt, note.until, note.recordedAt, note.ownerEntityId, note.targetEntityId);
        return identity;
    }
    const identity = [note.actorType, note.actor, note.thread, note.kind, note.activity, note.evidence];
    if (note.messageKey || note.channel) identity.push(note.messageKey, note.delivery, note.channel, note.observable,
        note.occurredAt || note.time, note.knownAt, note.knownBy, note.knownIn, note.unconfirmedBy, note.unconfirmedIn);
    return identity;
}

/** Read-only projection shared by archive consumers. It never participates in L0 coverage or merges. */
export function getArchiveReadView(memory, generationEnd = Infinity, { includeLegacyNarrative = false } = {}) {
    const rawEntries = (memory?.archivePool || []).filter(item => item?.level === 0
        && Number.isSafeInteger(item.endMessageId) && item.endMessageId <= generationEnd);
    const stateArchives = [...(memory?.stateSync?.archives || []), ...(memory?.stateSync?.entries || []).flatMap(state => state.archiveSource ? [state.archiveSource] : [])];
    const uniqueStateArchives = [];
    const seenSources = new Set();
    for (const source of stateArchives.sort((a, b) => a.startMessageId - b.startMessageId || a.endMessageId - b.endMessageId)) {
        if (!source || source.endMessageId > generationEnd) continue;
        const sourceKey = JSON.stringify([source.startMessageId, source.endMessageId, source.signature]);
        if (seenSources.has(sourceKey)) continue;
        seenSources.add(sourceKey);
        uniqueStateArchives.push(source);
    }
    const narrativeIdentities = new Map();
    const summariesByEnd = rawEntries.slice().sort((a, b) => a.endMessageId - b.endMessageId);
    let summaryStart = 0;
    for (const source of uniqueStateArchives) {
        while (summaryStart < summariesByEnd.length && summariesByEnd[summaryStart].endMessageId < source.startMessageId) summaryStart++;
        for (let i = summaryStart; i < summariesByEnd.length && summariesByEnd[i].startMessageId <= source.startMessageId; i++) {
            const summary = summariesByEnd[i];
            if (summary.endMessageId < source.endMessageId || !summary.narrativeNotes?.length || !source.narrativeNotes?.length) continue;
            let identities = narrativeIdentities.get(summary);
            if (!identities) narrativeIdentities.set(summary, identities = new Set());
            for (const note of source.narrativeNotes) identities.add(archiveNoteIdentity('narrativeNotes', note));
        }
    }
    const entries = rawEntries.map(item => {
        if (!item.narrativeNotes) return item;
        if (includeLegacyNarrative) return { ...item, legacyNarrative: true };
        const identities = narrativeIdentities.get(item);
        if (!identities) return item;
        const narrativeNotes = item.narrativeNotes.filter(note => !identities.has(archiveNoteIdentity('narrativeNotes', note)));
        if (narrativeNotes.length === item.narrativeNotes.length) return item;
        if (narrativeNotes.length) return { ...item, narrativeNotes };
        const { narrativeNotes: omitted, ...current } = item;
        return current;
    });
    if (!uniqueStateArchives.length) return entries;
    // Both collections are normally chronological. Only compare with real overlapping L0s,
    // never scan every earlier state record for every turn in a long chat.
    const summaries = entries.slice().sort((a, b) => a.endMessageId - b.endMessageId);
    let first = 0;
    for (const source of uniqueStateArchives) {
        while (first < summaries.length && summaries[first].endMessageId < source.startMessageId) first++;
        const filtered = {};
        for (const field of [...source.processed, ...(source.archiveIssues || [])]) {
            if (!source[field]?.length) continue;
            if (field === 'narrativeNotes' && includeLegacyNarrative) {
                filtered[field] = source[field];
                continue;
            }
            const identities = new Set();
            for (let i = first; i < summaries.length && summaries[i].startMessageId <= source.startMessageId; i++) {
                const item = summaries[i];
                if (item.endMessageId < source.endMessageId) continue;
                for (const note of item[field] || []) identities.add(archiveNoteIdentity(field, note));
            }
            const notes = source[field].filter(note => !identities.has(archiveNoteIdentity(field, note)));
            if (notes.length) filtered[field] = notes;
        }
        if (!Object.keys(filtered).length && !source.worldDecisions?.length) continue;
        entries.push({ id: liveArchiveId(source), level: 0, roundRange: source.roundRange,
            startMessageId: source.startMessageId, endMessageId: source.endMessageId, text: '',
            archiveProcessed: source.processed, ...filtered, worldDecisions: source.worldDecisions,
            stateArchiveSource: source });
    }
    return entries.sort((a, b) => a.endMessageId - b.endMessageId || a.startMessageId - b.startMessageId);
}
