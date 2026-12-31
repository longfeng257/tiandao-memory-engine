import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyMemoryData, DEFAULT_SETTINGS, applyStateChanges, mergeStateLedger, recordStateLedger,
    rollbackLiveState } from '../memory-engine.js';
import { getArchiveReadView, buildLiveArchiveSource } from '../live-archive.js';
import { normalizeNarrativeNotes, narrativeGroups, narrativeHints, recallNarrative } from '../narrative-memory.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { renderNarrativeView } from '../narrative-view.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { archiveRecordKey, changeArchiveRecord, playerArchiveView, roundArchiveChanges } from '../archive-records.js';
import { readMainResponseState } from '../state-protocol.js';
import { buildArchiveEventIndex } from '../archive-events.js';
import { isTodoActive, isTodoOverdue, todoStatus } from '../todo-memory.js';

const characters = { 阿青: { present: true }, 阿舟: { present: true }, 林七: { present: false } };
const settings = { ...DEFAULT_SETTINGS, narrativeMemory: true, sceneMemory: true, enableRetrieval: false,
    useEmbeddingApi: false, summaryRetryCount: 0 };
const note = (state, extra = {}) => ({ kind: 'consequence', name: '阿青', people: ['阿舟'], topic: '船款',
    effect: 'debt', state, status: 'active', places: [], tags: [], evidence: state + '。', visibility: 'public', ...extra });
const reaction = (state, extra = {}) => note(state, { name: '阿舟', people: ['阿青'], effect: 'grievance', ...extra });
const owed = note('阿青仍欠阿舟船款三十两');
const partial = note('阿青只还了阿舟一部分船款');
const paid = note('阿青已向阿舟还清船款', { status: 'resolved' });
const sore = reaction('阿舟因船款失约仍对阿青不满');
const peace = reaction('阿舟已就船款与阿青和解', { status: 'resolved' });
const trust = reaction('阿舟因船款一事不再信任阿青', { effect: 'trust' });
const restored = reaction('阿舟在船款结清后重新信任阿青', { effect: 'trust', status: 'resolved' });
const due = note('阿青因船款失约尚欠阿舟一笔赔偿', { effect: 'compensation' });
const compensated = note('阿青已就船款向阿舟付清赔偿', { effect: 'compensation', status: 'resolved' });
const dated = (row, time) => ({ ...row, occurredAt: time, evidence: time + '，' + row.evidence });
const turn = n => ({ roundNumber: n, roundRange: String(n), startMessageId: n*2-2, endMessageId: n*2-1 });
const entry = (n, ...narrativeNotes) => ({ level: 0, id: 'r' + n, ...turn(n), narrativeNotes });
const extract = (row, sourceText = row.evidence, chars = characters) =>
    normalizeNarrativeNotes([row], { sourceText, characters: chars, fromModel: true });
const hits = (archive, query = '船款', scene = {}, options = {}) => recallNarrative(archive, {
    characters, scene: { storyTime: '第12天', query, ...scene }, ...options });
const story = (...args) => hits(...args).map(hit => hit.text).join('\n');
const together = { presentPeople: ['阿青', '阿舟'] };

test('同一约定的欠款、补偿、不满和信任独立延续，只能逐项解除', () => {
    const archive = [entry(1, owed, due, sore, trust), entry(2, partial)];
    assert.equal(narrativeGroups(archive).length, 4);
    const ongoing = () => story(archive, '继续。', together);
    for (const row of [partial, due, sore, trust]) assert.ok(ongoing().includes(row.state));
    assert.doesNotMatch(ongoing(), /三十两/);
    archive.push(entry(3, paid));
    assert.doesNotMatch(ongoing(), /还清|一部分|三十两/);
    assert.match(story(archive), /已结清.*还清/);
    assert.equal(hits(archive, '继续。', together).length, 3);
    archive.push(entry(4, compensated, peace));
    assert.equal(hits(archive, '继续。', together).length, 1);
    assert.match(ongoing(), /不再信任/);
    archive.push(entry(5, restored));
    assert.equal(ongoing(), '');
    for (const row of [paid, peace, compensated, restored]) assert.ok(story(archive).includes(row.state));
    assert.doesNotMatch(story(archive), /仍欠|仍对阿青不满|不再信任|只还了/);
    assert.equal(hits(archive, '继续。', together, { generationEnd: 3 }).length, 4);
});

