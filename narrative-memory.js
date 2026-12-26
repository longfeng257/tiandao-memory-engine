import { characterNameIndex, isGenericCharacterAlias } from './character-memory.js';
import { compareTime } from './world-story.js';
import { publicEvidenceText } from './evidence-view.js';
import { CONSEQUENCE_RULES, consequenceIdentity, normalizeConsequence, currentConsequence,
    consequenceAvailable, describeConsequence } from './story-consequences.js';

// Current sources are state archives. Old L0 notes remain readable for historical display.
const MAX_NOTES = 12;
const MAX_HINTS = 6;
const MAX_HITS = 6;

export const NARRATIVE_EXTRACTION_RULE = [
    `narrativeNotes 数组只按发生顺序记本段正文明确的新变化，最多${MAX_NOTES}条，无则返回 []。`,
    '{"kind":"clue","name":"主体原名","topic":"稳定事项名","state":"有依据的最新状态","status":"active","people":[],"places":[],"tags":[],"evidence":"本段逐字短引","visibility":"private"}',
    '同一事项跨阶段沿用 kind/name/topic，同名须用全称或不同事项区分，歧义跳过。status 用 active，明确结束才用 resolved，勿重复已解决事项。people/places/tags 分列本段原有人名、地点、特征词，各至多6项。state、evidence 各限180字。',
    'clue 追踪线索或物证的发现、流转、核实、排除，不推断真相。chapter 只在自然剧情转折或收束时记篇章，可拟短名，不按轮数切分，impact 可摘录仍有效的遗留影响。',
    'faction 以独立势力为主体，按成员（每人一项）、驻地、对外关系（每个对象一项）分别沿用 topic，记录加入/退出、迁移、结盟/决裂等，不自动推断反向关系。',
    'experience 的 name 是唯一主人，证据须包含主人。perspective 可选 experienced亲历/belief看法/bias偏见/misunderstanding误解/hearsay听闻/known已知/corrected已纠正，scope 可摘录主人确知的范围。纠正沿用本人原事项，只写本人明确改正后的认知，客观真相、他人知情或寄信不等于本人已知。',
    '共同经历只在公开且明确共同行动时把参与者全名列入 people，evidence 逐字保留各人名及一起做了什么。勿用同场、传闻、计划或各自想法拼接。',
    CONSEQUENCE_RULES,
    'clue、chapter、faction 可选 cause:{"kind":"clue","name":"前因原名","topic":"前因原事项"}，仅当原文明确此前公开事项导致本项，逐字证据须含前因名与因果表述。禁止由先后、同名或共同参与推断。',
    '未解决 clue 明示回收条件才加 trigger，如 {"people":["在场人"],"items":["在场物"],"places":["所在地点"],"notBefore":"第3天","resolved":[{"kind":"clue","name":"须先解决的原名","topic":"原事项"}]}。只填原文明示的必要条件，全部同时满足，evidence 须含条件与各原名。选择、否定、相对期限或不明条件不猜，不预写结果。',
    'cause 和 resolved 只引用唯一公开 clue/chapter/faction 的完整三元组，歧义不连。可选 occurredAt（发生）、knownAt（实际获知）只填证据中的明确故事时间，如第3天或2026-05-01 09:00。未送达、仅寄出、知情受限一律 private。',
    '仅明确公开标 public，心事、秘密、知情受限或不明标 private，禁止写入公开项或摘要。禁止推演、照抄旧记录或将提示当证据。',
].join('\n');

const statuses = {
    clue: ['active', 'open', 'resolved'], chapter: ['active', 'ended', 'resolved'],
    faction: ['active', 'ended', 'resolved'], experience: ['active', 'resolved'],
    consequence: ['active', 'resolved'],
};
const perspectives = { experienced: '亲历', belief: '主观看法', bias: '认知偏差', misunderstanding: '误解', hearsay: '听闻', known: '已知', corrected: '认知修正' };
const fields = new Set(['kind', 'name', 'topic', 'state', 'status', 'people', 'places', 'tags', 'evidence', 'visibility']);
const fold = value => value.trim().normalize('NFKC').toLowerCase();
const text = (value, max) => typeof value === 'string' && value.length <= max && Boolean(value.trim())
    && !/[<>\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value);
const label = value => text(value, 80) && !/^(?:__proto__|prototype|constructor|未知|不明|无|暂无)$/u.test(fold(value));
const person = value => label(value) && !isGenericCharacterAlias(value)
    && !/^(?:我|你|他|她|它|他们|她们|自己|对方|玩家|旁白|user|char|character)$/u.test(fold(value));
