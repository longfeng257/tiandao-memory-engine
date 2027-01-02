import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWorldNotes, worldStoryRecords, currentWorldThreads, worldStoryHints, worldProgressForPrompt } from '../world-story.js';
import { createEmptyMemoryData, DEFAULT_SETTINGS, summarizeSingleTurn, mergeStateLedger, applyStateChanges, buildInjectedMemoryPrompt,
    normalizeMemoryData, rollbackMemoryFromMessageIndex, reconcileMemoryAfterMessageDeletion, buildChatMessageFingerprint } from '../memory-engine.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';

const actors = { 沈舟: { canonicalName: '沈舟', present: false, importance: 'core', importanceReason: '同行者', location: '北城', statusAndAction: '离开客栈' } };
const note = (extra = {}) => ({ id: 'progress', actor: '沈舟', thread: '修船', activity: '沈舟在北城修好了渡船', location: '北城',
    time: '三天后', stage: 'resolved', kind: 'proposed', impact: 'routine', visibility: 'observable', observable: '北城船匠寄来渡船修好的通知',
    evidence: '三天过去了。', decision: 'pending', ...extra });
const entry = (round, notes = [], extra = {}) => ({ id: 'L0_' + round, level: 0, text: '沈舟的渡船仍在北城维修。', roundRange: String(round),
    startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, worldNotes: notes, ...extra });
const chat = count => Array.from({ length: count * 2 }, (_, i) => ({ is_user: i % 2 === 0, mes: (i % 2 ? '沈舟已离场。' : '继续旅程') + i }));
const settings = { ...DEFAULT_SETTINGS, autoHideOldMessages: false, apiUrl: 'https://fixture.invalid/v1', apiKey: 'fixture', model: 'test', summaryRetryCount: 0 };

test('all modes classify daily and major proposals independently from observed facts and model decisions', () => {
    for (const [mode, daily, major] of [['routine', 'accepted', 'pending'], ['autonomous', 'accepted', 'accepted'], ['review', 'pending', 'pending']]) {
        const result = normalizeWorldNotes([note(), note({ impact: 'major' }), note({ kind: 'observed',
            observable: '三天过去了', evidence: '三天过去了。' })], {
            fromModel: true, mode, characters: actors, sourceText: '三天过去了。',
        });
        assert.deepEqual(result.map(item => item.decision), [daily, major, 'accepted']);
        assert.equal(new Set(result.map(item => item.id)).size, 3);
    }
    assert.equal(normalizeWorldNotes([note({ actor: '陌生人' })], { fromModel: true, characters: actors }).length, 0);
    assert.equal(normalizeWorldNotes([note()], { fromModel: true, characters: { 沈舟: { present: true } } }).length, 0);
    assert.equal(normalizeWorldNotes([note()], { sourceText: '一天过去了。' }).length, 0);
    assert.equal(normalizeWorldNotes([note({ visibility: 'hidden' })]).length, 0);
    assert.throws(() => normalizeWorldNotes([note({ stage: 'invented' })], { strict: true }), /剧情记录/);
});

test('a return changes presence explicitly while offstage updates preserve absence across both state paths', () => {
    const ledger = { time: '第一天', characters: actors, todosAndPromises: [] };
    const offstage = mergeStateLedger(ledger, { time: '第四天', characters: { 沈舟: { statusAndAction: '在船厂工作' } } }, 4);
    assert.equal(offstage.characters.沈舟.present, false);
    assert.equal(offstage.characters.沈舟.statusAndAction, '在船厂工作');
    const returned = mergeStateLedger(offstage, { characters: { 沈舟: { present: true, statusAndAction: '走进客栈' } } }, 5);
    assert.equal(returned.characters.沈舟.present, true);
    assert.equal(returned.characters.沈舟.lastSeenRound, 5);
    assert.equal(applyStateChanges(offstage, { version: 1, baseRound: 4, changes: { characters: { 沈舟: { present: true } } } }, 5).characters.沈舟.present, true);
});

