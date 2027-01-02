import test from 'node:test';
import assert from 'node:assert/strict';
import { characterKnowledge, normalizeGrowth } from '../character-memory.js';
import { characterExperiences } from '../character-events.js';
import { characterTimeline } from '../character-timeline.js';
import { characterDetailKey, characterDetailText } from '../character-details.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { archiveRecordKey, changeArchiveRecord, growthRecord, locateArchiveRecord, archiveEditFields } from '../archive-records.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { getArchiveReadView } from '../live-archive.js';
import { buildRelationshipIndex, projectRelationships, normalizeRelationNotes } from '../relationship-memory.js';
import { createEmptyMemoryData, DEFAULT_SETTINGS, mergeStateLedger, applyStateChanges, recordStateLedger, getStateLedgerAtMessage,
    rollbackMemoryFromMessageIndex, normalizeMemoryData, reconcileMemoryAfterMessageDeletion,
    buildChatMessageFingerprint, stampLatestL0StateSnapshot } from '../memory-engine.js';

const companion = { importance: 'supporting', importanceReason: '持续同行，负责核对船运账目' };
const update = (ledger, characters, round, full = false) => full
    ? mergeStateLedger(ledger, { characters }, round)
    : applyStateChanges(ledger, { version: 1, baseRound: round - 1, changes: { characters } }, round);
const reload = memory => normalizeMemoryData(JSON.parse(JSON.stringify(memory)));