const validList = (list, check) => Array.isArray(list) && list.length <= 6 && [...list].every(check);
const unique = list => [...new Set(list.map(value => value.trim()))];
const privateClaim = /私密|私下|秘密|隐瞒|内心|心中|心里|心想|暗想|暗自|独白|未公开|不知情|不让.{0,12}知道|瞒着|真实动机|暗中|偷偷|不敢告诉|未说出口/i;

export function stateHasEvidence(state, evidence, subject = '') {
    if (contradictsEvidence(state, evidence, subject)) return false;
    const source = fold(evidence).replace(/[\p{P}\p{S}\s]/gu, '');
    const tokens = state.normalize('NFKC').toLowerCase().match(/[\p{Script=Han}]{2,}|[a-z0-9]{2,}/gu) || [];
    const words = tokens.flatMap(token => /[\p{Script=Han}]/u.test(token)
        ? Array.from({ length: token.length - 1 }, (_, index) => token.slice(index, index + 2)) : [token]);
    const ignored = new Set(['当前', '仍然', '已经', '明确', '发生', '状态', '事实', '事情', '相关', '对此', '之后', '目前', '仍在']);
    const claims = words.filter(word => !ignored.has(word));
    const matches = claims.filter(word => source.includes(fold(word))).length;
    return matches > 0 && matches / Math.max(1, claims.length) >= 0.25;
}

const outcomeWords = ['找回', '解决', '完成', '确认', '收回', '送达', '抵达', '开启', '关闭'];
// Only negate the predicate it modifies. A second clause such as “尚未归还”
// says nothing about whether the object has already been recovered.
const negativeOutcome = /(?:未|未能|未曾|没(?:有|能)?|不曾|无法|不能)(?:被|再|将其|把它|成功|顺利|如期|及时|真正)*$/u;
function outcomePolarity(value, word, subject) {
    if (subject) {
        const clauses = value.split(/[。！？；，,\n]/).filter(line => line.includes(word) && line.includes(subject));
        if (clauses.length) value = clauses.at(-1);
    }
    const index = value.lastIndexOf(word);
    if (index < 0) return null;
    return negativeOutcome.test(value.slice(0, index).trimEnd()) ? 'negative' : 'positive';
}

function contradictsEvidence(state, evidence, subject) {
    for (const word of outcomeWords) {
        if (!state.includes(word) || !evidence.includes(word)) continue;
        const left = outcomePolarity(state, word, subject), right = outcomePolarity(evidence, word, subject);
        if (left && right && left !== right) return true;
    }
    return false;
}

const plain = value => value && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const identity = note => JSON.stringify(note.kind === 'consequence' ? consequenceIdentity(note)
    : note.kind === 'experience' && note.ownerEntityId
    ? [note.kind, note.ownerEntityId, fold(note.topic)] : [note.kind, fold(note.name), fold(note.topic)]);

const publicBody = value => publicEvidenceText(value);
const closed = note => note.status === 'resolved' || note.status === 'ended';
const explicitTime = value => text(value, 80) && compareTime(value, value) === 0;

// References are exact public matter identifiers, never arbitrary text to interpolate into a prompt.
function reference(value, note) {
    if (!plain(value) || Object.keys(value).length !== 3 || !['clue', 'chapter', 'faction'].includes(value.kind)
        || !label(value.name) || !label(value.topic) || !note.evidence.includes(value.name.trim())
        || identity(value) === identity(note)) return null;
    return { kind: value.kind, name: value.name.trim(), topic: value.topic.trim() };
}

function conditions(value, note) {
    if (!plain(value) || !Object.keys(value).length || !/须|需|待|等到|只有|才[能可会]|若|如果|一旦|届时|之后|之时|方可|凭|再遇|重返|带上|集齐|到时/.test(note.evidence)
        || /或者|任选|任一|二选一|不必|无需|不需要/.test(note.evidence)) return null;
    const result = {};
    for (const [key, terms] of Object.entries(value)) {
        if (key === 'notBefore' && explicitTime(terms) && note.evidence.includes(terms.trim())) {
            result.notBefore = terms.trim();
        } else if (key === 'resolved' && validList(terms, item => reference(item, note)) && terms.length) {
            result.resolved = terms.map(item => reference(item, note));
        } else if (['people', 'places', 'items'].includes(key) && terms?.length
            && validList(terms, term => (key === 'people' ? person(term) : label(term)) && note.evidence.includes(term.trim()))) {
            result[key] = unique(terms);
        } else return null; // Never silently discard one part of an AND condition.
    }
    return result;
}

