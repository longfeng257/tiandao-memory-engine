import { characterDisplayName } from './character-memory.js';

export const WORLD_MODES = Object.freeze({ off: '关闭剧情推进', routine: '日常自动推进',
    autonomous: '全面自动推进', review: '先审阅再采用' });

// Caps on what one request may carry. The archive itself is never trimmed.
export const WORLD_PROMPT_LIMITS = Object.freeze({ activeHints: 16, closedHints: 48, injected: 12 });

export const resolveWorldMode = settings => Object.hasOwn(WORLD_MODES, settings?.worldMode) ? settings.worldMode : 'off';
const text = (value, max, empty = false) => typeof value === 'string' && (empty || Boolean(value.trim()))
    && value.length <= max && !/[<>\u0000-\u001f]/u.test(value);
const decisionValues = ['accepted', 'pending', 'rejected'];
const threadKey = note => JSON.stringify([note.actor, note.thread]);
const fold = value => value.trim().normalize('NFKC').toLowerCase();
const endRound = value => Math.max(0, ...String(value ?? '').split('-').map(Number).filter(Number.isFinite));

export function worldExtractionRule(mode) {
    return [
        '【世界剧情追踪与离场推进】本次模式为' + WORLD_MODES[mode] + '。在根 JSON 的 worldNotes 数组返回本段已发生的支线变化及有依据的离场推演，无变化返回 []，最多 12 项。',
        '格式 {"actor":"沿用人物账本键","thread":"稳定事项名","activity":"该事项此时的具体进展","location":"进展发生的地点，未知留空","time":"正文故事时间或相对时间","stage":"active","kind":"proposed","impact":"routine","visibility":"hidden","observable":"可以在后续剧情自然呈现的外部迹象，缺少感知渠道留空","evidence":"本段触发进展的逐字原文短句"}。',
        '先从本段找明确时间流逝、到期约定或因果触发，再推演人物如何推进已有目标。角色离开镜头后可以工作、旅行、休息、调查或处理自己的关系；只按故事经过的时间推进，现实等待和聊天轮数不能充当经过几天的依据。没有触发或动机时返回 []。',
        'actor 沿用世界人物基准中的人物键或其本名、别名。thread 沿用同一事项名，activity 写完整最新结果。stage 取 active 或 resolved。已经完成的事项不反复发生。',
        '正文明确发生的进展用 kind=observed，evidence 引用进展原文。补充创作的幕后发展用 kind=proposed，evidence 引用时间跳跃或因果触发原文。两者分别处理，推演内容只放 worldNotes。l0_summary、stateLedger、stateUpdate、placeNotes、relationNotes 和 factChanges 只记录正文已发生的事实。',
        'proposed 只为场外人物生成，人物返回当前场景须由正文成立。依据其性格、已知信息、资源和行程时长行动；未知秘密不能成为动机。不代替玩家决定行动、感情或立场。角色卡和世界设定优先。',
        'impact 取 routine 或 major。死亡、重伤、重大损失、阵营转变、关系决裂或确立、主线结局属于 major，无法判断时也标 major。日常模式只会自动采用 routine；全面模式自动采用全部；审阅模式全部等待玩家采用。',
        'visibility 取 hidden 或 observable。秘密动机、独处心理、没有传播渠道的行为用 hidden，observable 留空。observable 仅写玩家或在场角色能够通过具体渠道感知的迹象，不能泄露幕后动机。',
        '记录中的 decision 是该事项的最新状态：accepted 沿用其进展，pending 保持等待，rejected 不重复提出；pending 或 rejected 字段是对应的未采用提议。正文明确推翻旧推演时，以 observed 写出该事项的新结果。不要照抄旧进展充当新变化。',
    ].join('\n');
}

// Models name people as the story does; a unique ledger match keeps their notes attached to the right card.
function ledgerActorKey(characters, value) {
    if (Object.hasOwn(characters, value)) return value;
    const word = fold(value);
    const keys = Object.keys(characters).filter(key => characters[key] && typeof characters[key] === 'object');
    const named = keys.filter(key => fold(key) === word || fold(characterDisplayName(key, characters[key])) === word);
    const alias = named.length ? [] : keys.filter(key => (Array.isArray(characters[key].aliases) ? characters[key].aliases : [])
        .some(item => typeof item === 'string' && fold(item) === word));
    const matches = named.length ? named : alias;
    return matches.length === 1 ? matches[0] : null;
}