for (const full of [true, false]) {
    const mode = full ? '完整' : '增量';
    test(mode + '整理不能仅凭身份、姓名、出场或孤立分数建档', () => {
        const reasons = ['玩家的父亲', '仅是医生', '仅在状态栏列出姓名', '仅在正文出现一次', '具名',
            '在状态栏中出现，只有0分', '仅状态栏好感度+20', '状态栏显示信任度0', '没有后续作用',
            '状态栏有分数', '仅状态栏有信任度0', '状态栏：好感度+20'];
        const candidates = Object.fromEntries(reasons.map((importanceReason, i) =>
            ['过客' + i, { importance: 'supporting', importanceReason, named: true }]));
        const ledger = update({}, { ...candidates, 守卫: { ...companion, named: false } }, 1, full);
        assert.deepEqual(Object.keys(ledger.characters), ['守卫']);
    });

    test(mode + '本人核实传闻但时地不详时，清掉旧获知时地，旁人保留传闻', () => {
        const rumor = { id: '去向', body: '听说船队已经出海', time: '三月初一', place: '茶楼' };
        const person = { ...companion, location: '码头', knowledge: [rumor] };
        const first = update({ time: '三月初三' }, { 小满: person, 阿宁: person }, 1, full);
        const verified = { id: rumor.id, body: '查证船队仍在港内' };
        const next = update(first, { 小满: { knowledge: [verified] } }, 2, full);
        assert.deepEqual(characterKnowledge(next.characters.小满), [{ ...verified, sourceRound: 2 }]);
        assert.deepEqual(characterKnowledge(next.characters.阿宁), [{ ...rumor, sourceRound: 1 }]);
    });

    test(mode + '整理续写保留起点、同一成长合并进经历、认知更正仅更新本人且可回滚', () => {
        const memory = createEmptyMemoryData();
        const first = { id: '账册', time: '1月12日', place: '商会', body: '接下查账工作' };
        const belief = { id: '行踪', body: '裴行舟已经死了', time: '1月12日', place: '商会' };
        const growth = { key: '核查', dimension: 'cognition', state: '能独立审计', turningPoint: true, experienceId: first.id };
        const changes = [
            { 小满: { ...companion, experiences: [first], knowledge: [belief], growth: [growth] },
                阿宁: { ...companion, knowledge: [belief] } },
            { 小满: { experiences: [{ ...first, time: '1月20日', place: '码头', body: '接下查账工作，查出两笔错账' }],
                knowledge: [{ id: belief.id, body: '亲眼见到裴行舟还活着', time: '1月20日', place: '码头' }] } },
            { 小满: { experiences: [], knowledge: [] } },
            { 小满: { experiencesRemove: [first.id], knowledgeRemove: [belief.id] } },
        ];
        for (const [i, patch] of changes.entries()) {
            const ledger = update(memory.stateLedger, patch, i + 1, full);
            recordStateLedger(memory, { roundNumber: i + 1, endMessageId: 2 * i + 1 }, ledger);
        }
        const loaded = reload(memory);
        assert.equal(loaded.stateLedger.characters.小满.experiences, undefined);
        assert.deepEqual(characterKnowledge(loaded.stateLedger.characters.小满), []);
        assert.equal(characterKnowledge(loaded.stateLedger.characters.阿宁)[0].body, belief.body);
        rollbackMemoryFromMessageIndex(loaded, 6);
        const actor = loaded.stateLedger.characters.小满;
        assert.deepEqual(actor.experiences, [{ ...first, body: '接下查账工作，查出两笔错账', sourceRound: 2 }]);
        assert.deepEqual(actor.knowledge, [{ ...changes[1].小满.knowledge[0], sourceRound: 2 }]);
        const timeline = characterTimeline(loaded, '小满');
        assert.equal(timeline.length, 1);
        assert.deepEqual(timeline[0].categories, ['经历', '成长']);
        assert.equal(timeline[0].body, actor.experiences[0].body);
        assert.equal(timeline[0].meta, growth.state);
        assert.doesNotMatch(JSON.stringify(timeline), /裴行舟/);
        assert.deepEqual(getStateLedgerAtMessage(loaded, 1).ledger.characters.小满.knowledge, [{ ...belief, sourceRound: 1 }]);
        rollbackMemoryFromMessageIndex(loaded, 2);
        assert.deepEqual(loaded.stateLedger.characters.小满.experiences, [{ ...first, sourceRound: 1 }]);
        assert.doesNotMatch(JSON.stringify(loaded.stateLedger.characters), /活着|错账/);
    });

    test(mode + '整理保留隐藏的旧私见与获知轮次，明确删除后不能复活', () => {
        let ledger = update({}, { 小满: { ...companion, viewTarget: '印信在柜中', viewTargetVisible: true } }, 1, full);
        ledger = update(ledger, { 小满: { viewTargetVisible: false } }, 2, full);
        ledger = update(ledger, { 小满: { present: false } }, 3, full);
        assert.deepEqual(characterKnowledge(ledger.characters.小满), []);
        assert.equal(ledger.characters.小满.viewSeenRound, 1);
        const reveal = update(ledger, { 小满: { viewTargetVisible: true } }, 4, full);
        assert.deepEqual(characterKnowledge(reveal.characters.小满), [{ id: 'viewTarget', body: '印信在柜中', sourceRound: 1 }]);
        const cleared = update(ledger, { 小满: { knowledgeRemove: ['viewTarget'] } }, 4, full);
        assert.deepEqual(characterKnowledge(update(cleared, { 小满: { viewTargetVisible: true } }, 5, full).characters.小满), []);
    });
}

