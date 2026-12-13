// Each note belongs to its source L0. The atlas is a view of the surviving sources.
export const PLACE_KINDS = Object.freeze({
    event: '当地旧事', promise: '当时立约', resolved: '约定结果', seen: '当时在场',
    left: '确认离开', home: '当时确认的住处', destination: '当时的行程计划',
});

export const PLACE_EXTRACTION_RULE = [
    '地点档案开启。在同一根 JSON 的 placeNotes 数组提取本段公开、对重访有用的地点事实，无则返回 []。只引用剧情正文，省略私密视角、推断和传闻。',
    '每项为 {"name":"地点原名","region":"明示的所属区域或空串","aliases":[],"kind":"event","people":[],"thread":"","evidence":"本段逐字原文短句","visibility":"public"}。地点、别名、区域和人名沿用正文用词。只在明确为同一地点时填别名，同名异地要写所属区域。',
    'kind 可选 event（当地关键事件）、promise（在此立约）、resolved（明确完成或取消）、seen（亲自在此）、left（明确离开此地）、home（确认常住地）、destination（仅计划前往）。people 填直接涉及的人物，每人的目击、住处和行程分开提取。按事情发生的先后排序。',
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
]);

// Fail closed per note without retrying an otherwise successful, paid L0 response.
export function normalizePlaceNotes(value, { sourceText, strict = false } = {}) {
    const invalid = () => { if (strict) throw new Error('地点档案格式无效'); };
    if (!Array.isArray(value) || value.length > 24) { invalid(); return []; }
    const notes = [], seen = new Set();
    for (const raw of value) {
        if (!raw || raw.visibility !== 'public' || typeof raw.kind !== 'string' || !Object.hasOwn(PLACE_KINDS, raw.kind)
            || !textField(raw.name, 60) || !raw.name.trim() || !textField(raw.evidence, 180) || !raw.evidence.trim()
            || !textField(raw.region ?? '', 60) || !stringList(raw.aliases ?? [], 6)
            || !stringList(raw.people ?? [], 8) || !textField(raw.thread ?? '', 80)) { invalid(); continue; }
        const name = raw.name.trim(), evidence = raw.evidence.trim(), region = (raw.region ?? '').trim();
        const people = unique((raw.people || []).map(item => item.trim()));
        const aliases = unique((raw.aliases || []).map(item => item.trim())).filter(alias => alias !== name);
        const isPromise = raw.kind === 'promise' || raw.kind === 'resolved';
        const thread = isPromise ? (raw.thread || '').trim() : '';
        if ((isPromise && !thread) || (personKinds.includes(raw.kind) && !people.length)) { invalid(); continue; }
        if (sourceText !== undefined && (!sourceText.includes(evidence) || !sourceText.includes(name)
            || [...people, ...aliases, region].some(term => term && !sourceText.includes(term)))) continue;
        const note = { name, region, aliases, kind: raw.kind, people, thread, evidence, visibility: 'public' };
        const signature = JSON.stringify(note);
        if (!seen.has(signature)) { notes.push(note); seen.add(signature); }
    }
    return notes;
}

function register(map, key, value) {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(value);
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
        if (!Number.isInteger(entry.endMessageId) || entry.endMessageId >= startMessageId) continue;
        for (const note of entry.placeNotes || []) {
            if (![note.name, ...note.aliases, ...note.people].some(term => dialogue.includes(term))) continue;
            hints.add(JSON.stringify({ name: note.name, region: note.region, aliases: note.aliases, thread: note.thread }));
            if (hints.size >= 12) break;
        }
    }
    return hints.size ? '\n【先前公开地点与约定名，仅供辨认，证据须取自本段正文】\n' + [...hints].join('\n') : '';
}