function normalizeNote(raw, sourceText, { nameIndex, fromModel = false, singleRoundTime } = {}) {
    if (!plain(raw)
        || ![...fields].every(key => Object.hasOwn(raw, key))) return null;
    const { kind, status, visibility } = raw;
    if (typeof kind !== 'string' || !Object.hasOwn(statuses, kind) || !statuses[kind].includes(status)
        || !['public', 'private'].includes(visibility) || !label(raw.name) || !label(raw.topic)
        || !text(raw.state, 180) || !text(raw.evidence, 180) || !validList(raw.people, person)
        || !validList(raw.places, label) || !validList(raw.tags, label)) return null;
    const name = raw.name.trim(), evidence = raw.evidence.trim();
    if (['experience', 'consequence'].includes(kind) && (!person(name) || !evidence.includes(name))) return null;
    if (kind === 'consequence' && raw.people.length !== 1) return null;
    const note = { kind, name, topic: raw.topic.trim(), state: raw.state.trim(), status,
        people: unique(raw.people), places: unique(raw.places), tags: unique(raw.tags), evidence, visibility };
    for (const key of Object.keys(raw)) {
        if (fields.has(key)) continue;
        const value = raw[key];
        if ((kind === 'experience' && key === 'ownerEntityId')
            || (kind === 'consequence' && ['ownerEntityId', 'targetEntityId'].includes(key))) {
            if (fromModel) continue;
            if (label(value)) note[key] = value.trim();
            else return null;
        } else if (kind === 'consequence' && key === 'effect' && typeof value === 'string') {
            note.effect = value;
        } else if (kind === 'consequence' && key === 'until' && explicitTime(value)) {
            note.until = value.trim();
        } else if (kind === 'consequence' && key === 'recordedAt') {
            if (fromModel) continue;
            if (!explicitTime(value)) return null;
            note.recordedAt = value.trim();
        } else if (kind === 'experience' && key === 'perspective' && typeof value === 'string' && Object.hasOwn(perspectives, value)) {
            note.perspective = value;
        } else if (((kind === 'chapter' && key === 'impact') || (kind === 'experience' && key === 'scope')) && text(value, 120)) {
            note[key] = value.trim();
        } else if (['occurredAt', 'knownAt'].includes(key) && explicitTime(value)
            && (evidence.includes(value.trim()) || kind === 'consequence' && evidence.normalize('NFKC').includes(value.trim().normalize('NFKC')))) {
            note[key] = value.trim();
        } else if (key === 'cause' && !['experience', 'consequence'].includes(kind) && /因为|由于|缘于|因此|导致|致使|使得|引发|造成|所以|为此|因而|因.+而/.test(evidence)
            && !/或许|可能|猜测|听说|据说|怀疑|误以为|并非|不是因为|未必|[?？]/.test(evidence)) {
            note.cause = reference(value, note);
            if (!note.cause) return null;
        } else if (key === 'trigger' && kind === 'clue' && !closed(note)) {
            note.trigger = conditions(value, note);
            if (!note.trigger) return null;
        } else return null;
    }
    if (kind === 'experience' && !note.ownerEntityId && nameIndex) {
        const ownerEntityId = nameIndex.get(fold(note.name));
        if (ownerEntityId) note.ownerEntityId = ownerEntityId;
    }
    if (kind === 'consequence' && !normalizeConsequence(note, sourceText, nameIndex, singleRoundTime)) return null;
    if (note.knownAt && note.occurredAt && !reached(note.knownAt, note.occurredAt)) return null;
    if (sourceText !== undefined) {
        // Titles and topics can be editorial. People, locations and search tags must be grounded in this L0.
        const anchors = [...note.people, ...note.places, ...note.tags];
        if (kind !== 'chapter') anchors.push(name);
        if (note.impact) anchors.push(note.impact);
        if (note.scope) anchors.push(note.scope);
        if (typeof sourceText !== 'string' || !sourceText.includes(evidence)
            || !anchors.every(term => sourceText.includes(term))) return null;
        if (note.visibility === 'public' && ([note.state, note.impact, note.scope].some(value => value && privateClaim.test(value))
            || !stateHasEvidence(note.state, evidence, name))) return null;
    }
    return note;
}