for (const initial of [true, false]) test('删除揭晓轮后快照兼容字段不会复活已删私见，原先' + (initial ? '有旧认知' : '无认知'), () => {
    const memory = createEmptyMemoryData(), chat = [];
    for (const [i, actor] of [
        { ...companion, ...(initial ? { viewTarget: '裴行舟已经死了', viewTargetVisible: true } : {}) },
        { viewTarget: '裴行舟还活着', viewTargetVisible: true }, { location: '码头' },
    ].entries()) {
        chat.push({ is_user: true, mes: '输入' + i }, { is_user: false, mes: '回复' + i });
        memory.stateLedger = update(memory.stateLedger, { 小满: actor }, i + 1);
        const item = { id: 'row' + i, level: 0, startMessageId: i * 2, endMessageId: i * 2 + 1,
            roundRange: String(i + 1), text: '回复' + i, postStateSnapshot: structuredClone(memory.stateLedger) };
        memory.archivePool.push(item);
        memory.levels[0].push(item);
        memory.lastProcessedMessageId = item.endMessageId;
        memory.lastProcessedRound = i + 1;
    }
    const before = buildChatMessageFingerprint(chat);
    chat.splice(2, 2);
    reconcileMemoryAfterMessageDeletion(memory, chat, before, buildChatMessageFingerprint(chat));
    const loaded = reload(memory);
    assert.doesNotMatch(JSON.stringify(loaded.stateLedger.characters.小满), /活着/);
    assert.deepEqual(characterKnowledge(loaded.stateLedger.characters.小满),
        initial ? [{ id: 'viewTarget', body: '裴行舟已经死了', sourceRound: 1 }] : []);
});

test('旧经历同标识续写后，另一次独立遭遇复用旧概述不会覆盖新结局', () => {
    const archive = ['初次被绑架', '被绑架后获救', '初次被绑架'].map((body, i) => ({
        level: 0, endMessageId: i * 2 + 1, roundRange: String(i + 1),
        characterEvents: [{ name: '小满', category: '经历', id: i < 2 ? '会所' : '码头', body }],
    }));
    const events = characterExperiences({}, archive, '小满', { 小满: {} });
    assert.deepEqual(events.map(item => item.body), ['被绑架后获救', '初次被绑架']);
});

test('两次表现确认的成长手动更正后保留轮次和稳定状态', () => {
    const memory = createEmptyMemoryData();
    for (const [i, trigger] of ['发现出货单错误', '查出虚报运费'].entries()) {
        const growth = { key: '核账', dimension: 'cognition', state: '独自核对账目', turningPoint: false, trigger };
        memory.stateLedger = update(memory.stateLedger, { 小满: { ...companion, growth: [growth] } }, i + 1);
    }
    const [entry] = normalizeGrowth(memory.stateLedger.characters.小满.growth);
    const key = archiveRecordKey('chat', 'growth', growthRecord('小满', entry, entry));
    changeArchiveRecord(memory, 'chat', 'growth', key, { state: '能独立完成审计' });
    const [updated] = reload(memory).stateLedger.characters.小满.growth;
    assert.equal(updated.phase, 'stable');
    assert.equal(updated.support.state, updated.state);
    assert.equal(updated.state, '能独立完成审计');
    assert.deepEqual([updated.support.sourceRound, updated.sourceRound], [1, 2]);
});

test('同一对人物在不同时地的相处记录可独立删除，保留反向记录', () => {
    const [note] = normalizeRelationNotes([{ from: '小满', to: '裴行舟', kind: 'interaction', topic: '共事',
        state: '一起参加商谈', status: 'active', visibility: 'limited', knownBy: [], time: '1月20日', place: '城南' }]);
    const earlier = { ...note, time: '1月15日', place: '城北' };
    const reverse = { ...note, from: note.to, to: note.from, fromKey: note.toKey, toKey: note.fromKey };
    const memory = { archivePool: [{ id: 'summary', level: 0, roundRange: '1-2', startMessageId: 0, endMessageId: 3,
        relationNotes: [note, reverse] }], stateSync: { archives: [{ startMessageId: 0, endMessageId: 1,
        roundRange: '1', signature: 'live', processed: ['relationNotes'], relationNotes: [earlier] }] } };
    const relations = name => projectRelationships(buildRelationshipIndex(getArchiveReadView(memory)),
        name, { includeRecords: true })[0].interaction[0].states;
    const records = relations('小满');
    assert.equal(records.length, 2);
    const key = archiveRecordKey('chat', 'relationNotes', records.at(-1).record);
    changeArchiveRecord(memory, 'chat', 'relationNotes', key, null);
    assert.deepEqual(relations('小满').map(row => row.record.note), [earlier]);
    assert.deepEqual(relations('裴行舟').map(row => row.record.note), [reverse]);
});

