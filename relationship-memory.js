import { characterDisplayName, isGenericCharacterAlias } from './character-memory.js';
import { buildEvidenceView, publicEvidenceText } from './evidence-view.js';

export const RELATION_KINDS = Object.freeze({ debt: '债务', promise: '承诺', attitude: '态度',
    family: '亲属', allegiance: '隶属', other: '其他关系' });

export const RELATION_EXTRACTION_RULE = [
    '人物关系档案开启。relationNotes 数组按剧情顺序记录有依据的语义关系或其明确转变。没有变化时返回 []。',
    '每项格式 {"from":"主体","to":"对象","kind":"attitude","topic":"信任","state":"有点信任","status":"active","visibility":"limited","knownBy":["明确知情者"],"evidence":"逐字原文短句"}。',
    '只记录人物之间已成立的语义关系：态度/信任、亲属、隶属、明确的其他关系。债务、承诺、一次性帮助/冲突/交谈、动作、任务、物品往来不属于关系档案。from 是关系持有者，to 是对象。',
    '每项只记单向关系。甲信任乙、乙戒备甲可同时成立，分别记为甲→乙、乙→甲。禁止自动复制反向关系，只有原文明示反向事实才另记。变化或结束只作用于该方向的该关系。',
    'kind 取 attitude、family、allegiance 或 other。topic 用稳定简短的关系面向，同一方向同一面向沿用同一主题。state 写 1–28 字的关系状态，例如陌生人、朋友、知心好友、家人、敌视、有点好感；不要复述原文或写具体动作。status 取 active 或 ended，只有关系明确解除时写 ended。',
    '每个方向独立判断 visibility 和 knownBy，禁止沿用反向的知情范围。只有原文明确为公开信息才标 public。私下心事、限定知情范围或公开性不明一律标 limited。knownBy 只列明确亲历、听见或得知的人，对象和玩家不自动知情，未知可留空。',
    '逐字引用本段中直接证明该项关系或变化的短句（每项最多 200 字，每段最多 32 项）。不把心理猜测、假设、传闻或署名当作关系证据。私密内容仅进限定记录，不写进公共摘要、公开关系或其证据。',
].join('\n');

const fold = text => text.trim().normalize('NFKC').toLowerCase();
const plainText = (value, limit) => typeof value === 'string' && Boolean(value.trim())
    && value.trim().length <= limit && !/[<>\u0000-\u001f]/u.test(value.trim());
const actionLabel = /亲吻|接吻|唇吻|拥吻|舌吻|牵手|拥抱|抚摸|上床|借走|归还|许诺|答应|击打/u;
const semanticLabel = /知心好友|挚友|好朋友|好友|朋友|陌生人|熟人|家人|亲人|亲属|兄妹|姐弟|兄弟|姐妹|父女|父子|母女|母子|夫妻|恋人|伴侣|师徒|同伴|盟友|敌人|敌对|敌视|有点好感|好感|信赖|不信任|信任|戒备|依赖|亲近|疏远|爱慕|暗恋|厌恶|轻蔑|尊敬|敬重|忠诚|效忠|隶属|绝交/u;
const validState = value => plainText(value, 28) && !actionLabel.test(value) && !/[。；！？]/u.test(value);
function legacyState(note) {
    if (actionLabel.test(note.topic)) return '';
    return note.evidence.match(semanticLabel)?.[0] || '';
}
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