// Optional model data can fail per item without retrying the paid summary. Imports may request all-or-nothing validation.
export function normalizeNarrativeNotes(value, { sourceText, publicText, strict = false, characters, fromModel = false, singleRoundTime,
    sourceNotes, nameIndex = characters && characterNameIndex(characters) } = {}) {
    const invalid = () => { if (strict) throw Error('叙事档案 narrativeNotes 格式或原文依据无效'); };
    if (!Array.isArray(value) || value.length > MAX_NOTES) { invalid(); return []; }
    const notes = [], seen = new Set();
    publicText = typeof sourceText === 'string' ? publicBody(publicText ?? sourceText) : sourceText;
    for (const raw of value) {
        const note = normalizeNote(raw, raw?.visibility === 'public' ? publicText : sourceText, { nameIndex, fromModel, singleRoundTime });
        if (!note) { invalid(); continue; }
        const key = JSON.stringify(note);
        if (seen.has(key)) continue;
        notes.push(note);
        seen.add(key);
        sourceNotes?.set(note, raw);
    }
    return notes;
}

// Player-facing history includes private sources. Never send this view directly to a model.
export function narrativeGroups(archive, generationEnd = Infinity, characters = {}, { includeRecords = false } = {}) {
    if (!Array.isArray(archive) || (generationEnd !== Infinity && !Number.isSafeInteger(generationEnd))) return [];
    const sources = archive.filter(entry => entry?.level === 0 && entry.narrativeNotes?.length
        && Number.isSafeInteger(entry.startMessageId) && entry.startMessageId >= 0
        && Number.isSafeInteger(entry.endMessageId) && entry.endMessageId >= entry.startMessageId
        && entry.endMessageId <= generationEnd && (entry.stateMessageId === undefined
            || (Number.isSafeInteger(entry.stateMessageId) && entry.stateMessageId >= -1 && entry.stateMessageId <= generationEnd)))
        .sort((a, b) => a.endMessageId - b.endMessageId);
    const groups = new Map();
    // Keep the pre-projection source only for player edits. Resolve aliases before
    // deduplication and do not send unprojected records to retrieval consumers.
    const sourceNotes = includeRecords ? new WeakMap() : undefined;
    const nameIndex = characterNameIndex(characters);
    for (const { narrativeNotes, roundRange, endMessageId, visibility, id: sourceId } of sources) {
        for (const note of normalizeNarrativeNotes(narrativeNotes, { nameIndex, sourceNotes })) {
            if (visibility !== undefined && visibility !== 'public') note.visibility = 'private';
            const { kind, name, topic } = note;
            const id = identity(note);
            if (!groups.has(id)) groups.set(id, { kind, name, topic, ownerEntityId: note.ownerEntityId, records: [] });
            const group = groups.get(id);
            group.records.push({ note, roundRange, endMessageId, sourceId,
                ...(includeRecords ? { sourceNote: sourceNotes.get(note) } : {}) });
            group.name = name;
            if (note.ownerEntityId) group.ownerEntityId = note.ownerEntityId;
        }
    }
    return [...groups.values()];
}

const asSet = list => new Set(Array.isArray(list) ? list.filter(item => text(item, 100)).map(fold) : []);
function reached(now, then) {
    const delta = compareTime(now, then);
    return delta !== null && delta >= 0;
}

// The timeline stays in source order. Compare like clocks only, before
// filtering visibility, so an undelivered update still masks obsolete facts.
export function currentNarrativeRecord(records, before = Infinity, storyTime) {
    if (records[0]?.note.kind === 'consequence') return currentConsequence(records, before, storyTime);
    let selected;
    for (const record of records) {
        if (record.endMessageId >= before) continue;
        const next = record.note, prior = selected?.note;
        if (prior) {
            const learned = next.kind === 'experience' && next.knownAt && prior.knownAt;
            const order = learned || (!next.occurredAt && !prior.occurredAt)
                ? compareTime(next.knownAt, prior.knownAt) : compareTime(next.occurredAt, prior.occurredAt);
            if (order === -1) continue;
        }
        selected = record;
    }
    return selected;
}

function sceneIdentityTerms(values, index) {
    const result = asSet(values);
    const keys = new Set([...result].map(name => index.get(name)).filter(Boolean));
    for (const [term, key] of index) if (key && keys.has(key)) result.add(term);
    return result;
}