test('review decisions take effect at the review message and rewind independently of their older source', () => {
    const memory = createEmptyMemoryData();
    memory.archivePool = [entry(1, [note()]), entry(2, [], { worldDecisions: [{ id: 'progress', decision: 'accepted', atMessageId: 5 }] })];
    memory.levels[0] = memory.archivePool.slice();
    assert.equal(worldStoryRecords(memory.archivePool, 4)[0].note.decision, 'pending');
    assert.equal(worldStoryRecords(memory.archivePool, 5)[0].note.decision, 'accepted');
    rollbackMemoryFromMessageIndex(memory, 5);
    assert.equal(memory.archivePool.length, 2);
    assert.equal(worldStoryRecords(memory.archivePool)[0].note.decision, 'pending');
});

test('new hidden progress replaces old visible progress for the same thread, pending suggestions preserve adopted canon', () => {
    const archive = [entry(1, [note({ decision: 'accepted' })]), entry(2, [note({ id: 'secret', visibility: 'hidden', observable: '', activity: '秘密调查船主', decision: 'accepted' })])];
    assert.equal(currentWorldThreads(worldStoryRecords(archive)).length, 1);
    assert.equal(currentWorldThreads(worldStoryRecords(archive))[0].note.visibility, 'hidden');
    archive.push(entry(3, [note({ id: 'later', activity: '等待审阅的行动' })]));
    const hints = worldStoryHints(archive, 6);
    assert.match(hints, /秘密调查船主/);
    assert.match(hints, /等待审阅的行动/);
});

test('world prompt injects adopted observable effects only and respects disabled, cutoff, continuation and impersonation', () => {
    const memory = createEmptyMemoryData(), story = chat(4);
    memory.stateLedger = { time: '第4天', characters: { 沈舟: { canonicalName: '沈舟', present: true, location: '北城' } }, todosAndPromises: [] };
    memory.archivePool = [entry(1, [note({ time: '第2天' }), note({ id: 'hidden', thread: '秘密', visibility: 'hidden', observable: '', activity: '只在幕后知道的阴谋', decision: 'accepted', time: '第2天' })]),
        entry(2, [], { worldDecisions: [{ id: 'progress', decision: 'accepted', atMessageId: 4 }] })];
    const build = (end = 6, mode = 'review', type = 'normal') => buildChatHistoryReplacement(memory, story, story.slice(0, end + 1),
        { ...settings, worldMode: mode }, [], '', { generationEnd: end, generationType: type });
    assert.doesNotMatch(build(3).text, /船匠寄来/);
    assert.match(build().text, /已采用推演/);
    assert.match(build().text, /北城船匠寄来/);
    assert.doesNotMatch(build().text, /只在幕后知道的阴谋/);
    assert.doesNotMatch(build(6, 'off').text, /溯微剧情推进|船匠寄来/);
    assert.doesNotMatch(build(6, 'review', 'impersonate').text, /溯微剧情推进|船匠寄来/);
    assert.doesNotMatch(build(4, 'review', 'continue').text, /船匠寄来/);
    assert.equal(build(5, 'review', 'continue').messages.at(-1).mes, story[5].mes);
});

test('scoped main prompts receive only the public offstage projection for world simulation', () => {
    const memory = createEmptyMemoryData();
    memory.stateLedger = {
        time: '第3天',
        characters: {
            阿青: { present: true, location: '客栈' },
            许沧澜: { present: false, canonicalName: '许沧澜', aliases: ['船匠'], location: '芦荻港',
                statusAndAction: '修补旧船', inventory: ['铜锤：随身'], viewTarget: '私下密信内容' },
        },
        todosAndPromises: [
            { id: 'public', text: '第4天交付渡船', ownerId: '许沧澜', awareIds: ['阿青'], due: '第4天' },
            { id: 'private', text: '私下调查船主', ownerId: '许沧澜', due: '第5天' },
        ],
    };
    const chat = [
        { is_user: true, mes: '我留在客栈。', index: 0 },
        { is_user: false, mes: '继续。', index: 1 },
        { is_user: true, mes: '然后呢？', index: 2 },
    ];
    const plan = buildChatHistoryReplacement(memory, chat, chat, {
        ...settings, scopedLedger: true, sceneMemory: true, worldMode: 'review', stateUpdateMode: 'main_response', autoHideOldMessages: false,
    }, [], '阿青', { generationType: 'normal' });
    assert.match(plan.text, /世界人物基准/);
    assert.match(plan.text, /修补旧船/);
    assert.match(plan.text, /第4天交付渡船/);
    assert.doesNotMatch(plan.text, /私下调查船主|铜锤：随身|私下密信内容/);
});

