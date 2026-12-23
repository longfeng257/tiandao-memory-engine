import { indexPlaceIdentities, placeMentions, resolvePlace } from './place-identity.js';
import { publicEvidenceText } from './evidence-view.js';

// Each note belongs to its source L0. The atlas is a view of the surviving sources.
export const PLACE_KINDS = Object.freeze({
    event: '当地旧事', promise: '当时立约', resolved: '约定结果', seen: '当时在场',
    left: '确认离开', home: '当时确认的住处', destination: '当时的行程计划',
    state: '持续状态', change: '地点变迁',
});

export const PLACE_EXTRACTION_RULE = [
    '地点档案开启。placeNotes 数组提取本段公开、对重访有用的地点事实，无则返回 []。只引用剧情正文，省略私密视角、推断和传闻。',
    '每项为 {"name":"地点原名","region":"所属区域","parent":"直接上级地点","aliases":[],"kind":"event","people":[],"thread":"","stateKey":"","state":"","evidence":"本段逐字原文短句","visibility":"public"}。name 只填当前最具体地点原名，上级建筑或场所填 parent，所属大区填 region；禁止把“上级·子地点”或“上级 / 子地点”拼进 name。地名、人物、别名和层级只填本次提取范围内公开正文逐字出现的名称；已有命名仅供辨认，仅在正文明确同一地点时填别名和层级，不照搬未提及的上级、区域或人物，未知留空。同名异地用明确的 region、parent 区分，无法消歧不猜。',
    'kind 可选 event（当地关键事件）、promise（在此立约）、resolved（明确完成或取消）、seen（亲自在此）、left（明确离开此地）、home（确认常住地）、destination（仅计划前往）、state（持续状态）、change（已发生的变迁）。people 填直接涉及的人物，每人的目击、住处和行程分开提取。按事情发生的先后排序。',
    'state/change 只记录重访时仍有效、且改变了该场所自身可用性、陈设布局或归属的持久状态（如门锁封闭/开启、停航/复航、建筑损毁、器物首次翻倒损坏等），仅填 stateKey（同地同事项复用稳定名称，如房门、通航、香炉）与 state（从 evidence 逐字摘取 2~16 字的结果短语，如“封闭”“翻倒”）。不得把人物摔倒、碰撞、沾灰、情绪或对已损坏物件的再次触碰记作 state/change，也不要把整句人物动作描写抄进 state。',
    'promise/resolved 的 thread 填含当事人与事项的稳定约定名，同一约定复用原名。结果在异地发生时用实际发生地。每项证据限 180 字，每段最多 24 项。',
].join('\n');

const keyOf = value => value.trim().normalize('NFKC').toLowerCase();
const textField = (value, max) => typeof value === 'string' && value.trim().length <= max
    && !/[<>\u0000-\u001f]/.test(value.trim());
const stringList = (value, max) => Array.isArray(value) && value.length <= max
    && value.every(item => textField(item, 60) && item.trim());
const unique = values => [...new Set(values)];
const personKinds = ['seen', 'left', 'home', 'destination'];
const revisitTypes = new Map([
    ['渡口', /(?:渡口|渡)$/], ['码头', /码头$/], ['客栈', /客栈$/], ['驿站', /驿站$/],
    ['车站', /车站$/], ['酒馆', /酒馆$/], ['神殿', /神殿$/], ['图书馆', /图书馆$/],
    ['茶馆', /(?:茶馆|茶楼|茶肆)$/], ['酒楼', /(?:酒楼|饭庄|餐厅)$/], ['书房', /书房$/],
    ['教堂', /(?:教堂|修道院|圣殿)$/], ['府邸', /(?:府邸|宅邸|府|庄园)$/], ['衙门', /(?:衙门|官府|公堂)$/],
    ['港口', /(?:港口|港)$/], ['仓库', /仓库$/], ['集市', /(?:集市|市集|坊市)$/],
    ['营地', /营地$/], ['医院', /(?:医院|诊所|医馆|药房)$/], ['实验室', /(?:实验室|工坊|炼金室)$/],
    ['公寓', /(?:公寓|宿舍|宅|家)$/], ['广场', /广场$/], ['城门', /城门$/],
]);
const revisitTypePattern = new RegExp('(?:回到|重回|返回|回|重返|再去)(?:上次的|之前的|原来的|那座|那个|那家|那间)?\\s*(' + [...revisitTypes.keys()].map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')');