export function buildPlaceAtlas(archive = [], generationEnd = Infinity) {
    const sources = archive.filter(entry => entry?.level === 0 && entry.placeNotes?.length
        && Number.isInteger(entry.startMessageId) && entry.startMessageId >= 0
        && Number.isInteger(entry.endMessageId) && entry.endMessageId >= entry.startMessageId && entry.endMessageId <= generationEnd)
        .sort((a, b) => a.endMessageId - b.endMessageId);
    const regions = new Map(), aliasOwners = new Map();
    for (const entry of sources) for (const note of entry.placeNotes) {
        const name = keyOf(note.name);
        for (const alias of note.aliases) register(aliasOwners, keyOf(alias), name);
        if (note.region) register(regions, name, keyOf(note.region));
    }
    const places = new Map(), whereabouts = new Map(), promises = new Map();
    let order = 0;
    for (const entry of sources) for (const note of entry.placeNotes) {
        const ownName = keyOf(note.name), region = keyOf(note.region);
        const owners = aliasOwners.get(ownName);
        let canonical = ownName;
        if (owners?.size === 1) {
            const owner = [...owners][0];
            if (!aliasOwners.has(owner) && (!region || !regions.has(owner) || regions.get(owner).has(region))) canonical = owner;
        }
        const knownRegions = regions.get(canonical);
        const area = region || (knownRegions?.size === 1 ? [...knownRegions][0] : '');
        const id = JSON.stringify([canonical, area]);
        if (!places.has(id)) places.set(id, { id, name: note.name, region: '', aliases: new Set(), records: [] });
        const place = places.get(id);
        if (canonical === ownName) place.name = note.name;
        if (note.region) place.region = note.region;
        for (const alias of [note.name, ...note.aliases]) place.aliases.add(alias);
        const record = { note, place, roundRange: entry.roundRange, endMessageId: entry.endMessageId, startMessageId: entry.startMessageId,
            order: order++ };
        place.records.push(record);
        if (personKinds.includes(note.kind)) for (const person of note.people) {
            const key = keyOf(person);
            if (!whereabouts.has(key)) whereabouts.set(key, new Map());
            whereabouts.get(key).set(note.kind === 'left' ? 'seen' : note.kind, record);
        }
        if (note.thread) recordPromise(promises, record);
    }
    return { places: [...places.values()], whereabouts, promises };
}

function matchPlaces(places, query) {
    const terms = new Map(), text = keyOf(query);
    for (const place of places) for (const term of place.aliases) {
        const key = keyOf(term);
        if (text.includes(key)) register(terms, key, place);
    }
    // An explicit return may use just a venue type, e.g. 回渡口. Never choose between two plausible places.
    const revisit = text.match(/(?:回到|重回|返回|回|重返|再去)(?:上次的|之前的|原来的|那座|那个|那家|那间)?\s*(渡口|码头|客栈|驿站|车站|酒馆|神殿|图书馆)/);
    if (revisit) {
        const type = revisit[1];
        for (const place of places) if ([...place.aliases].some(term => revisitTypes.get(type).test(term))) register(terms, type, place);
    }
    const matches = [], used = new Set();
    for (const key of [...terms.keys()].sort((a, b) => b.length - a.length)) {
        if ([...terms.keys()].some(longer => longer.length > key.length && longer.includes(key)
            && !text.split(longer).some(part => part.includes(key)))) continue;
        let choices = [...terms.get(key)];
        if (choices.length > 1) choices = choices.filter(place => place.region && text.includes(keyOf(place.region)));
        if (choices.length !== 1 || used.has(choices[0].id)) continue;
        used.add(choices[0].id);
        matches.push({ place: choices[0], reason: revisit?.[1] === key
            ? '重访「' + key + '」匹配到「' + choices[0].name + '」' : '提到地点「' + key + '」' });
        if (matches.length === 2) break;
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

export function recallPlaces(atlas, query) {
    const hits = new Map();
    for (const { place, reason } of matchPlaces(atlas.places, query)) {
        const newest = [...place.records].reverse();
        const local = new Set();
        const add = record => { if (record && local.size < 8) local.add(record); };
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
