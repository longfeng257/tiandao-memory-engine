import { characterDisplayName } from './character-memory.js';
import { matchScenePlace } from './place-memory.js';

export const WORLD_MODES = Object.freeze({ off: '关闭剧情推进', routine: '日常自动推进',
    autonomous: '全面自动推进', review: '先审阅再采用' });

// Caps on what one request may carry. The archive itself is never trimmed.
export const WORLD_PROMPT_LIMITS = Object.freeze({ activeHints: 16, closedHints: 48, injected: 12 });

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
        '【世界剧情追踪与离场推进】本次模式为' + WORLD_MODES[mode] + '。在根 JSON 的 worldNotes 数组返回本段已发生的支线变化及有依据的离场推演，无变化返回 []，最多 12 项。',
        '格式 {"actor":"沿用人物账本键","thread":"稳定事项名","activity":"该事项此时的具体进展","location":"进展发生的地点，未知留空","time":"正文故事时间或相对时间","stage":"active","kind":"proposed","impact":"routine","visibility":"hidden","observable":"可以在后续剧情自然呈现的外部迹象，缺少感知渠道留空","evidence":"本段触发进展的逐字原文短句"}。',
        '先从本段找明确时间流逝、到期约定或因果触发，再推演人物如何推进已有目标。角色离开镜头后可以工作、旅行、休息、调查或处理自己的关系；只按故事经过的时间推进，现实等待和聊天轮数不能充当经过几天的依据。没有触发或动机时返回 []。',
        actorRule + 'thread 沿用同一事项名，activity 写完整最新结果。stage 取 active 或 resolved。已经完成的事项不反复发生。',
        '可选 region 写 location 所属区域，沿用正文原名。同名地点不明时不猜。',
        'NPC 长期目标有变化时附 goal:{"target":"目标","motive":"动机","obstacle":"阻碍","resources":"可用资源","boundary":"底线","status":"active"}。每项限80字，未知省略。沿用原 thread，受阻 blocked、搁置 paused 均保持 active 事项，条件未变不自动恢复。失败 failed、达成 achieved、放弃 abandoned 用 stage=resolved，勿强求成功。',
        '连锁影响可附 effects，每项限120字。confirmed 已确认后果、ongoing 仍持续的影响仅限 observed，逐字摘自 evidence。原事件结束不代表影响结束。potential 仅为潜在走向，即使采用也未发生，不得混入 activity、observable、摘要、账本或其他事实。后续有新正文依据才可确认。',
        ...(narrativeMemory ? [
            '可选字段 {"occurredAt":"发生时间","knownAt":"获知时间","channel":"传播渠道","knownBy":["获知人"],"knownIn":["消息已传到的地区"]}。沿用正文明确的故事时间（如第3天、2026-05-01 09:00），不把计划当结果、回忆当新进展。获知不得早于发生。',
            '当地可见的变化只写 location 和 observable。跨地传播或限定知情时，channel、knownBy 和 knownIn 只引用 evidence 中明示的渠道、实际收信人或传达地区，获知时间不明就省略。不凭空传播，不把提及、寄出视为送达。无可感知迹象用 hidden。',
        ] : []),
        '正文明确发生的进展用 kind=observed，evidence 引用进展原文。补充创作的幕后发展用 kind=proposed，evidence 引用时间跳跃或因果触发原文。两者分别处理，推演内容只放 worldNotes。l0_summary、stateLedger、stateUpdate、placeNotes、relationNotes 和 factChanges 只记录正文已发生的事实。',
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

// Compare only explicit anchors on the same clock. Relative phrases, elapsed rounds
// and real time must never establish that a message has arrived.
function storyStamp(value) {
    if (!value || typeof value !== 'string') return null;
    const stamp = fold(value);
    const clock = stamp.match(/(?:\s+|t|(?<=[日天]))([01]?\d|2[0-3]):([0-5]\d)$/u);
    const date = clock ? stamp.slice(0, clock.index).trim() : stamp;
    const minute = clock ? Number(clock[1]) * 60 + Number(clock[2]) : null;
    const ordinal = date.match(/^第\s*(\d{1,7}|[一二三四五六七八九两]?十[一二三四五六七八九]?|[一二三四五六七八九两])\s*[天日]$/u);
    if (ordinal) {
        const digits = ordinal[1].replace(/两/g, '二').replace(/[一二三四五六七八九]/g, d => '一二三四五六七八九'.indexOf(d) + 1);
        const [tens, units] = digits.split('十');
        const day = units === undefined ? Number(tens) : Number(tens || 1) * 10 + Number(units);
        return { type: 'ordinal', day, minute };
    }
    const calendar = date.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/u) ?? date.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/u);
    if (!calendar) return null;
    const [, year, month, day] = calendar.map(Number);
    if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
    return { type: 'date', day: Date.UTC(year, month - 1, day) / 86400000, minute };
}

