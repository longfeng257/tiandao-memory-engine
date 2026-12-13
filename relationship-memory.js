import { characterDisplayName, isGenericCharacterAlias } from './character-memory.js';

export const RELATION_KINDS = Object.freeze({ debt: '债务', promise: '承诺', attitude: '态度',
    family: '亲属', allegiance: '隶属', other: '其他关系' });

export const RELATION_EXTRACTION_RULE = [
    '人物关系档案开启。在同一根 JSON 的 relationNotes 数组中按剧情顺序记录已成立或明确改变的关系。没有变化时返回 []。',
    '每项格式 {"from":"发起人","to":"对象","kind":"debt","topic":"铜印","status":"active","visibility":"limited","knownBy":["明确知情者"],"evidence":"逐字原文短句"}。',
    'from、to 用本段正文出现的人名或独有旧称。债务从欠债人指向债主，归还后沿用相同方向。承诺从许诺者指向对象，态度从持有者指向对象。一次只记一个方向。',
    'kind 取 debt、promise、attitude、family、allegiance 或 other。topic 用稳定简短的事项名，同一对人的两笔债各用具体物件，信任程度的变化沿用同一主题。status 取 active 或 ended，明确还清、解除时写 ended。',
    '只有原文明确为公开信息才标 public。私下承诺、单方心事、限定知情范围或公开性不明一律标 limited。knownBy 只列明确亲历、听见或得知的人，关系对象不自动知情，未知可留空。',
    '如实引用体现变化的本段原文（每项最多 200 字，每段最多 32 项）。不把心理猜测、假设、传闻或署名当作关系证据。私密内容仅进限定记录，不写进公共摘要或公开关系。',
].join('\n');

const fold = text => text.trim().normalize('NFKC').toLowerCase();
const plainText = (value, limit) => typeof value === 'string' && Boolean(value.trim())
    && value.trim().length <= limit && !/[<>\u0000-\u001f]/u.test(value.trim());
const usableName = value => plainText(value, 100) && !isGenericCharacterAlias(value)
    && !/^(?:我|你|他|她|对方|自己|玩家|旁白|user|char|character|__proto__|constructor|prototype)$/i.test(value.trim());

function addName(owners, name, id) {
    const word = fold(name);
    if (!owners.has(word)) owners.set(word, new Set());
    owners.get(word).add(id);
}

function characterNames(characters) {
    const owners = new Map();
    for (const [id, info] of Object.entries(characters || {})) {
        for (const name of [id, info.canonicalName, ...(info.aliases || [])]) {
            if (usableName(name)) addName(owners, name, id);
        }
    }
    return owners;
}

function personKey(owners, name) {
    const matches = owners.get(fold(name));
    if (!matches) return name.trim();
    return matches.size === 1 ? matches.values().next().value : null;
}

export function normalizeRelationNotes(value, { sourceText, characters, strict = false, fromModel = false } = {}) {
    const invalid = () => { if (strict) throw Error('人物关系档案格式无效'); };
    if (!Array.isArray(value) || value.length > 32) { invalid(); return []; }
    const owners = characterNames(characters), notes = [];
    for (const raw of value) {
        if (!raw || !usableName(raw.from) || !usableName(raw.to) || typeof raw.kind !== 'string' || !Object.hasOwn(RELATION_KINDS, raw.kind)
            || !plainText(raw.topic, 80) || !plainText(raw.evidence, 200) || !['active', 'ended'].includes(raw.status)
            || !['public', 'limited'].includes(raw.visibility) || !Array.isArray(raw.knownBy) || raw.knownBy.length > 16
            || !raw.knownBy.every(usableName)) { invalid(); continue; }
        const from = raw.from.trim(), to = raw.to.trim(), evidence = raw.evidence.trim();
        const knownBy = [...new Set(raw.knownBy.map(name => name.trim()))];
        if (sourceText !== undefined && (!sourceText.includes(evidence) || ![from, to, ...knownBy].every(name => sourceText.includes(name)))) continue;
        // A model supplies story names only. The plugin owns identity keys, taken from the ledger at this L0.
        const fromKey = fromModel || raw.fromKey === undefined ? personKey(owners, from) : raw.fromKey;
        const toKey = fromModel || raw.toKey === undefined ? personKey(owners, to) : raw.toKey;
        if (!plainText(fromKey, 200) || !plainText(toKey, 200) || fold(fromKey) === fold(toKey) || fold(from) === fold(to)) { invalid(); continue; }
        notes.push({ from, to, fromKey, toKey, kind: raw.kind, topic: raw.topic.trim(), status: raw.status,
            visibility: raw.visibility, knownBy, evidence });
    }
    return notes;
}

// If an old record predates naming, canonicalize its then-current key only when the ledger now identifies it uniquely.
function archivePersonKey(characters, owners, key) {
    if (Object.hasOwn(characters, key)) return key;
    return personKey(owners, key);
}

