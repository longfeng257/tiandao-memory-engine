import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveRecordKey, archiveEditFields, changeArchiveRecord, locateArchiveRecord, relationHistoryKeys, growthRecord,
    playerArchiveView, roundArchiveChanges } from '../archive-records.js';
import { createEmptyMemoryData, recordStateLedger, getStateLedgerCursor, normalizeMemoryData, DEFAULT_SETTINGS } from '../memory-engine.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { buildLiveArchiveSource, getArchiveReadView } from '../live-archive.js';
import { normalizePlaceNotes, placeEventText, isPlaceEvent, buildPlaceAtlas } from '../place-memory.js';
import { worldStoryRecords, normalizeWorldNotes, playerNamesThrough } from '../world-story.js';
import { buildRelationshipIndex, projectRelationships } from '../relationship-memory.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { applyFactChanges } from '../long-term-memory.js';
import { renderNarrativeView } from '../narrative-view.js';
import { narrativeGroups } from '../narrative-memory.js';

const settings = { placeMemory: true, worldMode: 'review', narrativeMemory: true, relationshipMemory: true };
const chars = { '旅人': { canonicalName: '林澈', aliases: ['阿澈'], present: true }, '杨柳': { present: false }, '石头': { present: true } };
const place = { name: '广场', aliases: [], region: '', people: [], thread: '', kind: 'event', visibility: 'public',
    event: '中央新建了一尊雕像', time: '庆历三年八月初二', evidence: '广场中央新建了一尊雕像。' };
const world = { actor: '杨柳', thread: '修船', activity: '已买到船板', stage: 'active', time: '第二天', location: '南岸',
    evidence: '杨柳已买到船板。', kind: 'observed', visibility: 'hidden', observable: '', impact: 'routine' };
const relation = { from: '石头', to: '杨柳', kind: 'attitude', topic: '信任', state: '信赖', evidence: '石头信赖杨柳。',
    status: 'active', visibility: 'public', knownBy: [] };
const clue = { name: '账册', topic: '下落', visibility: 'public', status: 'active', kind: 'clue', people: [], places: [],
    state: '藏在井底', evidence: '账册藏在井底。', tags: [] };
const payload = { placeNotes: [place], worldNotes: [world], relationNotes: [relation], narrativeNotes: [clue] };
const build = (archive, n = 1, extra = {}) => buildLiveArchiveSource({ archive }, settings, {
    sourceText: Object.values(archive).flat().map(note => note.evidence).join(''),
    characters: chars, userName: '旅人', startMessageId: 2 * n - 2, endMessageId: 2 * n - 1,
    allowWorldSimulation: true, roundRange: String(n), ...extra,
});
function fixture() {
    const memory = createEmptyMemoryData();
    const archiveSource = build(payload);
    recordStateLedger(memory, { roundNumber: 1, endMessageId: 1, archiveSource },
        { time: '第二天', characters: structuredClone(chars), todosAndPromises: [] });
    return memory;
}
const reload = memory => parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'fixture', 100)), 'fixture').memory;
const keyFor = (field, record) => archiveRecordKey('fixture', field, record);
const edit = (memory, field, key, patch) => changeArchiveRecord(memory, 'fixture', field, key, patch);

function promptFor(memory, names = ['旅人', '旅人']) {
    const chat = [{ is_user: true, name: names[0], mes: '过了几日。' }, { is_user: false, mes: '到了第二天。' },
        { is_user: true, name: names[1], mes: '石头和杨柳呢？' }];
    return buildChatHistoryReplacement(memory, chat, chat, { ...DEFAULT_SETTINGS, ...settings,
        autoHideOldMessages: false, sceneMemory: false }, [], names[1],
        { generationEnd: 2, relationshipQuery: '石头和杨柳' }).messages;
}

test('旧存档中主线不会混入生成用的支线，仍能读到真正的场外进展', () => {
    const memory = fixture(), source = memory.stateSync.archives[0];
    const observable = { ...source.worldNotes[0], visibility: 'observable', observable: '南岸船板已到货' };
    source.worldNotes = [observable, ...['替阿澈送信', '陪旅人散步', '接送旧称过河'].map((thread, i) => ({
        ...observable, thread, id: 'old-' + i, observable: '旧主线消息' + i,
    }))];
    const text = promptFor(memory, ['旧称', '旅人']).filter(m => m.extra?.suwei_kind === 'world').map(m => m.mes).join('');
    assert.match(text, /南岸船板已到货/);
    assert.doesNotMatch(text, /旧主线消息/);
    assert.equal(source.worldNotes.length, 4);
});

test('手改关系后仅知情者召回新状态，存档不保留旧引文', () => {
    const memory = fixture();
    const source = getArchiveReadView(memory)[0];
    const key = keyFor('relationNotes', { ...source, sourceId: source.id, note: source.relationNotes[0] });
    edit(memory, 'relationNotes', key, { state: '保持警惕' });
    const loaded = reload(memory);
    const relationText = viewer => promptFor(loaded, ['旅人', viewer]).find(m => m.extra?.suwei_kind === 'relationship')?.mes || '';
    const text = relationText('石头');
    assert.match(text, /保持警惕/);
    assert.doesNotMatch(text, /信赖/);
    assert.equal(relationText('旅人'), '');
    assert.equal(loaded.stateSync.archives[0].relationNotes[0].evidence, undefined);
});