test('按双方、方向和具体事项隔离，不凭一方在场或自动扩展的场景词提示', () => {
    const other = note('阿青还欠林七船款五十两', { people: ['林七'] });
    const reverse = note('阿舟还欠阿青船款三两', { name: '阿舟', people: ['阿青'] });
    const rent = note('阿青欠阿舟房租二两', { topic: '房租' });
    const archive = [entry(1, owed, other, reverse, rent), entry(2, paid)];
    assert.equal(narrativeGroups(archive).length, 4);
    assert.equal(hits(archive, '阿青 船款', { directQuery: '继续', presentPeople: ['阿青'] }).length, 0);
    assert.equal(hits(archive, '阿青').length, 0);
    assert.equal(hits(archive, '阿舟和阿青').length, 2);
    assert.equal(hits(archive, '继续', together).length, 2);
    assert.doesNotMatch(story(archive, '阿青和阿舟的船款'), /林七|房租|五十两/);
    assert.match(story(archive, '林七的船款'), /五十两/);
    assert.doesNotMatch(story(archive, '林七的船款'), /阿舟/);
    assert.doesNotMatch(story(archive, '船款'), /三十两|房租/);
    const events = buildArchiveEventIndex(archive).events;
    assert.equal(new Set(events.map(r => r.matterId)).size, 4);
    assert.equal(events[0].matterId, events.at(-1).matterId);
});

test('还款定位到唯一姓名和原账本键，模型不能指定身份或用歧义别名串档', () => {
    const chars = { 侠客: { aliases: ['阿青'], canonicalName: '沈青' }, 渡客: { aliases: ['阿舟'], canonicalName: '沈舟' } };
    const [old] = extract({ ...owed, ownerEntityId: '冒名', targetEntityId: '顶替' }, owed.evidence, chars);
    assert.equal(old.ownerEntityId, '侠客');
    assert.equal(old.targetEntityId, '渡客');
    const next = note('沈青已向沈舟还清船款', { name: '沈青', people: ['沈舟'], status: 'resolved' });
    const archive = [entry(1, old), entry(2, ...extract(next, next.evidence, chars))];
    assert.equal(narrativeGroups(archive, Infinity, chars).length, 1);
    assert.doesNotMatch(story(archive, '阿舟的船款', {}, { characters: chars }), /仍欠/);
    assert.match(story(archive, '阿舟的船款', {}, { characters: chars }), /还清/);
    const ambiguous = { ...chars, 另一人: { aliases: ['阿舟'] } };
    assert.deepEqual(extract(owed, owed.evidence, ambiguous), []);
    assert.equal(story([entry(1, old)], '船款', {}, { characters: ambiguous }), '');
});

test('故事日期、获知时点、同日精度、来源截止和倒叙均须独立核对', () => {
    const archive = [entry(1, dated(paid, '第8天')), entry(2, dated(owed, '第2天'))];
    assert.match(story(archive), /已结清/);
    assert.doesNotMatch(story(archive), /仍欠/);
    assert.match(story(archive, '船款', { storyTime: '第6天' }), /仍欠/);
    assert.equal(story(archive, '船款', { storyTime: '初秋' }), '');
    assert.equal(story([...archive, entry(3, dated(partial, '第8天 10:30'))]), '');
    const held = { ...dated(paid, '第7天'), knownAt: '第9天', evidence: '第7天，阿青已向阿舟还清船款，第9天公开。' };
    const past = [entry(1, dated(owed, '第2天')), entry(2, held)];
    assert.equal(story(past, '船款', { storyTime: '第8天' }), '');
    assert.match(story(past), /已结清/);
    past[1].stateMessageId = 8;
    assert.match(story(past, '船款', {}, { generationEnd: 6 }), /仍欠/);
    assert.equal(story(past, '船款', {}, { generationEnd: 1 }).includes('还清'), false);
});

test('只认原文明确限定的持续时间，末日之后停止提示，不推断已和解', () => {
    const limited = { ...sore, until: '第8天', evidence: sore.state + '，这种不满持续到第8天。' };
    assert.equal(extract(limited)[0].until, '第8天');
    for (const storyTime of ['第7天', '第8天']) assert.match(story([entry(1, limited)], '船款', { storyTime }), /不满/);
    for (const storyTime of ['第9天', '未知时间']) assert.equal(story([entry(1, sore), entry(2, limited)], '船款', { storyTime }), '');
    assert.deepEqual(extract({ ...sore, until: '第8天', evidence: '船款期限为第8天，' + sore.evidence }), []);
    assert.deepEqual(extract({ ...owed, until: '第8天', evidence: owed.state + '，还款期限为第8天。' }), []);
    assert.deepEqual(extract({ ...dated(limited, '第9天') }), []);
});

test('私下后果仅在玩家档案保留，不写入续写、背景提示或共同经历，旧公开状态也不复活', () => {
    const hidden = { ...peace, visibility: 'private' };
    const archive = [entry(1, sore), entry(2, hidden)];
    assert.equal(narrativeGroups(archive)[0].records.length, 2);
    assert.equal(story(archive, '船款', together, { roleplayNames: ['阿舟'] }), '');
    assert.equal(narrativeHints(archive, '阿舟的船款', 8), '');
    assert.equal(story([entry(1, owed), { ...entry(2, paid), visibility: 'private' }]), '');
    assert.deepEqual(extract(peace, '<private>' + peace.evidence + '</private>'), []);
    assert.equal(extract(hidden, '<private>' + peace.evidence + '</private>').length, 1);
    assert.deepEqual(extract(peace, '私下，' + peace.evidence), []);
});

