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
    '这三个字段只写本段结束时的完整结果，变化时整体替换，省略沿用。同一状态或同件衣物只写一次。删除已结束的行动和已消退的身体状态。行动全部结束或身体状态全部消退时返回空字符串 "" 清空对应字段。不要因暂时没提及或仅经过若干轮，就猜测伤势已经恢复。',
    '每次按实际剧情时间逐项复核快照中的 bodyStatus。短时反应随情境自然更新，不必等正文逐项写消退。摩擦不等于擦伤：仅写摩擦发红、红肿充血时，不推断破皮或伤口；刺激结束后不延续即时触感，到了次日或更久无新依据就撤下这类局部反应，不能把过去的经历改写成“触感依旧”。正文明确持续、加重或再次刺激的按最新事实更新。移除失效反应也算变化，必须返回剩余完整值或 ""。伤口、骨折、慢性病、旧疤等不能仅凭时间流逝判定痊愈。',
    '按剧情实际经过的时长复核轻微、短期的身体不适，不需要玩家另下恢复指令。例如跳过半个月（至少两周），旧的小感冒及明确由它引起的轻症若无持续依据，就从当前状态撤下。保留新发、仍在持续、加重、反复、严重或设定特殊的病症，不把单独咳嗽当成感冒。不能据此编造痊愈事件、治疗过程或具体康复日期。',
    '正文确认已恢复（包括已跳到伤好的时点）时，按人物和伤处分组，连同该伤引起的旧红肿、疼痛、残留感觉一起撤下，不必逐项明说消退。保留其他伤处及正文明确仍有的症状、后遗症或复发；计划、假设、回忆不算已经恢复。不同伤处用分号分开，尽量标明部位。',
    '例如 wear="赤裸"、bodyStatus="手腕处有勒痕"；明确勒痕完全消退后返回 bodyStatus=""。wear="" 仅表示清除已有衣着记录，明确赤裸时写 "赤裸"；没有依据不能把未记录当作赤裸或身体健康。',
    '穿戴和卸下记录均用“衣服名：介绍”，每件一项，wear 按顿号分隔，例如“白衬衫：袖口卷起、黑裤：裤脚沾泥”。同一件衣物沿用稳定名称，颜色、编号、所有者等实物差异保留在名称中。卸下记录如“黑外套：搭在椅背”，介绍写最新位置、持有人或状态，不用括号追加介绍或已脱下标签。穿脱、转交和重穿要在 wear 与卸下记录中反映本段结束时的最终结果，不能同时把同件物品写为已穿和已脱。',
].join('\n');

export const PROMISE_RULE = '约定用 promiseType 区分 unilateral（一方答应另一方）、mutual（双方互相答应）、joint（大家约好一起做，列入 participantIds，不设对象）。ownerId 填谁来做或谁答应的，counterpartyIds 列明确答应了谁。双方互相答应时分别填两边的人物键。谁来做、和谁约的或类型不明就留空，不能从名单顺序或视角推断。只列对象不代表知情。participantIds 列其余当事人，含明确知道约定的对象。旁听者只列 awareIds。text 写清谁为谁做什么，双方分工不同须分别写清。例：A 答应五点回来给 B 做饭，双方知情，只记一条 {"kind":"promise","promiseType":"unilateral","ownerId":"A","counterpartyIds":["B"],"participantIds":["B"],"text":"A 五点回来给 B 做饭","time":"五点"}。';

export const TODO_RULES = [
    '只记录已经说定且需要跨轮跟进的事项，未被接受的邀请、愿望和备选方案不收。kind 用 task（工作、比赛、委托等事件）或 promise（生活安排、长期承诺）。玩家不默认参与或知情。',
    PROMISE_RULE,
    'time 是执行时间，due 是期限，未明示留空。permanent 仅用于无期限的永久约定。routine=true 仅用于无须决定的日常安排，如普通例会。跳时不代替人物做决定，不编造结果。status 用 pending、completed、missed（明确失约）、cancelled，不另写 completed 布尔值。过期不能推断失约或取消。',
    '改期、纠正、补通知或结算沿用原 id。变更安排用 planAwareIds，结算结果用 statusAwareIds，分别列出实际获知者的账本键。变更当时全员已知才可省略对应数组。其余人沿用各自的旧信息。只补类型或人物信息不代表补通知。补通知始终列出新获知者，如甲私下改期写 planAwareIds=["甲"]，次日告知乙再写 planAwareIds=["乙"]。私下安排不进公共摘要。',
].join('\n');

export const GROWTH_FIELDS = { key: '该方面稳定名称', dimension: 'cognition', target: '', before: '变化前状态',
    state: '简洁的当前判断与选择方式', trigger: '本次具体契机', time: '', place: '', experienceId: '', turningPoint: false };
export const PERSONAL_FIELDS = {
    experiences: [{ id: '事件标识', time: '', place: '', body: '有持续影响的亲身遭遇或决定' }], experiencesRemove: [],
    knowledge: [{ id: '认知标识', time: '', place: '', body: '此人当时所知，听说或怀疑须注明' }], knowledgeRemove: [],
};
export const PLAN_FIELDS = { kind: 'task', status: 'pending', text: '已确定的事项', ownerId: '人物键，不明时留空',
    participantIds: [], awareIds: [], promiseType: '', counterpartyIds: [], time: '', due: '', permanent: false, routine: false };

