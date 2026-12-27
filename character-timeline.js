import { normalizeCharacterEvents } from './character-events.js';
import { portraitHistory } from './archive-insights.js';
import { characterStatusHistory, getStateLedgerCursor, parseRoundRange } from './memory-engine.js';
import { getArchiveReadView } from './live-archive.js';
import { narrativeGroups } from './narrative-memory.js';
import { characterNameIndex, normalizeGrowth } from './character-memory.js';
import { consequenceStatus } from './story-consequences.js';
import { worldStoryRecords } from './world-story.js';

// Preserve dates such as 第三天 while stripping imported section and turn markers.
function text(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/<chapter\b[^>]*>[\s\S]*?<\/chapter\s*>/giu, '').replace(/<[^>]*>/gu, '')
        .replace(/第\s*[\d０-９一二三四五六七八九十百千万零〇两]+\s*(?:回合|章|幕|回|卷|节)(?=$|[\s·，,:：。】）\]])/gu, '')
        .replace(/第\s*[\d０-９一二三四五六七八九十百千万零〇两]+(?:\s*[-–—~～至到]\s*第?\s*[\d０-９一二三四五六七八九十百千万零〇两]+)?\s*轮/gu, '')
        .replace(/[\d０-９]+(?:\s*[-–—~～至到]\s*[\d０-９]+)?\s*轮/gu, '')
        .replace(/\bR\d+(?:\s*[-–—~～→]\s*R?\d+)?\b/giu, '')
        .replace(/(?:【\s*】|\[\s*\]|（\s*）|\(\s*\))/gu, '')
        .replace(/^[\s·，,：:]+|[\s·，,：:]+$/gu, '').trim();
}

function stamp(value) {
    const label = text(value);
    return /^(?:(?:时间|地点|位置)?(?:未记(?:录)?|不详|未知)|未知(?:时间|地点|位置)|无)$/u.test(label) ? '' : label;
}

const join = (...parts) => [...new Set(parts.map(text).filter(Boolean))].join(' · ');

const fold = value => String(value ?? '').trim().normalize('NFKC').toLowerCase();
const compact = value => fold(value).replace(/[\p{P}\s]/gu, '');
const sameResult = (n, evidence, result) => JSON.stringify([n, compact(evidence), compact(result)]);

function mergeDetails(current, extra) {
    const details = new Set([current, text(extra)].filter(Boolean).flatMap(value => value.split(' · ')));
    // A before → after pair already contains the outcome.
    for (const part of details) if (part.includes(' → ')) details.delete(part.split(' → ').at(-1));
    return [...details].join(' · ');
}
const places = note => note.places?.map(stamp).filter(Boolean).join('、') || '';

// An event of uncertain date sorts with its batch, but cannot borrow the last frame.
function position(range, offset) {
    const { start, end } = parseRoundRange(range);
    if (offset === undefined) return { n: end, start, exact: start === end };
    return Number.isSafeInteger(offset) && offset >= 0 && start + offset <= end
        ? { n: start + offset, exact: true } : null;
}