const detailKey = (field, note, sourceId = '小满') => archiveRecordKey('chat', field, { sourceId, note });

test('比赛轮次、剧情章节和物件编号是正文，来源标注和引文仍需过滤', () => {
    assert.notEqual(characterDetailKey({ body: '船已靠岸？' }), characterDetailKey({ body: '船已靠岸。' }));
    assert.equal(characterDetailKey({ body: '船已靠岸' }), characterDetailKey({ body: '船已靠岸。' }));
    for (const body of ['输掉第一轮，失去一枚筹码。', '闯入第三轮。', '在第二轮谈判中接管船厂。', '读完了第十章。', '哨机编号是 R2。']) {
        assert.equal(characterDetailText(body), body);
    }
    for (const marker of ['【来源第3轮】', '（来源于第 2–3 轮）', ' · R2', '【第十章】', '原文：不应出现']) {
        assert.equal(characterDetailText('已进港。' + marker), '已进港。');
    }
});

for (const full of [true, false]) test((full ? '完整' : '增量') + '两轮输掉筹码可独立编辑删除，同文两地失证和传闻均发给本人', () => {
    const memory = createEmptyMemoryData(), chat = [];
    for (const [i, place] of ['东港', '西港', ''].entries()) {
        const time = '2026年1月' + (i + 1) + '日';
        const patch = place ? { 小满: { ...companion, present: true, experiences: [
            { id: 'wager' + i, body: '输掉第' + '一二'[i] + '轮，失去一枚筹码。' },
            { id: 'pass' + i, body: '失去当地通行证。', place, time },
        ], knowledge: [{ id: 'port' + i, body: '听说本港将封航。', place, time }] }, 阿宁: companion } : {};
        memory.stateLedger = update(memory.stateLedger, patch, i + 1, full);
        chat.push({ is_user: true, name: '旅人', mes: '东港和西港的通行证和封航消息呢？' }, { is_user: false, name: '小满', mes: '去看看。' });
        memory.archivePool.push({ id: 'r' + i, level: 0, roundRange: String(i + 1), startMessageId: 2 * i,
            endMessageId: 2 * i + 1, text: '问询', postStateSnapshot: structuredClone(memory.stateLedger) });
    }
    memory.lastProcessedRound = 3;
    memory.lastProcessedMessageId = 5;
    memory.levels[0] = memory.archivePool.slice();
    const back = m => parseMemoryBackup(JSON.stringify(createMemoryBackup(m, 'chat', 100)), 'chat').memory;
    const saved = back(memory);
    const timeline = characterTimeline(saved, '小满', 'chat');
    assert.equal(timeline.length, 4);
    const wager = timeline.find(row => row.id === 'wager1');
    const key = wager.links[0][1];
    const next = changeArchiveRecord(saved, 'chat', 'experiences', key, { place: '钱庄' });
    stampLatestL0StateSnapshot(saved);
    const after = back(saved);
    assert.equal(characterTimeline(after, '小满').length, 4);
    assert.match(locateArchiveRecord(after, 'chat', 'experiences', next).value.body, /第二轮/);
    const text = who => buildChatHistoryReplacement(after, chat, chat.map((v, index) => ({ ...v, index })),
        { ...DEFAULT_SETTINGS, keepRecentRoundsCount: 2, enableRetrieval: false }, [], '旅人', { roleplayNames: [who] })
        .messages.filter(v => v.extra?.suwei_kind === 'ledger').map(v => v.mes).join('\n');
    const mine = text('小满');
    for (const place of ['东港', '西港']) for (const body of ['失去当地通行证', '听说本港将封航']) {
        assert.equal(mine.split(place + ' · ' + body).length, 2);
    }
    assert.doesNotMatch(text('阿宁'), /失去当地通行证|听说本港将封航|筹码/);
    changeArchiveRecord(after, 'chat', 'experiences', next, null);
    assert.deepEqual(characterTimeline(after, '小满').filter(row => /筹码/.test(row.body)).map(row => row.body), ['输掉第一轮，失去一枚筹码。']);
});