export const STATE_VARIABLE_RULE = [
    'variables 仅记录本段正文或状态栏明确给出的人物状态值，按原键名、层级和类型写入变化后的值，可为数字、布尔、文本、数组或对象。无须固定字段，不猜测、不因人物离场而清零，不从对话态度推算好感，不将私密内容、脚本、MVU 更新指令或整张卡写入。',
    '关系数值和阶段按感受者 → 对象单向记录。甲对乙的值只写入 characters[甲].variables.relationships[乙]，双方均用账本人物键，已有路径照旧。多人状态栏按各自的行、列或小标题分别判断，具名角色省略关系对象时默认角色 → 该轮玩家。明确的箭头、对象或视角优先，玩家对角色、角色之间均按原方向。禁止倒置、镜像或由分数推断另一方的态度、知情和成长。旁观或身份不明时不补对象。个人状态仍归本人。',
    '只写变化项，省略沿用，数组整项替换。仅明确失效时用 variablesRemove 删除，如 ["relationships.乙.好感"]，键名含点号时用分段数组。',
].join('\n');

export function characterVariableRule(settings) {
    return settings?.relationshipMemory === false
        ? 'variables 只记录明确的个人状态值，保留原键、层级、类型、零与单位。省略沿用，明确失效用 variablesRemove。人物关系已关闭，勿写关系阶段、评价、关系成长或正文关系分值，不在其他字段夹带关系评价。状态栏定向分数由插件独立读取，勿重复写入。'
        : STATE_VARIABLE_RULE;
}

// 三个写入入口只在物品命令和返回结构上区分，人物语义始终使用同一份规则。
export function playerWritingRule(mode) {
    if (mode === 'observer') return '【旁观小说】输入者在场外，署名、读者、天道或导演指令不属于剧情。只追踪剧中人物的个人状态、经历、成长、知情和明确双方的单向往来。不建立读者档案，不给读者安排任务、关系或知情。关系没有明确对象就跳过，禁止把分数猜给另一角色。同名人物需有独立剧情依据。';
    if (mode === 'player') return '【玩家入局】玩家扮演的具体人物是持续追踪的核心人物，单人、多人和大世界卡都要保留其档案。沿用当轮真实署名或已确认的唯一身份，天道等也可为剧中姓名。卡名不能代替玩家，不用占位名建档。入局不代表一定在场、知情或参与每件事。';
    return '【自动判断】逐轮从剧情辨认玩家是否入局。明确扮演具体人物时将其作为核心人物持续保留，不与卡名混淆。仅发指令、旁观、身份不明时，不能凭署名建档或补关系对象。';
}

export function characterWritingRules(settings) {
    const mode = settings?.playerMode;
    const variables = mode === 'observer' ? characterVariableRule(settings).replace('具名角色省略关系对象时默认角色 → 该轮玩家。', '只收录明示双方的关系。')
        : characterVariableRule(settings);
    const presence = mode === 'observer' ? '' : '玩家入局后，把玩家发言中的“我”、叙述中指向玩家的“你”和当轮署名对应到同一人。段末仍在现场行动或当面互动时，玩家也要写 present: true，即使旧档或示例是 false。后文明确离场或切到别处则以段末镜头为准。署名和数值本身不能证明在场。';
    return [CHARACTER_MEMORY_RULES, playerWritingRule(mode), presence, variables, CURRENT_CHARACTER_STATE_RULES].filter(Boolean).join('\n');
}

export function buildStateUpdateInstruction(baseRound = 0, mainResponse = false, archiveSettings = null, archiveOptions = {}) {
    const payload = { version: 1, baseRound, changes: {
        time: '仅明确变化时填写', characters: { '沿用账本人物名': {
            canonicalName: '正式揭示的姓名', aliases: [], importance: 'supporting', importanceReason: '值得跨轮追踪的具体事实', named: true,
            present: false, growth: [GROWTH_FIELDS],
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
        characterWritingRules(archiveSettings),
        '快照含“账本人物键（更新时沿用）”及“更新标识”时，characters 使用该 JSON 人物键；growth/growthRemove 精确沿用标识的 key、dimension、target，不用显示名或展示标签替代。',
        '物品增删使用 inventoryAdd、inventoryRemove、placedItemsAdd、placedItemsRemove；放下/取回时同批次更新来源与目标类别，转交时分别更新双方。重新穿戴时把物品写入 removedItemsLockRemove 并更新 wear；整套换装时 wear 写新衣着即可，上一身脱下的衣物由插件自动清除。',
        '行动不写氛围、升华、尚未回应或等待玩家。',
        TODO_RULES,
        'todosAdd 新增时不填 id，改期或补通知时附原 id 和变化字段，部分人获知结果时附原 id、status 和 statusAwareIds。全员知晓的完成、取消和失约分别用 todosComplete、todosCancel、todosExpire，只填 id。没有变化时 changes 返回 {}。',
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