function accessible(note, storyTime, ownerAuthorized = false) {
    const privateExperience = note.kind === 'experience' && note.visibility === 'private' && ownerAuthorized;
    if ((note.visibility !== 'public' && !privateExperience) || (note.knownAt && !reached(storyTime, note.knownAt))
        || (note.occurredAt && !reached(storyTime, note.occurredAt))) return false;
    if (contradictsEvidence(note.state, note.evidence, note.name)) return false;
    const body = [note.evidence, note.state, note.scope, note.impact].join(' ');
    if (/不知情|并不知|不知道|尚不知|未(?:曾|能)?(?:获知|得知|知晓|收到|送达|传到|抵达|读到|告知)|没(?:有)?(?:收到|送达|得知)|在途中|被截获/.test(body)) return false;
    if (/私密|私下|暗自|心想|心中暗|保密|秘密|未公开/.test(body)) {
        if (!privateExperience || !note.perspective || !stateHasEvidence(note.state, note.evidence, note.name)) return false;
        const subject = note.evidence.split(/[。！？；，,]/).find(part => part.includes(note.name));
        if (!subject || !/^(?:在|当时|随后|此时|这时|第[一二三四五六七八九十\d]+天)?\s*$/u.test(subject.split(note.name)[0])) return false;
    }
    if (/寄出|寄给|发出信|托人带|派人送|准备送/.test(note.evidence) && !/收到|收悉|送达|读到|公开宣读/.test(note.evidence)) return false;
    if (note.perspective === 'corrected' && !/纠正|改正|改口|澄清|改观|才知|得知|明白|恍然|醒悟|确认|认清|不再|意识到|承认|消除|误会解开/.test(note.evidence)) return false;
    return true;
}

// A longer identity, including a private one, can block a partial match but never authorizes recall.
function mentions(groups, query, sceneNames) {
    const words = new Set(sceneNames);
    for (const { records } of groups) for (const { note } of records) {
        for (const term of [note.name, note.topic, ...note.people, ...note.places, ...note.tags]) words.add(fold(term));
    }
    const occupied = new Uint8Array(query.length), found = new Set();
    const matches = [...words].filter(word => query.includes(word)).sort((a, b) => b.length - a.length);
    for (const word of matches) {
        for (let i = query.indexOf(word); i >= 0; i = query.indexOf(word, i + word.length)) {
            const end = i + word.length;
            if ((/^[a-z0-9_]/.test(word) && /[a-z0-9_]/.test(query[i - 1] || ''))
                || (/[a-z0-9_]$/.test(word) && /[a-z0-9_]/.test(query[end] || ''))
                || occupied.subarray(i, end).some(Boolean)) continue;
            occupied.fill(1, i, end);
            found.add(word);
        }
    }
    return found;
}

// Only a quoted, joint action can establish a shared memory. A people list alone says nothing about witnesses.
function jointAction(note, present, identities) {
    if (note.trigger || (note.kind === 'experience' && note.perspective !== 'experienced')
        || note.people.length < 2 || /听说|听闻|据说|传言|传闻|很想|希望|计划|打算|准备|将要|约定|答应|可能|也许|如果|假如|梦见|以为|误会|误解|怀疑|声称|没有|未曾|并未|不曾|[?？]/.test(note.evidence)) return '';
    const names = new Set(note.people.map(fold));
    if (names.size < 2 || ![...names].every(name => present.has(name))) return '';
    const line = fold(note.evidence).replace(/[。.!！]$/, '');
    if (/[。！？!;]|[“”「」]/.test(line)) return '';
    const action = /(?:共同|一起|一同|联手|并肩|合力|携手)(?!将|会|要|想|去吗|吗|吧|的)[\p{L}]/u.exec(line);
    if (!action) return '';
    const subject = line.slice(0, action.index).split(/[,;:]/).at(-1);
    const witnesses = mentions([], subject, identities);
    if (witnesses.size !== names.size || ![...names].every(name => witnesses.has(name))) return '';
    return note.evidence;
}

// Resolve against this cutoff only. A later private, unreceived or reopened record masks the old state.
function linkIndex(groups, scene) {
    const matters = new Map(), byName = new Map();
    for (const group of groups) {
        if (group.kind === 'consequence') continue;
        const key = fold(group.name);
        if (!byName.has(key)) byName.set(key, []);
        byName.get(key).push(group);
        matters.set(identity(group), group);
    }
    function lookup(ref, source, prerequisite, before = Infinity, time = scene.storyTime) {
        const target = matters.get(identity(ref));
        if (!target) return null;
        const siblings = byName.get(fold(ref.name));
        const evidence = fold(source.note.evidence);
        if (siblings.length > 1) {
            const specific = siblings.filter(group => fold(group.name) !== fold(group.topic) && evidence.includes(fold(group.topic)));
            if (specific.length !== 1 || specific[0] !== target) return null;
        }
        const last = currentNarrativeRecord(target.records, before);
        if (!last || !accessible(last.note, time) || last.note.trigger) return null;
        if (prerequisite) return closed(last.note) ? last : null;
        const prior = currentNarrativeRecord(target.records, source.endMessageId);
        if (!prior || !accessible(prior.note, scene.storyTime) || prior.note.trigger
            || (source.note.occurredAt && prior.note.occurredAt && !reached(source.note.occurredAt, prior.note.occurredAt))) return null;
        return prior;
    }
    return lookup;
}