test('经历与知情的手改、旧档演绎与时间线共用概述，不传递隐藏引文或更改旧快照', () => {
    const memory = createEmptyMemoryData(), chat = [];
    const actor = memory.stateLedger.characters.小满 = { importance: 'core', present: true };
    const fields = ['knowledge', 'experiences'];
    for (const field of fields) actor[field] = [
        { id: 'a', body: '船队返港', sourceRound: 2 },
        { id: 'b', body: field + ' 已进港【来源第2轮】原文：不该看到的旧引文', sourceRound: 2 },
        { id: 'c', body: '引文：不该看到的旧引文', sourceRound: 2 },
    ];
    for (let n = 1; n <= 3; n++) {
        chat.push({ is_user: true, name: '旅人', mes: '问问船的情况。' }, { is_user: false, name: '小满', mes: '风很大。' });
        memory.archivePool.push({ id: 'r' + n, level: 0, roundRange: String(n), startMessageId: 2 * n - 2,
            endMessageId: 2 * n - 1, text: '港口起风', postStateSnapshot: structuredClone(memory.stateLedger) });
    }
    memory.levels[0] = memory.archivePool.slice();
    memory.lastProcessedRound = 3;
    memory.lastProcessedMessageId = 5;
    for (const field of fields) {
        const key = detailKey(field, actor[field][0]);
        for (const body of ['原文：仅有引文', '【来源第2轮】', '（引文：仅有引文）', '第七章']) {
            assert.throws(() => changeArchiveRecord(memory, 'chat', field, key, { body }), /概述/);
        }
        const body = field === 'experiences' ? '第二轮谈判中接管船厂。' : '听说船已靠岸。';
        changeArchiveRecord(memory, 'chat', field, key, { body: body + '原文：另一种说法', time: '午后 · R2',
            place: '旧港（证据：另一种说法）' });
        assert.deepEqual(actor[field][0], { id: 'a', sourceRound: 2, body, time: '午后', place: '旧港' });
    }
    stampLatestL0StateSnapshot(memory);
    const saved = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'chat', 100)), 'chat').memory;
    assert.match(saved.archivePool[0].postStateSnapshot.characters.小满.knowledge[1].body, /旧引文/);
    const result = buildChatHistoryReplacement(saved, chat, chat.map((row, index) => ({ ...row, index })),
        { ...DEFAULT_SETTINGS, keepRecentRoundsCount: 2, enableRetrieval: false }, [], '旅人', { roleplayNames: ['小满'] });
    const text = result.messages.filter(v => v.extra?.suwei_kind === 'ledger').map(v => v.mes).join('\n');
    assert.match(text, /第二轮谈判中接管船厂/);
    assert.match(text, /听说船已靠岸/);
    assert.match(text, /knowledge 已进港/);
    assert.match(text, /experiences 已进港/);
    assert.doesNotMatch(text, /原文[:：]|旧引文|另一种说法|来源第2轮/);
    assert.deepEqual(characterTimeline(saved, '小满').map(item => item.body).sort(), ['experiences 已进港', '第二轮谈判中接管船厂。']);
});

