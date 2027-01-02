import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStateChanges, buildNarrativeStoryView, createEmptyMemoryData, DEFAULT_SETTINGS,
    extractStateChanges, getStateLedgerAtMessage, mergeStateLedger, recordStateLedger, rollbackLiveState,
    summarizeSingleTurn } from '../memory-engine.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { preparePromptHistory } from '../host-prompt.js';
import { readMainResponseState } from '../state-protocol.js';
import { buildLiveArchiveSource, getArchiveReadView } from '../live-archive.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { worldStoryRecords } from '../world-story.js';
import { renderNarrativeView } from '../narrative-view.js';
import { isTodoActive, isTodoOverdue } from '../todo-memory.js';

const settings = { ...DEFAULT_SETTINGS, sceneMemory: true, narrativeMemory: true, worldMode: 'review',
    autoHideOldMessages: false, enableRetrieval: false, useEmbeddingApi: false, summaryRetryCount: 0,
    apiKey: 'fixture', model: 'fixture', apiUrl: 'https://fixture.invalid/v1' };
const chat = (...lines) => lines.map((mes, index) => ({ is_user: index % 2 === 0, mes, index }));
const turn = n => ({ roundNumber: n, startMessageId: 2*n-2, endMessageId: 2*n-1, roundRange: String(n) });
const plan = (memory, lines, options = {}, extra = {}) => {
    const story = chat(...lines);
    return buildChatHistoryReplacement(memory, story, story, { ...settings, ...extra }, [], '阿青',
        { generationType: 'normal', ...options });
};
const injected = (result, kind) => result.injections.filter(row => row.kind === kind).map(row => row.text).join('\n');
const clue = fields => ({ kind: 'clue', name: '铜印', topic: '下落', state: '铜印遗失', status: 'active',
    people: [], places: [], tags: [], visibility: 'public', evidence: '铜印遗失。', ...fields });
function advance(memory, n, changes, sourceText, archive = {}) {
    const ledger = applyStateChanges(memory.stateLedger, { version: 1, baseRound: n-1, changes }, n, sourceText);
    const archiveSource = buildLiveArchiveSource({ archive: { narrativeNotes: [], worldNotes: [], ...archive } }, settings, {
        ...turn(n), sourceText, characters: ledger.characters, storyTime: ledger.time, userName: '阿青',
    });
    assert.deepEqual(archiveSource.archiveIssues || [], []);
    assert.ok(recordStateLedger(memory, { ...turn(n), archiveSource }, ledger));
}
const repair = fields => ({ actor: '许沧澜', thread: '修船', activity: '买到了新船板', location: '芦荻港',
    time: '第1天', kind: 'observed', impact: 'routine', stage: 'active', visibility: 'observable',
    observable: '木料运抵船厂', evidence: '木料运抵船厂。', ...fields });
const voyage = () => ({ time: '第1天', characters: {
    阿青: { present: true, location: '客栈' },
    许沧澜: { present: false, location: '芦荻港', statusAndAction: '修补旧船', viewTarget: '密室钥匙' },
}, todosAndPromises: [
    { text: '交付渡船', due: '第4天', ownerId: '许沧澜', awareIds: ['阿青'] },
    { text: '调查幕后船主', ownerId: '许沧澜' },
] });

for (const scopedLedger of [true, false]) test('修船事务跨三种更新方式保留，公开和私密资料分流，按场景加载=' + scopedLedger, async t => {
    const memory = createEmptyMemoryData();
    memory.stateLedger = voyage();
    const prior = repair({ id: 'earlier', decision: 'accepted', goal: { target: '恢复航线', motive: '寻找失散的弟弟', status: 'active' } });
    const future = repair({ id: 'later', thread: '未来线索', decision: 'accepted', time: '第4天', activity: '发现新船坞' });
    const archive = [prior, future].map((note, i) => ({ ...turn(i+1), level: 0, id: 'L0_' + i, worldNotes: [note] }));
    memory.archivePool = [archive[0]];
    const dialogueText = '三天过去了，阿青依旧留在客栈。';
    const input = { ...turn(2), userName: '阿青', dialogueText, allowWorldSimulation: true, shouldCommit: () => true };
    const lines = ['等一会。', '夜色深了。', dialogueText];
    const main = options => plan(memory, lines, options, { scopedLedger, stateUpdateMode: 'main_response' });
    const before = structuredClone(memory);
    const publicPrompt = main({}).text;
    assert.match(publicPrompt, /世界人物基准/);
    assert.match(publicPrompt, /第4天/);
    assert.doesNotMatch(publicPrompt, /寻找失散的弟弟|调查幕后船主|密室钥匙|木料运抵船厂|买到了新船板/);
    for (const generationType of ['quiet', 'impersonate', 'regenerate']) {
        assert.doesNotMatch(main({ generationType }).text, /世界人物基准/);
    }
    assert.deepEqual(memory, before);
    const requests = [];
    const proposal = repair({ kind: 'proposed', evidence: '三天过去了', time: '第4天',
        visibility: 'hidden', observable: '', activity: '还需一块木板' });
    const payload = { version: 1, baseRound: 1, changes: { time: '第4天' }, archive: { narrativeNotes: [], worldNotes: [proposal] } };
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests.push(JSON.parse(options.body).messages.map(message => message.content).join('\n'));
        const content = JSON.stringify(requests.length === 1 ? payload : { l0_summary: dialogueText, keywords: [],
            stateLedger: { time: '第4天', characters: {}, archive: { narrativeNotes: [] } }, worldNotes: [proposal] });
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    const independent = await extractStateChanges({ ...settings, scopedLedger, stateUpdateMode: 'independent' },
        memory.stateLedger, input, { includeArchive: true, allowWorldSimulation: true, baseRound: 1, priorArchive: archive });
    assert.equal(independent.archiveSource.worldNotes[0].decision, 'pending');
    const summary = await summarizeSingleTurn({ ...settings, scopedLedger }, memory, input);
    assert.equal(summary.worldNotes[0].decision, 'pending');
    assert.equal(requests.length, 2);
    for (const prompt of [publicPrompt, ...requests]) {
        for (const word of ['worldNotes', '世界人物基准', '许沧澜', '芦荻港', '修补旧船', '交付渡船', '第4天']) assert.ok(prompt.includes(word), word);
    }
    for (const prompt of requests) {
        for (const word of ['调查幕后船主', '寻找失散的弟弟', '买到了新船板', '长跳复查']) assert.ok(prompt.includes(word), word);
        assert.doesNotMatch(prompt, /发现新船坞/);
    }
    assert.doesNotMatch(JSON.stringify(memory.stateLedger), /还需一块木板/);
    const live = createEmptyMemoryData();
    live.stateLedger = voyage();
    const entry = { ...turn(2), archiveSource: independent.archiveSource };
    assert.equal(recordStateLedger(live, entry, independent.ledger), true);
    assert.equal(recordStateLedger(live, entry, independent.ledger), false);
    assert.equal(worldStoryRecords(getArchiveReadView(live)).length, 1);
    assert.ok(rollbackLiveState(live, 2));
    assert.equal(live.stateLedger.time, '第1天');
    assert.deepEqual(worldStoryRecords(getArchiveReadView(live)), []);
});