// Scene expansion can name a character who is still across town. Only a
// deliberate lookup or the two parties actually meeting can recall an effect.
function consequenceMatcher(groups, scene, index, query, present, ambiguous) {
    const direct = typeof scene.directQuery === 'string' ? fold(publicBody(scene.directQuery)) : query;
    const names = new Set(index.keys()), topics = new Set();
    for (const group of groups) {
        topics.add(fold(group.topic));
        for (const { note } of group.records) {
            names.add(fold(note.name));
            names.add(fold(note.people[0]));
        }
    }
    const words = mentions([], direct, [...names, ...topics]);
    const key = name => fold(index.get(fold(name)) || name);
    const parties = [...words].filter(word => names.has(word)).map(key);
    const specified = [...words].some(word => topics.has(word));
    const asked = new Set();
    if (/欠[钱债款]|结清|还[款钱清债]|偿还|还完|清偿|那笔钱/u.test(direct)) asked.add('debt');
    if (/赔偿|赔付|赔款|补偿/u.test(direct)) asked.add('compensation');
    if (/不满|原谅|谅解|和解|释怀|怨气|芥蒂/u.test(direct)) asked.add('grievance');
    if (/信任|信得过|信不过/u.test(direct)) asked.add('trust');
    return note => {
        const pair = [note.name, note.people[0]];
        if (pair.some(name => ambiguous.has(fold(name)))) return 0;
        const ids = pair.map(key);
        if ([note.ownerEntityId, note.targetEntityId].some((id, i) => id && index.get(fold(pair[i])) && fold(id) !== ids[i])) return 0;
        const requested = words.has(fold(note.topic));
        if (specified && !requested) return 0;
        if (parties.length && !parties.every(id => ids.includes(id))) return 0;
        if (requested) return 12;
        if (asked.size) return asked.has(note.effect) && ids.every(id => parties.includes(id) || present.has(id)) ? 10 : 0;
        if (closed(note)) return 0;
        const together = ids.every(id => present.has(id));
        const pairQuery = scene.presentPeople === undefined && ids.every(id => parties.includes(id));
        return together || pairQuery ? 4 : 0;
    };
}

