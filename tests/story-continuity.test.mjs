import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStateChanges, buildNarrativeStoryView, createEmptyMemoryData, DEFAULT_SETTINGS,
    extractStateChanges, getStateLedgerAtMessage, mergeStateLedger, recordStateLedger, rollbackLiveState,
    summarizeSingleTurn } from '../memory-engine.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { buildLiveArchiveSource, getArchiveReadView } from '../live-archive.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { worldStoryRecords } from '../world-story.js';
import { renderNarrativeView } from '../narrative-view.js';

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

test('离场、引语、切镜和重返按顺序临时改变收件人、地域和随身物伏笔，不改原账本', () => {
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
    const before = structuredClone(memory);
    for (const [query, port, recipient] of [
        ['我留在客栈。阿舟独自走进芦荻港。', false, false],
        ['阿舟离开了。', false, false], ['阿舟说：“昨夜我走进芦荻港。”', false, true],
        ['阿舟说：‘阿舟离开了。’', false, true], ['如果明天我走进芦荻港呢？', false, true],
        ['我和阿舟一起走进芦荻港。', true, true], ['我独自走进芦荻港。', true, false],
        ['阿舟走进芦荻港。镜头切到阿舟。', true, true], ['阿舟走进芦荻港。阿舟回来了。', false, true],
    ]) {
        const result = plan(memory, ['继续。', '我走进芦荻港，阿舟离开了。', query]);
        const world = injected(result, 'world');
        assert.equal(world.includes('开市消息'), !port, query);
        assert.equal(world.includes('停航消息'), port, query);
        assert.equal(world.includes('改道消息'), recipient, query);
        assert.equal(injected(result, 'narrative').includes('伏笔'), recipient, query);
    }
    assert.deepEqual(memory, before);
});

test('逐轮离场 41 轮后按别名重逢，备份与 L0 重叠不重复，不凭空补共同经历', () => {
    const memory = createEmptyMemoryData(), lines = [];
    for (let n = 1; n <= 43; n++) {
        const changes = n === 1 ? { characters: { 阿青: { present: true },
            阿舟: { present: true, aliases: ['舟哥'], variables: { 体力: 42 }, statusAndAction: '正在斟茶' } } }
            : n === 2 ? { characters: { 阿舟: { present: false } } } : {};
        const text = n === 1 ? '阿青和阿舟一起修船。阿舟正在斟茶。' : n === 2 ? '阿舟离开了。' : '天色渐亮。';
        advance(memory, n, { ...changes, time: '第' + n + '天' }, text);
        lines.push('继续。', text);
    }
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'story')), 'story').memory;
    const meet = () => plan(restored, [...lines, '久别重逢，我又见到舟哥。'], {}, { scopedLedger: true, worldMode: 'off' });
    assert.match(injected(meet(), 'ledger'), /"体力":42/);
    assert.match(injected(meet(), 'reunion'), /上次分别记录在第 2 轮/);
    assert.doesNotMatch(injected(meet(), 'reunion'), /共同经历/);
    for (const text of [buildNarrativeStoryView(restored), injected(meet(), 'ledger')]) {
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

test('预算紧张只精简无关离场人物的展示，保留全部变量、剧情线索及诊断明细', () => {
    const memory = createEmptyMemoryData(), characters = { 阿青: { present: true } };
    for (let n = 1; n <= 30; n++) characters['远客' + n] = { present: false, importance: 'supporting',
        importanceReason: '与商队有持续联系', named: true,
        variables: Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['数值' + i, i+n])) };
    advance(memory, 1, { characters }, clue().evidence, { narrativeNotes: [clue()] });
    const before = structuredClone(memory);
    const generate = (contextSize, scopedLedger = false) => plan(memory, ['看一眼。', '铜印遗失。', '铜印下落如何？'],
        { contextSize }, { scopedLedger });
    const compact = generate(8192), expanded = generate(), small = generate(1024), scoped = generate(8192, true);
    assert.ok(expanded.tokens > compact.budget.inputTargetTokens);
    assert.ok(compact.tokens <= compact.budget.inputTargetTokens);
    assert.ok(compact.budget.compactTokensSaved > 0);
    assert.equal(compact.characterCosts.filter(item => item.compact && item.variableTokens).length, 30);
    assert.equal(compact.characterCosts.length, 31);
    for (const person of Object.values(characters).slice(1)) assert.ok(injected(compact, 'ledger').includes(JSON.stringify(person.variables)));
    for (const result of [compact, expanded, scoped]) {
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
        阿青: { inventory: ['铜印（甲号）：真品', '铜印（乙号）：备用'] },
        白衣客: { canonicalName: '沈舟', aliases: ['阿舟'], inventory: [] },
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