function sceneFixture() {
    const memory = createEmptyMemoryData();
    memory.stateLedger = voyage();
    memory.stateLedger.time = '第3天';
    memory.stateLedger.characters.阿舟 = { present: true, location: '客栈', inventory: ['铜印：随身'] };
    const news = (text, audience) => repair({ id: text, thread: text, observable: text, knownAt: '第2天',
        occurredAt: '第1天', decision: 'accepted', channel: '驿报', ...audience });
    memory.lastProcessedMessageId = 1;
    memory.lastProcessedRound = 1;
    memory.archivePool = [{ ...turn(1), level: 0, id: 'L0_1', worldNotes: [
        news('开市消息', { knownIn: ['客栈'] }), news('停航消息', { knownIn: ['芦荻港'] }), news('改道消息', { knownBy: ['阿舟'] }),
    ], narrativeNotes: [clue({ state: '待核验', evidence: '只有带上铜印，才可核验。', trigger: { items: ['铜印'] } })] }];
    return memory;
}

function checkScene(result, port, recipient, query) {
    const world = injected(result, 'world');
    assert.equal(world.includes('开市消息'), port === false, query);
    assert.equal(world.includes('停航消息'), port === true, query);
    assert.equal(world.includes('改道消息'), recipient, query);
    assert.equal(injected(result, 'narrative').includes('伏笔'), recipient, query);
}

test('离场、引语、切镜和重返按顺序临时改变收件人、地域和随身物伏笔，不改原账本', () => {
    const memory = sceneFixture(), before = structuredClone(memory);
    for (const [query, port, recipient] of [
        ['我留在客栈。阿舟独自走进芦荻港。', false, false],
        ['阿舟离开了。', false, false], ['阿舟说：“昨夜我走进芦荻港。”', false, true],
        ['阿舟说：‘阿舟离开了。’', false, true], ['如果明天我走进芦荻港呢？', false, true],
        ['我和阿舟一起走进芦荻港。', true, true], ['我独自走进芦荻港。', true, false],
        ['阿舟走进芦荻港。镜头切到阿舟。', true, true], ['阿舟走进芦荻港。阿舟回来了。', false, true],
    ]) {
        const result = plan(memory, ['继续。', '我走进芦荻港，阿舟离开了。', query]);
        checkScene(result, port, recipient, query);
    }
    assert.deepEqual(memory, before);
});

for (const [query, port, recipient] of [
    ['阿舟留在客栈，我走进芦荻港。', true, false], ['我走进芦荻港，阿舟留在客栈。', true, false],
    ['阿舟先走进芦荻港，我走进芦荻港。', true, true], ['我走进芦荻港，阿舟也走进芦荻港。', true, true],
    ['阿舟留在客栈，我和阿舟一起走进芦荻港。', true, true],
    ['我独自走进听雨阁。', null, false], ['阿舟单独走进听雨阁。', false, false],
    ['阿舟留在客栈，我走进听雨阁。', null, false], ['我走进听雨阁，阿舟留在客栈。', null, false],
    ['我和阿舟一起走进听雨阁。', null, true], ['阿舟没有离开，我和阿舟一起走进芦荻港。', true, true],
    ['我不会独自走进芦荻港。', false, true], ['我不独自走进芦荻港。', false, true],
    ['假设阿青独自走进芦荻港。', false, true], ['据说阿青独自走进芦荻港。', false, true],
    ['我没有独自走进听雨阁。', false, true], ['如果我独自走进听雨阁呢？', false, true],
    ['听说阿舟独自走进听雨阁。', false, true], ['我说：“我独自走进听雨阁。”', false, true],
    ['阿舟独自走进听雨阁。镜头切到阿舟。', null, true],
    ['阿舟和我一起走进芦荻港。', true, true], ['阿舟与我一同抵达芦荻港。', true, true],
    ['阿舟留守客栈，我走进芦荻港。', true, false], ['我走进芦荻港，阿舟留守客栈。', true, false],
    ['阿舟走进听雨阁。', false, false], ['我独自走进芦荻港。阿舟走进听雨阁。', true, false],
    ['我和阿舟一起走进芦荻港。镜头切到阿青。', true, true],
    ['阿舟留在客栈，我走进芦荻港。镜头切到客栈。', false, true],
    ['阿舟留在客栈，我走进芦荻港。镜头切到芦荻港。', true, false],
    ['阿舟留守客栈，我没有走进芦荻港。', false, true],
    ['阿舟并没有走进听雨阁。', false, true], ['我独自进入沉思。', false, true],
    ['我打算和阿舟一起走进听雨阁。', false, true],
]) test('分队后重新核对地区、收件人和随身物 · ' + query, () => {
    const memory = sceneFixture(), before = structuredClone(memory);
    checkScene(plan(memory, ['继续。', '旧事。', query]), port, recipient, query);
    assert.deepEqual(memory, before);
});