test('world sources and dated decisions survive backup, deletion remapping and source deletion', () => {
    const memory = createEmptyMemoryData(), story = chat(4);
    memory.archivePool = [entry(2, [note()]), entry(3, [], { worldDecisions: [{ id: 'progress', decision: 'accepted', atMessageId: 7 }] })];
    memory.levels[0] = memory.archivePool.slice();
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'chat')), 'chat').memory;
    reconcileMemoryAfterMessageDeletion(restored, story.slice(2), buildChatMessageFingerprint(story));
    assert.equal(restored.archivePool[1].worldDecisions[0].atMessageId, 5);
    assert.equal(worldStoryRecords(restored.archivePool, 4)[0].note.decision, 'pending');
    assert.equal(worldStoryRecords(restored.archivePool, 5)[0].note.decision, 'accepted');
    rollbackMemoryFromMessageIndex(restored, 0);
    assert.deepEqual(worldStoryRecords(restored.archivePool), []);
});

test('world extraction shares the L0 request in all state modes, historical rebuilds never simulate missing history', async t => {
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests.push(JSON.parse(options.body));
        const payload = { l0_summary: '三天过去，沈舟的渡船仍在北城维修。', keywords: [], worldNotes: [note()],
            stateLedger: { time: '第四天', characters: actors }, stateUpdate: { version: 1, baseRound: 0, changes: {} } };
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }));
    });
    for (const stateUpdateMode of ['with_summary', 'main_response', 'independent']) {
        const memory = createEmptyMemoryData(); memory.stateLedger.characters = structuredClone(actors);
        await summarizeSingleTurn({ ...settings, stateUpdateMode, worldMode: 'routine' }, memory, {
            roundNumber: 1, startMessageId: 0, endMessageId: 1, dialogueText: '三天过去了。', allowWorldSimulation: true, shouldCommit: () => true,
        });
        assert.equal(normalizeMemoryData(memory).archivePool[0].worldNotes?.[0].decision, 'accepted');
        assert.match(requests.at(-1).messages[0].content, /worldNotes/);
    }
    for (const mode of ['off', 'review']) {
        const memory = createEmptyMemoryData(); memory.stateLedger.characters = structuredClone(actors);
        await summarizeSingleTurn({ ...settings, worldMode: mode }, memory, {
            roundNumber: 1, startMessageId: 0, endMessageId: 1, dialogueText: '三天过去了。', shouldCommit: () => true,
        });
        assert.equal(memory.archivePool[0].worldNotes, undefined);
    }
    assert.equal(requests.length, 5);
});

