import { characterDisplayName, isGenericCharacterAlias } from './character-memory.js';
import { compareStoryTime, parseStoryTime } from './story-clock.js';
import { containsEvidence, containsPublicEvidence } from './evidence-view.js';

export const RELATION_KINDS = Object.freeze({ debt: '债务', promise: '承诺', attitude: '态度', family: '亲属',
    allegiance: '隶属', other: '其他关系', interaction: '相处过程', anniversary: '纪念日' });

export const RELATION_EXTRACTION_RULE = [
    '人物关系档案开启。relationNotes 按剧情顺序记本段有持续作用的关系变化，没有则 []，最多 32 项。',
    '{"from":"当前认知主人","to":"本人所知的对象称呼","kind":"attitude","topic":"信任","state":"信任对方看管货物的能力，对其账目仍有疑虑","status":"active","visibility":"limited","knownBy":["其他明确知情者"],"time":"时间","place":"地点"}',
    '未具名人物沿用本人知道且能唯一识别的称谓，如“苏晚的母亲”。不用“母亲”“队长”等泛称，不凭称呼猜身份或提前透露真名。',
    '每项只记单向关系，禁止自动复制反向关系。每个方向独立判断 visibility 和 knownBy。from 按其当时的认知陈述，to 及其他人不自动知情。公开关系 public 和私下关系 limited 可同时存在。只写确已获知的人，未明示的范围一律 limited。',
    'kind 为 attitude 态度、family 亲属、allegiance 隶属、other 其他身份、interaction 相处过程、anniversary 纪念日。topic 是稳定的面向或事件标识。变化沿用原 topic，仅更新本方向本层。status 取 active，明确解除时才用 ended。得知真相不等于改变感情。',
    'attitude 只概述对该人的态度和适用范围，不重复 relationship 成长中另有依据的长期行为或选择变化。',
    'interaction 只记首次相遇、结盟、决裂、和解、共同重要成果等转折。两人的同一事件使用同一 topic，分别写各人所知。仅在人物明确赋予纪念意义且日期明确时写 anniversary，已记相处过程则沿用该 topic，state 只写纪念名称。',
    'state 用简短概述，不摘录原话，不写引文或证据字段。time 和 place 仅写已知的事发时地。不得从一次行动猜测关系、分数或另一方态度。待办与约定另记。',
].join('\n');

const fold = text => text.trim().normalize('NFKC').toLowerCase();
const plainText = (value, limit) => typeof value === 'string' && Boolean(value.trim())
    && value.trim().length <= limit && !/[<>\u0000-\u001f]/u.test(value.trim());
