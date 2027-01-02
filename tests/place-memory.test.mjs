import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlaceAtlas, recallPlaces, normalizePlaceNotes, placeArchiveHints, placeHistory, formatPlaceHit } from '../place-memory.js';
import { createEmptyMemoryData, DEFAULT_SETTINGS, normalizeMemoryData, summarizeSingleTurn, rollbackMemoryFromMessageIndex,
    reconcileMemoryAfterMessageDeletion, buildChatMessageFingerprint } from '../memory-engine.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { createRecoveryPoint, restoreRecoveryPoint } from '../recovery-store.js';

const note = (name, kind, evidence, extra = {}) => ({ name, kind, evidence, region: '', aliases: [], people: ['沈舟'], thread: '', visibility: 'public', ...extra });
const promise = note('白鹭渡', 'promise', '阿绫答应在白鹭渡向沈舟归还铜印。', { people: ['阿绫', '沈舟'], thread: '阿绫还印', region: '南港', aliases: ['旧渡口'] });
const left = note('白鹭渡', 'left', '沈舟从白鹭渡搬走了。');
const seen = note('北城', 'seen', '阿绫亲眼见到沈舟在北城。');
const home = note('西村', 'home', '沈舟在西村定居。');
const plan = note('王城', 'destination', '沈舟打算明日去王城。');
const resolved = note('北城', 'resolved', '沈舟在北城收回了铜印。', { thread: '阿绫还印' });
const entry = (round, ...placeNotes) => ({ id: 'L0_' + round, level: 0, text: '当日剧情归档。', roundRange: String(round),
    startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, placeNotes });
const fixture = () => [entry(18, promise), entry(70, left, seen, home, plan), entry(105, resolved)];
const chat = count => Array.from({ length: count }, (_, i) => [{ is_user: true, mes: '请求' + i }, { is_user: false, mes: '回应' + i }]).flat();
const turn = (roundNumber, dialogueText) => ({ roundNumber, dialogueText, startMessageId: roundNumber * 2 - 2,
    endMessageId: roundNumber * 2 - 1, shouldCommit: () => true });
const settings = { ...DEFAULT_SETTINGS, placeMemory: true, apiUrl: 'https://fixture.invalid/v1', apiKey: 'fixture', model: 'test', summaryRetryCount: 0 };

test('a 100th-round return uses only established local clues, and a later settlement follows the original promise', () => {
    const archive = fixture();
    const asOf = (query, bound) => recallPlaces(buildPlaceAtlas(archive, bound), query).map(hit => hit.note);
    const atReturn = asOf('回旧渡口看看', 198);
    for (const expected of [promise, seen, home, plan]) assert.ok(atReturn.includes(expected));
    assert.ok(!atReturn.includes(resolved));
    assert.deepEqual(asOf('回渡口看看', 198), atReturn);
    assert.ok(asOf('重返白鹭渡', 212).includes(resolved));
    const atlas = buildPlaceAtlas(archive);
    assert.equal(placeHistory(atlas, atlas.places.find(place => place.name === '白鹭渡'))[0].note, resolved);
    assert.deepEqual(asOf('回旧渡口看看', 39), [promise]);
    assert.deepEqual(asOf('在城外扎营', 212), []);
    assert.deepEqual(asOf('回白鹭渡', 34), []);
});

test('exact shared aliases need a region, and future place names cannot identify past scenes', () => {
    const other = note('柳汀渡', 'event', '北港发生了一次洪水。', { aliases: ['旧渡口'], region: '北港' });
    const archive = [entry(1, promise), entry(2, other)];
    const atlas = buildPlaceAtlas(archive);
    assert.deepEqual(recallPlaces(atlas, '回旧渡口'), []);
    assert.deepEqual(recallPlaces(atlas, '回渡口'), []);
    assert.deepEqual(recallPlaces(atlas, '回北港的旧渡口').map(hit => hit.note), [other]);
    assert.deepEqual(recallPlaces(buildPlaceAtlas(archive, 1), '回柳汀渡'), []);
    const same = buildPlaceAtlas([entry(1, promise), entry(2, { ...promise, region: '北港', aliases: [] })]);
    assert.deepEqual(recallPlaces(same, '回白鹭渡看看'), []);
    assert.deepEqual(recallPlaces(same, '回南港的白鹭渡').map(hit => hit.note), [promise]);
});