test('纠正往来分类同步原档、活动层和逐轮副本，保留知情范围与手动选择', () => {
    const memory = fixture(), live = memory.stateSync.archives[0];
    const old = { ...live.relationNotes[0], kind: 'other', topic: '移交钥匙', state: '把钥匙交给杨柳，交由他主导今晚的行动',
        visibility: 'limited', knownBy: ['旅人'] };
    live.relationNotes = [structuredClone(old)];
    const source = { id: 'l0-1', level: 0, text: '原文总结保持不变', startMessageId: 0, endMessageId: 1,
        roundRange: '1', relationNotes: [structuredClone(old)] };
    memory.archivePool = [source];
    memory.levels[0] = structuredClone(memory.archivePool);
    const record = () => ({ sourceId: source.id, endMessageId: 1, roundRange: '1', note: source.relationNotes[0] });
    const key = keyFor('relationNotes', record());
    const fields = archiveEditFields(locateArchiveRecord(memory, 'fixture', 'relationNotes', key));
    assert.equal(fields.find(f => f.name === 'kind').initial, 'interaction');
    assert.equal(source.relationNotes[0].kind, 'other');
    assert.throws(() => edit(memory, 'relationNotes', key, { kind: 'promise' }), /分类/);
    for (const time of ['', '明天', '2月31日']) {
        assert.throws(() => edit(memory, 'relationNotes', key, { kind: 'anniversary', time }), /纪念日期/);
    }
    edit(memory, 'relationNotes', key, { kind: 'interaction', time: '霜月二日', place: '城门', from: '杨柳',
        to: '石头', knownBy: [], visibility: 'public' });
    const corrected = { ...old, kind: 'interaction', manualKind: true, time: '霜月二日', place: '城门' };
    for (const copy of [live, source, memory.levels[0][0]]) assert.deepEqual(copy.relationNotes, [corrected]);
    assert.throws(() => edit(memory, 'relationNotes', key, null), /已变更/);
    edit(memory, 'relationNotes', keyFor('relationNotes', record()), { kind: 'other' });
    const restored = reload(memory);
    assert.equal(restored.archivePool[0].text, source.text);
    const projection = projectRelationships(buildRelationshipIndex(getArchiveReadView(restored), chars), '石头')[0];
    assert.equal(projection.private[0].kind, 'other');
    assert.equal(projection.interaction.length, 0);
    assert.equal(restored.stateSync.archives[0].relationNotes[0].manualKind, true);
    assert.equal(getArchiveReadView(restored).flatMap(row => row.relationNotes || []).length, 1);
    edit(memory, 'relationNotes', keyFor('relationNotes', record()), { kind: 'anniversary', time: '4 月 3 日' });
    assert.equal(source.relationNotes[0].kind, 'anniversary');
    edit(memory, 'relationNotes', keyFor('relationNotes', record()), null);
    for (const copy of [live, source, memory.levels[0][0]]) assert.equal(copy.relationNotes, undefined);
});

function correspondenceFixture(kind = 'other') {
    const memory = fixture(), live = memory.stateSync.archives[0];
    const first = { ...live.relationNotes[0], kind, topic: '城门托付', state: '把钥匙留给杨柳',
        time: '4月2日', place: '城门', knownBy: ['旅人'] };
    live.relationNotes = [first];
    const source = (round, ...relationNotes) => ({ id: 'l0-' + round, level: 0, roundRange: String(round),
        startMessageId: 2 * round - 2, endMessageId: 2 * round - 1, relationNotes });
    memory.archivePool = [source(1, structuredClone(first)), source(2,
        { ...first, visibility: 'limited', knownBy: [], state: '私下托付' },
        { ...first, from: '杨柳', fromKey: '杨柳', to: '石头', toKey: '石头' },
        { ...first, kind: 'family' }, { ...first, topic: '另一件事' },
        { ...first, state: '请其代管', time: '当晚', status: 'ended' }),
    source(3, { ...first, state: '只托他看管一晚', time: '4月3日' })];
    memory.levels[0] = structuredClone(memory.archivePool);
    const key = (i, j = 0) => {
        const entry = memory.archivePool[i];
        return keyFor('relationNotes', { ...entry, sourceId: entry.id, note: entry.relationNotes[j] });
    };
    return { memory, live, key };
}

test('连同此前记录只改同向同公开范围的分类，保留原内容并同步逐轮副本', () => {
    const { memory, live, key } = correspondenceFixture();
    const before = structuredClone(memory.archivePool), current = key(2);
    const history = relationHistoryKeys(memory, 'fixture', current);
    assert.deepEqual(history, [key(0), key(1, 4)]);
    assert.deepEqual(relationHistoryKeys(memory, 'fixture', key(1, 4)), [key(0)]);
    const patch = { kind: 'interaction', state: '托杨柳保管到明早', time: '4月4日', place: '南门' };
    const updated = changeArchiveRecord(memory, 'fixture', 'relationNotes', current, patch, [], history);
    assert.equal(updated, key(2));
    const reclassified = note => ({ ...note, kind: 'interaction', manualKind: true });
    const [first, second, latest] = memory.archivePool;
    assert.deepEqual(first.relationNotes, before[0].relationNotes.map(reclassified));
    assert.deepEqual(live.relationNotes, first.relationNotes);
    assert.deepEqual(second.relationNotes.slice(0, 4), before[1].relationNotes.slice(0, 4));
    assert.deepEqual(second.relationNotes[4], reclassified(before[1].relationNotes[4]));
    assert.deepEqual(latest.relationNotes, [{ ...reclassified(before[2].relationNotes[0]), ...patch }]);
    assert.deepEqual(memory.levels[0], memory.archivePool);
    const [view] = projectRelationships(buildRelationshipIndex(getArchiveReadView(memory), chars), '石头');
    assert.equal(view.interaction[0].states.length, 3);
    assert.ok(!view.public.some(row => row.topic === '城门托付' && row.kind === 'other'));
});