export function compareTime(left, right) {
    const a = storyStamp(left), b = storyStamp(right);
    if (!a || !b || a.type !== b.type) return null;
    if (a.day !== b.day) return a.day - b.day;
    if (a.minute === b.minute) return 0;
    return a.minute === null || b.minute === null ? null : a.minute - b.minute;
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

export function normalizeWorldNotes(value, { strict = false, sourceText, characters = {}, factions = [], storyTime,
    mode = 'off', fromModel = false } = {}) {
    const invalid = () => { if (strict) throw Error('世界剧情记录格式无效'); };
    if (!Array.isArray(value) || (fromModel && value.length > 12)) { invalid(); return []; }
    const result = [];
    for (const raw of value) {
        if (!raw || !text(raw.actor, 200) || !text(raw.thread, 100) || !text(raw.activity, 500)
            || !text(raw.location, 200, true) || !text(raw.time ?? raw.occurredAt, 200, true) || !text(raw.evidence, 300)
            || !text(raw.observable, 500, true) || !['active', 'resolved'].includes(raw.stage)
            || !['observed', 'proposed'].includes(raw.kind) || !['routine', 'major'].includes(raw.impact)
            || !['hidden', 'observable'].includes(raw.visibility)
            || (raw.visibility === 'hidden' && raw.observable.trim())) { invalid(); continue; }
        const fields = continuityFields(raw), evolution = evolutionFields(raw);
        const evidence = raw.evidence.trim();
        if (!fields || !evolution || compareTime(fields.knownAt, fields.occurredAt || raw.time) < 0) { invalid(); continue; }
        if (sourceText !== undefined && !sourceText.includes(evidence)) continue;
        let actor = raw.actor.trim();
        if (fromModel) {
            if (compareTime(fields.occurredAt || raw.time, storyTime) > 0) continue;
            if (fields.actorType === 'faction') {
                if (!Array.isArray(factions) || !factions.some(name => typeof name === 'string' && name.trim() === actor)
                    || typeof sourceText !== 'string' || !evidence.includes(actor) || evidence === actor) continue;
            } else {
                actor = ledgerActorKey(characters, raw.actor);
                if (!actor || (raw.kind === 'proposed' && characters[actor]?.present !== false)) continue;
            }
            // Never silently drop a restriction and turn a private delivery into local news.
            const audience = [...(fields.knownBy ?? []), ...(fields.knownIn ?? [])];
            if ((fields.channel || audience.length) && (!usable(fields.channel) || typeof sourceText !== 'string'
                || ![fields.channel, ...audience].every(term => usable(term) && evidence.includes(term)))) continue;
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
    for (const record of records) {
        const { note } = record;
        if (note.decision !== 'accepted') continue;
        const key = threadKey(note), previous = threads.get(key);
        if (previous) {
            // A late approval, flashback or speculative replay cannot roll the thread back.
            if (record.endMessageId < previous.endMessageId || compareTime(occurrence(note), occurrence(previous.note)) < 0) continue;
            if (previous.note.stage === 'resolved' && note.stage === 'active' && note.kind === 'proposed'
                && (note.visibility !== 'hidden' || previous.note.goal || note.goal)) continue;
            // A change to the same goal can update just the obstacle or status. Never
            // inherit the previous delivery, observable text or speculative effects.
            const prior = previous.note.goal;
            if (prior && previous.note.stage === 'active' && (note.goal
                ? fold(prior.target) === fold(note.goal.target) : note.stage === 'active')) {
                threads.set(key, { ...record, note: { ...note, goal: { ...prior, ...note.goal } } });
                continue;
            }
        }
        threads.set(key, record);
    }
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
    Object.assign(entry, continuityFields(note));
    // Unadopted metadata and even adopted possibilities never become a factual baseline.
    if (current?.note.goal) entry.goal = current.note.goal;
    const { confirmed, ongoing } = current?.note.effects ?? {};
    if (confirmed || ongoing) entry.effects = { confirmed, ongoing };
    if (current && latest !== current && latest.note.decision !== 'accepted') entry[latest.note.decision] = latest.note.activity;
    return entry;
}

// A jump only changes what the same L0 request reviews. It never advances the
// ledger clock, delivers messages, adopts proposals or manufactures new records.
function hasTimeJump(dialogue, storyTime) {
    if (typeof dialogue !== 'string' || !dialogue.trim()) return false;
    const baseline = storyStamp(storyTime);
    const prose = dialogue.normalize('NFKC').replace(/<(private|think|thinking|reasoning)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)|“[^”]*”|「[^」]*」|"[^"\n]*"/gi, '');
    for (const part of prose.split(/[。！？!?\n:，,；;]+/u)) {
        const line = part.trim().replace(/^(?:转眼间?|一晃|不知不觉|时间|时光|又|已是|到了|来到|如今|现在是|已|剧情时间)\s*/u, '');
        const elapsed = line.match(/^(过去了?|过了|经过了?)?\s*([0-9]{1,7}|[一二三四五六七八九十百千万两半数几多]+)\s*(天|日|周|星期|个月|月|年)(之后|以后|后|过去了?|已过)?/u);
        if (elapsed && (elapsed[1] || elapsed[4]) && !/^(?:再|将|计划|打算|准备|预计|或许|可能|才能|就会)/u.test(line.slice(elapsed[0].length))
            && (!['天', '日'].includes(elapsed[3]) || !/^(?:0*[012]|一|二|两|半)$/u.test(elapsed[2]))) return true;
        if (!baseline) continue;
        const anchor = line.match(/^(?:第\s*[0-9一二三四五六七八九十两]+\s*[天日]|\d{4}年\d{1,2}月\d{1,2}日|\d{4}[-/]\d{1,2}[-/]\d{1,2})(?!\d|前|后|再|将|计划|之前|之后)/u);
        const now = storyStamp(anchor?.[0]);
        if (now?.type === baseline.type && now.day - baseline.day >= 3) return true;
    }
    return false;
}

const jumpReview = '\n【剧情时间长跳复查】先核实本段确有时间流逝，排除计划、回忆与假设。复查人物行程、伤势与年龄阶段、目标阻碍及资源，世界地点、势力与持续影响，未结支线、到期约定与消息传播。时间经过不等于成功、恢复、送达或知情。只记有依据的变化，推演仍按原模式审阅。';

// The summarizer has no other memory of world threads: open and contested ones keep their content, settled ones only a name.
export function worldStoryHints(archive, startMessageId, limits = WORLD_PROMPT_LIMITS) {
    const jump = hasTimeJump(limits.dialogue, limits.storyTime);
    const activeLimit = Math.min(limits.activeHints ?? WORLD_PROMPT_LIMITS.activeHints, WORLD_PROMPT_LIMITS.activeHints);
    const closedLimit = Math.min(limits.closedHints ?? WORLD_PROMPT_LIMITS.closedHints, WORLD_PROMPT_LIMITS.closedHints);
    const records = worldStoryRecords(archive, startMessageId - 1);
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
    return { people, present, places, query, viewer, located, placeContext: scene?.placeContext };
}

// A mention can rank a relevant thread, but cannot turn someone into a recipient.
function scenePriority(note, context, storyTime) {
    const { people, present, places, query, viewer } = context;
    const at = occurrence(note);
    if (note.visibility !== 'observable' || !note.observable?.trim() || compareTime(at, storyTime) > 0) return null;
    if (note.knownAt) {
        const delay = compareTime(note.knownAt, storyTime);
        if (delay === null || delay > 0 || compareTime(note.knownAt, at) < 0) return null;
    }

    const scoped = note.knownBy?.length || note.knownIn?.length;
    const recipient = terms(note.knownBy).some(name => present.has(name) || viewer === name);
    const delivered = terms(note.knownIn).some(region => (context.placeContext
        ? matchScenePlace(context.placeContext, region) : null) ?? places.includes(region));
    if (scoped && (!usable(note.channel) || !(recipient || delivered))) return null;
    const location = usable(note.location) ? fold(note.location) : '';
    const match = context.placeContext && location ? matchScenePlace(context.placeContext, location, note.region) : null;
    const local = match ?? (location && (places.length ? places.includes(location) : query.includes(location)));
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
