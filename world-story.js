import { characterDisplayName, characterNameIndex, normalizeGrowth } from './character-memory.js';
import { growthSource, isPublicGrowth } from './growth-continuity.js';
import { isTodoActive, isTodoInvolved, isTodoKnown, normalizeTodoList } from './todo-memory.js';
import { matchScenePlace } from './place-memory.js';
import { publicEvidenceText } from './evidence-view.js';
import { compareStoryTime, parseStoryTime } from './story-clock.js';

export const WORLD_MODES = Object.freeze({ off: '关闭剧情推进', routine: '日常自动推进',
    autonomous: '全面自动推进', review: '先审阅再采用' });

// Caps on what one request may carry. The archive itself is never trimmed.
export const WORLD_PROMPT_LIMITS = Object.freeze({ activeHints: 16, closedHints: 48, injected: 12,
    publicOffstageChars: 2400, privateOffstageChars: 8000 });

export const resolveWorldMode = settings => Object.hasOwn(WORLD_MODES, settings?.worldMode) ? settings.worldMode : 'off';
const text = (value, max, empty = false) => typeof value === 'string' && (empty || Boolean(value.trim()))
    && value.length <= max && !/[<>\u0000-\u001f]/u.test(value);
const decisionValues = ['accepted', 'pending', 'rejected'];
const threadKey = note => JSON.stringify([note.actorType ?? 'character', note.actor, fold(note.thread)]);
const fold = value => value.trim().normalize('NFKC').toLowerCase();
const endRound = value => Math.max(0, ...String(value ?? '').split('-').map(Number).filter(Number.isFinite));

