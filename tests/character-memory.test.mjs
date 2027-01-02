import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createEmptyMemoryData, normalizeMemoryData, mergeStateLedger, applyStateChanges,
    recordStateLedger, getStateLedgerAtMessage, getStateLedgerCursor, rollbackMemoryFromMessageIndex,
    resolveStateLedgerAfterEntry, buildInjectedMemoryPrompt, buildNarrativeStoryView,
    pruneStaleCharacters, summarizeSingleTurn, DEFAULT_SETTINGS, extractStateChanges,
    buildChatMessageFingerprint, reconcileMemoryAfterMessageDeletion,
} from '../memory-engine.js';
import { normalizeGrowth, normalizeCharacterMemory, shouldTrackCharacter } from '../character-memory.js';
import { buildStateUpdateInstruction, readMainResponseState, characterWritingRules, TODO_RULES } from '../state-protocol.js';
import { buildChatHistoryReplacement } from '../history-builder.js';

const patch = (characters, baseRound = 0) => ({ version: 1, baseRound, changes: { characters } });
const growth = (state = '先核实导师的命令，再决定是否执行', extra = {}) => ({
    key: '对导师的信任', dimension: 'relationship', target: '导师', state,
    ...extra,
});
const actor = extra => ({ location: '营地', wear: '布衣', inventory: [], removedItemsLock: [], ...extra });
const growthSelector = ({ key, dimension, target }) => ({ key, dimension, target });
const growthSeries = (count, start = 0) => Array.from({ length: count }, (_, index) => growth('当前判断-' + (start + index), {
    key: '判断-' + (start + index), dimension: 'cognition', target: '',
}));
const settings = { ...DEFAULT_SETTINGS, apiUrl: 'https://example.invalid/v1', apiKey: 'test', model: 'test',
    enableRetrieval: false, useEmbeddingApi: false, summaryRetryCount: 0, relationshipMemory: true };
const advance = (memory, round, changes) => recordStateLedger(memory, { endMessageId: round * 2 - 1, roundNumber: round },
    applyStateChanges(memory.stateLedger, patch(changes, getStateLedgerCursor(memory).round), round));

// Assertions concern storage and prompt behavior. Semantic judgments remain the model's responsibility.
test('growth follows stable identity, merges by aspect and target, and preserves unchanged provenance', () => {
    let ledger = mergeStateLedger({}, { characters: { 苏晚: actor({ aliases: ['苏小姐'], growth: [growth()] }) } }, 3);
    assert.equal(ledger.characters.苏晚.growth[0].sourceRound, 3);
    ledger = applyStateChanges(ledger, patch({ 苏小姐: { growth: [growth('开始接受导师的解释，但仍会核实重要命令', { sourceRound: 999 })] } }), 8);
    assert.deepEqual(Object.keys(ledger.characters), ['苏晚']);
    assert.equal(ledger.characters.苏晚.growth.length, 1);
    assert.equal(ledger.characters.苏晚.growth[0].sourceRound, 8);
    const repeated = mergeStateLedger(ledger, { characters: { 苏晚: { growth: ledger.characters.苏晚.growth } } }, 9);
    assert.equal(repeated.characters.苏晚.growth[0].sourceRound, 8);
    const other = applyStateChanges(repeated, patch({ 苏晚: { growth: [growth('仍无条件信任', { target: '姐姐' })] } }), 10);
    assert.equal(other.characters.苏晚.growth.length, 2);
    const omitted = applyStateChanges(other, patch({ 苏晚: { growth: [], location: '码头' } }), 11);
    assert.deepEqual(omitted.characters.苏晚.growth, other.characters.苏晚.growth);
});

for (const mode of ['full', 'incremental']) test(mode + ' uses only explicit story time for new growth transitions', () => {
    const update = (previous, round, time, state, extra = {}) => {
        const entry = growth(state, { key: '核查', dimension: 'cognition', target: '', ...extra });
        const changes = { ...(time === undefined ? {} : { time }), characters: { 苏晚: { growth: [entry] } } };
        return mode === 'full' ? mergeStateLedger(previous, changes, round)
            : applyStateChanges(previous, { version: 1, baseRound: round - 1, changes }, round);
    };
    const first = update({}, 1, '春分', '独自判断');
    // A scene timestamp is not necessarily the time of the transition.
    assert.equal(first.characters.苏晚.growth[0].time, undefined);
    const repeated = update(first, 2, '清明', '独自判断');
    assert.deepEqual(repeated.characters.苏晚.growth, first.characters.苏晚.growth);
    for (const missing of [undefined, '', '未知时间']) {
        const changed = update(repeated, 3, missing, '请人核实').characters.苏晚.growth[0];
        assert.equal(changed.time, undefined);
        assert.equal(changed.history[0].time, undefined);
    }
    const explicit = update(repeated, 3, '谷雨', '请人核实', { time: '谷雨前夜' });
    assert.equal(explicit.characters.苏晚.growth[0].time, '谷雨前夜');
});

test('age jumps update one current life stage while nonhuman nature remains independent', () => {
    const stage = state => growth(state, { key: state, dimension: 'lifeStage', target: '', evidence: '剧情明确写出年龄与时间推进。' });
    let ledger = applyStateChanges({}, patch({ 阿零: { growth: [stage('幼年'), growth('机械体，能回放见过的图像', {
        key: '存在方式', dimension: 'nature', target: '', evidence: '阿零当场回放昨日的视觉记录。',
    })] } }), 1);
    ledger = applyStateChanges(ledger, patch({ 阿零: { growth: [stage('成年')] } }), 20);
    ledger = applyStateChanges(ledger, patch({ 阿零: { growth: [stage('老年')] } }), 40);
    assert.equal(ledger.characters.阿零.growth.length, 2);
    assert.equal(ledger.characters.阿零.growth.find(item => item.dimension === 'lifeStage').state, '老年');
    assert.equal(ledger.characters.阿零.growth.find(item => item.dimension === 'nature').sourceRound, 1);
});

test('both intake paths reject incidental and generic unnamed actors while retaining a justified unnamed ally', () => {
    const characters = {
        路人甲: actor(), 店员: actor({ inventory: ['茶杯'] }),
        阿明: actor({ importance: 'incidental', importanceReason: '仅在结账时打过招呼' }),
        青衣女子: actor({ named: false }),
        无名引路人: actor({ named: false, importance: 'supporting', importanceReason: '持续带领队伍寻找失踪者，并约定同行至北境' }),
        苏晚: actor({ importance: 'core', importanceReason: '持续参与主线的同伴' }),
    };
    const full = mergeStateLedger({}, { characters }, 1);
    const incremental = applyStateChanges({}, patch(Object.fromEntries(Object.entries(characters).map(([name, info]) => [name, {
        location: info.location, inventoryAdd: info.inventory,
        ...(info.named !== undefined ? { named: info.named } : {}),
        ...(info.importance ? { importance: info.importance, importanceReason: info.importanceReason } : {}),
    }]))), 1);
    for (const ledger of [full, incremental]) assert.deepEqual(Object.keys(ledger.characters), ['无名引路人', '苏晚']);
    assert.equal(shouldTrackCharacter('守卫', { importance: 'supporting' }), false);
});