for (const field of ['experiences', 'knowledge']) test(field + ' 同人同时同地冲突须确认，合并保留目标、不同地点及其他人物的记录', () => {
    const memory = createEmptyMemoryData();
    const from = { id: 'a', body: '学会用星盘', sourceRound: 1 };
    const to = { id: 'b', body: '受托核查货单。', sourceRound: 2 };
    const elsewhere = { ...to, id: 'c', place: '北港' };
    const actor = memory.stateLedger.characters.小满 = { ...companion, [field]: [from, to, elsewhere] };
    memory.stateLedger.characters.阿宁 = structuredClone(actor);
    const growth = { key: '核查', dimension: 'cognition', state: '先查账册', sourceRound: 2, experienceId: 'a', turningPoint: true };
    if (field === 'experiences') actor.growth = [growth];
    const before = structuredClone(memory);
    const edit = mergeKey => changeArchiveRecord(memory, 'chat', field, detailKey(field, from),
        { body: '受托核查货单， 原文：凭据' }, [], undefined, undefined, mergeKey);
    const destination = detailKey(field, to);
    assert.throws(() => edit(), error => error.duplicateKey === destination);
    assert.throws(() => edit(detailKey(field, elsewhere)), /已变更/);
    assert.deepEqual(memory, before);
    assert.equal(edit(destination), destination);
    assert.deepEqual(actor[field], [to, elsewhere]);
    assert.deepEqual(memory.stateLedger.characters.阿宁, before.stateLedger.characters.阿宁);
    if (field === 'experiences') {
        assert.equal(actor.growth[0].experienceId, 'b');
        assert.ok(characterTimeline(memory, '小满').find(item => item.id === 'b').categories.includes('成长'));
    }
    changeArchiveRecord(memory, 'chat', field, destination, null);
    assert.deepEqual(actor[field], [elsewhere]);
    changeArchiveRecord(memory, 'chat', field, detailKey(field, elsewhere), { time: '次日' });
    assert.equal(actor[field][0].time, '次日');
});

test('旧档中已经折叠的同文副本只需删除一次，不影响其他地点的同文经历', () => {
    const memory = createEmptyMemoryData();
    const row = { id: 'b', body: '核对货单。', sourceRound: 2 };
    const distinct = { ...row, id: 'c', place: '北港' };
    const actor = memory.stateLedger.characters.小满 = { ...companion,
        experiences: [{ id: 'a', body: '核对货单', sourceRound: 1 }, row, distinct] };
    const key = detailKey('experiences', row);
    assert.deepEqual(locateArchiveRecord(memory, 'chat', 'experiences', key).copyIds, ['a']);
    changeArchiveRecord(memory, 'chat', 'experiences', key, null);
    assert.deepEqual(actor.experiences, [distinct]);
    assert.deepEqual(characterTimeline(reload(memory), '小满').map(item => item.place), ['北港']);
});

test('金额中的小数点和不同的旧引文不能被当成重复经历删除', () => {
    const memory = createEmptyMemoryData();
    const rows = ['收款3.5两', '收款35两', '原文：听说', '原文：目睹'].map((body, index) => ({ id: String(index), body }));
    const actor = memory.stateLedger.characters.小满 = { ...companion, experiences: rows };
    assert.equal(characterExperiences(actor, [], '小满', { 小满: actor }).length, 4);
    changeArchiveRecord(memory, 'chat', 'experiences', detailKey('experiences', rows[0]), null);
    assert.deepEqual(actor.experiences, rows.slice(1));
});

test('旧版经历合并后不复活，成长的两次独立依据不可合为一次', () => {
    const memory = createEmptyMemoryData();
    const first = { id: 'a', body: '核对进港单', sourceRound: 1 };
    const second = { id: 'b', body: '核对出港单', sourceRound: 2 };
    memory.archivePool = [{ id: 'old', level: 0, roundRange: '1', startMessageId: 0, endMessageId: 1, text: '港口',
        characterEvents: [{ name: '小满', category: '经历', body: first.body, id: first.id }] }];
    const actor = memory.stateLedger.characters.小满 = { ...companion, experiences: [second],
        growth: [{ key: '核查', dimension: 'cognition', state: '先查账册', phase: 'stable', turningPoint: false,
            sourceRound: 2, experienceId: 'b', support: { sourceRound: 1, state: '先查账册', experienceId: 'a',
                phase: 'tentative', turningPoint: false } }] };
    const key = detailKey('experiences', second);
    const edit = () => changeArchiveRecord(memory, 'chat', 'experiences', detailKey('experiences', first),
        { body: second.body }, [], undefined, undefined, key);
    assert.throws(edit, /分别支撑/);
    assert.equal(actor.hiddenExperienceIds, undefined);
    delete actor.growth;
    edit();
    assert.deepEqual(actor.hiddenExperienceIds, ['a']);
    changeArchiveRecord(memory, 'chat', 'experiences', key, null);
    assert.deepEqual(characterTimeline(memory, '小满'), []);
});