// Fail closed per note without retrying an otherwise successful, paid L0 response.
export function normalizePlaceNotes(value, { sourceText, strict = false } = {}) {
    const invalid = () => { if (strict) throw new Error('地点档案格式无效'); };
    if (!Array.isArray(value) || value.length > 24) { invalid(); return []; }
    const notes = [], seen = new Set();
    const evidenceSource = sourceText === undefined ? undefined : publicEvidenceText(sourceText);
    for (const raw of value) {
        if (!raw || raw.visibility !== 'public' || typeof raw.kind !== 'string' || !Object.hasOwn(PLACE_KINDS, raw.kind)
            || !textField(raw.name, 60) || !raw.name.trim() || !textField(raw.evidence, 180) || !raw.evidence.trim()
            || !textField(raw.parent ?? '', 60) || !textField(raw.region ?? '', 60) || !stringList(raw.aliases ?? [], 6)
            || !textField(raw.stateKey ?? '', 60) || !textField(raw.state ?? '', 120)
            || !stringList(raw.people ?? [], 8) || !textField(raw.thread ?? '', 80)) { invalid(); continue; }
        const name = raw.name.trim(), evidence = raw.evidence.trim(), region = (raw.region ?? '').trim();
        const people = unique((raw.people || []).map(item => item.trim()));
        const aliases = unique((raw.aliases || []).map(item => item.trim())).filter(alias => alias !== name);
        const parent = (raw.parent ?? '').trim();
        const isState = raw.kind === 'state' || raw.kind === 'change';
        const stateKey = (raw.stateKey ?? '').trim(), state = (raw.state ?? '').trim();
        if ((parent && [name, ...aliases].some(alias => keyOf(alias) === keyOf(parent)))
            || (isState && (!stateKey || !state || !evidence.includes(state)))) { invalid(); continue; }
        const isPromise = raw.kind === 'promise' || raw.kind === 'resolved';
        const thread = isPromise ? (raw.thread || '').trim() : '';
        if ((isPromise && !thread) || (personKinds.includes(raw.kind) && !people.length)) { invalid(); continue; }
        if (evidenceSource !== undefined && (!evidenceSource.includes(evidence) || !evidenceSource.includes(name)
            || [...people, ...aliases, region, parent].some(term => term && !evidenceSource.includes(term)))) { invalid(); continue; }
        const note = { name, region, aliases, kind: raw.kind, people, thread, evidence, visibility: 'public' };
        if (parent) note.parent = parent;
        if (isState) Object.assign(note, { stateKey, state });
        const signature = JSON.stringify(note);
        if (!seen.has(signature)) { notes.push(note); seen.add(signature); }
    }
    return notes;
}

function publicSource(entry, end) {
    return entry?.level === 0 && (entry.visibility === undefined || entry.visibility === 'public')
        && Array.isArray(entry.placeNotes) && entry.placeNotes.length
        && Number.isSafeInteger(entry.startMessageId) && entry.startMessageId >= 0
        && Number.isSafeInteger(entry.endMessageId) && entry.endMessageId >= entry.startMessageId && entry.endMessageId <= end
        && (entry.stateMessageId === undefined || (Number.isSafeInteger(entry.stateMessageId) && entry.stateMessageId <= end));
}

// Keep source references for already-normalized L0 notes, including caller-side deduplication.
function validNotes(entry) {
    if (entry.placeNotes.length > 24) return [];
    const notes = [];
    for (const raw of entry.placeNotes) {
        const [clean] = normalizePlaceNotes([raw]);
        if (!clean) continue;
        const same = Object.keys(clean).every(key => clean[key] === raw[key]
            || (Array.isArray(clean[key]) && clean[key].length === raw[key]?.length && clean[key].every((v, i) => raw[key][i] === v)));
        notes.push(same && Object.keys(raw).length === Object.keys(clean).length ? raw : clean);
    }
    return notes;
}

function recordPromise(promises, record) {
    const { note, place } = record;
    const thread = keyOf(note.thread);
    if (!promises.has(thread)) promises.set(thread, new Map());
    const threads = promises.get(thread);
    if (note.kind === 'promise') { threads.set(place.id, record); return; }
    // Cross-place closures need a unique prior promise with a shared participant.
    const candidates = [...threads.values()].filter(prior => prior.note.kind === 'promise'
        && prior.note.people.some(person => note.people.some(other => keyOf(other) === keyOf(person))));
    const target = threads.has(place.id) ? place.id : candidates.length === 1 ? candidates[0].place.id : null;
    if (target) threads.set(target, record);
}

// Give the extractor previously established names only when this passage mentions them or their participants.
export function placeArchiveHints(archive, dialogue, startMessageId) {
    const hints = new Set();
    for (let i = archive.length - 1; i >= 0 && hints.size < 12; i--) {
        const entry = archive[i];
        if (!publicSource(entry, startMessageId - 1)) continue;
        for (const note of validNotes(entry)) {
            if (![note.name, note.parent, note.region, ...note.aliases, ...note.people].some(term => term && dialogue.includes(term))) continue;
            hints.add(JSON.stringify({ name: note.name, region: note.region, parent: note.parent,
                aliases: note.aliases, thread: note.thread, stateKey: note.stateKey }));
            if (hints.size >= 12) break;
        }
    }
    return hints.size ? '\n【先前公开地点与约定名，仅供辨认，证据须取自本段正文】\n' + [...hints].join('\n') : '';
}

export function matchScenePlace(context, location, region = '', { includeAncestors = false } = {}) {
    if (!context?.atlas) return null;
    const target = resolvePlace(context.atlas, location, region);
    if (target === null) return null;
    return !!target && (context.confirmed.has(target.id)
        || includeAncestors && target.ancestors.some(scope => context.confirmed.has(scope.id)));
}