test('分处两楼的留守与陌生目的地在发送和续写时都不沿用旧场景', () => {
    const memory = sceneFixture(), before = structuredClone(memory);
    const lines = ['继续。', '旧事。', '阿舟留在客栈。', '阿青走进听雨阁。'];
    checkScene(plan(memory, lines, { generationType: 'continue' }), null, false);
    checkScene(plan(memory, [...lines, '继续。']), null, false);
    checkScene(plan(memory, [...lines.slice(0, -1), '阿青没有走进听雨阁。', '继续。']), false, true);
    assert.deepEqual(memory, before);
});

test('续写按场景加载尾句明确到场的人物，不因私密、转述或单纯提及扩大加载范围', () => {
    const memory = sceneFixture(), before = structuredClone(memory);
    const build = tail => plan(memory, ['继续。', '旧事。', '继续。', tail],
        { generationType: 'continue' }, { scopedLedger: true });
    const loaded = tail => build(tail).characterCosts.map(item => item.name);
    assert.ok(loaded('许沧澜走进客栈。').includes('许沧澜'));
    for (const tail of ['<private>许沧澜走进客栈。</private>', '听说许沧澜走进客栈。', '提到了许沧澜。']) {
        assert.ok(!loaded(tail).includes('许沧澜'), tail);
    }
    assert.deepEqual(memory, before);
});

test('续写只用经宿主过滤的可见尾句判定转场，旧用户动作在前，尾楼档案和状态不提前生效', () => {
    const memory = sceneFixture();
    const next = structuredClone(memory.stateLedger);
    next.characters.尾楼人物 = { present: true };
    assert.ok(recordStateLedger(memory, turn(2), next));
    memory.archivePool.push({ ...turn(2), level: 0, id: 'L0_2', narrativeNotes: [
        clue({ topic: '秘密', state: '尾楼档案', evidence: '尾楼档案' }),
    ] });
    const before = structuredClone(memory);
    const move = '阿青独自走进芦荻港。';
    const lines = ['继续。', '旧事。', '我留在客栈。', move];
    const build = (mes, generationType = 'continue', fields = {}, process = text => text) => {
        const story = chat(...lines);
        Object.assign(story.at(-1), fields, { mes });
        const core = preparePromptHistory(story, process, generationType);
        return buildChatHistoryReplacement(memory, story, core, { ...settings, targetContentTags: 'story' }, [], '阿青',
            { generationType, sceneQuery: lines[2] });
    };
    const result = build('雨停了。', 'continue', {}, text => text === '雨停了。' ? move : text);
    checkScene(result, true, false, '宿主处理后的尾句');
    assert.equal(result.messages.at(-1).mes, move);
    assert.equal(result.messages.filter(row => row.mes === move).length, 1);
    assert.doesNotMatch(result.text, /尾楼人物|尾楼档案/);
    checkScene(build(move, 'continue', {}, text => text.replace(move, '')), false, true);
    for (const tail of ['<private><story>' + move + '</story></private>', '<think>' + move + '</think>',
        '<suwei_state>' + move + '</suwei_state>', move + '<story>天色如常。</story>']) {
        checkScene(build(tail), false, true, tail);
    }
    for (const fields of [{ visibility: 'private' }, { extra: { tool_invocations: [{}] } }, { extra: { tool_call_id: 'a' } }]) {
        checkScene(build(move, 'continue', fields), false, true);
    }
    checkScene(build(move, 'swipe'), false, true);
    const impersonate = build(move, 'impersonate');
    assert.equal(impersonate.messages.at(-1).mes, move);
    assert.doesNotMatch(impersonate.text, /尾楼人物|尾楼档案|世界进展/);
    for (const generationType of ['normal', 'regenerate']) {
        checkScene(plan(memory, lines.slice(0, -1), { generationType }), false, true);
    }
    assert.deepEqual(memory, before);
    assert.ok(rollbackLiveState(memory, 2));
    checkScene(plan(memory, [...lines, '继续。']), true, false);
});