export function worldExtractionRule(mode, { narrativeMemory = false } = {}) {
    const actorRule = narrativeMemory
        ? 'actorType 取 character（actor 沿用人物账本键）或 faction（actor 是独立势力的已登记全名，本段 evidence 必须逐字包含该势力名及其行动或触发依据）。不得将陌生人物当作势力。'
        : 'actor 沿用世界人物基准中的人物键或其本名、别名。';
    return [
        '【世界剧情追踪与离场推进】本次模式为' + WORLD_MODES[mode] + '。worldNotes 数组返回本段已发生的支线变化及有依据的离场推演，无变化返回 []，最多 12 项。',
        '支线只记玩家不在现场且未参与的独立场外事件，observed 与 proposed 均适用。禁止记录玩家本人、与玩家同行互动、围绕玩家的任务或约定、为玩家做事、玩家在场的主线。人物须已离场，势力须独立行动；仅改成第三人称也不算支线。无法确认时返回 []。完成、失败或放弃时沿用原 thread 写一次 resolved，不再重复推进。',
        '格式 {"actor":"沿用人物账本键","thread":"稳定事项名","activity":"该事项此时的具体进展","location":"进展发生的地点，未知留空","time":"正文故事时间或相对时间","stage":"active","kind":"proposed","impact":"routine","visibility":"hidden","observable":"可以在后续剧情自然呈现的外部迹象，缺少感知渠道留空","evidence":"本段触发进展的逐字原文短句"}。',
        '本段可以完全没有世界变化，不能为了每轮都有进展而强行推进。先从本段找明确故事时间流逝、到期约定或具体因果触发，再判断是否足以推演人物推进已有目标；角色离开镜头后可以工作、旅行、休息、调查或处理自己的关系，但只能按故事经过的时间推进，现实等待和聊天轮数不能充当经过几天的依据。没有明确触发、动机或合理行动时间时返回 []。同一触发只处理一次；历史补档、重总结、重放状态、恢复存档和预览均不得生成 proposed。',
        actorRule + 'thread 沿用同一事项名，activity 写完整最新结果。stage 取 active 或 resolved。已经完成的事项不反复发生。',
        '可选 region 写 location 所属区域，沿用正文原名。同名地点不明时不猜。',
        'NPC 长期目标有变化时附 goal:{"target":"目标","motive":"动机","obstacle":"阻碍","resources":"可用资源","boundary":"底线","status":"active"}。每项限80字，未知省略。沿用原 thread，受阻 blocked、搁置 paused 均保持 active 事项，条件未变不自动恢复。失败 failed、达成 achieved、放弃 abandoned 用 stage=resolved，勿强求成功。',
        '连锁影响可附 effects，每项限120字。confirmed 已确认后果、ongoing 仍持续的影响仅限 observed，逐字摘自 evidence；ongoing 只记公开可感知的持续结果，不写秘密动机、心理或私密依据。原事件结束不代表影响结束。potential 仅为潜在走向，即使采用也未发生，不得混入 activity、observable、摘要、账本或其他事实。后续有新正文依据才可确认。',
        ...(narrativeMemory ? [
            '可选字段 {"occurredAt":"发生时间","knownAt":"获知时间","channel":"传播渠道","knownBy":["获知人"],"knownIn":["消息已传到的地区"]}。沿用正文明确的故事时间（如第3天、2026-05-01 09:00），不把计划当结果、回忆当新进展。获知不得早于发生。',
            '时间锚点尽量沿用账本的同一历法与精度；本段明确承接已有日期时，可据此写完整日期与时刻，不凭相对措辞编造日期。knownAt 已有明确时刻时保留时刻；当前时间不明、只知同一天而不知时刻、或历法无法对齐时，不能判定该消息已送达。',
            '当地可见的变化只写 location 和 observable。跨地传播或限定知情时，channel、knownBy 和 knownIn 只引用 evidence 中明示的渠道、实际收信人或传达地区，获知时间不明就省略。不凭空传播，不把提及、寄出视为送达。无可感知迹象用 hidden。',
        ] : []),
        '正文明确发生的进展用 kind=observed，evidence 引用进展原文。补充创作的幕后发展用 kind=proposed，evidence 引用本轮明确时间跳跃、到期约定或因果触发原文。observed 与 proposed 分开处理，推演内容只放 worldNotes。l0_summary、stateLedger、stateUpdate、placeNotes、relationNotes 和 factChanges 只记录正文已发生的事实。',
        (narrativeMemory ? 'proposed 只为场外人物或独立势力生成，' : 'proposed 只为场外人物生成，') + '人物返回当前场景须由正文成立。依据其性格、已知信息、资源和行程时长行动；未知秘密不能成为动机。不代替玩家决定行动、感情或立场。角色卡和世界设定优先。',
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

export function compareTime(left, right) {
    const order = compareStoryTime(left, right);
    return order === 'before' ? -1 : order === 'after' ? 1 : order === 'same' ? 0 : null;
}

const goalStatuses = { active: '进行中', blocked: '受阻', paused: '搁置', failed: '失败', achieved: '达成', abandoned: '放弃' };
const goalLabels = { target: '长期目标', motive: '动机', obstacle: '阻碍', resources: '可用资源', boundary: '底线' };
const effectLabels = { confirmed: '已确认后果', ongoing: '持续影响', potential: '潜在影响（尚未发生）' };

// For the player's archive and review only. The main prompt has its own visibility checks.
export function worldEvolutionDetails(note) {
    const details = [];
    if (note.goal) {
        details.push(`长期目标（${goalStatuses[note.goal.status]}）：${note.goal.target}`);
        for (const [key, label] of Object.entries(goalLabels)) {
            if (key !== 'target' && note.goal[key]) details.push(`${label}：${note.goal[key]}`);
        }
    }
    for (const [key, label] of Object.entries(effectLabels)) {
        if (note.effects?.[key]) details.push(`${label}：${note.effects[key]}`);
    }
    return details;
}

function shortFields(raw, labels, max) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const fields = {};
    for (const [key, value] of Object.entries(raw)) {
        if (!Object.hasOwn(labels, key) || !text(value, max, true)) return null;
        fields[key] = value.trim();
    }
    return fields;
}

function publicOngoing(note) {
    return note.kind === 'observed' && note.visibility === 'observable' && Boolean(note.observable?.trim())
        && text(note.effects?.ongoing, 120) && growthSource(note.evidence).visible(note.effects.ongoing);
}

function evolutionFields(raw) {
    const fields = {};
    if (raw.goal !== undefined) {
        const goal = shortFields(raw.goal, { ...goalLabels, status: true }, 80);
        if (!goal?.target || !Object.hasOwn(goalStatuses, goal.status) || raw.actorType === 'faction') return null;
        if (['failed', 'achieved', 'abandoned'].includes(goal.status) !== (raw.stage === 'resolved')) return null;
        fields.goal = goal;
    }
    if (raw.effects !== undefined) {
        const effects = shortFields(raw.effects, effectLabels, 120);
        if (!effects || !Object.values(effects).some(Boolean)) return null;
        if (effects.ongoing && !publicOngoing({ ...raw, effects })) return null;
        for (const consequence of [effects.confirmed, effects.ongoing]) {
            if (!consequence) continue;
            if (raw.kind !== 'observed' || !raw.evidence.includes(consequence)) return null;
            // Quoting only the outcome from “可能停航” would erase its uncertainty.
            const throughQuote = raw.evidence.slice(0, raw.evidence.indexOf(consequence) + consequence.length);
            const clause = throughQuote.split(/[，。！？；,;!?]/u).at(-1);
            if (/(?:可能|或许|也许|假如|如果|预计|计划|恐怕|据说|传闻|尚未|将会|有望)/u.test(clause)) return null;
        }
        // A copied possibility must not reach the main prompt through a second, factual field.
        if (effects.potential && [raw.activity, raw.observable, effects.confirmed, effects.ongoing]
            .some(value => value && fold(value).includes(fold(effects.potential)))) return null;
        fields.effects = effects;
    }
    return fields;
}

const occurrence = note => note.occurredAt || note.time;
const audienceFields = ['knownBy', 'knownIn'];
function continuityFields(raw) {
    const fields = {};
    if (raw.actorType !== undefined) {
        if (!['character', 'faction'].includes(raw.actorType)) return null;
        fields.actorType = raw.actorType;
    }
    for (const key of ['region', 'occurredAt', 'knownAt', 'channel']) {
        if (raw[key] === undefined) continue;
        if (!text(raw[key], 200, true)) return null;
        fields[key] = raw[key].trim();
    }
    for (const key of audienceFields) {
        if (raw[key] === undefined) continue;
        if (!Array.isArray(raw[key]) || raw[key].length > 16 || !raw[key].every(item => text(item, 200))) return null;
        fields[key] = [...new Set(raw[key].map(item => item.trim()))];
    }
    return fields;
}

// Only names used by the player at or before the source are known to a historical read.
export function playerNamesThrough(chat, primaryName, end = Infinity) {
    const names = new Set();
    const add = name => { if (typeof name === 'string' && name.trim()) names.add(name.trim()); };
    add(primaryName);
    for (let i = 0; i <= end && i < (chat?.length || 0); i++) {
        if (chat[i]?.is_user) add(chat[i].name);
    }
    return [...names];
}

// Resolve the player's ledger key and aliases once for a batch. A proposal's trigger
// can be a time skip in the main scene, so inspect the proposed action separately.
export function worldPlayerNames(characters = {}, names = []) {
    const values = new Set(['玩家', '{{user}}', ...[names].flat().filter(name => typeof name === 'string' && name.trim())]);
    for (const name of [...values]) {
        const key = ledgerActorKey(characters, name);
        if (!key) continue;
        const info = characters[key];
        for (const alias of [key, info?.canonicalName, ...(info?.aliases || [])]) {
            if (typeof alias === 'string' && alias.trim() && ledgerActorKey(characters, alias) === key) values.add(alias);
        }
    }
    return [...new Set([...values].map(fold))];
}

// First-person narration can omit the player's name. Do not treat 自我 or 忘我
// as a participant, or a time jump in a proposal's evidence as its action.
const playerReference = /玩家|\{\{user\}\}|(?<![自忘])你(?!们好)|(?<![自忘故敌])我[们的]|(?<!\p{Script=Han})我(?![方军国校])|(?:与|跟|为|给|向|等|陪|和|替|对|帮|帮助|找|叫|邀|见|救|把|将|带|送|护|接|拉|随|让|派|请|通知|委托|看望|照顾)(?:着|了|上|到|住)?我/u;

export function involvesPlayer(note, names) {
    const parts = [note.actor, note.thread, note.activity, note.observable, note.location,
        ...Object.values(note.goal || {}), ...Object.values(note.effects || {}),
        ...(Array.isArray(note.knownBy) ? note.knownBy : []), note.kind === 'observed' && note.evidence];
    return parts.some(value => {
        if (typeof value !== 'string') return false;
        const text = fold(value);
        return playerReference.test(text)
            || names.some(name => {
                if (/^[a-z0-9_]+$/.test(name)) return text.split(/[^a-z0-9_]+/).includes(name);
                if (text.includes(name) && name.length > 1) return true;
                if (name.length !== 1 || !text.includes(name)) return false;
                const escaped = name.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&');
                return new RegExp(`(?:^|[，。！？；：、\\s])${escaped}(?:[，。！？；：、\\s]|$)|(?:带|陪|替|给|为|找|救|护|接|送|帮|帮助|邀|通知|委托)${escaped}(?:去|来|回|到|上|下|着|了|做|办|看|找|送|救|护|接)?`, 'u').test(text);
            });
    });
}

// Historical notes may predate offstage-only extraction. Never mutate their saved
// source or let a hidden duplicate turn an ambiguous decision into an approval.
export function filterWorldArchive(archive, characters, names) {
    const players = worldPlayerNames(characters, names);
    const hidden = new Set();
    const view = archive.map(entry => {
        if (!entry?.worldNotes?.length) return entry;
        const worldNotes = entry.worldNotes.filter(note => {
            if (!involvesPlayer(note, players)) return true;
            hidden.add(note.id);
            return false;
        });
        return worldNotes.length === entry.worldNotes.length ? entry : { ...entry, worldNotes };
    });
    if (!hidden.size) return archive;
    return view.map(entry => {
        const blocked = entry?.worldNotes?.filter(note => hidden.has(note.id)).map(note => note.id);
        const decisions = entry?.worldDecisions?.filter(change => !hidden.has(change.id));
        if (!blocked?.length && decisions?.length === entry?.worldDecisions?.length) return entry;
        return { ...entry, ...(blocked?.length ? { blockedWorldIds: blocked } : {}),
            ...(decisions ? { worldDecisions: decisions } : {}) };
    });
}

export function normalizeWorldNotes(value, { strict = false, sourceText, characters = {}, factions = [], storyTime,
    mode = 'off', fromModel = false, userName, onSkip } = {}) {
    const invalid = () => { if (strict) throw Error('世界剧情记录格式无效'); };
    if (!Array.isArray(value) || (fromModel && value.length > 12)) { invalid(); return []; }
    const evidenceSource = sourceText === undefined ? undefined : publicEvidenceText(sourceText);
    const result = [];
    const playerNames = fromModel ? worldPlayerNames(characters, userName) : [];
    for (const raw of value) {
        if (!raw || !text(raw.actor, 200) || !text(raw.thread, 100) || !text(raw.activity, 500)
            || !text(raw.location, 200, true) || !text(raw.time ?? raw.occurredAt, 200, true) || !text(raw.evidence, 300)
            || !text(raw.observable, 500, true) || !['active', 'resolved'].includes(raw.stage)
            || !['observed', 'proposed'].includes(raw.kind) || !['routine', 'major'].includes(raw.impact)
            || !['hidden', 'observable'].includes(raw.visibility)
            || (raw.visibility === 'hidden' && raw.observable.trim())) { invalid(); continue; }
        const fields = continuityFields(raw), evolution = evolutionFields(raw);
        const evidence = raw.evidence.trim();
        const occurrenceTime = fields?.occurredAt || raw.time;
        if (!fields || !evolution) { invalid(); continue; }
        if (fields.knownAt && occurrenceTime) {
            const knownOrder = compareStoryTime(fields.knownAt, occurrenceTime);
            if (knownOrder === 'before' || knownOrder === 'incomparable') { invalid(); continue; }
        }
        if (evidenceSource !== undefined && !evidenceSource.includes(evidence)) continue;
        if (fromModel && raw.kind === 'proposed' && !usableTrigger(evidence, evidenceSource)) continue;
        if (fromModel && raw.kind === 'observed' && raw.visibility === 'observable'
            && evidenceSource !== undefined && !evidenceSource.includes(raw.observable.trim())) continue;
        let actor = raw.actor.trim();
        if (fromModel) {
            if (involvesPlayer(raw, playerNames)) { onSkip?.(); continue; }
            if (occurrenceTime && storyTime && compareStoryTime(occurrenceTime, storyTime) === 'after') continue;
            if (fields.actorType === 'faction') {
                if (!Array.isArray(factions) || !factions.some(name => typeof name === 'string' && name.trim() === actor)
                    || typeof evidenceSource !== 'string' || !evidence.includes(actor) || evidence === actor) continue;
            } else {
                actor = ledgerActorKey(characters, raw.actor);
                if (!actor) continue;
                if (characters[actor]?.present === true || (raw.kind === 'proposed' && characters[actor]?.present !== false)) { onSkip?.(); continue; }
            }
            // Never silently drop a restriction and turn a private delivery into local news.
            const audience = [...(fields.knownBy ?? []), ...(fields.knownIn ?? [])];
            if ((fields.channel || audience.length) && (!usable(fields.channel) || typeof evidenceSource !== 'string'
                || ![fields.channel, ...audience].every(term => usable(term) && evidenceSource.includes(term)))) continue;
            if (fields.knownBy) fields.knownBy = [...new Set(fields.knownBy.map(name => ledgerActorKey(characters, name) ?? name))];
        }
        const decision = fromModel ? (raw.kind === 'observed' || mode === 'autonomous'
            || (mode === 'routine' && raw.impact === 'routine') ? 'accepted' : 'pending') : raw.decision;
        if (!decisionValues.includes(decision) || (!fromModel && !text(raw.id, 200))) { invalid(); continue; }
        result.push({ id: fromModel ? 'world_' + Date.now() + '_' + Math.random().toString(36).slice(2) : raw.id,
            actor, thread: raw.thread.trim(), activity: raw.activity.trim(), location: raw.location.trim(),
            time: (raw.time ?? fields.occurredAt).trim(), stage: raw.stage, kind: raw.kind, impact: raw.impact, visibility: raw.visibility,
            observable: raw.observable.trim(), evidence, decision, ...fields, ...evolution });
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
    const records = [], recordsById = new Map(), decisions = [];
    const sources = archive.filter(entry => entry?.level === 0 && Number.isInteger(entry.startMessageId)
        && entry.startMessageId >= 0 && Number.isInteger(entry.endMessageId) && entry.endMessageId >= entry.startMessageId
        && entry.endMessageId <= generationEnd).sort((a, b) => a.endMessageId - b.endMessageId);
    for (const entry of sources) {
        for (const note of entry.worldNotes || []) {
            const record = { note: { ...note }, sourceId: entry.id, endMessageId: entry.endMessageId,
                roundRange: entry.roundRange, decisionEndMessageId: entry.endMessageId };
            if (entry.blockedWorldIds?.includes(note.id)) record.ambiguousId = true;
            records.push(record);
            if (!recordsById.has(note.id)) recordsById.set(note.id, []);
            recordsById.get(note.id).push(record);
        }
        for (const change of entry.worldDecisions || []) {
            if (change.atMessageId >= entry.endMessageId && change.atMessageId <= generationEnd) decisions.push(change);
        }
    }
    for (const matches of recordsById.values()) {
        if (matches.length > 1) for (const record of matches) record.ambiguousId = true;
    }
    for (const change of decisions.sort((a, b) => a.atMessageId - b.atMessageId)) {
        const matches = recordsById.get(change.id);
        // Approval IDs are stable selectors, not hints. Duplicate source IDs cannot
        // safely identify which record the player reviewed, so preserve both unchanged.
        if (!matches || matches[0].ambiguousId) continue;
        const record = matches[0];
        if (record.note.kind === 'observed' || record.endMessageId > change.atMessageId) continue;
        record.note.decision = change.decision;
        record.decisionEndMessageId = change.atMessageId;
    }
    return records;
}

export function currentWorldThreads(records, { includeRecords = false } = {}) {
    const threads = new Map();
    for (const record of records) {
        const { note } = record;
        if (note.decision !== 'accepted') continue;
        const key = threadKey(note), previous = threads.get(key);
        if (previous) {
            // A late approval, flashback or speculative replay cannot roll the thread back.
            if (record.endMessageId < previous.endMessageId || compareStoryTime(occurrence(note), occurrence(previous.note)) === 'before') continue;
            if (previous.note.stage === 'resolved' && note.stage === 'active' && note.kind === 'proposed'
                && (note.visibility !== 'hidden' || previous.note.goal || note.goal)) continue;
            // A change to the same goal can update just the obstacle or status. Never
            // inherit the previous delivery, observable text or speculative effects.
            const prior = previous.note.goal;
            if (prior && previous.note.stage === 'active' && (note.goal
                ? fold(prior.target) === fold(note.goal.target) : note.stage === 'active')) {
                threads.set(key, { ...record, note: { ...note, goal: { ...prior, ...note.goal } },
                    ...(includeRecords ? { sourceNote: note } : {}) });
                continue;
            }
        }
        threads.set(key, record);
    }
    return [...threads.values()];
}

// The proposal baseline carries bounded motivations, never entire cards or growth timelines.
export function worldStoryBaseline(characters = {}, factions = [], {
    todosAndPromises = [], records = [], includePersonality = false, storyTime,
    viewer = '', publicOnly = false, includePresent = true,
} = {}) {
    const present = [], offstage = [];
    const viewerKey = viewer ? characterNameIndex(characters).get(fold(viewer)) : '';
    const dated = todo => compareStoryTime(todo?.due, storyTime) !== 'incomparable';
    const deadlineOrder = (a, b) => Number(dated(b)) - Number(dated(a)) || (compareTime(a?.due, b?.due) ?? 0);
    const todos = normalizeTodoList(todosAndPromises).filter(todo => isTodoActive(todo)
        && (!publicOnly || (viewerKey && isTodoKnown(todo, viewerKey))))
        .sort(deadlineOrder);
    // Observable effects do not authorize the underlying goal, motive or
    // constraints, including those inherited from a previously hidden record.
    const goals = new Map();
    for (const { note } of publicOnly ? [] : currentWorldThreads(records)) {
        const order = compareStoryTime(occurrence(note), storyTime);
        if (note.actorType === 'faction' || note.stage !== 'active' || !note.goal
            || (order !== 'before' && order !== 'same')) continue;
        const key = ledgerActorKey(characters, note.actor);
        if (key) goals.set(key, [...(goals.get(key) || []).slice(-1), { thread: note.thread, ...note.goal }]);
    }
    for (const [name, info] of Object.entries(characters || {})) {
        if (!name.trim() || !info || typeof info !== 'object') continue;
        const canonical = typeof info.canonicalName === 'string' ? info.canonicalName.trim() : '';
        const person = { name };
        if (canonical && canonical !== name) person.canonicalName = canonical;
        if (info.present !== false) {
            if (includePresent) present.push(person);
            continue;
        }
        const allowed = value => typeof value === 'string' && value.trim()
            && (!publicOnly || !/私密|私下|秘密|暗自|暗中|心想|心中|隐瞒|不知情|未公开|偷偷|瞒着|[<>]/.test(value));
        if (allowed(info.location) && info.location.trim() !== '未知位置') person.location = info.location.trim();
        if (allowed(info.statusAndAction)) person.statusAndAction = info.statusAndAction.trim();
        if (person.statusAndAction && Number.isSafeInteger(info.actionRound) && info.actionRound > 0) person.actionRound = info.actionRound;
        if (Number.isInteger(info.lastSeenRound) && info.lastSeenRound > 0) person.lastSeenRound = info.lastSeenRound;
        if (goals.has(name)) person.goals = goals.get(name);
        const ownTodos = todos.filter(todo => isTodoInvolved(todo, name)).slice(0, 3).map(todo => ({
            text: todo.text.slice(0, 120), ...(usable(todo.due) ? { due: todo.due.slice(0, 80) } : {}),
        }));
        if (ownTodos.length) person.todos = ownTodos;
        if (includePersonality) {
            const personality = normalizeGrowth(info.growth).filter(entry => !entry.target
                && ['personality', 'values', 'cognition'].includes(entry.dimension)
                && isPublicGrowth(entry, entry.key)).slice(0, 3)
                .map(entry => ({ dimension: entry.dimension, state: entry.state.slice(0, 120) }));
            if (personality.length) person.personality = personality;
        }
        if (!publicOnly || person.todos || person.statusAndAction) offstage.push(person);
    }
    const factionList = Array.isArray(factions)
        ? [...new Set(factions.filter(name => typeof name === 'string' && name.trim()).map(name => name.trim()))]
        : [];
    if (!present.length && !offstage.length && !factionList.length) return '';
    const priority = person => (person.todos?.some(todo => todo.due) ? 4 : 0)
        + (person.goals || person.todos ? 2 : 0) + (person.statusAndAction ? 1 : 0);
    const payload = { offstage: [], characters: present };
    let remaining = publicOnly ? WORLD_PROMPT_LIMITS.publicOffstageChars : WORLD_PROMPT_LIMITS.privateOffstageChars;
    // A near deadline at the end of a large roster must also outrank distant
    // deadlines owned by other characters. Never truncate a person's JSON.
    for (const person of offstage.sort((a, b) => deadlineOrder(a.todos?.[0], b.todos?.[0]) || priority(b) - priority(a))) {
        const size = JSON.stringify(person).length + 1;
        if (size > remaining) continue;
        payload.offstage.push(person);
        remaining -= size;
    }
    if (factionList.length) payload.factions = factionList;
    return '\n【世界人物基准】\n' + JSON.stringify(payload);
}

function hintThread(current, latest) {
    const { note } = current ?? latest;
    const entry = { actor: note.actor, thread: note.thread, activity: note.activity, stage: note.stage, decision: latest.note.decision };
    if (note.location) entry.location = note.location;
    if (note.time) entry.time = note.time;
    entry.visibility = note.visibility;
    if (note.visibility === 'observable' && note.observable) entry.observable = note.observable;
    Object.assign(entry, continuityFields(note));
    // Unadopted metadata and even adopted possibilities never become a factual baseline.
    if (current?.note.goal) entry.goal = current.note.goal;
    const { confirmed } = current?.note.effects ?? {};
    const ongoing = current && publicOngoing(current.note) ? current.note.effects.ongoing : undefined;
    if (confirmed || ongoing) entry.effects = { confirmed, ongoing };
    if (current && latest !== current && latest.note.decision !== 'accepted') entry[latest.note.decision] = latest.note.activity;
    return entry;
}

// Reject clear non-events, including an elapsed-time fragment quoted out of a
// hypothetical sentence. A concrete cause need not mention a duration.
function usableTrigger(evidence, source = evidence) {
    const body = fold(evidence).replace(/[\s\p{P}]/gu, '');
    if (!body || /^(?:请)?(?:继续(?:剧情|故事|吧)?|然后呢|接下来呢|暂停|无变化|没有变化|时间(?:没有|并未|未)(?:变化|流逝|推进|过去))$/.test(body)) return false;
    const prose = source.replace(/“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"[^"\n]*"/gu, ' ');
    for (let at = prose.indexOf(evidence); at !== -1; at = prose.indexOf(evidence, at + evidence.length)) {
        const before = prose.slice(Math.max(0, at - 60), at).split(/[。！？!?\n；;]/u).at(-1);
        const after = prose.slice(at + evidence.length, at + evidence.length + 30).split(/[。！!\n；;]/u)[0];
        if (!/如果|假如|要是|假设|回忆|想起|梦见|现实(?:中|时间)|聊天轮数|(?:计划|打算|准备)(?:在|等|过|于)|并没有|尚未过去/.test(before + evidence)
            && !/[?？]|的话/.test(evidence + (/[\n。！!]$/.test(evidence) ? '' : after))) return true;
    }
    return false;
}

// World hints review long jumps; short-lived bodily reactions also need an overnight boundary.
export function hasTimeJump(dialogue, storyTime, { includeNextDay = false } = {}) {
    if (typeof dialogue !== 'string' || !dialogue.trim()) return false;
    const baseline = parseStoryTime(storyTime);
    const prose = dialogue.normalize('NFKC').replace(/<(private|think|thinking|reasoning)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)|“[^”]*”|「[^」]*」|"[^"\n]*"/gi, '');
    for (const part of prose.split(/[。！？!?\n:，,；;]+/u)) {
        const line = part.trim().replace(/^(?:转眼间?|一晃|不知不觉|时间|时光|又|已是|到了|来到|如今|现在是|已|剧情时间)\s*/u, '');
        if (includeNextDay && /^(?:次日|翌日|翌晨|隔天|隔日|一夜过后|第二天|第二日)(?!再|才|将|要|会|计划|打算|准备|见|去复查)/u.test(line)) return true;
        const elapsed = line.match(/^(跳过(?:了)?|快进(?:到|了)?|略过|过去了?|过了|经过了?)?\s*([0-9]{1,7}|[一二三四五六七八九十百千万两半数几多]+)\s*(天|日|周|星期|个月|月|年)(之后|以后|后|过去了?|已过)?/u);
        const tooShort = includeNextDay ? /^(?:0+|半)$/u : /^(?:0*[012]|一|二|两|半)$/u;
        if (elapsed && (elapsed[1] || elapsed[4]) && !/^(?:再|将|计划|打算|准备|预计|或许|可能|才能|就会|会|是否|吗|能否|怎样|如何)/u.test(line.slice(elapsed[0].length))
            && (!['天', '日'].includes(elapsed[3]) || !tooShort.test(elapsed[2]))) return true;
        if (!baseline) continue;
        const anchor = line.match(/^(?:第\s*[0-9一二三四五六七八九十两]+\s*[天日]|\d{4}年\d{1,2}月\d{1,2}日|\d{4}[-/]\d{1,2}[-/]\d{1,2})(?!\d|前|后|再|将|计划|之前|之后)/u);
        const now = parseStoryTime(anchor?.[0]);
        if (now?.calendar === baseline.calendar && now.day - baseline.day >= (includeNextDay ? 1 : 3)) return true;
    }
    return false;
}

const jumpReview = '\n【剧情时间长跳复查】先核实本段确有时间流逝，排除计划、回忆与假设。复查人物行程、伤势与年龄阶段、目标阻碍及资源，世界地点、势力与持续影响，未结支线、到期约定与消息传播。时间经过不等于成功、恢复、送达或知情。只记有依据的变化，推演仍按原模式审阅。';

// The summarizer has no other memory of world threads: open and contested ones keep their content, settled ones only a name.
export function worldStoryHints(archive, startMessageId, limits = WORLD_PROMPT_LIMITS) {
    const jump = hasTimeJump(limits.dialogue, limits.storyTime);
    const activeLimit = Math.min(limits.activeHints ?? WORLD_PROMPT_LIMITS.activeHints, WORLD_PROMPT_LIMITS.activeHints);
    const closedLimit = Math.min(limits.closedHints ?? WORLD_PROMPT_LIMITS.closedHints, WORLD_PROMPT_LIMITS.closedHints);
    const records = limits.records ?? worldStoryRecords(archive, startMessageId - 1);
    const current = new Map(currentWorldThreads(records).map(record => [threadKey(record.note), record]));
    const latest = new Map();
    for (const record of records) latest.set(threadKey(record.note), record);
    const fresh = record => Math.max(record.endMessageId, record.decisionEndMessageId);
    const review = record => jump && (record?.note.effects?.ongoing || (record?.note.goal && record.note.stage === 'active')) ? 1 : 0;
    const threads = [...latest].map(([key, last], order) => ({ last, now: current.get(key), order }))
        .sort((a, b) => review(b.now) - review(a.now) || fresh(b.last) - fresh(a.last) || b.order - a.order);
    const active = [], closed = [];
    for (const { last, now } of threads) {
        const settled = last.note.decision === 'accepted' && now?.note.stage === 'resolved' && !now.note.effects?.ongoing;
        if (!settled && active.length < activeLimit) active.push(hintThread(now, last));
        else if (closed.length < closedLimit) {
            const note = (now ?? last).note;
            closed.push({ actor: note.actor, ...(note.actorType ? { actorType: note.actorType } : {}),
                thread: note.thread, stage: note.stage, decision: last.note.decision,
                ...(now?.note.goal ? { goalStatus: now.note.goal.status } : {}) });
        }
    }
    const hints = active.length || closed.length
        ? '\n【此前世界剧情记录，遵守各项采纳状态】\n' + JSON.stringify({ active, closed }) : '';
    return (jump ? jumpReview : '') + hints;
}

const usable = value => typeof value === 'string' && value.trim() && !/^(?:未知.*|不详|不明|无|待定|unknown|n\/a|[?？]+)$/iu.test(value.trim());
const terms = names => (Array.isArray(names) ? names : []).filter(usable).map(fold);

function sceneContext(scene, primaryName, current) {
    const people = new Set(terms(scene?.people)), places = terms(scene?.places);
    // buildSceneContext also includes people mentioned in passing. When its reasons
    // are available, reserve private deliveries for actual participants.
    const present = new Set(terms(scene?.present ?? scene?.people?.filter(name =>
        /^(?:账本在场|重逢)/u.test(scene.reasons?.[name]))));
    const query = fold(scene?.query ?? '');
    const viewer = usable(primaryName) ? fold(primaryName) : '';
    // Without a location in the ledger, a named destination in the query can still
    // anchor a revisit. Don't allow unmentioned places to fall back independently.
    const located = places.length > 0 || Boolean(query && current.some(({ note }) => note.visibility === 'observable'
        && usable(note.location) && query.includes(fold(note.location))));
    return { people, present, places, query, viewer, located, placeContext: scene?.placeContext,
        inferredScene: Array.isArray(scene?.currentPlaces) };
}

// A mention can rank a relevant thread, but cannot turn someone into a recipient.
function scenePriority(note, context, storyTime) {
    const { people, present, places, query, viewer } = context;
    const at = occurrence(note);
    if (note.visibility !== 'observable' || !note.observable?.trim()) return null;
    if (at) {
        const eventOrder = compareStoryTime(at, storyTime);
        if (eventOrder !== 'before' && eventOrder !== 'same') return null;
    }
    if (note.knownAt) {
        const deliveryOrder = compareStoryTime(note.knownAt, storyTime);
        const occurrenceOrder = compareStoryTime(note.knownAt, at);
        if ((deliveryOrder !== 'before' && deliveryOrder !== 'same')
            || (occurrenceOrder !== 'same' && occurrenceOrder !== 'after')) return null;
    }

    const scoped = note.knownBy?.length || note.knownIn?.length;
    const recipient = terms(note.knownBy).some(name => present.has(name) || viewer === name);
    const delivered = terms(note.knownIn).some(region => (context.placeContext
        ? matchScenePlace(context.placeContext, region) : null) ?? places.includes(region));
    if (scoped && (!usable(note.channel) || !(recipient || delivered))) return null;
    const location = usable(note.location) ? fold(note.location) : '';
    const ongoing = publicOngoing(note);
    const match = context.placeContext && location ? matchScenePlace(context.placeContext, location, note.region,
        { includeAncestors: ongoing }) : null;
    const region = ongoing && usable(note.region) ? fold(note.region) : '';
    const regional = match !== false && region && ((context.placeContext
        ? matchScenePlace(context.placeContext, region) : null) ?? places.includes(region));
    const local = (match ?? (location && (places.length ? places.includes(location)
        : !context.inferredScene && query.includes(location)))) || regional;
    const actor = fold(note.actor);
    const person = note.actorType !== 'faction' && people.has(actor);
    const topic = query.includes(fold(note.thread)) || query.includes(actor);
    const relevance = (person ? 4 : 0) + (topic ? 3 : 0);
    // Old saves carry only observable prose. With no scene anchor, preserve
    // freshness ordering, giving an explicit actor or thread match first pick.
    if (match === null && !context.located && !scoped && !note.channel && !note.knownAt && !note.occurredAt && !note.actorType) return relevance;
    // Never fill spare slots with distant developments. An actor's presence alone
    // does not transport a visible effect from another location into this scene.
    if (!scoped && !local && (location || !present.has(actor) || !person)) return null;
    return (local ? 8 : 0) + (recipient || delivered ? 6 : 0) + relevance + (note.stage === 'active' ? 1 : 0);
}

// Resolve each thread before checking reachability: a hidden or undelivered update
// suppresses its obsolete public predecessor, even on returning to the old place.
export function worldProgressForPrompt(records, { roundOfIndex = () => 0, limits = WORLD_PROMPT_LIMITS,
    scene, storyTime, primaryName } = {}) {
    const current = currentWorldThreads(records);
    const context = sceneContext(scene, primaryName, current);
    const position = record => Math.max(record.endMessageId, record.decisionEndMessageId ?? record.endMessageId);
    const candidates = [];
    for (const record of current) {
        const priority = scenePriority(record.note, context, storyTime);
        if (priority === null) continue;
        const fresh = Math.max(endRound(record.roundRange), roundOfIndex(position(record)));
        candidates.push({ record, priority, fresh });
    }
    const cap = Math.max(0, Math.min(WORLD_PROMPT_LIMITS.injected, limits.injected ?? WORLD_PROMPT_LIMITS.injected));
    return candidates.sort((a, b) => b.priority - a.priority || b.fresh - a.fresh || position(b.record) - position(a.record))
        .slice(0, cap).map(({ record }) => {
            if (!record.note.goal && !record.note.effects) return record;
            const { goal, effects, ...note } = record.note;
            if (effects?.ongoing && publicOngoing(record.note)) {
                return { ...record, note: { ...note, effects: { ongoing: effects.ongoing } } };
            }
            return { ...record, note };
        })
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