test('同一次经历跨知情范围和逐轮来源，改分类不把当前内容写回历史', () => {
    const { memory, live, key } = correspondenceFixture('interaction');
    const current = key(2), next = key(1, 4), privateKey = key(1);
    memory.archivePool.shift();
    memory.levels[0].shift();
    const entry = getArchiveReadView(memory)[0];
    const first = keyFor('relationNotes', { ...entry, sourceId: entry.id, note: live.relationNotes[0] });
    const history = relationHistoryKeys(memory, 'fixture', current);
    assert.deepEqual(history, [first, privateKey, next]);
    changeArchiveRecord(memory, 'fixture', 'relationNotes', current, { kind: 'attitude', topic: '信任' }, [], history);
    assert.equal(live.relationNotes[0].kind, 'attitude');
    const limited = memory.archivePool[0].relationNotes[0];
    assert.equal(limited.kind, 'attitude');
    assert.equal(limited.topic, '城门托付');
    assert.equal(limited.visibility, 'limited');
    assert.deepEqual(limited.knownBy, []);
    assert.equal(memory.archivePool.at(-1).relationNotes[0].topic, '信任');
});

test('单条修改、保留同分类与删除都不会批量覆盖历史', () => {
    for (const patch of [{ kind: 'interaction' }, { kind: 'other', state: '调整措辞' }, null]) {
        const { memory, key } = correspondenceFixture();
        const before = structuredClone(memory.archivePool.slice(0, 2));
        const history = patch?.kind === 'interaction' ? undefined : relationHistoryKeys(memory, 'fixture', key(2));
        changeArchiveRecord(memory, 'fixture', 'relationNotes', key(2), patch, [], history);
        assert.deepEqual(memory.archivePool.slice(0, 2), before);
    }
});

test('历史列表过期、不完整、日期不明或活动层不一致时，不写入任何一条', () => {
    const { memory, key } = correspondenceFixture();
    const current = key(2), history = relationHistoryKeys(memory, 'fixture', current);
    const save = (keys, kind = 'interaction') => changeArchiveRecord(memory, 'fixture', 'relationNotes', current, { kind }, [], keys);
    const original = structuredClone(memory);
    for (const keys of [[], [key(0)], [key(0), key(1)], [...history].reverse(), [key(0), key(0)]]) {
        assert.throws(() => save(keys), /已变更/);
    }
    assert.throws(() => save(history, 'anniversary'), /此前记录.*纪念日期/);
    assert.deepEqual(memory, original);
    memory.levels[0][2].relationNotes[0].state = '活动层另有修改';
    const conflicting = structuredClone(memory);
    assert.throws(() => save(history), /已变更/);
    assert.deepEqual(memory, conflicting);
    memory.archivePool[0].relationNotes[0].state = '原档已修改';
    assert.throws(() => save(history), /已变更/);
});

test('旧称仅在实际使用后生效，隐藏重名记录不会给另一条支线错误授权', () => {
    const chat = [{ is_user: true, name: '旧称' }, { is_user: false, name: '旁白' }, { is_user: true, name: '将来的称呼' }];
    assert.deepEqual(playerNamesThrough(chat, '旅人', 1), ['旅人', '旧称']);
    const memory = fixture(), source = memory.stateSync.archives[0];
    const original = { ...source.worldNotes[0], kind: 'proposed', decision: 'pending' };
    source.worldNotes = [original, { ...original, thread: '寻找旧称' }];
    source.worldDecisions = [{ id: original.id, atMessageId: 1, decision: 'accepted' }];
    const visible = worldStoryRecords(playerArchiveView(memory, ['旅人', '旧称']));
    assert.deepEqual(visible.map(r => r.note.decision), ['pending']);
    assert.equal(source.worldDecisions.length, 1);
});

test('支线手改若变成玩家任务应明确报错，删除时只清掉本事项的跨轮审批', () => {
    const memory = fixture(), source = memory.stateSync.archives[0];
    const note = source.worldNotes[0];
    Object.assign(note, { kind: 'proposed', decision: 'pending' });
    const later = { level: 0, id: 'later', roundRange: '2', startMessageId: 2, endMessageId: 3, text: '几天过去。',
        worldDecisions: [note.id, 'other'].map(id => ({ id, decision: 'accepted', atMessageId: 3 })) };
    memory.archivePool.push(later);
    memory.levels[0].push(structuredClone(later));
    const key = keyFor('worldNotes', worldStoryRecords(playerArchiveView(memory, ['旅人']))[0]);
    assert.throws(() => changeArchiveRecord(memory, 'fixture', 'worldNotes', key, { activity: '去找阿澈' }, ['旅人']), /场外事件/);
    assert.equal(note.activity, world.activity);
    edit(memory, 'worldNotes', key, null);
    for (const entry of [later, ...memory.levels[0]]) assert.deepEqual(entry.worldDecisions.map(item => item.id), ['other']);
    assert.equal(source.worldNotes, undefined);
});

