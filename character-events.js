import { characterNameIndex } from './character-memory.js';
import { characterDetailKey as signature, normalizeDetailId, normalizeDetails, normalizeHiddenExperienceIds } from './character-details.js';
import { stableArchiveId } from './archive-events.js';

// Legacy L0 rows are read-only compatibility data. New experiences live with
// the owner in stateLedger, including when narrative extraction is disabled.
const MAX_EVENTS = 12;
const categories = new Set(['经历', '往来', '成长', '剧情']);
const limits = { name: 200, title: 60, body: 1000, change: 120, time: 100, place: 200, id: 100 };
const fold = text => text.trim().normalize('NFKC').toLowerCase();
const compact = text => fold(text).replace(/[\p{P}\s]/gu, '');
const marker = /(?:第\s*[\d一二三四五六七八九十百千万零〇两]+\s*(?:回合|章|幕|回|卷|节|轮)|\d+\s*轮|\bR\d+\b)/iu;
const validText = (value, limit) => typeof value === 'string' && value.length <= limit && Boolean(value.trim())
    && !/[<>\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value) && !marker.test(value.normalize('NFKC'));
const validId = value => validText(value, 200) && !/^(?:__proto__|prototype|constructor)$/iu.test(fold(value));

// In a legacy record the quotation can help disambiguate a borrowed date or
// place. Never store it or make its availability a condition for a summary.
// A result can continue the preceding clause ("齐遥接过舵轮，驶过暗礁").
// A new actor ends that attribution. Match longer aliases first
// so a shared name or a substring cannot give someone else's action to the owner.
function personalPassages({ evidence, change }, owner, names) {
    const source = fold(evidence);
    const terms = [...names.keys()].filter(term => source.includes(term)).sort((a, b) => b.length - a.length);
    const passages = [];
    let carry = false;
    for (const sentence of evidence.split(/(?<=[。！？!?；;]|\.(?=\s|$))/u)) {
        let active = carry && /^\s*[他她](?!们)/u.test(sentence);
        carry = false;
        for (const clause of sentence.split(/(?<=[，,])/u)) {
            let roles = fold(clause);
            for (const term of terms) {
                if (roles.includes(term)) roles = roles.replaceAll(term, names.get(term) === owner ? '\x01' : '\x02');
            }
            if (roles.includes('\x01')) {
                if (!active) passages.push('');
                active = true;
                carry = !roles.includes('\x02');
            } else if (roles.includes('\x02')) {
                // A recipient doesn't take over the action ("将玉佩交给阿绫").
                carry = false;
                if (!/(?:给|向|替|为|与|对)\s*\x02/u.test(roles)) active = false;
            }
            // Watching someone else act can explain a later personal reaction,
            // but the observed action itself belongs to the other person.
            const observing = /\x01.*(?:旁观|目睹|看着|看见|望着|听见|听说)\s*\x02|\x02.*在\x01(?:面前|眼前)/u.test(roles);
            if (active && !(observing && clause.includes(change))) passages[passages.length - 1] += clause;
            if (observing) active = false;
        }
    }
    return passages;
}

// Test the entire outcome, never the trigger. A discovery over tea still counts.
function routineOutcome(result) {
    const value = compact(result).replace(/^(?:又|也|便|随后|然后|已经|终于)/u, '');
    return /^[喝饮吃用][完光下过]?了?[一两几这那]?[口杯碗顿壶]?(?:茶水?|[热清]茶|白?水|[早午晚]?[饭餐膳])$/u.test(value)
        || /^(?:打了?个?招呼|寒暄了?(?:几句|一番)?|点了?点头|挥了?挥手|笑了?笑|睡了?一觉)$/u.test(value);
}

function normalizeEvent(raw, context) {
    if (!raw || ![Object.prototype, null].includes(Object.getPrototypeOf(raw)) || !categories.has(raw.category)) return null;
    const event = { category: raw.category };
    for (const [key, limit] of Object.entries(limits)) {
        const value = raw[key];
        if (key !== 'name' && key !== 'body' && (value === undefined || value === '')) continue;
        if (!validText(value, limit)) return null;
        event[key] = value.trim();
    }
    if (!validId(event.name) || !compact(event.body) || (event.id && !validId(event.id))) return null;
    const owner = context ? context.names.get(fold(event.name)) : raw.ownerEntityId;
    if (context && (!owner || (context.revalidate && raw.ownerEntityId && raw.ownerEntityId !== owner))) return null;
    if (owner !== undefined) {
        if (!validId(owner)) return null;
        event.ownerEntityId = owner.trim();
    }
    if ((!context || context.revalidate) && raw.offset !== undefined) {
        if (!Number.isSafeInteger(raw.offset) || raw.offset < 0) return null;
        event.offset = raw.offset;
    }
    if (context && validText(raw.evidence, 300) && event.change) {
        const passages = personalPassages(raw, owner, context.names);
        for (const key of ['time', 'place']) {
            if (event[key] && !passages.some(text => text.includes(event[key]))) delete event[key];
        }
    }
    return event;
}