test('old background entries are cleaned while named people and unclassified quest holders survive conservatively', () => {
    const memory = createEmptyMemoryData();
    memory.stateLedger.characters = { 路人: actor(), 服务员: actor(), 苏晚: actor(), 守卫: actor({ inventory: ['任务密函'] }),
        无名引路人: actor({ named: false, importance: 'supporting', importanceReason: '已约定带队穿越北境' }) };
    normalizeMemoryData(memory);
    assert.deepEqual(Object.keys(memory.stateLedger.characters), ['苏晚', '守卫', '无名引路人']);
    memory.stateLedger = applyStateChanges(memory.stateLedger, patch({ 守卫: { importance: 'incidental' } }), 2);
    assert.equal(memory.stateLedger.characters.守卫, undefined);
    assert.ok(memory.stateLedger.characters.苏晚);
});

test('a core actor and an actor with growth survive pruning ahead of present background records', () => {
    const memory = createEmptyMemoryData();
    memory.stateLedger.characters.苏晚 = actor({ importance: 'core', importanceReason: '核心同伴', present: false, lastSeenRound: 1 });
    memory.stateLedger.characters.阿零 = actor({ growth: [growth()], present: false, lastSeenRound: 1 });
    for (let i = 0; i < 15; i++) memory.stateLedger.characters['具名角色' + i] = actor({ lastSeenRound: 100, present: true });
    pruneStaleCharacters(memory, 100, { maxCharacters: 10 });
    assert.ok(memory.stateLedger.characters.苏晚);
    assert.ok(memory.stateLedger.characters.阿零);
    assert.equal(Object.keys(memory.stateLedger.characters).length, 10);
});

test('malformed growth fails atomically, and imported executable or unsupported fields are dropped', () => {
    const memory = createEmptyMemoryData();
    for (const invalid of [null, {}, [growth('', {})], [growth('改变', { trigger: [] })], [growth('改变', { dimension: '__proto__' })],
        [growth('改变', { target: '' })], [growth('改变', { execute: 'bad' })]]) {
        const before = JSON.stringify(memory);
        assert.throws(() => applyStateChanges(memory.stateLedger, patch({ 苏晚: { location: '新地点', growth: invalid } }), 1));
        assert.equal(JSON.stringify(memory), before);
    }
    assert.deepEqual(normalizeGrowth([growth('改变', { instruction: 'bad' })]), []);
    assert.throws(() => normalizeCharacterMemory({ importance: 'superhero' }, { strict: true }));
    assert.throws(() => normalizeCharacterMemory({ named: 'yes' }, { strict: true }));
});

test('growth survives live delta/keyframe reloads and swipe restores the earlier personality', () => {
    const memory = createEmptyMemoryData();
    advance(memory, 1, { 苏晚: { growth: [growth('相信导师的判断')] } });
    for (let round = 2; round <= 22; round++) advance(memory, round, { 苏晚: round === 20
        ? { growth: [growth()] } : { location: '地点' + round } });
    const loaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
    assert.equal(loaded.stateLedger.characters.苏晚.growth[0].sourceRound, 20);
    assert.equal(getStateLedgerAtMessage(loaded, 37).ledger.characters.苏晚.growth[0].state, '相信导师的判断');
    rollbackMemoryFromMessageIndex(loaded, 38);
    assert.equal(loaded.stateLedger.characters.苏晚.growth[0].state, '相信导师的判断');
    advance(loaded, 20, { 苏晚: { growth: [growth('继续信任导师，但要求一起调查')] } });
    assert.equal(loaded.stateLedger.characters.苏晚.growth.length, 1);
    assert.equal(loaded.stateLedger.characters.苏晚.growth[0].state, '继续信任导师，但要求一起调查');
    assert.deepEqual(createEmptyMemoryData().stateLedger.characters, {});
});

test('archived snapshots and deltas keep growth after reload and roll back without future knowledge', async () => {
    const originalFetch = globalThis.fetch;
    let turn = 1;
    const systems = [];
    globalThis.fetch = async (_url, options) => {
        systems.push(JSON.parse(options.body).messages[0].content);
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
            l0_summary: '苏晚明确说明了自己对导师的态度。', keywords: ['导师'],
            stateLedger: { characters: { 苏晚: { growth: [growth(turn === 1 ? '相信导师的判断' : '先核实命令再行动')] } } },
        }) } }] }), { status: 200 });
    };
    try {
        const memory = createEmptyMemoryData();
        for (turn = 1; turn <= 2; turn++) await summarizeSingleTurn(settings, memory, {
            startMessageId: (turn - 1) * 2, endMessageId: turn * 2 - 1, roundNumber: turn,
            dialogueText: '苏晚与导师交谈。', shouldCommit: () => true,
        });
        const loaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
        assert.ok(loaded.archivePool[1].postStateDelta);
        assert.equal(resolveStateLedgerAfterEntry(loaded, loaded.archivePool[1]).characters.苏晚.growth[0].sourceRound, 2);
        rollbackMemoryFromMessageIndex(loaded, 2);
        assert.equal(loaded.stateLedger.characters.苏晚.growth[0].state, '相信导师的判断');
        assert.equal(systems.length, 2);
        for (const system of systems) assert.match(system, /角色成长/);
    } finally { globalThis.fetch = originalFetch; }
});

test('随总结、独立提取、正文状态块各使用同一份人物和知情规则，内部旧安排不送进提取请求', async t => {
    const turn = { roundNumber: 1, startMessageId: 0, endMessageId: 1, dialogueText: '苏晚收到核账安排。', shouldCommit: () => true };
    const memory = createEmptyMemoryData();
    memory.stateLedger.characters = { 苏晚: actor({ present: true }), 林舟: actor({ present: true }) };
    memory.stateLedger.characters.苏晚.hiddenExperienceIds = ['旧案已删'];
    memory.stateLedger.todosAndPromises = [{ id: 'check', text: '周五核账', ownerId: '林舟', participantIds: ['苏晚'],
        viewerPlans: { 苏晚: { text: '周三核账' } }, status: 'cancelled' }];
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests.push(JSON.parse(options.body).messages);
        const response = requests.length === 1 ? { version: 1, baseRound: 0, changes: {} }
            : { l0_summary: turn.dialogueText, keywords: ['核账'], stateLedger: { characters: {} } };
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(response) } }] }));
    });
    await extractStateChanges(settings, memory.stateLedger, turn, { baseRound: 0 });
    await summarizeSingleTurn({ ...settings, stateUpdateMode: 'with_summary' }, memory, turn);
    assert.equal(requests.length, 2);
    for (const messages of requests) {
        const snapshot = messages.find(message => message.role === 'user').content;
        assert.match(snapshot, /周五核账/);
        assert.doesNotMatch(snapshot, /viewerPlans|周三核账|hiddenExperienceIds|旧案已删/);
    }
    const systems = requests.map(messages => messages[0].content).concat(buildStateUpdateInstruction(0, true, settings));
    for (const system of systems) {
        assert.equal(system.split(characterWritingRules(settings)).length, 2);
        assert.equal(system.split(TODO_RULES).length, 2);
        for (const rule of ['场外填 false', '玩家也要写 present: true', '变化时写回全部仍有效的称呼', '仅全部失效时填空字符串',
            '续写保留最初发生的时地', '改用本人获知新信息的时地', '收到不等于读过', '重复总结、回忆、讨论同一事件',
            '变更安排用 planAwareIds', '结算结果用 statusAwareIds', '"status":"pending"']) assert.ok(system.includes(rule), rule);
        assert.doesNotMatch(system, /"completed"\s*:\s*false|viewerPlans|addressingEvidence|locationEvidence/);
    }
});