test('删除重复编号支线时保留另一条支线的跨轮审批', () => {
    const memory = fixture(), source = memory.stateSync.archives[0];
    const note = { ...source.worldNotes[0], id: 'shared-thread', kind: 'proposed', decision: 'pending' };
    source.worldNotes = [note];
    const other = { level: 0, id: 'other-round', roundRange: '2', startMessageId: 2, endMessageId: 3,
        worldNotes: [{ ...note, thread: '另一条支线', activity: '推进另一条支线' }],
        worldDecisions: [{ id: note.id, decision: 'accepted', atMessageId: 3 }] };
    memory.archivePool.push(other);
    memory.levels[0].push(structuredClone(other));
    const record = worldStoryRecords(playerArchiveView(memory, ['旅人']))[0];
    edit(memory, 'worldNotes', keyFor('worldNotes', record), null);
    assert.deepEqual(other.worldDecisions.map(change => change.id), [note.id]);
    assert.deepEqual(memory.levels[0][0].worldDecisions.map(change => change.id), [note.id]);
});

test('即使旧逐轮副本与 L0 的附加字段不同，编辑后也只保留一份可见记录，删除不复活', () => {
    const memory = fixture();
    const entry = { level: 0, id: 'same', startMessageId: 0, endMessageId: 1, roundRange: '1',
        text: '本轮剧情', placeNotes: [{ ...place, time: '八月初二' }] };
    memory.archivePool.push(entry);
    memory.levels[0].push(structuredClone(entry));
    const rows = () => buildPlaceAtlas(getArchiveReadView(memory)).places[0]?.records || [];
    assert.equal(rows().length, 1);
    edit(memory, 'placeNotes', keyFor('placeNotes', rows()[0]), { event: '铜像落成' });
    assert.equal(rows().length, 1);
    edit(memory, 'placeNotes', keyFor('placeNotes', rows()[0]), null);
    assert.equal(buildPlaceAtlas(getArchiveReadView(reload(memory))).places.length, 0);
});

test('脉络只隐藏被逐轮来源覆盖的旧 L0 副本，保留独有与非重叠历史', () => {
    const memory = fixture();
    const legacyNote = structuredClone(clue);
    const legacyOnly = { ...clue, name: '旧账', topic: '来处', state: '留在旧档', evidence: '旧账留在旧档。' };
    const changed = { ...clue, state: '已确认', status: 'resolved', evidence: '账册已经确认。' };
    const overlapping = { level: 0, id: 'legacy-narrative', startMessageId: 0, endMessageId: 1, roundRange: '1',
        narrativeNotes: [legacyNote, legacyOnly, changed] };
    const nonOverlapping = { level: 0, id: 'later-narrative', startMessageId: 2, endMessageId: 3, roundRange: '2',
        narrativeNotes: [legacyNote] };
    memory.archivePool.push(overlapping, nonOverlapping);
    memory.levels[0].push(structuredClone(overlapping), structuredClone(nonOverlapping));

    const view = getArchiveReadView(memory);
    const rows = view.flatMap(entry => entry.narrativeNotes || []);
    assert.equal(rows.filter(note => note.name === clue.name && note.state === clue.state).length, 2,
        '非重叠来源的同一脉络仍应可见');
    assert.equal(rows.filter(note => note.name === clue.name && note.state === '已确认').length, 1,
        '同区间但状态不同的历史不能被误合并');
    assert.deepEqual(view.find(entry => entry.id === overlapping.id).narrativeNotes.map(note => note.name), ['旧账', '账册']);
    assert.equal(narrativeGroups(view).find(group => group.name === clue.name).records.length, 3);
});

test('脉络跨 L0 与逐轮来源编辑删除后保持同步且重载不复活', () => {
    const memory = fixture();
    const legacy = { level: 0, id: 'legacy-narrative', startMessageId: 0, endMessageId: 1, roundRange: '1', text: '旧档剧情',
        narrativeNotes: [structuredClone(clue), { ...clue, name: '旧账', topic: '来处', state: '留在旧档', evidence: '旧账留在旧档。' }] };
    memory.archivePool.push(legacy);
    memory.levels[0].push(structuredClone(legacy));
    const recordKey = (entry, note) => keyFor('narrativeNotes', {
        note, sourceId: entry.id, endMessageId: entry.endMessageId, roundRange: entry.roundRange,
    });
    const legacyEntry = getArchiveReadView(memory, Infinity, { includeLegacyNarrative: true })
        .find(entry => entry.id === legacy.id);
    edit(memory, 'narrativeNotes', recordKey(legacyEntry, legacyEntry.narrativeNotes[0]), { state: '已核实' });
    assert.equal(memory.stateSync.archives[0].narrativeNotes[0].state, '已核实');
    assert.equal(memory.archivePool.find(entry => entry.id === legacy.id).narrativeNotes[0].state, '已核实');

    const stateEntry = getArchiveReadView(memory, Infinity, { includeLegacyNarrative: true })
        .find(entry => entry.stateArchiveSource);
    edit(memory, 'narrativeNotes', recordKey(stateEntry, stateEntry.narrativeNotes[0]), null);
    const reloaded = reload(memory);
    const visible = getArchiveReadView(reloaded).flatMap(entry => entry.narrativeNotes || []);
    assert.deepEqual(visible.map(note => note.name), ['旧账']);
});