test('逐轮离场 41 轮后按别名重逢，备份与 L0 重叠不重复，不凭空补共同经历', () => {
    const memory = createEmptyMemoryData(), lines = [];
    for (let n = 1; n <= 43; n++) {
        const changes = n === 1 ? { characters: { 阿青: { present: true, importance: 'core', importanceReason: '长期负责整修渡船' },
            阿舟: { present: true, aliases: ['舟哥'], importance: 'supporting', importanceReason: '承担后续修船工作',
                variables: { 体力: 42 }, statusAndAction: '正在斟茶' } } }
            : n === 2 ? { characters: { 阿舟: { present: false } } } : {};
        const text = n === 1 ? '阿青和阿舟一起修船。阿舟正在斟茶。' : n === 2 ? '阿舟离开了。' : '天色渐亮。';
        advance(memory, n, { ...changes, time: '第' + n + '天' }, text);
        lines.push('继续。', text);
    }
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'story')), 'story').memory;
    const meet = (options = {}) => plan(restored, [...lines, '久别重逢，我又见到舟哥。'], options, { scopedLedger: true, worldMode: 'off' });
    assert.doesNotMatch(injected(meet(), 'ledger'), /"体力":42/);
    const asZhou = injected(meet({ roleplayNames: ['舟哥'] }), 'ledger');
    assert.match(asZhou, /"体力":42/);
    assert.match(injected(meet(), 'reunion'), /上次分别记录在第 2 轮/);
    assert.doesNotMatch(injected(meet(), 'reunion'), /共同经历/);
    for (const text of [buildNarrativeStoryView(restored), asZhou]) {
        assert.match(text, /最后记录的行动（第 1 轮）: 正在斟茶/);
        assert.doesNotMatch(text, /当前行动: 正在斟茶/);
    }
    restored.archivePool = [1, 2].map(n => ({ ...turn(n), level: 0, text: lines[2*n-1],
        postStateSnapshot: getStateLedgerAtMessage(restored, 2*n-1).ledger }));
    const reunion = injected(meet(), 'reunion');
    assert.equal(reunion.match(/上次分别/g)?.length, 1);
    assert.match(reunion, /共同经历：阿青和阿舟一起修船/);
    advance(restored, 44, { characters: { 舟哥: { present: true, statusAndAction: '正在验船' } } }, '舟哥正在验船。');
    assert.match(buildNarrativeStoryView(restored), /当前行动: 正在验船/);
    assert.ok(rollbackLiveState(restored, 2));
    const earlier = plan(restored, [...lines.slice(0, 2), '我见到舟哥。']);
    assert.doesNotMatch(earlier.text, /上次分别|正在验船/);
    assert.equal(restored.stateLedger.characters.阿舟.present, true);
});

test('插叙保留在历史里，档案、生成与撤回均沿用最新发生的状态，反向证据进入复核', () => {
    const memory = createEmptyMemoryData(), lines = [];
    const lost = clue({ occurredAt: '第2天', evidence: '第2天铜印遗失。' });
    const found = clue({ occurredAt: '第5天', evidence: '第5天铜印已找回。', state: '铜印已找回', status: 'resolved' });
    for (const [i, note] of [lost, found, { ...lost, evidence: '回想第2天铜印遗失。' }].entries()) {
        advance(memory, i+1, { time: '第6天' }, note.evidence, { narrativeNotes: [note] });
        lines.push('继续。', note.evidence);
    }
    const html = renderNarrativeView({ ...memory, archivePool: getArchiveReadView(memory) }, { category: 'clue', query: '已解' });
    assert.match(html, /第5天 · 已解[\s\S]*铜印已找回[\s\S]*过往记录 · 2 条/);
    assert.equal(html.match(/第2天 · 未解/g)?.length, 2);
    assert.equal(getArchiveReadView(memory).at(-1).narrativeNotes[0].evidence, '回想第2天铜印遗失。');
    const current = () => injected(plan(memory, [...lines, '铜印下落如何？']), 'narrative');
    assert.match(current(), /已解决.*铜印已找回/);
    assert.ok(rollbackLiveState(memory, 4));
    lines.splice(4);
    assert.match(current(), /已解决.*铜印已找回/);
    const bad = { ...found, evidence: '第5天铜印尚未找回。' };
    const invalid = buildLiveArchiveSource({ archive: { narrativeNotes: [bad], worldNotes: [] } }, settings,
        { ...turn(3), sourceText: bad.evidence });
    assert.deepEqual(invalid.archiveIssues, ['narrativeNotes']);
    assert.ok(!invalid.processed.includes('narrativeNotes'));
});

test('预算充足或紧张都不展开离场人物的私有变量，保留扮演者变量和剧情线索的诊断明细', () => {
    const memory = createEmptyMemoryData(), characters = { 阿青: { present: true, importance: 'core',
        importanceReason: '负责追回铜印', variables: { 银钱: 43, 账目: '账'.repeat(1200) } } };
    for (let n = 1; n <= 30; n++) characters['远客' + n] = { present: false, importance: 'supporting',
        importanceReason: '与商队有持续联系', named: true,
        variables: Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['数值' + i, i+n])) };
    advance(memory, 1, { characters }, clue().evidence, { narrativeNotes: [clue()] });
    const before = structuredClone(memory);
    const generate = (contextSize, scopedLedger = false) => plan(memory, ['看一眼。', '铜印遗失。', '铜印下落如何？'],
        { contextSize }, { scopedLedger });
    const compact = generate(8192), expanded = generate(), small = generate(1024), scoped = generate(8192, true);
    assert.ok(compact.tokens <= compact.budget.inputTargetTokens);
    assert.equal(Object.keys(memory.stateLedger.characters).length, 31);
    for (const result of [compact, expanded, scoped]) {
        assert.deepEqual(result.characterCosts.filter(item => item.variableTokens).map(item => item.name), ['阿青']);
        assert.ok(injected(result, 'ledger').includes(JSON.stringify(characters.阿青.variables)));
        assert.doesNotMatch(injected(result, 'ledger'), /数值0|远客/);
        assert.match(injected(result, 'narrative'), /铜印遗失/);
        assert.ok(injected(result, 'world_director'));
        assert.equal(result.selection.find(item => item.kind === 'narrative').injected, true);
    }
    assert.equal(scoped.characterCosts.length, 1);
    assert.ok(small.retrieval.some(item => item.reason === '剧情脉络'));
    assert.ok(small.omitted.some(item => item.kind === 'narrative'));
    assert.equal(small.selection.find(item => item.kind === 'narrative').injected, false);
    assert.equal(injected(small, 'narrative'), '');
    assert.deepEqual(memory, before);
});