export function formatPlaceHit({ note, place, isCurrent }, { omitEvidence = false } = {}) {
    const path = place?.path || [note.region, note.parent, note.name].filter(Boolean);
    const people = note.people?.length ? `（${note.people.join('、')}）` : '';
    const state = note.stateKey ? ` · ${isCurrent ? '最新记录' : '历史状态，已被更新'} · ${note.stateKey}：${note.state}` : '';
    const duplicateState = Boolean(note.state && note.evidence.trim() === note.state.trim());
    return `• ${path.join(' / ')} · ${PLACE_KINDS[note.kind]}${people}${state}`
        + (omitEvidence || duplicateState ? '' : (state ? '；依据：' : '：') + note.evidence);
}

export function buildPlaceAtlas(archive = [], generationEnd = Infinity) {
    const sources = archive.filter(entry => publicSource(entry, generationEnd)).sort((a, b) => a.endMessageId - b.endMessageId);
    const rows = sources.flatMap(entry => validNotes(entry).map(note => ({ entry, note })));
    const index = indexPlaceIdentities(rows), whereabouts = new Map(), promises = new Map();
    let order = 0;
    for (const { entry, note, place } of rows) {
        const record = { note, place, roundRange: entry.roundRange, endMessageId: entry.endMessageId, startMessageId: entry.startMessageId,
            order: order++ };
        place.records.push(record);
        if (personKinds.includes(note.kind)) for (const person of note.people) {
            const key = keyOf(person);
            if (!whereabouts.has(key)) whereabouts.set(key, new Map());
            whereabouts.get(key).set(note.kind === 'left' ? 'seen' : note.kind, record);
        }
        if (note.stateKey) {
            const key = keyOf(note.stateKey), previous = place.states.get(key);
            if (previous) previous.isCurrent = false;
            record.isCurrent = true;
            place.states.set(key, record);
        }
        if (note.thread) recordPromise(promises, record);
    }
    return { ...index, whereabouts, promises };
}

function matchPlaces(atlas, query, context) {
    const text = keyOf(query), mentions = placeMentions(atlas, text);
    const revisit = text.match(revisitTypePattern);
    if (revisit && !mentions.some(hit => hit.word === revisit[1])) {
        const type = revisit[1];
        mentions.push({ word: type, choices: new Set(atlas.places.filter(place =>
            [...place.aliases].some(term => revisitTypes.get(type).test(term)))) });
    }
    const matches = [], used = new Set();
    for (const { word, choices } of mentions) {
        let candidates = [...choices];
        if (candidates.length > 1 && context) {
            const current = candidates.filter(place => context.confirmed.has(place.id));
            candidates = current.length ? current : candidates.filter(place => place.ancestors.some(scope => context.confirmed.has(scope.id)));
        }
        if (candidates.length !== 1 || used.has(candidates[0].id)) continue;
        const place = candidates[0];
        used.add(place.id);
        matches.push({ place, reason: revisit?.[1] === word
            ? `重访「${word}」匹配到「${place.name}」` : `提到地点「${word}」` });
        if (matches.length >= 4) break;
    }
    return matches;
}

// A promise made here may have been settled elsewhere. Show the original evidence for both.
export function placeHistory(atlas, place) {
    const history = new Set(place.records);
    for (const { note } of place.records) {
        if (note.kind !== 'promise') continue;
        const result = atlas.promises.get(keyOf(note.thread))?.get(place.id);
        if (result?.note.kind === 'resolved') history.add(result);
    }
    return [...history].sort((a, b) => b.endMessageId - a.endMessageId || b.order - a.order);
}

export function recallPlaces(atlas, query, context = null) {
    const hits = new Map();
    for (const { place, reason } of matchPlaces(atlas, query, context)) {
        const newest = [...place.records].reverse();
        const local = new Set();
        const add = record => { if (record && local.size < 8) local.add(record); };
        const states = [...place.states.values()].sort((a, b) => b.order - a.order);
        for (const record of states.slice(0, 4)) add(record);
        for (const ancestor of place.ancestors) {
            const latest = [...ancestor.states.values()].sort((a, b) => b.order - a.order)[0];
            if (latest && local.size < 6) add(latest);
        }
        const threads = unique(newest.filter(({ note }) => note.thread).map(({ note }) => keyOf(note.thread)));
        for (const thread of threads.slice(0, 2)) {
            add(newest.find(({ note }) => note.kind === 'promise' && keyOf(note.thread) === thread));
            add(atlas.promises.get(thread)?.get(place.id));
        }
        add(newest[0]);
        const participants = unique([...local, ...newest].flatMap(({ note }) => note.people).map(keyOf));
        for (const kind of ['seen', 'home', 'destination']) for (const person of participants.slice(0, 3)) {
            add(atlas.whereabouts.get(person)?.get(kind));
        }
        for (const record of newest) add(record);
        for (const record of local) if (!hits.has(record)) hits.set(record, reason);
    }
    return [...hits].map(([record, reason]) => ({ ...record, reason }))
        .sort((a, b) => a.endMessageId - b.endMessageId || a.order - b.order);
}