export function normalizeCharacterEvents(value, { strict = false, characters, fromModel = false, revalidate = false } = {}) {
    const invalid = () => { if (strict) throw Error('人物经历 characterEvents 格式无效'); };
    if (!Array.isArray(value) || value.length > MAX_EVENTS) { invalid(); return []; }
    const context = fromModel ? { names: characterNameIndex(characters), revalidate } : null;
    const result = new Map();
    for (const raw of value) {
        const event = normalizeEvent(raw, context);
        if (!event) { invalid(); continue; }
        const id = JSON.stringify([fold(event.ownerEntityId || event.name), event.id, event.offset, event.body, event.change]);
        result.set(id, event);
    }
    return [...result.values()];
}

function legacyExperience(event) {
    const result = (event.change || event.body).replaceAll(event.name, '');
    if (routineOutcome(result) || /^(?:翻看旧图|接印|揭开夹纸|交钥匙|展开旧图|进门|掸去雨水|点头|寒暄|坐下)$/u.test(compact(result))) return;
    if (event.category !== '经历' && event.category !== '剧情') return;
    return !event.change || event.body.includes(event.change) ? event.body : event.body + '，' + event.change;
}

// Read the same rows in the summary, detail panel and timeline. An ambiguous
// spelling cannot assign an old entry to a new person of the same name.
export function characterExperiences(info = {}, archive = [], name, characters = {}, { legacyIds } = {}) {
    const rows = new Map(), seen = new Map();
    const names = characterNameIndex(characters);
    const owns = row => (row.ownerEntityId ?? names.get(fold(row.name))) === name;
    // Generated legacy IDs and old narrative topics can exceed the ledger's ID rules.
    const legacyId = id => normalizeDetailId(id) || stableArchiveId('legacy', id);
    function insert(row) {
        const previous = rows.get(row.id);
        if (previous) seen.delete(signature(previous));
        const key = signature(row);
        if (seen.has(key)) {
            const duplicate = seen.get(key);
            rows.delete(duplicate);
            if (legacyIds?.has(duplicate)) {
                legacyIds.set(row.id, [...(legacyIds.get(row.id) || []), ...legacyIds.get(duplicate)]);
                legacyIds.delete(duplicate);
            }
        }
        rows.set(row.id, row);
        seen.set(key, row.id);
    }
    const sources = (archive || []).filter(row => row?.level === 0 && (row.characterEvents || row.narrativeNotes))
        .sort((a, b) => a.endMessageId - b.endMessageId);
    for (const entry of sources) {
        const range = String(entry.roundRange || '').match(/\d+/g)?.map(Number) || [0];
        const sourceRound = range.at(-1);
        for (const [index, event] of normalizeCharacterEvents(entry.characterEvents).entries()) {
            if (!owns(event)) continue;
            const body = legacyExperience(event);
            if (!body) continue;
            insert({ id: event.id || legacyId('legacy:' + (entry.id ?? sourceRound) + ':' + index), body,
                sourceRound: event.offset === undefined ? sourceRound : range[0] + event.offset,
                ...(event.time ? { time: event.time } : {}), ...(event.place ? { place: event.place } : {}) });
        }
        for (const note of Array.isArray(entry.narrativeNotes) ? entry.narrativeNotes : []) {
            if (note?.kind !== 'experience' || note.perspective !== 'experienced' || !validId(note.name)
                || !owns(note) || !validText(note.state, 1000) || !validText(note.topic, 100)) continue;
            const body = legacyExperience({ name: note.name, category: '经历', body: note.state });
            if (!body) continue;
            const place = Array.isArray(note.places) ? note.places.filter(item => validText(item, 200)).join('、') : '';
            insert({ id: legacyId(note.topic), body, sourceRound, ...(validText(note.occurredAt, 100) ? { time: note.occurredAt } : {}),
                ...(place ? { place } : {}) });
        }
    }
    // Apply corrections after folding older versions so removing the latest
    // entry cannot reveal its predecessor. Keep the source summaries intact.
    for (const id of normalizeHiddenExperienceIds(info.hiddenExperienceIds)) {
        const row = rows.get(id);
        if (row) { seen.delete(signature(row)); rows.delete(id); }
    }
    if (legacyIds) for (const id of rows.keys()) legacyIds.set(id, [id]);
    for (const row of normalizeDetails(info.experiences)) insert(row);
    return [...rows.values()].sort((a, b) => (a.sourceRound || 0) - (b.sourceRound || 0));
}