test('放置、取回、同名异物和漏报交出方只影响对应实物，回滚可还原归属', () => {
    const memory = createEmptyMemoryData();
    const original = { time: '第1天', characters: {
        阿青: { inventory: ['铜印（甲号）：真品', '铜印（乙号）：备用'], importance: 'core', importanceReason: '长期保管铜印' },
        白衣客: { canonicalName: '沈舟', aliases: ['阿舟'], inventory: [], importance: 'supporting', importanceReason: '负责接管并转交铜印' },
    }, todosAndPromises: [] };
    const update = (roundNumber, characters) => {
        const next = mergeStateLedger(memory.stateLedger, { characters }, roundNumber);
        assert.ok(recordStateLedger(memory, turn(roundNumber), next));
        return next.characters;
    };
    const first = update(1, original.characters);
    const placed = update(2, { 阿青: { inventory: ['铜印（乙号）：备用'], placedItems: ['铜印（甲号）：放在石桌上'] } });
    assert.deepEqual(placed.阿青.placedItems, ['铜印（甲号）：放在石桌上']);
    assert.deepEqual(placed.阿青.inventory, ['铜印（乙号）：备用']);
    const incomplete = update(3, { 阿舟: { inventory: ['铜印（甲号）：随身', '书信'] } });
    assert.deepEqual(incomplete.阿青.placedItems, placed.阿青.placedItems);
    assert.deepEqual(incomplete.白衣客.inventory, ['书信']);
    const taken = update(4, { 阿青: { placedItems: [] }, 沈舟: { inventory: ['铜印（甲号）：随身', '书信'] } });
    assert.deepEqual(taken.阿青.inventory, ['铜印（乙号）：备用']);
    assert.deepEqual(taken.白衣客.inventory, ['铜印（甲号）：随身', '书信']);
    assert.ok(rollbackLiveState(memory, 6));
    assert.deepEqual(memory.stateLedger.characters, incomplete);
    assert.ok(rollbackLiveState(memory, 2));
    assert.deepEqual(memory.stateLedger.characters, first);
});

test('未触发、历史补档、关闭推进均不采纳模型虚构的场外进展，同一轮同一触发只保留一次', () => {
    const propose = (evidence, allowWorldSimulation = true, worldMode = 'review') => {
        const suggestion = repair({ kind: 'proposed', visibility: 'hidden', observable: '', evidence });
        return buildLiveArchiveSource({ archive: { narrativeNotes: [], worldNotes: [suggestion, suggestion] } },
            { ...settings, worldMode }, { ...turn(1), sourceText: evidence, allowWorldSimulation,
                characters: voyage().characters, userName: '阿青', storyTime: '第4天' });
    };
    for (const text of ['继续。', '时间没有变化。', '如果三天过去了呢？', '现实中等了三天。']) {
        assert.equal(propose(text).worldNotes?.length || 0, 0, text);
    }
    assert.equal(propose('三天过去了。', false).worldNotes?.length || 0, 0);
    assert.equal(propose('三天过去了。', true, 'off').worldNotes?.length || 0, 0);
    const source = propose('三天过去了。');
    assert.equal(source.worldNotes.length, 1);
    assert.equal(source.worldNotes[0].decision, 'pending');
    assert.ok(source.processed.includes('worldNotes'));
    assert.equal(propose('木料运抵船厂。').worldNotes.length, 1);
    const evidence = '三天过去了。';
    const daily = repair({ kind: 'proposed', evidence });
    const mixed = buildLiveArchiveSource({ archive: { narrativeNotes: [], worldNotes: [daily, { ...daily, impact: 'major' }] } },
        { ...settings, worldMode: 'routine' }, { ...turn(1), sourceText: evidence, allowWorldSimulation: true,
            characters: voyage().characters, userName: '阿青' });
    assert.deepEqual(mixed.worldNotes.map(note => note.decision), ['pending']);
});

const dispatch = (evidence, fields = {}) => repair({ thread: '停航消息', activity: '寄出停航消息',
    observable: '停航消息', channel: '驿报', knownBy: ['阿舟'], evidence, ...fields });

test('寄出、在途、截获和仅仅提及不赋予收信人知情，本地也不自动公开，补送后才生效', () => {
    for (const ending of ['阿舟尚未收到。', '驿报仍在途中。', '驿报被截获。', '没有送达阿舟。', '阿舟收到了开市消息。', '']) {
        const memory = createEmptyMemoryData();
        const text = '许沧澜用驿报给阿舟寄出停航消息，' + ending;
        const characters = { ...voyage().characters, 阿舟: { present: true, location: '客栈' } };
        memory.stateLedger = { time: '第1天', characters, todosAndPromises: [] };
        advance(memory, 1, { time: '第3天' }, text, { worldNotes: [dispatch(text)] });
        const saved = getArchiveReadView(memory)[0].worldNotes[0];
        assert.equal(saved.decision, 'accepted');
        assert.equal(saved.activity, '寄出停航消息');
        assert.deepEqual(saved.knownBy, [], text);
        assert.deepEqual(saved.unconfirmedBy, ['阿舟']);
        const view = (extra = []) => injected(plan(memory, ['继续。', text, ...extra, '继续。']), 'world');
        assert.equal(view(), '', text);
        assert.equal(injected(plan(memory, ['继续。', text, '我独自走进芦荻港。']), 'world'), '');
        const delivered = '许沧澜补寄驿报，阿舟已收到停航消息。';
        advance(memory, 2, {}, delivered, { worldNotes: [dispatch(delivered)] });
        assert.match(view(['继续。', delivered]), /明确收件人：阿舟/);
        assert.equal(view(), '');
        assert.ok(rollbackLiveState(memory, 2));
        assert.equal(view(), '');
    }
});