test('地点留痕保留重大变化和初次约会，过滤出入、守睡和关门，正常空结果不会补跑', () => {
    const records = ['小雅每天都在广场。', '小雅还在广场。', '小雅不在广场。', '小雅来到广场。', '小雅离开广场。',
        '小雅在广场守着小明睡觉。', '小雅关上了广场的大门。', '小雅在广场值夜。'].map(evidence => ({
        ...place, people: ['小雅'], time: '', event: '', evidence }));
    for (const kind of ['seen', 'left', 'home', 'destination']) records.push({ ...records[0], kind });
    const room = { ...place, name: '客房', time: '', event: '发生火灾', evidence: '客房发生火灾。' };
    const date = { ...place, people: ['小明', '小雅'], event: '第一次约会', evidence: '小明与小雅在广场第一次约会。' };
    const a = build({ placeNotes: records, narrativeNotes: [] });
    assert.equal(a.placeNotes, undefined);
    assert.ok(a.processed.includes('placeNotes'));
    assert.equal(a.archiveIssues, undefined);
    const b = build({ placeNotes: [...records, place, room, date], narrativeNotes: [] }, 2, { storyTime: '七月初一' });
    assert.deepEqual(b.placeNotes.map(placeEventText), ['中央新建了一尊雕像', '发生火灾', '第一次约会']);
    assert.deepEqual(b.placeNotes.map(item => item.time), [place.time, '七月初一', place.time]);
    assert.equal(b.archiveIssues, undefined);
    assert.ok(isPlaceEvent({ ...room, evidence: '关上房门后，客房发生火灾。' }));
    assert.equal(build({ placeNotes: [room] }, 3, { storyTime: '第三天', roundRange: '1-3' }).placeNotes[0].time, undefined);
    const invalid = build({ placeNotes: [place] }, 1, { sourceText: '空无一人' });
    assert.ok(invalid.archiveIssues.includes('placeNotes'));
    assert.equal(normalizePlaceNotes([{ ...place, kind: 'state', stateKey: '雕像', state: '倒塌', manualState: true }],
        { fromModel: true, sourceText: place.evidence }).length, 0);
});

test('地点回忆提示与玩家档案视图使用同一日常事件过滤', () => {
    const memory = fixture(), source = memory.stateSync.archives[0];
    source.placeNotes = [
        { ...place, event: '小雅仍在广场休息', evidence: '小雅仍在广场休息。' },
        { ...place, event: '铜像落成', evidence: '广场中央的新铜像正式落成。' },
    ];
    const chat = [{ is_user: true, name: '旅人', mes: '过了几日。' }, { is_user: false, mes: '到了第二天。' },
        { is_user: true, name: '旅人', mes: '回广场看看' }];
    const result = buildChatHistoryReplacement(memory, chat, chat, { ...DEFAULT_SETTINGS, ...settings,
        autoHideOldMessages: false, sceneMemory: false }, [], '旅人',
        { generationEnd: 2, placeQuery: '广场' });
    const prompt = result.messages.filter(message => message.extra?.suwei_kind === 'place').map(message => message.mes).join('\\n');
    assert.match(prompt, /铜像落成/);
    assert.doesNotMatch(prompt, /仍在广场休息/);
});

test('地点筛选不依赖完整人物名单，也不让引文里的日常动作盖过真正的转折', () => {
    for (const event of ['小雅今天仍在广场。', '小雅、阿玉都不在广场。', '小雅在广场上。', '小雅仍留在广场休息',
        '小雅独自在广场静坐。', '小雅到场', '广场的大门紧闭。', '小雅不在，广场还剩两名守卫']) {
        const note = { ...place, event, evidence: '广场：' + event, manualEvent: true };
        const source = build({ placeNotes: [note] });
        assert.equal(source.placeNotes, undefined, event);
        assert.ok(source.processed.includes('placeNotes'), event);
    }
    for (const event of ['在场见证政权更迭', '守夜时目睹了一场劫案', '两人关门后发现了通往密室的暗道',
        '广场上第一次约会', '决定由两家共同管理']) {
        assert.equal(isPlaceEvent({ ...place, event, evidence: '小雅在广场关上了门。' }), true, event);
    }
    assert.equal(placeEventText({ ...place, event: '两人在广场上第一次约会' }), '两人第一次约会');
    const memory = fixture();
    const key = keyFor('placeNotes', buildPlaceAtlas(getArchiveReadView(memory)).places[0].records[0]);
    edit(memory, 'placeNotes', key, { event: '小雅在场' });
    assert.equal(playerArchiveView(reload(memory), [])[0].placeNotes[0].event, '小雅在场');
});