export function normalizeRelationNotes(value, { sourceText, publicText, characters, strict = false, fromModel = false, allowLegacyKinds = false } = {}) {
    const invalid = () => { if (strict) throw Error('人物关系档案格式无效'); };
    if (!Array.isArray(value) || value.length > 32) { invalid(); return []; }
    const owners = characterNames(characters), notes = [];
    for (const raw of value) {
        if (!raw || !usableName(raw.from) || !usableName(raw.to) || typeof raw.kind !== 'string' || !Object.hasOwn(RELATION_KINDS, raw.kind)
            || !plainText(raw.topic, 80) || !plainText(raw.evidence, 200) || !['active', 'ended'].includes(raw.status)
            || !['public', 'limited'].includes(raw.visibility) || !Array.isArray(raw.knownBy) || raw.knownBy.length > 16
            || !raw.knownBy.every(usableName)) { invalid(); continue; }
        if (fromModel && !allowLegacyKinds && (['debt', 'promise'].includes(raw.kind) || actionLabel.test(raw.topic)
            || (raw.state === undefined ? !legacyState(raw) : !validState(raw.state)))) continue;
        if (raw.state !== undefined && !validState(raw.state)) { invalid(); continue; }
        const from = raw.from.trim(), to = raw.to.trim(), evidence = raw.evidence.trim();
        const knownBy = [...new Set(raw.knownBy.map(name => name.trim()))];
        const evidenceSource = sourceText === undefined ? undefined
            : raw.visibility === 'public' ? publicEvidenceText(publicText ?? sourceText) : buildEvidenceView(sourceText).text;
        if (sourceText !== undefined && (!evidenceSource.includes(evidence)
            || ![from, to, ...knownBy].every(name => evidenceSource.includes(name)))) continue;
        // A model supplies story names only. The plugin owns identity keys, taken from the ledger at this L0.
        const fromKey = fromModel || raw.fromKey === undefined ? personKey(owners, from) : raw.fromKey;
        const toKey = fromModel || raw.toKey === undefined ? personKey(owners, to) : raw.toKey;
        if (!plainText(fromKey, 200) || !plainText(toKey, 200) || fold(fromKey) === fold(toKey) || fold(from) === fold(to)) { invalid(); continue; }
        notes.push({ from, to, fromKey, toKey, kind: raw.kind, topic: raw.topic.trim(), status: raw.status,
            visibility: raw.visibility, knownBy, evidence, ...(raw.state === undefined ? {} : { state: raw.state.trim() }) });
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
    const publicNames = new Set(owners.keys());
    const ensurePerson = (id, sourceName) => {
        if (!people.has(id)) {
            const info = Object.hasOwn(characters, id) ? characters[id] : undefined;
            people.set(id, { id, name: info ? characterDisplayName(id, info) : sourceName,
                names: new Set([id, ...(info ? [info.canonicalName, ...(info.aliases || [])] : [])].filter(usableName)),
                edges: [], outgoing: [] });
        }
        people.get(id).names.add(sourceName);
        return people.get(id);
    };
    // Ledger keys stay selectable even when there are no notes or only incoming relationships.
    for (const id of Object.keys(characters)) ensurePerson(id, id);
    const add = (record, fromKey, toKey, source) => {
        if (!fromKey || !toKey || fromKey === toKey) return;
        const id = JSON.stringify([source, fromKey, toKey, record.note.kind, fold(record.note.topic)]);
        const from = ensurePerson(fromKey, record.note.from), to = ensurePerson(toKey, record.note.to);
        if (source === 'archive' && record.note.visibility === 'public') {
            publicNames.add(fold(record.note.from));
            publicNames.add(fold(record.note.to));
        }
        if (!edges.has(id)) {
            const edge = { from, to, source, history: [] };
            edges.set(id, edge);
            from.outgoing.push(edge);
            // The two endpoint references serve legacy lookup, never a second direction.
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
        add({ note, sourceId: entry.id, roundRange: entry.roundRange, endMessageId: entry.endMessageId, sourceVisibility: entry.visibility }, from, to, 'archive');
    }
    // Existing relationship growth has no reliable audience metadata. It is a player-facing view only.
    if (includeGrowth) for (const [from, info] of Object.entries(characters)) {
        for (const growth of info.growth || []) {
            if (growth.dimension !== 'relationship' || !growth.target || !growth.key) continue;
            const to = archivePersonKey(characters, owners, growth.target);
            const note = { from, to: growth.target, kind: 'growth', topic: growth.key, status: 'active', visibility: 'unknown',
                knownBy: [], evidence: growth.evidence, state: growth.state };
            add({ note, growth, roundRange: growth.sourceRound ? String(growth.sourceRound) : '', endMessageId: -1 }, from, to, 'growth');
        }
    }
    // Register historical spellings only after resolving all keys against the ledger.
    for (const person of people.values()) {
        for (const name of person.names) if (usableName(name)) addName(owners, name, person.id);
    }
    return { people, edges, owners, publicNames };
}

// Player-facing semantic projection. Legacy action/debt/promise records remain available via outgoingRelationships,
// but are intentionally absent here. Limited records stay in a separate private bucket with their exact audience.
export function projectRelationships(index, personId, { includeRecords = false } = {}) {
    if (typeof personId !== 'string' || !personId.trim()) return [];
    const id = index.people.has(personId) ? personId : personKey(index.owners, personId);
    const person = index.people.get(id);
    if (!person) return [];
    const groups = new Map();
    for (const edge of person.outgoing) {
        if (edge.source !== 'archive' || !['attitude', 'family', 'allegiance', 'other'].includes(edge.latest.note.kind)) continue;
        const note = edge.latest.note;
        if (!groups.has(edge.to.id)) groups.set(edge.to.id, { target: { id: edge.to.id, name: edge.to.name }, public: [], private: [] });
        const buckets = new Set(edge.history.map(record => record.note.visibility === 'public' ? 'public'
            : record.note.visibility === 'limited' ? 'private' : null).filter(Boolean));
        for (const bucket of buckets) {
            const states = [];
            for (const record of edge.history) {
                const current = record.note;
                if (current.visibility !== bucketVisibility(bucket)) continue;
                const text = current.state || legacyState(current);
                if (!text) continue;
                const previous = states.at(-1);
                if (!previous || previous.text !== text || previous.status !== current.status) {
                    states.push({ text, status: current.status, audience: { visibility: current.visibility,
                        knownBy: Array.isArray(current.knownBy) ? current.knownBy.slice() : [] },
                    roundRange: record.roundRange || '', ...(includeRecords ? { record } : {}) });
                }
            }
            if (!states.length) continue;
            const latest = states.at(-1);
            groups.get(edge.to.id)[bucket].push({ from: { id: edge.from.id, name: edge.from.name }, to: { id: edge.to.id, name: edge.to.name },
                kind: note.kind, topic: note.topic, status: latest.status, states, audience: { ...latest.audience,
                    knownBy: latest.audience.knownBy.slice() } });
        }
    }
    return [...groups.values()].filter(group => group.public.length || group.private.length);
}

const bucketVisibility = bucket => bucket === 'public' ? 'public' : 'limited';

// Archive UI only: includes limited notes and optional growth. Never use this for prompt injection.
export function outgoingRelationships(index, personId) {
    if (typeof personId !== 'string' || !personId.trim()) return [];
    const id = index.people.has(personId) ? personId : personKey(index.owners, personId);
    return index.people.get(id)?.outgoing.slice() ?? [];
}

// Match full names before substrings. Ambiguous ledger aliases and names inside longer identities cannot activate another person.
function mentionedPeople(index, text) {
    const query = fold(text), { owners, publicNames } = index;
    const matches = new Map(), occupied = new Uint8Array(query.length);
    const words = [...owners.keys()].filter(word => query.includes(word)).sort((a, b) => b.length - a.length);
    for (const word of words) {
        for (let start = query.indexOf(word); start >= 0; start = query.indexOf(word, start + word.length)) {
            const end = start + word.length;
            if ((/^[a-z0-9_]/.test(word) && /[a-z0-9_]/.test(query[start - 1] || ''))
                || (/[a-z0-9_]$/.test(word) && /[a-z0-9_]/.test(query[end] || '')) || occupied.subarray(start, end).some(Boolean)) continue;
            occupied.fill(1, start, end);
            const ids = owners.get(word);
            // A private-only alias still blocks a shorter match, but cannot reveal its owner.
            if (ids.size === 1 && publicNames.has(word)) matches.set(ids.values().next().value, word);
        }
    }
    return matches;
}

export function recallRelationships(index, query) {
    const matches = mentionedPeople(index, query), hits = [];
    for (const edge of index.edges.values()) {
        const latest = ['attitude', 'family', 'allegiance', 'other'].includes(edge.latest.note.kind)
            ? edge.history.findLast(record => record.note.visibility === 'public') : edge.latest;
        if (!latest || edge.source !== 'archive' || latest.note.visibility !== 'public') continue;
        const names = [matches.get(edge.from.id), matches.get(edge.to.id)].filter(Boolean);
        if (names.length) hits.push({ ...latest, names });
    }
    return hits.sort((a, b) => b.names.length - a.names.length || b.endMessageId - a.endMessageId).slice(0, 8);
}

export function relationshipHints(archive, characters, dialogue, startMessageId) {
    const index = buildRelationshipIndex(archive, characters, { generationEnd: startMessageId - 1 });
    const hints = recallRelationships(index, dialogue).map(({ note }) => [note.from, note.to, note.kind, note.topic]);
    return hints.length ? '\n【既有公开关系：[主体,对象,类别,事项]。仅供同方向沿用事项名，不推断反向或知情范围，证据取自本段】\n' + JSON.stringify(hints) : '';
}