test('同批驿报分收件人和地区核实，消息留在已确认范围，存档恢复不扩散', () => {
    const memory = createEmptyMemoryData();
    const text = '许沧澜用驿报寄出停航消息，阿舟已收到，阿岚没有收到，消息传到客栈，尚未传到芦荻港。';
    const characters = { ...voyage().characters, 阿舟: { present: true }, 阿岚: { present: true } };
    const letter = dispatch(text, { knownBy: ['阿舟', '阿岚'], knownIn: ['客栈', '芦荻港'] });
    memory.stateLedger = { time: '第1天', characters, todosAndPromises: [] };
    advance(memory, 1, { time: '第3天' }, text, { worldNotes: [letter] });
    const saved = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'story')), 'story').memory;
    const note = getArchiveReadView(saved)[0].worldNotes[0];
    assert.deepEqual(note.knownBy, ['阿舟']);
    assert.deepEqual(note.knownIn, ['客栈']);
    assert.deepEqual(note.unconfirmedBy, ['阿岚']);
    assert.deepEqual(note.unconfirmedIn, ['芦荻港']);
    const view = query => injected(plan(saved, ['继续。', text, query]), 'world');
    assert.match(view('继续。'), /明确收件人：阿舟.*传至地区：客栈/);
    assert.match(view('阿舟离开了。'), /传至地区：客栈/);
    assert.match(view('我和阿舟一起走进芦荻港。'), /明确收件人：阿舟/);
    assert.doesNotMatch(view('继续。'), /阿岚|传至地区：芦荻港/);
    assert.equal(view('我和阿岚一起走进芦荻港。阿舟留在客栈。'), '');
});

const debtLedger = () => ({ time: '第3天', characters: { 阿青: { present: true, bodyStatus: '手背反复摩擦后红肿' } },
    todosAndPromises: [{ id: 'debt', text: '归还船款', due: '第4天', ownerId: '阿青' },
        { id: 'cargo', text: '交货', due: '明早', ownerId: '阿青' }] });

for (const [text, time, expected] of [
    ['如果到了第5天，还没钱怎么办？', '第5天', '第3天'],
    ['他回想起第2天发生的事。', '第2天', '第3天'],
    ['他计划在第五天还钱。', '第5天', '第3天'],
    ['阿青问：“现在是第5天吗？”', '第5天', '第3天'],
    ['假设两天过去了，还没钱怎么办？', '第5天', '第3天'],
    ['第5天再去还款吧。', '第5天', '第3天'],
    ['他约好第5天还款。', '第5天', '第3天'],
    ['第五天前还款。', '第5天', '第3天'],
    ['现在不是第5天。', '第5天', '第3天'],
    ['离第5天还早。', '第5天', '第3天'],
    ['第5天的还款期限快到了。', '第5天', '第3天'],
    ['现在是第3天，第5天还款。', '第5天', '第3天'],
    ['还款日定在第5天。', '第5天', '第3天'],
    ['他回忆起第2天的事，现在是第5天。', '第2天', '第3天'],
    ['他回忆起第2天的事，现在是第5天。', '第5天', '第5天'],
    ['第5天到了，阿青计划去借钱。', '第5天', '第5天'],
    ['如果到了第5天，风停了就出海。', '第5天', '第3天'],
    ['如果到了第5天怎么办？现在是第4天。', '第5天', '第3天'],
    ['如果到了第5天怎么办？现在仍是第3天。', '第5天', '第3天'],
    ['现在是第5天，风停了。', '第5天', '第5天'],
    ['现在是第5天，阿青想起了第2天的事。', '第5天', '第5天'],
    ['现在是第5天，阿舟计划去一趟港口。', '第五天', '第五天'],
    ['他回忆起第2天。现在是第5天。', '第5天', '第5天'],
    ['如果到了第5天怎么办？两天后，风停了。', '第5天', '第5天'],
    ['时间回溯到第2天，渡船尚在。', '第2天', '第2天'],
]) test('三种状态更新共用主线时点，复查过期和短时身体反应 · ' + text, async t => {
    const state = debtLedger(), before = structuredClone(state);
    const changes = { time, characters: { 阿青: { variables: { 银钱: 2 } } } };
    const payload = { version: 1, baseRound: 1, changes };
    const block = text + '<suwei_state>' + JSON.stringify(payload) + '</suwei_state>';
    const main = applyStateChanges(state, readMainResponseState(block), 2, block);
    const full = mergeStateLedger(state, { ...state, ...changes }, 2, text);
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(payload) } }],
    })));
    const independent = await extractStateChanges({ ...settings, stateUpdateMode: 'independent' }, state,
        { ...turn(2), userName: '阿青', dialogueText: text }, { baseRound: 1 });
    for (const ledger of [main, full, independent]) {
        assert.equal(ledger.time, expected);
        const afterDeadline = ['第5天', '第五天'].includes(expected);
        assert.ok(ledger.todosAndPromises.every(isTodoActive));
        assert.equal(isTodoOverdue(ledger.todosAndPromises[0], ledger.time), afterDeadline);
        assert.equal(isTodoOverdue(ledger.todosAndPromises[1], ledger.time), false);
        assert.equal(ledger.characters.阿青.bodyStatus, afterDeadline ? '' : state.characters.阿青.bodyStatus);
        assert.equal(ledger.characters.阿青.variables.银钱, 2);
    }
    assert.deepEqual(state, before);
});