test('地点跳过普通出入、空房和睡前照看，保留同一句话里的重大后果', () => {
    const note = event => ({ ...place, name: '房间', time: '', event, evidence: '房间：' + event });
    const routine = ['小雅走进房间。', '小雅走出房间。', '小雅推门而入。', '小雅把门带上。',
        '小明留在房间照顾睡梦中的小雅', '小雅守在房间门外', '房间空无一人。', '房间内一切如常。',
        '小明在这里度过一夜', '房间里只有小雅一人。', '小雅在房间里醒来'];
    const changes = ['小雅守夜时成功阻止刺杀', '小雅推门而入，发现保险柜被盗。',
        '小明离开房间前与小雅签订了契约', '房间被改造成了图书室', '关门后两人第一次约会'];
    const source = build({ placeNotes: [...routine, ...changes].map(note), narrativeNotes: [] });
    assert.deepEqual(source.placeNotes.map(row => row.event), changes);
    assert.ok(source.processed.includes('placeNotes'));
    assert.equal(source.archiveIssues, undefined);
});

test('玩家本人、账本名与别名、现场人物以及围绕玩家的事不生成支线', () => {
    const blocked = [{ actor: '旅人' }, { actor: '石头' }, { actor: '林澈' }, { activity: '杨柳帮助阿澈找船' },
        { activity: '与玩家交谈' }, { knownBy: ['旅人'] }, { activity: '给你买了一块木板' },
        { kind: 'proposed', thread: '寻找林澈' }, { kind: 'proposed', activity: '给旅人做饭' },
        { evidence: '杨柳带着旅人去南岸。' }].map(changes => ({ ...world, ...changes }));
    const source = build({ worldNotes: [...blocked, world], narrativeNotes: [] });
    assert.deepEqual(source.worldNotes.map(note => note.activity), ['已买到船板']);
    assert.ok(source.processed.includes('worldNotes'));
    const memory = fixture();
    memory.stateSync.archives[0].worldNotes.push({ ...world, id: 'legacy', decision: 'accepted', thread: '给阿澈送信' });
    assert.equal(worldStoryRecords(playerArchiveView(memory, ['旅人'])).length, 1);
    assert.equal(worldStoryRecords(getArchiveReadView(memory)).length, 2);
    assert.equal(normalizeWorldNotes([{ ...world, kind: 'proposed', evidence: '旅人出发三天后。' }],
        { fromModel: true, userName: '旅人', characters: chars }).length, 1);
});

test('短中文玩家名不会命中普通词语，句中第一人称主线仍会隐藏', () => {
    const memory = fixture(), source = memory.stateSync.archives[0];
    source.worldNotes.push({ ...world, id: 'short-name', activity: '小雅独自在山谷里工作' },
        { ...world, id: 'involved-i', activity: '次日，我带她回城' });
    const visible = worldStoryRecords(playerArchiveView(memory, ['雅']));
    assert.deepEqual(visible.map(record => record.note.activity), ['已买到船板', '小雅独自在山谷里工作']);
    const generated = build({ worldNotes: [{ ...world, actor: '杨柳', activity: '小雅独自在山谷里工作' },
        { ...world, actor: '杨柳', activity: '次日，我带她回城' }] }, 2, { userName: '雅' });
    assert.deepEqual(generated.worldNotes.map(note => note.activity), ['小雅独自在山谷里工作']);
});

test('第一人称参与的主线不进入支线，独立行动与时间跳跃仍可保留', () => {
    const actions = ['她带我回城', '陪着我一起离开', '他奉我的命令调查南岸', '我独自回城',
        '帮助我解决难题', '保护我的家人', '找到我后送我回家', '带着我出发'];
    const notes = actions.map(activity => ({ ...world, activity }));
    const independent = { ...world, activity: '船匠自我反省，决定重开船厂' };
    const proposal = { ...world, kind: 'proposed', evidence: '我回到城里三天后。' };
    const source = build({ worldNotes: [...notes, independent, proposal] });
    assert.deepEqual(source.worldNotes.map(note => note.activity), [independent.activity, proposal.activity]);
    assert.ok(source.processed.includes('worldNotes'));
    const memory = fixture();
    memory.stateSync.archives[0].worldNotes.push(...notes.map((row, i) => ({ ...row, decision: 'accepted', id: 'main' + i })));
    assert.equal(worldStoryRecords(playerArchiveView(memory, ['旅人'])).length, 1);
});

test('焦点中的支线即便继承先前目标，编辑和删除也只操作当前进展', () => {
    const memory = fixture();
    const first = memory.stateSync.archives[0].worldNotes[0];
    first.goal = { target: '修复渡船', motive: '恢复通航', status: 'active' };
    const archiveSource = build({ worldNotes: [{ ...world, activity: '已补好船底', time: '第三天',
        goal: { target: '修复渡船', status: 'blocked' }, evidence: '杨柳已补好船底。' }] }, 2);
    recordStateLedger(memory, { roundNumber: 2, endMessageId: 3, archiveSource }, memory.stateLedger);
    const latest = memory.stateSync.archives[1];
    const focusKey = () => {
        let key;
        const html = renderNarrativeView({ ...memory, archivePool: playerArchiveView(memory, ['旅人']) }, {
            category: 'focus', actions(field, record) {
                if (field === 'worldNotes') key = keyFor(field, record);
                return '';
            },
        });
        assert.match(html, /恢复通航/);
        return key;
    };
    edit(memory, 'worldNotes', focusKey(), { activity: '已修补一半' });
    assert.equal(latest.worldNotes[0].activity, '已修补一半');
    assert.equal(latest.worldNotes[0].goal.motive, undefined);
    edit(memory, 'worldNotes', focusKey(), null);
    assert.equal(latest.worldNotes, undefined);
    assert.equal(first.activity, world.activity);
});