test('independent extraction and the embedded response protocol use the same growth schema', async () => {
    const originalFetch = globalThis.fetch;
    const payload = patch({ 苏晚: { growth: [growth()] } }, 3);
    let requests = 0;
    globalThis.fetch = async (_url, options) => {
        requests++;
        const system = JSON.parse(options.body).messages[0].content;
        assert.match(system, /growth/);
        assert.match(system, /experiences/);
        assert.match(system, /对后续剧情有持续作用/);
        assert.doesNotMatch(system, /addressingEvidence|locationEvidence/);
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }), { status: 200 });
    };
    try {
        const ledger = await extractStateChanges(settings, {}, { dialogueText: '明确的新态度', roundNumber: 4 }, { baseRound: 3 });
        assert.equal(ledger.characters.苏晚.growth[0].sourceRound, 4);
        assert.equal(requests, 1);
        const main = readMainResponseState('正文<suwei_state>' + JSON.stringify(payload) + '</suwei_state>');
        assert.equal(applyStateChanges({}, main, 4).characters.苏晚.growth[0].sourceRound, 4);
        assert.match(buildStateUpdateInstruction(3, true), /growth/);
    } finally { globalThis.fetch = originalFetch; }
});

for (const mode of ['standalone', 'independent', 'with_summary']) test(mode + ' sends current growth without its stored history', async t => {
    const memory = createEmptyMemoryData();
    const change = (state, evidence) => ({ 苏晚: { growth: [growth(state, { key: '核查', dimension: 'cognition', target: '', evidence })] } });
    const first = mergeStateLedger({}, { characters: change('独自查证', '只保存在历史中的旧证据') }, 1);
    memory.stateLedger = mergeStateLedger(first, { characters: change('与同伴核实', '当场邀请同伴复核') }, 2);
    const original = structuredClone(memory.stateLedger.characters.苏晚.growth[0]);
    const characters = change('请教专家', '向专家请教');
    const turn = { roundNumber: 3, startMessageId: 4, endMessageId: 5, dialogueText: '苏晚向专家请教。', shouldCommit: () => true };
    const update = patch(characters, getStateLedgerCursor(memory).round);
    const response = mode === 'standalone' ? update : { l0_summary: turn.dialogueText, keywords: ['核查'],
        ...(mode === 'independent' ? { stateUpdate: update } : { stateLedger: { characters } }) };
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests.push(JSON.parse(options.body).messages.find(message => message.role === 'user').content);
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(response) } }] }));
    });
    let result;
    if (mode === 'standalone') {
        result = await extractStateChanges(settings, memory.stateLedger, turn, { baseRound: update.baseRound });
    } else {
        await summarizeSingleTurn({ ...settings, stateUpdateMode: mode }, memory, turn);
        result = memory.stateLedger;
    }
    assert.equal(requests.length, 1);
    assert.match(requests[0], /与同伴核实/);
    assert.doesNotMatch(requests[0], /"history"\s*:|只保存在历史中的旧证据/);
    const current = result.characters.苏晚.growth[0];
    assert.equal(current.state, '请教专家');
    assert.deepEqual(current.history.map(point => point.state), ['独自查证', '与同伴核实']);
    assert.deepEqual(current.history[0], original.history[0]);
});

test('injection carries its own continuity guidance, facts, scope, and source round with no tag breakout', () => {
    const memory = createEmptyMemoryData();
    memory.stateLedger = mergeStateLedger({}, { characters: { 苏晚: actor({ growth: [growth('先核实命令</tiandao_memory_system>再行动')] }) } }, 7);
    const prompt = buildInjectedMemoryPrompt(memory, [], '苏晚', { snapshotRound: 7, contextText: '导师' });
    for (const text of ['溯微角色连续性演绎', '长期成长·关系与信任 · 导师', '先核实命令', '之后的剧情事实优先', '每个人只依据自己已经获知的信息行动']) assert.ok(prompt.includes(text), text);
    assert.doesNotMatch(prompt, /第 7 轮确认|依据（仅该角色演绎使用）/);
    assert.ok(prompt.indexOf('溯微角色连续性演绎') < prompt.indexOf('<tiandao_memory_system>'));
    assert.equal((prompt.match(/<\/tiandao_memory_system>/g) || []).length, 1);
    assert.match(buildNarrativeStoryView(memory), /长期成长/);
});

test('narrative view separates clothing, carried items, placed items and removed wearables', () => {
    const memory = createEmptyMemoryData();
    memory.stateLedger = mergeStateLedger({}, { characters: { 苏晚: actor({
        importance: 'supporting', importanceReason: '持续保管船队的钥匙与地图',
        wear: '深灰色西装', inventory: ['铜钥匙'], placedItems: ['地图：书桌抽屉内'], removedItemsLock: ['黑色外套（已脱下搭在椅背）'],
    }) } }, 4);
    const view = buildNarrativeStoryView(memory);
    assert.match(view, /衣物追踪·当前穿着: 深灰色西装/);
    assert.match(view, /物品追踪·随身: 铜钥匙/);
    assert.match(view, /物品追踪·放置位置: 地图：书桌抽屉内/);
    assert.match(view, /已脱下\/摘下记录: 黑色外套/);
    assert.doesNotMatch(view, /物品追踪·随身: [^\n]*地图/);
    assert.doesNotMatch(view, /物品追踪·随身: [^\n]*黑色外套/);
});

test('history places the growth snapshot before newer raw changes and excludes a discarded future reply', () => {
    const memory = createEmptyMemoryData();
    advance(memory, 1, { 苏晚: { growth: [growth('相信导师')] } });
    advance(memory, 2, { 苏晚: { growth: [growth('怀疑导师')] } });
    const chat = [
        { is_user: true, mes: '问起导师' }, { is_user: false, mes: '她说自己相信导师。' },
        { is_user: true, mes: '发生变故' }, { is_user: false, mes: '她要求核实命令。' },
        { is_user: true, mes: '导师拿出证据' }, { is_user: false, mes: '她重新开始信任导师。' },
    ];
    const plan = buildChatHistoryReplacement(memory, chat, chat, { ...settings, autoHideOldMessages: false }, [], '苏晚');
    assert.match(plan.text, /怀疑导师[\s\S]*她重新开始信任导师/);
    const swipe = buildChatHistoryReplacement(memory, chat.slice(0, 4), chat.slice(0, 3), { ...settings, autoHideOldMessages: false }, [], '苏晚', { generationType: 'swipe' });
    assert.doesNotMatch(swipe.text, /怀疑导师/);
    assert.match(swipe.text, /长期成长·关系与信任 · 导师: 相信导师/);
});