export function normalizeWorldNotes(value, { strict = false, sourceText, characters = {}, mode = 'off', fromModel = false } = {}) {
    const invalid = () => { if (strict) throw Error('世界剧情记录格式无效'); };
    if (!Array.isArray(value) || (fromModel && value.length > 12)) { invalid(); return []; }
    const result = [];
    for (const raw of value) {
        if (!raw || !text(raw.actor, 200) || !text(raw.thread, 100) || !text(raw.activity, 500)
            || !text(raw.location, 200, true) || !text(raw.time, 200, true) || !text(raw.evidence, 300)
            || !text(raw.observable, 500, true) || !['active', 'resolved'].includes(raw.stage)
            || !['observed', 'proposed'].includes(raw.kind) || !['routine', 'major'].includes(raw.impact)
            || !['hidden', 'observable'].includes(raw.visibility)
            || (raw.visibility === 'hidden' && raw.observable.trim())) { invalid(); continue; }
        if (sourceText !== undefined && !sourceText.includes(raw.evidence.trim())) continue;
        const actor = fromModel ? ledgerActorKey(characters, raw.actor) : raw.actor;
        if (fromModel && (!actor || (raw.kind === 'proposed' && characters[actor].present !== false))) continue;
        const decision = fromModel ? (raw.kind === 'observed' || mode === 'autonomous'
            || (mode === 'routine' && raw.impact === 'routine') ? 'accepted' : 'pending') : raw.decision;
        if (!decisionValues.includes(decision) || (!fromModel && !text(raw.id, 200))) { invalid(); continue; }
        result.push({ id: fromModel ? 'world_' + Date.now() + '_' + Math.random().toString(36).slice(2) : raw.id,
            actor: fromModel ? actor : raw.actor.trim(), thread: raw.thread.trim(), activity: raw.activity.trim(), location: raw.location.trim(),
            time: raw.time.trim(), stage: raw.stage, kind: raw.kind, impact: raw.impact, visibility: raw.visibility,
            observable: raw.observable.trim(), evidence: raw.evidence.trim(), decision });
    }
    return result;
}

export function normalizeWorldDecisions(value, { strict = false } = {}) {
    if (!Array.isArray(value)) {
        if (strict) throw Error('剧情采纳记录格式无效');
        return [];
    }
    return value.flatMap(raw => {
        if (raw && text(raw.id, 200) && ['accepted', 'rejected'].includes(raw.decision)
            && Number.isSafeInteger(raw.atMessageId) && raw.atMessageId >= 0) {
            return [{ id: raw.id, decision: raw.decision, atMessageId: raw.atMessageId }];
        }
        if (strict) throw Error('剧情采纳记录格式无效');
        return [];
    });
}

// Decisions share the L0 source boundary, so a rewind also rewinds approvals.
export function worldStoryRecords(archive = [], generationEnd = Infinity) {
    const records = new Map(), decisions = [];
    const sources = archive.filter(entry => entry?.level === 0 && Number.isInteger(entry.startMessageId)
        && entry.startMessageId >= 0 && Number.isInteger(entry.endMessageId) && entry.endMessageId >= entry.startMessageId
        && entry.endMessageId <= generationEnd).sort((a, b) => a.endMessageId - b.endMessageId);
    for (const entry of sources) {
        for (const note of entry.worldNotes || []) records.set(note.id, { note: { ...note },
            endMessageId: entry.endMessageId, roundRange: entry.roundRange, decisionEndMessageId: entry.endMessageId });
        for (const change of entry.worldDecisions || []) {
            if (change.atMessageId >= entry.endMessageId && change.atMessageId <= generationEnd) decisions.push(change);
        }
    }
    for (const change of decisions.sort((a, b) => a.atMessageId - b.atMessageId)) {
        const record = records.get(change.id);
        if (!record || record.note.kind === 'observed' || record.endMessageId > change.atMessageId) continue;
        record.note.decision = change.decision;
        record.decisionEndMessageId = change.atMessageId;
    }
    return [...records.values()];
}

export function currentWorldThreads(records) {
    const threads = new Map();
    for (const record of records) if (record.note.decision === 'accepted') threads.set(threadKey(record.note), record);
    return [...threads.values()];
}