/** Read-only biography. Never infer significance from a name, a word or mere presence. */
export function characterTimeline(planning, name, memory = planning) {
    const chars = planning?.stateLedger?.characters;
    if (!chars || !name?.trim?.() || !Object.hasOwn(chars, name)) return [];
    const { endMessageId, round } = getStateLedgerCursor(planning);
    const end = endMessageId < 0 ? Infinity : endMessageId;
    const archive = getArchiveReadView(planning, end);
    const names = characterNameIndex(chars);
    const owns = note => (note.ownerEntityId ?? names.get(fold(note.name))) === name;
    const frames = portraitHistory({ ...planning, archivePool: archive }, name);
    const scenes = new Map();
    for (const row of characterStatusHistory(memory ?? planning, name)) {
        if (!row.scene || row.offstage || row.endMessageId > end) continue;
        scenes.set(row.round, { time: [stamp(row.scene.date), stamp(row.scene.time)].filter(Boolean).join(' '), place: stamp(row.scene.place) });
    }
    const rows = new Map(), located = new Map();
    function add(pos, fields) {
        if (!pos || (round && pos.n > round)) return;
        const { n, exact } = pos;
        const { category, evidence, result } = fields;
        const title = text(fields.title), body = text(fields.body);
        if (!title || !body) return;
        const id = sameResult(n, evidence, result || body);
        const outcome = sameResult(0, evidence, result || body);
        let old = rows.get(id);
        if (!exact) {
            // A group-level legacy copy can only be attached to a unique occurrence in that group.
            const matches = located.get(outcome)?.filter(row => row.n >= pos.start && row.n <= n);
            if (matches?.length === 1) old = matches[0];
        }
        if (old) {
            // Personal events precede legacy records. Keep explicit stamps and additional changes.
            old.time ||= stamp(fields.time);
            old.place ||= stamp(fields.place);
            old.exact ||= exact;
            old.meta = mergeDetails(old.meta, fields.meta);
            if (body.startsWith(old.body + ' · ')) old.body = body;
            return;
        }
        const row = { n, exact, category, title, badge: category, body, meta: text(fields.meta),
            time: stamp(fields.time), place: stamp(fields.place) };
        rows.set(id, row);
        if (exact) {
            if (!located.has(outcome)) located.set(outcome, []);
            located.get(outcome).push(row);
        }
    }
    for (const entry of archive) {
        // The model reports events in story order. Show the last one first.
        if (!entry.characterEvents) continue;
        for (const event of normalizeCharacterEvents(entry.characterEvents).reverse()) {
            if (!owns(event)) continue;
            add(position(entry.roundRange, event.offset), { ...event, result: event.change,
                meta: join(event.body.includes(event.change) ? '' : event.change, event.scope) });
        }
    }
    // Old experience notes carry no significance flag. Corroborate a discovery
    // with the very same passage and outcome, or enrich an established change.
    const clues = new Set(), experiences = new Map(), consequences = [];
    for (const group of narrativeGroups(archive, end, chars)) {
        for (const { note, roundRange } of group.records) {
            const pos = position(roundRange);
            const id = sameResult(pos.n, note.evidence, note.state);
            if (note.kind === 'clue') clues.add(id);
            if (note.kind === 'consequence') {
                const target = note.targetEntityId ?? names.get(fold(note.people[0]));
                if (owns(note) || (note.visibility === 'public' && target === name)) consequences.push({ pos, id, note });
            }
            if (note.kind !== 'experience' || !owns(note)) continue;
            const view = { experienced: '亲历', corrected: '已纠正', known: '获知' }[note.perspective];
            if (!view) continue;
            experiences.set(id, { pos, title: note.topic, body: note.state, evidence: note.evidence,
                time: note.perspective === 'experienced' ? note.occurredAt : note.knownAt,
                place: note.perspective === 'experienced' ? places(note) : '',
                meta: join(view, note.scope || (note.visibility === 'public' ? '公开' : '')) });
        }
    }
    for (const note of normalizeGrowth(chars[name]?.growth)) {
        for (const point of [note, ...(note.history || [])]) {
            if (point.phase === 'tentative' || !(point.turningPoint || point.phase === 'stable'
                || (point.before && point.before !== point.state))) continue;
            const n = point.sourceRound || 0;
            const id = sameResult(n, point.evidence, point.trigger || point.state);
            const exp = experiences.get(id);
            const relation = note.dimension === 'relationship';
            const shift = point.before ? point.before + ' → ' + point.state : '';
            add({ n, exact: true }, { category: relation ? '往来' : '成长',
                title: exp?.title || (relation ? join(note.target, note.key) : note.key),
                body: exp?.body || point.trigger || point.state,
                meta: join(exp?.meta, shift || (!exp && point.trigger ? point.state : '')),
                time: exp?.time || point.time, place: exp?.place, evidence: point.evidence, result: point.state });
            experiences.delete(id);
        }
    }
    for (const { pos, id, note } of consequences) {
        const exp = experiences.get(id);
        add(pos, { category: '剧情', title: exp?.title || note.topic, body: note.state, evidence: note.evidence,
            time: note.occurredAt || exp?.time, place: places(note) || exp?.place,
            meta: join(consequenceStatus(note), exp?.meta || (note.visibility === 'public' ? '公开' : '私下')) });
        experiences.delete(id);
    }
    for (const { note, roundRange } of worldStoryRecords(archive, end)) {
        if (note.actorType === 'faction' || names.get(fold(note.actor)) !== name || note.kind !== 'observed'
            || note.decision !== 'accepted' || note.messageKey || !(note.impact === 'major' || note.effects?.confirmed)) continue;
        const pos = position(roundRange);
        const id = sameResult(pos.n, note.evidence, note.activity);
        const exp = experiences.get(id);
        add(pos, { category: '剧情', title: exp?.title || note.thread, body: join(note.activity, note.effects?.confirmed),
            time: note.occurredAt || note.time || exp?.time, place: note.location || exp?.place,
            meta: exp?.meta, evidence: note.evidence, result: note.effects?.confirmed || note.activity });
        experiences.delete(id);
    }
    for (const [id, exp] of experiences) if (clues.has(id)) add(exp.pos, { category: '经历', ...exp });
    return [...rows.values()].map(({ exact, ...row }) => {
        const scene = exact && row.n ? scenes.get(row.n) : undefined;
        const frame = exact && row.n ? frames.get(row.n) : undefined;
        const present = frame?.info && frame.info.present !== false;
        row.time ||= scene?.time || (present ? stamp(frame.time) : '');
        row.place ||= scene?.place || (present ? stamp(frame.info.location) : '');
        return row;
    }).sort((a, b) => b.n - a.n);
}