for (const finalSnapshot of [false, true]) test('deleting a growth event restores surviving beliefs and rebases evidence in ' + (finalSnapshot ? 'snapshots' : 'deltas'), () => {
    const memory = createEmptyMemoryData();
    const chat = [];
    for (let round = 1; round <= 3; round++) {
        chat.push({ is_user: true, mes: '输入' + round }, { is_user: false, mes: '剧情' + round });
        advance(memory, round, { 苏晚: { growth: round === 3
            ? [growth('遇事会自己查证', { dimension: 'cognition', key: '独立判断', target: '', evidence: '主动提出查阅卷宗并自己完成核实。' })]
            : [growth(round === 1 ? '相信导师' : '怀疑导师')] } });
        const live = memory.stateSync.entries.at(-1);
        const storage = round === 1 || (round === 3 && finalSnapshot)
            ? { postStateSnapshot: structuredClone(memory.stateLedger) } : { postStateDelta: structuredClone(live.postStateDelta) };
        const item = { id: 'archive-' + round, level: 0, roundRange: String(round), startMessageId: round * 2 - 2,
            endMessageId: round * 2 - 1, text: '剧情' + round, ...storage };
        memory.archivePool.push(item); memory.levels[0].push(item);
        memory.lastProcessedMessageId = item.endMessageId; memory.lastProcessedRound = round;
    }
    memory.stateSync = null;
    const before = buildChatMessageFingerprint(chat);
    chat.splice(2, 2);
    reconcileMemoryAfterMessageDeletion(memory, chat, before, buildChatMessageFingerprint(chat));
    const loaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
    const facts = loaded.stateLedger.characters.苏晚.growth;
    assert.equal(facts.find(item => item.dimension === 'relationship').state, '相信导师');
    assert.equal(facts.find(item => item.dimension === 'relationship').sourceRound, 1);
    assert.equal(facts.find(item => item.dimension === 'cognition').sourceRound, 2);
    const restored = resolveStateLedgerAfterEntry(loaded, loaded.archivePool.at(-1));
    assert.deepEqual(restored.characters.苏晚.growth, facts);
    const prompt = buildInjectedMemoryPrompt(loaded, [], '苏晚', { contextText: '导师' });
    assert.match(prompt, /相信导师/);
    assert.doesNotMatch(prompt, /怀疑导师/);
});

test('an incidental classification cannot be undone by an omitted field on the same actor alias', () => {
    const ledger = mergeStateLedger({}, { characters: { 苏晚: actor({ aliases: ['苏小姐'] }) } }, 1);
    const full = mergeStateLedger(ledger, { characters: { 苏晚: { importance: 'incidental' }, 苏小姐: { location: '门口' } } }, 2);
    const incremental = applyStateChanges(ledger, patch({ 苏晚: { importance: 'incidental' }, 苏小姐: { location: '门口' } }), 2);
    for (const next of [full, incremental]) assert.deepEqual(Object.keys(next.characters), []);
});

test('a legacy delta cannot resurrect an anonymous background actor after normalization or rollback', () => {
    const memory = createEmptyMemoryData();
    const first = { id: 'first', level: 0, roundRange: '1', startMessageId: 0, endMessageId: 1, text: '来到门口',
        postStateSnapshot: { characters: { 苏晚: actor() }, todosAndPromises: [] } };
    const second = { id: 'second', level: 0, roundRange: '2', startMessageId: 2, endMessageId: 3, text: '路人走过',
        postStateDelta: { t: 'o', v: { characters: { t: 'o', v: { 路人: { t: 'v', v: actor() } } } } } };
    memory.archivePool = [first, second]; memory.levels[0] = [first, second];
    normalizeMemoryData(memory);
    assert.equal(resolveStateLedgerAfterEntry(memory, second).characters.路人, undefined);
    assert.doesNotMatch(buildInjectedMemoryPrompt({ stateLedger: resolveStateLedgerAfterEntry(memory, second) }), /【路人】/);
});

test('a combined independent L0 returns growth in the existing single request', async () => {
    const memory = createEmptyMemoryData();
    const originalFetch = globalThis.fetch;
    let requests = 0;
    globalThis.fetch = async (_url, options) => {
        requests++;
        const system = JSON.parse(options.body).messages[0].content;
        assert.match(system, /stateUpdate/); assert.match(system, /角色成长/);
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
            l0_summary: '苏晚决定先核实命令。', keywords: ['命令'], stateUpdate: patch({ 苏晚: { growth: [growth()] } }),
        }) } }] }), { status: 200 });
    };
    try {
        await summarizeSingleTurn({ ...settings, stateUpdateMode: 'independent' }, memory, {
            roundNumber: 1, startMessageId: 0, endMessageId: 1, dialogueText: '苏晚明确表示会先核实。', shouldCommit: () => true,
        });
        assert.equal(requests, 1);
        assert.equal(memory.stateLedger.characters.苏晚.growth[0].sourceRound, 1);
        assert.equal(memory.archivePool[0].postStateSnapshot.characters.苏晚.growth[0].sourceRound, 1);
    } finally { globalThis.fetch = originalFetch; }
});


test('off-screen supporting relatives retain durable location facts and identity continuity', () => {
    const ledger = mergeStateLedger({}, { characters: {
        母亲: actor({ importance: 'supporting', importanceReason: '主角的母亲；原文明示居住香港，后续家庭线会引用', named: false,
            location: '香港', locationEvidence: '母亲一直住在香港。' }),
    } }, 3);
    assert.ok(ledger.characters.母亲, 'a durable off-screen relationship is retained');
    assert.equal(ledger.characters.母亲.location, '香港');
    assert.equal(ledger.characters.母亲.locationRound, 3);

    const prompt = buildInjectedMemoryPrompt({ stateLedger: ledger }, [], '母亲', { snapshotRound: 3 });
    assert.match(prompt, /母亲/);
    assert.match(prompt, /香港/);
    assert.doesNotMatch(prompt, /母亲一直住在香港/);
    assert.doesNotMatch(buildInjectedMemoryPrompt({ stateLedger: ledger }, [], '', { snapshotRound: 3 }), /香港/);
});