for (const field of ['experiences', 'knowledge']) test(field + ' 手改绑定聊天、本人和原条目，不改轮次，允许独立清空时地', () => {
    const memory = createEmptyMemoryData();
    const original = { id: '商会', body: '商会已撤销委托', time: '三月初二', place: '西市', sourceRound: 1 };
    const future = { ...original, id: '后续', body: '商会重启调查', sourceRound: 3 };
    const person = { ...companion, [field]: [original, future] };
    recordStateLedger(memory, { roundNumber: 2, endMessageId: 3 }, { characters: { 小满: person, 阿宁: person } });
    const key = detailKey(field, original);
    const fields = archiveEditFields(locateArchiveRecord(memory, 'chat', field, key));
    assert.deepEqual(fields.map(entry => entry.name), ['time', 'place', 'body']);
    assert.equal(fields[0].label, field === 'knowledge' ? '获知时间' : '发生时间');
    assert.throws(() => changeArchiveRecord(memory, 'other', field, key, null), /已变更/);
    assert.throws(() => changeArchiveRecord(memory, 'chat', field, detailKey(field, future), null), /已变更/);
    for (const patch of [{ body: '  ' }, { time: '错'.repeat(101) }, { place: '<地点>' }]) {
        assert.throws(() => changeArchiveRecord(memory, 'chat', field, key, patch), /格式无效/);
    }
    const actor = memory.stateLedger.characters.小满;
    actor[field].reverse();
    changeArchiveRecord(memory, 'chat', field, key, { body: '商会暂缓委托', id: '另一件事', sourceRound: 2, sourceId: '阿宁' });
    const corrected = { ...original, body: '商会暂缓委托' };
    assert.deepEqual(actor[field], [future, corrected]);
    assert.equal(actor.hiddenExperienceIds, undefined);
    assert.throws(() => changeArchiveRecord(memory, 'chat', field, key, null), /已变更/);
    changeArchiveRecord(memory, 'chat', field, detailKey(field, corrected), { time: '', place: '' });
    assert.deepEqual(actor[field][1], { id: original.id, body: corrected.body, sourceRound: 1 });
    changeArchiveRecord(memory, 'chat', field, detailKey(field, actor[field][1]), null);
    assert.deepEqual(actor[field], [future]);
    assert.deepEqual(memory.stateLedger.characters.阿宁[field], [original, future]);
});

test('手改旧私见同步兼容字段，编辑其他认知不会暴露已隐藏的私见', () => {
    const memory = createEmptyMemoryData();
    const owner = memory.stateLedger.characters.小满 = { ...companion, viewTarget: '船队已出港', viewTargetVisible: true, viewSeenRound: 1 };
    const edit = patch => changeArchiveRecord(memory, 'chat', 'knowledge', detailKey('knowledge', characterKnowledge(owner)[0]), patch);
    edit({ body: '听说船队已出港', time: '申时' });
    assert.equal(owner.viewTarget, '听说船队已出港');
    assert.equal(owner.viewSeenRound, 1);
    assert.deepEqual(characterKnowledge(owner), [{ id: 'viewTarget', body: owner.viewTarget, time: '申时', sourceRound: 1 }]);
    edit(null);
    assert.equal(owner.viewTarget, '');
    assert.equal(owner.viewTargetVisible, false);
    assert.deepEqual(characterKnowledge(reload(memory).stateLedger.characters.小满), []);
    Object.assign(owner, { viewTarget: '密令', viewSeenRound: 1, knowledge: [{ id: '茶楼', body: '商会停业' }] });
    edit({ body: '商会停业三天' });
    assert.equal(owner.viewTarget, '密令');
    assert.deepEqual(characterKnowledge(owner), [{ id: '茶楼', body: '商会停业三天' }]);
});