test('archives follow L0 removal, source round remapping, backup, recovery and rollback', () => {
    const original = chat(3), memory = createEmptyMemoryData();
    memory.archivePool = [entry(1, promise), entry(2, seen), entry(3, resolved)];
    memory.levels[0] = memory.archivePool.slice();
    const backup = createMemoryBackup(memory, 'signature');
    const copy = parseMemoryBackup(JSON.stringify(backup), 'signature').memory;
    assert.deepEqual(copy.archivePool[0].placeNotes, [promise]);
    const checkpoint = createRecoveryPoint(copy, original, '删除来源前');
    const remaining = original.filter((_, i) => i !== 2 && i !== 3);
    reconcileMemoryAfterMessageDeletion(copy, remaining, buildChatMessageFingerprint(original));
    const hits = recallPlaces(buildPlaceAtlas(copy.archivePool), '去旧渡口');
    assert.deepEqual(hits.map(({ note, roundRange }) => [note.kind, roundRange]), [['promise', '1'], ['resolved', '2']]);
    rollbackMemoryFromMessageIndex(copy, 2);
    assert.deepEqual(recallPlaces(buildPlaceAtlas(copy.archivePool), '去旧渡口').map(hit => hit.note), [promise]);
    assert.deepEqual(restoreRecoveryPoint(checkpoint, original).archivePool[1].placeNotes, [seen]);
    backup.memory.archivePool[0].placeNotes = [{ ...promise, visibility: 'private' }];
    assert.throws(() => parseMemoryBackup(JSON.stringify(backup), 'signature'), /地点档案/);
});

test('important place events piggyback on each L0 mode and private, unsupported or unquoted entries never enter the atlas', async t => {
    const inputs = [], good = note('白鹭渡', 'event', '沈舟在白鹭渡见证复航。');
    t.mock.method(globalThis, 'fetch', async (_url, opts) => {
        inputs.push(JSON.parse(opts.body).messages);
        const payload = { l0_summary: good.evidence, keywords: ['白鹭渡'], stateUpdate: { version: 1, baseRound: 0, changes: {} },
            placeNotes: [good, good, { ...good, visibility: 'private' }, { ...good, evidence: '某段不存在的正文' },
                { ...good, evidence: '机器数据内的证据' }, { ...good, name: '王城' }, { ...good, people: ['不存在'] }, { ...good, kind: 'unsupported' }] };
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }));
    });
    for (const stateUpdateMode of ['with_summary', 'main_response', 'independent']) {
        const memory = createEmptyMemoryData();
        await summarizeSingleTurn({ ...settings, stateUpdateMode }, memory, turn(1, good.evidence + '<suwei_state>机器数据内的证据</suwei_state>'));
        assert.deepEqual(normalizeMemoryData(memory).archivePool[0].placeNotes, [good]);
    }
    assert.ok(inputs.every(messages => messages[0].content.includes('placeNotes')));
    const disabled = createEmptyMemoryData();
    await summarizeSingleTurn({ ...settings, placeMemory: false }, disabled, turn(1, good.evidence));
    assert.equal(inputs.length, 4);
    assert.ok(!inputs.at(-1)[0].content.includes('placeNotes'));
    assert.equal(disabled.archivePool[0].placeNotes, undefined);
    assert.deepEqual(normalizePlaceNotes('bad'), []);
    assert.ok(!placeArchiveHints(fixture(), '沈舟今天在北城', 2).includes('阿绫还印'));
    assert.match(placeArchiveHints(fixture(), '沈舟今天在北城', 140), /阿绫还印/);
});

test('history preview and assembly use dated observations, respect switch and generation bounds, and preserve the assistant tail', () => {
    const memory = createEmptyMemoryData(), story = chat(110);
    memory.archivePool = fixture();
    const build = (end, type = 'normal', enabled = true) => buildChatHistoryReplacement(memory, story, story.slice(0, end + 1),
        { ...DEFAULT_SETTINGS, placeMemory: enabled, enableRetrieval: false }, [], '', { generationEnd: end, generationType: type, placeQuery: '回旧渡口看看' });
    const preview = build(198);
    const injected = preview.messages.filter(m => m.extra?.suwei_kind === 'place').map(m => m.mes).join('\n');
    assert.match(injected, /第 18 轮/);
    assert.match(injected, /当时在场（沈舟）.*沈舟在北城/);
    assert.match(injected, /当时确认的住处.*西村/);
    assert.match(injected, /当时的行程计划.*王城/);
    assert.ok(!injected.includes(resolved.evidence));
    assert.equal(preview.messages.at(-1).mes, story[198].mes);
    assert.ok(preview.retrieval.some(hit => hit.roundRange === '18' && hit.reason.includes('旧渡口')));
    assert.equal(build(198, 'normal', false).retrieval.length, 0);
    assert.ok(!build(209, 'continue').text.includes(resolved.evidence));
    assert.equal(build(209, 'continue').messages.at(-1).mes, story[209].mes);
    assert.ok(!build(34, 'swipe').text.includes(promise.evidence));
});