for (const row of [owed, partial, paid, sore, peace, trust, restored, due, compensated,
    note('阿青未按约归还阿舟的船款'), note('阿青仍未向阿舟还清船款'),
    note('阿青已还清欠阿舟的船款', { status: 'resolved' }),
    reaction('阿舟因船款迟付而对阿青失去信任', { effect: 'trust' }),
    reaction('阿舟对阿青的信任因船款失约只恢复了一部分', { effect: 'trust' }),
    reaction('阿舟因船款已还清而原谅了阿青', { status: 'resolved' }),
    reaction('阿舟仍未原谅拖欠船款的阿青'),
]) test('明确后果可采纳 · ' + row.state, () => {
    assert.equal(extract(row)[0]?.state, row.state);
    assert.deepEqual(extract({ ...row, status: row.status === 'active' ? 'resolved' : 'active' }), []);
});

for (const [index, example] of [
    [paid, '如果' + paid.evidence], [paid, '据说，' + paid.evidence], [paid, '假设' + paid.evidence],
    [paid, paid.state + '了吗？'], [peace, '有人谎称' + peace.evidence],
    [paid, '“' + paid.state + '”只是传言。'], [paid, '阿青已向阿舟还清船款的说法并不属实。'],
    [paid, '阿青没能向阿舟还清船款。'], [paid, '阿青已向阿舟还清船款，后来证实并没有。'],
    [note('阿青计划还清阿舟的船款', { status: 'resolved' })],
    [note('阿青打算明天向阿舟还清船款', { status: 'resolved' })],
    [note('阿青声称已向阿舟还清船款', { status: 'resolved' })],
    [note('阿青可能欠阿舟船款三十两')],
    [note('阿青没有欠阿舟船款')], [note('阿青准备向阿舟借船款')],
    [note('阿青错过了与阿舟约定的船款期限')], [note('阿青向阿舟道歉并商量船款')],
    [note('阿青没有向阿舟还清船款', { status: 'resolved' })],
    [note('阿青向阿舟还清船款中的第一笔', { status: 'resolved' })],
    [note('阿青向阿舟还清房租但仍欠船款', { status: 'resolved' })],
    [note('阿青告诉阿舟林七已还清船款', { status: 'resolved' })],
    [reaction('阿舟知道阿青还清了船款', { status: 'resolved' })],
    [reaction('阿舟与阿青就船款一事尚未和解', { status: 'resolved' })],
    [reaction('阿舟就船款失约与阿青和解', { effect: 'trust', status: 'resolved' })],
    [reaction('阿舟因船款仍未恢复对阿青的信任', { effect: 'trust', status: 'resolved' })],
    [{ ...paid, name: '阿舟', people: ['阿青'] }], [{ ...sore, name: '阿青', people: ['阿舟'] }],
    [{ ...owed, state: '阿青仍欠阿舟船款三两' }], [{ ...owed, people: ['阿舟', '林七'] }],
    [{ ...owed, topic: '房租' }], [{ ...owed, trigger: { people: ['阿青'] } }],
    [{ ...owed, effect: 'promise' }], [{ ...owed, effect: 'compensation' }],
    [{ ...compensated, effect: 'debt' }], [{ ...owed, ownerId: '其他人' }],
    [{ ...owed, people: [] }], [{ ...owed, name: '我' }], [{ ...owed, effect: '__proto__' }],
    [{ ...owed, occurredAt: '第3天' }], [{ ...paid, state: '还清船款', evidence: '阿青尚未向阿舟还清船款。' }],
    [{ ...owed, evidence: '阿青仍欠阿舟船款三十两，林七暗自决定逃走。' }],
].entries()) test('阻止误记 ' + (index + 1) + ' · ' + example[0].state, () => {
    const [change, text = change.evidence] = example;
    assert.deepEqual(extract(change, text), []);
});

function fixture() {
    const memory = createEmptyMemoryData();
    memory.stateLedger = { time: '第3天', characters: structuredClone(characters),
        todosAndPromises: [{ id: 'due', text: '按约归还船款', due: '第4天', ownerId: '阿青', counterparty: '阿舟' }] };
    return memory;
}
function advance(memory, round, rows, changes = {}, text) {
    const sourceText = text || rows.map(row => row.evidence).join('') || '二人继续赶路。';
    const state = { version: 1, baseRound: round - 1, changes, archive: { narrativeNotes: rows } };
    const payload = readMainResponseState(sourceText + '<suwei_state>' + JSON.stringify(state) + '</suwei_state>');
    const ledger = applyStateChanges(memory.stateLedger, payload, round, sourceText);
    const archiveSource = buildLiveArchiveSource(payload, settings, { sourceText, ...turn(round),
        characters: ledger.characters, storyTime: ledger.time });
    assert.deepEqual(archiveSource.archiveIssues || [], []);
    assert.ok(recordStateLedger(memory, { ...turn(round), archiveSource }, ledger));
}