test('假设跳时附带的模型过期标记不关闭承诺，真实过期仍可回档', () => {
    const state = debtLedger(), text = '如果到了第5天怎么办？';
    const full = mergeStateLedger(state, { time: '第5天', todosAndPromises: [{ ...state.todosAndPromises[0], status: 'expired' }] }, 2, text);
    const delta = applyStateChanges(state, { version: 1, baseRound: 1, changes: { time: '第5天', todosExpire: ['debt'] } }, 2, text);
    for (const result of [full, delta]) {
        assert.equal(result.time, '第3天');
        assert.equal(result.todosAndPromises[0].status, undefined);
    }
    const memory = createEmptyMemoryData();
    recordStateLedger(memory, turn(1), delta);
    advance(memory, 2, { time: '第5天' }, '现在是第5天。');
    assert.ok(isTodoActive(memory.stateLedger.todosAndPromises[0]));
    assert.ok(isTodoOverdue(memory.stateLedger.todosAndPromises[0], memory.stateLedger.time));
    assert.ok(rollbackLiveState(memory, 2));
    assert.equal(memory.stateLedger.todosAndPromises[0].status, undefined);
    assert.equal(isTodoOverdue(memory.stateLedger.todosAndPromises[0], memory.stateLedger.time), false);
    assert.equal(memory.stateLedger.time, '第3天');
});

test('其他时长的跳时不能替假设中的日期背书，明确同日不同时刻分别判断', () => {
    const update = (source, time) => mergeStateLedger(debtLedger(), { time }, 2, source);
    for (const source of ['如果到了第5天怎么办？一天后，风停了。', '回忆第5天的事。次日，风停了。']) {
        const result = update(source, '第5天');
        assert.equal(result.time, '第3天');
        assert.equal(result.todosAndPromises[0].status, undefined);
    }
    const source = '现在是第3天 09:00，计划在第3天 17:00出发。';
    assert.equal(update(source, '第3天 17:00').time, '第3天');
    assert.equal(update(source, '第3天 09:00').time, '第3天 09:00');
});

test('纯时间伏笔只在本分支首次跨过门槛时轻提示，预览无副作用，回档重算', () => {
    const memory = createEmptyMemoryData(), lines = [];
    const timed = clue({ name: '密匣', topic: '开锁', evidence: '密匣须等到第3天才可开启。',
        state: '密匣须等到第3天才可开启', trigger: { notBefore: '第3天' } });
    const mixed = clue({ name: '信封', topic: '拆封', evidence: '信封须等到第3天带上玉佩才可开启。',
        state: '信封须等到第3天带上玉佩才可开启', trigger: { notBefore: '第3天', items: ['玉佩'] } });
    const secret = { ...timed, name: '暗格', visibility: 'private', evidence: '暗格须等到第3天才可开启。' };
    const write = (n, time, notes = []) => {
        const text = notes.map(item => item.evidence).join('') || '天色如常。';
        advance(memory, n, { time }, text, { narrativeNotes: notes });
        lines.push('走吧。', text);
    };
    write(1, '第1天', [timed, mixed, secret]);
    for (let i = 2; i <= 10; i++) write(i, '第2天');
    const view = (query = '继续。', through = lines.length) => injected(plan(memory, [...lines.slice(0, through), query]), 'narrative');
    assert.equal(view('我看看密匣和信封。'), '');
    write(11, '第3天');
    const before = structuredClone(memory);
    const first = view();
    assert.match(first, /伏笔.*不强推、不预设结果.*密匣/);
    assert.doesNotMatch(first, /信封|暗格|已开启/);
    assert.equal(view(), first);
    assert.deepEqual(memory, before);
    assert.equal(view('继续。', 20), '');
    write(12, '第3天');
    assert.equal(view(), '');
    assert.match(view('我看看密匣。'), /伏笔/);
    assert.equal(view('信封呢？'), '');
    assert.equal(view('继续。', 22), first);
    write(13, '第2天');
    write(14, '第4天');
    assert.equal(view(), '');
    assert.ok(rollbackLiveState(memory, 20));
    lines.splice(20);
    assert.equal(view(), '');
    write(11, '第4天');
    assert.equal(view(), first);
    write(12, '第5天', [{ ...clue(), name: '密匣', topic: '开锁', status: 'resolved', state: '密匣已开启', evidence: '密匣已开启。' }]);
    assert.doesNotMatch(view('密匣呢？'), /伏笔/);
});

test('带时间和物品条件的伏笔在全部条件首次同时满足时自然轻提示', () => {
    const memory = createEmptyMemoryData(), lines = [];
    memory.stateLedger = voyage();
    memory.stateLedger.characters.阿青.inventory = ['玉佩：随身'];
    const note = clue({ name: '信封', topic: '拆封',
        state: '信封须等到第3天带上玉佩才可开启',
        evidence: '信封须等到第3天带上玉佩才可开启。',
        trigger: { notBefore: '第3天', items: ['玉佩'] } });
    const write = (n, time, notes = []) => {
        const text = notes.map(item => item.evidence).join('') || '天色如常。';
        advance(memory, n, { time }, text, { narrativeNotes: notes });
        lines.push('走吧。', text);
    };
    write(1, '第1天', [note]);
    write(2, '第2天');
    const view = (query = '继续。', through = lines.length) => injected(plan(memory, [...lines.slice(0, through), query]), 'narrative');
    assert.equal(view(), '');
    write(3, '第3天');
    const first = view();
    assert.match(first, /伏笔.*不强推、不预设结果.*信封/);
    assert.equal(view(), first);
    assert.equal(view('我看看信封。'), first);
});

test('按 L0 快照与增量判断到期，未知日期和过期快照不能反复提醒', () => {
    const memory = createEmptyMemoryData();
    const note = clue({ name: '密匣', topic: '开锁', evidence: '密匣须等到第3天才可开启。',
        state: '密匣须等到第3天才可开启', trigger: { notBefore: '第3天' } });
    const state = time => ({ time, characters: {}, todosAndPromises: [] });
    memory.archivePool = [
        { level: 0, ...turn(1), narrativeNotes: [note], postStateSnapshot: state('第1天') },
        { level: 0, ...turn(2), postStateDelta: { t: 'o', v: { time: { t: 'v', v: '第2天' } } } },
        { level: 0, ...turn(3), postStateSnapshot: state('第3天') },
    ];
    memory.stateLedger = state('第3天');
    memory.lastProcessedRound = 3;
    memory.lastProcessedMessageId = 5;
    const view = n => injected(plan(memory, [...Array(n).fill(['走吧。', '雨停了。']).flat(), '继续。']), 'narrative');
    assert.match(view(3), /密匣/);
    assert.equal(view(4), '');
    memory.archivePool[1].postStateDelta.v.time.v = '冬日';
    assert.equal(view(3), '');
});