test('summary requests send a compact roster instead of the whole ledger', async t => {
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ l0_summary: '三天过去，沈舟的渡船仍在北城维修。', keywords: [],
            stateLedger: { time: '第四天', characters: actors }, stateUpdate: { version: 1, baseRound: 0, changes: {} } }) } }] }));
    });
    const ledger = { time: '第一天', todosAndPromises: [], characters: { ...structuredClone(actors),
        阿绫: { canonicalName: '阿绫', present: true, importance: 'core', importanceReason: '同行者阿绫', wear: '秘银软甲' } } };
    const turn = { roundNumber: 1, startMessageId: 0, endMessageId: 1, dialogueText: '三天过去了。', allowWorldSimulation: true, shouldCommit: () => true };
    for (const stateUpdateMode of ['main_response', 'independent', 'with_summary']) {
        const memory = createEmptyMemoryData(); memory.stateLedger = structuredClone(ledger);
        await summarizeSingleTurn({ ...settings, stateUpdateMode, worldMode: 'routine' }, memory, turn);
        const user = requests.at(-1).messages[1].content;
        assert.match(user, /\n【世界人物基准】\n\{"offstage":\[\{"name":"沈舟","location":"北城","statusAndAction":"离开客栈"\}\],"characters":\[\{"name":"阿绫"\}\]\}/);
        // State extraction still needs the ledger once; the world roster never adds a second copy of private fields.
        assert.equal(user.split('同行者阿绫').length - 1, stateUpdateMode === 'main_response' ? 0 : 1);
    }
    const paused = createEmptyMemoryData(); paused.stateLedger = structuredClone(ledger);
    await summarizeSingleTurn({ ...settings, worldMode: 'off' }, paused, turn);
    assert.doesNotMatch(requests.at(-1).messages[1].content, /世界人物基准/);
    assert.equal(requests.length, 4);
});

test('model actors resolve to a unique ledger key by canonical name or alias', () => {
    const ledger = { 舟舟: { canonicalName: '沈舟', aliases: ['沈公子'], present: false }, 阿绫: { canonicalName: '阿绫', aliases: [], present: false },
        沈家兄弟: { canonicalName: '沈家兄弟', aliases: ['沈公子'], present: false } };
    const actorsOf = (actor, characters = ledger) => normalizeWorldNotes([note({ actor })], { fromModel: true, characters }).map(item => item.actor);
    assert.deepEqual(actorsOf('舟舟'), ['舟舟']);
    assert.deepEqual(actorsOf('沈舟'), ['舟舟']);
    assert.deepEqual(actorsOf(' 阿绫 '), ['阿绫']);
    assert.deepEqual(actorsOf('沈公子', { 舟舟: ledger.舟舟, 阿绫: ledger.阿绫 }), ['舟舟']);
    assert.deepEqual(actorsOf('沈公子'), []);
    assert.deepEqual(actorsOf('陌生人'), []);
    assert.deepEqual(actorsOf('__proto__'), []);
});

test('hints keep open and contested threads detailed, reduce settled ones to names and cap both lists', () => {
    const accepted = (id, extra) => note({ id, decision: 'accepted', ...extra });
    const archive = [
        entry(1, [accepted('a1', { thread: '修船', stage: 'resolved', activity: '船修好了', visibility: 'hidden', observable: '' })]),
        entry(2, [accepted('a2', { thread: '买马', stage: 'active', activity: '正在挑选马匹', location: '马市', observable: '马贩子留了口信' })]),
        entry(3, [accepted('a3', { thread: '查案', stage: 'active', activity: '暗中查访' }), note({ id: 'p3', thread: '查案', activity: '提议抓捕证人' })]),
        entry(4, [note({ id: 'r4', thread: '寻亲', activity: '提议南下寻亲', decision: 'rejected' })]),
        entry(5, [note({ id: 'p5', thread: '开店', activity: '提议盘下铺面' })]),
    ];
    const parse = hints => JSON.parse(hints.slice(hints.indexOf('{')));
    const hints = parse(worldStoryHints(archive, 12));
    assert.deepEqual(hints.active.map(item => item.thread), ['开店', '寻亲', '查案', '买马']);
    assert.deepEqual(hints.active[3], { actor: '沈舟', thread: '买马', activity: '正在挑选马匹', stage: 'active', decision: 'accepted',
        location: '马市', time: '三天后', visibility: 'observable', observable: '马贩子留了口信' });
    assert.equal(hints.active[2].activity, '暗中查访');
    assert.equal(hints.active[2].decision, 'pending');
    assert.equal(hints.active[2].pending, '提议抓捕证人');
    assert.equal(hints.active[1].decision, 'rejected');
    assert.equal(hints.active[0].decision, 'pending');
    assert.deepEqual(hints.closed, [{ actor: '沈舟', thread: '修船', stage: 'resolved', decision: 'accepted' }]);
    assert.doesNotMatch(JSON.stringify(hints), /"id"|"evidence"|"impact"/);
    assert.deepEqual(parse(worldStoryHints(archive, 5)).active.map(item => item.thread), ['买马']);
    const capped = parse(worldStoryHints(archive, 12, { activeHints: 2, closedHints: 1 }));
    assert.deepEqual(capped.active.map(item => item.thread), ['开店', '寻亲']);
    assert.deepEqual(capped.closed, [{ actor: '沈舟', thread: '查案', stage: 'active', decision: 'pending' }]);
});