function assemble(memory, query = '继续。', flags = {}, options = {}) {
    const size = memory.stateSync?.entries?.at(-1)?.endMessageId + 1 || 2;
    const chat = Array.from({ length: size }, (_, index) => ({ is_user: index % 2 === 0, mes: '望着水面。' }));
    if (!['continue', 'impersonate'].includes(options.generationType)) chat.push({ is_user: true, mes: query });
    return buildChatHistoryReplacement(memory, chat, chat, { ...settings, ...flags }, [], '阿青',
        { generationType: 'normal', ...options });
}
const injected = (plan, kind = 'narrative') => plan.injections.filter(row => row.kind === kind).map(row => row.text).join('\n');
const view = (memory, category, options = {}) => renderNarrativeView({ ...memory,
    archivePool: playerArchiveView(memory, [], { includeLegacyNarrative: true }) }, { category, ...options });

test('逾期只提示核实，不代写失约或后果，已知欠款保留到正文确认结清', () => {
    const memory = fixture();
    const full = mergeStateLedger(memory.stateLedger, { time: '第5天', characters: {} }, 1, '现在是第5天。');
    assert.ok(isTodoActive(full.todosAndPromises[0]));
    assert.ok(isTodoOverdue(full.todosAndPromises[0], full.time));
    advance(memory, 1, [], { time: '第5天' }, '现在是第5天。');
    assert.ok(isTodoActive(memory.stateLedger.todosAndPromises[0]));
    assert.equal(injected(assemble(memory)), '');
    assert.match(injected(assemble(memory, '船款'), 'ledger'), /归还船款.*核实/);
    advance(memory, 2, [owed, sore, trust]);
    advance(memory, 3, [], { time: '第35天' }, '现在是第35天，二人继续赶路。');
    const before = structuredClone(memory);
    for (const scopedLedger of [true, false]) {
        const old = injected(assemble(memory, '继续。', { scopedLedger }));
        for (const row of [owed, sore, trust]) assert.ok(old.includes(row.state));
        assert.equal(injected(assemble(memory, '继续。', { narrativeMemory: false, scopedLedger })), '');
        assert.equal(injected(assemble(memory, '继续。', { sceneMemory: false, scopedLedger })), '');
        assert.match(injected(assemble(memory, '船款', { sceneMemory: false, scopedLedger })), /仍欠/);
    }
    assert.deepEqual(memory, before);
    advance(memory, 4, [partial]);
    advance(memory, 5, [paid], { todosComplete: ['due'] });
    assert.equal(todoStatus(memory.stateLedger.todosAndPromises[0]), 'completed');
    assert.doesNotMatch(injected(assemble(memory), 'ledger'), /归还船款/);
    assert.match(injected(assemble(memory)), /不满/);
    assert.doesNotMatch(injected(assemble(memory)), /仍欠|只还了|还清/);
    assert.match(injected(assemble(memory, '船款')), /已结清/);
    for (const generationType of ['continue', 'impersonate']) {
        assert.match(injected(assemble(memory, '', {}, { generationType })), /只还了/);
    }
    advance(memory, 6, [peace]);
    assert.match(injected(assemble(memory)), /不再信任/);
    assert.doesNotMatch(injected(assemble(memory)), /不满|和解/);
    advance(memory, 7, [restored]);
    assert.equal(injected(assemble(memory)), '');
    const saved = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'story', 123)), 'story').memory;
    assert.equal(injected(assemble(saved)), '');
    assert.match(injected(assemble(saved, '船款')), /重新信任/);
    assert.ok(rollbackLiveState(saved, 8));
    assert.match(injected(assemble(saved)), /只还了/);
    assert.doesNotMatch(injected(assemble(saved, '船款')), /已结清|原谅|和解|重新信任/);
    advance(saved, 5, [compensated]);
    assert.match(injected(assemble(saved)), /只还了/);
    assert.deepEqual(saved.stateLedger.characters, before.stateLedger.characters);
});

test('已完成的约定跨轮保留，不满仍可独立保留，删证据后按剩余记录重算', () => {
    const memory = fixture();
    advance(memory, 1, [owed, sore]);
    advance(memory, 2, [paid], { todosComplete: ['due'] });
    advance(memory, 3, []);
    const history = structuredClone(memory.stateLedger.todosAndPromises);
    assert.deepEqual(history.map(todo => [todo.id, todoStatus(todo), todo.completedRound]), [['due', 'completed', 2]]);
    assert.match(injected(assemble(memory)), /不满/);
    assert.doesNotMatch(injected(assemble(memory)), /仍欠/);
    const group = narrativeGroups(getArchiveReadView(memory), Infinity, characters, { includeRecords: true })
        .find(g => g.records.at(-1).note.effect === 'debt');
    const record = group.records.at(-1);
    const key = archiveRecordKey('story', 'narrativeNotes', record);
    assert.throws(() => changeArchiveRecord(memory, 'story', 'narrativeNotes', key, { state: '仍欠九十两' }), /无效/);
    changeArchiveRecord(memory, 'story', 'narrativeNotes', key, null);
    assert.match(injected(assemble(memory)), /仍欠/);
    assert.throws(() => changeArchiveRecord(memory, 'story', 'narrativeNotes', key, null), /变更/);
    assert.deepEqual(memory.stateLedger.todosAndPromises, history);
});