export function buildRelationshipIndex(archive, characters = {}, { generationEnd = Infinity, includeGrowth = false } = {}) {
    const owners = characterNames(characters), people = new Map(), edges = new Map();
    const ensurePerson = (id, sourceName) => {
        if (!people.has(id)) {
            const info = Object.hasOwn(characters, id) ? characters[id] : undefined;
            people.set(id, { id, name: info ? characterDisplayName(id, info) : sourceName,
                names: new Set([id, ...(info ? [info.canonicalName, ...(info.aliases || [])] : [])].filter(usableName)), edges: [] });
        }
        people.get(id).names.add(sourceName);
        return people.get(id);
    };
    const add = (record, fromKey, toKey, source) => {
        if (!fromKey || !toKey || fromKey === toKey) return;
        const id = JSON.stringify([source, fromKey, toKey, record.note.kind, fold(record.note.topic)]);
        const from = ensurePerson(fromKey, record.note.from), to = ensurePerson(toKey, record.note.to);
        if (!edges.has(id)) {
            const edge = { from, to, source, history: [] };
            edges.set(id, edge);
            from.edges.push(edge);
            to.edges.push(edge);
        }
        const edge = edges.get(id);
        edge.history.push(record);
        edge.latest = record;
    };
    const sources = (archive || []).filter(entry => entry?.level === 0 && entry.relationNotes?.length
        && Number.isInteger(entry.startMessageId) && entry.startMessageId >= 0 && Number.isInteger(entry.endMessageId)
        && entry.endMessageId >= entry.startMessageId && entry.endMessageId <= generationEnd).sort((a, b) => a.endMessageId - b.endMessageId);
    for (const entry of sources) for (const note of entry.relationNotes) {
        const from = archivePersonKey(characters, owners, note.fromKey ?? note.from);
        const to = archivePersonKey(characters, owners, note.toKey ?? note.to);
        add({ note, roundRange: entry.roundRange, endMessageId: entry.endMessageId }, from, to, 'archive');
    }
    // Existing relationship growth has no reliable audience metadata. It is a player-facing view only.
    if (includeGrowth) for (const [from, info] of Object.entries(characters)) {
        for (const growth of info.growth || []) {
            if (growth.dimension !== 'relationship' || !growth.target || !growth.key) continue;
            const to = archivePersonKey(characters, owners, growth.target);
            const note = { from, to: growth.target, kind: 'growth', topic: growth.key, status: 'active', visibility: 'unknown',
                knownBy: [], evidence: growth.evidence, state: growth.state };
            add({ note, roundRange: growth.sourceRound ? String(growth.sourceRound) : '', endMessageId: -1 }, from, to, 'growth');
        }
    }
    return { people, edges, owners };
}

// Match full names before substrings. Ambiguous ledger aliases and names inside longer identities cannot activate another person.
function mentionedPeople(index, text) {
    const query = fold(text), owners = new Map([...index.owners].map(([word, ids]) => [word, new Set(ids)]));
    for (const person of index.people.values()) {
        for (const name of person.names) if (usableName(name)) addName(owners, name, person.id);
    }
    const matches = new Map(), occupied = new Uint8Array(query.length);
    const words = [...owners.keys()].filter(word => query.includes(word)).sort((a, b) => b.length - a.length);
    for (const word of words) {
        for (let start = query.indexOf(word); start >= 0; start = query.indexOf(word, start + word.length)) {
            const end = start + word.length;
            if ((/^[a-z0-9_]/.test(word) && /[a-z0-9_]/.test(query[start - 1] || ''))
                || (/[a-z0-9_]$/.test(word) && /[a-z0-9_]/.test(query[end] || '')) || occupied.subarray(start, end).some(Boolean)) continue;
            occupied.fill(1, start, end);
            const ids = owners.get(word);
            if (ids.size === 1) matches.set(ids.values().next().value, word);
        }
    }
    return matches;
}

export function recallRelationships(index, query) {
    const matches = mentionedPeople(index, query), hits = [];
    for (const edge of index.edges.values()) {
        const { latest } = edge;
        if (edge.source !== 'archive' || latest.note.visibility !== 'public') continue;
        const names = [matches.get(edge.from.id), matches.get(edge.to.id)].filter(Boolean);
        if (names.length) hits.push({ ...latest, names });
    }
    return hits.sort((a, b) => b.names.length - a.names.length || b.endMessageId - a.endMessageId).slice(0, 8);
}

export function relationshipHints(archive, characters, dialogue, startMessageId) {
    const index = buildRelationshipIndex(archive, characters, { generationEnd: startMessageId - 1 });
    const hints = recallRelationships(index, dialogue).map(({ note }) => [note.from, note.to, note.kind, note.topic]);
    return hints.length ? '\n【既有公开关系事项，供沿用方向和事项名，证据取自本段】\n' + JSON.stringify(hints) : '';
}