test('手改旧版经历仅覆盖本人当前账本，删除不复活，导入及回滚保留各时点原貌', () => {
    const memory = createEmptyMemoryData();
    const archive = ['接管船厂', '接管船厂后停产整顿'].map((body, index) => ({
        id: 'entry-' + index, level: 0, roundRange: String(index + 1), text: body,
        startMessageId: index * 2, endMessageId: index * 2 + 1,
        characterEvents: ['小满', '阿宁'].map(name => ({ name, category: '经历', id: '船厂', time: '八月初二', body })),
    }));
    memory.archivePool = structuredClone(archive);
    memory.levels[0] = structuredClone(archive);
    for (const roundNumber of [1, 2, 3]) recordStateLedger(memory, { roundNumber, endMessageId: roundNumber * 2 - 1 },
        { characters: { 小满: companion, 阿宁: companion } });
    const events = (data, name = '小满') => characterExperiences(data.stateLedger.characters[name], getArchiveReadView(data), name, data.stateLedger.characters);
    const edit = patch => {
        changeArchiveRecord(memory, 'chat', 'experiences', detailKey('experiences', events(memory)[0]), patch);
        stampLatestL0StateSnapshot(memory);
    };
    edit({ body: '接管船厂后继续生产' });
    assert.deepEqual(events(reload(memory)), [{ id: '船厂', body: '接管船厂后继续生产', time: '八月初二', sourceRound: 2 }]);
    assert.equal(characterTimeline(memory, '小满')[0].body, '接管船厂后继续生产');
    edit(null);
    assert.deepEqual(events(memory), []);
    assert.deepEqual(memory.archivePool, archive);
    assert.deepEqual(memory.levels[0], archive);
    const saved = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'chat', 100)), 'chat').memory;
    assert.deepEqual(events(saved), []);
    assert.equal(events(saved, '阿宁')[0].body, archive[1].text);
    const next = update(saved.stateLedger, { 小满: { present: false } }, 4);
    recordStateLedger(saved, { roundNumber: 4, endMessageId: 7 }, next);
    assert.deepEqual(events(saved), []);
    rollbackMemoryFromMessageIndex(saved, 4);
    assert.equal(events(saved)[0].body, archive[1].text);
});

test('经历和旧脉络用不同标识记录同一件事时，改后不出现旧副本', () => {
    const memory = createEmptyMemoryData();
    const original = { id: '管印', body: '受命保管印信', sourceRound: 2 };
    const legacy = { name: '账房', ownerEntityId: '小满', kind: 'experience', perspective: 'experienced',
        topic: '保管印信', state: original.body + '。' };
    memory.archivePool = [{ id: 'old', level: 0, endMessageId: 1, roundRange: '1', narrativeNotes: [legacy] }];
    const info = memory.stateLedger.characters.小满 = { ...companion, experiences: [original] };
    const events = () => characterExperiences(info, memory.archivePool, '小满', memory.stateLedger.characters);
    assert.deepEqual(events(), [original]);
    changeArchiveRecord(memory, 'chat', 'experiences', detailKey('experiences', original), { body: '临时代管印信' });
    assert.deepEqual(events(), [{ ...original, body: '临时代管印信' }]);
    changeArchiveRecord(memory, 'chat', 'experiences', detailKey('experiences', events()[0]), null);
    assert.deepEqual(events(), []);
    assert.equal(legacy.state, '受命保管印信。');
});