test('行为后果卡片、个人时间线、焦点、搜索、编辑和当轮记录共用来源', () => {
    const memory = fixture();
    advance(memory, 1, [owed, trust, sore]);
    advance(memory, 2, [paid]);
    const html = view(memory, 'consequence');
    assert.match(html, /阿青 → 阿舟 · 船款 · 欠款/);
    assert.match(html, /阿舟 → 阿青 · 船款 · 信任/);
    assert.match(html, /已结清/);
    assert.match(html, /其他记录/);
    assert.match(view(memory, 'consequence', { query: '三十两' }), /details open/);
    assert.doesNotMatch(view(memory, 'consequence', { query: '房租' }), /仍欠/);
    for (const person of ['阿舟', '阿青']) assert.match(view(memory, 'timeline', { person }), /三十两/);
    assert.doesNotMatch(view(memory, 'timeline', { person: '林七' }), /三十两/);
    assert.match(view(memory, 'focus'), /不满/);
    assert.doesNotMatch(view(memory, 'focus'), /三十两|已结清/);
    const changes = roundArchiveChanges(memory, { endMessageId: 3, round: 2 }, []);
    assert.equal(changes[0].category, '行为后果');
    assert.match(changes[0].detail, /已结清/);
    const keys = [];
    view(memory, 'consequence', { actions(field, record) {
        if (record.note.state === paid.state) keys.push(archiveRecordKey('story', field, record));
        return '';
    } });
    assert.equal(keys.length, 1);
    changeArchiveRecord(memory, 'story', 'narrativeNotes', keys[0], { visibility: 'private' });
    assert.match(view(memory, 'consequence'), /私密/);
    assert.doesNotMatch(injected(assemble(memory, '船款')), /还清|三十两/);
    assert.throws(() => changeArchiveRecord(memory, 'story', 'narrativeNotes', keys[0], null), /变更/);
});

test('超过明确持续期的态度不在焦点中催促，卡片保留原文及期限', () => {
    const memory = fixture();
    advance(memory, 1, [{ ...sore, until: '第8天', evidence: sore.state + '，这种不满持续至第8天。' }]);
    assert.match(view(memory, 'focus'), /仍对阿青不满/);
    advance(memory, 2, [], { time: '第9天' }, '现在是第9天。');
    assert.match(view(memory, 'consequence'), /已过持续期/);
    assert.match(view(memory, 'consequence'), /持续至：第8天/);
    assert.doesNotMatch(view(memory, 'focus'), /仍对阿青不满/);
    assert.equal(injected(assemble(memory, '船款')), '');
});