// Proposals need identities and offstage whereabouts only; the whole ledger would dominate summary-only requests.
export function worldStoryBaseline(characters = {}) {
    const present = [], offstage = [];
    for (const [name, info] of Object.entries(characters || {})) {
        if (!name.trim() || !info || typeof info !== 'object') continue;
        const canonical = typeof info.canonicalName === 'string' ? info.canonicalName.trim() : '';
        const person = { name };
        if (canonical && canonical !== name) person.canonicalName = canonical;
        if (info.present !== false) { present.push(person); continue; }
        if (typeof info.location === 'string' && info.location.trim() && info.location.trim() !== '未知位置') person.location = info.location.trim();
        if (typeof info.statusAndAction === 'string' && info.statusAndAction.trim()) person.statusAndAction = info.statusAndAction.trim();
        if (Number.isInteger(info.lastSeenRound) && info.lastSeenRound > 0) person.lastSeenRound = info.lastSeenRound;
        offstage.push(person);
    }
    return present.length || offstage.length
        ? '\n【世界人物基准】\n' + JSON.stringify({ offstage, characters: present }) : '';
}

function hintThread(current, latest) {
    const { note } = current ?? latest;
    const entry = { actor: note.actor, thread: note.thread, activity: note.activity, stage: note.stage, decision: latest.note.decision };
    if (note.location) entry.location = note.location;
    if (note.time) entry.time = note.time;
    entry.visibility = note.visibility;
    if (note.visibility === 'observable' && note.observable) entry.observable = note.observable;
    if (current && latest !== current) entry[latest.note.decision] = latest.note.activity;
    return entry;
}

// The summarizer has no other memory of world threads: open and contested ones keep their content, settled ones only a name.
export function worldStoryHints(archive, startMessageId, limits = WORLD_PROMPT_LIMITS) {
    const records = worldStoryRecords(archive, startMessageId - 1);
    const current = new Map(currentWorldThreads(records).map(record => [threadKey(record.note), record]));
    const latest = new Map();
    for (const record of records) latest.set(threadKey(record.note), record);
    const fresh = record => Math.max(record.endMessageId, record.decisionEndMessageId);
    const threads = [...latest].map(([, last], order) => ({ last, now: current.get(threadKey(last.note)), order }))
        .sort((a, b) => fresh(b.last) - fresh(a.last) || b.order - a.order);
    const active = [], closed = [];
    for (const { last, now } of threads) {
        const settled = last.note.decision === 'accepted' && now?.note.stage === 'resolved';
        if (!settled && active.length < limits.activeHints) active.push(hintThread(now, last));
        else if (closed.length < limits.closedHints) {
            const note = (now ?? last).note;
            closed.push({ actor: note.actor, thread: note.thread, stage: note.stage, decision: last.note.decision });
        }
    }
    return active.length || closed.length
        ? '\n【此前世界剧情记录，遵守各项采纳状态】\n' + JSON.stringify({ active, closed }) : '';
}

// Keep prompt space bounded by a fixed cap, not elapsed chat rounds: story time can advance very slowly.
export function worldProgressForPrompt(records, { roundOfIndex = () => 0, limits = WORLD_PROMPT_LIMITS } = {}) {
    const current = new Set(currentWorldThreads(records).map(record => record.note.id));
    const fresh = record => Math.max(endRound(record.roundRange), roundOfIndex(record.decisionEndMessageId));
    const position = record => Math.max(record.endMessageId, record.decisionEndMessageId);
    return records.filter(record => {
        const { note } = record;
        return current.has(note.id) && note.decision === 'accepted'
            && note.visibility === 'observable' && Boolean(note.observable);
    })
        // Newest first; older outcomes remain eligible until the bounded prompt slots are needed.
        .sort((a, b) => fresh(b) - fresh(a))
        .slice(0, limits.injected)
        .sort((a, b) => position(a) - position(b));
}

export function worldDirectorPrompt(mode) {
    return [
        '【溯微剧情推进 · ' + WORLD_MODES[mode] + '】',
        '离场只表示人物离开当前镜头。随故事明确的时间流逝，让人物依照已有目标、资源和知情范围继续生活。旧快照是归档时的情况，重逢时承接较新的正文与已采用进展。',
        '下方已采用的幕后进展为后续创作连续性依据，通过具体可感知渠道自然呈现。每轮按当前场景需要取用，保持玩家行动权，秘密动机须有获知途径才可被其他人知道。',
        mode === 'review' ? '后台提出的新进展须经玩家采用。等待审阅期间延续已采用发展，当前镜头仍正常演绎。'
            : mode === 'routine' ? '离场日常事务可自动推进。重大转折交由玩家审阅，未采用的转折保持待定。'
                : '离场人物与势力可以依因果自主发展，包括重大事件。遵循既定世界规则、行程时间与角色能力，通过事件留下的可见影响推进剧情。',
    ].join('\n');
}
