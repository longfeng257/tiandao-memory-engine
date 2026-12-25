import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlaceAtlas, recallPlaces, normalizePlaceNotes, placeArchiveHints, placeHistory } from '../place-memory.js';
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