const evidenceCases = {
    debt: {
        active: [
            '阿青仍欠阿舟三十两船款','阿青拖欠阿舟的船款','阿青尚未归还阿舟的船款',
            '阿青没能按时归还阿舟的船款','阿青欠阿舟的船款还差五两','阿青向阿舟还了部分船款',
            '阿青欠阿舟船款已偿还一半','阿青还差阿舟五两船款','阿青还了阿舟部分船款',
            '阿青欠阿舟的船款还没结清','阿青没有按约定还清阿舟的船款','阿青向阿舟归还了一半船款',
            '阿青没能如期把船款还给阿舟','阿青拖欠阿舟船款至今未还','阿青欠阿舟的船款只还了十两',
            '阿青欠阿舟的船款还没有全部付清'
        ],
        resolved: [
            '阿青已还清阿舟的船款','阿青向阿舟还清了船款','阿青把欠阿舟的船款全部还清',
            '阿青已将船款如数归还阿舟','阿青欠阿舟的船款终于两清','阿青给阿舟结清船款',
            '阿青向阿舟全额偿还了船款','阿青欠阿舟的船款已全部偿还','阿青向阿舟付清了最后一笔船款',
            '阿青已将欠阿舟的船款还清','阿青已把船款全数还给阿舟','阿青已经归还了欠阿舟的全部船款'
        ],
        none: [
            '阿青已向阿舟还清房租但仍欠船款','阿青向阿舟还清的不是船款','阿青向阿舟归还的并不是船款',
            '阿青欠阿舟的船款将于明年还清','阿青承认阿舟已还清船款','阿青得知阿舟仍欠船款',
            '阿青听说阿舟还清了船款','阿青知道阿舟还清了船款','阿青发现阿舟已向林七还清船款',
            '阿青说阿舟已还清船款','阿青让阿舟付清船款','阿青还清林七的船款后见到阿舟',
            '阿青向林七还清阿舟的船款','阿青替阿舟还清船款','阿青和阿舟还清了船款',
            '阿青没有拖欠阿舟的船款','阿青从没欠过阿舟船款','阿青已经不欠阿舟船款了',
            '阿青从未向阿舟借过船款','阿青向阿舟偿还船款的消息尚未证实','阿青已向阿舟还清船款的传闻',
            '阿青向阿舟还清船款之前','阿青说自己已向阿舟还清船款','阿青对阿舟说已还清船款',
            '阿青月底向阿舟还清船款','阿青还清阿舟的船款后才可上船','阿青正在向阿舟还清船款',
            '阿青还清了阿舟的第一笔船款','阿青下周就会还清阿舟的船款','阿青已向阿舟还清房租和部分船款',
            '阿青还清了阿舟的房租而非船款','阿青与阿舟商量还清船款的办法','阿青是欠阿舟船款的人吗',
            '阿青建议阿舟还清船款','阿青亲眼见阿舟还清船款','阿青差点还清阿舟的船款',
            '阿青险些还清阿舟的船款','阿青愿向阿舟还清船款','阿青本该向阿舟还清船款',
            '阿青请阿舟还清船款','阿青因阿舟未还清船款而生气','阿青向阿舟还清船款的计划落空',
            '阿青欠阿舟船款一事纯属谣言','阿青否认欠阿舟船款','阿青记得阿舟还清船款',
            '阿青欠阿舟的船款若已还清','阿青已还清阿舟的船款才怪','阿青没有对阿舟说起还清船款一事']
    },
    grievance: {
        active: ['阿青因船款仍对阿舟心存不满','阿青因船款失约一直没有原谅阿舟','阿青为船款的事仍在生阿舟的气',
            '阿青对阿舟未还船款一事耿耿于怀','阿青仍未就船款与阿舟和解','阿青因阿舟拖欠船款而心生怨气'
        ],
        resolved: [
            '阿青终于原谅了拖欠船款的阿舟','阿青因船款结清而不再埋怨阿舟','阿青与阿舟就船款一事和解',
            '阿青已不再为船款的事生阿舟的气','阿青对阿舟拖欠船款的不满已经消解','阿青与阿舟因船款产生的芥蒂已消除'
        ],
        none: [
            '阿青觉得阿舟会对船款不满','阿青因船款向阿舟道歉','阿青因船款向阿舟求得原谅',
            '阿青因船款被阿舟原谅','阿青并未因船款对阿舟不满','阿青从未对阿舟拖欠船款感到不满',
            '阿青并没有对阿舟的船款表示不满','阿青对阿舟还清船款十分满意','阿青就船款向阿舟请求原谅']
    },
    trust: {
        active: ['阿青因船款不再信任阿舟','阿青因船款对阿舟失去了信任','阿青因船款失约而不再相信阿舟',
            '阿青因船款对阿舟的信任大打折扣','阿青对阿舟的信任因船款而受损','阿青在船款归还后对阿舟只恢复了部分信任',
            '阿青在船款归还后尚未完全恢复对阿舟的信任'
        ],
        resolved: [
            '阿青因船款已还清而重新信任阿舟','阿青在船款结清后恢复了对阿舟的信任','阿青对阿舟的信任在船款归还后已经恢复',
            '阿青在船款结清后又信任阿舟了'
        ],
        none: [
            '阿青因船款获得阿舟的信任','阿青不认为阿舟因船款而失去信任','阿青因船款失去了阿舟的信任',
            '阿青并未因船款失去对阿舟的信任','阿青因船款尚未得到阿舟的信任','阿青在船款结清后赢回了阿舟的信任',
            '阿青担心阿舟因船款不再信任自己']
    },
    compensation: {
        active: ['阿青因船款失约仍欠阿舟赔偿','阿青因船款只赔偿了阿舟一半','阿青因船款尚未补偿阿舟',
            '阿青因船款失约仍需赔偿阿舟三两'
        ],
        resolved: [
            '阿青因船款已全额赔偿阿舟','阿青已就船款向阿舟付清赔偿金','阿青已就船款补偿了阿舟',
            '阿青就船款向阿舟的赔偿已经付清'
        ],
        none: ['阿青因船款失约向阿舟道歉','阿青因船款失约向阿舟索要赔偿','阿青收到阿舟因船款失约付清的赔偿','阿青答应就船款赔偿阿舟','阿青就船款向阿舟支付了首笔赔偿金']
    }
};

for (const [effect, variants] of Object.entries(evidenceCases)) {
    for (const [expected, examples] of Object.entries(variants)) {
        test('按方向核对原文 · ' + effect + ' · ' + expected, () => {
            for (const state of examples) {
                const accepted = ['active', 'resolved'].filter(status => extract(note(state, { effect, status })).length);
                assert.deepEqual(accepted, expected === 'none' ? [] : [expected], state);
            }
        });
    }
}