test('main prompt prioritizes recent open threads while keeping old outcomes eligible within its cap', () => {
    const memory = createEmptyMemoryData(), story = chat(60);
    memory.stateLedger.time = '第60天';
    const open = i => note({ id: 'open' + i, thread: '进行' + i, time: '第55天', stage: 'active', observable: '进行中的迹象' + i, decision: 'accepted' });
    const closed = i => note({ id: 'done' + i, thread: '完结' + i, time: i === 56 ? '第56天' : '第2天', stage: 'resolved', observable: '完结的迹象' + i });
    memory.archivePool = [
        entry(1, [open(1), closed(1)]),
        entry(2, [closed(2), note({ id: 'hidden', thread: '秘密', visibility: 'hidden', observable: '', decision: 'accepted' })],
            { worldDecisions: [{ id: 'done1', decision: 'accepted', atMessageId: 3 }] }),
        entry(56, [closed(56)], { worldDecisions: [{ id: 'done56', decision: 'accepted', atMessageId: 112 }] }),
        ...Array.from({ length: 14 }, (_, i) => entry(41 + i, [open(10 + i)])),
    ];
    const text = buildChatHistoryReplacement(memory, story, story, { ...settings, worldMode: 'review' }, [], '',
        { generationEnd: story.length - 1, generationType: 'normal' }).text;
    assert.match(text, /溯微剧情推进/);
    // Adopted at round 56: its outcome is still news, while one adopted at round 2 is not.
    assert.doesNotMatch(text, /完结的迹象1/);
    assert.match(text, /完结的迹象56/);
    assert.doesNotMatch(text, /完结的迹象2|只在幕后知道的|进行中的迹象1\n/);
    assert.doesNotMatch(text, /完结的迹象2|只在幕后知道的|进行中的迹象1\n/);
    // Fifteen open threads compete for twelve slots; the oldest one gives way.
    assert.equal(text.split('【世界进展 · 第').length - 1, 12);
    assert.match(text, /进行中的迹象23/);
});

test('closed world outcomes do not expire solely because many chat rounds passed', () => {
    const old = { ...note({ decision: 'accepted', stage: 'resolved', time: '第2天' }), id: 'old' };
    const records = [{ note: old, endMessageId: 1, decisionEndMessageId: 1, roundRange: '1' }];
    const selected = worldProgressForPrompt(records, { round: 500, roundOfIndex: () => 500, storyTime: '第3天' });
    assert.deepEqual(selected.map(record => record.note.id), ['old']);
});
test('duplicate world note IDs preserve source records and cannot misapply approval decisions', () => {
    const duplicated = [
        entry(1, [note({ id: 'reused' })]),
        entry(2, [note({ id: 'reused', thread: '另一条支线', activity: '到达北城' })],
            { worldDecisions: [{ id: 'reused', decision: 'accepted', atMessageId: 5 }] }),
    ];
    const records = worldStoryRecords(duplicated);
    assert.equal(records.length, 2);
    assert.deepEqual(records.map(record => record.note.decision), ['pending', 'pending']);
    assert.deepEqual(records.map(record => record.roundRange), ['1', '2']);
});
