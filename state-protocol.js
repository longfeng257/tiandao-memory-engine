import { CHARACTER_MEMORY_RULES } from "./character-memory.js";

import { buildArchiveStateInstruction, enabledArchiveCategories } from './live-archive.js';

// Machine state stays in the source reply for swipe/reload recovery, never in story input.

export function stripStateUpdateBlocks(value) {
    return String(value ?? '')
        .replace(/<details\b[^>]*\bdata-suwei-state\s*=\s*["']?1["']?[^>]*>[\s\S]*?<\/details\s*>/gi, '')
        .replace(/<suwei_state\b[^>]*>[\s\S]*?<\/suwei_state\s*>/gi, '')
        .replace(/<(?:suwei_state\b|details\b[^>]*\bdata-suwei-state\b)[\s\S]*$/i, '')
        .trim();
}

// Find complete JSON objects without treating braces inside strings as boundaries.
function jsonObjectEnd(text, start) {
    let depth = 0, quoted = false, escaped = false;
    for (let i = start; i < text.length; i++) {
        const char = text[i];
        if (quoted) {
            if (escaped) escaped = false;
            else if (char === '\\') escaped = true;
            else if (char === '"') quoted = false;
        } else if (char === '"') quoted = true;
        else if (char === '{') depth++;
        else if (char === '}' && --depth === 0) return i + 1;
    }
    return -1;
}

// Only use this fallback for a bound source reply that actually contained our protocol.
function stripFlattenedStateBlocks(text, source) {
    const original = text;
    // Exact source payloads also remove invalid or truncated JSON after tag-only regexes.
    for (const block of source.matchAll(/<suwei_state\b[^>]*>([\s\S]*?)(?:<\/suwei_state\s*>|$)/gi)) {
        const payload = block[1].trim();
        if (!payload) continue;
        const reservedJson = /^\{\s*"(?:version|baseRound|changes)"\s*:/.test(payload);
        let index, searchFrom = 0;
        while ((index = text.indexOf(payload, searchFrom)) >= 0) {
            const prefix = text.slice(0, index);
            if (!reservedJson && !/溯微状态\s*$/.test(prefix)) {
                searchFrom = index + payload.length;
                continue;
            }
            const before = prefix.replace(/溯微状态\s*$/, '');
            text = before + text.slice(index + payload.length);
            searchFrom = before.length;
        }
    }
    const candidates = /\{\s*"(?:version|baseRound|changes)"\s*:/g;
    let from = 0, result = '', match;
    while ((match = candidates.exec(text))) {
        const end = jsonObjectEnd(text, match.index);
        if (end < 0) continue;
        try { parseStateUpdateJson(text.slice(match.index, end)); }
        catch { continue; }
        result += text.slice(from, match.index).replace(/溯微状态\s*$/, '');
        from = end;
        candidates.lastIndex = end;
    }
    const cleaned = result + text.slice(from);
    return cleaned === original ? original : cleaned.trim();
}

// Clone only machine-bearing assistant messages; never replay or reprocess raw story text.
export function stripStateUpdateMessage(message, sourceMessage = message) {
    if (!message || message.is_user || typeof message.mes !== 'string') return message;
    const marker = /<(?:suwei_state\b|details\b[^>]*\bdata-suwei-state\b)/i;
    const hasMarker = marker.test(message.mes);
    if (!hasMarker && !marker.test(String(sourceMessage?.mes || ''))) return message;
    const mes = hasMarker ? stripStateUpdateBlocks(message.mes) : stripFlattenedStateBlocks(message.mes, String(sourceMessage?.mes || ''));
    return mes === message.mes ? message : { ...message, mes };
}

export function parseStateUpdateJson(value) {
    const text = String(value ?? '').trim().replace(/^\x60\x60\x60(?:json)?\s*/i, '').replace(/\s*\x60\x60\x60$/, '');
    if (text.length > 1_000_000) throw Error('状态数据过长，未应用');
    let data;
    try { data = JSON.parse(text); } catch { throw Error('状态数据不是有效 JSON，未应用'); }
    if (!data || Array.isArray(data) || data.version !== 1
        || !Number.isInteger(data.baseRound) || data.baseRound < 0
        || !data.changes || typeof data.changes !== 'object' || Array.isArray(data.changes)) {
        throw Error('状态数据缺少有效 version、baseRound 或 changes，未应用');
    }
    return data;
}

export function readMainResponseState(value) {
    const text = String(value ?? '');
    const matches = [...text.matchAll(/<suwei_state\b[^>]*>([\s\S]*?)<\/suwei_state\s*>/gi)];
    if (!matches.length) throw Error('主模型未返回完整状态区块；面板保留旧快照，不自动调用独立 API');
    // A continuation can append a fresh block; the last complete block covers the whole reply.
    const last = matches.at(-1);
    if (/<(?:suwei_state\b|details\b[^>]*\bdata-suwei-state\b)/i.test(text.slice(last.index + last[0].length))) throw Error('末尾状态区块不完整，未应用');
    return parseStateUpdateJson(last[1]);
}

export const CURRENT_CHARACTER_STATE_RULES = [
    '当前身体状态、行动和衣着分开保存：bodyStatus 只写仍有效的伤痕、疼痛、疲劳等身体事实；statusAndAction 只写此刻可观察、仍在持续的动作；wear 只写当前实际穿戴及衣物自身状态，不夹带皮肤勒痕、伤势或行动。',
    '这三个字段都表示当前完整结果，不是历史流水。变化时整体替换为本段结束时仍有效的内容，同一状态或同件衣物只写一次，不把旧描述追加在后面。省略字段表示保留；明确结束的行动或消退的身体状态要从新值中去掉，全部结束时返回空字符串 "" 清空。不要因暂时没提及或仅经过若干轮，就猜测伤势已经恢复。',
    '每次按实际剧情时间逐项复核快照中的 bodyStatus。短时反应随情境自然更新，不必等正文逐项写消退。摩擦不等于擦伤：仅写摩擦发红、红肿充血时，不推断破皮或伤口；刺激结束后不延续即时触感，到了次日或更久无新依据就撤下这类局部反应，不能把过去的经历改写成“触感依旧”。正文明确持续、加重或再次刺激的按最新事实更新。移除失效反应也算变化，必须返回剩余完整值或 ""。伤口、骨折、慢性病、旧疤等不能仅凭时间流逝判定痊愈。',
    '按剧情实际经过的时长复核轻微、短期的身体不适，不需要玩家另下恢复指令。例如跳过半个月（至少两周），旧的小感冒及明确由它引起的轻症若无持续依据，就从当前状态撤下。保留新发、仍在持续、加重、反复、严重或设定特殊的病症，不把单独咳嗽当成感冒。不能据此编造痊愈事件、治疗过程或具体康复日期。',
    '正文确认已恢复（包括已跳到伤好的时点）时，按人物和伤处分组，连同该伤引起的旧红肿、疼痛、残留感觉一起撤下，不必逐项明说消退。保留其他伤处及正文明确仍有的症状、后遗症或复发；计划、假设、回忆不算已经恢复。不同伤处用分号分开，尽量标明部位。',
    '例如 wear="赤裸"、bodyStatus="手腕处有勒痕"；明确勒痕完全消退后返回 bodyStatus=""。wear="" 仅表示清除已有衣着记录，明确赤裸时写 "赤裸"；没有依据不能把未记录当作赤裸或身体健康。',
    '穿戴和卸下记录均用“衣服名：介绍”，每件一项，wear 按顿号分隔，例如“白衬衫：袖口卷起、黑裤：裤脚沾泥”。同一件衣物沿用稳定名称，颜色、编号、所有者等实物差异保留在名称中。卸下记录如“黑外套：搭在椅背”，介绍写最新位置、持有人或状态，不用括号追加介绍或已脱下标签。穿脱、转交和重穿要在 wear 与卸下记录中反映本段结束时的最终结果，不能同时把同件物品写为已穿和已脱。',
].join('\n');

export const GROWTH_TRANSITION_RULE = '沿用同一维度和 key，state 概述改变后的稳定状态，before 写此前状态，trigger 写转折原因。time、place 只写明确的发生时地。同一次个人转折用 experienceId 指向个人经历。turningPoint 仅在明确长期决定、转折或人生阶段变化时为 true，单次表现填 false。后续独立表现支持时沿用相同 state 和 key，由插件判断稳定，不生成 phase、signal、support、history。单纯对某人的态度改变归关系。';
export const TODO_RULES = '只记录已经说定且需要跨轮跟进的事项，未被接受的邀请、愿望和备选方案不收。每条有执行人和可判断的结果。kind 用 task（工作、比赛、委托等事件）或 promise（生活安排、长期承诺）。ownerId 是主责人物键，participantIds 只列共同参与者，awareIds 只列其他明确知情者，玩家不默认参与或知情。time 是执行时间，due 是期限，未明示留空。permanent 仅用于无期限的永久约定。routine=true 仅用于无须决定的日常安排，如普通例会。跳时不代替人物做决定，不编造结果。状态用 pending、completed、missed（明确失约）、cancelled。过期不能推断失约或取消。改期、纠正或结算沿用 id，只有部分人获知时用 statusAwareIds 列明已获知者。私下安排不写入公共摘要。';
export const PERSONAL_RECORD_RULE = '经历和知情随人物单独更新，无需开启剧情脉络。experiences 只记有持续后果的亲历或决定，knowledge 写影响判断的见闻、确信、传闻、怀疑和纠正。每条使用稳定 id，同一件事续写或纠正沿用原 id 和起始时地，body 更新为完整简述。不同遭遇分开，省略沿用，明确移除用 experiencesRemove、knowledgeRemove 的 id 数组。经历用发生时地，知情用获知时地，只按已知精度写，缺失留空。只写本人当时所知、所信或所疑，确信的内容直接陈述，不暗示真假，不预告真相。只更新实际获知者，不默认在场、收信、公开或相互知情。人物字段不引用对话或原文，不提供证据字段。';
export const PERSONAL_FIELDS = {
    experiences: [{ id: '事件标识', time: '', place: '', body: '有持续影响的亲身遭遇或决定' }], experiencesRemove: [],
    knowledge: [{ id: '认知标识', time: '', place: '', body: '此人当时所知，听说或怀疑须注明' }], knowledgeRemove: [],
};
export const PLAN_FIELDS = { kind: 'task', text: '已确定的事项', ownerId: '主责人物键', participantIds: [], awareIds: [], counterparty: '', time: '', due: '', permanent: false, routine: false };

export const STATE_VARIABLE_RULE = 'variables 仅记录本段正文或状态栏明确给出的人物状态值，按原键名、层级和类型写入变化后的值，可为数字、布尔、文本、数组或对象。无须固定字段，不猜测、不因人物离场而清零，不从对话态度推算好感，不将私密内容、脚本、MVU 更新指令或整张卡写入。关系数值按对象的账本人物键放在 variables.relationships 下，已有路径照旧。只写变化项，省略沿用，数组整项替换。仅明确失效时用 variablesRemove 删除，如 ["relationships.乙.好感"]，键名含点号时用分段数组。';

export function characterVariableRule(settings) {
    return settings?.relationshipMemory === false
        ? 'variables 只记录明确的个人状态值，保留原键、层级、类型、零与单位。省略沿用，明确失效用 variablesRemove。人物关系已关闭，勿写关系阶段、评价、关系成长或正文关系分值，不在其他字段夹带关系评价。状态栏定向分数由插件独立读取，勿重复写入。'
        : STATE_VARIABLE_RULE;
}

export function buildStateUpdateInstruction(baseRound = 0, mainResponse = false, archiveSettings = null, archiveOptions = {}) {
    const payload = { version: 1, baseRound, changes: {
        time: '仅明确变化时填写', characters: { '沿用账本人物名': {
            canonicalName: '仅正文明确揭示或确认姓名时更新，键名沿用旧档', importance: 'supporting', importanceReason: '仅写值得跨轮追踪的具体剧情依据', named: true,
            present: '正文明确重返当前镜头时为 true，明确离开时为 false；仅提到场外动向时保留原值',
            growth: [{ key: '沿用该方面的稳定名称', dimension: 'cognition', target: '', before: '变化前状态', state: '简洁的当前判断方式，不追加成长经过', trigger: '促成变化的事件', time: '明示的剧情时间', place: '', experienceId: '', turningPoint: false }],
            growthRemove: [{ key: '需移除的旧项稳定名称', dimension: 'cognition', target: '' }],
            ...PERSONAL_FIELDS, variables: {}, variablesRemove: [],
            location: '仅变化时填写', addressing: '稳定的自称/说话者对对象称呼关系', bodyStatus: '当前仍有效的身体状态，全部消退时用空字符串清空', statusAndAction: '当前仍在持续的可观察行动，结束时清空', wear: '变化时填写身上实际穿着的完整衣着，格式为衣服名：介绍',
            inventoryAdd: ['新增当前随身物品，格式为稳定名称：当前介绍'], inventoryRemove: ['明确消耗、放下或转交的随身物品名'],
            placedItemsAdd: ['新增或更新的放置物品，格式为稳定名称：具体位置与当前状态'], placedItemsRemove: ['明确取回、消耗或转交的放置物品名'],
            removedItemsLockAdd: ['衣服名：介绍，写明脱下或摘下后的最新去向'], removedItemsLockRemove: ['明确重穿、重戴或转交的物品名'],
        } }, todosAdd: [PLAN_FIELDS],
        todosComplete: ['已完成的 id'], todosCancel: ['已取消的 id'], todosExpire: ['明确失约的 id'],
    } };
    const archiveRule = archiveSettings && !archiveOptions.stateOnly ? buildArchiveStateInstruction(archiveSettings, archiveOptions) : '';
    if (archiveRule) payload.archive = Object.fromEntries(enabledArchiveCategories(archiveSettings).map(field => [field, []]));
    const schema = JSON.stringify(payload);
    const rules = [
        '状态更新协议：仅记录已经发生的事实，比较提供的状态快照与本段剧情结束状态。',
        '只返回变化字段；未提及的旧人物、物品和约定全部保留。物品不限条数，不得按固定数量裁剪。',
        '同一物品始终沿用同一个稳定名称，状态、持有人和位置写在全角冒号后的介绍中；不要因介绍变化而另建身份。颜色、编号等稳定区别保留在名称中，不同实物不得合并。',
        '衣物追踪只用 wear 记录当前穿着、removedItemsLock 记录脱下/摘下且尚未重穿的衣物（严禁把任何穿戴衣物、鞋袜、腰带或已脱下衣物写入 inventory 或 placedItems，也不得在衣物名上随意增删“内衬/外披/内搭”等临时层次前缀）；物品追踪分为 inventory（当前随身）和 placedItems（明确放下或存放且后续需要追踪的非穿戴实物），普通环境摆设不记录。',
        '物品放下时从 inventory 移除并添加到 placedItems，取回时从 placedItems 移除并添加到 inventory；转交时同时更新双方。不得让同一实物同时留在随身和放置清单。删除或解锁指令在同角色存在多个同类物品时必须附区分信息，禁止只写有歧义的裸名。',
        '地点只在原文明示当前所在或明确迁移时更新，计划前往不表示已经到达。',
        'addressing 记录稳定自称与说话者—对象称呼关系；身份别名另存 aliases。必须明确写出双方姓名或稳定称谓，严禁使用“主角”“玩家”“对方”“他/她”代替人名。已有称呼不能因一次措辞漂移而更改。',
        '发言署名不代表剧情身份；实际参与并有持续作用的玩家角色也要收录；同时保留虽未出场但有明确持续关系和后续可用事实的场外人物；不创建旁白、系统或占位人物。',
        'characters 使用既有人物键名；仅符合收录条件的新人物可新增。可用标量字段：canonicalName、location、addressing、bodyStatus、statusAndAction、wear、present、importance、importanceReason、named；aliases 可用字符串数组；growth 只填写有依据的新状态或变化项；growthRemove 精确指定被替代、重复或失效的旧成长。',
        '快照含“账本人物键（更新时沿用）”及“更新标识”时，characters 使用该 JSON 人物键；growth/growthRemove 精确沿用标识的 key、dimension、target，不用显示名或展示标签替代。',
        characterVariableRule(archiveSettings), PERSONAL_RECORD_RULE,
        CURRENT_CHARACTER_STATE_RULES,
        CHARACTER_MEMORY_RULES,
        '物品增删使用 inventoryAdd、inventoryRemove、placedItemsAdd、placedItemsRemove；放下/取回时同批次更新来源与目标类别，转交时分别更新双方。重新穿戴时把物品写入 removedItemsLockRemove 并更新 wear；整套换装时 wear 写新衣着即可，上一身脱下的衣物由插件自动清除。',
        '私下所见只写对应角色的 knowledge，禁止写入其他角色；不推测心理，不写氛围、升华、尚未回应或等待玩家。',
        GROWTH_TRANSITION_RULE, TODO_RULES,
        'todosAdd 新增时不填 id，改期或部分人获知结果时附原 id 和 status。todosComplete、todosCancel、todosExpire 分别用于明确完成、取消和失约，只填 id。没有变化时 changes 返回 {}。',
        'baseRound 必须为 ' + baseRound + '，示例结构中的说明文字不是剧情事实，不得照抄：' + schema,
    ];
    if (archiveRule) rules.push(archiveRule);
    if (mainResponse) rules.push(
        '照常生成剧情正文，最后追加恰好一份以下机器区块；不要在正文解释此协议，不要写代码围栏：',
        '<details hidden data-suwei-state="1"><summary>溯微状态</summary><suwei_state>'
            + JSON.stringify({ version: 1, baseRound, changes: {}, ...(archiveRule
                ? { archive: Object.fromEntries(enabledArchiveCategories(archiveSettings).map(field => [field, []])) } : {}) })
            + '</suwei_state></details>',
        '重生成只依据当前分支。续写时，最终区块必须涵盖末条回复原有正文与本次续写的全部变化，仍与上述基准快照比较。',
    );
    else rules.push('仅返回一份合法 JSON 对象，不输出正文、Markdown 或额外说明。');
    return rules.join('\n');
}