function relevantGroups(groups, scene, primaryName, forHints) {
    const characters = scene.characters || {};
    const index = scene.nameIndex ?? characterNameIndex(characters);
    const people = sceneIdentityTerms(scene.people, index), places = asSet(scene.places), owners = sceneIdentityTerms(scene.loaded, index);
    const present = scene.presentPeople === undefined ? new Set([...people].filter(name => owners.has(name)))
        : sceneIdentityTerms(scene.presentPeople, index);
    const current = asSet(scene.currentPlaces ?? scene.places), items = asSet(scene.items);
    const authorizedOwners = new Set(scene.authorizedOwners);
    const ambiguous = asSet(scene.ambiguousPeople);
    for (const [name, key] of index) if (!key) ambiguous.add(name);
    for (const name of ambiguous) { present.delete(name); owners.delete(name); people.delete(name); }
    for (const name of asSet(scene.ambiguousPlaces)) { current.delete(name); places.delete(name); }
    for (const name of asSet(scene.ambiguousItems)) items.delete(name);
    const primaryKey = person(primaryName) && index.get(fold(primaryName));
    const primary = person(primaryName) && !ambiguous.has(fold(primaryName))
        ? fold(primaryKey || primaryName) : '';
    if (primary) owners.add(primary);
    const query = typeof scene.query === 'string' ? fold(publicBody(scene.query)) : '';
    const identities = new Set([...people, ...present, ...owners, ...ambiguous]);
    for (const group of groups) {
        if (group.kind === 'experience' || group.kind === 'consequence') identities.add(fold(group.name));
        for (const { note } of group.records) for (const name of note.people) identities.add(fold(name));
    }
    const searchTerms = [...identities, ...places, ...items];
    const words = mentions(groups, query, searchTerms);
    const effects = groups.filter(group => group.kind === 'consequence');
    const matchEffect = effects.length && consequenceMatcher(effects, scene, index, query, present, ambiguous);
    let directWords;
    const mentioned = term => words.has(fold(term)) && !ambiguous.has(fold(term));
    const matchesPerson = term => people.has(fold(term)) || mentioned(term);
    const matchesPlace = term => places.has(fold(term)) || mentioned(term);
    const lookup = linkIndex(groups, scene);
    const matchesScene = (trigger, source, time, scope, before = Infinity) =>
        (!trigger.people || trigger.people.every(term => scope?.people.has(fold(term))))
        && (!trigger.places || trigger.places.every(term => scope?.places.has(fold(term))))
        && (!trigger.items || trigger.items.every(term => scope?.items.has(fold(term))))
        && (!trigger.resolved || trigger.resolved.every(ref => lookup(ref, source, true, before, time)));
    const now = { people: present, places: current, items };
    const candidates = [], names = new Map(), matches = new Map();
    for (const { kind, records } of groups) {
        const latest = currentNarrativeRecord(records, Infinity, scene.storyTime);
        if (kind === 'consequence') {
            if (!consequenceAvailable(latest, scene.storyTime) || !accessible(latest.note, scene.storyTime)) continue;
            const score = matchEffect(latest.note);
            if (score) candidates.push({ latest, named: true, score });
            continue;
        }
        const { note } = latest;
        // Multiple clues called 铜印 are alternatives. Different faction matters or experiences can coexist.
        const key = kind === 'clue' || kind === 'chapter' ? JSON.stringify([kind, fold(note.name)]) : null;
        if (key) names.set(key, (names.get(key) || 0) + 1);
        const resolved = kind === 'experience' && index.get(fold(note.name));
        const ownerId = note.ownerEntityId && Object.hasOwn(characters, note.ownerEntityId) ? note.ownerEntityId : resolved;
        const ownerAuthorized = Boolean(ownerId && authorizedOwners.has(ownerId) && !ambiguous.has(fold(note.name))
            && (!resolved || resolved === ownerId));
        const eligible = accessible(note, scene.storyTime, ownerAuthorized);
        const cause = note.cause && lookup(note.cause, latest, false);
        const ready = note.trigger && !forHints && (!note.trigger.notBefore || reached(scene.storyTime, note.trigger.notBefore))
            && matchesScene(note.trigger, latest, scene.storyTime, now);
        // Discovery metadata and nearby dialogue are not direct requests.
        const scheduled = !forHints && (note.trigger && (scene.reminderSlot || note.trigger.notBefore)
            || closed(note) && records.some(record => record.note.trigger));
        if (scheduled) directWords ??= typeof scene.directQuery === 'string'
            ? mentions(groups, fold(publicBody(scene.directQuery)), searchTerms) : words;
        const requested = scheduled ? term => directWords.has(fold(term)) && !ambiguous.has(fold(term)) : mentioned;
        const named = requested(note.name) || (kind === 'experience' && people.has(fold(note.name)));
        if (kind === 'experience' && (forHints || !ownerAuthorized
            || !mentions([], fold(note.evidence), identities).has(fold(note.name)))) continue;
        const topic = requested(note.topic) && fold(note.topic) !== fold(note.name);
        // Retain original discovery links across transfers. Old faction bases and former members are not current links.
        const linked = kind === 'clue' || kind === 'chapter'
            ? records.filter(record => record === latest || (accessible(record.note, scene.storyTime) && !record.note.trigger)) : [latest];
        const tag = linked.some(({ note }) => note.tags.some(requested));
        const place = !scheduled && linked.some(({ note }) => note.places.some(matchesPlace));
        const participant = !scheduled && linked.some(({ note }) => note.people.some(matchesPerson));
        const situated = !scheduled && ready && (note.trigger.people || note.trigger.items || note.trigger.places);
        const context = Number(topic) * 8 + Number(tag) * 4 + Number(place) * 2 + Number(participant) + (situated ? 3 : 0);
        const slot = scheduled && !named && !context && eligible && ready && (!note.cause || cause)
            ? scene.reminderSlot?.(latest, frame => (!note.knownAt || reached(frame.time, note.knownAt))
                && (!note.occurredAt || reached(frame.time, note.occurredAt))
                && matchesScene(note.trigger, latest, frame.time, frame.scene, frame.at + 1)) : null;
        const reminder = Number.isInteger(slot);
        if (!named && !context && !reminder) continue;
        if (key && context) {
            const count = matches.get(key) || { topics: 0, contextual: 0 };
            if (topic) count.topics++;
            count.contextual++;
            matches.set(key, count);
        }
        if (!eligible || (note.cause && !cause) || (note.trigger && !forHints && !ready)) continue;
        const shared = !forHints && note.visibility === 'public' && present.size >= 2
            && new Set(note.people.map(name => index.get(fold(name)) || name)).size === note.people.length
            && jointAction(note, present, identities);
        candidates.push({ key, latest, named, topic, context, cause, shared, reminder, slot, score: context + Number(named) * 8 + (shared ? 2 : 0) });
    }
    return candidates.filter(({ key, latest: { note }, named, topic, context }) => {
        if (key && names.get(key) > 1) {
            const count = matches.get(key);
            if (!context || (count.topics ? !topic || count.topics !== 1 : count.contextual !== 1)) return false;
        }
        // Closed matters cannot return through incidental mentions. A chapter's surviving effect can.
        return !closed(note) || named || topic || (note.kind === 'chapter' && note.impact);
    }).sort((a, b) => b.score - a.score || b.latest.endMessageId - a.latest.endMessageId);
}