test('planned travel and omitted forms of address preserve earlier facts until an explicit update', () => {
    let ledger = mergeStateLedger({}, { characters: {
        少爷: actor({ importance: 'core', importanceReason: '持续主线人物',
            location: '香港', locationEvidence: '少爷目前住在香港。',
            addressing: '少爷自称「本少爷」；手下阿策称少爷「少爷」',
            addressingEvidence: '阿策说：「少爷，车已备好。」' }),
    } }, 5);
    assert.equal(ledger.characters.少爷.locationRound, 5);
    assert.equal(ledger.characters.少爷.addressingRound, 5);

    ledger = mergeStateLedger(ledger, { characters: {
        少爷: { location: '计划前往台湾' },
    } }, 30);
    assert.equal(ledger.characters.少爷.location, '香港');
    assert.equal(ledger.characters.少爷.addressing, '少爷自称「本少爷」；手下阿策称少爷「少爷」');
    assert.equal(ledger.characters.少爷.locationRound, 5);
    assert.equal(ledger.characters.少爷.addressingRound, 5);

    ledger = mergeStateLedger(ledger, { characters: {
        少爷: { location: '台湾', locationEvidence: '他已搬到台湾定居。',
            addressing: '少爷改为自称「老子」；阿策改称其「家主」',
            addressingEvidence: '阿策改口道：「家主，车已备好。」' },
    } }, 31);
    assert.equal(ledger.characters.少爷.location, '台湾');
    assert.equal(ledger.characters.少爷.locationRound, 31);
    assert.equal(ledger.characters.少爷.addressing, '少爷改为自称「老子」；阿策改称其「家主」');
    assert.equal(ledger.characters.少爷.addressingRound, 31);

    const prompt = buildInjectedMemoryPrompt({ stateLedger: ledger }, [], '少爷', { snapshotRound: 31 });
    assert.match(prompt, /稳定自称\/关系称呼/);
    assert.match(prompt, /最近一次有依据/);
    const view = buildNarrativeStoryView({ stateLedger: ledger });
    assert.match(view, /台湾/);
    assert.match(view, /老子/);
});

test('location and addressing summaries do not retain legacy private quotes or reveal them to a different actor', () => {
    const initial = mergeStateLedger({}, { characters: { 苏晚: actor({ importance: 'core', importanceReason: '主线人物',
        location: '北城', locationEvidence: '苏晚抵达北城。', addressing: '苏晚称沈舟「先生」',
        addressingEvidence: '苏晚说：「先生，走吧。」' }) } }, 1, ['苏晚抵达北城。', '苏晚说：「先生，走吧。」']);
    const updated = mergeStateLedger(initial, { characters: { 苏晚: { location: '密室', locationEvidence: '苏晚进入密室。',
        addressing: '苏晚改称沈舟「叛徒」', addressingEvidence: '苏晚低声说：「叛徒。」' } } }, 2,
    ['公开：苏晚仍在北城。<private>苏晚进入密室。</private>', '公开：苏晚称沈舟「先生」。<think>苏晚低声说：「叛徒。」</think>']);
    assert.equal(updated.characters.苏晚.location, '密室');
    assert.equal(updated.characters.苏晚.addressing, '苏晚改称沈舟「叛徒」');
    assert.equal(updated.characters.苏晚.locationRound, 2);
    assert.equal(updated.characters.苏晚.addressingRound, 2);
    assert.doesNotMatch(JSON.stringify(updated), /locationEvidence|addressingEvidence|苏晚进入密室|苏晚低声说/);
    assert.doesNotMatch(buildInjectedMemoryPrompt({ stateLedger: updated }, [], '沈舟'), /密室|叛徒/);
});

for (const mode of ['full', 'incremental']) test(mode + ' preserves accumulated growth beyond 100 while applying only the current command', () => {
    const apply = (previous, characters, round) => mode === 'full'
        ? mergeStateLedger(previous, { characters }, round)
        : applyStateChanges(previous, patch(characters), round);
    const first = apply({}, { 苏晚: { growth: growthSeries(100) }, 沈砚: {} }, 1);
    const second = apply(first, { 苏晚: { growth: growthSeries(25, 100) } }, 2);
    const facts = second.characters.苏晚.growth;
    assert.equal(facts.length, 125);
    assert.deepEqual(facts.slice(0, 100), first.characters.苏晚.growth);
    assert.ok(facts.slice(100).every(entry => entry.sourceRound === 2));
    for (const characters of [{}, { 苏晚: { location: '码头' } }, { 苏晚: { growth: [] } }]) {
        assert.deepEqual(apply(second, characters, 3).characters.苏晚.growth, facts);
    }
    const last = facts.at(-1);
    const update = { ...last, state: '查证后愿意改变判断', evidence: '看过新证据后明确修正了结论。', sourceRound: 999 };
    const third = apply(second, { 苏晚: { growth: [update], growthRemove: [growthSelector(facts[120])] } }, 3);
    assert.equal(third.characters.苏晚.growth.length, 124);
    assert.deepEqual(third.characters.苏晚.growth.slice(0, -1), facts.filter((_, index) => index !== 120).slice(0, -1));
    assert.deepEqual(third.characters.苏晚.growth.at(-1), {
        ...last, state: update.state, sourceRound: 3, before: last.state,
        history: [{ state: last.state, sourceRound: 2 }],
    });
    const fourth = apply(third, { 苏晚: { growthRemove: [growthSelector(last)] } }, 4);
    assert.deepEqual(fourth.characters.苏晚.growth, third.characters.苏晚.growth.slice(0, -1));
    const loaded = createEmptyMemoryData();
    loaded.stateLedger = JSON.parse(JSON.stringify(fourth));
    assert.deepEqual(normalizeMemoryData(loaded).stateLedger.characters.苏晚.growth, fourth.characters.苏晚.growth);
    assert.equal(second.characters.苏晚.growth.length, 125);
});

for (const mode of ['full', 'incremental']) test(mode + ' rejects a 101-entry growth command before any character update commits', () => {
    const apply = (previous, characters, round) => mode === 'full'
        ? mergeStateLedger(previous, { characters }, round)
        : applyStateChanges(previous, patch(characters), round);
    const first = apply({}, { 苏晚: { growth: growthSeries(100) }, 沈砚: {} }, 1);
    const previous = apply(first, { 苏晚: { growth: growthSeries(25, 100) } }, 2);
    const facts = previous.characters.苏晚.growth;
    const tail = growthSelector(facts.at(-1));
    const commands = [
        { growth: growthSeries(101, 200), growthRemove: [tail] },
        { growth: Array(101).fill(facts[0]), growthRemove: [tail] },
        { growth: [{ ...facts[0], state: '新判断' }], growthRemove: facts.slice(0, 101).map(growthSelector) },
        { growth: [{ ...facts[0], state: '新判断' }], growthRemove: Array(101).fill(tail) },
    ];
    const before = JSON.stringify(previous);
    for (const command of commands) {
        assert.throws(() => apply(previous, { 沈砚: { location: '码头' }, 苏晚: command }, 3), /100/);
        assert.equal(JSON.stringify(previous), before);
    }
});