test('旧事的日期在截短引文前，不能由回忆覆盖现在已经结清的船款', () => {
    const memory = fixture();
    advance(memory, 1, [paid], { time: '第8天' }, '现在是第8天。' + paid.evidence);
    advance(memory, 2, [owed], {}, '两人回忆第2天，' + owed.evidence);
    assert.match(injected(assemble(memory, '船款')), /已结清/);
    assert.doesNotMatch(injected(assemble(memory)), /三十两/);
    const history = getArchiveReadView(memory);
    assert.equal(history.at(-1).narrativeNotes[0].occurredAt, '第2天');
    assert.match(story(history, '船款', { storyTime: '第3天' }), /仍欠/);
    assert.deepEqual(extract(owed, '想起当时，' + owed.evidence), []);
    assert.deepEqual(extract(owed, '回忆第2天或第4天，' + owed.evidence), []);
    assert.deepEqual(extract(paid, '小' + paid.evidence, { ...characters, 小阿青: {} }), []);
    assert.deepEqual(extract(paid, '林七想象着' + paid.evidence), []);
    assert.deepEqual(extract(paid, '若' + paid.evidence), []);
    assert.deepEqual(extract(paid, '比如，' + paid.evidence), []);
});

test('还清、补偿、和解及信任的自然询问限定为相关双方和相应后果', () => {
    const archive = [entry(1, owed, due, sore, trust), entry(2, paid, compensated, peace, restored)];
    for (const [query, expected] of [['那笔钱还清了吗？', paid], ['赔偿呢？', compensated], ['他们和解了吗？', peace], ['信任恢复了么？', restored]]) {
        const results = hits(archive, query, together);
        assert.equal(results.length, 1);
        assert.ok(results[0].text.includes(expected.state));
        assert.deepEqual(hits(archive, query, { presentPeople: ['林七'] }), []);
        assert.equal(hits(archive, query, { ...together, directQuery: '继续。' }).length, 0);
    }
    assert.match(story(archive, '阿舟和阿青真的和解了？'), /和解/);
    assert.equal(story(archive, '继续', together), '');
});

test('限期必须对应这项态度，不能拿其他事情的日期自动清除后果', () => {
    const source = sore.state + '，这种不满持续至第8天。';
    const [limited] = extract({ ...sore, evidence: sore.state }, source);
    assert.equal(limited.until, '第8天');
    assert.equal(extract({ ...sore, evidence: sore.state + '，封航持续到第6天。' })[0]?.until, undefined);
    assert.deepEqual(extract({ ...sore, until: '第6天', evidence: sore.state + '，封航持续到第6天。' }), []);
    assert.deepEqual(extract({ ...sore, until: '第8天', evidence: '船款期限持续到第8天，' + sore.evidence }), []);
    assert.deepEqual(extract({ ...sore, occurredAt: '第8天', evidence: '船款期限为第8天，' + sore.evidence }), []);
});

test('同句前因明确指回同一对当事人，态度变化不必重复写两遍事项名', () => {
    const state = '阿舟因此原谅了阿青';
    const result = reaction(state, { status: 'resolved', evidence: paid.state + '，' + state + '。' });
    const [changed] = extract(result);
    assert.equal(changed?.status, 'resolved');
    assert.match(story([entry(1, sore), entry(2, changed)], '船款'), /船款.*原谅/);
    assert.deepEqual(extract({ ...result, evidence: '林七还清了船款，' + state + '。' }), []);
    assert.deepEqual(extract({ ...result, state: '阿舟原谅了阿青', evidence: paid.state + '，阿舟原谅了阿青。' }), []);
    assert.deepEqual(extract({ ...result, evidence: paid.state + '，一场大雨之后，' + state + '。' }), []);
    assert.deepEqual(extract({ ...result, evidence: paid.state + '。' + state + '。' }), []);
});

test('错误的结清、主体片段和第三方说法不能覆盖已有债务', () => {
    for (const [row, source] of [
        [paid, paid.state + '，但其实还欠阿舟十两。'],
        [paid, paid.state + '，其实并未还清。'],
        [paid, paid.state + '，只是阿舟的一场梦。'],
        [paid, '林七声称，' + paid.evidence],
        [paid, '顾客猜想，' + paid.evidence],
        [paid, '不确定' + paid.evidence],
        [note('阿青已向阿舟还清船款的三分之一', { status: 'resolved' })],
        [note('阿青欠阿舟的船款将来会还清', { status: 'resolved' })],
        [note('阿青仍欠阿舟哥船款三两')],
        [note('阿青儿欠阿舟船款三两')],
        [note('阿青向阿舟还清了林七的船款', { status: 'resolved' })],
    ]) assert.deepEqual(extract(row, source, { ...characters, 阿舟哥: {}, 阿青儿: {} }), [], row.state);
    assert.equal(extract({ ...paid, state: paid.evidence })[0]?.state, paid.state);
});