test('个人时间线解析旧档人物身份后，仍可编辑未绑定身份的原经历', () => {
    const memory = fixture();
    const source = memory.stateSync.archives[0];
    source.narrativeNotes = [{ ...clue, name: '杨柳', kind: 'experience', visibility: 'private', evidence: '杨柳找到了账册。' }];
    let key;
    renderNarrativeView({ ...memory, archivePool: playerArchiveView(memory, ['旅人']) }, {
        category: 'timeline', person: '杨柳', actions(field, record) {
            if (field === 'narrativeNotes') key = keyFor(field, record);
            return '';
        },
    });
    assert.ok(key);
    edit(memory, 'narrativeNotes', key, { state: '记下了账册的位置' });
    assert.equal(source.narrativeNotes[0].state, '记下了账册的位置');
    assert.equal(source.narrativeNotes[0].ownerEntityId, undefined);
    assert.equal(source.narrativeNotes[0].visibility, 'private');
});

test('同一经历的旧称解析和去重不受编辑入口影响，显示层的私密标记不写回来源', () => {
    const legacy = { ...clue, name: '阿澈', kind: 'experience', evidence: '阿澈找到了账册。' };
    const entry = { id: 'old', level: 0, startMessageId: 0, endMessageId: 1, roundRange: '1', visibility: 'private',
        narrativeNotes: [legacy, { ...legacy, ownerEntityId: '旅人' }] };
    for (const includeRecords of [true, false]) {
        const [group] = narrativeGroups([entry], Infinity, chars, { includeRecords });
        assert.equal(group.records.length, 1);
        assert.equal(group.records[0].note.visibility, 'private');
        assert.equal(group.records[0].note.ownerEntityId, '旅人');
        assert.deepEqual(group.records[0].sourceNote, includeRecords ? legacy : undefined);
    }
    assert.equal(legacy.visibility, 'public');
    assert.equal(legacy.ownerEntityId, undefined);
});

test('逐轮地点、关系、脉络和支线均可从展示项修改和删除，保留覆盖、隐私及备份', () => {
    let memory = fixture();
    const fields = { placeNotes: ['event', '石雕落成'], worldNotes: ['activity', '已备齐船板'],
        relationNotes: ['state', '深信不疑'], narrativeNotes: ['state', '账册已转移'] };
    function keys() {
        const pool = playerArchiveView(memory, ['旅人']);
        const result = {};
        const log = buildPlaceAtlas(pool).places[0]?.records[0];
        if (log) result.placeNotes = keyFor('placeNotes', log);
        const record = worldStoryRecords(pool)[0];
        if (record) result.worldNotes = keyFor('worldNotes', record);
        const index = buildRelationshipIndex(pool, chars);
        const projected = projectRelationships(index, '石头', { includeRecords: true })[0];
        if (projected) result.relationNotes = keyFor('relationNotes', projected.public[0].states[0].record);
        renderNarrativeView({ ...memory, archivePool: pool }, { category: 'clue',
            actions(field, record) { result[field] = keyFor(field, record); return ''; } });
        return result;
    }
    for (const [field, [name, value]] of Object.entries(fields)) {
        const key = keys()[field];
        assert.ok(key);
        const before = structuredClone(locateArchiveRecord(memory, 'fixture', field, key).value);
        assert.throws(() => changeArchiveRecord(memory, 'another', field, key, null), /无法唯一定位/);
        edit(memory, field, key, { [name]: value, evidence: '伪造', visibility: 'public', decision: 'accepted' });
        assert.throws(() => edit(memory, field, key, null), /无法唯一定位/);
        memory = reload(memory);
        const updated = memory.stateSync.archives[0][field][0];
        assert.equal(updated[name], value);
        assert.equal(updated.visibility, before.visibility);
        assert.equal(updated.evidence, before.evidence);
        edit(memory, field, keys()[field], null);
        memory = reload(memory);
        assert.equal(memory.stateSync.archives[0][field], undefined);
        assert.ok(memory.stateSync.archives[0].processed.includes(field));
        assert.equal(memory.archivePool.length, 0);
    }
    assert.equal(getArchiveReadView(memory).length, 0);
});