const passage = (time, state, extra = {}) => note('芦荻港', 'change', time + '芦荻港' + state + '。',
    { time, state, stateKey: '通航', people: [], ...extra });
const opened = passage('第8天', '全面恢复通航');
const closed = passage('第2天', '封航');
test('模型漏填时间时，插叙中的明确事发日优先，日期不清的回忆不沿用主线时钟', () => {
    const save = (evidence, time = '') => normalizePlaceNotes([{ ...closed, time, evidence }],
        { fromModel: true, sourceText: evidence, storyTime: '第8天' })[0];
    const older = save('他回忆起第2天芦荻港封航。');
    assert.equal(older.time, '第2天');
    const atlas = buildPlaceAtlas([entry(1, opened), entry(2, older)]);
    assert.equal(atlas.places[0].states.get('通航').note.state, opened.state);
    assert.equal(save('他回忆起当年芦荻港封航。').time, undefined);
    assert.equal(save('他回忆起第2天至第4天芦荻港封航。').time, undefined);
    for (const [lead, time] of [['第8天，他回忆起第2天', '第2天'], ['第8天，他回忆起当年', undefined]]) {
        const evidence = '芦荻港封航。';
        const [saved] = normalizePlaceNotes([{ ...closed, evidence, time: '' }],
            { fromModel: true, sourceText: lead + evidence, storyTime: '第8天' });
        assert.equal(saved.time, time, lead);
    }
    assert.equal(save('他回忆起2026年5月2日 08:30芦荻港封航。').time, '2026年5月2日 08:30');
    assert.equal(save('芦荻港封航。').time, '第8天');
    assert.equal(save('他回忆起芦荻港封航。', '第2天').time, '第2天');
});
const portHits = (archive, end, query = '我重返芦荻港。') => recallPlaces(buildPlaceAtlas(archive, end), query);
const portPrompt = (memory, story, options = {}) => buildChatHistoryReplacement(memory, story, story, settings, [], '阿青',
    { placeQuery: '我重返芦荻港。', ...options });

for (const flashback of [true, false]) test('地点现状、历史和注入遵循事发时间，删楼与回滚重新选择 · 插叙=' + flashback, () => {
    const memory = createEmptyMemoryData(), story = chat(2);
    const notes = flashback ? [opened, closed] : [closed, opened];
    memory.archivePool = notes.map((item, i) => entry(i + 1, item));
    memory.levels[0] = memory.archivePool.slice();
    const before = structuredClone(memory);
    const atlas = buildPlaceAtlas(memory.archivePool);
    assert.equal(atlas.places[0].states.get('通航').note, opened);
    assert.deepEqual(placeHistory(atlas, atlas.places[0]).map(hit => hit.note), notes.slice().reverse());
    const hits = portHits(memory.archivePool);
    assert.deepEqual(hits.filter(hit => hit.isCurrent).map(hit => hit.note), [opened]);
    assert.match(formatPlaceHit(hits.find(hit => !hit.isCurrent)), /历史状态.*封航/);
    assert.deepEqual(portHits(memory.archivePool, 1).map(hit => hit.note), [notes[0]]);
    const result = portPrompt(memory, [...story, { is_user: true, mes: '我重返芦荻港。' }]);
    const text = result.injections.filter(row => row.kind === 'place').map(row => row.text).join('\n');
    assert.match(text, /最新记录 · 通航：全面恢复通航/);
    assert.match(text, /历史状态，已被更新 · 通航：封航/);
    assert.deepEqual(memory, before);
    const copy = structuredClone(memory);
    reconcileMemoryAfterMessageDeletion(copy, story.slice(2), buildChatMessageFingerprint(story));
    assert.deepEqual(portHits(copy.archivePool).filter(hit => hit.isCurrent).map(hit => hit.note), [notes[1]]);
    rollbackMemoryFromMessageIndex(memory, 2);
    assert.deepEqual(portHits(memory.archivePool).filter(hit => hit.isCurrent).map(hit => hit.note), [notes[0]]);
});