test('accumulated growth survives live and archive delta replay, keyframes and tail rollback', () => {
    const memory = createEmptyMemoryData();
    const tail = growthSeries(1, 124)[0];
    const removed = growthSeries(1, 120)[0];
    const expected = new Map();
    for (let round = 1; round <= 22; round++) {
        const change = round === 1 ? { growth: growthSeries(100) }
            : round === 2 ? { growth: growthSeries(25, 100) }
                : round === 3 ? { growth: [{ ...tail, state: '愿意重新查证', evidence: '明确承诺重新核查。' }] }
                    : round === 4 ? { growthRemove: [growthSelector(removed)] } : { location: '地点' + round };
        advance(memory, round, { 苏晚: change });
        if ([1, 2, 3, 4, 20].includes(round)) expected.set(round, structuredClone(memory.stateLedger.characters.苏晚.growth));
        const live = memory.stateSync.entries.at(-1);
        const item = { id: 'large-growth-' + round, level: 0, roundRange: String(round),
            startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, text: '虚构成长记录' + round,
            ...(round === 1 || live.postStateSnapshot ? { postStateSnapshot: structuredClone(memory.stateLedger) }
                : { postStateDelta: structuredClone(live.postStateDelta) }),
        };
        memory.archivePool.push(item); memory.levels[0].push(item);
        memory.lastProcessedMessageId = item.endMessageId; memory.lastProcessedRound = round;
    }
    assert.equal(expected.get(2).length, 125);
    assert.equal(expected.get(4).length, 124);
    assert.ok(memory.stateSync.entries.find(item => item.round === 20).postStateSnapshot);
    assert.ok(memory.archivePool[1].postStateDelta);
    const loaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
    for (const [round, facts] of expected) {
        assert.deepEqual(getStateLedgerAtMessage(loaded, round * 2 - 1).ledger.characters.苏晚.growth, facts);
        assert.deepEqual(resolveStateLedgerAfterEntry(loaded, loaded.archivePool[round - 1]).characters.苏晚.growth, facts);
    }
    rollbackMemoryFromMessageIndex(loaded, 6);
    assert.deepEqual(loaded.stateLedger.characters.苏晚.growth, expected.get(3));
    rollbackMemoryFromMessageIndex(loaded, 4);
    assert.deepEqual(loaded.stateLedger.characters.苏晚.growth, expected.get(2));
    const archiveOnly = JSON.parse(JSON.stringify(memory));
    archiveOnly.stateSync = null;
    normalizeMemoryData(archiveOnly);
    rollbackMemoryFromMessageIndex(archiveOnly, 4);
    assert.deepEqual(archiveOnly.stateLedger.characters.苏晚.growth, expected.get(2));
});

test('all supported replacement delta paths retain more than 100 growth entries in live and archive replay', () => {
    const first = mergeStateLedger({}, { characters: { 苏晚: { growth: growthSeries(100) } } }, 1);
    const second = mergeStateLedger(first, { characters: { 苏晚: { growth: growthSeries(25, 100) } } }, 2);
    const deltas = [
        { t: 'v', v: second },
        { t: 'o', v: { characters: { t: 'v', v: second.characters } } },
        { t: 'o', v: { characters: { t: 'o', v: { 苏晚: { t: 'v', v: second.characters.苏晚 } } } } },
        { t: 'o', v: { characters: { t: 'o', v: { 苏晚: { t: 'o', v: { growth: { t: 'v', v: second.characters.苏晚.growth } } } } } } },
    ];
    for (const delta of deltas) {
        const memory = createEmptyMemoryData();
        memory.stateLedger = structuredClone(second);
        memory.stateSync = { version: 1, base: { round: 1, endMessageId: 1, ledger: structuredClone(first) },
            entries: [{ round: 2, endMessageId: 3, postStateDelta: structuredClone(delta) }], lastError: null };
        const entries = [
            { id: 'first', level: 0, roundRange: '1', startMessageId: 0, endMessageId: 1, text: '第一批成长', postStateSnapshot: structuredClone(first) },
            { id: 'second', level: 0, roundRange: '2', startMessageId: 2, endMessageId: 3, text: '第二批成长', postStateDelta: structuredClone(delta) },
        ];
        memory.archivePool = entries; memory.levels[0] = entries;
        const loaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
        assert.deepEqual(loaded.stateLedger.characters.苏晚.growth, second.characters.苏晚.growth);
        assert.deepEqual(resolveStateLedgerAfterEntry(loaded, loaded.archivePool[1]).characters.苏晚.growth, second.characters.苏晚.growth);
    }
});

for (const finalSnapshot of [false, true]) test('deleting a round rebases all accumulated growth in archive ' + (finalSnapshot ? 'snapshots' : 'deltas'), () => {
    const memory = createEmptyMemoryData();
    const chat = [];
    const tail = growthSeries(1, 124)[0];
    const deletedFact = growthSeries(1, 125)[0];
    const survivingFact = growthSeries(1, 126)[0];
    let established;
    for (let round = 1; round <= 4; round++) {
        chat.push({ is_user: true, mes: '虚构输入' + round }, { is_user: false, mes: '虚构剧情' + round });
        const change = round === 1 ? { growth: growthSeries(100) }
            : round === 2 ? { growth: growthSeries(25, 100) }
                : round === 3 ? { growth: [{ ...tail, state: '被删除轮次中的判断' }, deletedFact] }
                    : { growth: [survivingFact] };
        advance(memory, round, { 苏晚: change });
        if (round === 2) established = structuredClone(memory.stateLedger.characters.苏晚.growth);
        const live = memory.stateSync.entries.at(-1);
        const item = { id: 'large-rebase-' + round, level: 0, roundRange: String(round),
            startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, text: '虚构剧情' + round,
            ...(round === 1 || (round === 4 && finalSnapshot) ? { postStateSnapshot: structuredClone(memory.stateLedger) }
                : { postStateDelta: structuredClone(live.postStateDelta) }),
        };
        memory.archivePool.push(item); memory.levels[0].push(item);
        memory.lastProcessedMessageId = item.endMessageId; memory.lastProcessedRound = round;
    }
    memory.stateSync = null;
    const before = buildChatMessageFingerprint(chat);
    chat.splice(4, 2);
    reconcileMemoryAfterMessageDeletion(memory, chat, before, buildChatMessageFingerprint(chat));
    const loaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
    const facts = loaded.stateLedger.characters.苏晚.growth;
    assert.equal(facts.length, 126);
    assert.deepEqual(facts.slice(0, 125), established);
    assert.equal(facts.some(entry => entry.key === deletedFact.key), false);
    assert.deepEqual(facts.at(-1), { ...survivingFact, sourceRound: 3 });
    assert.deepEqual(resolveStateLedgerAfterEntry(loaded, loaded.archivePool.at(-1)).characters.苏晚.growth, facts);
});