test('背景人物、地点及近期原文不能反复触发纯时间伏笔，多项同日到期只轻提示一项', () => {
    const memory = createEmptyMemoryData(), lines = [];
    const timed = name => clue({ name, topic: name + '开锁', people: ['阿青'], places: ['客栈'], tags: ['锁眼'],
        evidence: '阿青在客栈看到' + name + '的锁眼，须等到第3天才可开启。',
        state: name + '须等到第3天才可开启', trigger: { notBefore: '第3天' } });
    const notes = ['密匣', '木箱'].map(timed);
    for (let n = 1; n <= 8; n++) {
        const text = n === 1 ? notes.map(note => note.evidence).join('') : '天色如常。';
        advance(memory, n, { time: n < 3 ? '第2天' : '第3天',
            ...(n === 1 ? { characters: { 阿青: { present: true, location: '客栈' } } } : {}) },
            text, { narrativeNotes: n === 1 ? notes : [] });
        lines.push('继续。', text);
    }
    const view = (n, query = '继续。') => injected(plan(memory, [...lines.slice(0, n * 2), query]), 'narrative');
    const before = structuredClone(memory);
    assert.equal(view(2), '');
    assert.equal(view(3).match(/【伏笔/g)?.length, 1);
    assert.equal(view(4), '');
    assert.equal(view(8), '');
    assert.match(view(8, '我看看木箱。'), /木箱/);
    assert.doesNotMatch(view(8, '我看看木箱。'), /密匣/);
    assert.equal(view(8, '锁眼呢？').match(/【伏笔/g)?.length, 2);
    assert.deepEqual(memory, before);
});

test('随总结、独立逐轮和正文状态块共用行为后果协议，后台只用本段之前的公开事项', async t => {
    const memory = createEmptyMemoryData();
    memory.stateLedger = voyage();
    memory.stateLedger.characters.阿舟 = { present: true, location: '客栈' };
    const row = (state, props = {}) => ({ kind: 'consequence', effect: 'debt', name: '阿青', people: ['阿舟'],
        topic: '船款', state, evidence: state + '。', visibility: 'public', places: [], tags: [], status: 'active', ...props });
    const debt = row('阿青欠阿舟船款三十两');
    const secret = row('阿青欠阿舟密账七十两', { topic: '密账', visibility: 'private' });
    const settled = row('阿青已向阿舟还清船款', { status: 'resolved' });
    advance(memory, 1, {}, debt.evidence + secret.evidence, { narrativeNotes: [debt, secret] });
    const priorArchive = getArchiveReadView(memory);
    const future = row('阿青欠阿舟茶钱三两', { topic: '茶钱' });
    const dialogueText = settled.evidence + '二人没有谈论密账或茶钱。';
    const state = { version: 1, baseRound: 1, changes: {}, archive: { narrativeNotes: [settled], worldNotes: [] } };
    const input = { ...turn(2), userName: '阿青', dialogueText, shouldCommit: () => true };
    const baseline = structuredClone(memory);
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests.push(JSON.parse(options.body).messages);
        const content = JSON.stringify(requests.length === 1 ? state : {
            l0_summary: settled.evidence, keywords: [], worldNotes: [],
            stateLedger: { time: '第1天', characters: {}, archive: state.archive }, stateUpdate: state });
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    const independent = await extractStateChanges({ ...settings, stateUpdateMode: 'independent' },
        memory.stateLedger, input, { includeArchive: true, baseRound: 1,
            priorArchive: [...priorArchive, { ...priorArchive[0], ...turn(3), narrativeNotes: [future] }] });
    assert.equal(independent.archiveSource.narrativeNotes[0].state, settled.state);
    assert.deepEqual(memory, baseline);
    for (const stateUpdateMode of ['with_summary', 'independent']) {
        const copy = structuredClone(memory);
        await summarizeSingleTurn({ ...settings, stateUpdateMode }, copy, input);
        assert.equal(getArchiveReadView(copy).flatMap(e => e.narrativeNotes || []).at(-1).state, settled.state);
        const prompt = plan(copy, ['继续。', '仍在客栈。', '结账。', settled.evidence, '船款呢？']);
        assert.match(injected(prompt, 'narrative'), /已结清/);
        assert.doesNotMatch(injected(prompt, 'narrative'), /三十两|密账/);
    }
    assert.equal(requests.length, 3);
    for (const messages of requests) {
        assert.match(messages[0].content, /consequence/);
        const text = messages.at(-1).content;
        assert.match(text, /\["consequence","阿青","船款","active","debt","阿舟"\]/);
        assert.doesNotMatch(text, /"密账"|"茶钱"|三十两|七十两/);
    }
    const main = plan(memory, ['继续。', '风停了。', '船款呢？'], {}, { stateUpdateMode: 'main_response' });
    assert.match(main.text, /consequence/);
    assert.match(injected(main, 'narrative'), /三十两/);
    assert.doesNotMatch(main.text, /密账|七十两/);
    const off = plan(memory, ['继续。', '风停了。', '船款呢？'], {}, { stateUpdateMode: 'main_response', narrativeMemory: false });
    assert.doesNotMatch(off.text, /consequence|三十两|密账/);
});