test('手改 L0 与重叠逐轮记录同步，删除后重载不复活，不碰旧剧情或其他事件', () => {
    const memory = fixture();
    const source = memory.stateSync.archives[0];
    const entry = { level: 0, id: 'one', startMessageId: 0, endMessageId: 1, roundRange: '1',
        text: '原剧情未改动', placeNotes: [place, { ...place, name: '北街' }] };
    memory.archivePool.push(entry);
    memory.levels[0].push(structuredClone(entry));
    const key = () => keyFor('placeNotes', buildPlaceAtlas(getArchiveReadView(memory)).places[0].records[0]);
    edit(memory, 'placeNotes', key(), { time: '五月二日', people: '甲、乙', event: '新雕像揭幕' });
    assert.deepEqual(source.placeNotes[0].people, ['甲', '乙']);
    assert.equal(memory.levels[0][0].placeNotes[0].event, '新雕像揭幕');
    assert.equal(buildPlaceAtlas(getArchiveReadView(memory)).places[0].records.length, 1);
    edit(memory, 'placeNotes', key(), null);
    const saved = reload(memory);
    assert.equal(saved.archivePool[0].text, '原剧情未改动');
    assert.deepEqual(buildPlaceAtlas(getArchiveReadView(saved)).places.map(item => item.name), ['北街']);
    assert.equal(saved.stateSync.archives[0].placeNotes, undefined);
});

test('总览按当前档案来源和实际审批时间取全量，不重复旧轮、旧 L0 脉络和旧事实', () => {
    const memory = fixture();
    const first = memory.stateSync.archives[0];
    first.worldNotes[0].kind = 'proposed';
    first.worldNotes[0].decision = 'pending';
    first.worldDecisions = [{ id: first.worldNotes[0].id, atMessageId: 3, decision: 'accepted' }];
    const archiveSource = build({ placeNotes: [{ ...place, name: '东港', event: '东港失火', evidence: '东港失火。' }],
        narrativeNotes: ['clue', 'chapter', 'faction', 'experience'].map((kind, n) => ({ ...clue, topic: '新线' + n, kind })) }, 2);
    recordStateLedger(memory, { roundNumber: 2, endMessageId: 3, archiveSource }, memory.stateLedger);
    memory.archivePool.push({ id: 'g', level: 0, startMessageId: 0, endMessageId: 3, roundRange: '1-2',
        narrativeNotes: [clue], relationNotes: [first.relationNotes[0]] });
    for (const i of [1, 2]) applyFactChanges(memory, [{ op: 'add', text: '事实' + i }], {
        kind: 'history', roundRange: String(i), startMessageId: 2 * i - 2, endMessageId: 2 * i - 1, signature: String(i) });
    const rows = roundArchiveChanges(memory, getStateLedgerCursor(memory), ['旅人']);
    assert.deepEqual(rows.map(row => row.category).sort(), ['往来', '地点', '线索', '篇章', '势力', '个人经历', '支线', '事实'].sort());
    assert.match(rows.find(row => row.category === '往来').detail, /态度 · 公开/);
    assert.equal(rows.find(row => row.category === '支线').detail.includes('已采用'), true);
    assert.doesNotMatch(JSON.stringify(rows), /雕像|事实1|真伪|杨柳已买到/);
    assert.match(JSON.stringify(rows), /事实2/);
});

test('个人时间线、关系图和今昔对照的成长入口均指向原有的人物成长条目', () => {
    const memory = fixture();
    memory.stateLedger.characters.旅人.growth = [{ dimension: 'relationship', key: '交情', target: '石头',
        state: '愿意托付', evidence: '私下交代要事', sourceRound: 1 }];
    const keys = new Set();
    for (const category of ['timeline', 'compare', 'graph']) {
        const html = renderNarrativeView({ ...memory, archivePool: playerArchiveView(memory, ['旅人']) }, {
            category, person: '旅人', enabled: true, actions(field, record) {
                if (field !== 'growth') return '';
                keys.add(keyFor(field, record));
                return '可编辑成长';
            },
        });
        assert.match(html, /可编辑成长/, category);
        assert.doesNotMatch(html, /私下交代要事/);
    }
    assert.equal(keys.size, 1);
    edit(memory, 'growth', [...keys][0], { state: '愿意分享' });
    assert.equal(memory.stateLedger.characters.旅人.growth[0].state, '愿意分享');
});

test('成长记录和待办逐条修正，删除历史后更新前后衔接', () => {
    const memory = fixture();
    const entry = { dimension: 'cognition', key: '胆量', target: '', state: '敢走夜路', evidence: '走夜路', sourceRound: 1,
        history: [{ state: '畏黑', evidence: '天黑就停', sourceRound: 1 }], before: '畏黑' };
    memory.stateLedger.characters.旅人.growth = [entry];
    memory.stateLedger.todosAndPromises = [{ id: 'task', text: '修门' }];
    normalizeMemoryData(memory);
    const info = memory.stateLedger.characters.旅人;
    const aspect = info.growth[0];
    edit(memory, 'growth', keyFor('growth', growthRecord('旅人', aspect, aspect.history[0])), { state: '不走夜路' });
    assert.equal(info.growth[0].before, '不走夜路');
    const current = info.growth[0];
    edit(memory, 'growth', keyFor('growth', growthRecord('旅人', current, current)), null);
    assert.equal(info.growth[0].state, '不走夜路');
    const task = () => keyFor('todo', { note: memory.stateLedger.todosAndPromises[0] });
    edit(memory, 'todo', task(), { text: '修好花园门' });
    assert.equal(memory.stateLedger.todosAndPromises[0].text, '修好花园门');
    edit(memory, 'todo', task(), null);
    assert.deepEqual(memory.stateLedger.todosAndPromises, []);
});