for (const clearAll of [false, true]) for (const storageType of ['delta', 'snapshot', 'ledger', 'characters', 'character']) {
    test('deleting a growth removal round restores prior growth across ' + storageType + (clearAll ? ' after clearing all' : ' with a surviving later removal'), () => {
        const memory = createEmptyMemoryData(), chat = [];
        const belief = growth();
        const other = growth('保留独立判断', { key: '独立判断', dimension: 'cognition', target: '' });
        const added = growth('先核实消息来源', { key: '核实来源', dimension: 'values', target: '' });
        let established;
        for (let round = 1; round <= 4; round++) {
            chat.push({ is_user: true, mes: '虚构输入' + round }, { is_user: false, mes: '虚构剧情' + round });
            const change = round === 1 ? { growth: clearAll ? [belief] : [belief, other] }
                : round === 2 ? { growthRemove: [growthSelector(belief)] }
                    : round === 3 ? { growth: [added], ...(!clearAll ? { growthRemove: [growthSelector(other)] } : {}) }
                        : { location: '码头' };
            advance(memory, round, { 苏晚: change });
            if (round === 1) established = structuredClone(memory.stateLedger.characters.苏晚.growth[0]);
            const live = memory.stateSync.entries.at(-1);
            let storage = round === 1 ? { postStateSnapshot: structuredClone(memory.stateLedger) }
                : { postStateDelta: structuredClone(live.postStateDelta) };
            if (round === 3) {
                const ledger = structuredClone(memory.stateLedger);
                if (storageType === 'snapshot') storage = { postStateSnapshot: ledger };
                else if (storageType === 'ledger') storage = { postStateDelta: { t: 'v', v: ledger } };
                else if (storageType === 'characters') storage = { postStateDelta: { t: 'o', v: { characters: { t: 'v', v: ledger.characters } } } };
                else if (storageType === 'character') storage = { postStateDelta: { t: 'o', v: { characters: { t: 'o', v: { 苏晚: { t: 'v', v: ledger.characters.苏晚 } } } } } };
            }
            const item = { id: 'undo-growth-removal-' + round, level: 0, roundRange: String(round),
                startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, text: '虚构剧情' + round, ...storage };
            memory.archivePool.push(item); memory.levels[0].push(item);
            memory.lastProcessedMessageId = item.endMessageId; memory.lastProcessedRound = round;
        }
        memory.stateSync = null;
        const loaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
        const before = buildChatMessageFingerprint(chat);
        chat.splice(2, 2);
        reconcileMemoryAfterMessageDeletion(loaded, chat, before, buildChatMessageFingerprint(chat));
        const reloaded = normalizeMemoryData(JSON.parse(JSON.stringify(loaded)));
        const expected = [established, { ...normalizeGrowth([added])[0], sourceRound: 2 }];
        assert.deepEqual(reloaded.stateLedger.characters.苏晚.growth, expected);
        assert.deepEqual(resolveStateLedgerAfterEntry(reloaded, reloaded.archivePool[1]).characters.苏晚.growth, expected);
        assert.deepEqual(getStateLedgerAtMessage(reloaded, 3).ledger.characters.苏晚.growth, expected);
        rollbackMemoryFromMessageIndex(reloaded, 2);
        assert.deepEqual(reloaded.stateLedger.characters.苏晚.growth, clearAll ? [established]
            : [established, { ...normalizeGrowth([other])[0], sourceRound: 1 }]);
    });
}

for (const storageType of ['delta', 'snapshot', 'ledger', 'characters', 'character']) {
    test('surviving growth clear keeps only restored growth across ' + storageType, () => {
        const memory = createEmptyMemoryData(), chat = [];
        const belief = growth(), other = growth('独立查证', { key: '独立判断', dimension: 'cognition', target: '' });
        let expected;
        for (let round = 1; round <= 4; round++) {
            chat.push({ is_user: true, mes: '虚构输入' + round }, { is_user: false, mes: '虚构剧情' + round });
            advance(memory, round, { 苏晚: round === 1 ? { growth: [belief, other] }
                : round === 2 ? { growthRemove: [growthSelector(belief)] }
                    : round === 3 ? { growthRemove: [growthSelector(other)] } : { location: '码头' } });
            if (round === 1) expected = [structuredClone(memory.stateLedger.characters.苏晚.growth[0])];
            const ledger = structuredClone(memory.stateLedger), live = memory.stateSync.entries.at(-1);
            let storage = round === 1 ? { postStateSnapshot: ledger } : { postStateDelta: structuredClone(live.postStateDelta) };
            if (round === 3) {
                assert.equal(Object.hasOwn(ledger.characters.苏晚, 'growth'), false);
                if (storageType === 'snapshot') storage = { postStateSnapshot: ledger };
                else if (storageType === 'ledger') storage = { postStateDelta: { t: 'v', v: ledger } };
                else if (storageType === 'characters') storage = { postStateDelta: { t: 'o', v: { characters: { t: 'v', v: ledger.characters } } } };
                else if (storageType === 'character') storage = { postStateDelta: { t: 'o', v: { characters: { t: 'o', v: { 苏晚: { t: 'v', v: ledger.characters.苏晚 } } } } } };
            }
            const item = { id: 'growth-clear-' + round, level: 0, roundRange: String(round),
                startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, text: '虚构剧情' + round, ...storage };
            memory.archivePool.push(item); memory.levels[0].push(item);
            memory.lastProcessedMessageId = item.endMessageId; memory.lastProcessedRound = round;
        }
        memory.stateSync = null;
        const before = buildChatMessageFingerprint(chat);
        chat.splice(2, 2);
        reconcileMemoryAfterMessageDeletion(memory, chat, before, buildChatMessageFingerprint(chat));
        const loaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
        assert.deepEqual(loaded.stateLedger.characters.苏晚.growth, expected);
        assert.deepEqual(resolveStateLedgerAfterEntry(loaded, loaded.archivePool[1]).characters.苏晚.growth, expected);
        assert.deepEqual(getStateLedgerAtMessage(loaded, 3).ledger.characters.苏晚.growth, expected);
    });
}

for (const mode of ['full', 'incremental']) test(mode + ' growthRemove resolves stable targets and replaces only precise identities', () => {
    const apply = (previous, characters, round) => mode === 'full'
        ? mergeStateLedger(previous, { characters }, round)
        : applyStateChanges(previous, patch(characters), round);
    const initial = mergeStateLedger({}, { characters: {
        苏晚: actor({ aliases: ['苏小姐'], growth: [
            growth('先核实导师的命令', { target: '沈砚' }),
            growth('只服从已经核实的公开命令', { key: '公开命令', target: '沈砚' }),
            growth('信任姐姐', { target: '苏晴' }),
            growth('自己查证', { dimension: 'cognition', target: '' }),
            growth('旧重复判断', { key: '重复信任', target: '沈砚' }),
        ] }),
        沈砚: actor({ aliases: ['沈先生'], importance: 'supporting', importanceReason: '持续担任苏晚的导师' }), 苏晴: actor(),
    } }, 1);
    let next = apply(initial, { 苏小姐: {
        growthRemove: [growthSelector(growth('', { target: '沈先生' })),
            growthSelector(growth('', { key: '重复信任', target: '沈先生' }))],
        growth: [growth('愿意听取解释，但仍核实命令', { target: '沈先生', sourceRound: 999 })],
    } }, 3);
    assert.equal(next.characters.苏小姐, undefined);
    assert.equal(next.characters.苏晚.growth.length, 4);
    const replaced = next.characters.苏晚.growth.find(item => item.dimension === 'relationship'
        && item.target === '沈砚' && item.key === '对导师的信任');
    assert.equal(replaced.state, '愿意听取解释，但仍核实命令');
    assert.equal(replaced.sourceRound, 3);
    assert.deepEqual(next.characters.苏晚.growth.filter(item => item !== replaced), initial.characters.苏晚.growth.slice(1, 4));
    assert.equal(JSON.stringify(next).includes('growthRemove'), false);
    next = apply(next, { 苏晚: { growthRemove: [growthSelector(replaced)] } }, 4);
    assert.deepEqual(next.characters.苏晚.growth, initial.characters.苏晚.growth.slice(1, 4));
    const omitted = apply(next, { 苏晚: { location: '码头', growth: [] } }, 5);
    assert.deepEqual(omitted.characters.苏晚.growth, next.characters.苏晚.growth);
    const cleared = apply(omitted, { 苏晚: { growthRemove: omitted.characters.苏晚.growth.map(growthSelector) } }, 6);
    assert.equal(Object.hasOwn(cleared.characters.苏晚, 'growth'), false);
    assert.equal(Object.hasOwn(apply(cleared, { 苏晚: { growth: [] } }, 7).characters.苏晚, 'growth'), false);
    assert.equal(initial.characters.苏晚.growth.length, 5);
});