const actionLabel = /亲吻|接吻|唇吻|拥吻|舌吻|牵手|拥抱|抚摸|上床|借走|归还|许诺|答应|击打/u;
const semanticLabel = /知心好友|挚友|好朋友|好友|朋友|陌生人|熟人|家人|亲人|亲属|兄妹|姐弟|兄弟|姐妹|父女|父子|母女|母子|夫妻|恋人|伴侣|师徒|同伴|盟友|敌人|敌对|敌视|有点好感|好感|信赖|不信任|信任|戒备|依赖|亲近|疏远|爱慕|暗恋|厌恶|轻蔑|尊敬|敬重|忠诚|效忠|隶属|绝交/u;
const milestones = new Set(['interaction', 'anniversary']);
const legacyKinds = new Set(['debt', 'promise']);
function legacyState(note) {
    if (actionLabel.test(note.topic) || typeof note.evidence !== 'string') return '';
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

export function normalizeRelationNotes(value, { characters, strict = false, fromModel = false, allowLegacyKinds = false,
    sourceText, publicText } = {}) {
    const invalid = () => { if (strict) throw Error('人物关系档案格式无效'); };
    if (!Array.isArray(value) || value.length > 32) { invalid(); return []; }
    const owners = characterNames(characters), notes = [];
    for (const raw of value) {
        if (!raw || !usableName(raw.from) || !usableName(raw.to) || typeof raw.kind !== 'string' || !Object.hasOwn(RELATION_KINDS, raw.kind)
            || !plainText(raw.topic, 80) || !['active', 'ended'].includes(raw.status)
            || !['public', 'limited'].includes(raw.visibility) || !Array.isArray(raw.knownBy) || raw.knownBy.length > 16
            || !raw.knownBy.every(usableName)) { invalid(); continue; }
        const legacy = legacyKinds.has(raw.kind), event = milestones.has(raw.kind);
        if (fromModel && !allowLegacyKinds && (legacy || (!event && actionLabel.test(raw.topic)))) continue;
        // Older writers may still include a quote. Check its audience before
        // discarding it, without requiring quotes for current summaries.
        if (fromModel && raw.evidence && sourceText !== undefined) {
            const supported = raw.visibility === 'public' ? containsPublicEvidence(publicText ?? sourceText, raw.evidence)
                : containsEvidence(sourceText, raw.evidence);
            if (!supported) continue;
        }
        const state = raw.state ?? (!event ? legacyState(raw) : '');
        if ((!legacy || state) && !plainText(state, 300)) { invalid(); continue; }
        if (fromModel && !event && !legacy && actionLabel.test(state)) continue;
        if ((raw.time && !plainText(raw.time, 100)) || (raw.place && !plainText(raw.place, 200))
            || (raw.kind === 'anniversary' && !plainText(raw.time, 100))) { invalid(); continue; }
        const from = raw.from.trim(), to = raw.to.trim();
        const knownBy = [...new Set(raw.knownBy.map(name => name.trim()))];
        // A model supplies story names only. The plugin owns identity keys, taken from the ledger at this L0.
        const fromKey = fromModel || raw.fromKey === undefined ? personKey(owners, from) : raw.fromKey;
        const toKey = fromModel || raw.toKey === undefined ? personKey(owners, to) : raw.toKey;
        if (!plainText(fromKey, 200) || !plainText(toKey, 200) || fold(fromKey) === fold(toKey) || fold(from) === fold(to)) { invalid(); continue; }
        const note = { from, to, fromKey, toKey, kind: raw.kind, topic: raw.topic.trim(), status: raw.status,
            visibility: raw.visibility, knownBy, ...(state ? { state: state.trim() } : {}),
            ...(raw.time ? { time: raw.time.trim() } : {}), ...(raw.place ? { place: raw.place.trim() } : {}) };
        notes.push(note);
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
    if (includeGrowth) for (const [from, info] of Object.entries(characters)) {
        for (const growth of info.growth || []) {
            if (growth.dimension !== 'relationship' || !growth.target || !growth.key || growth.phase === 'tentative') continue;
            const to = archivePersonKey(characters, owners, growth.target);
            for (const point of [...(growth.history || []), growth]) {
                const note = { from, to: growth.target, kind: 'growth', topic: growth.key, status: 'active', visibility: 'limited',
                    knownBy: [], state: point.state + (point.residue ? '，' + point.residue : ''), time: point.time, place: point.place };
                add({ note, growth, point, roundRange: point.sourceRound ? String(point.sourceRound) : '', endMessageId: -1 }, from, to, 'growth');
            }
        }
    }
    // Register historical spellings only after resolving all keys against the ledger.
    for (const person of people.values()) {
        for (const name of person.names) if (usableName(name)) addName(owners, name, person.id);
    }
    return { people, edges, owners, publicNames };
}

function samePrivateChange(attitude, growth) {
    if (attitude.status !== growth.status || attitude.text !== growth.text
        || attitude.time !== growth.time || attitude.place !== growth.place) return false;
    // Older ledgers lack source rounds. Where both sources have one, a repeated
    // description outside the L0 interval may be an independent return to trust.
    if (!attitude.roundRange || !growth.roundRange) return true;
    const [start, end = start] = String(attitude.roundRange).split('-').map(Number);
    return start <= Number(growth.roundRange) && Number(growth.roundRange) <= end;
}

// Combine only matching current private states of the same directed topic. The
// two original records remain independently editable, including older changes.
function combinePrivateChanges(rows, includeRecords) {
    const attitudes = new Map(rows.filter(row => row.kind === 'attitude').map(row => [fold(row.topic), row]));
    if (!attitudes.size) return rows;
    const lastRound = state => Number(String(state.roundRange).split('-').at(-1)) || 0;
    return rows.filter(row => {
        if (row.kind !== 'growth') return true;
        const key = fold(row.topic), attitude = attitudes.get(key);
        if (!attitude || !samePrivateChange(attitude.states.at(-1), row.states.at(-1))) return true;
        attitudes.delete(key);
        const merged = [];
        let i = attitude.states.length - 1, j = row.states.length - 1;
        while (i >= 0 || j >= 0) {
            const a = attitude.states[i], g = row.states[j];
            if (a && g && samePrivateChange(a, g)) {
                merged.push(includeRecords ? { ...a, growthRecord: g.record } : a);
                i--;
                j--;
            } else if (!g || (a && lastRound(a) >= lastRound(g))) merged.push(attitude.states[i--]);
            else merged.push(row.states[j--]);
        }
        attitude.states = merged.reverse();
        return false;
    });
}

// Player-facing semantic projection. Legacy action/debt/promise records remain available via outgoingRelationships,
// but are intentionally absent here. Limited records stay in a separate private bucket with their exact audience.
export function projectRelationships(index, personId, { includeRecords = false } = {}) {
    if (typeof personId !== 'string' || !personId.trim()) return [];
    const id = index.people.has(personId) ? personId : personKey(index.owners, personId);
    const person = index.people.get(id);
    if (!person) return [];
    const groups = new Map();
    const latestNames = new Map();
    for (const edge of person.outgoing) {
        const note = edge.latest.note;
        if (legacyKinds.has(note.kind)) continue;
        const target = edge.to.id;
        if (!groups.has(target)) groups.set(target, { target: { id: target, name: note.to },
            public: [], private: [], interaction: [], anniversary: [] });
        const group = groups.get(target);
        if (edge.latest.endMessageId >= (latestNames.get(target) ?? -1)) {
            group.target.name = note.to;
            latestNames.set(target, edge.latest.endMessageId);
        }
        const buckets = new Map();
        for (const record of edge.history) {
            const current = record.note;
            const bucket = milestones.has(current.kind) ? current.kind : current.visibility === 'public' ? 'public' : 'private';
            const text = current.state || legacyState(current);
            if (!text) continue;
            if (!buckets.has(bucket)) buckets.set(bucket, []);
            const states = buckets.get(bucket);
            const previous = states.at(-1);
            const state = { text, status: current.status, audience: { visibility: current.visibility,
                knownBy: Array.isArray(current.knownBy) ? current.knownBy.slice() : [] },
                ...(current.time ? { time: current.time } : {}), ...(current.place ? { place: current.place } : {}),
                roundRange: record.roundRange || '', ...(includeRecords ? { record } : {}) };
            // Keep edit/delete attached to the most recent copy, not a stale shadow.
            if (previous?.text === text && previous.status === current.status && previous.time === current.time
                && previous.place === current.place) states.pop();
            states.push(state);
        }
        for (const [bucket, states] of buckets) {
            const latest = states.at(-1);
            group[bucket].push({ from: { id: edge.from.id, name: edge.from.name }, to: group.target,
                kind: note.kind, topic: note.topic, status: latest.status, states, audience: { ...latest.audience,
                    knownBy: latest.audience.knownBy.slice() } });
        }
    }
    for (const group of groups.values()) group.private = combinePrivateChanges(group.private, includeRecords);
    return [...groups.values()].filter(group => group.public.length || group.private.length || group.interaction.length || group.anniversary.length);
}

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

function anniversaryNear(time, storyTime) {
    const current = parseStoryTime(storyTime);
    const match = String(time || '').match(/(?:^|年|[-/.])(\d{1,2})(?:月|[-/.])(\d{1,2})日?(?:$|\s)/u);
    if (current?.calendar !== 'gregorian' || !match) return false;
    const year = new Date(current.day * 86400000).getUTCFullYear();
    return [year - 1, year, year + 1].some(y => {
        const day = parseStoryTime(y + '-' + match[1] + '-' + match[2])?.day;
        return day !== undefined && Math.abs(current.day - day) <= 3;
    });
}

function knowsRelationship(index, edge, record, viewers) {
    const { note, sourceVisibility } = record;
    const open = note.visibility === 'public' && (!sourceVisibility || sourceVisibility === 'public');
    if (!viewers.length) return open;
    if (viewers.length > 1 && !open) return false;
    const allowed = new Set([edge.from.id]);
    for (const name of note.knownBy || []) {
        const id = personKey(index.owners, name);
        if (id) allowed.add(id);
    }
    return viewers.every(id => id && allowed.has(id));
}

export function recallRelationships(index, query, { viewerIds = [], storyTime = '' } = {}) {
    const viewers = [...new Set(viewerIds)];
    const matches = mentionedPeople(index, query), hits = [], events = new Set();
    const past = /当年|当时|记得|曾经|过去|从前|后来|往事|回忆|重逢|往来|相处|矛盾|冲突|决裂|和好|和解|第一次|怎么认识/u.test(query);
    for (const edge of index.edges.values()) {
        if (edge.source !== 'archive' || legacyKinds.has(edge.latest.note.kind)) continue;
        // The public and personal aspects coexist. An ending on either lane
        // supersedes just that lane and must not revive its earlier active state.
        const lanes = new Map();
        for (const row of edge.history) {
            if (compareStoryTime(row.note.time, storyTime) === 'after') continue;
            const lane = milestones.has(row.note.kind) ? row.note.kind : row.note.visibility;
            lanes.set(lane, row);
        }
        for (const latest of lanes.values()) {
            const note = latest.note;
            if (note.status === 'ended' || !knowsRelationship(index, edge, latest, viewers)) continue;
            const names = [matches.get(edge.from.id), matches.get(edge.to.id)].filter(Boolean);
            if (!names.length) continue;
            const topic = note.topic.length > 1 && fold(query).includes(fold(note.topic));
            if (note.kind === 'interaction' && !past && !topic) continue;
            if (note.kind === 'anniversary' && !topic && !/纪念|庆祝|周年/u.test(query) && !anniversaryNear(note.time, storyTime)) continue;
            const state = note.state || legacyState(note);
            if (!state) continue;
            const safe = { from: note.from, to: note.to, kind: note.kind, topic: note.topic, state, status: note.status,
                ...(note.time ? { time: note.time } : {}), ...(note.place ? { place: note.place } : {}) };
            if (milestones.has(note.kind)) {
                const id = JSON.stringify([edge.from.id, edge.to.id, note.topic]);
                if (events.has(id)) continue;
                events.add(id);
            }
            hits.push({ ...latest, note: safe, names });
        }
    }
    return hits.sort((a, b) => b.names.length - a.names.length || b.endMessageId - a.endMessageId).slice(0, 8);
}

export function relationshipHints(archive, characters, dialogue, startMessageId) {
    const index = buildRelationshipIndex(archive, characters, { generationEnd: startMessageId - 1 });
    const hints = recallRelationships(index, dialogue).map(({ note }) => [note.from, note.to, note.kind, note.topic]);
    return hints.length ? '\n【既有公开关系：[主体,对象,类别,事项]。仅供同方向沿用事项名，不推断反向或知情范围】\n' + JSON.stringify(hints) : '';
}