test('同日按楼层，异历或精度冲突不冒充现状，手改状态只修订本条，分区独立', () => {
    const manual = { ...opened, state: '仅限商船', manualState: true };
    const archive = [entry(1, opened), entry(2, manual), entry(3, closed)];
    const current = portHits(archive).find(hit => hit.isCurrent);
    assert.equal(current.note, manual);
    assert.match(formatPlaceHit(current), /手工修订.*仅限商船/);
    assert.doesNotMatch(formatPlaceHit(current), /全面恢复通航/);
    for (const time of ['2026-12-20', '第8天 11:00', '仲夏', '']) {
        const hits = portHits([...archive, entry(4, passage(time, '改道'))]);
        assert.ok(!hits.some(hit => hit.isCurrent), time);
        for (const hit of hits.filter(hit => ['2', '4'].includes(hit.roundRange))) {
            assert.match(formatPlaceHit(hit), /时间先后未明/);
        }
    }
    const split = [entry(1, { ...opened, region: '北城' }), entry(2, { ...closed, region: '南城' })];
    assert.equal(portHits(split).length, 0);
    assert.equal(portHits(split, 3, '北城芦荻港')[0].note.state, opened.state);
    assert.equal(portHits(split, 3, '南城芦荻港')[0].note.state, closed.state);
});

test('十轮对话的地点预算先保现状，压缩或省略时预览与实际注入一致', () => {
    const memory = createEmptyMemoryData();
    memory.stateLedger = { time: '第9天', characters: {
        阿青: { present: true, location: '客栈' }, 阿舟: { present: true, location: '客栈', inventory: ['铜印：随身'] },
        许沧澜: { present: false, location: '芦荻港', statusAndAction: '修补旧船' },
    }, todosAndPromises: [] };
    const events = [closed, { ...opened, evidence: '第8天芦荻港修缮工程结束，船厂新建了一座修理坞，海关完成验收，城里的商会在港口见证开幕式，大批商船穿过防波堤，旧航线全面恢复通航。' }];
    const filler = '夜色沉沉，客栈大堂里灯火依然明亮。窗外的雨声未歇，楼上偶尔传来一声轻响。阿青朝楼梯口看去，片刻后又转过身来，继续低头喝茶。';
    memory.lastProcessedRound = 10;
    memory.lastProcessedMessageId = 19;
    const story = chat(10);
    for (let i = 0; i < 10; i++) {
        memory.archivePool.push({ ...entry(i+1, ...events.slice(i, i+1)), text: i < 2 ? '船工在港口商议航线。' : '旅人在客栈歇脚。' });
        story[i*2].mes = '继续。';
        story[i*2+1].mes = events[i]?.evidence ?? (i >= 5 ? filler.repeat(30).slice(0, 804) : '天色如常。');
    }
    memory.levels[0] = memory.archivePool.slice(-3);
    memory.levels[1] = [{ level: 1, id: 'L1_1', roundRange: '1-5', text: '商会与船厂经历了数次变迁，阿青留在客栈。', startMessageId: 0, endMessageId: 9 }];
    story.push({ is_user: true, mes: '我重返芦荻港。' });
    const before = structuredClone(memory);
    const places = plan => plan.injections.filter(hit => hit.kind === 'place').map(hit => hit.text).join('\n');
    const small = portPrompt(memory, story, { contextSize: 8192 });
    assert.equal(small.rawStart, 10);
    assert.match(places(small), /最新记录 · 通航：全面恢复通航/);
    assert.ok(small.selection.find(item => item.kind === 'place' && item.roundRange === '2').injected);
    assert.equal(small.omitted.some(item => item.kind === 'place' && item.roundRange === '1'), !places(small).includes('封航'));
    const large = places(portPrompt(memory, story, { contextSize: 16384 }));
    assert.match(large, /封航/);
    assert.ok(large.includes(events[1].evidence));
    for (const contextSize of [1024, 7900, 8000, 8100, 8200, 8300, 8400, 8500]) {
        const plan = portPrompt(memory, story, { contextSize });
        assert.ok(!places(plan).includes('封航') || places(plan).includes('全面恢复通航'), String(contextSize));
        assert.ok(plan.injections.some(row => row.kind === 'ledger'));
        assert.equal(plan.selection.filter(item => item.injected).reduce((sum, item) => sum + item.tokens, 0), plan.budget.memoryUsedTokens);
    }
    assert.deepEqual(memory, before);
});