for (const mode of ['full', 'incremental']) test(mode + ' malformed growthRemove rejects the whole multi-character update atomically', () => {
    const previous = mergeStateLedger({}, { characters: { 苏晚: actor({ growth: [growth()] }), 沈砚: actor() } }, 1);
    const valid = growthSelector(previous.characters.苏晚.growth[0]);
    for (const invalid of [null, {}, '信任', [null], [{ key: valid.key, dimension: ['relationship'], target: '导师' }],
        [{ ...valid, target: '' }], [{ ...valid, target: 1 }], [{ ...valid, sourceRound: 99 }],
        [valid, { ...valid, dimension: 'unknown' }], Array(101).fill(valid)]) {
        const before = JSON.stringify(previous);
        const characters = { 沈砚: { location: '码头' }, 苏晚: { location: '码头', growthRemove: invalid } };
        assert.throws(() => mode === 'full'
            ? mergeStateLedger(previous, { characters }, 2)
            : applyStateChanges(previous, patch(characters), 2));
        assert.equal(JSON.stringify(previous), before);
    }
});

test('growthRemove survives live delta and keyframe reloads and rolls back deletions and replacements', () => {
    const memory = createEmptyMemoryData();
    const belief = growth('相信导师的判断');
    const judgment = growth('遇事独立查证', { key: '独立判断', dimension: 'cognition', target: '', evidence: '多次自行查阅卷宗核实。' });
    advance(memory, 1, { 苏晚: { growth: [belief, judgment] } });
    for (let round = 2; round <= 22; round++) {
        const change = round === 19
            ? { growthRemove: [growthSelector(belief)], growth: [growth('先核实命令再行动', { sourceRound: 999 })] }
            : round === 20 ? { growthRemove: [growthSelector(belief)] }
                : round === 21 ? { growthRemove: [growthSelector(judgment)] } : { location: '地点' + round };
        advance(memory, round, { 苏晚: change });
    }
    assert.ok(memory.stateSync.entries.find(item => item.round === 20).postStateSnapshot);
    assert.ok(memory.stateSync.entries.find(item => item.round === 21).postStateDelta);
    const loaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
    assert.equal(Object.hasOwn(loaded.stateLedger.characters.苏晚, 'growth'), false);
    assert.equal(getStateLedgerAtMessage(loaded, 35).ledger.characters.苏晚.growth[0].state, belief.state);
    const beforeDeletion = getStateLedgerAtMessage(loaded, 37).ledger.characters.苏晚.growth;
    assert.equal(beforeDeletion.find(item => item.dimension === 'relationship').sourceRound, 19);
    assert.deepEqual(getStateLedgerAtMessage(loaded, 39).ledger.characters.苏晚.growth.map(item => item.key), ['独立判断']);
    assert.equal(Object.hasOwn(getStateLedgerAtMessage(loaded, 41).ledger.characters.苏晚, 'growth'), false);

    const undoneClear = normalizeMemoryData(JSON.parse(JSON.stringify(loaded)));
    rollbackMemoryFromMessageIndex(undoneClear, 40);
    assert.deepEqual(undoneClear.stateLedger.characters.苏晚.growth.map(item => item.key), ['独立判断']);
    const undoneDelete = normalizeMemoryData(JSON.parse(JSON.stringify(loaded)));
    rollbackMemoryFromMessageIndex(undoneDelete, 38);
    assert.deepEqual(undoneDelete.stateLedger.characters.苏晚.growth, beforeDeletion);
    rollbackMemoryFromMessageIndex(loaded, 36);
    assert.equal(loaded.stateLedger.characters.苏晚.growth[0].state, belief.state);
    assert.equal(loaded.stateLedger.characters.苏晚.growth[0].sourceRound, 1);
    advance(loaded, 19, { 苏晚: { growth: [growth('愿意与导师共同调查')] } });
    assert.equal(loaded.stateLedger.characters.苏晚.growth.length, 2);
    assert.equal(loaded.stateLedger.characters.苏晚.growth[0].state, '愿意与导师共同调查');
    assert.equal(loaded.stateLedger.characters.苏晚.growth[0].sourceRound, 19);
});

for (const finalSnapshot of [false, true]) test('growthRemove archive ' + (finalSnapshot ? 'snapshots' : 'deltas') + ' reload and rollback retain exact survivors', () => {
    const memory = createEmptyMemoryData();
    const belief = growth();
    const judgment = growth('独立判断', { key: '独立判断', dimension: 'cognition', target: '' });
    for (let round = 1; round <= 3; round++) {
        advance(memory, round, { 苏晚: round === 1 ? { growth: [belief, judgment] }
            : { growthRemove: [growthSelector(round === 2 ? belief : judgment)] } });
        const live = memory.stateSync.entries.at(-1);
        const storage = round === 1 || (round === 3 && finalSnapshot)
            ? { postStateSnapshot: structuredClone(memory.stateLedger) }
            : { postStateDelta: structuredClone(live.postStateDelta) };
        const item = { id: 'growth-removal-' + round, level: 0, roundRange: String(round),
            startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, text: '成长状态变化', ...storage };
        memory.archivePool.push(item); memory.levels[0].push(item);
        memory.lastProcessedMessageId = item.endMessageId; memory.lastProcessedRound = round;
    }
    memory.stateSync = null;
    const loaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
    assert.equal(Object.hasOwn(resolveStateLedgerAfterEntry(loaded, loaded.archivePool.at(-1)).characters.苏晚, 'growth'), false);
    const previous = resolveStateLedgerAfterEntry(loaded, loaded.archivePool[1]).characters.苏晚.growth;
    assert.deepEqual(previous.map(item => item.key), ['独立判断']);
    assert.equal(previous[0].sourceRound, 1);
    rollbackMemoryFromMessageIndex(loaded, 4);
    assert.deepEqual(loaded.stateLedger.characters.苏晚.growth, previous);
    rollbackMemoryFromMessageIndex(loaded, 2);
    assert.deepEqual(loaded.stateLedger.characters.苏晚.growth.map(item => item.key), ['对导师的信任', '独立判断']);
});
