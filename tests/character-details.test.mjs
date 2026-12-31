import test from 'node:test';
import assert from 'node:assert/strict';
import { characterKnowledge, normalizeGrowth } from '../character-memory.js';
import { characterExperiences } from '../character-events.js';
import { characterTimeline } from '../character-timeline.js';
import { archiveRecordKey, changeArchiveRecord, growthRecord } from '../archive-records.js';
import { getArchiveReadView } from '../live-archive.js';
import { buildRelationshipIndex, projectRelationships, normalizeRelationNotes } from '../relationship-memory.js';
import { createEmptyMemoryData, mergeStateLedger, applyStateChanges, recordStateLedger, getStateLedgerAtMessage,
    rollbackMemoryFromMessageIndex, normalizeMemoryData, reconcileMemoryAfterMessageDeletion,
    buildChatMessageFingerprint } from '../memory-engine.js';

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