test('历史别名后来重名不丢失私下结清的遮蔽作用，也不能以新主人唤起旧资料', () => {
    const chars = { 行客: { aliases: ['阿青'], canonicalName: '秦青' }, 阿舟: {} };
    const old = note('秦青欠阿舟船款十两', { name: '秦青' });
    const records = [entry(1, ...extract(old, old.evidence, chars)),
        entry(2, ...extract({ ...paid, visibility: 'private' }, paid.evidence, chars))];
    for (const updated of [{ ...chars, 旅人: { aliases: ['阿青'] } },
        { 行客: { canonicalName: '秦青' }, 阿舟: {}, 旅人: { aliases: ['阿青'] } }]) {
        assert.equal(narrativeGroups(records, Infinity, updated)[0].records.length, 2);
        assert.equal(story(records, '船款', {}, { characters: updated }), '');
        assert.equal(narrativeHints(records, '船款', 5, { characters: updated }), '');
    }
});

test('同楼私密更正、误报和有效空数组不会造成重复归档或假覆盖', () => {
    const payload = rows => buildLiveArchiveSource({ archive: { narrativeNotes: rows } }, settings, {
        ...turn(1), characters, sourceText: owed.evidence + paid.evidence, storyTime: '第5天' });
    const checked = payload([]);
    assert.deepEqual(checked.processed, ['narrativeNotes']);
    const broken = payload([owed, { ...paid, evidence: '无关原文' }]);
    assert.deepEqual(broken.processed, []);
    assert.deepEqual(broken.archiveIssues, ['narrativeNotes']);
    assert.equal(broken.narrativeNotes.length, 1);
    const live = payload([owed, { ...paid, visibility: 'private' }]);
    const memory = fixture();
    memory.archivePool = [entry(1, structuredClone(live.narrativeNotes[0]))];
    memory.stateSync = { archives: [live], entries: [] };
    const all = getArchiveReadView(memory);
    assert.equal(narrativeGroups(all)[0].records.length, 2);
    assert.equal(story(all), '');
});

test('换场与重逢只看实际同场的双方，点名具体事项仍可查询', () => {
    const memory = fixture();
    for (const name of ['阿青', '阿舟']) memory.stateLedger.characters[name].location = '客栈';
    memory.stateLedger.characters.林七.location = '芦荻港';
    advance(memory, 1, [owed, sore]);
    const before = structuredClone(memory);
    for (const [query, show] of [
        ['继续。', true], ['阿舟离开了。', false], ['阿舟独自走进芦荻港。', false],
        ['阿舟留在客栈，我走进芦荻港。', false], ['阿青独自走进芦荻港，阿舟留在客栈。', false],
        ['阿舟独自走进芦荻港。镜头切到阿舟。', false], ['我和阿舟一起走进芦荻港。', true],
        ['阿舟先走进芦荻港，我走进芦荻港。', true], ['阿舟走进芦荻港。阿舟回来了。', true],
        ['阿舟走进芦荻港。我想问阿舟的船款。', true],
    ]) {
        const text = injected(assemble(memory, query));
        assert.equal(text.includes(owed.state), show, query);
        assert.equal(text.includes(sore.state), show, query);
    }
    assert.deepEqual(memory, before);
});

test('非金钱失约的影响按人物方向记录，明确原谅与部分恢复信任独立变化', () => {
    const make = (state, effect, status = 'active') => reaction(state, { effect, topic: '失约', status });
    const archive = [entry(1, make('阿舟因阿青失约而不满', 'grievance'), make('阿舟因失约不再信任阿青', 'trust')),
        entry(2, make('阿舟已经原谅失约的阿青', 'grievance', 'resolved'),
            make('阿舟对失约的阿青只恢复了部分信任', 'trust'))];
    assert.equal(hits(archive, '继续。', together).length, 1);
    assert.match(story(archive, '继续。', together), /只恢复了部分信任/);
    assert.doesNotMatch(story(archive, '继续。', together), /原谅|不满|欠款/);
    assert.match(story(archive, '失约'), /已经原谅/);
});

test('一轮限用已确认的记录时间，多轮不能倒填末日；精度冲突可由后续明确证据解除', () => {
    const capture = roundRange => buildLiveArchiveSource({ archive: { narrativeNotes: [{ ...owed, recordedAt: '第40天' }] } },
        settings, { ...turn(2), roundRange, characters, storyTime: '第6天', sourceText: owed.evidence }).narrativeNotes[0];
    assert.equal(capture('2').recordedAt, '第6天');
    assert.equal(capture('1-2').recordedAt, undefined);
    const minute = '第8天 11：45';
    const acquired = extract({ ...paid, evidence: minute + '，' + paid.evidence })[0];
    assert.equal(acquired.occurredAt, '第8天 11:45');
    assert.equal(normalizeNarrativeNotes([acquired], { strict: true })[0].occurredAt, '第8天 11:45');
    const archive = [entry(1, dated(owed, '第8天')), entry(2, acquired)];
    assert.equal(story(archive), '');
    archive.push(entry(3, dated(paid, '第9天')));
    assert.match(story(archive), /已结清/);
    const past = [entry(1, capture('2')), entry(2, dated(paid, '第4天'))];
    assert.match(story(past), /仍欠/);
    assert.match(story(past, '船款', { storyTime: '第4天' }), /已结清/);
});