export function narrativeHints(archive, dialogue, startMessageId, { storyTime, characters = {}, consequencesOnly = false } = {}) {
    if (!Number.isSafeInteger(startMessageId) || startMessageId <= 0 || typeof dialogue !== 'string' || !dialogue.trim()) return '';
    const sources = consequencesOnly ? archive.filter(entry => entry.narrativeNotes?.some(note => note.kind === 'consequence')) : archive;
    const groups = narrativeGroups(sources, startMessageId - 1, characters)
        .filter(group => !consequencesOnly || group.kind === 'consequence');
    const hints = [];
    for (const { latest: { note } } of relevantGroups(groups, { query: dialogue, storyTime, characters }, '', true)) {
        const hint = [note.kind, note.name, note.topic, note.status];
        if (note.kind === 'consequence') hint.push(note.effect, note.people[0]);
        if (JSON.stringify([...hints, hint]).length > 600) break;
        hints.push(hint);
        if (hints.length === MAX_HINTS) break;
    }
    return hints.length ? '\n【此前公开叙事 [kind,name,topic,status]，后果另附 effect 和对方，仅供同一事项沿用名称，已结束勿重启，证据限本段】\n' + JSON.stringify(hints) : '';
}

function describe(note) {
    if (note.kind === 'consequence') return describeConsequence(note);
    const title = `${note.name} · ${note.topic}`;
    if (note.kind === 'experience') {
        const view = perspectives[note.perspective] || '个人经历与认知';
        return `【仅限${note.name}的${view}】${note.topic}：${note.state}`
            + (note.scope ? `。已知范围：${note.scope}` : '')
            + (closed(note) ? '。此事已结束' : '') + '。不代表客观真相或其他人知情。';
    }
    if (note.kind === 'chapter') {
        const effect = note.impact ? `。遗留影响：${note.impact}` : '';
        return `【篇章${closed(note) ? '已结束，勿重演' : '进行中'}】${title}：${note.state}${effect}`;
    }
    if (note.kind === 'faction') return `【势力${closed(note) ? '事项已结束' : '动态'}】${title}：${note.state}`;
    return `【线索/物证 · ${closed(note) ? '已解决，勿重复推进' : '未解决，不推断真相'}】${title}：${note.state}`;
}

export function recallNarrative(archive, { generationEnd = Infinity, scene = {}, primaryName = '', groups: suppliedGroups,
    includeSourceNote = false, roleplayNames = [], characters = {} } = {}) {
    const groups = suppliedGroups ?? narrativeGroups(archive, generationEnd, characters);
    const nameIndex = characterNameIndex(characters);
    const authorizedOwners = (Array.isArray(roleplayNames) ? roleplayNames : [])
        .map(name => typeof name === 'string' && nameIndex.get(fold(name))).filter(Boolean);
    const hits = relevantGroups(groups, { ...scene, characters, nameIndex, authorizedOwners }, primaryName, false);
    const seen = new Set(), result = [];
    const automatic = hits.filter(hit => hit.reminder);
    const chosen = automatic.length && automatic[automatic[0].slot % automatic.length];
    let suggestions = 0;
    for (const hit of hits) {
        const { latest: { note, roundRange, endMessageId }, cause, shared, reminder } = hit;
        if (reminder && (suggestions || hit !== chosen)) continue;
        if (note.trigger && ++suggestions > 2) continue;
        let text = note.trigger ? `【伏笔 · 仅可自然呼应，不强推、不预设结果】${note.name} · ${note.topic}：${note.evidence}` : describe(note);
        // Only identify the established earlier matter. Its historical state need not be true today.
        if (cause) text += `\n【明确前因】${cause.note.name} · ${cause.note.topic} → ${note.name} · ${note.topic}`;
        if (shared && !seen.has(shared)) {
            text += `\n【共同回忆 · 仅限当事人，当时的公开经历】${shared}`;
            seen.add(shared);
        }
        result.push({ text, roundRange, endMessageId, ...(reminder ? { reminder: true } : {}), ...(includeSourceNote ? { sourceNote: note } : {}) });
        if (result.length === MAX_HITS) break;
    }
    return result;
}
